import {
  drainNativeWrites, mirrorableStorageKey, nativeStorage, persistNative, readNativeRecords,
} from './nativeStorage';
import { cacheAccess, cached } from '../data/localCache';
import { LOCAL_USER_ID } from '../localAccount';

// Native backups only fill gaps: Web storage is written first and stays
// authoritative whenever it already holds a readable copy.
export interface NativeRestoreTarget {
  local: Pick<Storage, 'getItem' | 'setItem'>;
  keys?(): Promise<string[]>;
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
}

const webStore: NativeRestoreTarget = {
  get local() { return window.localStorage; },
  get: cached,
  async put(key, value) {
    // Do not write recovered data straight back into the sandbox.
    await cacheAccess('readwrite', (store) => store.add(value, key));
  },
  async keys() {
    const keys: string[] = [];
    try {
      keys.push(...Object.keys(window.localStorage).filter(mirrorableStorageKey));
    } catch { /* IndexedDB may still be available. */ }
    const prefix = `${LOCAL_USER_ID}:manifest:`;
    const manifests = await cacheAccess<string[]>('readonly', (store) =>
      store.getAllKeys(IDBKeyRange.bound(prefix, prefix + '\uffff')),
    ).catch(() => []);
    return [...keys, ...manifests, `${LOCAL_USER_ID}:libraries`];
  },
};

function validRecord(key: string, value: unknown): boolean {
  if (key.startsWith('codesip:annotations:')) return Array.isArray(value);
  if (key.startsWith('codesip:document:'))
    return !!value && typeof value === 'object' && 'copy' in value && 'draft' in value;
  if (key === `${LOCAL_USER_ID}:libraries`)
    return Array.isArray(value) && value.every((item) => typeof item?.id === 'string');
  const manifest = value as { library?: { id?: string }; files?: unknown };
  return typeof manifest?.library?.id === 'string' &&
    key === `${LOCAL_USER_ID}:manifest:${manifest.library.id}` && Array.isArray(manifest.files);
}

export async function restoreNativeStorage(store: NativeRestoreTarget = webStore): Promise<number> {
  if (!nativeStorage()) return 0;
  const backups = new Map((await readNativeRecords()).map(({ key, value }) => [key, value]));
  const keys = new Set([...backups.keys(), ...((await store.keys?.()) ?? [])]);
  let restored = 0;
  for (const key of keys) {
    if (!mirrorableStorageKey(key)) continue;
    try {
      const local = key.startsWith('codesip:');
      const saved = backups.get(key);
      const current = local ? store.local.getItem(key) : JSON.stringify(await store.get(key));
      if (current != null) {
        // Upgrade existing installations and repair an interrupted backup.
        const isManifest = key.startsWith(`${LOCAL_USER_ID}:manifest:`);
        if ((current !== saved || isManifest) && validRecord(key, JSON.parse(current))) {
          const id = key.slice(`${LOCAL_USER_ID}:manifest:`.length);
          persistNative(key, current, isManifest ? {
            get: (hash) => store.get(`${LOCAL_USER_ID}:blob:${id}:${hash}`),
          } : undefined);
        }
        continue;
      }
      if (!saved) continue;
      const value: unknown = JSON.parse(saved);
      if (!validRecord(key, value)) continue;
      if (local) store.local.setItem(key, saved);
      else await store.put(key, value);
      restored++;
    } catch {
      /* Invalid payloads and storage failures keep the remaining records usable. */
    }
  }
  await drainNativeWrites();
  return restored;
}
