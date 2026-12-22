# CodeSip 工程交接与双端上线指南

本文面向接手开发、发布与维护 CodeSip 的开发者和 AI 协作者，提供项目全貌、各端现状、标准校验命令，以及**鸿蒙端（HarmonyOS NEXT）与安卓端（Android）距离正式上架/公开分发还差什么**的可执行清单。

## 1. 架构总览

CodeSip 采用「本地优先阅读器内核 + 平台原生薄壳 + 可选 BYOS 自托管同步后端」架构：

| 模块 | 目录 | 技术栈 | 职责与当前成熟度 |
| --- | --- | --- | --- |
| 通用阅读器内核 | `web/` | React 19 + Vite 8 + CodeMirror 6 + Markdown Worker + KaTeX | 核心产品本体：ZIP/文档本地导入、目录树、代码折叠高亮、Markdown 双链/公式/Callout、行内批注、我的编辑版、离线缓存、局域网同步、阅读助手，以及 6 套精选意境壁纸主题与本地自定义照片壁纸（IndexedDB 持久化 + 柔焦/浓度/作用范围调节）。已通过全量单测与 Playwright E2E。 |
| Rust 自托管后端 | `server-rust/` | Rust + SQLite（WAL） | 单二进制 API 服务端：账号会话、库管理、批注/编辑版同步、Obsidian 增量同步、`/api/v1/system/capabilities` 双模式能力接口。Clippy 零告警，Rust 单测 12/12。 |
| 鸿蒙原生壳 | `harmony/` | HarmonyOS Stage / ArkTS / ArkWeb（API 12–26） | `io.github.feiyu001.codesip`，当前 `0.1.10 / 10010`。支持 `oss`（完整版）与 `store`（零联网权限纯单机版）双变体；完整实现 `FileBridge` / `StorageBridge` / `UiBridge` / `LanSyncBridge` / `QiqiBridge`。 |
| 安卓原生壳 | `android/` | 纯 Java + Android System WebView（无 AndroidX，minSdk 24 / targetSdk 34 / compileSdk 35） | `io.github.feiyu001.codesip.android`，当前 `0.1.0 / versionCode 4`。完整实现 `AssetServer` / `FileBridge` / `StorageBridge` / `UiBridge` / `LanBridge` / `QiqiBridge` / `ShareProvider` + `native-bridge.js`。 |
| iOS 原生壳 | `ios/` | Swift + WKWebView + 回环资源服务（iOS 17+） | XcodeGen 工程，已通过 GitHub Actions `macos-15` 无签名编译；尚未完成真机/模拟器首启与签名验收。 |
| Windows 桌面壳 | `desktop/` | WebView2 独立窗口 | 支持桌面快捷方式、原生保存框与登录保持。 |
| Obsidian 插件 | `plugin/` | TypeScript + esbuild | 增量同步电脑笔记库到自建 CodeSip 服务。 |
| Web 工作台原型 | `workbench/` | React 19 + Argon2id + AES-256-GCM | 零知识信封加密界面骨架，业务数据仍为演示态，Phase 3+ 真实数据面待接。 |

## 2. 跨端原生桥契约

`web/` 本体面向统一的 `window.CodeSip*` 契约，各原生壳仅在顶层且来源为受信任内置应用源时暴露能力：

- `CodeSipFiles`：外部文件预览（`snapshot` / `read` / `openLibrary` / `close`）、导入队列（`pendingImport` / `acknowledgeImport`）、系统分享导出（`share` / `shareText` / `shareStatus`）与原生文件保存框（`saveText`，用于 Markdown 编辑版备份与助手配置导出）。
- `CodeSipStorage`：应用沙箱 `filesDir/userdata/` 镜像备份，防止 WebView/IndexedDB 被系统回收后丢失本机批注、编辑版和资料库清单。
- `CodeSipUi`（鸿蒙直接注入，安卓/iOS 由注入脚本监听 `html[data-theme]` 转发）：同步三套主题（`paper-light` `#F8F6F0` / `sepia-parchment` `#EFE6D5` / `warm-slate` `#141518`）到状态栏、导航栏底色与图标明暗色。
- `CodeSipQiqi`（仅 `oss` 版）：原生进程直连用户自配 OpenAI 兼容模型接口（仅 HTTPS 或本机回环 HTTP，路径限定 `/models` 与 `/chat/completions`，禁止跳转，不持久化密钥）。
- `CodeSipLan`（仅 `oss` 版）：原生进程直连已配对私有网段电脑（`10.x` / `172.16-31.x` / `192.168.x`，`csl_` 令牌，严格路径白名单）。

## 3. 标准开发、验证与打包命令

### 基础质量门禁（任何改动提交前必跑）

