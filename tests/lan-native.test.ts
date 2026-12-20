import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

// Run the real ArkTS bridge with an SDK double: policy, wire shape and lifecycle.
type Events = {
  onHeaderReceive(headers: Record<string, string>): void;
  onDataReceive(bytes: ArrayBuffer): number;
  onStatusCodeReceive?(status: number): void;
};
class Request {
  configuration!: {
    transfer: { autoRedirect: boolean; timeout: object };
    security: { remoteValidation: string };
    tracing: { verbose: boolean; httpEventsHandler: Events };
  };
  constructor(
    public url: string,
    public method: string,
    public headers: Record<string, string>,
    public content?: string,
  ) {}
}
class Session {
  request?: Request;
  closed = 0;
  resolve!: (value: { statusCode: number; headers: Record<string, string> }) => void;
  reject!: (error: object) => void;
  fetch(request: Request) {
    this.request = request;
    return new Promise<{ statusCode: number; headers: Record<string, string> }>(
      (resolve, reject) => {
        this.resolve = resolve;
        this.reject = reject;
      },
    );
  }
  close() {
    this.closed++;
    this.reject?.({ code: 1007900042 });
  }
  get events() {
    return this.request!.configuration.tracing.httpEventsHandler;
  }
  data(value: string | Uint8Array) {
    const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value;
    this.events.onDataReceive(bytes.slice().buffer);
  }
  end(statusCode = 200) {
    this.resolve({ statusCode, headers: {} });
  }
}
const sessions: Session[] = [];
const sdk = {
  rcp: {
    Request,
    createSession: () => {
      const session = new Session();
      sessions.push(session);
      return session;
    },
  },
  util: {
    Base64Helper: class {
      encodeToStringSync(value: Uint8Array) {
        return Buffer.from(value).toString('base64');
      }
    },
  },
};
Object.assign(globalThis, { __lanNativeSDK: sdk });
const compiled = await build({
  entryPoints: ['harmony/entry/src/main/ets/lan/LanSyncBridge.ets'],
  resolveExtensions: ['.ets', '.ts', '.js'],
  loader: { '.ets': 'ts' },
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  plugins: [
    {
      name: 'lan-sdk-double',
      setup(context) {
        context.onResolve({ filter: /^@kit\./ }, (args) => ({ path: args.path, namespace: 'sdk' }));
        context.onLoad({ filter: /.*/, namespace: 'sdk' }, () => ({
          contents:
            'export const { rcp, util } = globalThis.__lanNativeSDK;\nexport const webview = {};',
          loader: 'js',
        }));
      },
    },
  ],
});
const native = await import(
  `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`
);
const app = 'https://codesip-local.invalid/index.html';
const token = 'csl_' + 'a'.repeat(32);

function fixture(t: TestContext) {
  sessions.length = 0;
  const page = { main: app, frame: app };
  const bridge = new native.LanSyncBridge({
    getUrl: () => page.main,
    getLastJavascriptProxyCallingFrameUrl: () => page.frame,
  });
  t.after(() => bridge.cancelAll());
  return { page, bridge };
}
function events() {
  const seen: { type: string; status?: number; data?: string; code?: string }[] = [];
  return {
    seen,
    callback: (raw: string) => seen.push(JSON.parse(raw)),
  };
}
const pair = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({ host: '192.168.1.10', port: 4318, token, pairingId: 'pair-1', ...overrides });

