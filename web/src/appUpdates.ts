import { UPDATE_CHECK_KEY, updateCheckDue, type UpdateCheckStamp } from './updateSchedule';
import { updateGuards } from './updateGuards';
import { isAppActive, onAppActivity } from './appActivity';
export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'downloading'
  | 'ready'
  | 'applying'
  | 'current'
  | 'error'
  | 'offline'
  | 'unsupported';
export interface UpdateState {
  phase: UpdatePhase;
  startup?: boolean;
  downloaded: number;
  total: number;
  version?: string;
  message?: string;
  initialInstall?: boolean;
  autoApply?: boolean;
  reused?: number;
}
export const pageVersion = document.querySelector<HTMLMetaElement>(
  'meta[name="codesip-version"]',
)?.content;
let state: UpdateState = { phase: 'idle', downloaded: 0, total: 0 };
const listeners = new Set<() => void>();
export const getUpdateState = () => state;
export const subscribeUpdates = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
function setState(next: Partial<UpdateState>) {
  state = { ...state, message: undefined, ...next };
  if (['current', 'offline', 'error', 'unsupported'].includes(state.phase) || state.initialInstall)
    state.startup = false;
  for (const listener of listeners) listener();
}
let started = false;
let registration: ServiceWorkerRegistration | undefined;
let registering: Promise<void> | undefined;
let checking = false;
let automaticCheck = false;
let automaticMode = true;
const automaticWorkers = new WeakSet<ServiceWorker>();
let lastCheck: UpdateCheckStamp | undefined;
function readCheckStamp() {
  try {
    return JSON.parse(localStorage.getItem(UPDATE_CHECK_KEY) || 'null') as
      UpdateCheckStamp | undefined;
  } catch {
    return lastCheck;
  }
}
function recordCheck(failed: boolean) {
  lastCheck = { at: Date.now(), failed };
  try {
    localStorage.setItem(UPDATE_CHECK_KEY, JSON.stringify(lastCheck));
  } catch {
    /* In-memory cooldown still works. */
  }
}
function checkDue() {
  return updateCheckDue(readCheckStamp() || lastCheck);
}
export function continueStartup() {
  setState({ startup: false });
}

