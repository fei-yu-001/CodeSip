import test from 'node:test';
import assert from 'node:assert/strict';
import type { FileEntry, Manifest, SearchResult, User } from '../shared/types';
import {
  OFFLINE_SEARCH_DB,
  OFFLINE_SEARCH_LIMIT,
  OFFLINE_SEARCH_STORE,
  readLibraryBlobsFromIdb,
  searchOfflineBlobs,
  searchOfflineFromIdb,
  type IdbRuntime,
  type OfflineSearchWorkerRequest,
  type OfflineSearchWorkerResponse,
} from '../web/src/search/offlineSearchCore';
import {
  runOfflineSearch,
  type SearchWorkerLike,
} from '../web/src/search/offlineSearchClient';

class FakeKeyRange {
  constructor(
    public readonly lower: string,
    public readonly upper: string,
    public readonly lowerOpen = false,
    public readonly upperOpen = false,
  ) {}
  includes(key: string): boolean {
    const aboveLower = this.lowerOpen ? key > this.lower : key >= this.lower;
    const belowUpper = this.upperOpen ? key < this.upper : key <= this.upper;
    return aboveLower && belowUpper;
  }
  static bound(lower: string, upper: string, lowerOpen = false, upperOpen = false) {
    return new FakeKeyRange(lower, upper, lowerOpen, upperOpen);
  }
}

interface FakeIdbStats {
  readonlyTransactions: number;
  openCursorCalls: number;
  cursorSteps: number;
  closedDatabases: number;
  lastRange?: FakeKeyRange;
}

/**
 * In-memory IndexedDB double that enforces single-turn auto-commit semantics:
 * if `cursor.continue()` is not called synchronously inside `onsuccess`, the
 * transaction finishes immediately and any later `continue()` throws.
 */
function createFakeIdb(entries: Map<string, unknown>): {
  runtime: IdbRuntime;
  stats: FakeIdbStats;
} {
  const stats: FakeIdbStats = {
    readonlyTransactions: 0,
    openCursorCalls: 0,
    cursorSteps: 0,
    closedDatabases: 0,
  };

  const indexedDB = {
    open(name: string) {
      assert.equal(name, OFFLINE_SEARCH_DB);
      const request: Record<string, any> = {
        result: null,
        error: null,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
        onblocked: null,
      };
      const database = {
        objectStoreNames: { contains: (storeName: string) => storeName === OFFLINE_SEARCH_STORE },
        createObjectStore: () => ({}),
        close() {
          stats.closedDatabases++;
        },
        transaction(storeName: string, mode: IDBTransactionMode) {
          assert.equal(storeName, OFFLINE_SEARCH_STORE);
          if (mode === 'readonly') stats.readonlyTransactions++;
          let active = true;
          let aborted = false;
          const tx: Record<string, any> = {
            error: null,
            oncomplete: null,
            onerror: null,
            onabort: null,
            abort() {
              if (!active) return;
              active = false;
              aborted = true;
              queueMicrotask(() => tx.onabort?.());
            },
            objectStore(requestedStore: string) {
              assert.equal(requestedStore, OFFLINE_SEARCH_STORE);
              return {
                openCursor(range?: FakeKeyRange) {
                  if (!active) throw new DOMException('Transaction inactive', 'TransactionInactiveError');
                  stats.openCursorCalls++;
                  stats.lastRange = range;
                  const matchingKeys = [...entries.keys()]
                    .filter((key) => !range || range.includes(key))
                    .sort();
                  let index = 0;
                  const cursorReq: Record<string, any> = {
                    result: null,
                    error: null,
                    onsuccess: null,
                    onerror: null,
                  };

                  const step = () => {
                    if (aborted) return;
                    if (index >= matchingKeys.length) {
                      cursorReq.result = null;
                      cursorReq.onsuccess?.();
                      if (active && !aborted) {
                        active = false;
                        queueMicrotask(() => tx.oncomplete?.());
                      }
                      return;
                    }
                    const key = matchingKeys[index++];
                    stats.cursorSteps++;
                    let continued = false;
                    cursorReq.result = {
                      key,
                      value: entries.get(key),
                      continue() {
                        if (!active)
                          throw new DOMException('Transaction inactive', 'TransactionInactiveError');
                        continued = true;
                        queueMicrotask(step);
                      },
                    };
                    cursorReq.onsuccess?.();
                    // Auto-commit if callback returned without synchronously continuing.
                    if (!continued && active && !aborted) {
                      active = false;
                      queueMicrotask(() => tx.oncomplete?.());
                    }
                  };

                  queueMicrotask(step);
                  return cursorReq;
                },
              };
            },
          };
          return tx;
        },
      };
      request.result = database;
      queueMicrotask(() => request.onsuccess?.());
      return request;
    },
  } as unknown as IDBFactory;

  return {
    runtime: {
      indexedDB,
      IDBKeyRange: FakeKeyRange as unknown as typeof IDBKeyRange,
    },
    stats,
  };
}

