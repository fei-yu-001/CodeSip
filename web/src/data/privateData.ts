import { invalidatePrivateData } from './session';
import { cacheAccess, save } from './localCache';
import { cleanupWarning, endedSessionKey, type EndedSession } from './accountCache';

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
    await cacheAccess('readwrite', (store) => {
      store.clear();
      return store.put('closed', endedSessionKey);
    });
    cacheCleared = true;
  } catch {
    incomplete = true;
    // A failed bulk operation must not prevent independent identity cleanup.
    try {
      await cacheAccess('readwrite', (store) => {
        store.delete('profile');
        return store.put(pendingStatus, endedSessionKey);
      });
    } catch {
      // The localStorage marker still prevents automatic restoration.
    }
  }
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith('codesip:') || key === endedSessionKey) continue;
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
