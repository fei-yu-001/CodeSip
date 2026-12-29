import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createNativeQiqiFetch } from '../web/src/qiqiNative';

// Executes the Android WebView shim against native doubles for the origin-scoped
// WebMessageListener + onJsPrompt transport and wires the result into the real
// web-side native fetch. Gradle builds & JUnit check the Java side; this suite
// covers the bridge shape the packaged reader actually calls.
const source = readFileSync(
  new URL('../android/app/src/main/assets/bridge/native-bridge.js', import.meta.url),
  'utf8',
);
const ORIGIN = 'https://codesip-local.invalid';
const PREFIX = '__codesip_bridge_v1__';

type Listener = (event: Record<string, unknown>) => void;

function createPage(
  origin = ORIGIN,
  top: unknown = 'self',
  reader = false,
  options: { withMessageListener?: boolean; document?: Record<string, unknown> } = {},
) {
  const calls: Record<string, unknown> = {};
  const messages: Array<{ op: string; args: unknown[] }> = [];
  const listeners: Listener[] = [];
  const requests: Record<string, unknown>[] = [];
  let nextStart = 'ok';
  const lanRequests: Record<string, unknown>[] = [];
  let nextLanResult = 'ok';

  const ops: Record<string, (...args: any[]) => unknown> = {
    'files.version': () => 1,
    'files.events': () => true,
    'files.snapshot': () => '{"error":"","loading":false,"file":{"id":"1","name":"a.md","size":2}}',
    'files.read': () => 'aGk=',
    'files.pendingImport': () => (reader ? '' : '{"id":"1","name":"a.md","size":2}'),
    'files.acknowledgeImport': () => true,
    'files.openLibrary': () => true,
    'files.share': () => true,
    'files.shareText': () => true,
    'files.shareStatus': () => 'shown',
    'files.saveText': (name: string, data: string) => {
      calls.saved = [name, data];
      return true;
    },
    'files.close': () => false,
  };

  if (!reader) {
    Object.assign(ops, {
      'storage.version': () => 1,
      'storage.read': (name: string) => `value:${name}`,
      'storage.write': (name: string, value: string) => {
        calls.storageWrite = [name, value];
        return true;
      },
      'storage.remove': () => true,
      'storage.list': () => '["a.json"]',
      'storage.listBlobs': () => '["b"]',
      'storage.writeBlob': () => true,
      'storage.readBlob': () => 'empty',
      'qiqi.version': () => 1,
      'qiqi.start': (raw: string) => {
        requests.push(JSON.parse(raw));
        return nextStart;
      },
      'qiqi.cancel': (id: string) => {
        calls.cancelled = id;
        return null;
      },
      'lan.version': () => 1,
      'lan.pair': (raw: string) => {
        calls.paired = JSON.parse(raw);
        return true;
      },
      'lan.unpair': () => {
        calls.unpaired = true;
        return null;
      },
      'lan.cancelAll': () => {
        calls.lanCancelled = true;
        return null;
      },
      'lan.request': (raw: string) => {
        lanRequests.push(JSON.parse(raw));
        return nextLanResult;
      },
      'ui.setTheme': (theme: string) => {
        calls.themes = [...((calls.themes as string[]) ?? []), theme];
        return null;
      },
    });
  }

  const prompt = (message: unknown): string | null => {
    if (typeof message !== 'string' || !message.startsWith(PREFIX)) return null;
    try {
      const { op, args } = JSON.parse(message.slice(PREFIX.length)) as {
        op: string;
        args?: unknown[];
      };
      const handler = ops[op];
      if (!handler) return JSON.stringify({ ok: false });
      return JSON.stringify({ ok: true, value: handler(...(args ?? [])) });
    } catch {
      return JSON.stringify({ ok: false });
    }
  };

  const messagePort = {
    postMessage: (raw: string) => {
      const parsed = JSON.parse(raw) as { op: string; args?: unknown[] };
      messages.push({ op: parsed.op, args: parsed.args ?? [] });
      const handler = ops[parsed.op];
      if (handler) handler(...(parsed.args ?? []));
    },
  };

  const document = options.document ?? {
    addEventListener: (type: string, listener: Listener) => {
      if (type === 'click') listeners.push(listener);
    },
  };
  const window: Record<string, unknown> = { prompt };
  if (options.withMessageListener !== false) {
    window.CodeSipNativeMessage = messagePort;
  }
  window.top = top === 'self' ? window : top;
  const location = {
    origin,
    pathname: reader ? '/local-reader.html' : '/index.html',
  };
  const run = new Function('window', 'location', 'document', source);
  run(window, location, document);
  return {
    window: window as unknown as Record<string, any>,
    calls,
    messages,
    requests,
    lanRequests,
    listeners,
    rejectNextStart: (value: string) => {
      nextStart = value;
    },
    rejectNextLan: (value: string) => {
      nextLanResult = value;
    },
  };
}

