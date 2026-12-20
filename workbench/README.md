# CodeSip Web 工作台（原型）

依据 `docs/web-workbench-spec-2026-12-18.md` 与 2026-12-20 视觉重构方案搭建：一个独立的 React + TypeScript + Vite 前端，运行时通过 `GET /api/v1/system/capabilities` 感知部署模式（`cloud_control_only` 官方控制面 / `self_hosted` 开源自部署），同一份静态产物在两种模式下自动显示或隐藏数据面入口。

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

- **三栏氛围外框布局**：12px 自然风景壁纸外框（`inset: -36px` 防模糊缩边露白），左侧 236px 冷调磨砂玻璃侧栏（`<1024px` 收起为抽屉），中央素笺暖白主画布（`#F8F5EE` + 平铺纸面肌理），右侧 288px 停靠式「壁纸与多端主题」磨砂面板（`<=1240px` 降级为侧滑/底部抽屉，可随时收起）。
- **自然风景壁纸（通过 `image-studio` 渠道生成并压缩为 WebP）**：内置「晨曦湖光」「落日檀林」「暮雪青苔」「冰川微澜」4 套高清壁纸与缩略图（`workbench/public/presets/`），支持本地上传自定义壁纸（JPG / PNG / WebP / AVIF，上限 8 MB，仅存页面内存）。
- **左侧导航与目录树**：品牌头「素笺·代码本」、`Ctrl/Cmd+K` 全局搜索触发条、主导航（概览、阅读库、冲突仲裁含待处理红粉角标、AI 智能体、设备与安全、偏好与部署）、解锁后自动展开的加密笔记目录树，以及底部 E2EE 内存锁定/解锁胶囊。
- **信封加密**（`src/crypto.ts`）：
  - 主口令经 Argon2id（19 MiB / 2 次 / 1 并行）派生 KEK，AES-256-GCM 封装随机 256-bit 数据密钥 DEK；
  - 密文块自包含头 `version | alg | nonce(12) | ciphertext+tag`，每次加密随机 Nonce；
  - `blob_id = HMAC-SHA256(HKDF(DEK, 'codesip-dedup-v1', 'blob-id'), 明文)`，单用户域确定性去重，不向服务端提交明文哈希；
  - 分享快照用一次性 256-bit 密钥加密，密钥以 base64url 放在 `#k=` 片段。
- **内存 Vault**（`src/vault.ts`）：密钥只在内存，不写 localStorage / IndexedDB；15 分钟无操作自动锁定，`touch()` 由页面交互续期；锁定即清零原始密钥字节并回调界面。
- **阅读库**（`/reader`）：启动时用演示口令 `codesip` 把示例笔记（如「MaixCAM INT8 量化部署」「BLE 近场直传协议」「SQLite WAL 调优」）加密为密文块；解锁后呈现知识库面包屑、无衬线大标题、标签胶囊、更新时间、黑曜石/浅纸代码切片（支持折行/滚动与复制）、首屏性能指标对比条及防断字宽表。
- **右侧壁纸与多端主题面板**：2x2 风景缩略图切换、自定义壁纸上传、外框氛围模糊（0–48px）与纸面肌理颗粒（0–30%）滑块、实时跟随当前壁纸与笔记标题的手机端预览卡片、代码切片皮肤切换，以及多端同步交互反馈。
- **零知识分享页**（`/s/:token`）：地址栏无 `#k=` 时显示密文锁定态；点击「填入演示密钥并解密」后浏览器内存解密渲染；错误密钥显示无法解开；`cloud_control_only` 模式下分享入口与分享页均隐藏。
- **自动化浏览器测试**：`tests/browser/workbench.spec.ts` 覆盖桌面端与移动端双模式隔离、Vault 解锁与错误口令拦截、目录切换、壁纸切换与自定义上传、冲突仲裁角标归零及 `#k=` 外链解密。

## 部署状态

`https://ddyu.loc.cc` 已部署本工作台作为官方控制面预览（`CODESIP_DEPLOY_MODE=cloud_control_only`），只显示概览、AI 智能体、设备与安全、偏好与部署；主网页阅读器仍由 `https://codesip.ddyu.online` 提供。`scripts/package-release.py` 同时打包 `dist/web` 与 `dist/workbench`。当前仍为演示数据，未接入真实数据面与账号登录。

## 还没做

- 真实后端数据面：设备配对/吊销/远程擦除、WS 实时下发、AI 配置下发与用量上报、加密块库与游标增量同步、冲突仲裁提交、全量 `.zip` 导出。
- 分享快照目前每次页面加载在内存重新生成，未从服务端取密文；未做过期 / 阅后即焚 `410 Gone` 与访问口令。
- 主题设置与自定义壁纸只存在内存；全站只使用系统字体回退，未内置中文字体子集与等宽字体。
