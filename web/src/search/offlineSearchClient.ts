import type { Manifest, SearchResult, User } from '../../../shared/types';
import { abortError } from '../data/abort';
import {
  readLibraryBlobsFromIdb,
  searchOfflineBlobs,
  type IdbRuntime,
  type OfflineSearchFile,
  type OfflineSearchOutput,
  type OfflineSearchWorkerRequest,
  type OfflineSearchWorkerResponse,
} from './offlineSearchCore';

export interface SearchWorkerLike {
  onmessage: ((event: MessageEvent<OfflineSearchWorkerResponse>) => unknown) | null;
  onerror: ((event: ErrorEvent) => unknown) | null;
  postMessage(message: OfflineSearchWorkerRequest): void;
  terminate(): void;
}

export interface OfflineSearchClientOptions {
  user: User;
  manifest: Manifest;
  query: string;
  signal?: AbortSignal;
  createWorker: () => SearchWorkerLike;
  hasNativeBlobFallback: () => boolean;
  readFallbackBlob: (file: OfflineSearchFile, signal?: AbortSignal) => Promise<Blob | undefined>;
  idbRuntime?: IdbRuntime;
}

let nextRequestId = 1;

function runWorkerSearch(
  userId: string,
  libraryId: string,
  files: OfflineSearchFile[],
  query: string,
  createWorker: () => SearchWorkerLike,
  signal?: AbortSignal,
): Promise<OfflineSearchOutput> {
  if (signal?.aborted) return Promise.reject(abortError(signal));
  return new Promise((resolve, reject) => {
    let worker: SearchWorkerLike;
    try {
      worker = createWorker();
    } catch (error) {
      reject(error);
      return;
    }

    const id = nextRequestId++;
    let settled = false;

    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
      worker.onmessage = null;
      worker.onerror = null;
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        worker.postMessage({ type: 'cancel', id });
      } catch {
        /* Worker may already be closed. */
      }
      try {
        worker.terminate();
      } catch {
        /* Ignore terminate errors. */
      }
      reject(abortError(signal));
    };

    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    worker.onmessage = (event: MessageEvent<OfflineSearchWorkerResponse>) => {
      const data = event.data;
      if (settled || data.id !== id) return;
      settled = true;
      cleanup();
      try {
        worker.terminate();
      } catch {
        /* Ignore terminate errors. */
      }
      if (data.type === 'result') {
        resolve({ results: data.results, hasMissingBlobs: data.hasMissingBlobs });
      } else {
        reject(new Error('offline-search-worker-failed'));
      }
    };

    worker.onerror = (event) => {
      event.preventDefault?.();
      if (settled) return;
      settled = true;
      cleanup();
      try {
        worker.terminate();
      } catch {
        /* Ignore terminate errors. */
      }
      reject(new Error('offline-search-worker-error'));
    };

    try {
      worker.postMessage({ type: 'search', id, userId, libraryId, files, query });
    } catch (error) {
      if (!settled) {
        settled = true;
        cleanup();
        try {
          worker.terminate();
        } catch {
          /* Ignore terminate errors. */
        }
        reject(error);
      }
    }
  });
}

async function runMainThreadFallback(
  userId: string,
  libraryId: string,
  files: OfflineSearchFile[],
  query: string,
  readFallbackBlob: (file: OfflineSearchFile, signal?: AbortSignal) => Promise<Blob | undefined>,
  signal?: AbortSignal,
  idbRuntime?: IdbRuntime,
): Promise<SearchResult[]> {
  if (signal?.aborted) throw abortError(signal);
  const isCancelled = () => Boolean(signal?.aborted);
  const wantedHashes = new Set(files.map((file) => file.hash));
  let blobsByHash: Map<string, Blob>;
  try {
    blobsByHash = await readLibraryBlobsFromIdb(
      userId,
      libraryId,
      wantedHashes,
      isCancelled,
      idbRuntime,
    );
  } catch (error) {
    if (signal?.aborted) throw abortError(signal);
    blobsByHash = new Map();
  }
  const { results } = await searchOfflineBlobs(files, query, blobsByHash, {
    isCancelled,
    readMissing: (file) => readFallbackBlob(file, signal),
  });
  return results;
}

export async function runOfflineSearch(
  options: OfflineSearchClientOptions,
): Promise<SearchResult[]> {
  const {
    user,
    manifest,
    query,
    signal,
    createWorker,
    hasNativeBlobFallback,
    readFallbackBlob,
    idbRuntime,
  } = options;
  if (signal?.aborted) throw abortError(signal);

  const textFiles: OfflineSearchFile[] = manifest.files
    .filter((file) => file.isText)
    .map((file) => ({
      path: file.path,
      hash: file.hash,
      size: file.size,
      isText: file.isText,
      mediaType: file.mediaType,
    }));
  if (!textFiles.length) return [];

  try {
    const output = await runWorkerSearch(
      user.id,
      manifest.library.id,
      textFiles,
      query,
      createWorker,
      signal,
    );
    if (signal?.aborted) throw abortError(signal);
    if (!output.hasMissingBlobs || !hasNativeBlobFallback()) return output.results;
  } catch (error) {
    if (signal?.aborted) throw abortError(signal);
    // Worker construction or execution failed: fall back cleanly to the main-thread path.
  }

  return runMainThreadFallback(
    user.id,
    manifest.library.id,
    textFiles,
    query,
    readFallbackBlob,
    signal,
    idbRuntime,
  );
}
