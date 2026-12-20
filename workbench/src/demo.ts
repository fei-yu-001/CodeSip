export interface NoteBenchmark {
  baseline: string;
  optimized: string;
}

export interface DemoNote {
  id: string;
  title: string;
  folder: string;
  breadcrumb: string[];
  tags: string[];
  updated: string;
  benchmark?: NoteBenchmark;
  body: string;
}

export interface DemoDevice {
  id: string;
  name: string;
  platform: string;
  lastSeen: string;
  active: boolean;
}

export interface DemoProfile {
  id: string;
  name: string;
  provider: string;
  model: string;
  route: string;
  tokens: number;
  quota: number;
}

export interface DemoConflict {
  id: string;
  note: string;
  left: string;
  right: string;
  base: string;
  when: string;
}

export const notes: DemoNote[] = [
  {
    id: 'maixcam-int8',
    title: 'MaixCAM INT8 量化部署',
    folder: 'MaixCAM 开发笔记',
    breadcrumb: ['知识库', '边缘 AI', '量化'],
    tags: ['#EdgeAI', '#RISC-V', '#YOLOv11'],
    updated: '2026-12-18',
    benchmark: {
      baseline: 'FP32 Baseline: 14.8 ms  |  内存 124 MB',
      optimized: 'INT8 Quantized: 3.2 ms (提速 4.6x)  |  内存 32 MB',
    },
    body: `针对 RISC-V 架构边缘硬件的 INT8 模型量化对齐、算子替换与推理延迟优化说明。在端侧算力受限的环境下，INT8 定点量化能大幅缩短推理延迟。

\`\`\`python
# MaixCAM INT8 模型加载与高精度量化推理
from maix import nn, image

model = nn.load("/root/models/yolov11_int8.bin")
img = image.open("test.jpg")

outputs = model.forward(img, quantize=True)
print(f"Inference latency: {outputs.latency_ms:.2f}ms")
\`\`\`

## 校准与算子对齐

- 校准集覆盖室内暖光、逆光与低照度 128 张真实样本，避免端侧激活截断
- 将非对齐 Conv + SiLU 融合为 NPU 友好的定点算子，消除主核回退拷贝
- 输入分辨率锁定 \`320x224\` 并复用零拷贝 DMA 缓冲区，降低帧间抖动

| 阶段 | 耗时 | 内存占用 | 备注 |
| :--- | :--- | :--- | :--- |
| 图像解码与缩放 | 0.9 ms | 8 MB | 复用硬件 ISP 通道 |
| INT8 NPU 推理 | 3.2 ms | 32 MB | 较 FP32 提速 4.6x |
| 后处理 NMS | 0.6 ms | 4 MB | 置信度阈值 0.45，避免过多候选框 |

> 量化后的权重只读下发至端侧存储；笔记正文与代码片段仅在本机内存解锁阅读。
`,
  },
  {
    id: 'ble-proximity-sync',
    title: 'BLE 近场直传协议',
    folder: 'MaixCAM 开发笔记',
    breadcrumb: ['知识库', '同步协议', '近场直传'],
    tags: ['#LAN', '#Sync', '#E2EE'],
    updated: '2026-12-19',
    benchmark: {
      baseline: '公网中继: 640 ms  |  需服务器在线',
      optimized: '局域网直传: 18 ms  |  私有网段零中转',
    },
    body: `阅读器与电脑之间的近场同步先走配对握手，再切换至 **已配对的私有网段** 直传，不经过公网中继。

## 约束

- 只接受私有 IPv4（10/8、172.16/12、192.168/16）
- 配对令牌前缀 \`csl_\`，仅存本机安全存储
- 单次响应不超过 8 MB，超时 30 秒自动中断

\`\`\`ts
const allowed = (host: string) =>
  /^10\\./.test(host) || /^192\\.168\\./.test(host) || /^172\\.(1[6-9]|2\\d|3[01])\\./.test(host);
\`\`\`

## 路径白名单

| 方法 | 路径 | 说明 |
| :--- | :--- | :--- |
| GET | \`/status\` | 配对状态探测 |
| GET | \`/manifest\` | 资料库清单 |
| GET | \`/file?path=\` | 单文件内容 |
| POST | \`/annotations\` | 批注回流 |
| POST | \`/edits\` | 编辑版快照 |

> 批注回流为伴生双链，天然零冲突；编辑版按 \`baseHash\` 快进或另存分支。
`,
  },
  {
    id: 'sqlite-wal-tuning',
    title: 'SQLite WAL 调优',
    folder: 'MaixCAM 开发笔记',
    breadcrumb: ['知识库', '本地存储', 'SQLite'],
    tags: ['#SQLite', '#WAL', '#CAS'],
    updated: '2026-12-20',
    benchmark: {
      baseline: 'DELETE 日志: 41.2 ms  |  读写互斥',
      optimized: 'WAL + NORMAL: 2.4 ms  |  并发零阻塞',
    },
    body: `自部署后端与端侧缓存统一采用 SQLite WAL 模式，配合单用户域 HMAC 确定性块 ID，减少重复写入与 checkpoint 抖动。

\`\`\`sql
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA temp_store = MEMORY;
PRAGMA wal_autocheckpoint = 1000;
\`\`\`

## 备份与校验

- 定时备份使用在线 \`backup\` 接口，不直接复制正在写入的 \`.sqlite\` 文件
- 备份完成后立即执行 \`PRAGMA quick_check\` 确认页完整性
- 滚动保留 14 份定时快照，升级前手动快照单独保留不裁剪
`,
  },
];

export const devices: DemoDevice[] = [
  { id: 'd1', name: '斐哥的手机', platform: 'HarmonyOS NEXT', lastSeen: '刚刚', active: true },
  { id: 'd2', name: '书房电脑', platform: 'Windows · Obsidian 插件', lastSeen: '12 分钟前', active: true },
  { id: 'd3', name: '备用安卓机', platform: 'Android 14', lastSeen: '3 天前', active: false },
];

export const profiles: DemoProfile[] = [
  {
    id: 'p1',
    name: '阅读伴读',
    provider: '自备渠道',
    model: 'chat-default',
    route: '端侧直连 · 不上传正文',
    tokens: 128000,
    quota: 200000,
  },
  {
    id: 'p2',
    name: '代码解释',
    provider: '自备渠道',
    model: 'reasoning-light',
    route: '端侧直连 · 只读上下文',
    tokens: 42000,
    quota: 100000,
  },
];

export const conflicts: DemoConflict[] = [
  {
    id: 'c1',
    note: 'MaixCAM INT8 量化部署',
    when: '今天 09:14',
    base: 'outputs = model.forward(img, quantize=True)',
    left: 'outputs = model.forward(img, quantize=True, calibrate="minmax")',
    right: 'outputs = model.forward(img, quantize=True, threads=2)',
  },
  {
    id: 'c2',
    note: 'BLE 近场直传协议',
    when: '今天 08:40',
    base: '令牌前缀 csl_，只存本机',
    left: '令牌前缀 csl_，只存本机，不进原生配置',
    right: '令牌前缀 csl_，只存本机（24 位随机）',
  },
];

export const pairingCode = '482913';
