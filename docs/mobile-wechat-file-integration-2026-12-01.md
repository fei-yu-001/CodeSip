# CodeSip 鸿蒙文件打开、分享与微信登录调研

调研日期：2026-12-01。范围是当前鸿蒙安装版。本文保留实施前的调研结论；后续文件打开与分享的实现、验证和待办见 [实施记录](mobile-files-2026-12-01.md)。微信登录的后续实现和真机验收条件见 [12 月 2 日进展](mobile-files-wechat-2026-12-02.md)。

三项能力均有官方接入路径。建议先实现外部文件本地阅读与系统分享，再接微信账号绑定和登录。前两项可以独立于微信登录交付。

| 用户需求 | 接入方式 | 当前项目缺口 |
| --- | --- | --- |
| 手机文件的“打开方式”里出现 CodeSip | 声明文件类型及打开能力，接收系统传来的文件 URI | 安装包只声明桌面启动；没有文件启动参数处理 |
| 其他应用分享文件给 CodeSip | 声明 Share Kit 接收能力，读取分享数据 | 没有系统分享接收入口 |
| CodeSip 分享文件给其他应用 | 使用 Share Kit 构建分享数据、展示系统分享面板 | 当前编辑版导出是网页 Blob 下载，未接原生分享 |
| 微信登录 | 官方鸿蒙 OpenSDK 授权，后端换取微信身份并建立 CodeSip 会话 | 没有微信 SDK、身份绑定和授权接口 |

当前源码证据：

- `harmony/entry/src/main/module.json5`：`skills` 只有桌面入口。
- `harmony/entry/src/main/ets/entryability/EntryAbility.ets`：只加载网页容器，没有 `onCreate` / `onNewWant` 文件接收。
- `harmony/entry/src/main/ets/pages/Index.ets`：加载线上 CodeSip；现有 JS 桥仅提供七七请求能力，外部网页跳转被限制。
- `web/public/manifest.webmanifest`：没有文件处理及分享目标声明。浏览器安装版和鸿蒙 HAP 需分别适配。
- `web/src/App.tsx`：Markdown / ZIP 导入调用服务端 `/api/import`，不是本地文件阅读入口。
- `web/src/ReaderWorkspace.tsx`：读取内容依赖账号、资料库清单及文件仓库，需要抽出本地文件的数据来源。
- `web/src/DocumentEditor.tsx`：现有导出通过 Blob 和下载链接实现。
- `server-rust/src/db.rs`：现有账号用密码登录，初始化只允许建立首个账号；不能把微信登录直接实现成无限制的新用户注册。

文件打开的实现方向：

1. 在原生模块增加独立的文件打开声明，按官方要求使用 `ohos.want.action.viewData`、`file` URI、明确的文件类型及 `FileOpen` 标记。保留桌面入口。
2. 先覆盖 Markdown 和纯文本，再按阅读器已支持的范围加入源码与 ZIP。系统已内置 Markdown 类型，包含 `.md`、`.markdown`、`.markdn`、`.mdown`；当前网页导入只接受其中 `.md` / `.mdown`，扩展类型时需统一入口与校验。
3. 同时处理应用未启动时的 `onCreate` 和运行中的 `onNewWant`。网页尚未就绪时先保存待处理记录，避免冷启动丢文件、热启动仍显示旧文件。
4. 原生侧只读取用户授权的 URI，复制到应用自己的受控暂存区，通过专用文件桥提供给阅读器。保持来源原文只读，不给网页任意本机路径访问能力。
5. 推荐交互：打开文件即本地阅读，用户点击“加入资料库”后再选择是否同步。当前导入会访问服务器，不能直接等同于离线打开；冷启动离线还需保证阅读界面资源本身可用。
6. 重复收到同一文件时应识别已有记录，防止反复创建资料库。单个 Markdown 所引用的本地图片可能不在授权范围内；带附件的资料可以优先用 ZIP 导入。

分享的实现方向：

