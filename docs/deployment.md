# CodeSip 独立部署

## 隔离约定

只复用宿主机和已有通配符证书。CodeSip 使用自己的系统用户、服务、数据库、配置、备份目录及 nginx 站点，不引用游戏的数据库、环境文件或账号。

`deploy/install.py` 在变更前后分别验证已有游戏健康接口，只读取状态。只在 nginx 配置测试通过后 reload，不 restart 游戏服务。失败时恢复 CodeSip 的旧发布链接和站点配置。

## BYOS 与跨源客户端

Rust API 可由 Web/PWA、Obsidian 插件或独立安装客户端共同使用。客户端跨源访问只允许明确的 HTTPS Origin：

- 原生/HarmonyOS/Windows 安装客户端使用 `https://codesip-local.invalid`，发布模板在 `/etc/codesip/codesip.env` 的 `CODESIP_ALLOWED_ORIGINS` 中默认包含该值。
- 从自定义 HTTPS 网页域名运行客户端时，将该站点的纯 Origin（不含路径、查询或凭据）加入逗号分隔的 `CODESIP_ALLOWED_ORIGINS`，然后重启 CodeSip。
- 后端只给 allowlist 中的 Origin 返回精确 `Access-Control-Allow-Origin` 和 credentials，预检仅开放项目需要的 HTTP 方法及 `Content-Type` / `Authorization`。不得配置通配符来源。
- 生产会话 Cookie 使用 `HttpOnly; Secure; SameSite=None`，因为隔离的本地安装源与用户自建服务器属于跨站请求；写请求仍由 `Origin` allowlist 校验。共享服务器应保持 HTTPS。
- `CODESIP_PUBLIC_URL` 继续是服务公开源，用于保护常规 Web 写请求；`CODESIP_ALLOWED_ORIGINS` 只增补可信客户端，不改公开 URL 或 nginx。

`CODESIP_ALLOWED_ORIGINS` 的格式在启动时校验；只接受 HTTP(S) 源，不接受 URL 路径、查询、凭据或通配符。使用非默认安装 Origin 的客户端构建必须同步更新服务端 allowlist。

## Web 工作台部署模式

`CODESIP_DEPLOY_MODE` 控制公开能力接口 `GET /api/v1/system/capabilities` 的返回，只接受 `self_hosted`（默认，完整自部署工作台）与 `cloud_control_only`（官方公网控制面，隐藏阅读/冲突/分享数据面入口）；其他值服务启动即报错。该接口无需登录、不读取数据库。当前仅返回能力描述，工作台数据面接口尚未实现。

## 首次部署


1. 本地通过类型检查、集成测试、浏览器测试和构建。
2. `npm run build:linux` 构建 Linux 原生程序，再用 `npm run release` 输出 `.local/codesip-release.tar.gz` 与首次部署的私有环境配置。
3. 按工作区私有服务器入口连接服务器，在权限为 700 的临时目录上传发布包、`deploy/install.py` 和环境文件。
4. 执行 `sudo python3 install.py codesip-release.tar.gz codesip.env`。已有环境文件会保留。
5. 校验 CodeSip HTTPS、原游戏健康、独立 SQLite 路径和会话 Cookie。
6. 清理上传用的临时环境文件；保留本地 `.local/first-login.md` 供本人首次设置账号。

`install.py` 依赖 nginx、Python 3.12+ 和可运行 systemd 的 Linux x86_64 主机。Rust 发布包包含静态 musl 可执行文件，服务不再安装 npm 包或依赖 Node.js。运行服务仍限制在 384 MB 内存和 50% 单核 CPU。

## 更新现有服务

已有 CodeSip 服务使用 `deploy/update.py`。此脚本切换 CodeSip 的发布目录、更新 `codesip.service` 的原生启动命令并重启 `codesip`，不会重写 nginx 配置或环境文件。

