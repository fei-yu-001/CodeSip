# 阅读排版与启动界面验收 · 2026-12-03

本页记录提交前的本地验证结果，Web 版本 `836cd8335c9f`。本轮不包含线上部署或新版 HAP 安装。测试全部使用合成文档，无私人笔记或凭据。

## 可复现的问题

- 宽表格：两份公共样式同时强制 `nowrap`，又限定单元格 `max-width:240px`，文字未换行且允许溢出。修改前真实生产浏览器用例检测到四个单元格文本跨出边界，截图可见文字覆盖相邻列。
- 表格结构：自定义 `th/td` 仅渲染 children，丢失 GFM 对齐及 HTML `rowSpan/colSpan`。`caption` 未纳入允许的安全标签，因此标签本身被当作技术文本显示。
- Markdown 标记：紧接 `<summary>` 的 Markdown 被 HTML 块吸收。原有处理仅覆盖关闭标签后的内容；新增 LF/CRLF 用例在修改前均失败。这里确认的是渲染问题，不能据此认定数据泄露。
- 排版和启动：正文、标题、表格的规则散落于多份 CSS；铺满模式的子块仍被限制宽度；主题/七七按钮的宽度样式在懒加载的聊天 CSS 中，初次打开会竖向断行。JS 前根节点为空，随后只有品牌和旋转图标。

## 实现范围

- `web/src/markdown/ReaderTable.tsx`、`table.css`：主阅读器与手机本地阅读器共享表格布局。内容自然换行、窄屏限制单列宽度、宽表格独立横向滚动、可键盘访问；仅在确实溢出时显示提示。去除遮挡正文的吸附首列。保留 caption、对齐和合并单元格，不接受任意内联样式。
- `web/src/markdown/details.ts`、`parse.ts`：仅为已识别的 HTML 折叠边界加入解析用空行；全文解析保留引用定义，所有源码位置映射回原始行列。围栏代码、缩进代码、原始 HTML 和技术标记保留。兼容多行 summary、嵌套折叠、连续120题。
- `formatting.css` 与既有 CSS：集中标题、段落、列表、行内代码及引文排版；字号用相对单位，清除互相覆盖的旧规则和正文子块重复限宽。主阅读/本地阅读表现一致。
- `web/index.html`、`web/public/startup.css`、`web/src/LoadingView.tsx`、`App.tsx`、`ReaderWorkspace.tsx`、`collections.css`：首屏静态启动壳、真实加载状态、静态文件占位、较紧凑的资料库页。无人工延迟和循环动画。
- `styles.css` / `qiqi.css`：主题/七七顶部按钮的基本尺寸提前加载，accessible 名称不变。
- 原文、批注、复制、编辑版、离线文件的只读/不上传约束不变，继续经过 HTML 清洗与 URL 校验。

## 插画

使用用户指定 image-studio 技能，渠道 `lupi-image`，模型 `image-2.6`。只发送通用书本/茶杯视觉描述，不发送项目内容、笔记或凭据。生成图检查后裁剪压缩为 `web/public/art/reading-desk.webp`，640×391，15542 字节（约15 KB），用于启动页及资料库页。静态资源随现有构建清单离线缓存。

## 验证

- `npm run check` 通过。
- `npm test`：180通过，0失败。
- `npm run build` 通过；`node scripts/build-local-reader.mjs` 通过，更新打包用本地阅读资源。
- 相关浏览器验收：69通过、25按设备跳过、0失败；没有运行完整 Playwright。包括新增 `document-layout.spec.ts` 及现有 Markdown、阅读操作、跳转、手机文件、长文性能与空闲行为用例。
- 新用例覆盖373/412/1440，主阅读字号14/17/22、本地字号17/26，深浅主题、换行/长链接、表格左右端可达及键盘滚动、合并单元格、铺满布局、折叠目录跳转、代码原样、离线/HTML安全、JS前启动壳及账号加载后的替换。浏览器 meta 版本必须匹配本轮 dist 产物。
- 既有选择批注、批注跳转、多文件、复制分享、编辑版冲突、离线恢复和空闲行为回归通过。没有真机耗电测量，也没有宣称已覆盖所有非标准 Markdown 方言。

证据目录：`.local/reader-polish-20261203/`（禁止提交）。`verification.json`、`browser-final.log`、`unit-final.log` 及 before/after 截图可核对；`before-source/` 保存本轮修改前文件。
