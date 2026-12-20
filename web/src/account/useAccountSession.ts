import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from '../../../shared/types';
import { api, HttpError } from '../data/http';
import { LOCAL_USER, isLocalUser, isPackagedLocalApp, CLOUD_ACTIVE_KEY } from '../localAccount';
import {
  endedSession,
  saveAccount,
  cleanupWarning,
  AccountStorageError,
} from '../data/accountCache';
import { cached } from '../data/localCache';
import { clearPrivateData } from '../data/privateData';
import { sessionSignal } from '../data/session';
import { readServerUrl, saveServerUrl } from '../serverSettings';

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
  const [user, setUser] = useState<User>(LOCAL_USER);
  const [boot, setBoot] = useState(!isPackagedLocalApp());
  const [needsSetup, setNeedsSetup] = useState(false);
  const [sessionWarning, setSessionWarning] = useState('');
  const [cloudLogin, setCloudLogin] = useState(false);
  const [serverUrl, setServerUrlState] = useState(readServerUrl);
  const [serverReady, setServerReady] = useState(false);
  const lifetime = useRef<AbortController | null>(null);

  useEffect(() => {
    const life = new AbortController();
    const signal = AbortSignal.any([life.signal, sessionSignal()]);
    if (isPackagedLocalApp()) {
      let resume = false;
      try {
        resume = localStorage.getItem(CLOUD_ACTIVE_KEY) === 'true';
      } catch {
        resume = false;
      }
      if (!resume || !readServerUrl()) return () => life.abort();
      void (async () => {
        try {
          const profile = await cached<User>('profile').catch(() => undefined);
          signal.throwIfAborted();
          if (!profile || isLocalUser(profile)) return;
          const session = await api<{ user: User }>('/session', { signal });
          await saveAccount(session.user, signal);
          signal.throwIfAborted();
          if (!life.signal.aborted) {
            setUser(session.user);
            setOffline(false);
          }
        } catch {
          if (!life.signal.aborted) setOffline(!navigator.onLine);
        }
      })();
      return () => life.abort();
    }

    void (async () => {
      try {
        const ended = await endedSession();
        signal.throwIfAborted();
        if (ended) {
          // Keep warning about residual data after an incomplete logout cleanup.
          setSessionWarning(ended !== 'closed' ? cleanupWarning : '');
          return;
        }
        const profile = await cached<User>('profile').catch(() => undefined);
        signal.throwIfAborted();
        if (profile && !isLocalUser(profile)) {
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
            setOffline(false);
          } catch (error) {
            if (error instanceof HttpError && error.status === 401)
              await clearPrivateData(true).catch(() => setSessionWarning(cleanupWarning));
            else throw error;
          }
        }
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof AccountStorageError) setSessionWarning(error.message);
        else if (!(error instanceof HttpError)) setOffline(true);
      } finally {
        if (!life.signal.aborted) setBoot(false);
      }
    })();
    return () => life.abort();
  }, [setOffline]);

  const connectCloud = useCallback(() => {
    lifetime.current = new AbortController();
    setServerReady(false);
    setCloudLogin(true);
  }, []);

  const checkServer = useCallback(async (value: string) => {
    try {
      const normalized = saveServerUrl(value);
      setServerUrlState(normalized);
      const life = new AbortController();
      lifetime.current = life;
      const status = await api<{ needsSetup: boolean }>('/status', { signal: life.signal });
      setNeedsSetup(status.needsSetup);
      setServerReady(true);
      setSessionWarning('');
      setOffline(false);
      return true;
    } catch (error) {
      setServerReady(false);
      setOffline(true);
      notify(error instanceof HttpError ? error.message : (error as Error).message || '无法连接同步服务器，请检查网络和地址');
      return false;
    }
  }, [notify, setOffline]);

  const updateServerUrl = useCallback((value: string) => {
    setServerUrlState(value);
    setServerReady(false);
  }, []);

  const cancelCloudLogin = useCallback(() => {
    lifetime.current?.abort();
    lifetime.current = null;
    setCloudLogin(false);
    setNeedsSetup(false);
    setServerReady(false);
  }, []);

  const login = useCallback(
    async (credentials: Credentials) => {
      if (!serverReady) throw new Error('请先检查服务器地址');
      const ended = await endedSession();
      if (ended && ended !== 'closed')
        await clearPrivateData(ended === 'incomplete-preserve-drafts');
      let life = lifetime.current;
      if (!life || life.signal.aborted) {
        life = new AbortController();
        lifetime.current = life;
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
      try {
        localStorage.setItem(CLOUD_ACTIVE_KEY, 'true');
      } catch {
        /* The current cloud session works even when the remember preference cannot be stored. */
      }
      setCloudLogin(false);
      setNeedsSetup(false);
      setOffline(false);
    },
    [needsSetup, serverReady, setOffline],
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
        setUser(LOCAL_USER);
        try {
          localStorage.removeItem(CLOUD_ACTIVE_KEY);
        } catch {
          /* Local reading remains available if the session preference is read-only. */
        }
        setCloudLogin(false);
        setNeedsSetup(false);
        setServerReady(false);
        setOffline(!navigator.onLine);
      }
    },
    [],
  );

  return { user, boot, needsSetup, sessionWarning, cloudLogin, serverUrl, serverReady, connectCloud, checkServer, updateServerUrl, cancelCloudLogin, login, logout };
}