1. 完成类型、后台、构建与浏览器验证后，先运行 `npm run build:linux`，再执行 `npm run release`，记录输出的 SHA-256。
2. 通过工作区私有服务器入口，将发布包与 `deploy/update.py` 上传到服务器专用临时目录，无需上传凭据。
3. 执行 `sudo python3 update.py codesip-release.tar.gz <SHA-256>`。
4. 脚本验证包校验值、文件范围和 ELF 可执行文件，创建新的发布目录；不安装 Node 依赖。
5. 切换前通过 SQLite 在线备份接口备份并校验数据库，以 CodeSip 用户在备份的私有副本上运行原生程序 `--check-database`。切换后验证本地 API 的 `runtime: rust`、公开 HTTPS、批注表及现有游戏健康状态。若验证失败且表结构兼容，恢复旧发布链接和旧 systemd 单元，再重启 CodeSip。
6. 返回的发布标识、备份文件名和校验值同时保存在新发布目录的 `verification.json`，便于后续核对。

手机端通过既有 HTTPS 地址获取新版阅读器。联网重新打开应用后检查功能；不要通过清除应用数据来更新，以免丢失尚未同步的本机草稿。

## 账号与手机分享

当前使用 CodeSip 账号密码登录，不需要配置微信开放平台。2026-12-03 的清理移除了微信授权实现及原生 SDK；旧客户端的状态查询仍返回未启用，授权提交直接拒绝。历史环境中的 `CODESIP_WECHAT_APP_ID` / `CODESIP_WECHAT_APP_SECRET` 不再读取，可由管理员从私有配置中移除，不能放入发布包。

升级不删除已有数据库表或用户记录；新库不再创建微信绑定表。系统文件打开、导入和分享走独立原生文件桥。Web 更新会移除登录入口，旧 HAP 不会因为网页更新而删除包内 SDK；移除原生依赖需覆盖安装新构建的 HAP，保留应用数据。

## 查看状态与备份

```sh
systemctl status codesip
journalctl -u codesip -n 50 --no-pager
sudo python3 /opt/harmonyos/services/codesip/current/deploy/backup.py
```

备份通过 SQLite 在线备份接口完成，输出到 `/var/backups/codesip`，不会直接复制正在写入的 WAL 数据库。2026-12-20 起已配置 `codesip-backup.timer` 每日定时备份（`03:15:00 UTC`，随机抖动 15 分钟），`backup.py` 会执行 `PRAGMA quick_check` 并保留最近 14 份定时快照（不动升级前的 `codesip-before-*.sqlite`）。

## 回滚

先保留数据库备份，再把 `current` 链接指回 `releases/` 中已验证的旧版本，同时恢复该版本的 `deploy/codesip.service` 到 `/etc/systemd/system/codesip.service`，执行 `systemctl daemon-reload` 后只重启 `codesip`。Rust 与 2026-11-25 的 Node 版本共用原有数据库格式、scrypt 密码、会话和同步令牌；回滚不应恢复旧数据库覆盖新数据。2026-11-25 起，v1 同步的笔记、设备与附件表改为账号联合主键。启动时事务迁移并保留原有行、设备密钥和变更序号，普通文件库、批注与编辑版不受影响。迁移后应使用兼容联合主键的程序回滚；旧程序的单列 `ON CONFLICT` 不兼容新表。更新脚本检测到同步主键已变化时，会保留新发布与现有数据并报告验证错误，避免自动切回不兼容的旧程序；应发布兼容修复，不可直接用备份覆盖发布后的新数据。

## 初始访问

首次设置密钥不在 Git 或文档里发布。部署后使用本机 `.local/first-login.md` 中的值，打开 CodeSip 网页自己设置账号密码。账号建立后首次设置接口关闭。

## 2026-11-25 本地优先阅读

Web `2553ed49d2de` 开始，启动和阅读优先使用本机存档，数据更新由顶部“同步”手动发起；`GET /api/libraries/:id/reader-state` 提供同库批注/编辑版快照。无数据库格式变更。应用外壳更新继续通过头像菜单“检查应用更新”与“重载更新”，不要清除应用数据。发布记录、离线/冲突测试和真机验证限制见 [本地优先与手动同步](local-first-sync-2026-11-25.md)。

Web `4ec4d9f3fc42` 起，普通同步只更新本机已保存的文件，未读文件按需读取；完整保存过的项目继续保持完整。全库下载仍使用“保存离线”。修复 ArkWeb 网络提示误报导致显式读取、批注同步受阻的问题。发布及手机结果见 [真机复测](phone-localfirst-2026-11-25.md)。

