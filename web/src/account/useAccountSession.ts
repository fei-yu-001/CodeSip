import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from '../../../shared/types';
import { api, HttpError } from '../data/http';
import { cached } from '../data/localCache';
import {
  endedSession,
  saveAccount,
  cleanupWarning,
  AccountStorageError,
} from '../data/accountCache';
import { clearPrivateData } from '../data/privateData';
import { sessionSignal } from '../data/session';

export interface Credentials {
  username: string;
  password: string;
  setupToken?: string;
}
export interface LogoutOptions {
  preserveDrafts?: boolean;
  remote?: boolean;
}

// Account state and persistence live here. Screens only submit credentials or
// request logout; reader, imports and native file sharing do not own auth flows.
export function useAccountSession(
  notify: (message: string) => void,
  setOffline: (offline: boolean) => void,
) {
  const [user, setUser] = useState<User | null>(null);
  const [boot, setBoot] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [sessionWarning, setSessionWarning] = useState('');
  const lifetime = useRef<AbortController | null>(null);

  useEffect(() => {
    const life = new AbortController();
    lifetime.current = life;
    const signal = AbortSignal.any([life.signal, sessionSignal()]);
    void (async () => {
      try {
        const ended = await endedSession();
        signal.throwIfAborted();
        if (ended) {
          setSessionWarning(ended !== 'closed' ? cleanupWarning : '');
          return;
        }
        const profile = await cached<User>('profile').catch(() => undefined);
        signal.throwIfAborted();
        if (profile) {
          setUser(profile);
          return;
        }
        const status = await api<{ needsSetup: boolean }>('/status', { signal });
        setNeedsSetup(status.needsSetup);
        if (!status.needsSetup) {
          try {
            const session = await api<{ user: User }>('/session', { signal });
            await saveAccount(session.user, signal);
            signal.throwIfAborted();
            setUser(session.user);
          } catch (error) {
            if (error instanceof HttpError && error.status === 401) {
              // Invalidate stale requests, while retaining the existing recovery
              // policy for unsynced annotations and document drafts.
              await clearPrivateData(true).catch(() => setSessionWarning(cleanupWarning));
            } else throw error;
          }
        }
        if (!life.signal.aborted) setOffline(false);
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof AccountStorageError) {
          setSessionWarning(error.message);
          return;
        }
        if (!(error instanceof HttpError)) setOffline(true);
        notify(error instanceof HttpError ? error.message : '无法连接服务，请检查网络后刷新');
      } finally {
        if (!life.signal.aborted) setBoot(false);
      }
    })();
    return () => life.abort();
  }, [notify, setOffline]);

  const login = useCallback(
    async (credentials: Credentials) => {
      const life = lifetime.current;
      if (!life || life.signal.aborted) throw new DOMException('Account closed', 'AbortError');
      const ended = await endedSession();
      if (ended && ended !== 'closed') {
        // Retry incomplete cleanup before another account can use residual data.
        // Session expiry retains drafts; an explicit logout still removes them.
        await clearPrivateData(ended === 'incomplete-preserve-drafts');
      }
      const signal = AbortSignal.any([life.signal, sessionSignal()]);
      const result = await api<{ user: User }>(needsSetup ? '/auth/setup' : '/auth/login', {
        method: 'POST',
        body: JSON.stringify(credentials),
        signal,
      });
      await saveAccount(result.user, signal);
      signal.throwIfAborted();
      setSessionWarning('');
      setUser(result.user);
      setNeedsSetup(false);
      setOffline(false);
    },
    [needsSetup, setOffline],
  );

  const logout = useCallback(
    async ({ preserveDrafts = false, remote = false }: LogoutOptions = {}) => {
      // Wait for the old session cookie to be revoked before offering another
      // login. Otherwise a delayed logout response could erase the new cookie.
      if (remote) await api('/auth/logout', { method: 'POST' }).catch(() => {});
      try {
        await clearPrivateData(preserveDrafts);
        setSessionWarning('');
      } catch (error) {
        setSessionWarning(cleanupWarning);
        throw error;
      } finally {
        setUser(null);
      }
    },
    [],
  );

  return { user, boot, needsSetup, sessionWarning, login, logout };
}