- 发出与接收是两个入口；在“打开方式”中出现，不等于已进入系统分享面板。
- 分享发出用鸿蒙 Share Kit；由用户选择分享原文件还是“我的编辑版”，再选择目标应用。账号内的阅读地址不能直接当作他人可访问的公开分享链接；公开链接服务不在本轮建议范围内。
- 接收分享也进入同一个文件接收模块，复用格式校验、本地阅读与可选导入。
- 华为官方提供了通过 Share Kit 分享 PDF 给微信的示例，可确认系统分享这条路径。CodeSip 的 MD / ZIP 能否被具体微信版本接收，仍要真机验证，不能从 PDF 示例推断所有格式都已兼容。
- 如需明确的“分享到微信”按钮，可另接官方鸿蒙 OpenSDK。腾讯文档列出了 `WXFileObject` 文件消息，会话是对应目标场景；文件分享不能直接等同于朋友圈分享。具体大小和格式支持按 SDK 回调及微信客户端实测处理。
- 从微信“其他应用打开”进入 CodeSip，仍取决于微信是否对该文件提供此入口、传入类型和授权是否匹配。不能承诺所有聊天附件都必然显示 CodeSip。

微信登录的实现方向与前提：

- 腾讯提供官方 `@tencent/wechat_open_sdk`，支持鸿蒙登录与分享。2026-12-01 查询 OHPM，`latest` 为 `1.0.23`，兼容 SDK 字段为 `12`；官网接入说明中的示例版本号更旧，实施时应以已核验版本的接口为准。
- 微信开放平台需要登记移动应用、包名和应用标识，并通过相应审核。当前包名为 `online.ddyu.codesip`。本次没有登录微信开放平台，无法从仓库确认开发者资质、应用登记或登录权限是否就绪；认证、费用和未上架应用限制应在申请时核对。
- 原生发起授权并接收临时 code；CodeSip 后端验证授权事务并用 AppSecret 换取微信身份，再签发现有 CodeSip 会话。AppSecret 保留在服务端；七七模型的用户 API 配置继续属于另一套功能。
- 先提供“当前账号绑定微信”，确认授权后绑定现有用户 ID。后续微信登录回到同一账号，避免已有笔记、批注和同步库因新建账号而看似消失。保持密码登录作为恢复方式。
- 微信认证代码独立封装；文件接收、分享和七七请求不依赖微信登录模块。不能仅让当前 WebView 跳到微信网页就视为完成原生登录。
- 网页端若也要微信登录，应单独设计网站扫码登录或微信内网页授权；不把移动应用授权直接复用于所有浏览器场景。

建议拆分：

- 原生 `files` 模块：系统打开与接收分享、URI 读取、暂存、待处理队列。
- 原生 `sharing` 模块：原文件与编辑版的系统分享。
- 原生 `wechat` 与服务端认证模块：授权、回调、账号绑定及会话。
- 网页文档来源接口：本地文件和现有资料库都向阅读器提供内容，UI 不直接处理系统 URI 或 OAuth。

交付需要更新鸿蒙安装包，网页热更新无法增加原生文件关联和 SDK。真机验收应覆盖：文件管理器与微信两个来源、冷启动与热启动、中文文件名、各支持格式、重复打开、断网和未登录、原文不变、分享取消及目标不支持、微信授权取消、绑定前后资料一致。网页测试只能覆盖界面和桥接契约，不能替代系统选择器、URI 授权和微信回调验证。

安全要求（根据用户本次明确要求，作为实施与发布的验收条件）：

