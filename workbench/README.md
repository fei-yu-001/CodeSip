# CodeSip Web 工作台（原型）

依据 `docs/web-workbench-spec-2026-12-18.md` 搭的大概版本：一个独立的 React + TypeScript + Vite 前端，运行时通过 `GET /api/v1/system/capabilities` 感知部署模式（`cloud_control_only` 官方控制面 / `self_hosted` 开源自部署），同一份静态产物在两种模式下自动显示或隐藏数据面入口。

目前没有接真实后端数据面；笔记示例与快照在浏览器内存中加密，用来验证零知识流程。

## 运行

```powershell
npm run dev:workbench        # http://127.0.0.1:5174 ，/api 代理到 127.0.0.1:4318
npm run build:workbench      # 产物输出到 dist/workbench/
```

- 没有后端时自动回退演示数据，默认自部署模式；`?mode=cloud` 预览公网控制面模式。
- 后端能力接口已加在 `server-rust`：`GET /api/v1/system/capabilities`，由环境变量 `CODESIP_DEPLOY_MODE`（`self_hosted` 默认 / `cloud_control_only`）控制，非法值启动即报错。
- 静态部署需要把任意路径回退到 `index.html`（`/overview`、`/reader/:id`、`/s/:token` 等路由由前端处理）。
- 页面 CSP 含 `script-src 'self' 'wasm-unsafe-eval'`：Argon2id 由 `hash-wasm` 的 WebAssembly 实现，缺少该指令会被 CSP 拦截。

## 已搭的内容

- 12px 氛围外框 + 高斯模糊壁纸（`inset: -32px` 防露白），240px 毛玻璃侧栏，`<1024px` 自动收起为抽屉；`Ctrl/Cmd+K` 命令面板聚合导航、主题工坊与 Vault 动作。
- 素笺暖白 + 冰川蓝变量体系、纸纹叠加、hero 指标区、同步时间线、双栏 diff、用量环与主题工坊；三段响应式（1180/1023/720）。
- 路由与模式可见性：`/overview`、`/devices`、`/ai-hub`、`/reader/:noteId?`、`/conflicts`、`/settings`、`/s/:shareToken`。
- 设备页 6 位配对码与吊销演示；AI 中枢 Provider/Profile 卡片与用量条；冲突页双栏柔和 Diff；设置页模式徽标与主题摘要。
- **信封加密**（`src/crypto.ts`）：
  - 主口令经 Argon2id（19 MiB / 2 次 / 1 并行）派生 KEK，AES-256-GCM 封装随机 256-bit 数据密钥 DEK；
  - 密文块自包含头 `version | alg | nonce(12) | ciphertext+tag`，每次加密随机 Nonce；
  - `blob_id = HMAC-SHA256(HKDF(DEK, 'codesip-dedup-v1', 'blob-id'), 明文)`，单用户域确定性去重，不向服务端提交明文哈希；
  - 分享快照用一次性 256-bit 密钥加密，密钥以 base64url 放在 `#k=` 片段。
- **内存 Vault**（`src/vault.ts`）：密钥只在内存，不写 localStorage / IndexedDB；15 分钟无操作自动锁定，`touch()` 由页面交互续期；锁定即清零原始密钥字节并回调界面。
- **阅读器**（`/reader`）：启动时用演示口令 `codesip` 把示例笔记加密为密文块（标题/目录/正文整体加密）；解锁页真实执行 Argon2id 解封，口令错误提示「口令无法解开数据密钥」；解锁后解密并渲染 Markdown、黑曜石/浅纸代码块与复制按钮；侧栏胶囊与阅读器内按钮均可锁定。
- **零知识分享页**（`/s/:token`）：地址栏无 `#k=` 时显示密文锁定态；点击「填入演示密钥并解密」后浏览器内存解密渲染；错误密钥显示无法解开；`cloud_control_only` 模式下分享入口与分享页均隐藏。
- 右侧 320px 主题工坊抽屉：壁纸切换、外框模糊 0–48px、纸纹强度、代码块皮肤切换、代码折行/滚动与语法配色。

## 部署状态

`https://ddyu.loc.cc` 已部署本工作台作为官方控制面预览（`CODESIP_DEPLOY_MODE=cloud_control_only`），只显示概览、设备、AI 中枢与设置；主网页阅读器仍由 `https://codesip.ddyu.online` 提供。`scripts/package-release.py` 同时打包 `dist/web` 与 `dist/workbench`。当前仍为演示数据，未接入真实数据面与账号登录。

## 还没做

- 真实后端数据面：设备配对/吊销/远程擦除、WS 实时下发、AI 配置下发与用量上报、加密块库与游标增量同步、冲突仲裁提交、全量 `.zip` 导出。
- 分享快照目前每次页面加载在内存重新生成，未从服务端取密文；未做过期 / 阅后即焚 `410 Gone` 与访问口令。
- 主题设置只存在内存；全站只使用系统字体回退，未内置中文字体子集与等宽字体。
- 自动化端到端测试尚未加入 `tests/browser/`（本轮用临时 Playwright 脚本验证）。