test('android shim exposes bridges only to the packaged top-level page and never uses addJavascriptInterface globals', () => {
  assert.equal(source.includes('CodeSipNativeStorage'), false);
  assert.equal(source.includes('CodeSipNativeFiles'), false);
  assert.equal(source.includes('CodeSipNativeQiqi'), false);
  assert.equal(source.includes('CodeSipNativeLan'), false);
  assert.equal(source.includes('CodeSipNativeUi'), false);

  const packaged = createPage();
  assert.equal(packaged.window.CodeSipStorage.version(), 1);
  assert.equal(packaged.window.CodeSipFiles.version(), 1);
  assert.equal(packaged.window.CodeSipQiqi.version(), 1);
  assert.equal(packaged.window.CodeSipLan.version(), 1);

  const foreign = createPage('https://example.com');
  assert.equal(foreign.window.CodeSipStorage, undefined);
  assert.equal(foreign.window.CodeSipFiles, undefined);
  assert.equal(foreign.window.CodeSipQiqi, undefined);
  assert.equal(foreign.window.CodeSipLan, undefined);

  const frame = createPage(ORIGIN, {});
  assert.equal(frame.window.CodeSipStorage, undefined);
  assert.equal(frame.window.CodeSipFiles, undefined);
  assert.equal(frame.window.CodeSipQiqi, undefined);
  assert.equal(frame.window.CodeSipLan, undefined);
});

test('android reader page only receives the files bridge', () => {
  const reader = createPage(ORIGIN, 'self', true);
  assert.equal(reader.window.CodeSipFiles.version(), 1);
  assert.equal(reader.window.CodeSipStorage, undefined);
  assert.equal(reader.window.CodeSipQiqi, undefined);
  assert.equal(reader.window.CodeSipLan, undefined);
  assert.equal(JSON.parse(reader.window.CodeSipFiles.snapshot()).file.name, 'a.md');
  assert.equal(reader.window.CodeSipFiles.pendingImport(), '');
});

test('android storage and files shims keep the web bridge contract', () => {
  const { window, calls } = createPage();
  assert.equal(window.CodeSipStorage.read('x.json'), 'value:x.json');
  assert.equal(window.CodeSipStorage.write('x.json', 'v'), true);
  assert.deepEqual(calls.storageWrite, ['x.json', 'v']);
  assert.equal(window.CodeSipStorage.list(), '["a.json"]');
  assert.equal(window.CodeSipStorage.listBlobs('a'.repeat(64)), '["b"]');
  assert.equal(window.CodeSipFiles.pendingImport(), '{"id":"1","name":"a.md","size":2}');
  assert.equal(window.CodeSipFiles.read('1', 0), 'aGk=');
  assert.equal(window.CodeSipFiles.events(), true);
  assert.equal(window.CodeSipFiles.shareStatus(), 'shown');
  assert.equal(window.CodeSipFiles.saveText('config.json', 'e30='), true);
  assert.deepEqual(calls.saved, ['config.json', 'e30=']);
});

