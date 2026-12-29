import test from 'node:test';
import assert from 'node:assert/strict';
import type { FileEntry, Library, Manifest, User } from '../shared/types';
import { HttpError } from '../web/src/data/http';
import { invalidatePrivateData } from '../web/src/data/session';
import { readerKey } from '../web/src/readerIdentity';
import { LOCAL_USER_ID } from '../web/src/localAccount';
import { runLibrarySync, type LibrarySyncPorts } from '../web/src/sync/librarySync';
import type { Annotation } from '../web/src/annotationSync';
import type { LanTransport } from '../web/src/lanSync';

class MemoryStorage implements Storage {
  [key: string]: any;
  get length() {
    return Object.keys(this).length;
  }
  getItem(key: string) {
    return Object.hasOwn(this, key) ? String(this[key]) : null;
  }
  setItem(key: string, value: string) {
    this[key] = String(value);
  }
  removeItem(key: string) {
    delete this[key];
  }
  clear() {
    for (const key of Object.keys(this)) delete this[key];
  }
  key(index: number) {
    return Object.keys(this)[index] ?? null;
  }
}

interface MockIdbStats {
  readonlyTx: number;
  readwriteTx: number;
  gets: number;
  getAllKeys: number;
  puts: number;
  failNextReadwrite: boolean;
}

function createMockIndexedDb() {
  const data = new Map<string, unknown>();
  const stats: MockIdbStats = {
    readonlyTx: 0,
    readwriteTx: 0,
    gets: 0,
    getAllKeys: 0,
    puts: 0,
    failNextReadwrite: false,
  };
  const resetStats = () => {
    stats.readonlyTx = 0;
    stats.readwriteTx = 0;
    stats.gets = 0;
    stats.getAllKeys = 0;
    stats.puts = 0;
    stats.failNextReadwrite = false;
  };
  const KeyRange = {
    bound(lower: string, upper: string) {
      return { lower, upper };
    },
  };
  const db = {
    createObjectStore() {},
    transaction(_name: string, mode: IDBTransactionMode) {
      if (mode === 'readwrite') stats.readwriteTx++;
      else stats.readonlyTx++;
      const tx: any = {
        error: null,
        oncomplete: null,
        onerror: null,
        onabort: null,
        aborted: false,
        abort() {
          this.aborted = true;
          queueMicrotask(() => this.onabort?.());
        },
        objectStore() {
          return {
            get(key: string) {
              stats.gets++;
              const req: any = { result: undefined, onsuccess: null, onerror: null };
              queueMicrotask(() => {
                if (tx.aborted) return;
                req.result = data.get(key);
                req.onsuccess?.();
              });
              return req;
            },
            getAllKeys(range?: { lower: string; upper: string }) {
              stats.getAllKeys++;
              const req: any = { result: [], onsuccess: null, onerror: null };
              queueMicrotask(() => {
                if (tx.aborted) return;
                const keys = [...data.keys()].filter(
                  (key) => !range || (key >= range.lower && key <= range.upper),
                );
                req.result = keys;
                req.onsuccess?.();
              });
              return req;
            },
            put(value: unknown, key: string) {
              if (stats.failNextReadwrite) {
                stats.failNextReadwrite = false;
                throw new DOMException('Quota exceeded', 'QuotaExceededError');
              }
              stats.puts++;
              data.set(key, value);
              const req: any = { result: key, onsuccess: null, onerror: null };
              queueMicrotask(() => {
                if (!tx.aborted) req.onsuccess?.();
              });
              return req;
            },
            delete(key: string) {
              data.delete(key);
              const req: any = { result: undefined, onsuccess: null, onerror: null };
              queueMicrotask(() => {
                if (!tx.aborted) req.onsuccess?.();
              });
              return req;
            },
          };
        },
      };
      queueMicrotask(() => {
        queueMicrotask(() => {
          if (!tx.aborted) tx.oncomplete?.();
        });
      });
      return tx;
    },
  };
  const indexedDBMock = {
    open() {
      const req: any = { result: db, onupgradeneeded: null, onsuccess: null, onerror: null };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    },
  };
  return { data, stats, resetStats, indexedDBMock, KeyRange };
}

const storage = new MemoryStorage();
const events = new EventTarget();
const idb = createMockIndexedDb();
Object.defineProperty(globalThis, 'window', { configurable: true, value: events });
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: idb.indexedDBMock });
Object.defineProperty(globalThis, 'IDBKeyRange', { configurable: true, value: idb.KeyRange });

