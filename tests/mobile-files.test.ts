import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { build } from 'esbuild';
import { shareDocument, saveDocument, readNativeFile } from '../web/src/mobile/nativeFiles';
import {
  validateFileName,
  validateFileSize,
  decodeLocalText,
  MAX_TEXT_BYTES,
  FILE_CHUNK_BYTES,
  bytesToBase64,
  base64ToBytes,
} from '../web/src/mobile/filePolicy';

const remote = 'https://sync.example.test/';
const local = 'https://codesip-local.invalid/local-reader.html';
const app = 'https://codesip-local.invalid/index.html';
const source = new Map<
  string,
  { bytes: Uint8Array; size?: number; isFile?: boolean; fail?: boolean }
>();
const handles = new Map<
  number,
  {
    uri: string;
    position: number;
    source?: { bytes: Uint8Array; size?: number; isFile?: boolean; fail?: boolean };
  }
>();
const opens: { uri: string; mode: number }[] = [];
const closed: number[] = [];
const writes: Uint8Array[] = [];
let nextFd = 1;
let ioChunkLimit = Infinity;
let mkdirExists = false;
let shared: object | undefined;
let shareOptions: object | undefined;
let dismiss: (() => void) | undefined;
let incomingRecords: object[] = [];
let pickerSaveUris: string[] = ['file://docs/saved/export.md'];
let lastSaveOptions: { newFileNames?: string[] } | undefined;
const sdk = {
  util: {
    generateRandomUUID: randomUUID,
    Base64Helper: class {
      encodeToStringSync(bytes: Uint8Array) {
        return Buffer.from(bytes).toString('base64');
      }
      decodeSync(text: string) {
        return new Uint8Array(Buffer.from(text, 'base64'));
      }
    },
  },
  hilog: {
    error() {},
    warn() {},
    info() {},
  },
  wantConstant: { Flags: { FLAG_AUTH_READ_URI_PERMISSION: 1 } },
  fileUri: {
    FileUri: class {
      name: string;
      constructor(uri: string) {
        this.name = decodeURIComponent(uri.split('/').at(-1)!);
      }
    },
    getUriFromPath: (value: string) => `file://io.github.feiyu001.codesip${value}`,
  },
  picker: {
    DocumentSaveOptions: class {
      newFileNames?: string[];
    },
    DocumentViewPicker: class {
      constructor(public context?: object) {}
      async save(options?: { newFileNames?: string[] }) {
        lastSaveOptions = options;
        return pickerSaveUris;
      }
    },
  },
  fileIo: {
    OpenMode: { READ_ONLY: 0, WRITE_ONLY: 1, CREATE: 64, TRUNC: 512 },
    async open(uri: string, mode: number) {
      opens.push({ uri, mode });
      if (mode === 0 && !source.has(uri)) throw new Error('no grant');
      const fd = nextFd++;
      handles.set(fd, { uri, position: 0, source: source.get(uri) });
      return { fd };
    },
    async close(file: { fd: number }) {
      closed.push(file.fd);
      handles.delete(file.fd);
    },
    async stat(fd: number) {
      const s = handles.get(fd)!.source!;
      return { size: s.size ?? s.bytes.length, isFile: () => s.isFile !== false };
    },
    async read(fd: number, buffer: ArrayBuffer, options: { offset?: number; length: number }) {
      const handle = handles.get(fd)!;
      const s = handle.source!;
      if (s.fail) throw new Error('read failed');
      assert.equal(options.offset, undefined, 'sequential reads use the descriptor position');
      const chunk = s.bytes.subarray(
        handle.position,
        handle.position + Math.min(options.length, ioChunkLimit),
      );
      new Uint8Array(buffer).set(chunk);
      handle.position += chunk.length;
      return chunk.length;
    },
    async mkdir(_path: string, recursive?: boolean) {
      if (recursive && mkdirExists) {
        const err = new Error('File exists') as Error & { code?: number };
        err.code = 13900015;
        throw err;
      }
    },
    async write(fd: number, buffer: ArrayBuffer, options: { offset?: number; length: number }) {
      assert.equal(options.offset, undefined, 'sequential writes use the descriptor position');
      const chunk = new Uint8Array(buffer).slice(0, Math.min(options.length, ioChunkLimit));
      writes.push(chunk);
      handles.get(fd)!.position += chunk.length;
      return chunk.length;
    },
    async listFile() {
      return [];
    },
  },
  systemShare: {
    SelectionMode: { SINGLE: 0, BATCH: 1 },
    SharePreviewMode: { DEFAULT: 0, DETAIL: 1 },
    async getSharedData() {
      return { getRecords: () => incomingRecords };
    },
    SharedData: class {
      constructor(public record: object) {}
    },
    ShareController: class {
      constructor(data: { record: object }) {
        shared = data.record;
      }
      on(_event: string, callback: () => void) {
        dismiss = callback;
      }
      off() {
        dismiss = undefined;
      }
      async show(_context: object, options: object) {
        shareOptions = options;
      }
    },
  },
};
Object.assign(globalThis, { __codesipFilesSDK: sdk, AppStorage: { setOrCreate() {} } });
const compiled = await build({
  stdin: {
    contents: `export * from './harmony/entry/src/main/ets/files/FilePolicy.ets'; export * from './harmony/entry/src/main/ets/files/FileInbox.ets'; export * from './harmony/entry/src/main/ets/files/FileBridge.ets'; export * from './harmony/entry/src/main/ets/files/LocalAssets.ets'; export * from './harmony/entry/src/main/ets/ui/UiBridge.ets';`,
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  resolveExtensions: ['.ets', '.ts', '.js'],
  loader: { '.ets': 'ts' },
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  plugins: [
    {
      name: 'files-sdk',
      setup(context) {
        context.onResolve({ filter: /^@kit\./ }, (args) => ({ path: args.path, namespace: 'sdk' }));
        context.onLoad({ filter: /.*/, namespace: 'sdk' }, () => ({
          contents:
            'export const { util, fileIo, fileUri, picker, wantConstant, systemShare, hilog } = globalThis.__codesipFilesSDK;',
          loader: 'js',
        }));
      },
    },
  ],
});
const native = await import(
  `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`
);
function reset() {
  native.fileInbox.close();
  source.clear();
  opens.length = 0;
  closed.length = 0;
  handles.clear();
  writes.length = 0;
  shared = undefined;
  shareOptions = undefined;
  lastSaveOptions = undefined;
  pickerSaveUris = ['file://docs/saved/export.md'];
  mkdirExists = false;
  ioChunkLimit = Infinity;
}
function fixture(name: string, content: Uint8Array = new TextEncoder().encode('# 只读原文\r\n')) {
  const uri = `file://com.example.provider/storage/${encodeURIComponent(name)}`;
  source.set(uri, { bytes: content });
  return { action: 'ohos.want.action.viewData', uri, flags: 1 };
}
function bridge(main = local, frame = main) {
  const page = { main, frame };
  const api = new native.FileBridge(
    { getUrl: () => page.main, getLastJavascriptProxyCallingFrameUrl: () => page.frame },
    { cacheDir: '/cache' },
  );
  return { api, page };
}
function appBridge() {
  return bridge(app);
}

test('local file validation rejects traversal, control names, binaries and oversized files', () => {
  for (const name of [
    '../a.md',
    'a/b.md',
    'a\\b.md',
    '.env',
    'a\0.md',
    'a\u202e.md',
    'a.exe',
    'a.md.',
  ]) {
    assert.throws(() => validateFileName(name), name);
    assert.equal(native.validName(name), false, name);
  }
  for (const name of ['复习笔记.md', '课件.markdown', '例子.ts', '资料.zip']) {
    assert.equal(validateFileName(name), name);
    assert.equal(native.validName(name), true);
  }
  assert.throws(() => validateFileSize('a.md', MAX_TEXT_BYTES + 1));
  assert.throws(() => validateFileSize('a.md', NaN));
  assert.throws(() => decodeLocalText(Uint8Array.from([0xff, 0xfe])));
  assert.throws(() => decodeLocalText(Uint8Array.from([0])));
  const text = new TextEncoder().encode('正文 🌱\r\n');
  assert.equal(decodeLocalText(text), '正文 🌱\r\n');
  assert.deepEqual(base64ToBytes(bytesToBase64(text)), text);
  assert.throws(() => base64ToBytes('!!'));
});
test('the declared bundle name matches the application manifest', async () => {
  const { readFile } = await import('node:fs/promises');
  const manifest = JSON.parse(await readFile('harmony/AppScope/app.json5', 'utf8'));
  assert.equal(manifest.app.bundleName, native.BUNDLE_NAME);
  assert.equal(native.BUNDLE_NAME, 'io.github.feiyu001.codesip');
});
test('native policy rejects own private files, ambiguous URIs and non-document pages', () => {
  for (const uri of [
    'file:///etc/key',
    'file://io.github.feiyu001.codesip/data/private/key.md',
    'file://IO.GITHUB.Feiyu001.codesip/data/private/key.md',
    'file://com.x/../key.md',
    'file://com.x/%2e%2e/key.md',
    'file://com.x/a%5cb.md',
    'file://com.x/a.md?path=secret',
    'https://example.org/a.md',
  ])
    assert.equal(native.validIncomingUri(uri), false, uri);
  assert.equal(native.validIncomingUri('file://docs/storage/复习.md'), true);
  for (const page of [
    remote + 'api/libraries/x/file',
    'https://sync.example.test.evil/',
    'https://codesip-local.invalid.evil/local-reader.html',
    remote + '?page=other',
    app + '/escaped',
  ]) {
    const { api } = bridge(page);
    assert.equal(api.version(), 0);
    assert.equal(api.events(), false);
    assert.equal(api.shareText('{}'), false);
    assert.equal(api.snapshot(), '{}');
  }
  assert.equal(bridge(remote, remote + 'api/file').api.version(), 0);
  assert.equal(bridge(local, remote).api.version(), 0);
  assert.equal(bridge(local, app).api.version(), 0, 'surfaces never share a capability');
  assert.equal(bridge(app, app).api.version(), 1);
});
test('file receipt is read-only and transfers exact original bytes across bounded chunks', async () => {
  reset();
  const content = new Uint8Array(FILE_CHUNK_BYTES + 17).fill(65);
  content.set([239, 187, 191, 13, 10]);
  await native.fileInbox.receive(fixture('复习.md', content));
  const { api } = bridge();
  const info = JSON.parse(api.snapshot()).file;
  assert.equal(info.size, content.length);
  assert.equal(info.name, '复习.md');
  const all = Buffer.concat([
    Buffer.from(api.read(info.id, 0), 'base64'),
    Buffer.from(api.read(info.id, FILE_CHUNK_BYTES), 'base64'),
  ]);
  assert.deepEqual(new Uint8Array(all), content);
  assert.equal(api.read(info.id, -1), '');
  assert.equal(api.read(info.id, 1), '');
  assert.equal(api.read('forged-id', 0), '');
  assert.deepEqual(
    opens.map((o) => o.mode),
    [0],
  );
  assert.equal(closed.length, 1);
  assert.equal(
    bridge(remote).api.read(info.id, 0),
    '',
    'an untrusted page cannot read an unselected local file',
  );
});
test('read grant, directory, growing file, large file and failed reads are rejected and closed', async () => {
  reset();
  const missing = fixture('a.md');
  missing.flags = 0;
  await native.fileInbox.receive(missing);
  assert.equal(opens.length, 0);
  for (const options of [
    { size: MAX_TEXT_BYTES + 1 },
    { isFile: false },
    { size: 1 },
    { fail: true },
  ]) {
    const want = fixture('b.md');
    Object.assign(source.get(want.uri)!, options);
    await native.fileInbox.receive(want);
    assert.equal(JSON.parse(native.fileInbox.snapshot()).file, undefined);
    assert.ok(JSON.parse(native.fileInbox.snapshot()).error);
    assert.equal(handles.size, 0);
  }
});
test('hot receipt invalidates old ids and the app receives a staged import only on request', async () => {
  reset();
  await native.fileInbox.receive(fixture('a.md'));
  const localBridge = bridge().api;
  const id = JSON.parse(localBridge.snapshot()).file.id;
  assert.equal(localBridge.openLibrary(id), true);
  assert.equal(JSON.parse(localBridge.snapshot()).file, undefined);
  assert.equal(localBridge.read(id, 0), '', 'the external reader cannot read a staged file');
  assert.equal(localBridge.share(id), false);
  assert.equal(localBridge.pendingImport(), '');
  assert.equal(localBridge.acknowledgeImport(id), false);
  const staged = appBridge().api;
  assert.equal(JSON.parse(staged.pendingImport()).id, id);
  assert.notEqual(staged.read(id, 0), '');
  assert.equal(staged.acknowledgeImport('wrong'), false);
  assert.equal(staged.acknowledgeImport(id), true);
  assert.equal(staged.read(id, 0), '');
  await native.fileInbox.receive(fixture('b.md'));
  assert.equal(localBridge.read(id, 0), '');
  assert.equal(localBridge.openLibrary(id), false);
  assert.equal(staged.pendingImport(), '');
});
test('share reception accepts exactly one authorized file and does not read content URIs', async () => {
  reset();
  const want = fixture('a.md');
  incomingRecords = [{ uri: want.uri }];
  await native.fileInbox.receive({ action: 'ohos.want.action.sendData' });
  assert.equal(JSON.parse(native.fileInbox.snapshot()).file.name, 'a.md');
  incomingRecords = [{ uri: want.uri }, { uri: want.uri }];
  await native.fileInbox.receive({ action: 'ohos.want.action.sendData' });
  assert.equal(JSON.parse(native.fileInbox.snapshot()).file, undefined);
  incomingRecords = [{ content: '<script>evil()</script>' }];
  await native.fileInbox.receive({ action: 'ohos.want.action.sendData' });
  assert.equal(JSON.parse(native.fileInbox.snapshot()).file, undefined);
});
test('sharing exports only chosen bytes to an isolated file and never treats dismiss as delivery', async () => {
  reset();
  const original = new TextEncoder().encode('# 复习\r\n');
  await native.fileInbox.receive(fixture('课件.md', original));
  const api = bridge().api;
  const id = JSON.parse(api.snapshot()).file.id;
  assert.equal(api.share(id), true);
  assert.equal(api.share(id), false);
  for (let i = 0; i < 30 && !shared; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  const record = shared as { uri: string; utd: string; title: string };
  assert.match(
    record.uri,
    new RegExp(
      `^file://${native.BUNDLE_NAME.replaceAll('.', '\\.')}/cache/codesip-share/[a-z0-9-]{36}/课件\\.md$`,
    ),
  );
  assert.equal(record.utd, 'general.markdown');
  assert.deepEqual(new Uint8Array(Buffer.concat(writes)), original);
  dismiss!();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(api.shareStatus(), 'closed');
  assert.equal(api.shareText(JSON.stringify({ name: 'a.md', data: 'QQ==' })), false);
  assert.equal(
    bridge(remote).api.shareText(JSON.stringify({ name: '../secret.md', data: 'QQ==' })),
    false,
  );
  assert.equal(bridge(remote).api.shareText(JSON.stringify({ name: 'a.md', data: '!!!!' })), false);
});

test('partial native reads and writes preserve every byte of a multi-chunk file', async () => {
  reset();
  ioChunkLimit = 4093;
  const original = Uint8Array.from(
    { length: FILE_CHUNK_BYTES * 2 + 19 },
    (_, index) => index % 251,
  );
  await native.fileInbox.receive(fixture('partial.txt', original));
  const api = bridge().api;
  const info = JSON.parse(api.snapshot()).file;
  assert.equal(info.size, original.length);
  const received: Buffer[] = [];
  for (let offset = 0; offset < original.length; offset += FILE_CHUNK_BYTES)
    received.push(Buffer.from(api.read(info.id, offset), 'base64'));
  assert.deepEqual(new Uint8Array(Buffer.concat(received)), original);
  assert.equal(api.share(info.id), true);
  for (let i = 0; i < 80 && !shared; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(shared);
  assert.deepEqual(new Uint8Array(Buffer.concat(writes)), original);
  assert.equal(handles.size, 0);
  dismiss!();
  await new Promise((resolve) => setTimeout(resolve, 0));
});

test('packaged local reader serves only bundled assets and denies network and path escapes', () => {
  class Response {
    code = 0;
    headers: { headerKey: string; headerValue: string }[] = [];
    data: unknown;
    setResponseCode(code: number) {
      this.code = code;
    }
    setResponseHeader(headers: { headerKey: string; headerValue: string }[]) {
      this.headers = headers;
    }
    setResponseData(data: unknown) {
      this.data = data;
    }
    setReasonMessage() {}
    setResponseEncoding() {}
    setResponseMimeType() {}
  }
  Object.assign(globalThis, { WebResourceResponse: Response });
  const paths: string[] = [];
  const context = {
    resourceManager: {
      getRawFileContentSync(path: string) {
        paths.push(path);
        return new Uint8Array([65]);
      },
    },
  };
  for (const url of [
    'https://outside.invalid/x',
    'https://codesip-local.invalid/../private',
    'https://codesip-local.invalid/assets/%2e%2e/secret.js',
    'https://codesip-local.invalid/secret',
    'https://codesip-local.invalid/local-reader/assets/old.js',
    'https://codesip-local.invalid.evil/assets/x.js',
  ]) {
    const response = native.localAsset(
      { getRequestUrl: () => url, getRequestMethod: () => 'GET' },
      context,
    );
    assert.equal(response.code, 404);
    assert.equal(paths.length, 0);
  }
  const response = native.localAsset(
    { getRequestUrl: () => local, getRequestMethod: () => 'GET' },
    context,
  );
  assert.equal(response.code, 200);
  assert.deepEqual(paths, ['app/local-reader.html']);
  const policy = response.headers.find(
    (h: { headerKey: string }) => h.headerKey === 'Content-Security-Policy',
  ).headerValue;
  assert.match(policy, /connect-src 'none'/);
  assert.match(policy, /frame-ancestors 'none'/);
  const post = native.localAsset(
    { getRequestUrl: () => local, getRequestMethod: () => 'POST' },
    context,
  );
  assert.equal(post.code, 404);
  for (const asset of [
    'markdown.worker-5VwYNJVM.js',
    'local-reader-CPpm0m83.css',
    'KaTeX_Main-Regular-B22Nviop.woff2',
  ]) {
    const bundled = native.localAsset(
      {
        getRequestUrl: () => 'https://codesip-local.invalid/assets/' + asset,
        getRequestMethod: () => 'GET',
      },
      context,
    );
    assert.equal(bundled.code, 200, asset);
    assert.equal(paths.at(-1), 'app/assets/' + asset);
  }
  const appEntry = native.localAsset(
    { getRequestUrl: () => 'https://codesip-local.invalid/index.html', getRequestMethod: () => 'GET' },
    context,
  );
  assert.equal(appEntry.code, 200);
  const appPolicy = appEntry.headers.find(
    (h: { headerKey: string }) => h.headerKey === 'Content-Security-Policy',
  ).headerValue;
  assert.match(appPolicy, /frame-src 'self'/);
  assert.match(appPolicy, /script-src 'self'/);
  assert.equal(paths.at(-1), 'app/index.html');
  const sandboxEntry = native.localAsset(
    {
      getRequestUrl: () => 'https://codesip-local.invalid/widget-sandbox.html',
      getRequestMethod: () => 'GET',
    },
    context,
  );
  assert.equal(sandboxEntry.code, 200);
  const sandboxPolicy = sandboxEntry.headers.find(
    (h: { headerKey: string }) => h.headerKey === 'Content-Security-Policy',
  ).headerValue;
  assert.match(sandboxPolicy, /sandbox allow-scripts/);
  assert.match(sandboxPolicy, /default-src 'none'/);
  assert.match(sandboxPolicy, /script-src 'unsafe-inline'/);
  assert.match(sandboxPolicy, /frame-ancestors 'self'/);
  assert.equal(paths.at(-1), 'app/widget-sandbox.html');
  const external = native.localAsset(
    { getRequestUrl: () => 'https://server.example/api/status', getRequestMethod: () => 'GET' },
    context,
    true,
  );
  assert.equal(external, null);
});

test('app share handles near-limit text and reports native failure without leaking to other frames', async () => {
  reset();
  const sharedApp = appBridge();
  const data = Buffer.alloc(MAX_TEXT_BYTES, 65).toString('base64');
  assert.equal(sharedApp.api.shareText(JSON.stringify({ name: '正文.md', data })), true);
  for (let i = 0; i < 80 && !shared; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(Buffer.concat(writes).length, MAX_TEXT_BYTES);
  dismiss!();
  await new Promise((resolve) => setTimeout(resolve, 0));
  sharedApp.page.frame = app + 'api/libraries/attacker/file';
  assert.equal(sharedApp.api.shareText(JSON.stringify({ name: '正文.md', data })), false);
});

test('share transport stops after account cancellation and surfaces native asynchronous failure', async (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  let sent = 0;
  const bridge = {
    version: () => 1,
    shareText: () => {
      sent++;
      return true;
    },
    shareStatus: () => 'error',
  };
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { CodeSipFiles: bridge },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  const controller = new AbortController();
  class DelayedBlob extends Blob {
    override async arrayBuffer() {
      controller.abort();
      return new ArrayBuffer(0);
    }
  }
  await assert.rejects(shareDocument('a.md', new DelayedBlob(['source']), controller.signal), {
    name: 'AbortError',
  });
  assert.equal(sent, 0);
  await assert.rejects(shareDocument('a.md', new Blob(['source'])), /无法分享/);
  assert.equal(sent, 1);
});

test('file bridge rejects short, oversized or malformed chunks instead of importing corrupt content', async (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  let chunk = '';
  const bridge = { version: () => 1, read: () => chunk };
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { CodeSipFiles: bridge },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  const info = { id: 'native-file-00000001', name: 'a.md', size: 10 };
  for (const bad of [
    '',
    '!!!!',
    Buffer.alloc(11).toString('base64'),
    'A'.repeat(FILE_CHUNK_BYTES * 2),
  ]) {
    chunk = bad;
    await assert.rejects(readNativeFile(info));
  }
  chunk = Buffer.alloc(10, 65).toString('base64');
  assert.equal(await (await readNativeFile(info)).text(), 'AAAAAAAAAA');
});

test('native receipt notifications carry no document data and unsubscribe cleanly', async () => {
  reset();
  const calls: unknown[][] = [];
  const states: { loading?: boolean; error?: string; file?: { id: string } }[] = [];
  const unsubscribe = native.fileInbox.subscribe((...args: unknown[]) => {
    calls.push(args);
    states.push(JSON.parse(native.fileInbox.snapshot()));
  });
  try {
    assert.equal(bridge().api.events(), true);
    await native.fileInbox.receive(fixture('通知.md'));
    assert.equal(states.length, 2);
    assert.equal(states[0].loading, true);
    assert.equal(states[1].loading, false);
    assert.ok(states[1].file?.id);
    assert.equal(bridge().api.openLibrary(states[1].file!.id), true);
    assert.equal(states.length, 3);
    assert.ok(appBridge().api.pendingImport());
    await native.fileInbox.receive({ ...fixture('拒绝.md'), flags: 0 });
    assert.ok(states.at(-1)?.error);
    assert.ok(calls.every((args) => args.length === 0));
  } finally {
    unsubscribe();
  }
  const count = calls.length;
  native.fileInbox.close();
  assert.equal(calls.length, count);
});

test('harmony share tolerates existing codesip-share root directory (EEXIST 13900015)', async () => {
  reset();
  mkdirExists = true;
  const sharedApp = appBridge();
  const payload = Buffer.from('# existing share dir\n', 'utf8');
  assert.equal(
    sharedApp.api.shareText(JSON.stringify({ name: 'demo.md', data: payload.toString('base64') })),
    true,
  );
  for (let i = 0; i < 40 && !shared; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(shared);
  assert.deepEqual(shareOptions, { selectionMode: 0, previewMode: 0 });
  assert.deepEqual(Buffer.concat(writes), payload);
  dismiss!();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(sharedApp.api.shareStatus(), 'closed');
});

test('harmony saveText validates inputs and writes through DocumentViewPicker', async () => {
  reset();
  const sharedApp = appBridge();
  const content = Buffer.from('# 编辑备份\n', 'utf8');
  assert.equal(sharedApp.api.saveText('../escape.md', content.toString('base64')), false);
  assert.equal(sharedApp.api.saveText('archive.zip', content.toString('base64')), false);
  assert.equal(bridge(local).api.saveText('note.md', content.toString('base64')), false);
  assert.equal(sharedApp.api.saveText('note-我的编辑版.md', content.toString('base64')), true);
  for (let i = 0; i < 40 && writes.length === 0; i++)
    await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(lastSaveOptions?.newFileNames, ['note-我的编辑版.md']);
  assert.deepEqual(Buffer.concat(writes), content);
  assert.equal(handles.size, 0);
});

test('web saveDocument prefers native saveText when available', async (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const saved: Array<[string, string]> = [];
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      CodeSipFiles: {
        version: () => 1,
        saveText: (name: string, encoded: string) => {
          saved.push([name, encoded]);
          return true;
        },
      },
    },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  const mode = await saveDocument('config.json', new Blob(['{"ok":true}']));
  assert.equal(mode, 'native');
  assert.equal(saved.length, 1);
  assert.equal(saved[0][0], 'config.json');
  assert.equal(Buffer.from(saved[0][1], 'base64').toString('utf8'), '{"ok":true}');
});

test('harmony UiBridge syncs window background and system bar colors only for trusted app', () => {
  const bgCalls: string[] = [];
  const barCalls: Array<Record<string, string>> = [];
  native.windowTheme.bind({
    setWindowBackgroundColor: (color: string) => bgCalls.push(color),
    setWindowSystemBarProperties: async (props: Record<string, string>) => {
      barCalls.push(props);
    },
  });
  const trustedUi = new native.UiBridge({
    getUrl: () => app,
    getLastJavascriptProxyCallingFrameUrl: () => app,
  });
  const untrustedUi = new native.UiBridge({
    getUrl: () => local,
    getLastJavascriptProxyCallingFrameUrl: () => local,
  });
  assert.equal(trustedUi.version(), 1);
  assert.equal(untrustedUi.version(), 0);
  assert.equal(untrustedUi.setTheme('warm-slate'), false);
  assert.equal(trustedUi.setTheme('warm-slate'), true);
  assert.equal(bgCalls.at(-1), '#141518');
  assert.equal(barCalls.at(-1)?.statusBarContentColor, '#E5FFFFFF');
  assert.equal(trustedUi.setTheme('sepia-parchment'), true);
  assert.equal(bgCalls.at(-1), '#EFE6D5');
  assert.equal(barCalls.at(-1)?.statusBarContentColor, '#2A241B');
  assert.equal(trustedUi.setTheme('paper-light'), true);
  assert.equal(bgCalls.at(-1), '#F8F6F0');
  assert.equal(barCalls.at(-1)?.statusBarContentColor, '#1C1B18');
});
