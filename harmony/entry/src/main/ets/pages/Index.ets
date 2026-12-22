import { common } from '@kit.AbilityKit';
import { FileBridge, FILE_BRIDGE_PERMISSION } from '../files/FileBridge';
import { StorageBridge, STORAGE_PERMISSION } from '../files/StorageBridge';
// #if oss
import { LanSyncBridge, LAN_BRIDGE_PERMISSION } from '../lan/LanSyncBridge';
import { QiqiBridge, QIQI_BRIDGE_PERMISSION } from '../qiqi/QiqiBridge';
// #endif
import { localAsset } from '../files/LocalAssets';
import { LOCAL_ORIGIN, trustedApp, trustedLocal } from '../files/FilePolicy';
import { fileInbox } from '../files/FileInbox';
import { UiBridge, UI_BRIDGE_PERMISSION, windowTheme } from '../ui/UiBridge';
import { webview } from '@kit.ArkWeb';
@Entry
@Component
struct Index {
  private controller: webview.WebviewController = new webview.WebviewController();
  // #if oss
  private qiqi: QiqiBridge = new QiqiBridge(this.controller);
  private lan: LanSyncBridge = new LanSyncBridge(this.controller);
  // #endif
  private localController: webview.WebviewController = new webview.WebviewController();
  private ui: UiBridge = new UiBridge(this.controller);
  private abilityContext(): common.UIAbilityContext {
    return (AppStorage.get<common.UIAbilityContext>('codesipContext') ??
      this.getUIContext().getHostContext()) as common.UIAbilityContext;
  }
  private files: FileBridge = new FileBridge(this.controller, this.abilityContext());
  private storage: StorageBridge = new StorageBridge(this.controller, this.abilityContext());
  private localFiles: FileBridge = new FileBridge(this.localController, this.abilityContext());
  @StorageLink('codesipFileScreen') @Watch('updateActivity') fileScreen: boolean = false;
  @StorageLink('codesipForeground') @Watch('updateActivity') foreground: boolean = true;
  @StorageLink('codesipBarColor') barColor: string = '#F8F6F0';
  private stopFileEvents?: () => void;
  @State failed: boolean = false;
  @State libraryMounted: boolean = false;
  aboutToAppear(): void {
    this.stopFileEvents = fileInbox.subscribe(() => this.notifyFiles());
  }
  aboutToDisappear(): void {
    this.stopFileEvents?.();
    this.stopFileEvents = undefined;
    // #if oss
    this.qiqi.cancelAll();
    this.lan.cancelAll();
    try { this.controller.deleteJavaScriptRegister('CodeSipQiqi'); } catch (_) {}
    try { this.controller.deleteJavaScriptRegister('CodeSipLan'); } catch (_) {}
    // #endif
    try { this.controller.deleteJavaScriptRegister('CodeSipFiles'); } catch (_) {}
    try { this.controller.deleteJavaScriptRegister('CodeSipStorage'); } catch (_) {}
    try { this.controller.deleteJavaScriptRegister('CodeSipUi'); } catch (_) {}
    try { this.localController.deleteJavaScriptRegister('CodeSipFiles'); } catch (_) {}
    try {
      webview.WebCookieManager.saveCookieSync();
    } catch (_) {}
  }
  private notifyFiles(): void {
    if (!this.foreground || (!this.fileScreen && !this.libraryMounted)) return;
    const controller = this.fileScreen ? this.localController : this.controller;
    try {
      if (!(this.fileScreen ? trustedLocal(controller.getUrl()) : trustedApp(controller.getUrl()))) return;
      // Constant main-frame script; untrusted file content is never interpolated.
      controller.runJavaScript("window.dispatchEvent(new Event('codesip:files-changed'))").catch(() => {});
    } catch (_) {}
  }
  private activity(controller: webview.WebviewController, active: boolean, preview: boolean): void {
    try {
      if (active) controller.onActive();
      else controller.onInactive();
      if (!(preview ? trustedLocal(controller.getUrl()) : trustedApp(controller.getUrl()))) return;
      const script = active
        ? "window.__codesipActive=true;window.dispatchEvent(new Event('codesip:activity'))"
        : "window.__codesipActive=false;window.dispatchEvent(new Event('codesip:activity'))";
      controller.runJavaScript(script).catch(() => {});
    } catch (_) {}
  }
  private updateActivity(): void {
    // Pause only the hidden surface. Global timer suspension would also freeze
    // explicit saves, sync responses and the other visible WebView.
    if (this.fileScreen) windowTheme.applyPreview();
    else windowTheme.restoreAppTheme();
    if (this.libraryMounted) this.activity(this.controller, this.foreground && !this.fileScreen, false);
    if (this.fileScreen) this.activity(this.localController, this.foreground, true);
  }
  build() {
    Stack() {
      // On an external cold launch the packaged reader is the only WebView.
      // Keep an existing library session mounted when a file arrives on a warm launch.
      if (!this.fileScreen || this.libraryMounted) {
        Web({ src: LOCAL_ORIGIN + '/index.html', controller: this.controller })
          // #if oss
          .javaScriptProxy({ object: this.qiqi, name: 'CodeSipQiqi', controller: this.controller,
            methodList: ['version', 'start', 'cancel'], permission: QIQI_BRIDGE_PERMISSION })
          // #endif
          .onControllerAttached(() => {
            this.libraryMounted = true;
            this.controller.registerJavaScriptProxy(this.files, 'CodeSipFiles',
              ['version', 'events', 'read', 'pendingImport', 'acknowledgeImport', 'shareText', 'saveText', 'shareStatus'], [], FILE_BRIDGE_PERMISSION);
            this.controller.registerJavaScriptProxy(this.storage, 'CodeSipStorage',
              ['version', 'read', 'write', 'remove', 'list', 'readBlob', 'writeBlob', 'listBlobs'], [], STORAGE_PERMISSION);
            this.controller.registerJavaScriptProxy(this.ui, 'CodeSipUi',
              ['version', 'setTheme'], [], UI_BRIDGE_PERMISSION);
            // #if oss
            this.controller.registerJavaScriptProxy(this.lan, 'CodeSipLan',
              ['version', 'pair', 'unpair', 'request', 'cancelAll'], [], LAN_BRIDGE_PERMISSION);
            // #endif
          })
          .javaScriptAccess(true)
          .domStorageAccess(true)
          .databaseAccess(true)
          .fileAccess(false)
          .mixedMode(MixedMode.None)
          .zoomAccess(false)
          .cacheMode(CacheMode.Default)
          .onPageBegin(() => {
            // #if oss
            this.qiqi.cancelAll();
            // #endif
            this.failed = false;
          })
          .onPageEnd(() => this.updateActivity())
          .onInterceptRequest((event) => localAsset(event.request, this.abilityContext(), true) as WebResourceResponse)
          .onErrorReceive((event) => {
            if (event && event.request.isMainFrame()) { this.failed = true; }
          })
          .onOverrideUrlLoading((request: WebResourceRequest) => !trustedApp(request.getRequestUrl()))
          .onSslErrorEventReceive((event) => { if (event) { event.handler.handleCancel(); } })
          .visibility(this.fileScreen ? Visibility.Hidden : Visibility.Visible)
          .width('100%')
          .height('100%')
      }
      if (this.failed && !this.fileScreen) {
        Column({ space: 20 }) {
          Text('CodeSip').fontSize(30).fontWeight(FontWeight.Medium).fontColor('#25414A')
          Text('暂时无法打开阅读空间').fontSize(18).fontColor('#202929')
          Button('重新加载').backgroundColor('#365E64').onClick(() => { this.failed = false; this.controller.refresh(); })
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
          .onInterceptRequest((event) => localAsset(event.request, this.abilityContext()) as WebResourceResponse)
          .onOverrideUrlLoading((request: WebResourceRequest) => request.getRequestUrl() !== LOCAL_ORIGIN + '/local-reader.html')
          .onSslErrorEventReceive((event) => { if (event) event.handler.handleCancel(); })
          .width('100%').height('100%')
      }
    }.width('100%').height('100%')
      .backgroundColor(this.barColor)
      .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM])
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
