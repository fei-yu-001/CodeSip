export type QiqiDeviceClass = 'compact-phone' | 'phone' | 'tablet' | 'desktop';

export interface QiqiReadingEnvironment {
  viewportWidth: number;
  viewportHeight: number;
  contentWidth: number;
  deviceClass: QiqiDeviceClass;
  orientation: 'portrait' | 'landscape';
  touch: boolean;
  theme: string;
  fontSize: number;
}

export function classifyReadingEnvironment(input: {
  viewportWidth: number;
  viewportHeight: number;
  touch?: boolean;
  theme?: string;
  fontSize?: number;
}): QiqiReadingEnvironment {
  const viewportWidth = Math.max(280, Math.round(input.viewportWidth || 390));
  const viewportHeight = Math.max(320, Math.round(input.viewportHeight || 844));
  const deviceClass: QiqiDeviceClass =
    viewportWidth <= 375
      ? 'compact-phone'
      : viewportWidth <= 600
        ? 'phone'
        : viewportWidth <= 1024
          ? 'tablet'
          : 'desktop';
  const orientation: 'portrait' | 'landscape' =
    viewportWidth >= viewportHeight ? 'landscape' : 'portrait';
  const contentWidth =
    viewportWidth <= 700
      ? Math.max(260, viewportWidth - 40)
      : Math.min(740, Math.max(360, viewportWidth - 96));
  const touch = Boolean(input.touch);
  const theme = (input.theme || 'paper-light').trim() || 'paper-light';
  const fontSize =
    typeof input.fontSize === 'number' && Number.isFinite(input.fontSize)
      ? Math.min(28, Math.max(12, Math.round(input.fontSize)))
      : 16;
  return {
    viewportWidth,
    viewportHeight,
    contentWidth,
    deviceClass,
    orientation,
    touch,
    theme,
    fontSize,
  };
}

export function detectReadingEnvironment(): QiqiReadingEnvironment {
  if (typeof window === 'undefined') {
    return classifyReadingEnvironment({
      viewportWidth: 390,
      viewportHeight: 844,
      touch: true,
      theme: 'paper-light',
      fontSize: 16,
    });
  }
  const viewportWidth = window.innerWidth || 390;
  const viewportHeight = window.innerHeight || 844;
  const touch =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: coarse)').matches
      : viewportWidth <= 768;
  const theme =
    typeof document !== 'undefined'
      ? document.documentElement.dataset.theme || 'paper-light'
      : 'paper-light';
  let fontSize = 16;
  try {
    const raw = window.localStorage.getItem('codesip:font-size');
    const parsed = raw ? Number(raw) : NaN;
    if (Number.isFinite(parsed) && parsed >= 12 && parsed <= 28) fontSize = parsed;
  } catch {
    /* Storage may be unavailable in isolated environments. */
  }
  return classifyReadingEnvironment({
    viewportWidth,
    viewportHeight,
    touch,
    theme,
    fontSize,
  });
}

const deviceLabels: Record<QiqiDeviceClass, string> = {
  'compact-phone': '小屏手机',
  phone: '手机',
  tablet: '平板',
  desktop: '桌面端',
};

const themeLabels: Record<string, string> = {
  'paper-light': '浅色纸感',
  'warm-slate': '深灰夜间',
  'sepia-parchment': '暖黄羊皮纸',
};

export function formatReadingEnvironmentPrompt(env: QiqiReadingEnvironment): string {
  const isMobile = env.deviceClass === 'compact-phone' || env.deviceClass === 'phone';
  const deviceLabel = deviceLabels[env.deviceClass];
  const orientationLabel = env.orientation === 'landscape' ? '横屏' : '竖屏';
  const inputLabel = env.touch ? '触控优先' : '键鼠/触控';
  const themeLabel = themeLabels[env.theme] || env.theme;

  const layoutRules = isMobile
    ? [
        '当前为窄屏手机阅读，排版务必留白呼吸感：',
        '- 小标题 ## 控制在 14 字以内，避免手机折成两三行；',
        '- 每段 2-3 句，关键结论用 **粗体** 领起，不要贴大段文字墙；',
        '- GFM 表格最多 3-4 列、单元格简短（尽量不超过 10 字），长说明放到表格下方；',
        '- 长公式优先用 $$\\begin{aligned}...\\end{aligned}$$ 分行书写，避免横向拖太远；',
        '- codesip-widget 严禁写死宽于屏幕的 px 宽度（如 min-width: 500px）或强行双列并排；使用 .w-grid（手机自动单列、平板/桌面双列）、.w-stats（手机 2x2、大屏 4 列），SVG 写 viewBox="..." 并用 style="width:100%;max-width:300px;margin:0 auto"。',
      ].join('\n')
    : [
        '当前为大屏阅读，但生成的笔记仍需兼顾手机小屏打开时的可读性：',
        '- 保持清晰的段落节奏与留白，避免过长无断点的列表；',
        '- GFM 表格建议不超过 4-5 列，确保手机打开也不至于挤成细条；',
        '- codesip-widget 严禁写死固定大像素宽度，统一复用 .w-grid（大屏双列、手机自动叠单列）和 .w-stats（大屏 4 列、手机 2x2），让不同尺寸设备都自然铺开。',
      ].join('\n');

  const blueprint = [
    '推荐四步结构模板（按内容裁剪）：',
    '1. # 标题 + 1 句直觉导语（先讲清核心画面）；',
    '2. ## 直观拆解 + > [!tip] 核心直觉提示框；',
    '3. ## 互动演示 / 公式与对比表（把关键值放进精简表格）；',
    '4. ## 易错点与总结 + > [!warning] 避坑提示框。',
  ].join('\n');

  return [
    `当前阅读设备环境：${deviceLabel}（${orientationLabel}，视口 ${env.viewportWidth}x${env.viewportHeight}px，有效阅读列宽约 ${env.contentWidth}px，${inputLabel}，主题：${themeLabel}，正文字号 ${env.fontSize}px）。`,
    layoutRules,
    blueprint,
  ].join('\n');
}
