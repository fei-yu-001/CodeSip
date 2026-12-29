import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { IconButton, ToggleButton } from '../web/src/AccessibleButtons.tsx';
import { CodeBlockView } from '../web/src/CodeBlockView.tsx';

test('ToggleButton renders native button type with aria-pressed or aria-expanded', () => {
  const pressedHtml = renderToStaticMarkup(
    createElement(ToggleButton, { pressed: true, className: 'tree-pill active' }, '笔记 (2)'),
  );
  assert.match(pressedHtml, /^<button /);
  assert.match(pressedHtml, /type="button"/);
  assert.match(pressedHtml, /class="a11y-toggle-btn tree-pill active"/);
  assert.match(pressedHtml, /aria-pressed="true"/);
  assert.doesNotMatch(pressedHtml, /aria-expanded=/);

  const expandedHtml = renderToStaticMarkup(
    createElement(
      ToggleButton,
      { expanded: false, 'aria-label': '文件大纲', className: 'icon-button' },
      createElement('svg', { 'aria-hidden': 'true' }),
    ),
  );
  assert.match(expandedHtml, /type="button"/);
  assert.match(expandedHtml, /aria-expanded="false"/);
  assert.match(expandedHtml, /aria-label="文件大纲"/);
  assert.doesNotMatch(expandedHtml, /aria-pressed=/);
});

test('IconButton requires aria-label, marks child icons aria-hidden, and supports toggle states', () => {
  const html = renderToStaticMarkup(
    createElement(
      IconButton,
      { 'aria-label': '全屏沉浸查看', pressed: false, className: 'code-tool-btn' },
      createElement('svg', { className: 'icon-svg' }),
    ),
  );
  assert.match(html, /type="button"/);
  assert.match(html, /class="a11y-icon-btn code-tool-btn"/);
  assert.match(html, /aria-label="全屏沉浸查看"/);
  assert.match(html, /aria-pressed="false"/);
  assert.match(html, /<svg[^>]*aria-hidden="true"/);
});

test('CodeBlockView exposes aria-pressed on compare, wrap, and fullscreen buttons', () => {
  const html = renderToStaticMarkup(
    createElement(CodeBlockView, {
      language: 'ts',
      code: 'const x = 1;\n',
      adjacentImage: 'data:image/png;base64,iVBORw0KGgo=',
    }),
  );
  assert.match(html, /title="网课原图对照模式"[^>]*aria-pressed="false"/);
  assert.match(html, /title="切换为横向滚动"[^>]*aria-pressed="true"/);
  assert.match(html, /aria-label="全屏沉浸查看"[^>]*aria-pressed="false"/);
});

// Compile-time type contract checks (verified by `npm run check` / `tsc --noEmit`)
export function _typeContractChecks() {
  // @ts-expect-error ToggleButton requires pressed or expanded
  createElement(ToggleButton, {}, 'Missing state');

  // @ts-expect-error IconButton requires aria-label
  createElement(IconButton, {}, createElement('svg'));

  // @ts-expect-error IconButton rejects empty string aria-label
  IconButton({ 'aria-label': '' });

  // Valid usages
  createElement(ToggleButton, { pressed: false }, 'OK');
  createElement(ToggleButton, { expanded: true, 'aria-label': 'Open' }, 'OK');
  createElement(IconButton, { 'aria-label': '关闭' }, createElement('svg'));
}
