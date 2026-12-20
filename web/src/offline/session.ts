import { LOCAL_USER } from '../localAccount';
import type { useAccountSession as onlineSession } from '../account/useAccountSession';

const unavailable = () => {
  throw new Error('仅支持本机资料库');
};

// The store app always opens the device library, including after an OSS install.
export function useAccountSession(): ReturnType<typeof onlineSession> {
  return {
    user: LOCAL_USER,
    boot: false,
    needsSetup: false,
    sessionWarning: '',
    cloudLogin: false,
    serverUrl: '',
    serverReady: false,
    connectCloud: unavailable,
    checkServer: unavailable,
    updateServerUrl: unavailable,
    cancelCloudLogin: unavailable,
    login: unavailable,
    logout: unavailable,
  };
}