function makeFile(path: string, content: string, hash: string, isText = true): {
  entry: FileEntry;
  blob: Blob;
} {
  const blob = new Blob([content], { type: isText ? 'text/plain' : 'application/octet-stream' });
  return {
    entry: {
      path,
      hash,
      size: blob.size,
      isText,
      mediaType: isText ? 'text/plain' : 'application/octet-stream',
    },
    blob,
  };
}

function makeManifest(libraryId: string, files: FileEntry[]): Manifest {
  return {
    library: {
      id: libraryId,
      name: 'Offline Test Library',
      kind: 'notes',
      revision: 1,
      updatedAt: '2026-01-01T00:00:00Z',
      fileCount: files.length,
      totalBytes: files.reduce((sum, file) => sum + file.size, 0),
    },
    files,
  };
}

async function legacySequentialSearch(
  files: FileEntry[],
  blobsByHash: Map<string, Blob>,
  query: string,
): Promise<SearchResult[]> {
  const matches: SearchResult[] = [];
  for (const file of files.filter((f) => f.isText)) {
    const blob = blobsByHash.get(file.hash);
    const body =
      blob instanceof Blob && blob.size === file.size
        ? await blob.text().catch(() => '')
        : '';
    const lines = body.split('\n');
    const n = lines.findIndex((l) => l.toLowerCase().includes(query.toLowerCase()));
    if (n >= 0 || file.path.toLowerCase().includes(query.toLowerCase())) {
      matches.push({
        path: file.path,
        line: Math.max(1, n + 1),
        snippet: n >= 0 ? lines[n].trim().slice(0, 220) : file.path,
      });
    }
    if (matches.length >= 60) break;
  }
  return matches;
}

const user: User = { id: 'codesip-local-device', username: 'local' };

test('1200-file seeded library scans in one readonly IndexedDB range transaction with identical results', async () => {
  const entries = new Map<string, unknown>();
  const blobsByHash = new Map<string, Blob>();
  const files: FileEntry[] = [];
  const libraryId = 'lib-large';

  // Seed 1200 text files with non-lexicographic hash order so manifest ordering is exercised.
  for (let i = 0; i < 1200; i++) {
    const hash = `h${String(9999 - i).padStart(4, '0')}`;
    const hasMatch = i === 17 || i === 512 || i === 1199;
    const content = hasMatch
      ? `line 1\n   TargetKeyword found in note ${i}   \nline 3`
      : `ordinary line ${i}\nno match here`;
    const { entry, blob } = makeFile(`folder/${String(i).padStart(4, '0')}.md`, content, hash);
    files.push(entry);
    blobsByHash.set(hash, blob);
    entries.set(`${user.id}:blob:${libraryId}:${hash}`, blob);
  }
  // Seed binary blob, another library's blob, and another user's blob to verify filtering.
  const binary = makeFile('assets/cover.png', 'TargetKeyword inside binary', 'h-bin', false);
  files.push(binary.entry);
  entries.set(`${user.id}:blob:${libraryId}:${binary.entry.hash}`, binary.blob);
  entries.set(`${user.id}:blob:other-lib:h-other`, new Blob(['TargetKeyword other lib']));
  entries.set(`other-user:blob:${libraryId}:h-other-user`, new Blob(['TargetKeyword other user']));
  entries.set(`${user.id}:manifest:${libraryId}`, { ignored: true });

  const { runtime, stats } = createFakeIdb(entries);
  const output = await searchOfflineFromIdb(user.id, libraryId, files, 'targetKEYWORD', { runtime });
  const expected = await legacySequentialSearch(files, blobsByHash, 'targetKEYWORD');

  assert.equal(stats.readonlyTransactions, 1);
  assert.equal(stats.openCursorCalls, 1);
  assert.equal(stats.closedDatabases, 1);
  assert.equal(stats.lastRange?.lower, `${user.id}:blob:${libraryId}:`);
  assert.equal(stats.lastRange?.upper, `${user.id}:blob:${libraryId}:\uffff`);
  assert.equal(output.hasMissingBlobs, false);
  assert.deepEqual(output.results, expected);
  assert.deepEqual(
    output.results.map((r) => [r.path, r.line]),
    [
      ['folder/0017.md', 2],
      ['folder/0512.md', 2],
      ['folder/1199.md', 2],
    ],
  );
});

