import test from 'node:test';
import assert from 'node:assert/strict';
import {
  forgetNative,
  mirrorableStorageKey,
  nativeStorage,
  persistNative,
  readNativeRecords,
  storageRecordName,
  drainNativeWrites,
  type NativeStorageBridge,
} from '../web/src/mobile/nativeStorage';
import { restoreNativeStorage } from '../web/src/mobile/restoreNativeStorage';
import { hashBytes, readNativeBlob } from '../web/src/mobile/nativeBlobs';

const local = 'codesip-local-device';
const writes = new Map<string, string>();
const removals: string[] = [];
const bridge: NativeStorageBridge = {
  version: () => 1,
  read: (name) => writes.get(name) || '',
  write: (name, value) => {
    writes.set(name, value);
    return true;
  },
  remove: (name) => {
    const had = writes.delete(name);
    removals.push(name);
    return had;
  },
  list: () => JSON.stringify([...writes.keys()]),
};
Object.assign(globalThis, { CodeSipStorage: bridge });

test.afterEach(async () => {
  await drainNativeWrites();
});

test('only durable local reader keys reach the native backup', () => {
  for (const key of [
    `codesip:annotations:v2:${local}:library:notes%2Fa.md`,
    `codesip:document:v2:${local}:library:notes%2Fa.md`,
    `codesip:annotations:v2:${local}:library:${encodeURIComponent('资料'.repeat(100) + '/a.md')}`,
    `${local}:libraries`,
    `${local}:manifest:library`,
  ])
    assert.equal(mirrorableStorageKey(key), true, key);
  for (const key of [
    'codesip:annotations:v2:cloud-user:library:a.md',
    'codesip:document:v2:cloud-user:library:a.md',
    'cloud-user:libraries',
    'cloud-user:manifest:library',
    'codesip:reader-theme',
    'codesip:server-url',
    `${local}:manifest:../a`,
    `codesip:annotations:v2:${local}:library:notes/file.md`,
    '',
  ])
    assert.equal(mirrorableStorageKey(key), false, key);
  assert.equal(mirrorableStorageKey(`codesip:annotations:v2:${local}:` + 'x'.repeat(600)), false);
});

test('record names are stable, digest safe names', async () => {
  const key = `codesip:annotations:v2:${local}:library:notes%2Fa.md`;
  const first = await storageRecordName(key);
  assert.match(first, /^[a-f0-9]{64}\.json$/);
  assert.equal(first, await storageRecordName(key));
  assert.notEqual(first, await storageRecordName(key + 'b'));
});

test('native files handle the 8 MiB boundary, sharing, failed replacement and library deletion', async () => {
  writes.clear();
  const key = `${local}:manifest:photos`;
  const name = await storageRecordName(key);
  const scope = name.slice(0, 64);
  const bytes = new Uint8Array(8 * 1024 * 1024).fill(253);
  const hash = await hashBytes(bytes);
  const first = { path: 'a.png', hash, size: bytes.length, mediaType: 'image/png', isText: false };
  const other = { ...first, path: 'b.png' };
  const source = { incoming: new Map([[hash, bytes]]), get: async () => undefined };
  let chunks = 0;
  const native: NativeStorageBridge = {
    ...bridge,
    listBlobs: (prefix) => JSON.stringify([...writes.keys()]
      .filter((file) => file.startsWith(prefix + '.') && file.endsWith('.blob'))
      .map((file) => file.split('.')[1])),
    writeBlob(file, offset, size, chunk) {
      chunks++;
      if (size !== first.size) return false;
      writes.set(file, (offset ? writes.get(file) : '') + chunk);
      return true;
    },
    readBlob: (file, offset) => writes.get(file)?.slice(offset / 3 * 4, offset / 3 * 4 + 65536) ?? '',
  };
  Object.assign(globalThis, { CodeSipStorage: native });
  try {
    persistNative(key, JSON.stringify({ files: [first, other] }), source);
    await drainNativeWrites();
    assert.equal(chunks, Math.ceil(bytes.length / 49152));
    const restored = await readNativeBlob(native, scope, first);
    assert.equal(restored?.size, bytes.length);
    const single = JSON.stringify({ files: [other] });
    persistNative(key, single, { get: source.get });
    await drainNativeWrites();
    assert.equal(writes.size, 2);
    const replacement = new Uint8Array([0, 1]);
    const next = { ...first, hash: await hashBytes(replacement), size: 2 };
    persistNative(key, JSON.stringify({ files: [next] }), {
      incoming: new Map([[next.hash, replacement]]), get: source.get,
    });
    await drainNativeWrites();
    assert.equal(JSON.parse(writes.get(name)!).value, single);
    assert.ok(writes.has(`${scope}.${hash}.blob`));
    persistNative(key, JSON.stringify({ files: [] }), { get: source.get });
    await drainNativeWrites();
    assert.equal(writes.size, 1);
    writes.set(`${scope}.${hash}.blob`, 'AAAA');
    forgetNative(key);
    await drainNativeWrites();
    assert.equal(writes.size, 0);
  } finally {
    Object.assign(globalThis, { CodeSipStorage: bridge });
  }
});