test('android qiqi shim streams native events into the web native fetch', async () => {
  const { window, requests, calls, messages } = createPage();
  const fetchNative = createNativeQiqiFetch(window.CodeSipQiqi);
  const pending = fetchNative('https://api.example/v1/chat/completions', {
    method: 'POST',
    headers: { authorization: 'Bearer key', 'content-type': 'application/json' },
    body: '{"stream":true}',
    credentials: 'omit',
    redirect: 'error',
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(requests.length, 1);
  const id = requests[0].id as string;
  assert.equal(requests[0].endpoint, 'https://api.example/v1/chat/completions');
  assert.equal(requests[0].authorization, 'Bearer key');
  assert.equal(requests[0].body, '{"stream":true}');
  window.__codesipQiqiEvent(
    JSON.stringify({ id, type: 'headers', status: 200, contentType: 'text/event-stream' }),
  );
  window.__codesipQiqiEvent(JSON.stringify({ id, type: 'data', data: 'aGk=' }));
  window.__codesipQiqiEvent(JSON.stringify({ id, type: 'end' }));
  const response = await pending;
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'hi');
  window.__codesipQiqiEvent(JSON.stringify({ id, type: 'data', data: 'eA==' }));
  assert.equal(window.CodeSipQiqi.cancel('other'), undefined);
  assert.equal(calls.cancelled, 'other');
  assert.deepEqual(messages[messages.length - 1], { op: 'qiqi.cancel', args: ['other'] });
});

test('android qiqi shim releases rejected and cancelled requests', async () => {
  const { window, rejectNextStart } = createPage();
  rejectNextStart('busy');
  assert.equal(window.CodeSipQiqi.start('{"id":"busy-1"}', () => {}), 'busy');
  assert.equal(window.CodeSipQiqi.start('not json', () => {}), 'unavailable');
  assert.equal(window.CodeSipQiqi.start('{"id":"x"}', 'not a function'), 'invalid');
  const received: string[] = [];
  assert.equal(
    window.CodeSipQiqi.start('{"id":"abc"}', (raw: string) => received.push(raw)),
    'busy',
  );
  window.__codesipQiqiEvent(JSON.stringify({ id: 'abc', type: 'data', data: 'eA==' }));
  assert.equal(received.length, 0);
  rejectNextStart('ok');
  assert.equal(
    window.CodeSipQiqi.start('{"id":"abc"}', (raw: string) => received.push(raw)),
    'ok',
  );
  window.CodeSipQiqi.cancel('abc');
  window.__codesipQiqiEvent(JSON.stringify({ id: 'abc', type: 'end' }));
  assert.equal(received.length, 0);
});

test('android lan shim pairs, streams events and clears on unpair', () => {
  const { window, calls, lanRequests, messages } = createPage();
  assert.equal(
    window.CodeSipLan.pair('{"host":"192.168.1.20","port":4319,"token":"csl_abcdefghijklmnop","pairingId":"p1"}'),
    true,
  );
  assert.equal((calls.paired as Record<string, unknown>).host, '192.168.1.20');
  const received: string[] = [];
  assert.equal(
    window.CodeSipLan.request(
      JSON.stringify({ id: 'lan-1', method: 'GET', path: '/status', body: '' }),
      (raw: string) => received.push(raw),
    ),
    'ok',
  );
  assert.equal(lanRequests.length, 1);
  assert.equal(lanRequests[0].path, '/status');
  window.__codesipLanEvent(JSON.stringify({ id: 'lan-1', type: 'headers', status: 200 }));
  window.__codesipLanEvent(JSON.stringify({ id: 'lan-1', type: 'data', data: 'aGk=' }));
  window.__codesipLanEvent(JSON.stringify({ id: 'lan-1', type: 'end' }));
  assert.deepEqual(received.map((raw) => JSON.parse(raw).type), ['headers', 'data', 'end']);
  window.__codesipLanEvent(JSON.stringify({ id: 'lan-1', type: 'data', data: 'eA==' }));
  assert.equal(received.length, 3);
  window.CodeSipLan.unpair();
  assert.equal(calls.unpaired, true);
  window.CodeSipLan.cancelAll();
  assert.equal(calls.lanCancelled, true);
  assert.deepEqual(messages.slice(-2), [
    { op: 'lan.unpair', args: [] },
    { op: 'lan.cancelAll', args: [] },
  ]);
});

test('android lan shim rejects native failures without keeping callbacks', () => {
  const { window, rejectNextLan } = createPage();
  rejectNextLan('unpaired');
  const received: string[] = [];
  assert.equal(
    window.CodeSipLan.request(
      JSON.stringify({ id: 'lan-2', method: 'GET', path: '/manifest', body: '' }),
      (raw: string) => received.push(raw),
    ),
    'unpaired',
  );
  window.__codesipLanEvent(JSON.stringify({ id: 'lan-2', type: 'error', code: 'timeout' }));
  assert.equal(received.length, 0);
  assert.equal(window.CodeSipLan.request('not json', () => {}), 'unavailable');
});

test('android shim gracefully falls back to origin-verified prompt when WebMessageListener is unavailable', () => {
  const { window, calls, messages } = createPage(ORIGIN, 'self', false, {
    withMessageListener: false,
  });
  assert.equal(window.CodeSipNativeMessage, undefined);
  window.CodeSipQiqi.cancel('old-webview');
  window.CodeSipLan.unpair();
  window.CodeSipLan.cancelAll();
  assert.equal(messages.length, 0);
  assert.equal(calls.cancelled, 'old-webview');
  assert.equal(calls.unpaired, true);
  assert.equal(calls.lanCancelled, true);
});

test('android shim routes blob download anchors to the native save picker', async () => {
  const { window, calls, listeners } = createPage();
  assert.equal(listeners.length, 1);
  const blobBytes = new TextEncoder().encode('{"name":"七七"}');
  const previousFetch = globalThis.fetch;
  globalThis.fetch = (async () => ({
    arrayBuffer: async () => blobBytes.buffer,
  })) as unknown as typeof fetch;
  try {
    let prevented = false;
    let stopped = false;
    listeners[0]({
      target: {
        closest: () => ({
          getAttribute: (name: string) =>
            name === 'href' ? 'blob:https://codesip-local.invalid/abc' : 'codesip-assistant.json',
        }),
      },
      preventDefault: () => {
        prevented = true;
      },
      stopPropagation: () => {
        stopped = true;
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(prevented, true);
    assert.equal(stopped, true);
    const saved = calls.saved as [string, string];
    assert.equal(saved[0], 'codesip-assistant.json');
    assert.equal(Buffer.from(saved[1], 'base64').toString('utf8'), '{"name":"七七"}');
    // Non-blob anchors and non-download targets are left to the browser.
    let otherPrevented = false;
    listeners[0]({
      target: { closest: () => null },
      preventDefault: () => {
        otherPrevented = true;
      },
      stopPropagation: () => {},
    });
    listeners[0]({
      target: {
        closest: () => ({
          getAttribute: (name: string) => (name === 'href' ? 'https://example.com/a' : 'a.json'),
        }),
      },
      preventDefault: () => {
        otherPrevented = true;
      },
      stopPropagation: () => {},
    });
    assert.equal(otherPrevented, false);
    assert.equal(window.CodeSipFiles.version(), 1);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test('android shim installs AbortSignal polyfills when missing on the packaged origin', async () => {
  const anyDescriptor = Object.getOwnPropertyDescriptor(AbortSignal, 'any');
  const timeoutDescriptor = Object.getOwnPropertyDescriptor(AbortSignal, 'timeout');
  try {
    Object.defineProperty(AbortSignal, 'any', { value: undefined, configurable: true });
    Object.defineProperty(AbortSignal, 'timeout', { value: undefined, configurable: true });
    createPage(ORIGIN);
    assert.equal(typeof AbortSignal.any, 'function');
    assert.equal(typeof AbortSignal.timeout, 'function');

    const alreadyAborted = new AbortController();
    const preReason = new Error('already-aborted');
    alreadyAborted.abort(preReason);
    const live = new AbortController();
    const combinedImmediate = AbortSignal.any([live.signal, alreadyAborted.signal]);
    assert.equal(combinedImmediate.aborted, true);
    assert.equal(combinedImmediate.reason, preReason);

    const first = new AbortController();
    const second = new AbortController();
    const combinedLater = AbortSignal.any([first.signal, second.signal]);
    assert.equal(combinedLater.aborted, false);
    const laterReason = new Error('later-abort');
    second.abort(laterReason);
    assert.equal(combinedLater.aborted, true);
    assert.equal(combinedLater.reason, laterReason);

    const timed = AbortSignal.timeout(10);
    assert.equal(timed.aborted, false);
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(timed.aborted, true);
    assert.equal((timed.reason as { name?: string })?.name, 'TimeoutError');
  } finally {
    if (anyDescriptor) Object.defineProperty(AbortSignal, 'any', anyDescriptor);
    else delete (AbortSignal as unknown as Record<string, unknown>).any;
    if (timeoutDescriptor) Object.defineProperty(AbortSignal, 'timeout', timeoutDescriptor);
    else delete (AbortSignal as unknown as Record<string, unknown>).timeout;
  }
});

test('android shim syncs document data-theme to native system bars on trusted origin only', () => {
  const previousObserver = globalThis.MutationObserver;
  let observerCallback: (() => void) | undefined;
  let observedOptions: MutationObserverInit | undefined;
  globalThis.MutationObserver = class {
    constructor(callback: () => void) {
      observerCallback = callback;
    }
    observe(_target: Node, options?: MutationObserverInit) {
      observedOptions = options;
    }
    disconnect() {}
    takeRecords() {
      return [];
    }
  } as unknown as typeof MutationObserver;
  try {
    let currentTheme: string | null = 'warm-slate';
    const doc = {
      documentElement: {
        getAttribute: (name: string) => (name === 'data-theme' ? currentTheme : null),
      },
      addEventListener: () => {},
    };
    const trusted = createPage(ORIGIN, 'self', false, { document: doc });
    assert.deepEqual(trusted.calls.themes, ['warm-slate']);
    assert.deepEqual(observedOptions?.attributeFilter, ['data-theme']);

    currentTheme = 'sepia-parchment';
    observerCallback?.();
    assert.deepEqual(trusted.calls.themes, ['warm-slate', 'sepia-parchment']);

    currentTheme = null;
    observerCallback?.();
    assert.deepEqual(trusted.calls.themes, ['warm-slate', 'sepia-parchment', 'paper-light']);

    const foreign = createPage('https://example.com', 'self', false, { document: doc });
    assert.equal(foreign.calls.themes, undefined);
  } finally {
    globalThis.MutationObserver = previousObserver;
  }
});

test('android shim intercepts detached anchor click for blob downloads', async () => {
  const saved: Array<[string, string]> = [];
  let nativeClicks = 0;
  class FakeAnchor {
    isConnected = false;
    constructor(private attrs: Record<string, string>) {}
    getAttribute(name: string) {
      return this.attrs[name] || '';
    }
    click() {
      nativeClicks++;
    }
  }
  const prompt = (message: unknown): string | null => {
    if (typeof message !== 'string' || !message.startsWith(PREFIX)) return null;
    const { op, args } = JSON.parse(message.slice(PREFIX.length)) as {
      op: string;
      args?: string[];
    };
    if (op === 'files.version') return JSON.stringify({ ok: true, value: 1 });
    if (op === 'files.saveText' && args) {
      saved.push([args[0], args[1]]);
      return JSON.stringify({ ok: true, value: true });
    }
    return JSON.stringify({ ok: false });
  };
  const win: Record<string, unknown> = {
    HTMLAnchorElement: FakeAnchor,
    prompt,
  };
  win.top = win;
  const doc = { addEventListener: () => {} };
  new Function('window', 'location', 'document', source)(
    win,
    { origin: ORIGIN, pathname: '/index.html' },
    doc,
  );
  const previousFetch = globalThis.fetch;
  globalThis.fetch = (async () => ({
    arrayBuffer: async () => new TextEncoder().encode('# 备份').buffer,
  })) as unknown as typeof fetch;
  try {
    const detachedBlob = new FakeAnchor({
      href: 'blob:https://codesip-local.invalid/123',
      download: 'note-我的编辑版.md',
    });
    detachedBlob.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(nativeClicks, 0);
    assert.equal(saved.length, 1);
    assert.equal(saved[0][0], 'note-我的编辑版.md');
    assert.equal(Buffer.from(saved[0][1], 'base64').toString('utf8'), '# 备份');

    const normalLink = new FakeAnchor({ href: 'https://example.com/a', download: 'a.md' });
    normalLink.click();
    assert.equal(nativeClicks, 1);
  } finally {
    globalThis.fetch = previousFetch;
  }
});