test('pairing accepts private computers only and keeps the token in native memory', (t) => {
  const { bridge } = fixture(t);
  assert.equal(bridge.version(), 1);
  for (const value of [
    pair({ host: '8.8.8.8' }),
    pair({ host: '127.0.0.1' }),
    pair({ host: '169.254.30.10' }),
    pair({ host: '192.168.001.1' }),
    pair({ pairingId: '' }),
    pair({ protocol: 'file' }),
    pair({ host: 'example.com' }),
    pair({ host: '192.168.1.10.evil' }),
    pair({ port: 80 }),
    pair({ port: 70000 }),
    pair({ token: 'short' }),
    pair({ token: 'sk_' + 'a'.repeat(40) }),
  ])
    assert.equal(bridge.pair(value), false, value);
  assert.equal(bridge.pair(pair()), true);
  assert.equal(bridge.pair(pair({ host: '10.0.0.9' })), true);
  assert.equal(bridge.pair(pair({ host: '172.16.4.4' })), true);
  assert.equal(bridge.pair(pair({ host: '172.32.4.4' })), false);
});

test('requests require a pairing, a safe path and a JSON body', (t) => {
  const { bridge } = fixture(t);
  const listener = events();
  assert.equal(
    bridge.request(JSON.stringify({ id: 'get-1', method: 'GET', path: '/status', body: '' }), listener.callback),
    'unpaired',
  );
  bridge.pair(pair());
  for (const raw of [
    { id: 'get-1', method: 'GET', path: '../secret', body: '' },
    { id: 'get-1', method: 'GET', path: '/a/../b', body: '' },
    { id: 'get-1', method: 'GET', path: 'http://other/status', body: '' },
    { id: 'get-1', method: 'GET', path: '//other/status', body: '' },
    { id: 'get-1', method: 'GET', path: '/other', body: '' },
    { id: 'get-1', method: 'PUT', path: '/status', body: '' },
    { id: 'get-1', method: 'POST', path: '/edits', body: 'not json' },
    { id: 'bad id', method: 'GET', path: '/status', body: '' },
  ])
    assert.equal(bridge.request(JSON.stringify(raw), listener.callback), 'invalid', JSON.stringify(raw));
  assert.equal(sessions.length, 0);
  bridge.unpair();
  assert.equal(
    bridge.request(JSON.stringify({ id: 'get-1', method: 'GET', path: '/status', body: '' }), listener.callback),
    'unpaired',
  );
});

test('a GET forwards the bearer token and streams the response once', async (t) => {
  const { bridge } = fixture(t);
  const listener = events();
  bridge.pair(pair());
  assert.equal(
    bridge.request(JSON.stringify({ id: 'get-1', method: 'GET', path: '/status', body: '' }), listener.callback),
    'ok',
  );
  const session = sessions.at(-1)!;
  await Promise.resolve();
  assert.ok(session.request);
  assert.equal(session.request!.url, 'http://192.168.1.10:4318/status');
  assert.equal(session.request!.method, 'GET');
  assert.equal(session.request!.headers.authorization, `Bearer ${token}`);
  assert.equal(session.request!.configuration.transfer.autoRedirect, false);
  assert.equal(session.request!.configuration.tracing.verbose, false);
  session.data('{"app":"codesip-lan"}');
  session.end(200);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(
    listener.seen.map((event) => event.type),
    ['headers', 'data', 'end'],
  );
  assert.equal(listener.seen[0].status, 200);
  assert.equal(Buffer.from(listener.seen[1].data!, 'base64').toString('utf8'), '{"app":"codesip-lan"}');
});

test('a non-2xx status still reaches the client and page teardown closes requests', async (t) => {
  const { bridge } = fixture(t);
  const listener = events();
  bridge.pair(pair());
  bridge.request(JSON.stringify({ id: 'post-1', method: 'POST', path: '/edits', body: '{"a":1}' }), listener.callback);
  const session = sessions.at(-1)!;
  await Promise.resolve();
  assert.equal(session.request!.method, 'POST');
  assert.equal(session.request!.headers['content-type'], 'application/json');
  assert.match(session.request!.content || '', /"a":1/);
  session.data('{"error":"提交失败"}');
  session.end(409);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(listener.seen[0].status, 409);
  assert.match(Buffer.from(listener.seen[1].data!, 'base64').toString('utf8'), /提交失败/);
  bridge.cancelAll();
  assert.equal(session.closed, 1);
});
