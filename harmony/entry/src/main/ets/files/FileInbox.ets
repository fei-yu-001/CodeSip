import { fileIo, fileUri, picker } from '@kit.CoreFileKit';
import { common, Want, wantConstant } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { systemShare } from '@kit.ShareKit';
import { util } from '@kit.ArkTS';
import { CHUNK_SIZE, fileLimit, validIncomingUri, validName, shareType } from './FilePolicy';

export class ReceivedFile {
  id: string;
  name: string;
  bytes: Uint8Array;
  constructor(name: string, bytes: Uint8Array) { this.id = util.generateRandomUUID(); this.name = name; this.bytes = bytes; }
}
export class FileInfo {
  id: string;
  name: string;
  size: number;
  constructor(file: ReceivedFile) { this.id = file.id; this.name = file.name; this.size = file.bytes.length; }
}
class InboxSnapshot {
  file?: FileInfo;
  error: string = '';
  loading: boolean = false;
}
export class FileInbox {
  private listeners: Set<() => void> = new Set();
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return (): void => { this.listeners.delete(listener); };
  }
  private changed(): void {
    // Notifications contain no path, URI, filename or document bytes. The web
    // reader must re-read through the existing origin-checked bridge.
    for (const listener of this.listeners) {
      try { listener(); } catch (_) {}
    }
  }
  current?: ReceivedFile;
  importing?: ReceivedFile;
  private generation: number = 0;
  private error: string = '';
  private loading: boolean = false;
  private shareBusy: boolean = false;
  private saveBusy: boolean = false;
  private status: string = '';
  private sharedBytes: number = 0;
  private outgoing: Array<string> = [];
  private codec: util.Base64Helper = new util.Base64Helper();

  snapshot(): string {
    const data = new InboxSnapshot();
    data.error = this.error; data.loading = this.loading;
    if (this.current) data.file = new FileInfo(this.current);
    return JSON.stringify(data);
  }
  async receive(want: Want): Promise<void> {
    if (want.action !== 'ohos.want.action.viewData' && want.action !== 'ohos.want.action.sendData') return;
    const generation = ++this.generation;
    this.current = undefined; this.importing = undefined; this.error = ''; this.loading = true;
    AppStorage.setOrCreate('codesipFileScreen', true);
    this.changed();
    try {
      let uri = '';
      if (want.action === 'ohos.want.action.viewData') {
        if (!want.uri || !((want.flags || 0) & wantConstant.Flags.FLAG_AUTH_READ_URI_PERMISSION)) throw new Error('permission');
        uri = want.uri;
      } else {
        const shared = await systemShare.getSharedData(want);
        const records = shared.getRecords();
        if (records.length !== 1 || !records[0].uri) throw new Error('one file required');
        uri = records[0].uri!;
      }
      if (!validIncomingUri(uri)) throw new Error('invalid uri');
      const name = new fileUri.FileUri(uri).name.normalize('NFC');
      if (!validName(name)) throw new Error('unsupported file');
      const limit = fileLimit(name);
      const file = await fileIo.open(uri, fileIo.OpenMode.READ_ONLY);
      let bytes = new Uint8Array(0);
      try {
        const stat = await fileIo.stat(file.fd);
        if (!stat.isFile() || stat.size < 0 || stat.size > limit) throw new Error('file size');
        // The extra byte detects a file growing after stat; never allocate from an untrusted size.
        bytes = new Uint8Array(stat.size);
        let offset = 0;
        while (offset < stat.size) {
          if (generation !== this.generation) return;
          const buffer = new ArrayBuffer(Math.min(CHUNK_SIZE, stat.size - offset));
          // Read sequentially from this fresh descriptor; do not mix an explicit
          // offset with the SDK's advancing file pointer.
          const count = await fileIo.read(file.fd, buffer, { length: buffer.byteLength });
          if (count <= 0 || count > buffer.byteLength) throw new Error('incomplete file');
          bytes.set(new Uint8Array(buffer, 0, count), offset); offset += count;
        }
        const extra = new ArrayBuffer(1);
        if (await fileIo.read(file.fd, extra, { length: 1 }) !== 0) throw new Error('changed file');
      } finally { await fileIo.close(file); }
      if (generation === this.generation) this.current = new ReceivedFile(name, bytes);
    } catch (_) {
      if (generation === this.generation) this.error = '无法读取文件，请检查格式、大小和访问权限';
    } finally {
      if (generation === this.generation) { this.loading = false; this.changed(); }
    }
  }
  read(id: string, offset: number, cloud: boolean): string {
    const file = cloud ? this.importing : this.current;
    if (!file || file.id !== id || !Number.isInteger(offset) || offset < 0 || offset >= file.bytes.length || offset % CHUNK_SIZE !== 0) return '';
    return this.codec.encodeToStringSync(file.bytes.subarray(offset, Math.min(offset + CHUNK_SIZE, file.bytes.length)));
  }
  stageImport(id: string): boolean {
    if (!this.current || this.current.id !== id) return false;
    this.importing = this.current;
    this.current = undefined;
    AppStorage.setOrCreate('codesipFileScreen', false);
    this.changed();
    return true;
  }
  pendingImport(): string { return this.importing ? JSON.stringify(new FileInfo(this.importing)) : ''; }
  acknowledge(id: string): boolean {
    if (this.importing?.id !== id) return false;
    this.importing = undefined; return true;
  }
  close(): void {
    this.generation++; this.current = undefined; this.importing = undefined; this.loading = false; this.error = '';
    AppStorage.setOrCreate('codesipFileScreen', false);
    this.changed();
  }
  shareState(): string { return this.status; }
  startShare(context: common.UIAbilityContext, file: ReceivedFile): boolean {
    if (this.shareBusy || !context) return false;
    this.shareBusy = true; this.status = 'opening';
    this.performShare(context, file).catch((err: BusinessError) => {
      hilog.error(0x0000, 'CodeSip', 'Share failed: %{public}d', err?.code ?? -1);
      this.status = 'error';
    }).finally(() => { this.shareBusy = false; });
    return true;
  }
  saveText(context: common.UIAbilityContext, file: ReceivedFile): boolean {
    if (this.saveBusy || !context) return false;
    this.saveBusy = true;
    this.performSave(context, file).catch((err: BusinessError) => {
      hilog.error(0x0000, 'CodeSip', 'Save failed: %{public}d', err?.code ?? -1);
    }).finally(() => { this.saveBusy = false; });
    return true;
  }
  private async ensureDir(path: string): Promise<void> {
    try {
      await fileIo.mkdir(path, true);
    } catch (err) {
      const code = (err as BusinessError)?.code;
      if (code !== 13900015) throw new Error('mkdir failed');
    }
  }
  private async writeAll(fd: number, bytes: Uint8Array): Promise<void> {
    let offset = 0;
    while (offset < bytes.length) {
      const chunk = bytes.slice(offset, Math.min(offset + CHUNK_SIZE, bytes.length));
      const count = await fileIo.write(fd, chunk.buffer as ArrayBuffer, { length: chunk.byteLength });
      if (count <= 0 || count > chunk.byteLength) throw new Error('write failed');
      offset += count;
    }
  }
  private async performSave(context: common.UIAbilityContext, file: ReceivedFile): Promise<void> {
    const options = new picker.DocumentSaveOptions();
    options.newFileNames = [file.name];
    const documentPicker = new picker.DocumentViewPicker(context);
    const uris = await documentPicker.save(options);
    if (!uris || uris.length === 0 || !uris[0]) return;
    const output = await fileIo.open(
      uris[0],
      fileIo.OpenMode.WRITE_ONLY | fileIo.OpenMode.TRUNC,
    );
    try {
      await this.writeAll(output.fd, file.bytes);
    } finally {
      await fileIo.close(output);
    }
  }
  private async performShare(context: common.UIAbilityContext, file: ReceivedFile): Promise<void> {
    // Each export has an unguessable directory, never overwrites the source, and
    // only its file URI is handed to the system share sheet. Keep it until next
    // app launch so dismiss cannot race the receiving app's read.
    if (this.outgoing.length >= 12 || this.sharedBytes + file.bytes.byteLength > 64 * 1024 * 1024) throw new Error('share limit');
    const root = context.cacheDir + '/codesip-share';
    await this.ensureDir(root);
    const directory = root + '/' + util.generateRandomUUID();
    await fileIo.mkdir(directory);
    const path = directory + '/' + file.name;
    const output = await fileIo.open(path, fileIo.OpenMode.CREATE | fileIo.OpenMode.WRITE_ONLY);
    try {
      await this.writeAll(output.fd, file.bytes);
    } finally { await fileIo.close(output); }
    this.outgoing.push(directory);
    this.sharedBytes += file.bytes.byteLength;
    const record: systemShare.SharedRecord = { utd: shareType(file.name), uri: fileUri.getUriFromPath(path), title: file.name };
    const controller = new systemShare.ShareController(new systemShare.SharedData(record));
    await new Promise<void>((resolve, reject) => {
      const dismiss = (): void => { this.status = 'closed'; controller.off('dismiss', dismiss); resolve(); };
      controller.on('dismiss', dismiss);
      const options: systemShare.ShareControllerOptions = {
        selectionMode: systemShare.SelectionMode.SINGLE,
        previewMode: systemShare.SharePreviewMode.DEFAULT,
      };
      controller.show(context, options).then(() => { if (this.status !== 'closed') this.status = 'shown'; }).catch((err: BusinessError) => {
        controller.off('dismiss', dismiss);
        reject(err);
      });
    });
  }
  async cleanup(context: common.UIAbilityContext): Promise<void> {
    const root = context.cacheDir + '/codesip-share';
    try {
      const dirs = await fileIo.listFile(root);
      for (const dir of dirs) {
        if (!/^[a-zA-Z0-9-]{36}$/.test(dir)) continue;
        const directory = root + '/' + dir;
        const stat = await fileIo.lstat(directory);
        if (!stat.isDirectory() || stat.isSymbolicLink() || Date.now() - stat.mtime * 1000 < 24 * 60 * 60 * 1000) continue;
        for (const name of await fileIo.listFile(directory)) {
          if (!validName(name)) continue;
          await fileIo.unlink(directory + '/' + name);
        }
        await fileIo.rmdir(directory);
      }
    } catch (_) { /* Only generated exports are cleanup targets; never user files. */ }
  }
}
export const fileInbox = new FileInbox();