const { annotationStore, syncLibraryAnnotations } = await import('../web/src/annotationSync');
const { documentStore, syncLibraryDocumentCopies } = await import('../web/src/documentStore');
const { cachedKeysByPrefix, saveBatch } = await import('../web/src/data/localCache');
const { downloadLibrary, manifestKey } = await import('../web/src/data/libraryRepository');
const { LanClient, pullLanLibrary, pushLanChanges } = await import('../web/src/lanSync');
const { describeLocalFile } = await import('../web/src/localImport');

const nativeFetch = globalThis.fetch;
const cloudUser: User = { id: 'owner', username: 'reader' };
const localUser: User = { id: LOCAL_USER_ID, username: 'local' };

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const makeLibrary = (id: string, revision = 2): Library => ({
  id,
  name: `Project ${id}`,
  kind: 'code',
  revision,
  updatedAt: '2026-12-01T00:00:00.000Z',
  fileCount: 1,
  totalBytes: 10,
});

test.afterEach(() => {
  invalidatePrivateData();
  storage.clear();
  idb.data.clear();
  idb.resetStats();
  globalThis.fetch = nativeFetch;
  delete (globalThis as any).CodeSipStorage;
});

test('runLibrarySync uses savedIds once, overlaps stages per library, prioritizes currentId, and bounds non-active concurrency', async () => {
  let savedIdsCalls = 0;
  let savedSingleCalls = 0;
  let activeStageCount = 0;
  let maxStageConcurrency = 0;
  let activeNonCurrentLibraries = 0;
  let maxNonCurrentLibraries = 0;
  let currentFinished = false;
  const eventsLog: string[] = [];

  const allIds = ['cur', 'n1', 'n2', 'n3', 'n4', 'n5'];
  const ports: LibrarySyncPorts = {
    authenticate: async () => cloudUser,
    list: async () => allIds.map((id) => makeLibrary(id)),
    localLibraries: async () => [makeLibrary('archived', 1)],
    saved: async () => {
      savedSingleCalls++;
      return true;
    },
    savedIds: async () => {
      savedIdsCalls++;
      return new Set([...allIds, 'archived']);
    },
    pendingLibraries: () => [],
    manifest: async (id) => {
      if (id !== 'cur') {
        assert.equal(currentFinished, true, 'currentId must finish before non-active libraries');
        activeNonCurrentLibraries++;
        maxNonCurrentLibraries = Math.max(maxNonCurrentLibraries, activeNonCurrentLibraries);
      }
      if (id === 'cur') {
        activeStageCount++;
        maxStageConcurrency = Math.max(maxStageConcurrency, activeStageCount);
        await delay(15);
        activeStageCount--;
      } else {
        await delay(10);
      }
      eventsLog.push(`${id}:manifest`);
      return { library: makeLibrary(id), files: [] };
    },
    annotations: async (id) => {
      if (id === 'cur') {
        activeStageCount++;
        maxStageConcurrency = Math.max(maxStageConcurrency, activeStageCount);
        await delay(25);
        activeStageCount--;
      } else {
        await delay(5);
      }
      eventsLog.push(`${id}:annotations`);
    },
    documents: async (id) => {
      if (id === 'cur') {
        activeStageCount++;
        maxStageConcurrency = Math.max(maxStageConcurrency, activeStageCount);
        await delay(25);
        activeStageCount--;
      } else {
        await delay(5);
      }
      eventsLog.push(`${id}:documents`);
    },
    readerState: async (id) => {
      assert.ok(eventsLog.includes(`${id}:annotations`));
      assert.ok(eventsLog.includes(`${id}:documents`));
      eventsLog.push(`${id}:reader-state`);
      return { annotations: [], copies: [] };
    },
    mergeAnnotations: () => {},
    mergeDocuments: () => {},
    markSnapshot: () => {},
    files: async (manifest) => {
      const id = manifest.library.id;
      assert.ok(eventsLog.includes(`${id}:manifest`));
      if (id === 'cur') {
        // files starts as soon as manifest finishes (15ms), before annotations/documents (25ms)
        assert.ok(!eventsLog.includes('cur:reader-state'));
      }
      await delay(10);
      eventsLog.push(`${id}:files`);
      if (id === 'cur') currentFinished = true;
      else activeNonCurrentLibraries--;
    },
    publish: async () => {},
    pending: () => 0,
  };

  const result = await runLibrarySync({
    user: cloudUser,
    ports,
    signal: new AbortController().signal,
    progress: () => {},
    currentId: 'cur',
  });

  assert.equal(savedIdsCalls, 1);
  assert.equal(savedSingleCalls, 0);
  assert.equal(maxStageConcurrency, 3, 'manifest, annotations, and documents should run in parallel');
  assert.equal(maxNonCurrentLibraries, 2, 'non-active libraries should be bounded to 2 workers');
  assert.equal(result.localOnly, 1);
  assert.deepEqual(
    result.projects.map((p) => p.libraryId),
    allIds,
  );
});