test('queued writes keep only the newest value per key and carry the original key', async () => {
  writes.clear();
  const key = `${local}:manifest:library-one`;
  persistNative(key, 'first');
  persistNative(key, 'second');
  await drainNativeWrites();
  assert.equal(writes.size, 1);
  const record = JSON.parse([...writes.values()][0]);
  assert.deepEqual(record, { version: 1, key, value: 'second' });
  assert.equal(nativeStorage()?.version(), 1);
});

test('deleting a mirrorable key removes its record and ignores other keys', async () => {
  writes.clear();
  removals.length = 0;
  const key = `${local}:libraries`;
  persistNative(key, '[]');
  await drainNativeWrites();
  assert.equal(writes.size, 1);
  forgetNative(key);
  await drainNativeWrites();
  assert.equal(writes.size, 0);
  assert.equal(removals.length, 1);
  forgetNative('cloud-user:libraries');
  persistNative('cloud-user:libraries', '[]');
  await drainNativeWrites();
  assert.equal(removals.length, 1);
  assert.equal(writes.size, 0);
});

test('unreadable or foreign records are skipped without blocking the rest', async () => {
  writes.clear();
  const good = `${local}:manifest:library-one`;
  const goodName = await storageRecordName(good);
  writes.set(goodName, JSON.stringify({ version: 1, key: good, value: '{"ok":true}' }));
  writes.set(await storageRecordName('junk'), 'not json');
  writes.set(await storageRecordName('wrong-key'), JSON.stringify({ version: 1, key: good, value: 'bad' }));
  writes.set(
    await storageRecordName('foreign'),
    JSON.stringify({ version: 1, key: 'cloud-user:manifest:x', value: '{}' }),
  );
  const records = await readNativeRecords();
  assert.deepEqual(records, [{ key: good, value: '{"ok":true}' }]);
});

test('cold start restores only gaps and never overwrites newer Web data', async () => {
  writes.clear();
  const stored = new Map<string, string>();
  const put: [string, unknown][] = [];
  const annotation = `codesip:annotations:v2:${local}:library:a.md`;
  const document = `codesip:document:v2:${local}:library:a.md`;
  const manifest = `${local}:manifest:library`;
  const libraries = `${local}:libraries`;
  for (const [key, value] of [
    [annotation, '[{"note":"批注"}]'],
    [document, '{"copy":null,"draft":null}'],
    [manifest, '{"library":{"id":"library"},"files":[]}'],
    [libraries, '[{"id":"library"}]'],
  ])
    writes.set(await storageRecordName(key), JSON.stringify({ version: 1, key, value }));
  const newerDraft = JSON.stringify({
    copy: null, draft: { content: '新草稿', baseHash: '0'.repeat(64), expectedUpdatedAt: null },
  });
  stored.set(document, newerDraft);
  const restored = await restoreNativeStorage({
    local: {
      getItem: (key) => stored.get(key) ?? null,
      setItem: (key, value) => {
        stored.set(key, value);
      },
    },
    get: async (key) => (key === libraries ? [{ id: 'library' }] : undefined),
    put: async (key, value) => {
      put.push([key, value]);
    },
  });
  assert.equal(restored, 2);
  assert.equal(stored.get(annotation), '[{"note":"批注"}]');
  assert.equal(stored.get(document), newerDraft);
  assert.equal(JSON.parse(writes.get(await storageRecordName(document))!).value, newerDraft);
  assert.deepEqual(put, [[manifest, { library: { id: 'library' }, files: [] }]]);
});

