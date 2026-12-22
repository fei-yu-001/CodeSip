import { webview } from '@kit.ArkWeb';
import { common } from '@kit.AbilityKit';
import { util } from '@kit.ArkTS';
import { fileInbox, ReceivedFile } from './FileInbox';
import { trustedLocal, trustedApp, validName, TEXT_LIMIT } from './FilePolicy';
export const FILE_BRIDGE_PERMISSION = '{"javascriptProxyPermission":{"urlPermissionList":' +
  '[{"scheme":"https","host":"codesip-local.invalid","port":"","path":""}]}}';
interface ShareRequest { name: string; data: string; }
export class FileBridge {
  private controller: webview.WebviewController;
  private context: common.UIAbilityContext;
  constructor(controller: webview.WebviewController, context: common.UIAbilityContext) { this.controller = controller; this.context = context; }
  private page(value: string): boolean { return trustedLocal(value) || trustedApp(value); }
  private allowed(): boolean {
    try {
      const main = this.controller.getUrl();
      const frame = this.controller.getLastJavascriptProxyCallingFrameUrl();
      // One surface class at a time: the external-file reader and the full app
      // never exchange a capability through a cross-class frame.
      return this.page(main) && this.page(frame) && trustedLocal(main) === trustedLocal(frame);
    } catch (_) { return false; }
  }
  private allowedReader(): boolean {
    try {
      return trustedLocal(this.controller.getUrl()) &&
        trustedLocal(this.controller.getLastJavascriptProxyCallingFrameUrl());
    } catch (_) { return false; }
  }
  private allowedApp(): boolean {
    try {
      return trustedApp(this.controller.getUrl()) &&
        trustedApp(this.controller.getLastJavascriptProxyCallingFrameUrl());
    } catch (_) { return false; }
  }
  version(): number { return this.allowed() ? 1 : 0; }
  events(): boolean { return this.allowed(); }
  snapshot(): string { return this.allowedReader() ? fileInbox.snapshot() : '{}'; }
  read(id: string, offset: number): string {
    if (!this.allowed()) return '';
    try {
      // Only the full app receives a file staged by the external reader.
      return fileInbox.read(id, offset, trustedApp(this.controller.getUrl()));
    } catch (_) { return ''; }
  }
  pendingImport(): string { return this.allowedApp() ? fileInbox.pendingImport() : ''; }
  acknowledgeImport(id: string): boolean { return this.allowedApp() && fileInbox.acknowledge(id); }
  openLibrary(id: string): boolean { return this.allowedReader() && fileInbox.stageImport(id); }
  close(): boolean { if (!this.allowedReader()) return false; fileInbox.close(); return true; }
  share(id: string): boolean {
    if (!this.allowedReader() || !fileInbox.current || fileInbox.current.id !== id) return false;
    return fileInbox.startShare(this.context, fileInbox.current);
  }
  shareText(request: string): boolean {
    // Only the full app exports a file by value; the external reader shares its
    // own receipt through share(), so the staged copy cannot be re-exported.
    if (!this.allowedApp()) return false;
    if (typeof request !== 'string' || request.length > TEXT_LIMIT * 4 / 3 + 1024) return false;
    try {
      const data: ShareRequest = JSON.parse(request) as ShareRequest;
      if (typeof data.name !== 'string' || !validName(data.name) || /\.zip$/i.test(data.name) || typeof data.data !== 'string' ||
        data.data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data.data)) return false;
      const bytes = data.data.length ? new util.Base64Helper().decodeSync(data.data) : new Uint8Array(0);
      if (bytes.byteLength > TEXT_LIMIT) return false;
      return fileInbox.startShare(this.context, new ReceivedFile(data.name, bytes));
    } catch (_) { return false; }
  }
  saveText(name: string, encoded: string): boolean {
    if (!this.allowedApp()) return false;
    if (typeof name !== 'string' || !validName(name) || /\.zip$/i.test(name) ||
      typeof encoded !== 'string' || encoded.length > TEXT_LIMIT * 4 / 3 + 4 ||
      encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) return false;
    try {
      const bytes = encoded.length ? new util.Base64Helper().decodeSync(encoded) : new Uint8Array(0);
      if (bytes.byteLength > TEXT_LIMIT) return false;
      return fileInbox.saveText(this.context, new ReceivedFile(name, bytes));
    } catch (_) { return false; }
  }
  shareStatus(): string { return this.allowed() ? fileInbox.shareState() : ''; }
}
