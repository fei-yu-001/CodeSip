import type { User, Manifest, Library, FileEntry } from '../../../shared/types';
import { HttpError } from './http';
import { cacheGeneration } from './session';
import { cached, cachedKeysByPrefix, save, saveBatch, cacheAccess, cacheDatabase } from './localCache';
import { abortError } from './abort';
import { isLocalUser } from '../localAccount';
import {
  drainNativeWrites, persistNative, forgetNative, nativeStorage, storageRecordName,
} from '../mobile/nativeStorage';
import { readNativeBlob } from '../mobile/nativeBlobs';
import { serverApiUrl } from '../serverSettings';
import type { LibraryListing } from './libraryCatalog';
import { runWithConcurrency } from '../sync/concurrency';

const DOWNLOAD_CONCURRENCY = 6;
const DOWNLOAD_BATCH_SIZE = 32;

export const manifestKey = (user: User, id: string) => `${user.id}:manifest:${id}`;
const blobKey = (user: User, id: string, hash: string) => `${user.id}:blob:${id}:${hash}`;
async function fetchRemoteFileBlob(
  id: string,
  entry: FileEntry,
  signal: AbortSignal | undefined,
  generation: number,
): Promise<Blob> {
  const response = await fetch(
    serverApiUrl(`/libraries/${id}/file?path=${encodeURIComponent(entry.path)}&hash=${entry.hash}`),
    {
      credentials: 'include',
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(45000)])
        : AbortSignal.timeout(45000),
    },
  );
  if (!response.ok)
    throw new HttpError(
      response.status,
      (await response.json().catch(() => ({ error: '文件读取失败' }))).error,
    );
  const bytes = await response.arrayBuffer();
  if (signal?.aborted) throw abortError(signal);
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
  if (signal?.aborted) throw abortError(signal);
  if (hash !== entry.hash) throw new Error('文件刚刚更新，请同步后重试');
  if (generation !== cacheGeneration()) throw abortError(signal);
  return new Blob([bytes], { type: entry.mediaType });
}
export async function fileBlob(
  user: User,
  id: string,
  entry: FileEntry,
  network = true,
  signal?: AbortSignal,
  requireStorage = false,
): Promise<Blob> {
  if (signal?.aborted) throw abortError(signal);
  const generation = cacheGeneration();
  const hit = await cached<Blob>(blobKey(user, id, entry.hash)).catch(() => undefined);
  if (signal?.aborted) throw abortError(signal);
  if (hit instanceof Blob && hit.size === entry.size)
    return hit.type === entry.mediaType ? hit : hit.slice(0, hit.size, entry.mediaType);
  const bridge = isLocalUser(user) && nativeStorage();
  if (bridge && bridge.readBlob) {
    const manifest = manifestKey(user, id);
    const scope = (await storageRecordName(manifest)).slice(0, 64);
    const recovered = await readNativeBlob(bridge, scope, entry, signal).catch(() => undefined);
    if (signal?.aborted || generation !== cacheGeneration()) throw abortError(signal);
    if (recovered) {
      // A concurrent delete or mirror replacement may have retired this hash.
      await cacheAccess('readwrite', (store) => {
        const request = store.get(manifest);
        request.onsuccess = () => {
          const current = request.result as Manifest | undefined;
          if (current?.files.some((file) => file.hash === entry.hash))
            store.put(recovered, blobKey(user, id, entry.hash));
        };
        return request;
      }).catch(() => undefined);
      if (signal?.aborted || generation !== cacheGeneration()) throw abortError(signal);
      return recovered;
    }
  }
  if (!network || isLocalUser(user))
    throw new Error('这份文件尚未保存到本机，请重新导入或恢复本机资料库');
  const blob = await fetchRemoteFileBlob(id, entry, signal, generation);
  try {
    await save(blobKey(user, id, entry.hash), blob);
  } catch {
    if (requireStorage) throw new Error('本机存储空间不足，文件未能保存；已有存档保留');
    window.dispatchEvent(new Event('codesip:cache-write-failed'));
  }
  if (generation !== cacheGeneration() || signal?.aborted) throw abortError(signal);
  return blob;
}
export async function downloadLibrary(
  user: User,
  manifest: Manifest,
  progress: (done: number, total: number) => void,
  signal?: AbortSignal,
  scope: 'all' | 'saved' = 'all',
) {
  const generation = cacheGeneration();
  const prefix = `${user.id}:blob:${manifest.library.id}:`;
  let files = manifest.files;
  let existingHashes: Set<string>;
  if (scope === 'saved') {
    const [previous, offline, keys] = await Promise.all([
      cached<Manifest>(manifestKey(user, manifest.library.id)),
      cached<{ revision: number }>(`${user.id}:offline:${manifest.library.id}`),
      cachedKeysByPrefix(prefix),
    ]);
    existingHashes = new Set(keys.map((key) => key.slice(prefix.length)));
    // A deliberately saved full archive stays complete across revisions.
    // Ordinary sync updates only files already read or saved on this device.
    if (!previous || offline?.revision !== previous.library.revision) {
      const oldHashes = new Map(previous?.files.map((file) => [file.path, file.hash]));
      files = manifest.files.filter(
        (file) => existingHashes.has(file.hash) || existingHashes.has(oldHashes.get(file.path) || ''),
      );
    }
  } else {
    const keys = await cachedKeysByPrefix(prefix);
    existingHashes = new Set(keys.map((key) => key.slice(prefix.length)));
  }
  if (signal?.aborted || generation !== cacheGeneration()) throw abortError(signal);
  const controller = new AbortController();
  const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  const pendingWrites: Array<[string, unknown]> = [];
  const inFlightByHash = new Map<string, Promise<void>>();
  let flushTail: Promise<void> = Promise.resolve();
  const enqueueWrite = (key: string, value: unknown) => {
    pendingWrites.push([key, value]);
    if (pendingWrites.length < DOWNLOAD_BATCH_SIZE) return;
    const chunk = pendingWrites.splice(0, DOWNLOAD_BATCH_SIZE);
    const write = flushTail.then(async () => {
      if (combined.aborted || generation !== cacheGeneration()) throw abortError(combined);
      try {
        await saveBatch(chunk, DOWNLOAD_BATCH_SIZE);
      } catch {
        if (combined.aborted || generation !== cacheGeneration()) throw abortError(combined);
        throw new Error('本机存储空间不足，文件未能保存；已有存档保留');
      }
    });
    flushTail = write.catch((error) => {
      controller.abort(error);
      throw error;
    });
  };
  let done = 0;
  try {
    await runWithConcurrency(
      files,
      DOWNLOAD_CONCURRENCY,
      async (file) => {
        try {
          if (combined.aborted || generation !== cacheGeneration()) throw abortError(combined);
          if (existingHashes.has(file.hash)) {
            const hit = await cached<Blob>(
              blobKey(user, manifest.library.id, file.hash),
            ).catch(() => undefined);
            if (combined.aborted || generation !== cacheGeneration()) throw abortError(combined);
            if (hit instanceof Blob && hit.size === file.size) {
              progress(++done, files.length);
              return;
            }
          }
          if (isLocalUser(user))
            throw new Error('这份文件尚未保存到本机，请重新导入或恢复本机资料库');
          let download = inFlightByHash.get(file.hash);
          if (!download) {
            download = (async () => {
              const blob = await fetchRemoteFileBlob(
                manifest.library.id,
                file,
                combined,
                generation,
              );
              if (combined.aborted || generation !== cacheGeneration())
                throw abortError(combined);
              existingHashes.add(file.hash);
              enqueueWrite(blobKey(user, manifest.library.id, file.hash), blob);
            })();
            inFlightByHash.set(file.hash, download);
          }
          await download;
          if (combined.aborted || generation !== cacheGeneration()) throw abortError(combined);
          progress(++done, files.length);
        } catch (error) {
          controller.abort(error);
          throw error;
        }
      },
      combined,
    );
  } catch (error) {
    await flushTail.catch(() => {});
    throw controller.signal.reason ?? error;
  }
  await flushTail;
  if (combined.aborted || generation !== cacheGeneration()) throw abortError(combined);
  const finalBatch: Array<[string, unknown]> = [
    ...pendingWrites,
    [manifestKey(user, manifest.library.id), manifest],
  ];
  if (files.length === manifest.files.length)
    finalBatch.push([
      `${user.id}:offline:${manifest.library.id}`,
      {
        revision: manifest.library.revision,
        date: new Date().toISOString(),
      },
    ]);
  try {
    await saveBatch(finalBatch, DOWNLOAD_BATCH_SIZE);
  } catch (error) {
    if (combined.aborted || generation !== cacheGeneration()) throw abortError(combined);
    if (pendingWrites.length) throw new Error('本机存储空间不足，文件未能保存；已有存档保留');
    throw error;
  }
  if (combined.aborted || generation !== cacheGeneration()) throw abortError(combined);
}
// Publish a successful deletion and its local directory in one transaction.
// Blobs are keyed by hash: identical files must keep their shared cached bytes.
export async function cacheFileRemoval(user: User, manifest: Manifest) {
  const generation = cacheGeneration();
  const database = await cacheDatabase();
  if (generation !== cacheGeneration()) throw abortError();
  const id = manifest.library.id;
  const keep = new Set(manifest.files.map((file) => blobKey(user, id, file.hash)));
  await new Promise<void>((resolve, reject) => {
    const tx = database.transaction('cache', 'readwrite');
    const store = tx.objectStore('cache');
    const prefix = `${user.id}:blob:${id}:`;
    const keys = store.getAllKeys(IDBKeyRange.bound(prefix, prefix + '\uffff'));
    keys.onsuccess = () => {
      const available = new Set(keys.result.map(String));
      for (const key of available) if (!keep.has(key)) store.delete(key);
      if ([...keep].every((key) => available.has(key)))
        store.put(
          { revision: manifest.library.revision, date: new Date().toISOString() },
          `${user.id}:offline:${id}`,
        );
      else store.delete(`${user.id}:offline:${id}`);
    };
    store.put(manifest, manifestKey(user, id));
    const libraries = store.get(`${user.id}:libraries`);
    libraries.onsuccess = () => {
      if (Array.isArray(libraries.result))
        store.put(
          (libraries.result as Library[]).map((library) =>
            library.id === id ? manifest.library : library,
          ),
          `${user.id}:libraries`,
        );
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}
export async function removeLibraryCache(user: User, id: string) {
  const generation = cacheGeneration();
  const database = await cacheDatabase();
  if (generation !== cacheGeneration()) throw abortError();
  let nextLibraries: Library[] | undefined;
  await new Promise<void>((resolve, reject) => {
    const tx = database.transaction('cache', 'readwrite');
    const store = tx.objectStore('cache');
    const cursor = store.openCursor();
    cursor.onsuccess = () => {
      const item = cursor.result;
      if (!item) return;
      const key = String(item.key);
      if (
        key === manifestKey(user, id) ||
        key === `${user.id}:offline:${id}` ||
        key.startsWith(`${user.id}:blob:${id}:`)
      )
        item.delete();
      item.continue();
    };
    const libraries = store.get(`${user.id}:libraries`);
    libraries.onsuccess = () => {
      if (Array.isArray(libraries.result)) {
        nextLibraries = (libraries.result as Library[]).filter((library) => library.id !== id);
        store.put(nextLibraries, `${user.id}:libraries`);
      }
    };
    tx.onabort = () => reject(tx.error);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  if (isLocalUser(user)) {
    forgetNative(manifestKey(user, id));
    if (nextLibraries) persistNative(`${user.id}:libraries`, JSON.stringify(nextLibraries));
    await drainNativeWrites();
  }
}
export const cachedLibraries = (user: User) => cached<LibraryListing[]>(`${user.id}:libraries`);
