import type { User } from '../../shared/types';

export const LOCAL_USER_ID = 'codesip-local-device';
export const CLOUD_ACTIVE_KEY = 'codesip:cloud-active';
export const LOCAL_USER: User = { id: LOCAL_USER_ID, username: '本机空间' };
export const isLocalUser = (user: User | null | undefined): boolean => user?.id === LOCAL_USER_ID;
export const isPackagedLocalApp = (): boolean => {
  if (typeof location === 'undefined') return false;
  if (location.hostname === 'codesip-local.invalid') return true;
  // The iOS shell serves the packaged app from a loopback listener and flags it
  // before any page script runs.
  return (
    typeof window !== 'undefined' &&
    (window as unknown as { __codesipPackagedApp?: boolean }).__codesipPackagedApp === true
  );
};
