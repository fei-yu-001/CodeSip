import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { defaultTheme, themeVars } from '../workbench/src/theme';

const ROOT = path.resolve(import.meta.dirname, '..');

function hexToRgb(hex: string): [number, number, number] {
  const cleaned = hex.trim().replace(/^#/, '');
  const full =
    cleaned.length === 3
      ? cleaned
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : cleaned;
  assert.match(full, /^[0-9a-fA-F]{6}$/, `expected 6-digit hex color, got: ${hex}`);
  const value = Number.parseInt(full, 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const channel = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(hexToRgb(fgHex));
  const l2 = relativeLuminance(hexToRgb(bgHex));
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function extractCssBlockVars(css: string, selectorSnippet: string): Record<string, string> {
  const escaped = selectorSnippet.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`${escaped}[^{]*\\{([\\s\\S]*?)\\}`, 'm');
  const match = css.match(pattern);
  assert.ok(match, `missing CSS block matching selector: ${selectorSnippet}`);
  const vars: Record<string, string> = {};
  for (const [, name, value] of match[1].matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    vars[name] = value.trim();
  }
  return vars;
}

function assertContrast(
  label: string,
  fg: string | undefined,
  bg: string | undefined,
  minRatio: number,
): void {
  assert.ok(fg, `${label}: missing foreground token`);
  assert.ok(bg, `${label}: missing background token`);
  const ratio = contrastRatio(fg, bg);
  assert.ok(
    ratio >= minRatio,
    `${label}: contrast ${ratio.toFixed(2)}:1 (${fg} on ${bg}) is below WCAG 2.2 AA minimum ${minRatio}:1`,
  );
}

test('web/src/reader-theme.css meets WCAG 2.2 AA contrast across all built-in themes', () => {
  const css = readFileSync(path.join(ROOT, 'web/src/reader-theme.css'), 'utf8');
  const themes: Array<{ name: string; selector: string; hasDarkMdCode: boolean }> = [
    { name: 'paper-light', selector: '[data-theme="paper-light"]', hasDarkMdCode: true },
    { name: 'warm-slate', selector: '[data-theme="warm-slate"]', hasDarkMdCode: true },
    { name: 'sepia-parchment', selector: '[data-theme="sepia-parchment"]', hasDarkMdCode: false },
  ];

  const textTokens = [
    '--text-primary',
    '--text-secondary',
    '--text-muted',
    '--accent-primary',
    '--accent-glacier',
    '--status-ok',
  ];
  const surfaceTokens = ['--bg-canvas', '--bg-surface', '--bg-surface-muted'];
  const codeTokens = [
    '--code-gutter-text',
    '--code-text',
    '--syn-keyword',
    '--syn-type',
    '--syn-string',
    '--syn-number',
    '--syn-func',
    '--syn-comment',
  ];
  const mdCodeTokens = [
    '--md-code-text',
    '--md-code-muted',
    '--md-syn-keyword',
    '--md-syn-type',
    '--md-syn-string',
    '--md-syn-number',
    '--md-syn-func',
    '--md-syn-comment',
  ];

  for (const theme of themes) {
    const vars = extractCssBlockVars(css, theme.selector);

    for (const fgToken of textTokens) {
      for (const bgToken of surfaceTokens) {
        assertContrast(`${theme.name} ${fgToken} on ${bgToken}`, vars[fgToken], vars[bgToken], 4.5);
      }
    }

    assertContrast(
      `${theme.name} --accent-on-primary on --accent-primary`,
      vars['--accent-on-primary'],
      vars['--accent-primary'],
      4.5,
    );

    for (const bgToken of surfaceTokens) {
      assertContrast(
        `${theme.name} --border-control on ${bgToken}`,
        vars['--border-control'],
        vars[bgToken],
        3.0,
      );
    }

    for (const codeToken of codeTokens) {
      assertContrast(
        `${theme.name} ${codeToken} on --code-bg`,
        vars[codeToken],
        vars['--code-bg'],
        4.5,
      );
    }
    assertContrast(
      `${theme.name} --code-gutter-text on --code-header-bg`,
      vars['--code-gutter-text'],
      vars['--code-header-bg'],
      4.5,
    );

    if (theme.hasDarkMdCode) {
      for (const mdToken of mdCodeTokens) {
        assertContrast(
          `${theme.name} ${mdToken} on --md-code-bg`,
          vars[mdToken],
          vars['--md-code-bg'],
          4.5,
        );
      }
      assertContrast(
        `${theme.name} --md-code-muted on --md-code-header`,
        vars['--md-code-muted'],
        vars['--md-code-header'],
        4.5,
      );
    }
  }

  for (const selector of ['.theme-pill-btn.active', '.tree-pill.active', '.code-annotate-btn']) {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rule = css.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\}`, 'm'));
    assert.ok(rule, `missing rule for ${selector}`);
    assert.match(
      rule[1],
      /color:\s*var\(--accent-on-primary\)/,
      `${selector} must use var(--accent-on-primary) instead of hardcoded #fff`,
    );
  }
});

