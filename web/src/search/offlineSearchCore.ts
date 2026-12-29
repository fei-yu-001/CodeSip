import type { FileEntry, SearchResult } from '../../../shared/types';
import { abortError } from '../data/abort';

export const OFFLINE_SEARCH_DB = 'codesip-reader';
export const OFFLINE_SEARCH_DB_VERSION = 1;
export const OFFLINE_SEARCH_STORE = 'cache';
export const OFFLINE_SEARCH_LIMIT = 60;
export const OFFLINE_SEARCH_SNIPPET_LENGTH = 220;

export interface OfflineSearchFile {
  path: string;
  hash: string;
  size: number;
  isText: boolean;
  mediaType: string;
}

export interface OfflineSearchOutput {
  results: SearchResult[];
  hasMissingBlobs: boolean;
}

export type OfflineSearchWorkerRequest =
  | {
      type: 'search';
      id: number;
      userId: string;
      libraryId: string;
      files: OfflineSearchFile[];
      query: string;
    }
  | {
      type: 'cancel';
      id: number;
    };

export type OfflineSearchWorkerResponse =
  | {
      type: 'result';
      id: number;
      results: SearchResult[];
      hasMissingBlobs: boolean;
    }
  | {
      type: 'error';
      id: number;
    };

export interface IdbRuntime {
  indexedDB: IDBFactory;
  IDBKeyRange: typeof IDBKeyRange;
}

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException || error instanceof Error) && error.name === 'AbortError'
  );
}

function openCacheDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    try {
      const request = factory.open(OFFLINE_SEARCH_DB, OFFLINE_SEARCH_DB_VERSION);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(OFFLINE_SEARCH_STORE))
          request.result.createObjectStore(OFFLINE_SEARCH_STORE);
      };
      request.onsuccess = () => resolve(request.result);
      request.onblocked = () => reject(new Error('本机资料库暂时无法打开'));
      request.onerror = () => reject(request.error ?? new Error('本机资料库暂时无法打开'));
    } catch (error) {
      reject(error);
    }
  });
}

/**
 * Reads all cached blobs for a library whose hashes are in `wantedHashes`
 * within a single `readonly` IndexedDB range cursor transaction.
 *
 * All matching Blob handles are collected synchronously inside the cursor
 * callback (before any `await`) so the transaction cannot auto-commit mid-scan.
 */
export async function readLibraryBlobsFromIdb(
  userId: string,
  libraryId: string,
  wantedHashes: ReadonlySet<string>,
  isCancelled?: () => boolean,
  runtime: IdbRuntime = { indexedDB, IDBKeyRange },
): Promise<Map<string, Blob>> {
  const blobs = new Map<string, Blob>();
  if (!wantedHashes.size) return blobs;
  if (isCancelled?.()) throw abortError();
  const database = await openCacheDatabase(runtime.indexedDB);
  try {
    if (isCancelled?.()) throw abortError();
    const prefix = `${userId}:blob:${libraryId}:`;
    const range = runtime.IDBKeyRange.bound(prefix, prefix + '\uffff');
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction(OFFLINE_SEARCH_STORE, 'readonly');
      let abortedByCancel = false;
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('离线搜索读取失败'));
      tx.onabort = () =>
        reject(abortedByCancel ? abortError() : tx.error || abortError());
      try {
        const store = tx.objectStore(OFFLINE_SEARCH_STORE);
        const cursorRequest = store.openCursor(range);
        cursorRequest.onsuccess = () => {
          if (isCancelled?.()) {
            abortedByCancel = true;
            try {
              tx.abort();
            } catch {
              /* Transaction may already be finishing. */
            }
            return;
          }
          const cursor = cursorRequest.result;
          if (!cursor) return;
          const key = String(cursor.key);
          const hash = key.slice(prefix.length);
          if (wantedHashes.has(hash) && cursor.value instanceof Blob)
            blobs.set(hash, cursor.value);
          cursor.continue();
        };
        cursorRequest.onerror = () => {
          reject(cursorRequest.error ?? new Error('离线搜索读取失败'));
        };
      } catch (error) {
        try {
          tx.abort();
        } catch {
          /* Ignore abort error on failed setup. */
        }
        reject(error);
      }
    });
    return blobs;
  } finally {
    try {
      database.close();
    } catch {
      /* Ignore close failures. */
    }
  }
}

