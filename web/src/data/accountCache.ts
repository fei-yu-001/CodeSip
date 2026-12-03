import type { User } from '../../../shared/types';
import { cached, cacheAccess } from './localCache';

// A local logout must survive a failed cache clear and an offline server logout.
// Neither this marker nor the cached profile is a server credential.
export const endedSessionKey = 'codesip:session-ended';
export type EndedSession = 'closed' | 'incomplete' | 'incomplete-preserve-drafts';
export const cleanupWarning =
  '已退出登录，但部分本机数据未能清除。请清除此应用的存储后再交给他人使用。';

export class AccountStorageError extends Error {}

export async function endedSession(): Promise<EndedSession | undefined> {
  const results = await Promise.allSettled([
    Promise.resolve().then(() => localStorage.getItem(endedSessionKey)),
    cached<EndedSession>(endedSessionKey),
  ]);
  const markers = results.flatMap((result) =>
    result.status === 'fulfilled' ? [result.value] : [],
  );
  if (markers.includes('incomplete')) return 'incomplete';
  if (markers.includes('incomplete-preserve-drafts')) return 'incomplete-preserve-drafts';
  if (markers.includes('closed')) return 'closed';
  // Unreadable storage is not evidence that the user requested deletion.
  // Stop restoration and explicit login until we can distinguish those states.
  if (results.some((result) => result.status === 'rejected'))
    throw new AccountStorageError('无法读取本机登录状态，请检查存储访问权限后重试。已有草稿保留。');
  return undefined;
}

export async function saveAccount(user: User, signal: AbortSignal) {
  signal.throwIfAborted();
  try {
    await cacheAccess('readwrite', (store) => {
      store.delete(endedSessionKey);
      return store.put(user, 'profile');
    });
    signal.throwIfAborted();
    localStorage.removeItem(endedSessionKey);
  } catch (error) {
    signal.throwIfAborted();
    throw new AccountStorageError('无法保存本机登录状态，请检查存储空间和访问权限后重试。', {
      cause: error,
    });
  }
}