let retryOnConnection = false;
let applying = false;
let applyTimer: ReturnType<typeof setTimeout> | undefined;
const watched = new WeakSet<ServiceWorker>();
function askStatus(worker?: ServiceWorker | null) {
  worker?.postMessage({ type: 'CODESIP_UPDATE_STATUS' });
}
function watch(worker: ServiceWorker | null, automatic = false) {
  if (!worker) return;
  if (automatic) automaticWorkers.add(worker);
  if (watched.has(worker)) return;
  watched.add(worker);
  const changed = () => {
    if (worker.state === 'installed' || worker.state === 'activated') askStatus(worker);
    if (worker.state === 'redundant' && state.phase === 'downloading')
      setState({ phase: 'error', message: '下载未完成，仍可使用当前版本。请联网后重试。' });
  };
  worker.addEventListener('statechange', changed);
  changed();
  if (worker.state === 'installed' || worker.state === 'activated') askStatus(worker);
}
function clientReady() {
  navigator.serviceWorker.controller?.postMessage({
    type: 'CODESIP_CLIENT_READY',
    version: pageVersion,
  });
}
function observeRegistration(value: ServiceWorkerRegistration, automatic = false) {
  if (registration !== value) {
    registration = value;
    value.addEventListener('updatefound', () => watch(value.installing, automaticCheck));
  }
  watch(value.installing, automatic);
  watch(value.waiting, automatic);
  if (automatic && value.active) automaticWorkers.add(value.active);
  askStatus(value.active);
  clientReady();
}
function registerWorker() {
  automaticCheck = automaticMode;
  registering = (async () => {
    // A complete pending update remains usable after closing and reopening
    // the app offline, even if fetching sw.js for registration now fails.
    const existing = await navigator.serviceWorker.getRegistration();
    if (existing) {
      observeRegistration(existing, automaticMode);
      // Looking at the installed worker is local. Only an expired cooldown
      // performs a network check; home navigation never enters this path.
      if (!existing.waiting && !existing.installing && navigator.onLine && checkDue()) {
        recordCheck(true);
        await existing.update();
        recordCheck(false);
      }
      observeRegistration(existing, automaticMode);
      if (!existing.installing && !existing.waiting && state.phase === 'checking')
        setState({ phase: navigator.onLine ? 'current' : 'offline' });
      return;
    }
    const value = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
    recordCheck(false);
    observeRegistration(value, automaticMode);
  })()
    .catch(() => {
      if (!registration?.waiting && state.phase !== 'ready')
        setState({
          phase: navigator.onLine ? 'error' : 'offline',
          message: navigator.onLine
            ? '暂时无法检查更新，可以继续使用，稍后重试。'
            : '联网后会自动检查更新。',
        });
      registering = undefined;
    })
    .finally(() => {
      automaticCheck = false;
      registering = undefined;
    });
}
export function startAppUpdates() {
  if (started) return;
  started = true;
  if (!('serviceWorker' in navigator)) {
    setState({ phase: 'unsupported' });
    return;
  }
  setState({ phase: 'checking', startup: true });
  // A slow probe must not trap the launch screen. A confirmed download may
  // use the launch screen for up to 12 seconds, with an immediate skip button.
  setTimeout(() => {
    if (state.startup && state.phase === 'checking') continueStartup();
  }, 1200);
  setTimeout(() => {
    if (state.startup && state.phase !== 'applying') continueStartup();
  }, 12000);
  navigator.serviceWorker.addEventListener('message', (event: MessageEvent) => {
    const update = event.data;
    if (
      update?.type !== 'codesip:update' ||
      !/^[a-f0-9]{12}$/.test(update.version) ||
      !['downloading', 'ready', 'error'].includes(update.phase) ||
      !Number.isFinite(update.downloaded) ||
      !Number.isFinite(update.total)
    )
      return;
    const worker = event.source as ServiceWorker | null;
    if (
      !worker ||
      ![
        registration?.installing,
        registration?.waiting,
        registration?.active,
        navigator.serviceWorker.controller,
      ].includes(worker)
    )
      return;
    if (applying) return;
    // The pending worker owns status, both during download and after installation.
    // A late reply from the old active worker must not end startup before an
    // already-downloaded offline update has reported ready.
    if ((registration?.installing || registration?.waiting) && worker === registration.active)
      return;
    const current = update.version === pageVersion;
    if (
      current &&
      worker === registration?.active &&
      (automaticCheck || checking || state.phase === 'error' || state.phase === 'offline')
    )
      return;
    if (
      current &&
      state.version &&
      state.version !== pageVersion &&
      ['downloading', 'ready', 'error'].includes(state.phase) &&
      worker === registration?.active
    )
      return;
    if (current && update.phase === 'ready' && registration?.waiting === worker)
      worker.postMessage({ type: 'CODESIP_APPLY_UPDATE' });
    if (update.phase === 'error') recordCheck(true);
    const phase =
      update.phase === 'ready' && worker.state === 'installing'
        ? 'downloading'
        : current && update.phase === 'ready'
          ? navigator.onLine
            ? 'current'
            : 'offline'
          : update.phase;
    setState({
      phase,
      version: update.version,
      initialInstall: current,
      autoApply: !current && automaticMode && automaticWorkers.has(worker),
      downloaded: Math.max(0, Math.min(update.downloaded, update.total)),
      total: Math.max(0, update.total),
      reused: Number.isFinite(update.reused)
        ? Math.max(0, Math.min(update.reused, update.total))
        : 0,
      message:
        update.phase === 'error' ? '下载未完成，仍可使用当前版本。请联网后重试。' : undefined,
    });
  });
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (applying) {
      clearTimeout(applyTimer);
      location.reload();
    } else {
      askStatus(navigator.serviceWorker.controller);
      clientReady();
    }
  });
  registerWorker();
  const backgroundCheck = () => {
    // Focus/pageshow can arrive while the initial registration is still in flight.
    // Do not enqueue a second update() behind that registration: it can leave
    // checking=true during activation and suppress the final ready message.
    if (registering || checking) return;
    if (isAppActive() && navigator.onLine && checkDue()) void checkForUpdates(false);
  };
  window.addEventListener('offline', () => {
    if (['idle', 'checking', 'current'].includes(state.phase))
      setState({ phase: 'offline', message: '联网后会自动检查更新。' });
  });
  window.addEventListener('online', () => {
    if (retryOnConnection && isAppActive()) {
      retryOnConnection = false;
      void checkForUpdates();
    } else backgroundCheck();
  });
  // Check on return/connection, not periodically throughout an uninterrupted read.
  // Reopening a library or returning home is not an update trigger.
  onAppActivity(backgroundCheck);
}
export async function checkForUpdates(manual = true) {
  if (manual) {
    automaticMode = false;
    setState({ autoApply: false });
  }
  startAppUpdates();
  if (!('serviceWorker' in navigator)) {
    if (manual)
      setState({
        phase: 'unsupported',
        message: '此浏览器不支持应用内更新，重新打开应用即可获取新版。',
      });
    return;
  }
  if (checking || applying) return;
  if (state.phase === 'downloading') {
    askStatus(registration?.installing || registration?.waiting || registration?.active);
    return;
  }
  if (state.phase === 'ready') {
    if (manual) setState({ phase: 'ready' });
    return;
  }
  checking = true;
  automaticMode = !manual;
  automaticCheck = !manual;
  setState({ phase: 'checking', autoApply: false, initialInstall: false });
  try {
    if (!registration && !registering) registerWorker();
    await registering;
    if (!registration) throw new Error('Registration unavailable');
    if (registration.installing) {
      watch(registration.installing, !manual);
      askStatus(registration.installing);
      return;
    }
    if (registration.waiting) {
      askStatus(registration.waiting);
      return;
    }
    if (!navigator.onLine) {
      retryOnConnection = manual;
      setState({ phase: 'offline', message: '当前处于离线模式，联网后重试。' });
      return;
    }
    recordCheck(true);
    await registration.update();
    recordCheck(false);
    watch(registration.installing, !manual);
    watch(registration.waiting, !manual);
    if (registration.waiting) askStatus(registration.waiting);
    else if (!registration.installing && state.phase === 'checking')
      setState({ phase: navigator.onLine ? 'current' : 'offline' });
  } catch {
    if (getUpdateState().phase !== 'ready')
      setState({
        phase: navigator.onLine ? 'error' : 'offline',
        message: navigator.onLine
          ? '暂时无法检查更新，可以继续使用，稍后重试。'
          : '联网后会自动检查更新。',
      });
  } finally {
    checking = false;
    automaticCheck = false;
  }
}
export function applyAppUpdate() {
  if (applying || state.phase !== 'ready' || state.initialInstall) return;
  const before = new Event('codesip:before-update', { cancelable: true });
  if (!window.dispatchEvent(before)) {
    setState({
      message: `${updateGuards.reasons().join('；') || '有操作尚未完成，请先保存或关闭'}。处理后再重载更新。`,
    });
    return;
  }
  applying = true;
  setState({ phase: 'applying', autoApply: false });
  try {
    sessionStorage.setItem('codesip:updated-version', state.version || '');
  } catch {
    /* Reload works without session storage. */
  }
  if (registration?.waiting) {
    registration.waiting.postMessage({ type: 'CODESIP_APPLY_UPDATE' });
    applyTimer = setTimeout(() => {
      applying = false;
      setState({ phase: 'ready', startup: false, message: '重载尚未完成，请重试。' });
    }, 15000);
  } else location.reload();
}