```powershell
npm run check
npm run check:rust
npm run test:rust
npm test
npm run build
```

针对受影响的浏览器流程运行对应 Playwright E2E（或全量 `npm run test:e2e`）：

```powershell
npx playwright test tests/browser/stability.spec.ts tests/browser/qiqi-provider.spec.ts tests/browser/reader-improvements.spec.ts tests/browser/reader-navigation-layout.spec.ts
```

### 鸿蒙端构建与离线安全校验

优先读取环境变量 `DEVECO_STUDIO_HOME`（或传 `-DevEcoRoot`）：

```powershell
# 商店纯单机版（零联网权限、裁剪 AI/云同步/局域网与 widget-sandbox.html）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-harmony.ps1 -Edition store -PackageType hap -Unsigned
node scripts/verify-harmony-local.mjs .local\codesip-store-unsigned.hap store

# OSS 完整版（带本地签名，覆盖安装到真机）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-harmony.ps1 -Edition oss -PackageType hap
node scripts/verify-harmony-local.mjs .local\codesip-oss-signed.hap oss

# 华为应用市场正式上架包（需配置 AGC Release 证书与 Profile）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-harmony.ps1 -Edition store -PackageType app
```

### 安卓端构建与签名校验

优先读取环境变量 `CODESIP_ANDROID_TOOLS` 与 `JAVA_HOME`（或传参数）：

```powershell
# Debug 包
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-android.ps1 -Mode debug

# Release 正式签名包（读取被忽略的 android/keystore.properties）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-android.ps1 -Mode release
```

## 4. 距离正式上线还差什么（按优先级排序）

### A. 鸿蒙端（HarmonyOS NEXT AppGallery 上架差距）

当前代码能力（冷启动、本地导入、代码/Markdown 阅读、批注、编辑版、沙箱恢复、三主题系统栏同步、系统 ShareKit 分享、原生 DocumentViewPicker 保存、返回键分层回退、软键盘避让、`store` 纯单机零权限构建）已就绪。距离**正式通过华为应用市场审核**还差以下 5 项：

1. **[P0 审核红线] 首次冷启动《用户协议》与《隐私政策》同意弹窗**：
   - 现状：目前隐私说明仅收纳于「系统设置 -> 关于 CodeSip」，首次启动无强制同意弹窗。
   - 改造要求：在冷启动进入阅读空间前展示隐私合规弹窗（支持点击查阅完整《用户协议》与《隐私政策》正文，提供「同意并继续」与「不同意并退出」按钮；同意状态写入本机存储）。
2. **[P0 审核红线] 完善「关于 CodeSip」合规信息页**：
   - 补充可查阅的完整《用户协议》与《隐私政策》入口、开发者联系邮箱、版本号动态同步（避免 `SystemSettingsDialog.tsx` 硬编码 `v0.1.0`）、以及第三方开源许可声明（含 `licenses/pi.txt` 与 GPL-3.0 声明）。
3. **[P0 发布资质与证书] AGC 正式 Release 证书、软著与 `.app` 正式包**：
   - 现状：本机 `.sign` 为 `debug` 签名配置，仅能通过 `hdc` 侧载调试。
   - 动作：使用已定型包名 `io.github.feiyu001.codesip` 在华为 AGC 申请正式 Release 证书与 Profile，双份离线冷备私钥；申请计算机软件著作权（或电子版权认证）；配置 AGC 官方免费隐私政策托管页并选择「纯单机应用」（v1.0 免工信部 App 备案）；以 `-Edition store -PackageType app` 构建正式 `.app` 包提审。
4. **[P1 设备类型边界] `deviceTypes` 审核策略确认**：
   - 现状：`harmony/entry/src/main/module.json5` 声明了 `["phone", "tablet"]`。
   - 建议：若首版未在鸿蒙平板上完成横竖屏与分栏实测，提审前将 `store` 变体的 `deviceTypes` 收窄为 `["phone"]`，过审后再放开 `"tablet"`。
5. **[P1 实机联网与边界补测（针对 OSS 版）]**：
   - 补测真机断网冷启动、真实局域网同步（`LanSyncBridge`）、阅读助手真实模型 SSE 流式请求（`QiqiBridge`）以及从系统文件管理直接用 CodeSip 外部打开 `.md`/`.zip` 的冷热启动闭环。

### B. 安卓端（GitHub Release / 商店分发差距）

当前正式签名 APK（`versionCode 3`，`io.github.feiyu001.codesip.android`）已补齐自适应图标、三主题系统栏同步、`adjustResize` 键盘避让、主文档加载失败重试层、多选文件解析、`LocalReaderActivity` 退出清理与游离 `blob:` 下载拦截。距离**公开分发与商店上架**还差以下 5 项：

