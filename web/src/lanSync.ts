import type { Manifest, ReaderDocumentCopy, User } from '../../shared/types';
import {
  cleanLocalPath, excludedLocalPath, isPrivateHost, MAX_LOCAL_FILE, MAX_LOCAL_FILES,
  MAX_LOCAL_LIBRARY, PACKAGE_PATH,
} from '../../shared/obsidianSync';
import { cacheAccess, cached } from './data/localCache';
import { isLocalUser, isPackagedLocalApp } from './localAccount';
import { drainNativeWrites } from './mobile/nativeStorage';
import { manifestKey } from './data/libraryRepository';
import { describeLocalFile, commitLocalImport, type LocalImportFile } from './localImport';
import { readerIdentities, readerKey } from './readerIdentity';
import { annotationStore } from './annotationSync';
import { documentIdentities, documentStore } from './documentStore';
import { base64ToBytes } from './mobile/filePolicy';
import { runWithConcurrency } from './sync/concurrency';

const LAN_PULL_CONCURRENCY = 4;

export interface LanPairing {
  protocol?: 'https' | 'http';
  libraryId?: string;
  host: string;
  port: number;
  token: string;
  pairingId: string;
  name: string;
}
export interface LanFile {
  path: string;
  hash: string;
  size: number;
}
export interface LanResponse {
  status: number;
  bytes: Uint8Array;
}
export interface LanTransport {
  request(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<LanResponse>;
}
export interface NativeLanBridge {
  version(): number;
  pair(raw: string): boolean;
  unpair?(): void;
  request(raw: string, callback: (event: string) => void): string;
}
declare global {
  interface Window {
    CodeSipLan?: NativeLanBridge;
  }
}
const PAIRING_KEY = 'codesip:lan-pairing';
export { isPrivateHost };
export function parseLanPairing(text: string): LanPairing {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error('配对信息不是有效的 JSON');
  }
  const raw = value as Partial<LanPairing>;
  if (
    !raw ||
    (raw.protocol !== undefined && raw.protocol !== 'http' && raw.protocol !== 'https') ||
    typeof raw.host !== 'string' ||
    typeof raw.port !== 'number' ||
    !Number.isInteger(raw.port) ||
    raw.port < 1024 ||
    raw.port > 65535 ||
    typeof raw.token !== 'string' ||
    !/^csl_[a-zA-Z0-9_-]{16,196}$/.test(raw.token) ||
    typeof raw.pairingId !== 'string' ||
    !/^[a-zA-Z0-9_-]{1,200}$/.test(raw.pairingId) ||
    (raw.libraryId !== undefined &&
      (typeof raw.libraryId !== 'string' || !/^[a-zA-Z0-9_-]{1,200}$/.test(raw.libraryId)))
  )
    throw new Error('配对信息不完整');
  const host = raw.host;
  if (!isPrivateHost(host))
    throw new Error('只允许同一局域网内的电脑地址（10.x / 172.16-31.x / 192.168.x）');
  return {
    host,
    port: raw.port,
    token: raw.token,
    pairingId: raw.pairingId,
    ...(raw.libraryId ? { libraryId: raw.libraryId } : {}),
    ...(raw.protocol ? { protocol: raw.protocol } : {}),
    name: typeof raw.name === 'string' ? raw.name.slice(0, 100) : '',
  };
}

export function loadLanPairing(): LanPairing | undefined {
  try {
    const text = localStorage.getItem(PAIRING_KEY);
    return text ? parseLanPairing(text) : undefined;
  } catch {
    return undefined;
  }
}
export function saveLanPairing(pairing: LanPairing): void {
  localStorage.setItem(PAIRING_KEY, JSON.stringify(pairing));
}
export function clearLanPairing(): void {
  localStorage.removeItem(PAIRING_KEY);
  nativeLanBridge()?.unpair?.();
}

export function nativeLanBridge(): NativeLanBridge | undefined {
  try {
    const bridge = window.CodeSipLan;
    return bridge?.version() === 1 ? bridge : undefined;
  } catch {
    return undefined;
  }
}

