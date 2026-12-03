import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compactKatexFonts } from '../scripts/client-resources';

test('compact math CSS retains every real font face, style and layout rule', () => {
  const css = readFileSync('node_modules/katex/dist/katex.min.css', 'utf8');
  const compact = compactKatexFonts(css);
  const fontFaces = (value: string) =>
    [...value.matchAll(/@font-face\s*\{[^}]*\}/g)].map((match) => match[0]);
  const original = fontFaces(css),
    modern = fontFaces(compact);
  assert.equal(modern.length, original.length);
  assert.ok(modern.length >= 20);
  for (let i = 0; i < original.length; i++) {
    assert.equal(modern[i].replace(/\bsrc:[^;}]+/, ''), original[i].replace(/\bsrc:[^;}]+/, ''));
    assert.deepEqual(
      [...modern[i].matchAll(/url\(([^)]+)\)/g)].map((m) => m[1]),
      [...original[i].matchAll(/url\(([^)]+\.woff2)\)/g)].map((m) => m[1]),
    );
  }
  assert.equal(
    compact.replace(/@font-face\s*\{[^}]*\}/g, ''),
    css.replace(/@font-face\s*\{[^}]*\}/g, ''),
  );
  assert.doesNotMatch(compact, /\.woff\)|\.ttf\)/);
});
test('missing modern math font fails the build instead of silently breaking formula glyphs', () => {
  assert.throws(() =>
    compactKatexFonts('@font-face{font-family:Math;src:url(math.ttf) format("truetype")}'),
  );
  assert.throws(() => compactKatexFonts('.katex{color:inherit}'));
});
