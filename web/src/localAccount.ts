import type { User } from '../../shared/types';

export const LOCAL_USER_ID = 'codesip-local-device';
export const CLOUD_ACTIVE_KEY = 'codesip:cloud-active';
export const LOCAL_USER: User = { id: LOCAL_USER_ID, username: '本机空间' };
export const isLocalUser = (user: User | null | undefined): boolean =>
  user?.id === LOCAL_USER_ID;
export const isPackagedLocalApp = (): boolean =>
  typeof location !== 'undefined' && location.hostname === 'codesip-local.invalid';
