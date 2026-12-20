# CodeSip iOS 客户端

本目录是独立 iOS 工程（Swift + `WKWebView`，无第三方依赖），使用 WebView 加载 App 内置的完整 CodeSip 阅读器资源。首次启动进入免登录本机空间；ZIP、Markdown、文本、源码导入、项目清单、阅读、批注和编辑版都在本机处理。连接云端是可选功能，用户在账号菜单填写自己的 HTTPS CodeSip 服务器（BYOS）。

应用 ID `io.github.feiyu001.codesip.ios`，最低 iOS 17.0，工程由 XcodeGen（`project.yml`）生成，`ios/CodeSip.xcodeproj` 不入库。**当前阶段不配置苹果签名与证书**，只做模拟器无签名构建验证。

## 结构

- `App/AppDelegate.swift`、`App/SceneDelegate.swift`：Scene 生命周期，冷启动按是否带外部文件决定根页面。
- `App/AppCoordinator.swift`：持有共享 `FileInbox` 与回环资源服务，在主阅读器与外部文件预览之间切换根控制器。
- `App/LibraryViewController.swift`：主阅读器页面，绑定 `CodeSipFiles` / `CodeSipStorage` / `CodeSipQiqi` / `CodeSipLan` / `CodeSipUi` 全部能力。
- `App/ReaderViewController.swift`：外部打开文件的独立只读预览页（`local-reader.html`），不联网、无存储桥，只绑定文件收件箱。
- `Web/LocalAssetServer.swift`：`WKWebView` 无法拦截 https 协议，因此用 BSD socket 在 `127.0.0.1` 临时端口起一个仅本机可连的 HTTP 服务，返回 `Resources/app/` 内置资源与 CSP；回环地址在 WebKit 中属于安全上下文，WebCrypto 与 WASM 可用。Origin 为 `http://127.0.0.1:<port>`，端口每次启动随机。
- `Web/AssetPolicy.swift`：路径白名单、MIME、CSP、文件名与大小限制、可信页面判定，与安卓 `AssetPolicy` 保持同一套规则。
- `Web/WebSurface.swift`：`WKWebView` 创建、导航白名单、`prompt` 桥接、`window.prompt`/alert/confirm、文件选择器（iOS 18.4+ `runOpenPanelWith`）。
- `Web/PageState.swift`：记录当前页面 URL，向可信页面派发文件变化与前后台事件。
- `Resources/bridge/native-bridge.js`：以 `WKUserScript` 在文档开始时注入，把 `window.prompt` 的 JSON RPC 适配成网页已有的 `CodeSipFiles` / `CodeSipStorage` / `CodeSipQiqi` / `CodeSipLan` 接口；仅当页面 Origin 等于壳注入的 `__codesipShellOrigin` 时生效，并设置 `__codesipPackagedApp` 供网页识别打包环境。网页本体只改了打包识别一处。
- `Bridge/BridgeRouter.swift`：解析 `__codesip_bridge_v1__` 前缀请求并分发到各桥，返回 `{"ok":true,"value":...}`。
- `Bridge/StorageBridge.swift`：把本机批注、编辑版、资料库清单和附件镜像到应用沙箱 `Application Support/userdata/`，分块读写、原子替换。
- `Bridge/FileInbox.swift`、`Bridge/FileBridge.swift`：进程级收件箱（预览 `current` → 导入 `importing`），外部文件、分享导出（`UIActivityViewController`）、保存面板（`UIDocumentPickerViewController`）。
- `Bridge/QiqiBridge.swift`、`Bridge/LanBridge.swift`、`Bridge/HttpStreamExchange.swift`：基于 `URLSession` 流式请求，分别服务阅读助手模型接口（密钥只在页面、只进 `Authorization` 头）与已配对的私有网段电脑（10/172.16-31/192.168 段、路径白名单、最多两路并发）。
- `Bridge/UiBridge.swift`：按网页主题切换背景与状态栏深浅。

## 资源打包

```powershell
node scripts/stage-ios.mjs
```

脚本以 `CODESIP_EDITION=oss` 构建 `web/` 到 `ios/CodeSip/Resources/app/`（不入库），并打包 `codesip-obsidian.zip`。当前只支持 `oss` 版；`store` 版还没有对应的桥接裁剪策略。

## 构建（macOS / CI）

无签名模拟器构建：

```bash
npm ci
npm run stage:ios
brew install xcodegen
xcodegen generate --spec ios/project.yml --project ios
xcodebuild -project ios/CodeSip.xcodeproj -scheme CodeSip -configuration Debug \
  -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO build
```

CI 在 `.github/workflows/checks.yml` 的 `ios` 任务（`macos-15`）执行同样步骤。本机 Windows 没有 Swift/Xcode 工具链，Swift 代码只能由该任务编译验证。

## 与安卓版的差异与现状

- 桥接方式：iOS 没有同步 JS 接口，用 `window.prompt` + `WKUIDelegate` 同步返回 JSON，契约与安卓 `@JavascriptInterface` 一致；`tests/ios-bridge.test.ts` 用假宿主验证脚本侧契约（与 `tests/android-bridge.test.ts` 同构）。
- 文件选择：`<input type=file>` 依赖 iOS 18.4 新增的 `WKUIDelegate.webView(_:runOpenPanelWith:...)`；iOS 17–18.3 上页面内文件选择不可用，只能通过「用 CodeSip 打开」外部文件进入预览/导入。
- 接收分享：目前只注册了「用 CodeSip 打开」（`CFBundleDocumentTypes`：文本、JSON、ZIP）；从分享面板直接接收需要另建 Share Extension，尚未做。
- ATS：原生桥按目标校验放行明文 HTTP（回环资源、模型本机地址、已配对局域网），网页内容仍由 `NSAllowsArbitraryLoadsInWebContent=false` 保持默认 HTTPS 限制，页面另有 CSP 约束。
- 尚未在真机或模拟器上运行过；未做签名、未打包 IPA、未做商店版裁剪。