function bridgeTransport(bridge: NativeLanBridge): LanTransport {
  return {
    request: (method, path, body) =>
      new Promise<LanResponse>((resolve, reject) => {
        const id = crypto.randomUUID();
        const chunks: Uint8Array[] = [];
        let status = 0;
        let settled = false;
        const fail = (message: string) => {
          if (settled) return;
          settled = true;
          reject(new Error(message));
        };
        let outcome = 'invalid';
        try {
          outcome = bridge.request(
            JSON.stringify({
              id,
              method,
              path,
              body: body === undefined ? '' : JSON.stringify(body),
            }),
            (raw) => {
              try {
                const event = JSON.parse(raw) as {
                  id: string;
                  type: string;
                  status?: number;
                  data?: string;
                  code?: string;
                };
                if (event.id !== id || settled) return;
                if (event.type === 'headers' && Number.isInteger(event.status))
                  status = Number(event.status);
                else if (event.type === 'data' && typeof event.data === 'string')
                  chunks.push(base64ToBytes(event.data));
                else if (event.type === 'end' && !settled) {
                  if (!status) return fail('局域网响应不完整');
                  settled = true;
                  resolve({ status, bytes: concat(chunks) });
                } else if (event.type === 'error')
                  fail(event.code === 'timeout' ? '局域网连接超时' : '局域网连接失败');
              } catch {
                fail('局域网响应无效');
              }
            },
          );
        } catch {
          fail('局域网连接不可用');
        }
        if (outcome !== 'ok') fail(outcome === 'unpaired' ? '请先重新配对' : '局域网连接不可用');
      }),
  };
}

