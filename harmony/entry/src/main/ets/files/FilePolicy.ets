export const LOCAL_ORIGIN = 'https://codesip-local.invalid';
// The packaged reader is fully local; a cloud account only performs cross-origin
// API calls, so no remote page origin is trusted for native capabilities.
export const BUNDLE_NAME = 'io.github.feiyu001.codesip';
export const CHUNK_SIZE = 48 * 1024;
export const TEXT_LIMIT = 2 * 1024 * 1024;
export const ZIP_LIMIT = 24 * 1024 * 1024;
export function validName(name: string): boolean {
  return name.length > 0 && name.length <= 180 && !name.startsWith('.') &&
    !/[\\/:<>"|?*\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(name) && !/[. ]$/.test(name) &&
    /\.(md|mdown|markdown|markdn|txt|log|csv|json|jsonc|yaml|yml|toml|xml|html|css|scss|js|jsx|ts|tsx|mjs|cjs|py|rs|go|java|kt|c|h|cpp|hpp|cs|swift|sql|sh|ets|zip)$/i.test(name);
}
export function fileLimit(name: string): number { return /\.zip$/i.test(name) ? ZIP_LIMIT : TEXT_LIMIT; }
export function validIncomingUri(uri: string): boolean {
  // Never resolve a caller's URI to our private files. The OS must grant access
  // to an external provider's file; arbitrary paths are not bridge parameters.
  if (uri.length > 4096 || !/^file:\/\/[a-zA-Z0-9.-]+\//.test(uri) || /[?#]/.test(uri)) return false;
  try {
    const decoded = decodeURIComponent(uri);
    const authority = decoded.slice(7).split('/')[0].toLowerCase();
    return authority !== BUNDLE_NAME && !/[\\\u0000-\u001f\u007f]/.test(decoded) &&
      !decoded.split('/').some((part: string) => part === '..' || part === '.');
  } catch (_) { return false; }
}
export function trustedLocal(value: string): boolean { return value === LOCAL_ORIGIN + '/local-reader.html'; }
export function trustedApp(value: string): boolean {
  return value === LOCAL_ORIGIN || value === LOCAL_ORIGIN + '/' ||
    value.startsWith(LOCAL_ORIGIN + '/#') || value === LOCAL_ORIGIN + '/index.html' ||
    value.startsWith(LOCAL_ORIGIN + '/index.html#');
}
export function shareType(name: string): string {
  if (/\.zip$/i.test(name)) return 'general.zip-archive';
  if (/\.(md|mdown|markdown|markdn)$/i.test(name)) return 'general.markdown';
  return 'general.plain-text';
}
