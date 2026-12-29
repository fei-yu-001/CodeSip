import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

interface CssRule {
  selector: string;
  body: string;
}

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/**
 * Lightweight top-level & media-unwrapped CSS rule extractor for static regression assertions.
 */
function parseCssRules(css: string): CssRule[] {
  const cleaned = stripCssComments(css);
  const rules: CssRule[] = [];
  let i = 0;
  const len = cleaned.length;

  function scan(endIdx: number): void {
    while (i < endIdx) {
      while (i < endIdx && /\s/.test(cleaned[i])) i++;
      if (i >= endIdx) break;

      const start = i;
      while (i < endIdx && cleaned[i] !== '{' && cleaned[i] !== ';') i++;
      if (i >= endIdx) break;

      if (cleaned[i] === ';') {
        i++;
        continue;
      }

      const selector = cleaned.slice(start, i).trim();
      i++; // skip '{'
      const bodyStart = i;
      let depth = 1;
      while (i < endIdx && depth > 0) {
        if (cleaned[i] === '{') depth++;
        else if (cleaned[i] === '}') depth--;
        i++;
      }
      const bodyEnd = i - 1;
      const body = cleaned.slice(bodyStart, bodyEnd);

      if (selector.startsWith('@media') || selector.startsWith('@supports')) {
        const saved = i;
        i = bodyStart;
        scan(bodyEnd);
        i = saved;
      } else if (!selector.startsWith('@')) {
        rules.push({ selector, body });
      }
    }
  }

  scan(len);
  return rules;
}