test('preserves manifest ordering, duplicate-hash files, path-only matches, 220-char trim, and 60-match cap', async () => {
  const entries = new Map<string, unknown>();
  const blobsByHash = new Map<string, Blob>();
  const files: FileEntry[] = [];
  const libraryId = 'lib-semantics';

  // Duplicate-hash files: two different manifest paths sharing one content hash.
  const sharedContent = 'header\n   ' + 'x'.repeat(250) + ' NeedleToken ' + 'y'.repeat(40);
  const sharedBlob = new Blob([sharedContent], { type: 'text/markdown' });
  const sharedHash = 'shared-hash-zzz';
  entries.set(`${user.id}:blob:${libraryId}:${sharedHash}`, sharedBlob);
  blobsByHash.set(sharedHash, sharedBlob);

  files.push({
    path: 'z-first-in-manifest.md',
    hash: sharedHash,
    size: sharedBlob.size,
    isText: true,
    mediaType: 'text/markdown',
  });

  // Path-only match (content does not contain query).
  const pathOnly = makeFile('docs/NeedleToken-guide.md', 'no hit in body', 'hash-aaa');
  files.push(pathOnly.entry);
  entries.set(`${user.id}:blob:${libraryId}:${pathOnly.entry.hash}`, pathOnly.blob);
  blobsByHash.set(pathOnly.entry.hash, pathOnly.blob);

  // Second file sharing the duplicate hash later in manifest.
  files.push({
    path: 'a-second-in-manifest.md',
    hash: sharedHash,
    size: sharedBlob.size,
    isText: true,
    mediaType: 'text/markdown',
  });

  // Add 70 more matching files to verify 60-match cap.
  for (let i = 0; i < 70; i++) {
    const item = makeFile(`batch/${i}.md`, `line1\nline2\n  needleToken #${i}  `, `batch-${i}`);
    files.push(item.entry);
    entries.set(`${user.id}:blob:${libraryId}:${item.entry.hash}`, item.blob);
    blobsByHash.set(item.entry.hash, item.blob);
  }

  const { runtime, stats } = createFakeIdb(entries);
  const output = await searchOfflineFromIdb(user.id, libraryId, files, 'needletoken', { runtime });
  const expected = await legacySequentialSearch(files, blobsByHash, 'needletoken');

  assert.equal(stats.readonlyTransactions, 1);
  assert.equal(output.results.length, OFFLINE_SEARCH_LIMIT);
  assert.deepEqual(output.results, expected);
  assert.equal(output.results[0].path, 'z-first-in-manifest.md');
  assert.equal(output.results[0].line, 2);
  assert.equal(output.results[0].snippet.length, 220);
  assert.equal(output.results[1].path, 'docs/NeedleToken-guide.md');
  assert.equal(output.results[1].line, 1);
  assert.equal(output.results[1].snippet, 'docs/NeedleToken-guide.md');
  assert.equal(output.results[2].path, 'a-second-in-manifest.md');
  assert.equal(output.results[2].line, 2);
  assert.equal(output.results[2].snippet.length, 220);
});

