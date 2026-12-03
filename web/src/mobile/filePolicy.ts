export const MAX_TEXT_BYTES = 2 * 1024 * 1024;
export const MAX_ARCHIVE_BYTES = 24 * 1024 * 1024;
export const FILE_CHUNK_BYTES = 48 * 1024;
export const markdownName = (name: string) => /\.(md|mdown|markdown|markdn)$/i.test(name);
const textExtensions =
  /\.(md|mdown|markdown|markdn|txt|log|csv|json|jsonc|yaml|yml|toml|xml|html|css|scss|js|jsx|ts|tsx|mjs|cjs|py|rs|go|java|kt|c|h|cpp|hpp|cs|swift|sql|sh|ets)$/i;
export function validateFileName(name: string): string {
  const clean = name.normalize('NFC');
  if (
    !clean ||
    clean.length > 180 ||
    clean.startsWith('.') ||
    /[\\/:<>"|?*\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(clean) ||
    /[. ]$/.test(clean)
  )
    throw new Error('文件名不受支持');
  if (!textExtensions.test(clean) && !/\.zip$/i.test(clean))
    throw new Error('支持 Markdown、文本、源码和 ZIP 文件');
  return clean;
}
export function validateFileSize(name: string, size: number) {
  const limit = /\.zip$/i.test(name) ? MAX_ARCHIVE_BYTES : MAX_TEXT_BYTES;
  if (!Number.isSafeInteger(size) || size < 0 || size > limit)
    throw new Error(/\.zip$/i.test(name) ? 'ZIP 文件不得超过 24 MB' : '文本文件不得超过 2 MB');
}
export function decodeLocalText(bytes: Uint8Array) {
  if (bytes.byteLength > MAX_TEXT_BYTES || bytes.includes(0)) throw new Error('文件不是支持的文本');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('请使用 UTF-8 编码的文本文件');
  }
}
export function bytesToBase64(bytes: Uint8Array) {
  let result = '';
  for (let i = 0; i < bytes.length; i += 8192)
    result += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(result);
}
export function base64ToBytes(encoded: string) {
  if (
    encoded.length > (FILE_CHUNK_BYTES * 4) / 3 + 4 ||
    encoded.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)
  )
    throw new Error('文件传输数据无效');
  return Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
}
