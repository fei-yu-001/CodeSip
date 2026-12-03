# 账号边界与闲置代码清理 · 2026-12-03

本轮按用户决定暂缓微信登录，清理未启用的授权链路，保留账号密码、离线阅读和系统文件分享。改动尚未发布。

## 依赖与职责

- `App.tsx` 负责阅读工作区与页面编排；账号表单、账号对话框分到 `web/src/account/`。
- `useAccountSession.ts` 是账号 HTTP、缓存恢复与会话退出的入口。界面只提交凭据或请求退出，不直接操作 HTTP 和存储。它复用 `data/session.ts` 的取消链和 `data/privateData.ts` 的清理规则，没有增加第二套会话存储。
- 初次进入优先恢复本机账号和资料，不定时查询登录能力；启动和提交请求受组件生命周期、账号生命周期约束。主动退出清理本机副本和草稿；会话过期仍保留待恢复的批注/编辑草稿。
- 微信前端状态机、按钮、鸿蒙授权桥、SDK 与唤起查询声明、Rust 授权状态和交换逻辑全部移除。Rust 的 `ureq` 及仅由它引入的 TLS/证书依赖随锁文件清理，服务端不再持有第三方登录密钥或发起授权码交换。
- 旧客户端 `GET /api/auth/wechat/status` 保留固定未启用响应；其他旧授权路径返回 404，在读取请求正文或取得数据库工作许可之前结束。此兼容层不读取凭据、不建立授权流程。
- 新库不创建微信绑定表，旧库不执行 DROP，也不改写已有记录。真正使用的密码、会话 Cookie、账号隔离、来源检查、限流与同步权限继续保留。
- 鸿蒙文件接收和系统分享继续使用 `FileInbox` / `FileBridge`，不依赖账号授权 SDK。七七模型请求与阅读操作仍在客户端；账号授权、持久同步、版本冲突和导入边界仍在服务端。

这次没有更换前端状态框架或重写同步协议。TypeScript 服务实现仍被测试与兼容验证使用，不把它误当作闲置目录删除。

## 验证

- `npm run check` 通过；`npm test` 172 项通过；`npm run test:rust` 3 项通过；`npm run check:rust` 通过。
- `npm run build` 通过。隔离浏览器服务返回的 HTML 与本地构建逐字节一致，验证的 Web 版本为 `0e90b98397a0`。
- 相关浏览器最终回归 47 项通过、25 项按设备范围跳过，覆盖 373 / 412 / 1440 宽，未运行全部浏览器套件。范围为 `account`、`mobile-files`、`notes-sync-import`、`reader-idle` 和 `reader-local-actions`。
- 新账号用例验证错误密码、正确密码、离线重载恢复、退出撤销会话及本机数据清理、会话过期保留未同步批注与编辑草稿、返回键和手动检查更新。即使旧 HAP 仍提供微信授权对象，新页面也不会访问它或发送微信状态请求。
- 发现并修复了账号弹窗被 App 的全局 Escape 监听提前关闭的问题：现在弹窗自己的关闭、返回键与正在退出状态统一由 `AccountDialog` 管理。新增用例会阻塞注销响应以验证等待期间不能关闭弹窗。
- 中间一轮导入请求出现 `ERR_NETWORK_IO_SUSPENDED`，trace 确认是验证电脑休眠导致网络挂起；恢复后同一生产构建重跑通过。另一处新用例漏关检查更新弹窗，已按真实交互补上关闭步骤，未放宽业务断言。
- 鸿蒙签名构建、包内文件关联和冷启动离线 Markdown 验证通过。构建仍有既有的模块版本及 FileInbox 异常处理提示；没有新增构建错误。验证包沿用 0.1.7 / 10007，仅作本轮验证，未安装到真机。
- 包内已没有 `wechat_open_sdk` 引用和微信查询 scheme。验证 HAP 为 2,798,228 字节，比上一版 0.1.7 签名包减少 243,655 字节（约 238 KiB）。Rust 锁文件移除 20 个不再需要的包版本条目。此为依赖和体积变化，不是实际耗电测量。

所有测试使用合成账号与文件，不读取用户笔记或生产数据。源码快照和验证日志在忽略目录 `.local/architecture-cleanup-20261203/`。本轮未提交、推送或部署；生产服务和用户手机保持原有版本。

## 关键路径

- `web/src/account/AuthScreen.tsx`、`AccountDialog.tsx`、`useAccountSession.ts`：账号界面、生命周期和持久化边界。
- `web/src/App.tsx`、`Brand.tsx`：页面编排与共享品牌展示；App 从 1798 行减到 1607 行。
- `server-rust/src/http.rs`、`main.rs`、`schema.sql`、`Cargo.toml` / `Cargo.lock`：移除授权服务与依赖，保留旧客户端禁用响应和无损数据库升级。
- `harmony/entry/src/main/ets/entryability/EntryAbility.ets`、`pages/Index.ets`、`module.json5`、`oh-package.json5` / 锁文件：移除授权桥和 SDK，文件接收、文件分享、七七网络桥仍独立工作。
- `tests/account-http.test.ts`、`tests/browser/account.spec.ts`：替换退役微信授权测试，验证当前账号行为和升级兼容性。