function concat(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export function createTransport(pairing: LanPairing): LanTransport {
  const saved = loadLanPairing();
  if (!saved || JSON.stringify(saved) !== JSON.stringify(parseLanPairing(JSON.stringify(pairing))))
    throw new Error('请先保存配对信息');
  const bridge = nativeLanBridge();
  if (bridge) {
    if (!bridge.pair(JSON.stringify(saved))) throw new Error('配对失败，请检查电脑地址与令牌');
    return bridgeTransport(bridge);
  }
  if (isPackagedLocalApp() || window.CodeSipLan) throw new Error('局域网连接不可用');
  const base = `${saved.protocol || 'http'}://${saved.host}:${saved.port}`;
  return {
    async request(method, path, body, signal) {
      const response = await fetch(`${base}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${pairing.token}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000),
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store',
      });
      return { status: response.status, bytes: new Uint8Array(await response.arrayBuffer()) };
    },
  };
}

function decodeText(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

export class LanClient {
  constructor(
    private readonly pairing: LanPairing,
    private readonly transport: LanTransport = createTransport(pairing),
  ) {}
  private async json<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const response = await this.transport.request(method, path, body);
    if (response.status < 200 || response.status >= 300) {
      let message = `电脑返回 ${response.status}`;
      try {
        const parsed = JSON.parse(decodeText(response.bytes)) as { error?: string };
        if (parsed?.error) message = parsed.error;
      } catch {
        /* Keep the status fallback for non-JSON failures. */
      }
      throw new Error(message);
    }
    return JSON.parse(decodeText(response.bytes)) as T;
  }
  status = () =>
    this.json<{ app: string; version: number; libraryId?: string; name: string; files: number }>('GET', '/status');
  manifest = async () => {
    const result = await this.json<{ files: LanFile[] }>('GET', '/manifest');
    return result.files;
  };
  async file(path: string, signal?: AbortSignal) {
    const response = await this.transport.request(
      'GET',
      `/file?path=${encodeURIComponent(path)}`,
      undefined,
      signal,
    );
    if (response.status !== 200) {
      let message = '电脑上的文件暂时无法读取';
      try {
        const parsed = JSON.parse(decodeText(response.bytes)) as { error?: string };
        if (parsed?.error) message = parsed.error;
      } catch {
        /* Keep the generic message for binary failures. */
      }
      throw new Error(message);
    }
    return response.bytes;
  }
  annotations = (files: { path: string; notes: unknown[] }[]) =>
    this.json<{ written: number }>('POST', '/annotations', { files });
  edit = (input: { path: string; baseHash: string; content: string }) =>
    this.json<{ mode: 'fast-forward' | 'branch'; path: string }>('POST', '/edits', input);
}

export interface LanPullResult {
  library: Manifest['library'];
  added: number;
  updated: number;
  removed: number;
}
export async function pullLanLibrary(
  user: User,
  libraryId: string,
  client: LanClient,
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<LanPullResult> {
  const local = await localNotes(user, libraryId);
  const remote = await client.manifest();
  if (!Array.isArray(remote) || !remote.length || remote.length > MAX_LOCAL_FILES)
    throw new Error('电脑上的文件列表为空或无效，本机库已保留');
  const remotePaths = new Set<string>();
  let total = 0;
  for (const file of remote) {
    if (
      typeof file?.path !== 'string' ||
      cleanLocalPath(file.path) !== file.path ||
      excludedLocalPath(file.path) ||
      file.path === PACKAGE_PATH ||
      remotePaths.has(file.path) ||
      typeof file.hash !== 'string' ||
      !/^[a-f0-9]{64}$/.test(file.hash) ||
      !Number.isSafeInteger(file.size) ||
      file.size < 0 ||
      file.size > MAX_LOCAL_FILE
    )
      throw new Error('电脑上的文件列表无效');
    remotePaths.add(file.path);
    total += file.size;
  }
  if (total > MAX_LOCAL_LIBRARY) throw new Error('电脑上的笔记超过 64 MB，请缩小同步目录');
  if (!remote.some((file) => /\.md$/i.test(file.path))) throw new Error('电脑目录中缺少 Markdown 笔记');
  const prefix = `${user.id}:blob:${libraryId}:`;
  const keys = await cacheAccess<IDBValidKey[]>('readonly', (store) =>
    store.getAllKeys(IDBKeyRange.bound(prefix, prefix + '\uffff')),
  );
  const available = new Set(keys);
  const localByPath = new Map(local.files.map((file) => [file.path, file]));
  const reused = new Set<string>();
  const downloads = remote.filter(({ path, hash, size }) => {
    const old = localByPath.get(path);
    if (old?.hash !== hash || old.size !== size || !available.has(prefix + hash)) return true;
    reused.add(path);
    return false;
  });
  const incoming = new Array<LocalImportFile>(downloads.length);
  let added = 0;
  let updated = 0;
  let completed = 0;
  const controller = new AbortController();
  const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  try {
    await runWithConcurrency(
      downloads,
      LAN_PULL_CONCURRENCY,
      async (file, index) => {
        try {
          combined.throwIfAborted();
          const bytes = await client.file(file.path, combined);
          combined.throwIfAborted();
          if (bytes.byteLength !== file.size) throw new Error('文件大小与电脑不一致，请重试');
          const described = await describeLocalFile(file.path, bytes);
          combined.throwIfAborted();
          if (described.entry.hash !== file.hash) throw new Error('文件校验失败，请重试');
          incoming[index] = described;
          if (localByPath.has(file.path)) updated++;
          else added++;
          onProgress?.(++completed, downloads.length);
        } catch (error) {
          controller.abort(error);
          throw error;
        }
      },
      combined,
    );
  } catch (error) {
    throw controller.signal.reason ?? error;
  }
  signal?.throwIfAborted();
  const { library } = await commitLocalImport(
    user, { name: local.library.name, kind: 'notes', files: incoming },
    { libraryId, expectedRevision: local.library.revision, conflicts: 'overwrite', mirror: true, reused },
  );
  const removed = local.files.filter((file) => !remotePaths.has(file.path)).length;
  return { library, added, updated, removed };
}

async function localNotes(user: User, libraryId: string) {
  if (!isLocalUser(user)) throw new Error('请切换到本机空间');
  const local = await cached<Manifest>(manifestKey(user, libraryId));
  if (!local || local.library.kind !== 'notes' || local.library.id !== libraryId)
    throw new Error('请选择已有本机笔记库');
  return local;
}
export function collectLanAnnotations(
  userId: string,
  libraryId: string,
  paths: Set<string>,
): {
  path: string;
  notes: { line: number; snippet: string; note: string; updatedAt?: number }[];
}[] {
  const files: {
    path: string;
    notes: { line: number; snippet: string; note: string; updatedAt?: number }[];
  }[] = [];
  for (const identity of readerIdentities('annotations', userId, libraryId)) {
    if (!paths.has(identity.path)) continue;
    const store = annotationStore(readerKey('annotations', identity), identity, () => {});
    const snapshot = store.getSnapshot();
    if (snapshot.error) throw new Error(snapshot.error);
    const notes = snapshot.annotations.filter((item) => !item.pendingDelete && item.syncStatus !== 'deleting')
      .map((item) => ({
        line: item.line,
        snippet: item.snippet,
        note: item.note,
        ...(item.updatedAt ? { updatedAt: item.updatedAt } : {}),
      }));
    files.push({ path: identity.path, notes });
  }
  return files;
}

export function collectLanCopies(
  userId: string,
  libraryId: string,
  paths: Set<string>,
): ReaderDocumentCopy[] {
  const copies: ReaderDocumentCopy[] = [];
  for (const identity of documentIdentities(userId, libraryId)) {
    if (!paths.has(identity.path)) continue;
    const { copy, storageError } = documentStore(identity).getSnapshot();
    if (storageError) throw new Error(storageError);
    if (copy) copies.push({ ...copy, path: identity.path });
  }
  return copies;
}

export async function pushLanChanges(
  user: User,
  libraryId: string,
  client: LanClient,
  signal?: AbortSignal,
): Promise<{ annotations: number; edits: number; branches: string[] }> {
  const manifest = await localNotes(user, libraryId);
  let library = manifest.library;
  const paths = new Set(manifest.files.map((file) => file.path).filter((path) => /\.md$/i.test(path)));
  const files = collectLanAnnotations(user.id, libraryId, paths);
  let written = 0;
  for (let index = 0; index < files.length; index += 50) {
    signal?.throwIfAborted();
    const chunk = files.slice(index, index + 50);
    const result = await client.annotations(chunk);
    if (!Number.isSafeInteger(result.written) || result.written < 0 || result.written > chunk.length)
      throw new Error('批注回执无效，请重试');
    written += result.written;
  }
  const copies = collectLanCopies(user.id, libraryId, paths);
  const branches: string[] = [];
  const fastForwards: Array<{ copy: ReaderDocumentCopy; merged: LocalImportFile }> = [];
  let edits = 0;
  for (const copy of copies) {
    signal?.throwIfAborted();
    const { path, baseHash, content } = copy;
    const result = await client.edit({ path, baseHash, content });
    if (result.mode === 'branch' && typeof result.path === 'string' && result.path !== path) {
      branches.push(result.path);
    } else if (result.mode === 'fast-forward' && result.path === path) {
      const merged = await describeLocalFile(path, new TextEncoder().encode(content));
      fastForwards.push({ copy, merged });
    } else {
      throw new Error('编辑版回执无效，已保留本机编辑版');
    }
    edits++;
  }
  if (fastForwards.length) {
    signal?.throwIfAborted();
    const committed = await commitLocalImport(
      user,
      { name: library.name, kind: 'notes', files: fastForwards.map((item) => item.merged) },
      { libraryId, expectedRevision: library.revision, conflicts: 'overwrite' },
    );
    library = committed.library;
    let acknowledged = false;
    try {
      for (const { copy, merged } of fastForwards) {
        const store = documentStore({ userId: user.id, libraryId, path: copy.path });
        store.acknowledgeLanMerge(copy, merged.entry.hash);
        acknowledged = true;
      }
    } finally {
      if (acknowledged) await drainNativeWrites();
    }
  }
  return { annotations: written, edits, branches };
}

export function lanPairingToText(pairing: LanPairing): string {
  return JSON.stringify(pairing);
}