test('cancellation aborts active worker immediately and drops stale results', async () => {
  const { entry } = makeFile('notes/a.md', 'hello world', 'h1');
  const manifest = makeManifest('lib-cancel', [entry]);

  const createdWorkers: Array<{
    sent: OfflineSearchWorkerRequest[];
    terminated: boolean;
    emit: (response: OfflineSearchWorkerResponse) => void;
  }> = [];

  const createWorker = (): SearchWorkerLike => {
    const record = {
      sent: [] as OfflineSearchWorkerRequest[],
      terminated: false,
      emit: (_response: OfflineSearchWorkerResponse) => {},
    };
    const worker: SearchWorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage(message) {
        record.sent.push(message);
      },
      terminate() {
        record.terminated = true;
      },
    };
    record.emit = (response) => {
      worker.onmessage?.({ data: response } as MessageEvent<OfflineSearchWorkerResponse>);
    };
    createdWorkers.push(record);
    return worker;
  };

  // Start search 1, then supersede it by aborting and starting search 2.
  const firstController = new AbortController();
  const firstPromise = runOfflineSearch({
    user,
    manifest,
    query: 'first',
    signal: firstController.signal,
    createWorker,
    hasNativeBlobFallback: () => false,
    readFallbackBlob: async () => undefined,
  });

  assert.equal(createdWorkers.length, 1);
  const firstReq = createdWorkers[0].sent[0];
  assert.equal(firstReq.type, 'search');

  firstController.abort();
  await assert.rejects(firstPromise, { name: 'AbortError' });
  assert.equal(createdWorkers[0].terminated, true);
  assert.equal(createdWorkers[0].sent[1]?.type, 'cancel');

  // Even if the first worker somehow emitted a late result, it must be ignored.
  createdWorkers[0].emit({
    type: 'result',
    id: firstReq.id,
    results: [{ path: 'stale.md', line: 1, snippet: 'stale' }],
    hasMissingBlobs: false,
  });

  // Second search completes cleanly.
  const secondController = new AbortController();
  const secondPromise = runOfflineSearch({
    user,
    manifest,
    query: 'second',
    signal: secondController.signal,
    createWorker,
    hasNativeBlobFallback: () => false,
    readFallbackBlob: async () => undefined,
  });
  const secondReq = createdWorkers[1].sent[0];
  assert.equal(secondReq.type, 'search');
  createdWorkers[1].emit({
    type: 'result',
    id: secondReq.id,
    results: [{ path: 'notes/a.md', line: 1, snippet: 'hello world' }],
    hasMissingBlobs: false,
  });

  const results = await secondPromise;
  assert.deepEqual(results, [{ path: 'notes/a.md', line: 1, snippet: 'hello world' }]);
  assert.equal(createdWorkers[1].terminated, true);
});

test('cancellation stops cursor iteration and file decoding early', async () => {
  const entries = new Map<string, unknown>();
  const wanted = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const hash = `h${i}`;
    wanted.add(hash);
    entries.set(`${user.id}:blob:lib-stop:${hash}`, new Blob([`line ${i}`]));
  }
  const { runtime, stats } = createFakeIdb(entries);
  let steps = 0;
  await assert.rejects(
    readLibraryBlobsFromIdb(
      user.id,
      'lib-stop',
      wanted,
      () => ++steps > 5,
      runtime,
    ),
    { name: 'AbortError' },
  );
  assert.ok(stats.cursorSteps < 20, `expected early abort, got ${stats.cursorSteps} cursor steps`);
  assert.equal(stats.closedDatabases, 1);

  // Also verify decoding stops early when cancelled mid-loop.
  let decoded = 0;
  let cancelled = false;
  const files: FileEntry[] = Array.from({ length: 20 }, (_, i) => ({
    path: `f${i}.md`,
    hash: `h${i}`,
    size: 5,
    isText: true,
    mediaType: 'text/plain',
  }));
  const blobs = new Map<string, Blob>(
    files.map((file) => [
      file.hash,
      {
        size: 5,
        async text() {
          decoded++;
          if (decoded === 3) cancelled = true;
          return 'alpha';
        },
      } as unknown as Blob,
    ]),
  );
  // Make the fake blob pass `instanceof Blob` check via real Blob subclass.
  const realBlobs = new Map<string, Blob>();
  for (const [hash] of blobs) {
    const b = new Blob(['alpha']);
    const origText = b.text.bind(b);
    b.text = async () => {
      decoded++;
      if (decoded === 3) cancelled = true;
      return origText();
    };
    realBlobs.set(hash, b);
  }
  await assert.rejects(
    searchOfflineBlobs(files, 'nomatch', realBlobs, { isCancelled: () => cancelled }),
    { name: 'AbortError' },
  );
  assert.equal(decoded, 3);
});

