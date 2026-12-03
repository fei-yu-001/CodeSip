import { webview } from '@kit.ArkWeb';
import { common } from '@kit.AbilityKit';
import { util } from '@kit.ArkTS';
import { fileInbox, ReceivedFile } from './FileInbox';
import { trustedCloud, trustedLocal, validName, TEXT_LIMIT } from './FilePolicy';
export const FILE_BRIDGE_PERMISSION = '{"javascriptProxyPermission":{"urlPermissionList":' +
  '[{"scheme":"https","host":"codesip.ddyu.online","port":"","path":""},' +
  '{"scheme":"https","host":"codesip-local.invalid","port":"","path":"/local-reader.html"}]}}';
interface ShareRequest { name: string; data: string; }
export class FileBridge {
  private controller: webview.WebviewController;
  private context: common.UIAbilityContext;
  constructor(controller: webview.WebviewController, context: common.UIAbilityContext) { this.controller = controller; this.context = context; }
  private allowed(local: boolean): boolean {
    try {
      const main = this.controller.getUrl();
      const frame = this.controller.getLastJavascriptProxyCallingFrameUrl();
      return local ? trustedLocal(main) && trustedLocal(frame) : trustedCloud(main) && trustedCloud(frame);
    } catch (_) { return false; }
  }
  version(): number { return this.allowed(true) || this.allowed(false) ? 1 : 0; }
  events(): boolean { return this.allowed(true) || this.allowed(false); }
  snapshot(): string { return this.allowed(true) ? fileInbox.snapshot() : '{}'; }
  read(id: string, offset: number): string {
    if (this.allowed(true)) return fileInbox.read(id, offset, false);
    return this.allowed(false) ? fileInbox.read(id, offset, true) : '';
  }
  pendingImport(): string { return this.allowed(false) ? fileInbox.pendingImport() : ''; }
  acknowledgeImport(id: string): boolean { return this.allowed(false) && fileInbox.acknowledge(id); }
  openLibrary(id: string): boolean { return this.allowed(true) && fileInbox.stageImport(id); }
  close(): boolean { if (!this.allowed(true)) return false; fileInbox.close(); return true; }
  share(id: string): boolean {
    if (!this.allowed(true) || !fileInbox.current || fileInbox.current.id !== id) return false;
    return fileInbox.startShare(this.context, fileInbox.current);
  }
  shareText(request: string): boolean {
    if (!this.allowed(false) || typeof request !== 'string' || request.length > TEXT_LIMIT * 4 / 3 + 1024) return false;
    try {
      const data: ShareRequest = JSON.parse(request) as ShareRequest;
      if (typeof data.name !== 'string' || !validName(data.name) || /\.zip$/i.test(data.name) || typeof data.data !== 'string' ||
        data.data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data.data)) return false;
      const bytes = new util.Base64Helper().decodeSync(data.data);
      if (bytes.byteLength > TEXT_LIMIT) return false;
      return fileInbox.startShare(this.context, new ReceivedFile(data.name, bytes));
    } catch (_) { return false; }
  }
  shareStatus(): string { return this.allowed(true) || this.allowed(false) ? fileInbox.shareState() : ''; }
}