test('AnnotationStore.flush and syncLibraryAnnotations bound concurrency at 4 workers and preserve localRev', async () => {
  const identity = { userId: 'owner', libraryId: 'proj', path: 'a.md' };
  const store = annotationStore(readerKey('annotations', identity), identity, () => {});
  for (let i = 0; i < 10; i++) {
    const item: Annotation = {
      id: `note-${i}`,
      line: i + 1,
      snippet: `s-${i}`,
      note: `n-${i}`,
      createdAt: i + 1,
      localRev: 1,
      syncStatus: 'pending',
    };
    store.persist([item], { type: 'save', item });
  }
  let inFlight = 0;
  let peak = 0;
  globalThis.fetch = async (_url, init) => {
    inFlight++;
    peak = Math.max(peak, inFlight);
    const body = JSON.parse(String(init?.body));
    await delay(12);
    if (body.note === 'n-0') {
      // Edit note-0 while in flight to verify localRev check preserves newer local edit.
      const existing = store.getSnapshot().annotations.find((a) => a.id === 'note-0')!;
      store.persist([], { type: 'save', item: { ...existing, note: 'edited-in-flight' } });
    }
    inFlight--;
    return Response.json({
      annotation: { ...body, id: `note-${body.line - 1}`, createdAt: body.line, updatedAt: 100 },
    });
  };
  await assert.rejects(
    syncLibraryAnnotations('owner', 'proj', new AbortController().signal),
    /1 条批注仍待处理/,
  );
  assert.equal(peak, 4);
  const note0 = store.getSnapshot().annotations.find((a) => a.id === 'note-0')!;
  assert.equal(note0.note, 'edited-in-flight');
  assert.equal(note0.syncStatus, 'pending');
  assert.equal(note0.updatedAt, 100);
});

test('syncLibraryDocumentCopies bounds concurrency at 4 workers across files', async () => {
  for (let i = 0; i < 10; i++) {
    const store = documentStore({ userId: 'owner', libraryId: 'docs', path: `f${i}.md` });
    store.change(`content-${i}`, 'a'.repeat(64));
  }
  let inFlight = 0;
  let peak = 0;
  globalThis.fetch = async (_url, init) => {
    inFlight++;
    peak = Math.max(peak, inFlight);
    const body = JSON.parse(String(init?.body));
    await delay(12);
    inFlight--;
    return Response.json({ copy: { ...body, updatedAt: 200 } });
  };
  await syncLibraryDocumentCopies('owner', 'docs', new AbortController().signal);
  assert.equal(peak, 4);
});

test('cachedKeysByPrefix and saveBatch operate in chunked IndexedDB transactions', async () => {
  const entries: Array<[string, string]> = Array.from({ length: 40 }, (_, i) => [
    `owner:blob:lib:${i}`,
    `val-${i}`,
  ]);
  await saveBatch(entries, 32);
  assert.equal(idb.stats.readwriteTx, 2, '40 entries with chunkSize 32 should use 2 transactions');
  assert.equal(idb.stats.puts, 40);
  const keys = await cachedKeysByPrefix('owner:blob:lib:');
  assert.equal(idb.stats.readonlyTx, 1);
  assert.equal(idb.stats.getAllKeys, 1);
  assert.equal(keys.length, 40);
});

