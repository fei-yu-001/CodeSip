import type { CSSProperties } from 'react';

export type CodeSkin = 'obsidian' | 'paper';

export interface WallpaperPreset {
  id: string;
  label: string;
  url: string;
  thumb: string;
}

export interface ThemeSettings {
  wallpaper: string;
  wallpaperLabel?: string;
  blur: number;
  grain: number;
  codeSkin: CodeSkin;
}

export const wallpapers: WallpaperPreset[] = [
  {
    id: 'dawn-lake',
    label: '晨曦湖光',
    url: '/presets/dawn-lake.webp',
    thumb: '/presets/dawn-lake-thumb.webp',
  },
  {
    id: 'sunset-woods',
    label: '落日檀林',
    url: '/presets/sunset-woods.webp',
    thumb: '/presets/sunset-woods-thumb.webp',
  },
  {
    id: 'bamboo-rain',
    label: '竹影茶窗',
    url: '/presets/bamboo-rain.webp',
    thumb: '/presets/bamboo-rain-thumb.webp',
  },
  {
    id: 'snow-moss',
    label: '暮雪青苔',
    url: '/presets/snow-moss.webp',
    thumb: '/presets/snow-moss-thumb.webp',
  },
  {
    id: 'glacier-ripple',
    label: '冰川微澜',
    url: '/presets/glacier-ripple.webp',
    thumb: '/presets/glacier-ripple-thumb.webp',
  },
  {
    id: 'starry-pine',
    label: '星夜松涛',
    url: '/presets/starry-pine.webp',
    thumb: '/presets/starry-pine-thumb.webp',
  },
];

export const defaultTheme: ThemeSettings = {
  wallpaper: wallpapers[0].url,
  wallpaperLabel: wallpapers[0].label,
  blur: 24,
  grain: 0.12,
  codeSkin: 'obsidian',
};

export function labelForWallpaper(theme: ThemeSettings): string {
  const preset = wallpapers.find((item) => item.url === theme.wallpaper);
  if (preset) return preset.label;
  return theme.wallpaperLabel ?? '自定义壁纸';
}

export function themeVars(theme: ThemeSettings): CSSProperties {
  const dark = theme.codeSkin === 'obsidian';
  return {
    '--wallpaper-url': `url("${theme.wallpaper}")`,
    '--wallpaper-blur': `${theme.blur}px`,
    '--paper-grain-opacity': String(theme.grain),
    '--code-bg': dark ? '#1E2229' : '#F1EEE7',
    '--code-header-bg': dark ? '#272C35' : '#E7E2D8',
    '--code-ink': dark ? '#E6E3DC' : '#242321',
    '--code-keyword': dark ? '#D8A3C2' : '#9A4A78',
    '--code-string': dark ? '#A8C7A0' : '#3F7A4E',
    '--code-number': dark ? '#D9B27C' : '#9A6424',
    '--code-comment': dark ? '#7F8794' : '#8A8175',
    '--code-title': dark ? '#8FBFE0' : '#2F6E96',
    '--code-type': dark ? '#E0C58A' : '#7A5A1F',
  } as CSSProperties;
}