test('falls back cleanly to main thread when Worker fails or throws', async () => {
  const file = makeFile('notes/fallback.md', 'line 1\nRecovered via fallback', 'h-fb');
  const manifest = makeManifest('lib-fb', [file.entry]);
  const entries = new Map<string, unknown>([
    [`${user.id}:blob:lib-fb:${file.entry.hash}`, file.blob],
  ]);

  // Case 1: Worker constructor throws.
  const { runtime: runtime1, stats: stats1 } = createFakeIdb(entries);
  const res1 = await runOfflineSearch({
    user,
    manifest,
    query: 'recovered',
    createWorker: () => {
      throw new Error('Worker unavailable');
    },
    hasNativeBlobFallback: () => false,
    readFallbackBlob: async () => undefined,
    idbRuntime: runtime1,
  });
  assert.deepEqual(res1, [{ path: 'notes/fallback.md', line: 2, snippet: 'Recovered via fallback' }]);
  assert.equal(stats1.readonlyTransactions, 1);

  // Case 2: Worker emits runtime error event.
  const { runtime: runtime2, stats: stats2 } = createFakeIdb(entries);
  let prevented = false;
  let terminated = false;
  const res2 = await runOfflineSearch({
    user,
    manifest,
    query: 'recovered',
    createWorker: () => {
      const worker: SearchWorkerLike = {
        onmessage: null,
        onerror: null,
        postMessage() {
          queueMicrotask(() =>
            worker.onerror?.({
              preventDefault() {
                prevented = true;
              },
            } as ErrorEvent),
          );
        },
        terminate() {
          terminated = true;
        },
      };
      return worker;
    },
    hasNativeBlobFallback: () => false,
    readFallbackBlob: async () => undefined,
    idbRuntime: runtime2,
  });
  assert.equal(prevented, true);
  assert.equal(terminated, true);
  assert.deepEqual(res2, [{ path: 'notes/fallback.md', line: 2, snippet: 'Recovered via fallback' }]);
  assert.equal(stats2.readonlyTransactions, 1);
});

test('recovers evicted local blobs from native storage when worker reports missing IndexedDB entries', async () => {
  const cachedFile = makeFile('01-cached.md', 'first match here', 'h-cached');
  const evictedFile = makeFile('02-evicted.md', 'second match in native storage', 'h-evicted');
  const unreadableFile = makeFile('03-match-in-path-only.md', 'missing everywhere', 'h-missing');
  const manifest = makeManifest('lib-native', [
    cachedFile.entry,
    evictedFile.entry,
    unreadableFile.entry,
  ]);

  // Only cachedFile is in IndexedDB; evictedFile is only in native storage.
  const entries = new Map<string, unknown>([
    [`${user.id}:blob:lib-native:${cachedFile.entry.hash}`, cachedFile.blob],
  ]);
  const { runtime, stats } = createFakeIdb(entries);
  const nativeReads: string[] = [];

  const results = await runOfflineSearch({
    user,
    manifest,
    query: 'match',
    createWorker: () => {
      const worker: SearchWorkerLike = {
        onmessage: null,
        onerror: null,
        postMessage(message) {
          if (message.type !== 'search') return;
          void searchOfflineFromIdb(
            message.userId,
            message.libraryId,
            message.files,
            message.query,
            { runtime },
          ).then((output) => {
            worker.onmessage?.({
              data: {
                type: 'result',
                id: message.id,
                results: output.results,
                hasMissingBlobs: output.hasMissingBlobs,
              },
            } as MessageEvent<OfflineSearchWorkerResponse>);
          });
        },
        terminate() {},
      };
      return worker;
    },
    hasNativeBlobFallback: () => true,
    readFallbackBlob: async (file) => {
      nativeReads.push(file.path);
      if (file.hash === evictedFile.entry.hash) return evictedFile.blob;
      return undefined;
    },
    idbRuntime: runtime,
  });

  // Native fallback was only invoked for the missing blobs, never for the cached blob.
  assert.deepEqual(nativeReads, ['02-evicted.md', '03-match-in-path-only.md']);
  assert.deepEqual(results, [
    { path: '01-cached.md', line: 1, snippet: 'first match here' },
    { path: '02-evicted.md', line: 1, snippet: 'second match in native storage' },
    { path: '03-match-in-path-only.md', line: 1, snippet: '03-match-in-path-only.md' },
  ]);
  // 1 readonly tx in worker + 1 readonly tx in main-thread fallback (still O(1), not O(N)).
  assert.equal(stats.readonlyTransactions, 2);
});
