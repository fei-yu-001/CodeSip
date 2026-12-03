# 手机选中文字操作 · 2026-12-03

## 行为与原因

此前阅读页只有固定工具栏和侧边批注入口，没有在浏览器选区变化时呈现操作菜单。代码阅读器另外存在原生 DOM 选区与 CodeMirror 状态选区不一定同步的情况：手机已选中文字，固定按钮仍可能使用旧的编辑器光标位置。

这次在 Markdown 和代码正文的选区附近增加「批注」「问七七」图标按钮。默认放在选区下方，空间不足时使用上方或阅读区内可触达位置。按钮至少 44px 高，跟随阅读区滚动与可视视口变化，不改变原文布局和阅读位置。清空选区、离开文件、打开输入框或弹层、退出账号时收起。非正文选区不触发。

- 批注沿用已有流程，带入起始行与最多 2000 字的所选片段。
- 问七七沿用阅读半屏对话，带入最多 12000 字所选片段，保留截断标记。打开入口不会发送模型请求，发送仍由用户点击确认。
- 代码选区通过 DOM 位置映射回源码，跨行片段保留换行；固定工具栏优先使用当前原生选区。
- 操作前冻结选段，避免手机按钮按下时系统收起选择手柄，导致片段丢失。
- 原文保持只读；不拦截长按、系统复制或原生右键菜单，不执行导入内容。
- 只使用事件与合并后的单帧测量，无定时轮询、网络预取或背景模型请求。

## 调研与范围

核对了以下官方资料，原始响应保留在忽略目录 `.local/selection-actions-20261203/research/`：

- MDN `Document: selectionchange event`：`https://developer.mozilla.org/en-US/docs/Web/API/Document/selectionchange_event`。
- MDN `Range.getClientRects()`：`https://developer.mozilla.org/en-US/docs/Web/API/Range/getClientRects`。
- OpenHarmony ArkWeb Web 组件属性 `editMenuOptions`：`https://raw.githubusercontent.com/openharmony/docs/master/zh-cn/application-dev/reference/apis-arkweb/arkts-basic-components-web-attributes.md`。

Web Selection API 可以监听原生选区并读取多行矩形，用于正文内浮动操作。ArkWeb 也可通过 API 12+ 的 `editMenuOptions` / `onCreateMenu` 定制系统选择菜单，但这需要修改并重新分发鸿蒙原生包；`onPrepareMenu` 为 API 20+。本版采用网页浮动操作，复用既有阅读与批注上下文，让浏览器和安装版在线页面共用实现。原生系统菜单本身未新增按钮，未修改 ArkTS、未重打 HAP 或替换包内离线资源。

## 代码

- `web/src/SelectionActions.tsx`：两个阅读器共用的选区入口、焦点/触摸保护与监听清理。
- `web/src/readerSelection.ts`：选区有效性、快照和可视边界定位。
- `web/src/selection-actions.css`：松绿色主题的紧凑浮动工具栏。
- `web/src/CodeReader.tsx`、`web/src/MarkdownReader.tsx`：各自的正文选区解析与批注/询问回调。
- `tests/reader-selection.test.ts`：定位边界。
- `tests/browser/selection-actions.spec.ts`：选段到批注/询问的完整链路。

已有按钮名称保持不变。新增无障碍名称为「选中文字操作」「为选中文字添加批注」「询问七七所选内容」。

## 验证

使用隔离测试库、合成 Markdown/源码及模拟模型服务。未读取私人笔记，未使用真实模型密钥或发送真实模型请求。

- `npm run check`：通过，最终日志 `check-final.log`。
- `npm test`：187 项通过，0 失败。
- `npm run build`：通过；以下浏览器验证的页面版本与此次构建 `dist/web/index.html` 一致。
- 六个相关浏览器文件：70 项通过，26 项按设备条件跳过；覆盖选区入口、代码缩放/换行/复制/多文件、侧边批注、七七对话与半屏交互、已有文档阅读编辑流程。未运行完整 Playwright 套件。
- 新用例覆盖 373 / 412 / 1440 宽度；手机使用触摸点击，桌面使用鼠标。检查选段/起始行准确、跨行源码换行保留、原文与滚动位置不变，未选中正文及其他文件不进入模型请求。
- 增强触摸用例在按钮按下时主动折叠选区，等待两帧再松手，确认入口与原始片段仍可用；单独复跑通过。
- 浮动工具栏跟随选区变化、离屏隐藏、恢复滚动、Escape 关闭、切换文件、输入框选字与缩小可视区域的回归通过。

日志与三个尺寸的截图位于 `.local/selection-actions-20261203/`。完整相关回归见 `browser-regression.log`，增强触摸用例见 `browser-held-touch.log`。

### 真机边界

当前 Chromium 手机模拟器无法通过长按产生系统非空选区；无产品代码的空白 HTML 对照页也得到相同结果，只有可信触摸事件，无系统选择菜单。该失败尝试保留在 `browser-touch.log` / `native-touch-control.json`，未降低断言冒充通过。正式用例先建立真实 DOM Range，再验证选择变化、实际触摸和后续业务流程。

调试工具当前返回无手机连接。因此，本轮验证不能代替鸿蒙的系统选择手柄、系统菜单遮挡及触摸手感验收；这些仍需真机确认。

验收路径：更新在线页面后，在 Markdown 段落或源码中长按选字，拖动选择手柄，再点选区附近「批注」或「问七七」。检查片段正确、原文位置保留、复制继续可用；七七在阅读页内打开，点击发送前不发模型请求。

## 线上发布

- 源码提交：`1a878e24ffe6de92b6a586db9bc5714ad60e7768`，已推送 `main`。
- 北京时间 2026-12-03 15:33:30 发布；release `20261203T073330Z`，Web `016779a1a50d`。
- 上一版本 `20261203T070115Z` 保留；发布前数据库备份 `codesip-before-20261203T073330Z.sqlite` 已验证，权限 `0600`。
- 包 SHA-256：`600e154326a490729e40f1086b2aba6b6f48c305046ac5ec5cab4334d9da714d`。224 个线上文件与本地构建字节一致；27 项公网资源哈希一致，包含新的 SelectionActions 脚本和相关阅读器资源。
- CodeSip 为 active/running，自动重启次数为 0；健康接口 200。同机游戏进程保持不变、健康检查前后 200，未修改 nginx。
- 公网启动页与未登录页在 373 / 412 / 1440 宽度通过：无页面错误、CSP 违规或横向溢出。未访问线上用户数据。
- 本次临时上传的三个文件及其空目录已清理；保留线上发布目录、上一版与数据库备份。

手机在线阅读页更新入口：「账号与退出 → 检查应用更新 → 重载更新」。本次没有重打原生安装包；系统长按菜单与选择手柄的真机验收边界仍如上文所述。
