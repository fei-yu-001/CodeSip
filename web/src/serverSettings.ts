import { isPackagedLocalApp } from './localAccount';
import { storeEdition } from './edition';

const SERVER_URL_KEY = 'codesip:server-url';
const currentOrigin = () =>
  typeof location === 'undefined' ? 'http://127.0.0.1:4318' : location.origin;

export function normalizeServerUrl(
  value: string,
  currentHost = typeof location === 'undefined' ? 'localhost' : location.hostname,
): string {
  const input = value.trim();
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new Error('请输入完整的服务器 HTTPS 地址');
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) ||
    url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
    url.origin === 'null'
  )
    throw new Error('服务器地址必须是 HTTPS 源；仅本机地址可使用 HTTP');
  if (currentHost === 'codesip-local.invalid' && url.hostname === currentHost)
    throw new Error('服务器地址不能指向应用本身');
  return url.origin;
}

export const readServerUrl = (): string => {
  if (isPackagedLocalApp()) return readConfiguredServerUrl();
  return readConfiguredServerUrl() || currentOrigin();
};
function readConfiguredServerUrl(): string {
  try {
    const stored = localStorage.getItem(SERVER_URL_KEY);
    if (stored) return normalizeServerUrl(stored);
  } catch {
    return '';
  }
  return '';
}

export function saveServerUrl(value: string): string {
  const normalized = normalizeServerUrl(value);
  localStorage.setItem(SERVER_URL_KEY, normalized);
  return normalized;
}

export function serverApiUrl(path: string): string {
  if (storeEdition) throw new Error('仅支持本机资料库');
  const configured = readConfiguredServerUrl();
  if (!isPackagedLocalApp() && (!configured || configured === currentOrigin())) return '/api' + path;
  const origin = configured || currentOrigin();
  return new URL('/api' + path, origin).toString();
}
