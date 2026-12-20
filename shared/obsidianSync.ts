export const MAX_LOCAL_ARCHIVE = 24 * 1024 * 1024;
export const MAX_LOCAL_FILE = 8 * 1024 * 1024;
export const MAX_LOCAL_LIBRARY = 64 * 1024 * 1024;
export const MAX_LOCAL_FILES = 4000;
export const PACKAGE_PATH = '.codesip/package.json';

export function cleanLocalPath(input: string): string {
  if (!input || input.length > 700 || /[\\:\u0000-\u001f\u007f]/.test(input))
    throw new Error('文件路径无效');
  const normalized = input.normalize('NFC');
  if (
    normalized
      .split('/')
      .some((part) => !part || part === '.' || part === '..' || part.length > 255)
  )
    throw new Error('文件路径无效');
  return normalized;
}

const excluded = new Set([
  '.git',
  '.obsidian',
  'node_modules',
  '.trash',
  '__macosx',
  '.ds_store',
  '.hvigor',
  'oh_modules',
]);
export function excludedLocalPath(path: string): boolean {
  return path
    .toLowerCase()
    .split('/')
    .some((part) => excluded.has(part) || part.startsWith('.env') || part.startsWith('._'));
}

export function isPrivateHost(host: string): boolean {
  const parts = host.split('.');
  if (
    parts.length !== 4 ||
    parts.some((part) => !/^(0|[1-9]\d{0,2})$/.test(part) || Number(part) > 255)
  )
    return false;
  const [a, b] = parts.map(Number);
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}
