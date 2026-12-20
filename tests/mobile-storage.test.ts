import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const files = new Map<string, string>();
const directories = new Set<string>(['/data', '/data/userdata']);
const handles = new Map<number, { path: string; chunks: Buffer[]; read: boolean }>();
let writeLimit = Infinity;
let nextFd = 1;
let failNextRename = false;
const trace: string[] = [];

const fileIo = {
  OpenMode: { READ_ONLY: 0, WRITE_ONLY: 1, CREATE: 64, TRUNC: 1024, APPEND: 2048 },
  openSync(path: string, mode: number) {
    trace.push(`open:${path}`);
    if (mode & 64) {
      const parent = path.slice(0, path.lastIndexOf('/'));
      if (!directories.has(parent)) throw new Error('missing directory');
    }
    const chunks = mode & 2048 ? [Buffer.from(files.get(path)!, 'latin1')] : [];
    handles.set(nextFd, { path, chunks, read: mode === 0 });
    return { fd: nextFd++ };
  },
  statSync(path: string) {
    return { size: files.get(path)!.length };
  },
  readSync(fd: number, value: ArrayBuffer, options: { offset: number }) {
    return Buffer.from(files.get(handles.get(fd)!.path)!, 'latin1')
      .copy(Buffer.from(value), 0, options.offset);
  },
  writeSync(fd: number, value: ArrayBuffer) {
    const handle = handles.get(fd)!;
    const chunk = Buffer.from(value).subarray(0, writeLimit);
    handle.chunks.push(chunk);
    return chunk.length;
  },
  fsyncSync(fd: number) {
    trace.push(`fsync:${fd}`);
  },
  closeSync(file: { fd: number }) {
    const handle = handles.get(file.fd);
    if (!handle) throw new Error('bad descriptor');
    if (!handle.read) files.set(handle.path, Buffer.concat(handle.chunks).toString('latin1'));
    handles.delete(file.fd);
  },
  readTextSync(path: string) {
    const value = files.get(path);
    if (value === undefined) throw new Error('no such file');
    return Buffer.from(value, 'latin1').toString('utf8');
  },
  accessSync(path: string) {
    return files.has(path) || directories.has(path);
  },
  listFileSync(path: string) {
    if (!directories.has(path)) throw new Error('no such directory');
    return [...files.keys()]
      .filter((name) => name.slice(0, name.lastIndexOf('/')) === path)
      .map((name) => name.slice(name.lastIndexOf('/') + 1));
  },
  mkdirSync(path: string) {
    directories.add(path);
    trace.push(`mkdir:${path}`);
  },
  renameSync(from: string, to: string) {
    if (failNextRename) {
      failNextRename = false;
      throw new Error('existing target');
    }
    const value = files.get(from);
    if (value === undefined) throw new Error('missing source');
    files.set(to, value);
    files.delete(from);
    trace.push(`rename:${from}->${to}`);
  },
  unlinkSync(path: string) {
    if (!files.delete(path)) throw new Error('no such file');
    trace.push(`unlink:${path}`);
  },
};

