import { cacheGeneration } from './session';
import { abortError } from './abort';
import { persistNative, forgetNative, mirrorableStorageKey } from '../mobile/nativeStorage';
let dbPromise: Promise<IDBDatabase> | undefined;
export function cacheDatabase() {
  return (dbPromise ??= new Promise((resolve, reject) => {
    try {
      const req = indexedDB.open('codesip-reader', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('cache');
      req.onsuccess = () => resolve(req.result);
      req.onblocked = () => {
        dbPromise = undefined;
        reject(new Error('本机资料库暂时无法打开'));
      };
      req.onerror = () => {
        dbPromise = undefined;
        reject(req.error);
      };
    } catch (error) {
      dbPromise = undefined;
      reject(error);
    }
  }));
}
export async function cacheAccess<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest,
): Promise<T> {
  const generation = cacheGeneration();
  const database = await cacheDatabase();
  if (mode === 'readwrite' && generation !== cacheGeneration()) throw abortError();
  return new Promise((resolve, reject) => {
    const tx = database.transaction('cache', mode);
    let req: IDBRequest;
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || abortError());
    try {
      req = operation(tx.objectStore('cache'));
    } catch (error) {
      // A synchronous quota/security error after an earlier request must roll
      // back that request too (for example removing an account logout marker).
      tx.abort();
      reject(error);
    }
  });
}
export const cached = <T>(key: string) => cacheAccess<T | undefined>('readonly', (s) => s.get(key));
export const cachedKeysByPrefix = async (prefix: string): Promise<string[]> => {
  const keys = await cacheAccess<IDBValidKey[]>('readonly', (s) =>
    s.getAllKeys(IDBKeyRange.bound(prefix, prefix + '\uffff')),
  );
  return keys.map(String);
};
export const save = async (key: string, value: unknown) => {
  await cacheAccess('readwrite', (s) => s.put(value, key));
  if (!mirrorableStorageKey(key)) return;
  try {
    persistNative(key, JSON.stringify(value));
  } catch {
    /* The native backup is optional; IndexedDB already holds the value. */
  }
};
export const saveBatch = async (
  entries: ReadonlyArray<readonly [string, unknown]>,
  chunkSize = 32,
) => {
  if (!entries.length) return;
  const generation = cacheGeneration();
  const database = await cacheDatabase();
  const step = Math.max(1, chunkSize);
  for (let offset = 0; offset < entries.length; offset += step) {
    if (generation !== cacheGeneration()) throw abortError();
    const chunk = entries.slice(offset, offset + step);
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction('cache', 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || abortError());
      try {
        const store = tx.objectStore('cache');
        for (const [key, value] of chunk) store.put(value, key);
      } catch (error) {
        tx.abort();
        reject(error);
      }
    });
    for (const [key, value] of chunk) {
      if (!mirrorableStorageKey(key)) continue;
      try {
        persistNative(key, JSON.stringify(value));
      } catch {
        /* The native backup is optional; IndexedDB already holds the value. */
      }
    }
  }
};
export const remove = async (key: string) => {
  await cacheAccess('readwrite', (s) => s.delete(key));
  forgetNative(key);
};