test('downloadLibrary pre-fetches keys, skips cached() for misses, caps concurrency at 6, and commits in batched transactions', async () => {
  const payloads = new Map<string, Uint8Array>();
  const files: FileEntry[] = [];
  for (let i = 0; i < 16; i++) {
    const bytes = new TextEncoder().encode(`file-content-${i}`);
    const hash = await sha256Hex(bytes);
    payloads.set(hash, bytes);
    files.push({
      path: `src/f${i}.ts`,
      hash,
      size: bytes.byteLength,
      isText: true,
      mediaType: 'text/plain; charset=utf-8',
    });
  }
  // Pre-seed 4 files as already cached.
  for (let i = 0; i < 4; i++) {
    const f = files[i];
    idb.data.set(
      `${cloudUser.id}:blob:lib1:${f.hash}`,
      new Blob([payloads.get(f.hash)! as unknown as BlobPart], { type: f.mediaType }),
    );
  }
  idb.resetStats();

  const manifest: Manifest = { library: makeLibrary('lib1', 5), files };
  let inFlight = 0;
  let peak = 0;
  let fetched = 0;
  globalThis.fetch = async (url) => {
    inFlight++;
    peak = Math.max(peak, inFlight);
    fetched++;
    const parsed = new URL(String(url), 'http://127.0.0.1');
    const hash = parsed.searchParams.get('hash')!;
    await delay(12);
    inFlight--;
    return new Response(payloads.get(hash)! as unknown as BodyInit, { status: 200 });
  };

  await downloadLibrary(cloudUser, manifest, () => {}, new AbortController().signal, 'all');

  assert.equal(fetched, 12, 'should only fetch the 12 uncached files');
  assert.equal(peak, 6, 'download pool should cap concurrency at 6');
  assert.equal(idb.stats.getAllKeys, 1, 'should pre-fetch blob keys in 1 getAllKeys call');
  assert.equal(idb.stats.gets, 4, 'should only call cached() for the 4 known hits, skipping 12 misses');
  assert.equal(idb.stats.readwriteTx, 1, '12 blobs + manifest + offline marker commit in 1 batch tx');
  assert.ok(idb.data.has(manifestKey(cloudUser, 'lib1')));
  assert.ok(idb.data.has(`${cloudUser.id}:offline:lib1`));
});

test('downloadLibrary surfaces quota error without saving manifest', async () => {
  const bytes = new TextEncoder().encode('hello');
  const hash = await sha256Hex(bytes);
  const manifest: Manifest = {
    library: makeLibrary('lib-quota', 1),
    files: [{ path: 'a.md', hash, size: bytes.byteLength, isText: true, mediaType: 'text/plain' }],
  };
  globalThis.fetch = async () => new Response(bytes as unknown as BodyInit, { status: 200 });
  idb.stats.failNextReadwrite = true;
  await assert.rejects(
    downloadLibrary(cloudUser, manifest, () => {}, new AbortController().signal, 'all'),
    /本机存储空间不足/,
  );
  assert.equal(idb.data.has(manifestKey(cloudUser, 'lib-quota')), false);
});

test('pullLanLibrary downloads changed files with 4-worker concurrency and verifies hashes', async () => {
  const libraryId = 'lan-notes';
  const initialManifest: Manifest = {
    library: { ...makeLibrary(libraryId, 1), kind: 'notes' },
    files: [],
  };
  idb.data.set(manifestKey(localUser, libraryId), initialManifest);
  idb.data.set(`${localUser.id}:libraries`, [initialManifest.library]);

  const contents = new Map<string, Uint8Array>();
  const remoteFiles: Array<{ path: string; hash: string; size: number }> = [];
  for (let i = 0; i < 10; i++) {
    const path = `note-${i}.md`;
    const bytes = new TextEncoder().encode(`# Note ${i}`);
    const hash = await sha256Hex(bytes);
    contents.set(path, bytes);
    remoteFiles.push({ path, hash, size: bytes.byteLength });
  }

  let inFlight = 0;
  let peak = 0;
  const transport: LanTransport = {
    async request(_method, reqPath) {
      if (reqPath === '/manifest') {
        return { status: 200, bytes: new TextEncoder().encode(JSON.stringify({ files: remoteFiles })) };
      }
      inFlight++;
      peak = Math.max(peak, inFlight);
      const parsed = new URL(reqPath, 'http://127.0.0.1');
      const filePath = parsed.searchParams.get('path')!;
      await delay(12);
      inFlight--;
      return { status: 200, bytes: contents.get(filePath)! };
    },
  };
  const client = new LanClient(
    { host: '192.168.1.20', port: 4318, token: 'csl_' + 'a'.repeat(32), pairingId: 'p', name: '' },
    transport,
  );
  const progressCalls: Array<[number, number]> = [];
  const result = await pullLanLibrary(
    localUser,
    libraryId,
    client,
    (done, total) => progressCalls.push([done, total]),
    new AbortController().signal,
  );
  assert.equal(peak, 4, 'pullLanLibrary should bound concurrency at 4 workers');
  assert.equal(result.added, 10);
  assert.equal(result.updated, 0);
  assert.equal(result.library.revision, 2);
  assert.equal(progressCalls.length, 10);
  assert.deepEqual(progressCalls.at(-1), [10, 10]);
});