export async function searchOfflineBlobs(
  files: readonly (FileEntry | OfflineSearchFile)[],
  query: string,
  blobsByHash: ReadonlyMap<string, Blob>,
  options: {
    isCancelled?: () => boolean;
    readMissing?: (file: OfflineSearchFile) => Promise<Blob | undefined>;
  } = {},
): Promise<OfflineSearchOutput> {
  const { isCancelled, readMissing } = options;
  const textFiles = files.filter((file) => file.isText);
  if (!textFiles.length) return { results: [], hasMissingBlobs: false };

  const needle = query.toLowerCase();
  const hashCounts = new Map<string, number>();
  for (const file of textFiles) hashCounts.set(file.hash, (hashCounts.get(file.hash) ?? 0) + 1);

  const duplicateBodyMatches = new Map<string, { line: number; snippet: string } | null>();
  const results: SearchResult[] = [];
  let hasMissingBlobs = false;

  for (const file of textFiles) {
    if (isCancelled?.()) throw abortError();
    const sharedHash = (hashCounts.get(file.hash) ?? 0) > 1;
    let bodyMatch: { line: number; snippet: string } | null;

    if (sharedHash && duplicateBodyMatches.has(file.hash)) {
      bodyMatch = duplicateBodyMatches.get(file.hash) ?? null;
    } else {
      let blob = blobsByHash.get(file.hash);
      if (!(blob instanceof Blob) || blob.size !== file.size) {
        hasMissingBlobs = true;
        blob = readMissing ? await readMissing(file).catch(() => undefined) : undefined;
        if (isCancelled?.()) throw abortError();
      }
      let body = '';
      if (blob instanceof Blob && blob.size === file.size) {
        body = await blob.text().catch(() => '');
        if (isCancelled?.()) throw abortError();
      }
      const lines = body.split('\n');
      const lineIndex = lines.findIndex((line) => line.toLowerCase().includes(needle));
      bodyMatch =
        lineIndex >= 0
          ? {
              line: Math.max(1, lineIndex + 1),
              snippet: lines[lineIndex].trim().slice(0, OFFLINE_SEARCH_SNIPPET_LENGTH),
            }
          : null;
      if (sharedHash) duplicateBodyMatches.set(file.hash, bodyMatch);
    }

    if (bodyMatch) {
      results.push({
        path: file.path,
        line: bodyMatch.line,
        snippet: bodyMatch.snippet,
      });
    } else if (file.path.toLowerCase().includes(needle)) {
      results.push({
        path: file.path,
        line: 1,
        snippet: file.path,
      });
    }

    if (results.length >= OFFLINE_SEARCH_LIMIT) break;
  }

  return { results, hasMissingBlobs };
}

export async function searchOfflineFromIdb(
  userId: string,
  libraryId: string,
  files: readonly (FileEntry | OfflineSearchFile)[],
  query: string,
  options: {
    isCancelled?: () => boolean;
    readMissing?: (file: OfflineSearchFile) => Promise<Blob | undefined>;
    runtime?: IdbRuntime;
  } = {},
): Promise<OfflineSearchOutput> {
  const textFiles = files.filter((file) => file.isText);
  if (!textFiles.length) return { results: [], hasMissingBlobs: false };
  const wantedHashes = new Set(textFiles.map((file) => file.hash));
  const blobsByHash = await readLibraryBlobsFromIdb(
    userId,
    libraryId,
    wantedHashes,
    options.isCancelled,
    options.runtime,
  );
  return searchOfflineBlobs(textFiles, query, blobsByHash, {
    isCancelled: options.isCancelled,
    readMissing: options.readMissing,
  });
}
