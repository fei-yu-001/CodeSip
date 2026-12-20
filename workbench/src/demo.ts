export interface DemoNote {
  id: string;
  title: string;
  folder: string;
  updated: string;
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
    id: 'sync-protocol',
    title: '局域网同步协议笔记',
    folder: '架构',
    updated: '今天 09:12',
    body: `# 局域网同步协议笔记

阅读器与电脑之间的同步全部走 **已配对的私有网段**，不经过公网。

## 约束

- 只接受私有 IPv4（10/8、172.16/12、192.168/16）
- 配对令牌前缀 \`csl_\`，仅存本机
- 单次响应不超过 8 MB，超时 30 秒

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
    id: 'envelope',
    title: '信封加密与零知识分享',
    folder: '架构',
    updated: '昨天 21:40',
    body: `# 信封加密与零知识分享

数据密钥 \`DEK\` 由随机 256-bit 生成，主口令经 Argon2id 派生 \`KEK\` 封装 \`DEK\`。

\`\`\`text
DEK  -> AES-256-GCM 加密正文块
KEK  -> 封装 DEK（换口令只重封装 DEK）
\`\`\`

分享链接把一次性密钥放在 \`#fragment\` 中，服务端日志永远看不到它。
`,
  },
  {
    id: 'reader-notes',
    title: '阅读排版检查清单',
    folder: '阅读',
    updated: '12-18',
    body: `# 阅读排版检查清单

- 主画布宽度阅读 740px / 双栏 Diff 1080px
- 代码块默认黑曜石 \`#1E2229\`
- 表格外层横向滚动，短字段不折行

1. 检查窄屏断字
2. 检查深浅壁纸对比度
3. 检查断网外链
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
    note: '局域网同步协议笔记',
    when: '今天 09:14',
    base: '令牌前缀 csl_，只存本机',
    left: '令牌前缀 csl_，只存本机，不进原生配置',
    right: '令牌前缀 csl_，只存本机（24 位随机）',
  },
];

export const pairingCode = '482913';