function hexToRelativeLuminance(hex: string): number {
  const clean = hex.trim().replace(/^#/, '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  const linearize = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

function contrastRatio(hexA: string, hexB: string): number {
  const l1 = hexToRelativeLuminance(hexA);
  const l2 = hexToRelativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function worstCaseDualColorContrast(hexOuter: string, hexInner: string): number {
  const l1 = hexToRelativeLuminance(hexOuter);
  const l2 = hexToRelativeLuminance(hexInner);
  const high = Math.max(l1, l2);
  const low = Math.min(l1, l2);
  // Worst-case background luminance L satisfies (L + 0.05)/(low + 0.05) = (high + 0.05)/(L + 0.05)
  return Math.sqrt((high + 0.05) / (low + 0.05));
}

function extractCustomProperty(body: string, prop: string): string | null {
  const escaped = prop.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = body.match(new RegExp(`${escaped}\\s*:\\s*([^;]+);`));
  return match ? match[1].trim() : null;
}

test('dual-color focus tokens are defined across reader themes, glass.css, and workbench with >= 3:1 worst-case contrast', () => {
  const readerTheme = readFileSync('web/src/reader-theme.css', 'utf8');
  const glass = readFileSync('web/src/glass.css', 'utf8');
  const workbench = readFileSync('workbench/src/styles.css', 'utf8');

  const readerRules = parseCssRules(readerTheme);
  const themeSelectors = ['[data-theme="paper-light"]', '[data-theme="warm-slate"]', '[data-theme="sepia-parchment"]'];
  for (const themeSel of themeSelectors) {
    const rule = readerRules.find((r) => r.selector.includes(themeSel));
    assert.ok(rule, `Expected theme block for ${themeSel} in web/src/reader-theme.css`);
    const outer = extractCustomProperty(rule.body, '--focus-ring-outer');
    const inner = extractCustomProperty(rule.body, '--focus-ring-inner');
    assert.ok(outer, `${themeSel} must define --focus-ring-outer`);
    assert.ok(inner, `${themeSel} must define --focus-ring-inner`);
    const worst = worstCaseDualColorContrast(outer, inner);
    assert.ok(
      worst >= 3,
      `${themeSel} dual-color ring (${outer}, ${inner}) worst-case contrast ${worst.toFixed(2)}:1 must be >= 3:1`,
    );
    // Verify high contrast against dark obsidian code backgrounds and warm-slate surfaces
    for (const surface of ['#F8F6F0', '#141518', '#1C1E22', '#EFE6D5', '#1E2229', '#1e242c']) {
      const best = Math.max(contrastRatio(outer, surface), contrastRatio(inner, surface));
      assert.ok(
        best >= 3,
        `${themeSel} dual-color ring contrast ${best.toFixed(2)}:1 against ${surface} must be >= 3:1`,
      );
    }
  }

  for (const [label, css] of [
    ['web/src/glass.css', glass],
    ['workbench/src/styles.css', workbench],
  ] as const) {
    const rootRule = parseCssRules(css).find((r) => r.selector === ':root');
    assert.ok(rootRule, `Expected :root block in ${label}`);
    const outer = extractCustomProperty(rootRule.body, '--focus-ring-outer');
    const inner = extractCustomProperty(rootRule.body, '--focus-ring-inner');
    assert.ok(outer, `${label} :root must define --focus-ring-outer`);
    assert.ok(inner, `${label} :root must define --focus-ring-inner`);
    const worst = worstCaseDualColorContrast(outer, inner);
    assert.ok(
      worst >= 3,
      `${label} dual-color ring (${outer}, ${inner}) worst-case contrast ${worst.toFixed(2)}:1 must be >= 3:1`,
    );
  }
});

test('web/src/styles.css replaces hardcoded #111111 focus rules and uses inset dual-color ring on CodeMirror', () => {
  const styles = readFileSync('web/src/styles.css', 'utf8');
  const rules = parseCssRules(styles);

  for (const rule of rules) {
    if (rule.selector.includes(':focus')) {
      assert.doesNotMatch(
        rule.body,
        /#111111\b/i,
        `Focus rule "${rule.selector}" in web/src/styles.css must not hardcode #111111`,
      );
    }
  }

  const cmFocused = rules.find((r) => r.selector === '.code-reader .cm-editor.cm-focused');
  assert.ok(cmFocused, 'Expected .code-reader .cm-editor.cm-focused rule in web/src/styles.css');
  assert.doesNotMatch(cmFocused.body, /outline\s*:\s*(none|0)\b/i);
  assert.match(cmFocused.body, /outline\s*:\s*2px\s+solid\s+var\(--focus-ring-outer/);
  assert.match(cmFocused.body, /outline-offset\s*:\s*-\d+px/);
  assert.match(cmFocused.body, /box-shadow\s*:\s*inset\b[\s\S]*var\(--focus-ring-inner/);
});

test('workbench/src/styles.css defines global :focus-visible rules, slider ring, palette-input:focus-within, and preserves primary-button shadow', () => {
  const styles = readFileSync('workbench/src/styles.css', 'utf8');
  const rules = parseCssRules(styles);

  const globalFocus = rules.find(
    (r) =>
      r.selector.includes('button:focus-visible') &&
      r.selector.includes('a:focus-visible') &&
      r.selector.includes('input:focus-visible') &&
      r.selector.includes('select:focus-visible') &&
      r.selector.includes('textarea:focus-visible') &&
      r.selector.includes('summary:focus-visible') &&
      r.selector.includes('[tabindex]:focus-visible'),
  );
  assert.ok(globalFocus, 'Expected global :focus-visible rule covering all interactive elements in workbench/src/styles.css');
  assert.match(globalFocus.body, /outline\s*:\s*2px\s+solid\s+var\(--focus-ring-outer/);
  assert.match(globalFocus.body, /box-shadow\s*:[\s\S]*var\(--focus-ring-inner/);

  const sliderFocus = rules.find((r) => r.selector === ".slider-row input[type='range']:focus-visible");
  assert.ok(sliderFocus, "Expected .slider-row input[type='range']:focus-visible rule in workbench/src/styles.css");
  assert.match(sliderFocus.body, /outline\s*:\s*2px\s+solid\s+var\(--focus-ring-outer/);
  assert.match(sliderFocus.body, /box-shadow\s*:[\s\S]*var\(--focus-ring-inner/);

  const paletteFocus = rules.find((r) => r.selector === '.palette-input:focus-within');
  assert.ok(paletteFocus, 'Expected .palette-input:focus-within rule in workbench/src/styles.css');
  assert.match(paletteFocus.body, /outline\s*:\s*2px\s+solid\s+var\(--focus-ring-outer/);
  assert.match(paletteFocus.body, /outline-offset\s*:\s*-\d+px/);
  assert.match(paletteFocus.body, /box-shadow\s*:\s*inset\b[\s\S]*var\(--focus-ring-inner/);

  const primaryFocus = rules.find((r) => r.selector === '.primary-button:focus-visible');
  assert.ok(primaryFocus, 'Expected .primary-button:focus-visible rule to preserve base shadow');
  assert.match(primaryFocus.body, /var\(--focus-ring-inner\)/);
  assert.match(primaryFocus.body, /rgba\(63,\s*120,\s*160,\s*0\.24\)/);
});

test('web/src/wallpaper.css and web/src/glass.css define dual-color focus rings and preserve button shadows', () => {
  const wallpaperRules = parseCssRules(readFileSync('web/src/wallpaper.css', 'utf8'));
  const wpSliderFocus = wallpaperRules.find(
    (r) => r.selector === ".wp-slider-row input[type='range']:focus-visible",
  );
  assert.ok(wpSliderFocus, "Expected .wp-slider-row input[type='range']:focus-visible in web/src/wallpaper.css");
  assert.match(wpSliderFocus.body, /outline\s*:\s*2px\s+solid\s+var\(--focus-ring-outer/);
  assert.match(wpSliderFocus.body, /box-shadow\s*:[\s\S]*var\(--focus-ring-inner/);

  const glassRules = parseCssRules(readFileSync('web/src/glass.css', 'utf8'));
  const primaryFocus = glassRules.find((r) => r.selector === '.button.primary:focus-visible');
  assert.ok(primaryFocus, 'Expected .button.primary:focus-visible in web/src/glass.css');
  assert.match(primaryFocus.body, /var\(--focus-ring-inner/);
  assert.match(primaryFocus.body, /0 4px 12px rgba\(0,\s*0,\s*0,\s*0\.12\)/);
});

test('no CSS file in web/src or workbench/src removes outline without a paired :focus-within replacement', () => {
  const cssDirs = ['web/src', 'workbench/src'];
  const violations: string[] = [];

  for (const dir of cssDirs) {
    for (const entry of readdirSync(dir)) {
      if (!entry.endsWith('.css')) continue;
      const filePath = path.join(dir, entry);
      const rules = parseCssRules(readFileSync(filePath, 'utf8'));

      // Collect all container prefixes that define a visible outline on :focus-within
      const focusWithinContainers = new Set<string>();
      for (const rule of rules) {
        for (const sel of rule.selector.split(',').map((s) => s.trim())) {
          if (
            sel.endsWith(':focus-within') &&
            /outline\s*:\s*(?!none\b|0\b)[^;]+;/.test(rule.body)
          ) {
            focusWithinContainers.add(sel.slice(0, -':focus-within'.length).trim());
          }
        }
      }

      for (const rule of rules) {
        if (!/outline\s*:\s*(none|0)\b/i.test(rule.body)) continue;
        const selectors = rule.selector.split(',').map((s) => s.trim());
        for (const sel of selectors) {
          // Allowed ONLY if this selector is a descendant input/textarea of a container
          // that provides a visible :focus-within outline in the same stylesheet.
          const isPairedWithFocusWithin = [...focusWithinContainers].some(
            (container) =>
              sel.startsWith(`${container} `) &&
              /\b(input|textarea)(:focus-visible)?$/.test(sel),
          );
          if (!isPairedWithFocusWithin) {
            violations.push(`${filePath}: "${sel}" removes outline without a visible :focus-within replacement`);
          }
        }
      }
    }
  }

  assert.deepEqual(violations, []);
});
