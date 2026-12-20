# CodeSip Windows 桌面版

轻量 Windows 阅读客户端，使用系统 Microsoft Edge WebView2 打开安装包自带的完整阅读器。它包含默认免登录本机空间；云同步是可选插件能力，可配置自建 CodeSip 服务器（BYOS）。

## 使用

Windows 10/11 x64，需 .NET Framework 4.8 及 Evergreen WebView2 Runtime。安装包包含完整 `dist/web` 资源；首次启动、本机导入与阅读不依赖网络或服务端。云同步需在本机空间中显式连接自建 HTTPS 服务器；原生桌面壳更新需安装新版桌面包。

解压发布包后双击 `CodeSip.exe`，不要单独挪走 EXE（同目录 DLL 也需要）。仓库构建脚本可将完整程序安装到当前用户目录并创建桌面/开始菜单快捷方式，无需管理员权限。

首次打开进入“本机空间”，可导入 ZIP、Markdown、文本或源码，在本机阅读、批注并保存编辑版。账号菜单可连接自建 CodeSip 服务器。资料、批注和编辑版保存在 WebView2 本地站点存储中；尚未接入原生文件系统后端，系统存储清理可能移除本机存档，重要资料应保留原始备份。

不附带本地服务；未连接 BYOS 时阅读、导入、批注与编辑版均使用本机浏览器存储。导入源码只按文本阅读，不会执行。

关闭最后一个窗口即退出桌面进程，不加入开机启动或托盘常驻。最小化时请求挂起 WebView，恢复时继续；没有新增同步或更新轮询。

## 构建及安装

```powershell
# .NET SDK + .NET Framework 4.8 targeting pack，NuGet 可联网
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-desktop.ps1
# 完成本地验收后安装到当前用户，并生成桌面/开始菜单入口
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/install-desktop.ps1
```

依赖固定在 csproj 和 `packages.lock.json`；构建采用 locked-mode。输出位于 `dist/desktop/win-x64`，便携 ZIP 位于 `dist/CodeSip-Desktop-<版本>-win-x64.zip`。不包含服务器、凭据或用户资料。当前包未做代码签名。

只在源 SVG 图标变更时运行 `node scripts/build-desktop-icon.mjs`，由现有 `web/public/icon.svg` 生成多尺寸 ICO。

## 安全边界

- 安装包固定映射 `codesip-local.invalid` 到自带的 `www/` 资源，启动不导航至固定线上站点，也不接受用户指定启动 URL。
- 用户点击的其他 HTTP(S) 链接交给默认浏览器；脚本自动弹窗、非应用 frame、外部协议和本地文件 URL 被阻止。
- 安装包资源由打包版本提供；BYOS API 通过带凭据的精确 CORS Origin 访问，服务端须允许 `https://codesip-local.invalid`。TLS 证书错误直接拒绝，不配置通配符来源。
- 禁用调试入口、通用表单自动填充及密码自动保存。网页脚本只能在本地应用沙箱内运行。系统权限请求默认拒绝。
- 只接受本地应用资源及用户明确选择的下载；通过系统保存框选择位置，不自动打开下载文件。
- 启动和断网异常仅显示简短状态，不记录请求、密钥、文档或错误正文。

## 验证

`dotnet build desktop/windows/tests/CodeSip.Desktop.Tests.csproj -c Release` 后运行测试 EXE，验证 URL 白名单、下载边界和窗口位置恢复。

`npm run desktop:test` 在真实 WebView2 中验证登录、ZIP 导入、只读代码、Markdown 跳转、视频播放/倍速/seek、最小化暂停、原生保存框、断网重试及重启保留登录。先运行 `npm run build` 生成最新网页和 Rust 测试服务。

验收使用独立空白 profile 和本地合成数据库。测试请求拦截并转发到本地 Rust 服务，不读取正式账号数据；不把此测试当作线上课程或网页离线缓存的端到端验收。CDP 只由测试进程通过环境变量开启，发布程序没有调试启动参数或控制通道。

测试用例连接时保留 WebView2 原生下载和可见性行为，避免自动化工具替换下载流程。原生保存框的自动控制限定测试进程、保存窗口及临时路径，不发送全局键盘输入。完整结果见仓库 `docs/windows-desktop-2026-12-04.md`。
