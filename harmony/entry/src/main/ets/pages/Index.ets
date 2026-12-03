import { common } from '@kit.AbilityKit';
import { FileBridge, FILE_BRIDGE_PERMISSION } from '../files/FileBridge';
import { localAsset } from '../files/LocalAssets';
import { LOCAL_ORIGIN, trustedCloud, trustedLocal } from '../files/FilePolicy';
import { fileInbox } from '../files/FileInbox';
import { webview } from '@kit.ArkWeb';
import { QiqiBridge, QIQI_BRIDGE_PERMISSION } from '../qiqi/QiqiBridge';
@Entry
@Component
struct Index {
  private controller: webview.WebviewController = new webview.WebviewController();
  private qiqi: QiqiBridge = new QiqiBridge(this.controller);
  private localController: webview.WebviewController = new webview.WebviewController();
  private files: FileBridge = new FileBridge(this.controller, this.getUIContext().getHostContext() as common.UIAbilityContext);
  private localFiles: FileBridge = new FileBridge(this.localController, this.getUIContext().getHostContext() as common.UIAbilityContext);
  @StorageLink('codesipFileScreen') @Watch('updateActivity') fileScreen: boolean = false;
  @StorageLink('codesipForeground') @Watch('updateActivity') foreground: boolean = true;
  private stopFileEvents?: () => void;
  @State failed: boolean = false;
  @State libraryMounted: boolean = false;
  aboutToAppear(): void {
    this.stopFileEvents = fileInbox.subscribe(() => this.notifyFiles());
    try {
      webview.WebCookieManager.configCookieSync('https://codesip.ddyu.online', '');
    } catch (_) {}
  }
  aboutToDisappear(): void {
    this.stopFileEvents?.();
    this.stopFileEvents = undefined;
    this.qiqi.cancelAll();
    try { this.controller.deleteJavaScriptRegister('CodeSipQiqi'); } catch (_) {}
    try { this.controller.deleteJavaScriptRegister('CodeSipFiles'); } catch (_) {}
    try { this.localController.deleteJavaScriptRegister('CodeSipFiles'); } catch (_) {}
    try {
      webview.WebCookieManager.saveCookieSync();
    } catch (_) {}
  }
  private fileEvent(controller: webview.WebviewController, local: boolean): void {
    try {
      if (!(local ? trustedLocal(controller.getUrl()) : trustedCloud(controller.getUrl()))) return;
      // Constant main-frame script; untrusted file content is never interpolated.
      controller.runJavaScript("window.dispatchEvent(new Event('codesip:files-changed'))").catch(() => {});
    } catch (_) {}
  }
  private notifyFiles(): void {
    if (!this.foreground) return;
    if (this.fileScreen) this.fileEvent(this.localController, true);
    else if (this.libraryMounted) this.fileEvent(this.controller, false);
  }
  private activity(controller: webview.WebviewController, active: boolean, local: boolean): void {
    try {
      if (active) controller.onActive();
      else controller.onInactive();
      if (!(local ? trustedLocal(controller.getUrl()) : trustedCloud(controller.getUrl()))) return;
      const script = active
        ? "window.__codesipActive=true;window.dispatchEvent(new Event('codesip:activity'))"
        : "window.__codesipActive=false;window.dispatchEvent(new Event('codesip:activity'))";
      controller.runJavaScript(script).catch(() => {});
    } catch (_) {}
  }
  private updateActivity(): void {
    // Pause only the hidden surface. Global timer suspension would also freeze
    // explicit saves, sync responses and the other visible WebView.
    if (this.libraryMounted) this.activity(this.controller, this.foreground && !this.fileScreen, false);
    if (this.fileScreen) this.activity(this.localController, this.foreground, true);
  }
  build() {
    Stack() {
      // On an external cold launch the packaged reader is the only WebView.
      // Keep an existing library session mounted when a file arrives on a warm launch.
      if (!this.fileScreen || this.libraryMounted) {
        Web({ src: 'https://codesip.ddyu.online', controller: this.controller })
          .javaScriptProxy({ object: this.qiqi, name: 'CodeSipQiqi', controller: this.controller,
            methodList: ['version', 'start', 'cancel'], permission: QIQI_BRIDGE_PERMISSION })
          .onControllerAttached(() => {
            this.libraryMounted = true;
            this.controller.registerJavaScriptProxy(this.files, 'CodeSipFiles',
              ['version', 'events', 'read', 'pendingImport', 'acknowledgeImport', 'shareText', 'shareStatus'], [], FILE_BRIDGE_PERMISSION);
          })
          .javaScriptAccess(true)
          .domStorageAccess(true)
          .databaseAccess(true)
          .fileAccess(false)
          .mixedMode(MixedMode.None)
          .zoomAccess(false)
          .cacheMode(CacheMode.Default)
          .onPageBegin(() => { this.qiqi.cancelAll(); this.failed = false; })
          .onPageEnd(() => {
            this.updateActivity();
            try {
              webview.WebCookieManager.saveCookieSync();
            } catch (_) {}
          })
          .onErrorReceive((event) => {
            if (event && event.request.isMainFrame()) { this.failed = true; }
          })
          .onOverrideUrlLoading((request: WebResourceRequest) => {
            const url = request.getRequestUrl();
            return !(url === 'https://codesip.ddyu.online' || url.startsWith('https://codesip.ddyu.online/'));
          })
          .onSslErrorEventReceive((event) => { if (event) { event.handler.handleCancel(); } })
          .visibility(this.fileScreen ? Visibility.Hidden : Visibility.Visible)
          .width('100%')
          .height('100%')
      }
      if (this.failed && !this.fileScreen) {
        Column({ space: 20 }) {
          Text('CodeSip').fontSize(30).fontWeight(FontWeight.Medium).fontColor('#25414A')
          Text('暂时无法打开阅读空间').fontSize(18).fontColor('#202929')
          Text('请检查网络，然后重试。已保存的离线内容由阅读器自动恢复。')
            .fontSize(14).fontColor('#717F7D').textAlign(TextAlign.Center)
          Button('重新连接').backgroundColor('#365E64').onClick(() => { this.failed = false; this.controller.refresh(); })
        }.padding(32).width('100%').height('100%').justifyContent(FlexAlign.Center).backgroundColor('#F3F2ED')
      }
      if (this.fileScreen) {
        Web({ src: LOCAL_ORIGIN + '/local-reader.html', controller: this.localController })
          .javaScriptProxy({ object: this.localFiles, name: 'CodeSipFiles', controller: this.localController,
            methodList: ['version', 'events', 'snapshot', 'read', 'openLibrary', 'share', 'shareStatus', 'close'], permission: FILE_BRIDGE_PERMISSION })
          .javaScriptAccess(true)
          .fileAccess(false)
          .domStorageAccess(false)
          .databaseAccess(false)
          .mixedMode(MixedMode.None)
          .zoomAccess(false)
          .onPageEnd(() => this.updateActivity())
          .onInterceptRequest((event) => localAsset(event.request, this.getUIContext().getHostContext() as common.UIAbilityContext))
          .onOverrideUrlLoading((request: WebResourceRequest) => request.getRequestUrl() !== LOCAL_ORIGIN + '/local-reader.html')
          .onSslErrorEventReceive((event) => { if (event) event.handler.handleCancel(); })
          .width('100%').height('100%')
      }
    }.width('100%').height('100%')
  }
  onBackPress(): boolean {
    if (this.fileScreen) { fileInbox.close(); return true; }
    try {
      if (this.controller.accessBackward()) { this.controller.backward(); return true; }
    } catch (_) {
      return false;
    }
    return false;
  }
}