## 2026-12-02 阅读空闲活动修复

Web `b3c8d5109aa9` 已上线，取消连续阅读时的定时更新检查，降低旧安装版文件检查频率并移除触屏玻璃折射。鸿蒙 0.1.7 已构建和验证，文件事件通知、前后台处理与随包本地阅读页仍需覆盖安装；当前没有连接设备。排查证据、发布备份与真实耗电验证边界见 [阅读耗电排查](reader-power-2026-12-02.md)。

## 2026-12-03 阅读排版与稳定性更新

Web `836cd8335c9f` 已上线，源码提交 `95f4157`，发布标识 `20261203T044311Z`。本次包含表格与折叠 Markdown 修复、启动视觉调整，以及已验证的账号和文档同步稳定性改进。发布前数据库备份与兼容性检查通过，CodeSip 和同机游戏健康正常；未变更 nginx。

发布校验、备份和手机更新方式见 [阅读排版验收及上线记录](reader-readability-2026-12-03.md#线上发布)。线上更新不替换鸿蒙安装包内的原生桥和本地阅读资源。


## 2026-12-03 阅读助手半屏对话

Web `480e755800f5` 已上线，源码提交 `509ee66`，发布标识 `20261203T054035Z`。阅读时阅读助手使用半屏或悬浮面板，收起成胶囊仍可继续回答；原文阅读位置和聊天草稿保留。数据库备份及发布后校验通过。

手机通过「账号与退出 → 检查应用更新 → 重载更新」获取新版。交互验收、测试范围、发布校验和真机键盘验证边界见 [阅读助手半屏对话](qiqi-reading-sheet-2026-12-03.md)。

## 2026-12-20 ddyu.loc.cc 部署（方向已修正）

`ddyu.loc.cc` 已按 `docs/web-workbench-spec-2026-12-18.md` 改为官方公网控制面：部署 Web 工作台 `dist/workbench`，后端 `CODESIP_DEPLOY_MODE=cloud_control_only`，隐藏阅读、冲突与分享数据面入口；原主网页阅读器仍由 `https://codesip.ddyu.online` 提供。发布标识 `20261220T074600Z`，前一个发布 `20261219T181630Z`。

- 发布包：`scripts/package-release.py` 同时打包 `dist/web` 与 `dist/workbench`；发布包 SHA-256 `2ff1f45882d1b7d9a5861bd18444372becb6b06037dc249c0e9d1e1c51390839`。`deploy/update.py` 升级前数据库备份为 `/var/backups/codesip/codesip-before-20261220T074600Z.sqlite`，原生数据库校验通过；游戏健康检查前后均为 200。
- 后续构建约定：`npm run build` 在非 `store` 模式下会同时构建 `dist/web`、`dist/workbench`、`dist/server` 与 Obsidian 插件；`scripts/package-release.py` 打包前会校验 `dist/web/index.html` 和 `dist/workbench/index.html` 均已生成。
- 环境：`/etc/codesip/codesip.env` 修改前备份为 `/root/codesip.env.bak-20261220T074616Z`；设置 `CODESIP_PUBLIC_URL=https://codesip.ddyu.online`、`CODESIP_ALLOWED_ORIGINS=https://ddyu.loc.cc,https://codesip-local.invalid`、`CODESIP_DEPLOY_MODE=cloud_control_only`、`CODESIP_STATIC_DIR=dist/workbench`。
- nginx：`/etc/nginx/sites-available/codesip` 修改前备份为 `/root/codesip-nginx.bak-20261220T074616Z`；`ddyu.loc.cc` 反向代理到 `127.0.0.1:4318`（由后端返回工作台静态产物）；`codesip.ddyu.online` 直接由 nginx 提供 `current/dist/web` 静态文件并仅将 `/api/` 代理到后端。`www.ddyu.loc.cc` 与 HTTP 继续 301 到 `https://ddyu.loc.cc`。`nginx -t` 通过后 reload。
- 校验：`https://codesip.ddyu.online/api/health`、`https://ddyu.loc.cc/api/health`、`https://jade.ddyu.online/api/health` 均为 200；两个域名的 `/api/v1/system/capabilities` 均返回 `cloud_control_only`，`reader`/`conflicts`/`share` 为 false；`https://ddyu.loc.cc/` 标题为 `CodeSip 工作台`，`https://codesip.ddyu.online/` 标题为 `CodeSip · 饭后溜溜码`。浏览器访问 `https://ddyu.loc.cc/overview` 导航仅显示概览、设备、AI 中枢、设置，无控制台错误。
- 范围：`ddyu.loc.cc` 的工作台仍是演示数据原型，未接入真实数据面与账号登录；不要把真实笔记数据当作已托管。`CODESIP_DEPLOY_MODE` 目前只控制能力接口与前端入口显隐，数据面 API 尚未按模式拦截。

## 2026-12-20 审计修复上线

发布标识 `20261220T081651Z`（前一个发布 `20261220T074600Z`），发布包 SHA-256 `6278804efcbd00d366f8e3b8d3810ed3161df4b30dadb12b3b6085217ebedc88`，二进制 SHA-256 `018c96b8a61510f321b094e8c9499c275ee99c6855000e884d5d7065007d527a`。

- `server-rust/src/http.rs`：新增 `page_csp()`，仅在 `CODESIP_STATIC_DIR` 末级目录为 `workbench` 时放行 `script-src 'self' 'wasm-unsafe-eval'`（Argon2id WASM 必需）；主网页阅读器与其他静态目录保持 `script-src 'self'`。
- `deploy/nginx.conf`：在 `codesip.ddyu.online` 的静态托管 `location`（`/`、`/assets/`、`= /widget-sandbox.html`）恢复 `Strict-Transport-Security`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: same-origin`、`X-Frame-Options`（主站 `DENY`，沙箱 `SAMEORIGIN`）、`Content-Security-Policy` 与 `Cache-Control`（`/` 与沙箱 `no-cache`，`/assets/` immutable 一年）。
- `scripts/build.mjs`：非 `store` 构建自动附带构建 `dist/workbench`；`scripts/package-release.py` 打包前校验 `dist/web/index.html` 与 `dist/workbench/index.html` 存在。
- 备份：数据库 `/var/backups/codesip/codesip-before-20261220T081651Z.sqlite`，nginx `/root/codesip-nginx.bak-20261220T081654Z`；`nginx -t` 通过后 reload，升级前后游戏健康均为 200。
- 线上验证：`codesip.ddyu.online/` 与 `/widget-sandbox.html` 安全头和缓存头恢复；`ddyu.loc.cc/` 的 CSP 含 `script-src 'self' 'wasm-unsafe-eval'`；三个 `/api/health` 均 200，`/api/v1/system/capabilities` 仍返回 `cloud_control_only`（`reader`/`conflicts`/`share` 为 false）。

## 2026-12-20 工作台拆包与每日自动备份上线

发布标识 `20261220T092112Z`（前一个发布 `20261220T081651Z`），发布包 SHA-256 `6c5f4db384fbcd6c70f6c91fa2b5a87b918f944a444c3a5f8c838f0861d018c9`，数据库升级前备份 `codesip-before-20261220T092112Z.sqlite`，游戏健康前后均为 200。

- Web 工作台 `Reader` / `Conflicts` / `Share` 路由改为懒加载，首屏 JS 从 `653.95 kB` 降至 `308.56 kB`（gzip `98.94 kB`）。
- 安装并启用 `codesip-backup.service` + `codesip-backup.timer`；手动实跑生成 `codesip-20261220T092115Z.sqlite`（`quick_check=ok`, `pruned=0`），下次定时触发 `Mon 2026-12-21 03:29:20 UTC`。
- 新增开源脱敏模板 `deploy/nginx.example.conf`；详见本机文档 `docs/release-readiness-2026-12-20.md`。

### 历史记录（2026-12-19 首次配置）

工作台域名及其 `www` 子域名最初由静态托管 CNAME 改为指向服务器的 DNS only A 记录；TLS 证书由 certbot 通过 DNS-01 签发，续期凭据单独保存在服务器 root-only 文件中，不复用其他站点的凭据。