- 已检查到的现有措施：七七原生桥同时校验顶层页面与调用 frame 的来源和页面路径；服务端 ZIP 导入检查路径、符号链接、重复路径、数量、声明大小及实际解压大小；生产会话 cookie 设置 HttpOnly、SameSite 和 Secure。这里只确认相关代码存在，不代表完成了安全审计；新增路径仍需单独验证。
- 外部文件一律当作不可信输入。只读取系统此次授权的文件，校验格式、大小和实际内容；拒绝越界路径及不支持的 URI，不接受网页传入任意本机绝对路径。暂存文件使用应用生成的内部标识，来源文件名只作为显示信息。
- ZIP 的服务端校验不能自动保护新增的本地解压入口。本地实现同样必须限制解压文件数、单文件和总大小，并用实际读取字节计数；拒绝目录穿越、符号链接和同名覆盖。用相同恶意样例验证各入口。
- Markdown、HTML、代码与文件名不能变成可执行脚本。文件桥采用严格参数结构和长度限制，避免把文件内容拼入执行脚本；恶意链接、内嵌 HTML、子页面调用和外站页面必须进入测试。不能因为原生桥限制了来源，就认为可信域内的脚本注入无风险。
- 文件桥与七七网络桥分别授权、分别测试；只开放确需的方法。导入文档页面和任意 iframe 不获得文件读取、分享或七七 API 请求权限。继续校验证书，不为解决兼容问题放开任意来源或跳过 HTTPS 校验。
- 文件默认本地只读。上传云端、发送七七或分享给其他应用均对应用户明确操作；分享时只授予目标应用所选文件的只读访问，不共享目录，也不附带笔记库、账号凭据或模型配置。
- 微信授权事务使用随机、短期、一次性的 state，并绑定发起请求的会话或客户端事务。后端验证 code、应用身份和事务状态，不相信客户端自报的微信身份或用户 ID；拒绝过期、重复、取消后的回调和其他账号的绑定事务。PKCE 等能力需要确认微信实际支持，不能仅凭通用 OAuth 建议宣称已支持。
- 绑定微信必须在已认证的原账号内完成，必要时重新验证身份，并设置微信身份唯一约束；禁止把别人的微信绑定覆盖到当前账号。新旧登录方式最终使用同一套服务端账号授权检查，每个资料库和文件请求仍检查归属。
- AppSecret 留在服务端受控配置，不进入 HAP、网页、仓库或日志；模型密钥、授权 code、会话令牌和文档内容不进入诊断日志。采用官方 SDK、锁定经过验证的依赖版本，并在发布前核对安装包与仓库差异中没有凭据或私人文件。
- 发布验收要有实际拒绝结果：恶意 ZIP / Markdown / 文件名、未授权 URI、非受信页面调用、伪造和重放授权回调、跨账号访问、取消分享和分享失败，以及真机冷启动 / 热启动 / 断网。单纯成功打开文件或完成一次登录不能作为安全验收通过。

以上是调研阶段的接入条件，不能据此宣称无漏洞或可直接上线。后续文件接入的防护与测试结果以实施记录为准；微信登录部分仍待实施与验证。

官方资料（腾讯页面已通过公开 HTTPS 直接读取正文；未登录平台或访问私人数据）：

- 腾讯鸿蒙接入指南：https://developers.weixin.qq.com/doc/oplatform/Mobile_App/Access_Guide/ohos
- 腾讯移动应用微信登录指南：https://developers.weixin.qq.com/doc/oplatform/Mobile_App/WeChat_Login/Development_Guide.html
- 腾讯鸿蒙分享指南：https://developers.weixin.qq.com/doc/oplatform/Mobile_App/Share_and_Favorites/ohos.html
- 腾讯鸿蒙 SDK 更新记录：https://developers.weixin.qq.com/doc/oplatform/Mobile_App/Downloads/HarmonyOS_Resource.html
- OHPM 官方包元数据：https://ohpm.openharmony.cn/ohpm/@tencent/wechat_open_sdk
- 华为文件处理类应用接入：https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/file-processing-apps-startup
- OpenHarmony 同名官方说明：https://raw.githubusercontent.com/openharmony/docs/master/zh-cn/application-dev/application-models/file-processing-apps-startup.md
- 华为 UTD 预置类型：https://developer.huawei.com/consumer/cn/doc/HarmonyOS-guides/uniform-data-type-list/
- 华为 Share Kit 简介：https://developer.huawei.com/consumer/cn/doc/HarmonyOS-guides/share-introduction/
- 华为分享 PDF 到微信的说明：https://developer.huawei.com/consumer/cn/doc/harmonyOS-faqs/faqs-share-4/
- 华为应用内接收分享：https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/share-interface-description
- IETF OAuth 安全最佳实践 RFC 9700：https://www.rfc-editor.org/rfc/rfc9700.html
