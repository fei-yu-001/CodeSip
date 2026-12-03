# 鸿蒙文件与微信登录验收 · 2026-12-02

CodeSip `0.1.6`（10006）签名安装包及配套 Linux 服务、网页已在本地生成。当前交付为待真机验收版本。

## 文件打开与分享

- 文件管理器的“打开方式”用 `viewData`、`scheme: file`、`type` 和 `linkFeature: FileOpen` 声明。系统接收分享用 `sendData`、`utd` 和 `maxFileSupported: 1` 声明。0.1.5 的接收声明用的是 `type`，缺少 `utd` 和数量字段。华为文档说明数量默认为零。包级回归已在旧包检出该差异，并在新包通过。[鸿蒙 SDK 模块配置](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/module-configuration-file) · [应用内接收分享](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/share-interface-description)
- 从外部冷启动会先打开随包的本地阅读器。资料库已打开时保留在线阅读状态。原文件只读，显式选择“加入资料库”，再确认名称及更新目标，才会上传。连续接收文件时，导入框重新显示最后选择的文件，并阻止旧按钮提交。ZIP 仅在用户确认云端导入后解压。
- 系统分享使用隔离缓存中的原文件或单独命名的编辑版。手机端在“阅读工具”中分享原文件。浏览器安装版的离线导航也已指向单独的本地阅读页。

## 微信账号

- 原生依赖为官方 `@tencent/wechat_open_sdk` 1.0.23，OHPM 锁文件记录版本和完整性摘要。入口只对 CodeSip 在线页及其受信调用页面开放。SDK 处理回调来源，适配层核对回调类型、结果、一次性 state 和有效期。原生只持久化恢复授权所需的信息，授权码暂存在内存。SDK 的结果日志已关闭。[腾讯鸿蒙接入指南](https://developers.weixin.qq.com/doc/oplatform/Mobile_App/Access_Guide/ohos)
- 当前用户在“当前账号 → 绑定微信”输入密码后发起授权。服务端把绑定限定在同一账号及同一个存活的会话上。登录只查找已绑定的账号，沿用相同的资料库和权限。
- Rust 后端持有 AppSecret，在固定的腾讯 HTTPS 接口交换授权码，禁止重定向，限制超时与响应大小。事务使用独立的 HttpOnly Cookie、单次 state 和 5 分钟有效期。表 `wechat_bindings` 对同一应用的微信身份和 CodeSip 用户分别加唯一约束，只保存身份摘要。访问令牌和用户头像资料不落库。[微信移动应用登录指南](https://developers.weixin.qq.com/doc/oplatform/Mobile_App/WeChat_Login/Development_Guide.html)
- 管理员在微信开放平台核对 **移动应用** 的 AppID、登录权限和当前发布签名对应的 Bundle ID / appIdentifier。验收包公开签名资料中的这两个字段已单独提取至本机 `wechat-registration.json`。后端读取 `CODESIP_WECHAT_APP_ID` 和 `CODESIP_WECHAT_APP_SECRET`，通过 CodeSip 的受控部署配置填写。账号密码登录可继续使用。

## 验证结果

| 验证 | 结果 |
| --- | --- |
| 签名与包内容 | 华为 `hap-sign-tool verify-app` 成功。文件打开、接收分享、内置页面与 worker 均已从最终 HAP 检查。 |
| 隔离阅读 | Chromium 从空缓存、断网启动，用实际 ArkTS 资源响应代码读取 HAP。6 次请求全部由包内资源响应，中文 Markdown 完成排版并能查看原文。 |
| TypeScript / API | `npm run check` 通过，`npm test` 157 项通过。含配置关闭、跨来源拒绝、回调一次性、会话归属、文件分块和字节完整性。 |
| Rust | `npm run check:rust` 通过，`npm run test:rust` 7 项通过。使用合成账号和替身验证授权码交换后的绑定、登录、取消、过期和竞争，不向腾讯发送测试授权码。 |
| 浏览器 | 最新生产构建运行文件接入、微信、笔记同步、阅读工作区和应用更新用例。51 项通过，9 项按设备宽度跳过。微信流程使用可控的 SDK 和授权结果。 |
| 生产构建 | `npm run build` 和 `npm run build:linux` 通过。配套发布归档内的网页、Service Worker 与 Linux 二进制均已逐字节核对。 |

## 本机产物

以下文件在忽略目录 `.local/mobile-files-20261202/`。

| 文件 | 校验 / 用途 |
| --- | --- |
| `CodeSip-0.1.6-signed.hap` | SHA-256 `7009705f7bbd56dcaa19f1323fdc4a0f80d559b9ebeb6c08be2a759aadc36e01` |
| `CodeSip-web-api-linux-20261202.tar.gz` | Web `1a663d3003c8`，SHA-256 `42c5fd59794043aae0d1caf17b57af15c9eff06eade73a9b75b7d57441e922e5` |
| `wechat-registration.json` | 供开放平台登记核对的包标识 |
| `phone-fixtures/`、`fixtures-sha256.json` | 合成的两份中文 Markdown、长行文本、ZIP，以及原文件的校验值 |

## 真机验收

1. 连接并授权鸿蒙手机的 USB 调试，确认 `hdc list targets` 中有目标。用同一签名的 HAP 覆盖安装，保留现有应用数据。
2. 在文件管理器点开合成 Markdown，选择 CodeSip。断网冷启动验证正文，再打开第二个文件验证热启动替换。由微信文件菜单选择打开或分享给 CodeSip，核实该版本微信实际展示的选项。
3. 在 CodeSip 选择“分享文件”，分别验证取消和发给测试联系人后的文件内容。结合配套 Web 服务验证“加入资料库”、更新同名笔记以及分享编辑版。
4. 在已配置开放平台的环境中用合成测试账号绑定微信，检查拒绝、取消、重新授权、返回时冷启动和再次登录原账号。

构建阶段未检测到设备。用户随后连接手机，真机补验进度如下：

- HDC 最初识别为 Offline，重启电脑端 HDC 服务后连接正常；未重启手机或修改调试安全策略。
- 读取 CodeSip 包元信息，原版本为 0.1.3（10003）。用相同签名的最终 HAP 执行覆盖安装，成功更新为 0.1.6（10006）；未卸载或清除应用数据。
- 使用合成 `readme.md`（68 字节）置于 Download 下独立测试目录。系统文件管理器的“选择打开方式”实际列出 CodeSip，保留了系统选择器截图。
- 无读取授权的命令行启动进入随包本地阅读页，并正确显示读取权限错误，未尝试读取私人文档。
- 系统选择器未响应自动化触摸，已提示用户在手机点选 CodeSip。成功接收文件、断网正文、分享交付及正式微信授权仍待完成；不能把入口出现视为文件阅读已通过。

本节原生包验证完成后，配套网页及服务端已于 **2026-12-02 21:28（北京时间）** 随 `20261202T132809Z` 发布上线，网页版本为 `1dfdc560d0e5`。手机继续使用 0.1.6 外壳，本次未重建或重装 HAP；联网重开或从“账号与退出 → 检查应用更新”确认重载后，可验收新网页。不要卸载或清除数据。批注跳转、七七编辑版和客户端拆分见 [本机优先改造](client-first-reader-2026-12-02.md)。正式微信登录尚未启用，真实文件接收与分享仍待真机验收。

后续已加入文件树目标目录、同名确认和微信分享窗口，详见 [文件树导入与微信入口](tree-import-wechat-2026-12-02.md)。上表旧发布归档不包含后续修改。
