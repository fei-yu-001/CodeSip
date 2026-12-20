import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createNativeQiqiFetch } from '../web/src/qiqiNative';
import { isPackagedLocalApp } from '../web/src/localAccount';

// Executes the iOS WKWebView shim against a double of the native prompt host.
// The op names and response envelope mirror BridgeRouter.swift; Xcode builds
// check the Swift side, this suite covers the contract the packaged page calls.
const source = readFileSync(
  new URL('../ios/CodeSip/Resources/bridge/native-bridge.js', import.meta.url),
  'utf8',
);
const PREFIX = '__codesip_bridge_v1__';
const ORIGIN = 'http://127.0.0.1:54321';

function base64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

function createHost() {
  const calls: Record<string, unknown> = {};
  const storage = new Map<string, string>();
  const blobs = new Map<string, Uint8Array>();
  let write: { name: string; total: number; data: number[] } | null = null;
  let transfer: { kind: string; name: string; total: number; data: number[] } | null = null;
  let qiqi: { id: string; total: number; data: number[] } | null = null;
  let lan: { total: number; data: number[] } | null = null;
  const qiqiRequests: Record<string, unknown>[] = [];
  const lanRequests: Record<string, unknown>[] = [];
  let qiqiResult = 'ok';
  let lanResult = 'ok';

  const ops: Record<string, (...args: any[]) => unknown> = {
    'storage.version': () => 1,
    'storage.openRead': (name: string) => {
      const value = storage.get(name);
      return value === undefined ? -1 : new TextEncoder().encode(value).length;
    },
    'storage.readChunk': (name: string, offset: number, length: number) => {
      const bytes = new TextEncoder().encode(storage.get(name) ?? '');
      return base64(bytes.subarray(offset, offset + length));
    },
    'storage.beginWrite': (name: string, total: number) => {
      write = { name, total, data: [] };
      return true;
    },
    'storage.writeChunk': (offset: number, encoded: string) => {
      if (!write || offset !== write.data.length) return false;
      write.data.push(...Buffer.from(encoded, 'base64'));
      return true;
    },
    'storage.abortWrite': () => {
      write = null;
      return true;
    },
    'storage.finishWrite': () => {
      if (!write || write.data.length !== write.total) return false;
      storage.set(write.name, new TextDecoder().decode(new Uint8Array(write.data)));
      write = null;
      return true;
    },
    'storage.remove': (name: string) => storage.delete(name),
    'storage.list': () => JSON.stringify([...storage.keys()].sort()),
    'storage.listBlobs': (scope: string) =>
      JSON.stringify(
        [...blobs.keys()]
          .filter((name) => name.startsWith(scope + '.'))
          .map((name) => name.slice(65, 129)),
      ),
    'storage.writeBlob': (name: string, offset: number, total: number, encoded: string) => {
      const chunk = Buffer.from(encoded, 'base64');
      const next = blobs.get(name) ?? new Uint8Array(total);
      next.set(chunk, offset);
      blobs.set(name, next);
      return true;
    },
    'storage.readBlob': (name: string, offset: number, total: number) => {
      const bytes = blobs.get(name);
      if (!bytes || bytes.length !== total) return '';
      return base64(bytes.subarray(offset, Math.min(offset + 48 * 1024, total)));
    },
    'files.version': () => 1,
    'files.events': () => true,
    'files.snapshot': () => '{"error":"","loading":false,"file":{"id":"1","name":"a.md","size":2}}',
    'files.read': () => 'aGk=',
    'files.pendingImport': () => '{"id":"1","name":"a.md","size":2}',
    'files.acknowledgeImport': () => true,
    'files.openLibrary': () => true,
    'files.share': () => true,
    'files.shareTextBegin': (name: string, total: number) => {
      transfer = { kind: 'share', name, total, data: [] };
      return true;
    },
    'files.shareTextChunk': (offset: number, encoded: string) => {
      if (!transfer || offset !== transfer.data.length) return false;
      transfer.data.push(...Buffer.from(encoded, 'base64'));
      return true;
    },
    'files.shareTextEnd': () => {
      calls.shared = [transfer?.name, base64(new Uint8Array(transfer?.data ?? []))];
      transfer = null;
      return true;
    },
    'files.shareStatus': () => 'shown',
    'files.saveTextBegin': (name: string, total: number) => {
      transfer = { kind: 'save', name, total, data: [] };
      return true;
    },
    'files.saveTextChunk': (offset: number, encoded: string) => {
      if (!transfer || offset !== transfer.data.length) return false;
      transfer.data.push(...Buffer.from(encoded, 'base64'));
      return true;
    },
    'files.saveTextEnd': () => {
      calls.saved = [transfer?.name, base64(new Uint8Array(transfer?.data ?? []))];
      transfer = null;
      return true;
    },
    'files.close': () => true,
    'qiqi.version': () => 1,
    'qiqi.beginStart': (total: number) => {
      qiqi = { id: '', total, data: [] };
      return true;
    },
    'qiqi.startChunk': (offset: number, encoded: string) => {
      if (!qiqi || offset !== qiqi.data.length) return false;
      qiqi.data.push(...Buffer.from(encoded, 'base64'));
      return true;
    },
    'qiqi.finishStart': () => {
      if (!qiqi) return 'unavailable';
      const raw = new TextDecoder().decode(new Uint8Array(qiqi.data));
      qiqi = null;
      if (qiqiResult === 'ok') qiqiRequests.push(JSON.parse(raw));
      return qiqiResult;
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
    'lan.beginRequest': (total: number) => {
      lan = { total, data: [] };
      return true;
    },
    'lan.requestChunk': (offset: number, encoded: string) => {
      if (!lan || offset !== lan.data.length) return false;
      lan.data.push(...Buffer.from(encoded, 'base64'));
      return true;
    },
    'lan.finishRequest': () => {
      if (!lan) return 'unavailable';
      const raw = new TextDecoder().decode(new Uint8Array(lan.data));
      lan = null;
      if (lanResult === 'ok') lanRequests.push(JSON.parse(raw));
      return lanResult;
    },
    'ui.setTheme': (theme: string) => {
      calls.themes = [...((calls.themes as string[]) ?? []), theme];
      return true;
    },
  };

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

  return {
    prompt,
    calls,
    storage,
    blobs,
    qiqiRequests,
    lanRequests,
    setQiqiResult: (value: string) => {
      qiqiResult = value;
    },
    setLanResult: (value: string) => {
      lanResult = value;
    },
  };
}

type Listener = (event: Record<string, unknown>) => void;

function createPage(
  origin = ORIGIN,
  options: { top?: unknown; reader?: boolean; document?: unknown } = {},
) {
  const host = createHost();
  const listeners: Listener[] = [];
  const document = options.document ?? {
    addEventListener: (type: string, listener: Listener) => {
      if (type === 'click') listeners.push(listener);
    },
  };
  const window: Record<string, unknown> = {
    prompt: host.prompt,
    __codesipShellOrigin: ORIGIN,
  };
  window.top = options.top ?? window;
  const location = {
    origin,
    pathname: options.reader ? '/local-reader.html' : '/index.html',
  };
  new Function('window', 'location', 'document', source)(window, location, document);
  return {
    window: window as unknown as Record<string, any>,
    host,
    listeners,
  };
}

test('ios shim exposes bridges only for the shell origin and top-level frame', () => {
  const packaged = createPage();
  assert.equal(packaged.window.__codesipPackagedApp, true);
  assert.equal(packaged.window.CodeSipStorage.version(), 1);
  assert.equal(packaged.window.CodeSipFiles.version(), 1);
  assert.equal(packaged.window.CodeSipQiqi.version(), 1);
  assert.equal(packaged.window.CodeSipLan.version(), 1);
  const foreign = createPage('http://127.0.0.1:4319');
  assert.equal(foreign.window.__codesipPackagedApp, undefined);
  assert.equal(foreign.window.CodeSipStorage, undefined);
  assert.equal(foreign.window.CodeSipFiles, undefined);
  assert.equal(foreign.window.CodeSipQiqi, undefined);
  assert.equal(foreign.window.CodeSipLan, undefined);
  const frame = createPage(ORIGIN, { top: {} });
  assert.equal(frame.window.CodeSipFiles, undefined);
  assert.equal(frame.window.CodeSipQiqi, undefined);
  const missing = createHost();
  const bare: Record<string, unknown> = { prompt: missing.prompt };
  bare.top = bare;
  new Function('window', 'location', 'document', source)(bare, { origin: ORIGIN }, {});
  assert.equal(bare.CodeSipFiles, undefined);
});

test('ios reader page only receives the files bridge', () => {
  const reader = createPage(ORIGIN, { reader: true });
  assert.equal(reader.window.CodeSipFiles.version(), 1);
  assert.equal(reader.window.CodeSipStorage, undefined);
  assert.equal(reader.window.CodeSipQiqi, undefined);
  assert.equal(reader.window.CodeSipLan, undefined);
  assert.equal(JSON.parse(reader.window.CodeSipFiles.snapshot()).file.name, 'a.md');
  assert.equal(reader.window.CodeSipFiles.events(), true);
  assert.equal(reader.window.CodeSipFiles.shareStatus(), 'shown');
});

test('ios storage shim streams records and blobs across prompt chunks', () => {
  const { window, host } = createPage();
  const value = '素笺'.repeat(40000);
  assert.equal(window.CodeSipStorage.write('a.json', value), true);
  assert.equal(host.storage.get('a.json'), value);
  assert.equal(window.CodeSipStorage.read('a.json'), value);
  assert.deepEqual(JSON.parse(window.CodeSipStorage.list()), ['a.json']);
  assert.equal(window.CodeSipStorage.remove('a.json'), true);
  assert.equal(window.CodeSipStorage.read('a.json'), '');
  const scope = 'a'.repeat(64);
  const hash = 'b'.repeat(64);
  const name = `${scope}.${hash}.blob`;
  const bytes = new Uint8Array(48 * 1024 + 10).fill(7);
  assert.equal(
    window.CodeSipStorage.writeBlob(name, 0, bytes.length, base64(bytes.subarray(0, 48 * 1024))),
    true,
  );
  assert.equal(
    window.CodeSipStorage.writeBlob(
      name,
      48 * 1024,
      bytes.length,
      base64(bytes.subarray(48 * 1024)),
    ),
    true,
  );
  assert.deepEqual(JSON.parse(window.CodeSipStorage.listBlobs(scope)), [hash]);
  assert.equal(
    window.CodeSipStorage.readBlob(name, 0, bytes.length),
    base64(bytes.subarray(0, 48 * 1024)),
  );
  assert.equal(
    window.CodeSipStorage.readBlob(name, 48 * 1024, bytes.length),
    base64(bytes.subarray(48 * 1024)),
  );
});

test('ios files shim keeps the web bridge contract and chunked transfers', () => {
  const { window, host } = createPage();
  assert.equal(window.CodeSipFiles.pendingImport(), '{"id":"1","name":"a.md","size":2}');
  assert.equal(window.CodeSipFiles.read('1', 0), 'aGk=');
  assert.equal(window.CodeSipFiles.acknowledgeImport('1'), true);
  assert.equal(window.CodeSipFiles.shareText(JSON.stringify({ name: 'a.md', data: 'aGk=' })), true);
  assert.deepEqual(host.calls.shared, ['a.md', 'aGk=']);
  assert.equal(window.CodeSipFiles.saveText('config.json', 'e30='), true);
  assert.deepEqual(host.calls.saved, ['config.json', 'e30=']);
  assert.equal(window.CodeSipFiles.shareText('not json'), false);
  assert.equal(window.CodeSipFiles.saveText('config.json', '***'), false);
});

test('ios qiqi shim streams native events into the web native fetch', async () => {
  const { window, host } = createPage();
  const fetchNative = createNativeQiqiFetch(window.CodeSipQiqi);
  const pending = fetchNative('https://api.example/v1/chat/completions', {
    method: 'POST',
    headers: { authorization: 'Bearer key', 'content-type': 'application/json' },
    body: '{"stream":true}',
    credentials: 'omit',
    redirect: 'error',
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(host.qiqiRequests.length, 1);
  const id = host.qiqiRequests[0].id as string;
  assert.equal(host.qiqiRequests[0].endpoint, 'https://api.example/v1/chat/completions');
  assert.equal(host.qiqiRequests[0].authorization, 'Bearer key');
  assert.equal(host.qiqiRequests[0].body, '{"stream":true}');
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
  assert.equal(host.calls.cancelled, 'other');
});

test('ios qiqi shim releases rejected and cancelled requests', () => {
  const { window, host } = createPage();
  host.setQiqiResult('busy');
  assert.equal(
    window.CodeSipQiqi.start('{"id":"busy-1"}', () => {}),
    'busy',
  );
  assert.equal(
    window.CodeSipQiqi.start('not json', () => {}),
    'unavailable',
  );
  assert.equal(window.CodeSipQiqi.start('{"id":"x"}', 'not a function'), 'invalid');
  const received: string[] = [];
  assert.equal(
    window.CodeSipQiqi.start('{"id":"abc"}', (raw: string) => received.push(raw)),
    'busy',
  );
  window.__codesipQiqiEvent(JSON.stringify({ id: 'abc', type: 'data', data: 'eA==' }));
  assert.equal(received.length, 0);
  host.setQiqiResult('ok');
  assert.equal(
    window.CodeSipQiqi.start('{"id":"abc"}', (raw: string) => received.push(raw)),
    'ok',
  );
  window.CodeSipQiqi.cancel('abc');
  window.__codesipQiqiEvent(JSON.stringify({ id: 'abc', type: 'end' }));
  assert.equal(received.length, 0);
});

test('ios lan shim pairs, streams events and clears on unpair', () => {
  const { window, host } = createPage();
  assert.equal(
    window.CodeSipLan.pair(
      '{"host":"192.168.1.20","port":4319,"token":"csl_abcdefghijklmnop","pairingId":"p1"}',
    ),
    true,
  );
  assert.equal((host.calls.paired as Record<string, unknown>).host, '192.168.1.20');
  const received: string[] = [];
  assert.equal(
    window.CodeSipLan.request(
      JSON.stringify({ id: 'lan-1', method: 'GET', path: '/status', body: '' }),
      (raw: string) => received.push(raw),
    ),
    'ok',
  );
  assert.equal(host.lanRequests.length, 1);
  assert.equal(host.lanRequests[0].path, '/status');
  window.__codesipLanEvent(JSON.stringify({ id: 'lan-1', type: 'headers', status: 200 }));
  window.__codesipLanEvent(JSON.stringify({ id: 'lan-1', type: 'data', data: 'aGk=' }));
  window.__codesipLanEvent(JSON.stringify({ id: 'lan-1', type: 'end' }));
  assert.deepEqual(
    received.map((raw) => JSON.parse(raw).type),
    ['headers', 'data', 'end'],
  );
  window.__codesipLanEvent(JSON.stringify({ id: 'lan-1', type: 'data', data: 'eA==' }));
  assert.equal(received.length, 3);
  window.CodeSipLan.unpair();
  assert.equal(host.calls.unpaired, true);
  window.CodeSipLan.cancelAll();
  assert.equal(host.calls.lanCancelled, true);
  host.setLanResult('unpaired');
  const rejected: string[] = [];
  assert.equal(
    window.CodeSipLan.request(
      JSON.stringify({ id: 'lan-2', method: 'GET', path: '/manifest', body: '' }),
      (raw: string) => rejected.push(raw),
    ),
    'unpaired',
  );
  window.__codesipLanEvent(JSON.stringify({ id: 'lan-2', type: 'error', code: 'timeout' }));
  assert.equal(rejected.length, 0);
  assert.equal(
    window.CodeSipLan.request('not json', () => {}),
    'unavailable',
  );
});

test('ios shim routes blob download anchors to the native save picker', async () => {
  const { window, host, listeners } = createPage();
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
            name === 'href' ? 'blob:http://127.0.0.1:54321/abc' : 'codesip-assistant.json',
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
    const saved = host.calls.saved as [string, string];
    assert.equal(saved[0], 'codesip-assistant.json');
    assert.equal(Buffer.from(saved[1], 'base64').toString('utf8'), '{"name":"七七"}');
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

test('ios shim installs AbortSignal polyfills when missing on the shell origin', async () => {
  const anyDescriptor = Object.getOwnPropertyDescriptor(AbortSignal, 'any');
  const timeoutDescriptor = Object.getOwnPropertyDescriptor(AbortSignal, 'timeout');
  try {
    Object.defineProperty(AbortSignal, 'any', { value: undefined, configurable: true });
    Object.defineProperty(AbortSignal, 'timeout', { value: undefined, configurable: true });
    createPage();
    assert.equal(typeof AbortSignal.any, 'function');
    assert.equal(typeof AbortSignal.timeout, 'function');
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

test('ios shim syncs document data-theme to native bars on the shell origin only', () => {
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
    const trusted = createPage(ORIGIN, { document: doc });
    assert.deepEqual(trusted.host.calls.themes, ['warm-slate']);
    assert.deepEqual(observedOptions?.attributeFilter, ['data-theme']);
    currentTheme = 'sepia-parchment';
    observerCallback?.();
    assert.deepEqual(trusted.host.calls.themes, ['warm-slate', 'sepia-parchment']);
    currentTheme = null;
    observerCallback?.();
    assert.deepEqual(trusted.host.calls.themes, ['warm-slate', 'sepia-parchment', 'paper-light']);
    const foreign = createPage('https://example.com', { document: doc });
    assert.deepEqual(foreign.host.calls.themes, undefined);
  } finally {
    globalThis.MutationObserver = previousObserver;
  }
});

test('packaged detection accepts the shell flag on a loopback origin', () => {
  const previousWindow = (globalThis as Record<string, unknown>).window;
  const previousLocation = (globalThis as Record<string, unknown>).location;
  try {
    (globalThis as Record<string, unknown>).window = { __codesipPackagedApp: true };
    (globalThis as Record<string, unknown>).location = {
      hostname: '127.0.0.1',
      origin: 'http://127.0.0.1:54321',
    };
    assert.equal(isPackagedLocalApp(), true);
    (globalThis as Record<string, unknown>).window = {};
    assert.equal(isPackagedLocalApp(), false);
    (globalThis as Record<string, unknown>).location = {
      hostname: 'codesip-local.invalid',
      origin: 'https://codesip-local.invalid',
    };
    assert.equal(isPackagedLocalApp(), true);
  } finally {
    if (previousWindow === undefined) delete (globalThis as Record<string, unknown>).window;
    else (globalThis as Record<string, unknown>).window = previousWindow;
    if (previousLocation === undefined) delete (globalThis as Record<string, unknown>).location;
    else (globalThis as Record<string, unknown>).location = previousLocation;
  }
});
