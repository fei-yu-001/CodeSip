import {
  FILE_CHUNK_BYTES,
  validateFileName,
  validateFileSize,
  base64ToBytes,
  bytesToBase64,
} from './filePolicy';
export interface NativeFileInfo {
  id: string;
  name: string;
  size: number;
}
export interface NativeFileSnapshot {
  file?: NativeFileInfo;
  error?: string;
  loading?: boolean;
}
export interface NativeFiles {
  version(): number;
  events?(): boolean;
  snapshot(): string;
  read(id: string, offset: number): string;
  pendingImport(): string;
  acknowledgeImport(id: string): boolean;
  openLibrary(id: string): boolean;
  share(id: string): boolean;
  shareText(request: string): boolean;
  shareStatus(): string;
  saveText?(name: string, encoded: string): boolean;
  close(): boolean;
}
declare global {
  interface Window {
    CodeSipFiles?: NativeFiles;
  }
}
export function nativeFiles(): NativeFiles | undefined {
  try {
    const bridge = window.CodeSipFiles;
    return bridge?.version() === 1 ? bridge : undefined;
  } catch {
    return undefined;
  }
}
export function parseFileInfo(value: unknown): NativeFileInfo {
  if (!value || typeof value !== 'object') throw new Error('文件信息无效');
  const { id, name, size } = value as NativeFileInfo;
  if (typeof id !== 'string' || !/^[a-zA-Z0-9-]{16,80}$/.test(id) || typeof name !== 'string')
    throw new Error('文件信息无效');
  validateFileName(name);
  validateFileSize(name, size);
  return { id, name, size };
}
export async function readNativeFile(info: NativeFileInfo, signal?: AbortSignal): Promise<File> {
  parseFileInfo(info);
  const bridge = nativeFiles();
  if (!bridge) throw new Error('请使用新版鸿蒙安装包');
  const bytes = new Uint8Array(info.size);
  for (let offset = 0; offset < info.size; offset += FILE_CHUNK_BYTES) {
    signal?.throwIfAborted();
    const chunk = base64ToBytes(bridge.read(info.id, offset));
    if (chunk.length !== Math.min(FILE_CHUNK_BYTES, info.size - offset))
      throw new Error('文件已失效，请重新打开');
    bytes.set(chunk, offset);
    if (offset % (FILE_CHUNK_BYTES * 8) === 0)
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  signal?.throwIfAborted();
  return new File([bytes], info.name, {
    type: /\.zip$/i.test(info.name) ? 'application/zip' : 'text/plain',
  });
}
export async function shareDocument(
  name: string,
  blob: Blob,
  signal?: AbortSignal,
): Promise<'native' | 'system' | 'download'> {
  signal?.throwIfAborted();
  name = validateFileName(name);
  validateFileSize(name, blob.size);
  const bridge = nativeFiles();
  if (bridge) {
    if (/\.zip$/i.test(name)) throw new Error('请从本地文件页面分享 ZIP');
    const data = bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
    signal?.throwIfAborted();
    if (!bridge.shareText(JSON.stringify({ name, data })))
      throw new Error('无法打开分享面板，请稍后重试');
    await waitForNativeShare(bridge, signal);
    return 'native';
  }
  const file = new File([blob], name, { type: blob.type || 'text/plain' });
  if (navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file] });
    return 'system';
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body?.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return 'download';
}

export async function saveDocument(name: string, blob: Blob): Promise<'native' | 'download'> {
  const bridge = nativeFiles();
  if (bridge?.saveText && !/\.zip$/i.test(name)) {
    try {
      const clean = validateFileName(name);
      validateFileSize(clean, blob.size);
      const encoded = bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
      if (bridge.saveText(clean, encoded)) return 'native';
    } catch {
      /* Fall back to browser download if native save rejects this file. */
    }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body?.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'download';
}

// Status checks exist only during a user-initiated share and always terminate.
// "shown" means the system sheet opened, not that a recipient received a file.
export async function waitForNativeShare(bridge: NativeFiles, signal?: AbortSignal) {
  for (let attempt = 0; attempt < 60; attempt++) {
    signal?.throwIfAborted();
    const status = bridge.shareStatus();
    if (status === 'error') throw new Error('无法分享此文件，请稍后重试');
    if (status === 'shown' || status === 'closed') return;
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('分享面板未响应，请稍后重试');
}