test('pushLanChanges batches fast-forward edits into one commitLocalImport and leaves edits intact on partial error', async () => {
  const libraryId = 'lan-push';
  const baseFiles = await Promise.all(
    ['a.md', 'b.md', 'c.md'].map((p) => describeLocalFile(p, new TextEncoder().encode(`base-${p}`))),
  );
  const initialManifest: Manifest = {
    library: {
      ...makeLibrary(libraryId, 1),
      kind: 'notes',
      fileCount: baseFiles.length,
      totalBytes: baseFiles.reduce((s, f) => s + f.entry.size, 0),
    },
    files: baseFiles.map((f) => f.entry),
  };
  idb.data.set(manifestKey(localUser, libraryId), initialManifest);
  idb.data.set(`${localUser.id}:libraries`, [initialManifest.library]);
  for (const f of baseFiles) {
    idb.data.set(`${localUser.id}:blob:${libraryId}:${f.entry.hash}`, new Blob([f.bytes as unknown as BlobPart]));
  }

  for (const f of baseFiles) {
    const store = documentStore({ userId: LOCAL_USER_ID, libraryId, path: f.path });
    store.change(`edited-${f.path}`, f.entry.hash);
    await store.saveLocal();
  }

  // First test partial error on 3rd edit: all 3 copies should remain intact.
  let editCount = 0;
  const failingTransport: LanTransport = {
    async request(_method, reqPath, body) {
      if (reqPath === '/edits') {
        editCount++;
        const payload = body as { path: string };
        if (editCount === 3) {
          return { status: 500, bytes: new TextEncoder().encode(JSON.stringify({ error: 'disk full' })) };
        }
        return {
          status: 200,
          bytes: new TextEncoder().encode(JSON.stringify({ mode: 'fast-forward', path: payload.path })),
        };
      }
      return { status: 200, bytes: new TextEncoder().encode(JSON.stringify({ written: 0 })) };
    },
  };
  const failingClient = new LanClient(
    { host: '192.168.1.20', port: 4318, token: 'csl_' + 'a'.repeat(32), pairingId: 'p', name: '' },
    failingTransport,
  );
  idb.resetStats();
  await assert.rejects(pushLanChanges(localUser, libraryId, failingClient), /disk full/);
  assert.equal(idb.stats.readwriteTx, 0, 'partial edit failure must not commit');
  for (const f of baseFiles) {
    const snap = documentStore({ userId: LOCAL_USER_ID, libraryId, path: f.path }).getSnapshot();
    assert.equal(snap.copy?.content, `edited-${f.path}`, 'unacknowledged edit must remain intact');
  }

  // Now test full success: 3 fast-forward edits commit in ONE readwrite transaction (revision 1 -> 2).
  const okTransport: LanTransport = {
    async request(_method, reqPath, body) {
      if (reqPath === '/edits') {
        const payload = body as { path: string };
        return {
          status: 200,
          bytes: new TextEncoder().encode(JSON.stringify({ mode: 'fast-forward', path: payload.path })),
        };
      }
      return { status: 200, bytes: new TextEncoder().encode(JSON.stringify({ written: 0 })) };
    },
  };
  const okClient = new LanClient(
    { host: '192.168.1.20', port: 4318, token: 'csl_' + 'a'.repeat(32), pairingId: 'p', name: '' },
    okTransport,
  );
  idb.resetStats();
  const result = await pushLanChanges(localUser, libraryId, okClient);
  assert.equal(result.edits, 3);
  assert.equal(idb.stats.readwriteTx, 1, '3 fast-forward edits should commit in 1 commitLocalImport tx');
  const updatedManifest = idb.data.get(manifestKey(localUser, libraryId)) as Manifest;
  assert.equal(updatedManifest.library.revision, 2, 'revision should increment once for the batch');
  for (const f of baseFiles) {
    const snap = documentStore({ userId: LOCAL_USER_ID, libraryId, path: f.path }).getSnapshot();
    assert.equal(snap.copy, null, 'acknowledged fast-forward copy should be cleared');
  }
});