Object.assign(globalThis, {
  __codesipStorageSDK: {
    fileIo,
    common: {},
    util: {
      TextEncoder: class { encodeInto(value: string) { return new TextEncoder().encode(value); } },
      Base64Helper: class {
        decodeSync(value: string) { return new Uint8Array(Buffer.from(value, 'base64')); }
        encodeToStringSync(value: Uint8Array) { return Buffer.from(value).toString('base64'); }
      },
    },
  },
});
const compiled = await build({
  stdin: {
    contents: `export * from './harmony/entry/src/main/ets/files/StorageBridge.ets';`,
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
      name: 'storage-sdk',
      setup(context) {
        context.onResolve({ filter: /^@kit\./ }, (args) => ({ path: args.path, namespace: 'sdk' }));
        context.onLoad({ filter: /.*/, namespace: 'sdk' }, () => ({
          contents: 'export const { fileIo, common, util } = globalThis.__codesipStorageSDK;',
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
const root = '/data/userdata';

function reset() {
  files.clear();
  directories.clear();
  directories.add('/data');
  directories.add(root);
  handles.clear();
  trace.length = 0;
  failNextRename = false;
  writeLimit = Infinity;
}
function bridge(main = app, frame = main) {
  const page = { main, frame };
  return new native.StorageBridge(
    { getUrl: () => page.main, getLastJavascriptProxyCallingFrameUrl: () => page.frame },
    { filesDir: '/data' },
  );
}

test('storage names reject traversal, separators and hidden files', () => {
  for (const name of [
    '',
    '.hidden',
    '..',
    'a/b.json',
    'a\\b.json',
    'a..b.json',
    '../data/x.json',
    'a\u0000b',
    'x'.repeat(200),
  ])
    assert.equal(native.validStorageName(name), false, name);
  assert.equal(native.validStorageName('a1b2c3.json'), true);
  assert.equal(native.validStorageName(`${'0'.repeat(64)}.json`), true);
});

test('storage bridge only answers the packaged app main frame', () => {
  reset();
  for (const [main, frame] of [
    ['https://other.example/', 'https://other.example/'],
    ['https://codesip-local.invalid/local-reader.html', app],
    [app, 'https://codesip-local.invalid.evil/'],
    [app, 'https://codesip-local.invalid/'],
    ['https://codesip-local.invalid/other.html#/notes/x', app],
  ]) {
    const api = bridge(main, frame);
    assert.equal(api.version(), 0, `${main} ${frame}`);
    assert.equal(api.write('a.json', 'x'), false);
    assert.deepEqual(JSON.parse(api.list()), []);
    assert.equal(api.read('a.json'), '');
  }
  assert.equal(bridge().version(), 1);
  assert.equal(bridge('https://codesip-local.invalid/#/notes/x').version(), 1);
});

test('writes are atomic, readable, replaceable and never leave a temporary file', () => {
  reset();
  const api = bridge();
  assert.equal(api.write('record.json', '{"v":1}'), true);
  assert.deepEqual([...files.keys()], [`${root}/record.json`]);
  assert.equal(files.get(`${root}/record.json`), '{"v":1}');
  assert.ok(trace.includes(`mkdir:${root}`));
  assert.ok(
    !trace.includes(`open:${root}/record.json`),
    'the final name is never written directly',
  );
  assert.ok(trace.includes(`open:${root}/record.json.tmp`));
  assert.equal(api.read('record.json'), '{"v":1}');
  assert.equal(api.write('record.json', '{"v":2}'), true);
  assert.equal(api.read('record.json'), '{"v":2}');
  assert.equal(files.has(`${root}/record.json.tmp`), false);
});

test('a failed rename or stalled write keeps the complete previous version', () => {
  reset();
  const api = bridge();
  assert.equal(api.write('record.json', 'old'), true);
  failNextRename = true;
  assert.equal(api.write('record.json', 'new'), false);
  assert.equal(api.read('record.json'), 'old');
  writeLimit = 0;
  assert.equal(api.write('record.json', 'new'), false);
  assert.equal(api.read('record.json'), 'old');
  assert.equal(files.has(`${root}/record.json.tmp`), false);
  assert.ok(!trace.includes(`unlink:${root}/record.json`));
  assert.equal(handles.size, 0);
  writeLimit = 2;
  assert.equal(api.write('record.json', '新批注与草稿'), true);
  assert.equal(api.read('record.json'), '新批注与草稿');
});

test('the directory listing covers every saved record in a large library', () => {
  reset();
  for (let i = 0; i < 2001; i++) files.set(`${root}/${i}.json`, 'record');
  assert.equal(JSON.parse(bridge().list()).length, 2001);
});

test('reads, listings and deletions ignore foreign names and oversized values', () => {
  reset();
  const api = bridge();
  assert.equal(api.write('a.json', 'value'), true);
  files.set(`${root}/a.json.tmp`, 'temporary');
  files.set(`${root}/.hidden`, 'secret');
  files.set(`${root}/b.txt`, 'other');
  assert.deepEqual(JSON.parse(api.list()), ['a.json']);
  assert.equal(api.read('a.json.tmp'), '');
  assert.equal(api.write('c.json.tmp', 'value'), false);
  assert.equal(api.read('../data/x.json'), '');
  assert.equal(api.write('b.json', ''), false);
  assert.equal(api.write('b.json', 'x'.repeat(6 * 1024 * 1024 + 1)), false);
  assert.equal(files.has(`${root}/b.json`), false);
  assert.equal(api.remove('a.json'), true);
  assert.equal(api.remove('a.json'), false);
  assert.equal(api.read('a.json'), '');
});

test('a missing sandbox directory reads as empty instead of throwing', () => {
  reset();
  directories.delete(root);
  const api = bridge();
  assert.equal(api.read('a.json'), '');
  assert.deepEqual(JSON.parse(api.list()), []);
  assert.equal(api.write('a.json', 'value'), true);
  assert.equal(api.read('a.json'), 'value');
});

test('binary backups require ordered chunks and publish complete files atomically', () => {
  reset();
  const api = bridge();
  const scope = 'a'.repeat(64);
  const hash = 'b'.repeat(64);
  const name = `${scope}.${hash}.blob`;
  const chunk = Buffer.alloc(48 * 1024, 255);
  const size = chunk.length + 2;
  assert.equal(api.writeBlob(name, 0, 2, 'AQI='), true);
  assert.equal(api.writeBlob(name, chunk.length, size, 'AwQ='), false);
  assert.equal(api.writeBlob(name, 0, size, chunk.toString('base64')), true);
  assert.equal(api.readBlob(name, 0, 2), 'AQI=');
  failNextRename = true;
  assert.equal(api.writeBlob(name, chunk.length, size, 'AwQ='), false);
  assert.equal(api.readBlob(name, 0, 2), 'AQI=');
  writeLimit = 2000;
  assert.equal(api.writeBlob(name, 0, size, chunk.toString('base64')), true);
  assert.equal(api.writeBlob(name, chunk.length, size, 'AwQ='), true);
  assert.equal(api.readBlob(name, 0, size), chunk.toString('base64'));
  assert.equal(api.readBlob(name, chunk.length, size), 'AwQ=');
  assert.deepEqual(JSON.parse(api.listBlobs(scope)), [hash]);
  assert.deepEqual(JSON.parse(api.listBlobs(hash)), []);
  assert.deepEqual(JSON.parse(api.list()), []);
  assert.equal(api.writeBlob(name, 0, 0, ''), true);
  assert.equal(api.readBlob(name, 0, 0), 'empty');
  assert.equal(handles.size, 0);
  assert.equal(api.remove(name), true);
  assert.equal(api.readBlob(name, 0, 0), '');
});

test('binary storage rejects untrusted callers, invalid names, lengths and offsets', () => {
  reset();
  const name = `${'a'.repeat(64)}.${'b'.repeat(64)}.blob`;
  const api = bridge();
  assert.equal(bridge(app, 'https://example.invalid/').writeBlob(name, 0, 0, ''), false);
  assert.equal(api.writeBlob('../' + name, 0, 0, ''), false);
  assert.equal(api.writeBlob(name, 0, 8 * 1024 * 1024 + 1, ''), false);
  assert.equal(api.writeBlob(name, 1, 2, 'AA=='), false);
  assert.equal(api.writeBlob(name, 0, 2, 'AA=='), false);
  assert.equal(api.write(name, 'text'), false);
  assert.equal(files.size, 0);
});