1. **[P0 纯原生安卓真机首测（非卓易通）]**：
   - 现状：目前全部真机验证均在华为鸿蒙手机通过卓易通兼容层完成，未经过原生 Android（如 OriginOS / HyperOS / ColorOS / Pixel）实机验收。
   - 必测路径：首次安装与权限提示、SAF 文件选择（含单选与多选）、ZIP 导入、批注与编辑版保存备份（`ACTION_CREATE_DOCUMENT`）、系统分享导出（`ShareProvider`）、从微信/QQ/文件管理「其他应用打开」触发 `LocalReaderActivity`、`UiBridge` 状态栏/手势条配色、返回键与冷启动断网。
2. **[P1 联网桥真机实测]**：
   - 在原生安卓真机补测 `QiqiBridge` 真实模型流式请求与 `LanBridge` 局域网同步。
3. **[P1 若上架国内安卓商店 / Google Play 的合规与 SDK 升级]**：
   - 与鸿蒙端共用首启隐私合规弹窗与完整「关于」页；
   - 若要以纯单机模式上架国内安卓商店，建议在 `android/app/build.gradle` 增加 `store` / `oss` productFlavor（`store` 变体移除 `INTERNET` 权限与明文配置，裁剪在线入口，与鸿蒙 `stage-harmony.mjs` 对齐）；
   - **重要警示**：升级 `targetSdkVersion` 从 `34` 到 `35`（Google Play 强制要求）时，Android 15 会默认强制启用 Edge-to-Edge 全面屏绘制，必须在 `MainActivity` 与 `LocalReaderActivity` 显式接入 `View.OnApplyWindowInsetsListener` 给容器补齐系统栏内边距，切勿直接改数字发布，否则网页顶栏会被状态栏遮挡！
4. **[P2 安全扫描项备注]**：
   - 当前 `android/app/src/main/res/xml/network_security_config.xml` 配置了 `<base-config cleartextTrafficPermitted="true" />`，原因是 Android XML 不支持私有网段 CIDR 通配符，而 `LanBridge` 需连接局域网 HTTP 电脑、`QiqiBridge` 需支持本机回环 HTTP（WebView 页面网络已由严格 CSP 锁定 HTTPS）。若仅做 `store` 纯单机版，应移除该明文配置以通过商店自动安全扫描。
5. **[P2 商店门面与版本对齐]**：
   - 统一各端展示版本号（`package.json`、`harmony/AppScope/app.json5`、`android/app/build.gradle`、`web/src/SystemSettingsDialog.tsx`），准备 1024x1024 图标与 3–5 张原生实机截图。

### C. 公开开源前必须完成的仓库清理

- 严禁直接将包含私人历史提交的私有仓库切换为 Public，应使用孤儿分支（`git checkout --orphan public-release`）建立纯净公开快照。
- 公开前执行全仓敏感词扫描，确认无个人域名、同机其他服务健康检查、本机绝对路径与个人专属静态资源。
- `deploy/` 仅保留通用脱敏模板（`deploy/nginx.example.conf`、`codesip-backup.service/.timer`），并补充标准 `Dockerfile` 与 `docker-compose.yml` 降低社区自托管门槛。
- 线上架构提醒：`CODESIP_DEPLOY_MODE=cloud_control_only` 目前仅通过能力接口隐藏前端入口，公网多域名部署前应在后端 API 路由层对数据面接口做硬拦截或拆分独立进程。

## 5. 接手开发防踩坑指南

1. **禁止提交的文件**：`.local/`、`memory/`、`android/keystore.properties`、`harmony/.sign/`、`*.jks`、`*.p12`、`*.hap`、`*.apk` 均已加入 `.gitignore`，每次 `git commit` 前务必检查 `git status` 与 `git diff --cached`。
2. **保护用户阅读数据**：不要在真机测试中卸载已有包或清除应用数据，务必使用同签名覆盖安装；测试只使用内置示例包，不打开或导出用户的私人笔记库。
3. **修改 `web/src/i18n.ts` 或首页组件时**：任何新增的联网功能文案或模块引用必须受 `storeEdition` 保护，修改后务必执行一次 `build-harmony.ps1 -Edition store -Unsigned` + `verify-harmony-local.mjs ... store`，防止破坏商店纯单机版构建闸门。
4. **修改原生桥方法时**：需同步更新四处——鸿蒙 `.ets` + `Index.ets` 注册清单、安卓 `.java` + `native-bridge.js`、iOS `.swift` + `native-bridge.js`（如适用）、以及对应的 `tests/mobile-files.test.ts` / `tests/android-bridge.test.ts` / `tests/ios-bridge.test.ts`。
