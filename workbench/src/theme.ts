import type { CSSProperties } from 'react';

export type CodeSkin = 'obsidian' | 'paper';

export interface ThemeSettings {
  wallpaper: string;
  blur: number;
  grain: number;
  codeSkin: CodeSkin;
}

export const wallpapers = [
  { id: 'reading-desk', label: '晨间书桌', url: '/art/reading-desk.webp' },
  { id: 'notes-study', label: '笔记时光', url: '/art/notes-study.webp' },
  { id: 'code-study', label: '代码小站', url: '/art/code-study.webp' },
];

export const defaultTheme: ThemeSettings = {
  wallpaper: wallpapers[0].url,
  blur: 24,
  grain: 0.12,
  codeSkin: 'obsidian',
};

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
