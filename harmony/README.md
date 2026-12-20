# CodeSip 鸿蒙客户端

本目录是独立 HarmonyOS Stage / ArkTS 工程，使用 ArkWeb 加载 HAP 内置的完整 CodeSip 阅读器资源。首次启动进入免登录本机空间；ZIP、Markdown、文本、源码导入、项目清单、阅读、批注和编辑版都在本机处理。连接云端是可选功能，用户在账号菜单填写自己的 HTTPS CodeSip 服务器（BYOS）。

用 DevEco Studio 打开本目录，下载适配 SDK 并配置本人签名后安装。项目不包含证书、私钥或用户数据。

当前工具环境提供 API 26 Beta SDK，目标为 API 26，最低兼容 API 12。应用包名为 `io.github.feiyu001.codesip`。主阅读器和系统文件预览共用 HAP 内的 `app/` 资源，预览页单独禁用联网与 Web 存储。安装版通过新签名 HAP 升级。

本机批注、编辑版及草稿、资料库列表和文件清单同时保存在 ArkWeb 与应用沙箱 `filesDir/userdata/`。冷启动时自动补回 Web 存储缺失的记录。导入的原文和附件保存在 IndexedDB。缓存被回收后，可直接查看恢复的编辑版或批注，通过「重新导入原文」将原文件补回同一资料库。卸载、清除应用数据或切换包名会影响沙箱数据，请另存重要资料。

## 阅读助手网络适配（0.1.4）

0.1.4（10004）增加限定于 CodeSip 阅读器页面的原生网络桥。阅读助手通过 HarmonyOS RemoteCommunicationKit 从本机直连用户配置的模型接口，网页端继续使用浏览器 fetch。API 密钥不存入原生配置，也不发往 CodeSip 服务端。

这项能力需要覆盖安装新 HAP，仅“重载更新”网页不能给 0.1.3 增加原生网络能力。使用同一签名的安装包执行 `hdc install -r <HAP路径>`，不要卸载或清除应用数据。当前产物和验证范围见 [鸿蒙阅读助手连接修复](../docs/qiqi-harmony-2026-11-28.md)。本次构建成功不代表已经完成真机安装或验证。

## 文件打开、分享与账号

系统文件选择与分享继续通过受限 FileBridge。用户可在本机空间直接导入 ZIP、Markdown/TXT 和源码，不会上传服务端；从工具栏账户入口显式连接服务器后，云资料才会通过配置的 BYOS 源请求。Obsidian 插件连接信息携带同步源地址和笔记库令牌。

构建并验证的候选 HAP 可以运行 `node scripts/verify-harmony-local.mjs <候选签名HAP>`，脚本将检查完整阅读器主入口、本机 ZIP 导入和原文件查看在断网模拟环境中的表现。该验证使用 Chromium 资源拦截，仍不能替代 ArkWeb 真机断网安装、冷启动、持久化和系统文件导入验收。