test('web/src/styles.css and web/src/glass.css base tokens meet WCAG 2.2 AA minimums', () => {
  const stylesCss = readFileSync(path.join(ROOT, 'web/src/styles.css'), 'utf8');
  const glassCss = readFileSync(path.join(ROOT, 'web/src/glass.css'), 'utf8');
  const vars = extractCssBlockVars(stylesCss, ':root');

  for (const bgToken of ['--bg', '--panel', '--sidebar']) {
    assertContrast(`web styles --text on ${bgToken}`, vars['--text'], vars[bgToken], 4.5);
    assertContrast(`web styles --muted on ${bgToken}`, vars['--muted'], vars[bgToken], 4.5);
    assertContrast(
      `web styles --border-control on ${bgToken}`,
      vars['--border-control'],
      vars[bgToken],
      3.0,
    );
  }

  const workspaceLabel = glassCss.match(/\.workspace-label\s*\{([\s\S]*?)\}/m);
  assert.ok(workspaceLabel, 'missing .workspace-label rule in web/src/glass.css');
  assert.match(
    workspaceLabel[1],
    /color:\s*var\(--text-muted\b/,
    '.workspace-label must stay bound to --text-muted',
  );
});

test('workbench/src/styles.css and workbench/src/theme.ts meet WCAG 2.2 AA contrast', () => {
  const workbenchCss = readFileSync(path.join(ROOT, 'workbench/src/styles.css'), 'utf8');
  const vars = extractCssBlockVars(workbenchCss, ':root');
  const paperSurfaces = ['--bg-paper-canvas', '--bg-paper-elevated'];

  for (const fgToken of [
    '--ink-primary',
    '--ink-secondary',
    '--ink-tertiary',
    '--accent-glacier',
    '--accent-glacier-strong',
    '--accent-tech-pink',
    '--status-e2ee-ok',
    '--status-gold',
  ]) {
    for (const bgToken of paperSurfaces) {
      assertContrast(`workbench ${fgToken} on ${bgToken}`, vars[fgToken], vars[bgToken], 4.5);
    }
  }

  for (const bgToken of paperSurfaces) {
    assertContrast(
      `workbench --border-control on ${bgToken}`,
      vars['--border-control'],
      vars[bgToken],
      3.0,
    );
  }

  for (const codeToken of [
    '--code-ink',
    '--code-keyword',
    '--code-string',
    '--code-number',
    '--code-comment',
    '--code-title',
    '--code-type',
  ]) {
    assertContrast(
      `workbench root ${codeToken} on --bg-code-obsidian`,
      vars[codeToken],
      vars['--bg-code-obsidian'],
      4.5,
    );
  }

  for (const skin of ['obsidian', 'paper'] as const) {
    const runtimeVars = themeVars({ ...defaultTheme, codeSkin: skin }) as Record<string, string>;
    const bg = runtimeVars['--code-bg'];
    for (const codeToken of [
      '--code-ink',
      '--code-keyword',
      '--code-string',
      '--code-number',
      '--code-comment',
      '--code-title',
      '--code-type',
    ]) {
      assertContrast(`workbench themeVars(${skin}) ${codeToken} on --code-bg`, runtimeVars[codeToken], bg, 4.5);
    }
  }
});
