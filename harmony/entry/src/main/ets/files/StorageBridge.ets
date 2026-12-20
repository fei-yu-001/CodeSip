import { webview } from '@kit.ArkWeb';
import { common } from '@kit.AbilityKit';
import { fileIo } from '@kit.CoreFileKit';
import { util } from '@kit.ArkTS';
import { trustedApp } from './FilePolicy';

// A flat, app-private backup of the local reader's durable keys. Names are
// hashed by the web layer, so this bridge never receives a user path.
const NAMESPACE = 'userdata';
const MAX_CHARS = 6 * 1024 * 1024;
const CHUNK = 48 * 1024;
const MAX_BLOB = 8 * 1024 * 1024;
const BLOB_NAME = /^[a-f0-9]{64}\.[a-f0-9]{64}\.blob$/;
const NAME = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,180}$/;

export const STORAGE_PERMISSION = '{"javascriptProxyPermission":{"urlPermissionList":' +
  '[{"scheme":"https","host":"codesip-local.invalid","port":"","path":""}]}}';

export function validStorageName(name: string): boolean {
  return typeof name === 'string' && NAME.test(name) && name.indexOf('..') < 0 &&
    !name.endsWith('.tmp');
}

export class StorageBridge {
  private controller: webview.WebviewController;
  private context: common.UIAbilityContext;
  constructor(controller: webview.WebviewController, context: common.UIAbilityContext) {
    this.controller = controller;
    this.context = context;
  }
  private allowed(): boolean {
    try {
      const main = this.controller.getUrl();
      const caller = this.controller.getLastJavascriptProxyCallingFrameUrl();
      return trustedApp(main) && trustedApp(caller) && main.split('#')[0] === caller.split('#')[0];
    } catch (_) { return false; }
  }
  private root(): string {
    return this.context.filesDir + '/' + NAMESPACE;
  }
  private prepare(): void {
    try { fileIo.mkdirSync(this.root(), true); } catch (_) {}
  }
  version(): number {
    return this.allowed() ? 1 : 0;
  }
  read(name: string): string {
    if (!this.allowed() || !validStorageName(name) || !name.endsWith('.json')) return '';
    try {
      const path = this.root() + '/' + name;
      if (!fileIo.accessSync(path)) return '';
      const text = fileIo.readTextSync(path);
      return typeof text === 'string' && text.length <= MAX_CHARS ? text : '';
    } catch (_) { return ''; }
  }
  write(name: string, value: string): boolean {
    if (!this.allowed() || !validStorageName(name) || !name.endsWith('.json')) return false;
    if (typeof value !== 'string' || value.length === 0 || value.length > MAX_CHARS) return false;
    this.prepare();
    const target = this.root() + '/' + name;
    const temporary = target + '.tmp';
    try {
      const file = fileIo.openSync(
        temporary, fileIo.OpenMode.CREATE | fileIo.OpenMode.WRITE_ONLY | fileIo.OpenMode.TRUNC);
      try {
        const bytes = new util.TextEncoder().encodeInto(value);
        this.writeBytes(file.fd, bytes);
        fileIo.fsyncSync(file.fd);
      } finally {
        fileIo.closeSync(file);
      }
      // A failed replacement must leave the last committed file intact.
      fileIo.renameSync(temporary, target);
      return true;
    } catch (_) {
      try { fileIo.unlinkSync(temporary); } catch (_) {}
      return false;
    }
  }
  private writeBytes(fd: number, bytes: Uint8Array): void {
    let offset = 0;
    while (offset < bytes.length) {
      const buffer = offset === 0 && bytes.byteLength === bytes.buffer.byteLength
        ? bytes.buffer : bytes.slice(offset).buffer;
      const count = fileIo.writeSync(fd, buffer as ArrayBuffer);
      if (count <= 0 || count > bytes.length - offset) throw new Error('Incomplete backup');
      offset += count;
    }
  }
  private validChunk(name: string, offset: number, total: number): boolean {
    return this.allowed() && typeof name === 'string' && BLOB_NAME.test(name) &&
      Number.isSafeInteger(total) && total >= 0 && total <= MAX_BLOB &&
      Number.isSafeInteger(offset) && offset >= 0 && offset % CHUNK === 0 &&
      (offset < total || (offset === 0 && total === 0));
  }
  writeBlob(name: string, offset: number, total: number, encoded: string): boolean {
    if (!this.validChunk(name, offset, total) || typeof encoded !== 'string' ||
      encoded.length > CHUNK * 4 / 3) return false;
    const target = this.root() + '/' + name;
    const temporary = target + '.tmp';
    try {
      const bytes = encoded.length ? new util.Base64Helper().decodeSync(encoded) : new Uint8Array(0);
      if (bytes.length !== Math.min(CHUNK, total - offset)) return false;
      if (offset === 0) this.prepare();
      else if (fileIo.statSync(temporary).size !== offset) return false;
      const finalChunk = offset + bytes.length === total;
      const mode = offset === 0 ? fileIo.OpenMode.CREATE | fileIo.OpenMode.TRUNC : fileIo.OpenMode.APPEND;
      const file = fileIo.openSync(temporary, fileIo.OpenMode.WRITE_ONLY | mode);
      try {
        this.writeBytes(file.fd, bytes);
        if (finalChunk) fileIo.fsyncSync(file.fd);
      } finally {
        fileIo.closeSync(file);
      }
      if (finalChunk) fileIo.renameSync(temporary, target);
      return true;
    } catch (_) {
      try { fileIo.unlinkSync(temporary); } catch (_) {}
      return false;
    }
  }
  readBlob(name: string, offset: number, total: number): string {
    if (!this.validChunk(name, offset, total)) return '';
    const path = this.root() + '/' + name;
    try {
      if (fileIo.statSync(path).size !== total) return '';
      if (total === 0) return 'empty';
      const buffer = new ArrayBuffer(Math.min(CHUNK, total - offset));
      const file = fileIo.openSync(path, fileIo.OpenMode.READ_ONLY);
      try {
        if (fileIo.readSync(file.fd, buffer, { offset }) !== buffer.byteLength) return '';
        return new util.Base64Helper().encodeToStringSync(new Uint8Array(buffer));
      } finally {
        fileIo.closeSync(file);
      }
    } catch (_) { return ''; }
  }
  listBlobs(scope: string): string {
    if (!this.allowed() || typeof scope !== 'string' || !/^[a-f0-9]{64}$/.test(scope)) return '[]';
    try {
      const names = fileIo.listFileSync(this.root())
        .filter((name: string) => BLOB_NAME.test(name) && name.startsWith(scope + '.'))
        .map((name: string) => name.slice(65, 129));
      return JSON.stringify(names);
    } catch (_) { return '[]'; }
  }
  remove(name: string): boolean {
    if (!this.allowed() || !validStorageName(name)) return false;
    try {
      fileIo.unlinkSync(this.root() + '/' + name);
      return true;
    } catch (_) { return false; }
  }
  list(): string {
    if (!this.allowed()) return '[]';
    try {
      const names = fileIo.listFileSync(this.root())
        .filter((name: string) => validStorageName(name) && name.endsWith('.json'));
      return JSON.stringify(names);
    } catch (_) { return '[]'; }
  }
}
