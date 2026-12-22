# CodeSip 安卓客户端

本目录是独立 Android Gradle 工程（纯 Java，无 AndroidX 依赖），使用系统 WebView 加载 APK 内置的完整 CodeSip 阅读器资源。首次启动进入免登录本机空间；ZIP、Markdown、文本、源码导入、项目清单、阅读、批注和编辑版都在本机处理。连接云端是可选功能，用户在账号菜单填写自己的 HTTPS CodeSip 服务器（BYOS）。

应用 ID `io.github.feiyu001.codesip.android`（与鸿蒙版 `io.github.feiyu001.codesip` 区分，便于在同一台鸿蒙手机上通过卓易通并存安装），Java 包名仍为 `io.github.feiyu001.codesip`，最低 Android 7.0（API 24），目标 API 34，编译 API 35。

## 结构

- `MainActivity` 配置主 WebView、注册 JS 桥、处理系统文件选择器。
- `LocalReaderActivity` 是外部打开/分享文件的独立只读预览页（`local-reader.html`），不加载网络与存储桥；「加入资料库」把文件交给主阅读器导入，随后回到 `MainActivity`。
- `AssetServer` 拦截 `https://codesip-local.invalid/` 请求，从 `assets/app/` 返回内置阅读器资源并附加与鸿蒙壳一致的 CSP；其他 HTTPS 请求照常走网络。
- `assets/bridge/native-bridge.js` 在页面加载时注入，把原生桥适配成网页已有的 `CodeSipFiles` / `CodeSipStorage` / `CodeSipQiqi` / `CodeSipLan` 接口，网页本体不改动。
- `StorageBridge` 把本机批注、编辑版、资料库清单和附件镜像到应用沙箱 `filesDir/userdata/`，WebView 存储被回收后可恢复。
- `QiqiBridge` 通过 `HttpURLConnection` 从应用进程直连用户配置的模型接口（流式 SSE），绕开 WebView 跨域限制；密钥不进入原生配置，也不发往 CodeSip 服务端。
- `LanBridge` 只连接已配对的私有网段电脑（10.x / 172.16-31.x / 192.168.x），校验路径白名单与令牌，最多两路并发。
- `FileInbox` / `ShareProvider` 负责系统分享导出、接收外部文件、以及网页内 `blob:` 下载（助手配置导出等）经系统保存面板写入用户选择的位置。

## 构建

需要 JDK 17+、Node.js 24+ 与 Android SDK / Gradle。构建脚本优先读取环境变量 `CODESIP_ANDROID_TOOLS` 与 `JAVA_HOME`，未设置时回退本机默认工具目录。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-android.ps1
```

脚本先执行 `scripts/stage-android.mjs` 把 Web 产物构建到 `android/app/src/main/assets/app/`（不入库），再执行 `gradle assembleDebug`，产物复制到 `.local/codesip-android-debug.apk`。`-SkipStage` 跳过网页资源重建。

## 签名

- debug 构建由 Android 调试密钥自动签名，可直接安装测试。
- release 构建默认产出未签名包 `.local/codesip-android-release-unsigned.apk`，不能直接分发。
- 正式签名：生成自己的密钥并写入 `android/keystore.properties`（已忽略，不入库）：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\create-android-keystore.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-android.ps1 -Mode release
```

密钥默认生成在 `.local/android-signing/codesip-release.jks`，脚本把随机密码只写入 `android/keystore.properties` 而不打印。存在该文件时 `-Mode release` 自动使用它签名，产物为 `.local/codesip-android-release.apk`。也可手动放好 `android/keystore.properties`（字段 `storeFile`、`storePassword`、`keyAlias`、`keyPassword`，`storeFile` 相对 `android/` 目录）。密钥和密码文件切勿提交；丢失密钥将无法覆盖升级已安装的正式包。

正式签名密钥应保存在仓库外并连同 `android/keystore.properties` 一并冷备到 U 盘等离线介质；构建后使用 `apksigner` 校验 `.local/codesip-android-release.apk`（`io.github.feiyu001.codesip.android`，非 debuggable）。

## 验证状态与已知边界

- `versionCode 4`（`0.1.0`）已包含：自适应图标（API 26+）、`adjustResize` 软键盘避让、`UiBridge` 三主题状态栏/导航栏同步、6 套内置意境壁纸与本地自定义照片壁纸主题、系统分享导出（`ShareProvider` + `<queries>`）、外部只读预览（`LocalReaderActivity` + 返回清理）、主文档加载失败原生重试页、多选文件解析、`AbortSignal` polyfill 与游离 `blob:` 下载拦截。
- 华为鸿蒙手机（卓易通兼容层）已实测通过：正式签名包安装与同指纹覆盖升级、首屏、ZIP 导入、代码阅读、批注与持久化、三主题系统栏同步、软键盘避让、返回键、系统分享导出及外部只读预览。
- 仍待在纯原生 Android 设备（非卓易通）补测：首次安装与文件选择器、局域网同步（`LanBridge`）、模型 API 真实请求（`QiqiBridge`）、断网冷启动。
- 明文 HTTP 只由原生桥按白名单放行（模型本机地址、已配对局域网地址）；WebView 页面网络仍受 CSP 约束在 HTTPS 与本机回环。升级 `targetSdk` 至 35 时需同步处理 Edge-to-Edge `WindowInsets` 避让。

`npm run check` 不检查本目录；Java 编译由 Gradle 完成，桥接脚本回归为 `node --import tsx --test tests/android-bridge.test.ts`。
