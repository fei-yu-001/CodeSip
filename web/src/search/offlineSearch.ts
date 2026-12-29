import type { Manifest, SearchResult, User } from '../../../shared/types';
import { fileBlob } from '../data/libraryRepository';
import { isLocalUser } from '../localAccount';
import { nativeStorage } from '../mobile/nativeStorage';
import { runOfflineSearch } from './offlineSearchClient';
import offlineSearchWorkerUrl from './offlineSearch.worker.ts?worker&url';

export function searchOfflineLibrary(
  user: User,
  manifest: Manifest,
  query: string,
  signal?: AbortSignal,
): Promise<SearchResult[]> {
  return runOfflineSearch({
    user,
    manifest,
    query,
    signal,
    createWorker: () => new Worker(offlineSearchWorkerUrl, { type: 'module' }),
    hasNativeBlobFallback: () => isLocalUser(user) && Boolean(nativeStorage()?.readBlob),
    readFallbackBlob: (file, abortSignal) =>
      fileBlob(user, manifest.library.id, file, false, abortSignal).catch(() => undefined),
  });
}