test('first upgrade backs up existing local data and excludes server state', async () => {
  writes.clear();
  const annotation = `codesip:annotations:v2:${local}:library:note.md`;
  const libraries = `${local}:libraries`;
  const manifest = `${local}:manifest:library`;
  const count = await restoreNativeStorage({
    keys: async () => [annotation, libraries, manifest, 'codesip:server-url', 'profile'],
    local: { getItem: () => '[]', setItem: () => assert.fail('unexpected local overwrite') },
    get: async (key) => key === manifest ? { library: { id: 'library' }, files: [] } : [{ id: 'library' }],
    put: async () => assert.fail('unexpected database overwrite'),
  });
  assert.equal(count, 0);
  const records = await readNativeRecords();
  assert.deepEqual(records.map((record) => record.key).sort(), [annotation, libraries, manifest].sort());
});

test('restore skips damaged records but recovers a saved copy and its newer draft', async () => {
  writes.clear();
  const annotation = `codesip:annotations:v2:${local}:library:a.md`;
  const document = `codesip:document:v2:${local}:library:a.md`;
  const baseHash = 'a'.repeat(64);
  const value = JSON.stringify({
    copy: { content: '正文', updatedAt: 1, path: 'a.md', baseHash },
    draft: { content: '草稿', expectedUpdatedAt: 1, baseHash },
  });
  persistNative(annotation, 'not JSON');
  persistNative(document, value);
  await drainNativeWrites();
  const stored = new Map<string, string>();
  const count = await restoreNativeStorage({
    local: { getItem: () => null, setItem: (key, data) => stored.set(key, data) },
    get: async () => undefined,
    put: async () => {},
  });
  assert.equal(count, 1);
  assert.deepEqual([...stored], [[document, value]]);
});

test('restore skips invalid payloads and unavailable storage', async () => {
  writes.clear();
  const key = `${local}:libraries`;
  writes.set(await storageRecordName(key), JSON.stringify({ version: 1, key, value: 'not json' }));
  const stored = new Map<string, string>();
  assert.equal(
    await restoreNativeStorage({
      local: { getItem: () => null, setItem: () => {} },
      get: async () => undefined,
      put: async () => {
        throw new Error('disk');
      },
    }),
    0,
  );
  const restored = await restoreNativeStorage({
    local: {
      getItem: (name) => stored.get(name) ?? null,
      setItem: () => {
        throw new Error('quota');
      },
    },
    get: async () => undefined,
    put: async () => {},
  });
  assert.equal(restored, 0);
});

test('the adapter is inert without a packaged bridge', async () => {
  const saved = (globalThis as { CodeSipStorage?: NativeStorageBridge }).CodeSipStorage;
  delete (globalThis as { CodeSipStorage?: NativeStorageBridge }).CodeSipStorage;
  try {
    assert.equal(nativeStorage(), undefined);
    persistNative(`${local}:libraries`, '[]');
    assert.equal((await readNativeRecords()).length, 0);
    assert.equal(
      await restoreNativeStorage({
        local: { getItem: () => null, setItem: () => {} },
        get: async () => undefined,
        put: async () => {},
      }),
      0,
    );
  } finally {
    (globalThis as { CodeSipStorage?: NativeStorageBridge }).CodeSipStorage = saved;
  }
});
