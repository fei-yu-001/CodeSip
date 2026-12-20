import { invalidatePrivateData } from './session';
import { cacheDatabase, save } from './localCache';
import { cleanupWarning, endedSessionKey, type EndedSession } from './accountCache';
import { LOCAL_USER_ID } from '../localAccount';

const isLocalKey = (key: string) =>
  key.startsWith(`${LOCAL_USER_ID}:`) || key.includes(`:${LOCAL_USER_ID}:`);

export async function clearPrivateData(keepAnnotations = false) {
  invalidatePrivateData();
  const pendingStatus: EndedSession = keepAnnotations ? 'incomplete-preserve-drafts' : 'incomplete';
  // Record the intent before any asynchronous deletion. A surviving profile or
  // a still-valid server cookie must not sign this device back in after reload.
  try {
    localStorage.setItem(endedSessionKey, pendingStatus);
  } catch {
    // Clearing other keys may free space; IndexedDB provides a second marker.
  }
  let incomplete = false;
  let cacheCleared = false;
  try {
    const database = await cacheDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction('cache', 'readwrite');
      const store = tx.objectStore('cache');
      const cursor = store.openCursor();
      cursor.onsuccess = () => {
        const item = cursor.result;
        if (!item) return;
        if (!isLocalKey(String(item.key)) && item.key !== endedSessionKey) item.delete();
        item.continue();
      };
      store.put('closed', endedSessionKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    cacheCleared = true;
  } catch {
    incomplete = true;
    try {
      const database = await cacheDatabase();
      await new Promise<void>((resolve, reject) => {
        const tx = database.transaction('cache', 'readwrite');
        tx.objectStore('cache').delete('profile');
        tx.objectStore('cache').put(pendingStatus, endedSessionKey);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } catch {
      // The localStorage marker still prevents automatic restoration.
    }
  }
  try {
    for (const key of Object.keys(localStorage)) {
      if (
        !key.startsWith('codesip:') ||
        key === endedSessionKey ||
        key === 'codesip:server-url' ||
        isLocalKey(key)
      ) continue;
      if (
        keepAnnotations &&
        (key.startsWith('codesip:annotations:') || key.startsWith('codesip:document:'))
      )
        continue;
      try {
        localStorage.removeItem(key);
      } catch {
        incomplete = true;
      }
    }
  } catch {
    incomplete = true;
  }
  const status: EndedSession = incomplete ? pendingStatus : 'closed';
  try {
    localStorage.setItem(endedSessionKey, status);
  } catch {
    if (!cacheCleared) incomplete = true;
  }
  if (incomplete && cacheCleared) {
    await save(endedSessionKey, pendingStatus).catch(() => {});
  }
  if (incomplete) throw new Error(cleanupWarning);
}
