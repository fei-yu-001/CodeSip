# CodeSip Windows 桌面版

轻量的 Windows 阅读客户端，使用系统 Microsoft Edge WebView2 打开 CodeSip 正式站点。阅读、批注、同步、七七和教学音视频复用现有网页客户端；窗口、桌面入口、下载保存和本地登录资料由独立桌面外壳管理。

## 使用

Windows 10/11 x64，需 .NET Framework 4.8 及 Evergreen WebView2 Runtime。本机打包不附带整个浏览器或本地服务。首次打开需联网、登录手机上的同一账号。网页更新沿用 CodeSip 首页更新流程；原生外壳更新需重新安装桌面包。

解压发布包后双击 `CodeSip.exe`，不要单独挪走 EXE（同目录 DLL 也需要）。仓库构建脚本可将完整程序安装到当前用户目录并创建桌面/开始菜单快捷方式，无需管理员权限。

账号会话、离线缓存、网页端七七配置保存于 `%LOCALAPPDATA%\CodeSip\Desktop\WebView2`，不与 Edge 浏览器或鸿蒙共享。项目、批注等通过原有账号同步；七七 API 配置仍按现有网页规则在本机设置。网页请求保留浏览器 CORS/TLS 限制，不安装原生 AI 代理。

已下载的离线内容按现有网页规则使用；不是首次离线即可用的本地阅读器。导入仍通过应用内文件选择器，没有注册系统文件关联，也不会执行导入的源码。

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

- 应用窗口仅允许 `https://codesip.ddyu.online:443`，精确校验主机、端口和无 URL 凭据。没有用户可控的启动 URL。
- 用户点击的其他 HTTP(S) 链接交给默认浏览器；脚本自动弹窗、非应用 frame、外部协议和本地文件 URL 被阻止。
- 不向网页暴露 host objects、WebMessage、文件系统、命令执行或原生 API 请求接口。TLS 证书错误直接拒绝，不关闭同源/CORS 安全检查。
- 禁用调试入口、通用表单自动填充及密码自动保存。网页脚本可用，但只能在网页沙箱内运行。系统权限请求默认拒绝；保留普通输入框、复制/选择和系统文件选择器。
- 仅接收本站及本站 blob 下载，经系统保存框确认位置，不自动打开下载文件。
- 启动和断网异常仅显示简短状态，不记录请求、密钥、文档或错误正文。

## 验证

`dotnet build desktop/windows/tests/CodeSip.Desktop.Tests.csproj -c Release` 后运行测试 EXE，验证 URL 白名单、下载边界和窗口位置恢复。

`npm run desktop:test` 在真实 WebView2 中验证登录、ZIP 导入、只读代码、Markdown 跳转、视频播放/倍速/seek、最小化暂停、原生保存框、断网重试及重启保留登录。先运行 `npm run build` 生成最新网页和 Rust 测试服务。

验收使用独立空白 profile 和本地合成数据库。测试请求拦截并转发到本地 Rust 服务，不读取正式账号数据；不把此测试当作线上课程或网页离线缓存的端到端验收。CDP 只由测试进程通过环境变量开启，发布程序没有调试启动参数或控制通道。

测试用例连接时保留 WebView2 原生下载和可见性行为，避免自动化工具替换下载流程。原生保存框的自动控制限定测试进程、保存窗口及临时路径，不发送全局键盘输入。完整结果见仓库 `docs/windows-desktop-2026-12-04.md`。
