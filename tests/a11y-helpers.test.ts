import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PageMain } from '../shared/a11y/PageMain.tsx';
import { SkipLink } from '../shared/a11y/SkipLink.tsx';
import { formatDocumentTitle } from '../shared/a11y/useDocumentTitle.ts';

test('formatDocumentTitle joins non-empty parts and falls back when empty', () => {
  assert.equal(
    formatDocumentTitle(['readme.md', 'Demo', 'CodeSip'], 'CodeSip'),
    'readme.md · Demo · CodeSip',
  );
  assert.equal(
    formatDocumentTitle([undefined, '  ', '学习笔记', null, 'CodeSip'], 'CodeSip'),
    '学习笔记 · CodeSip',
  );
  assert.equal(formatDocumentTitle([undefined, '', '   '], 'CodeSip · 默认'), 'CodeSip · 默认');
});

test('SkipLink renders an accessible anchor targeting #main-content by default', () => {
  const html = renderToStaticMarkup(createElement(SkipLink));
  assert.match(html, /<a[^>]*href="#main-content"[^>]*class="skip-link"[^>]*>跳到主要内容<\/a>/);

  const custom = renderToStaticMarkup(
    createElement(SkipLink, {
      targetId: 'custom-main',
      label: 'Skip to main content',
      className: 'extra',
    }),
  );
  assert.match(
    custom,
    /<a[^>]*href="#custom-main"[^>]*class="skip-link extra"[^>]*>Skip to main content<\/a>/,
  );
});

test('PageMain defaults to id="main-content" with tabIndex=-1 and supports scrollable tabIndex=0', () => {
  const defaultHtml = renderToStaticMarkup(
    createElement(PageMain, { className: 'main' }, createElement('h1', null, 'Title')),
  );
  assert.match(defaultHtml, /<main[^>]*id="main-content"[^>]*tabindex="-1"[^>]*class="main"/);

  const scrollableHtml = renderToStaticMarkup(
    createElement(PageMain, { scrollable: true, className: 'canvas' }, 'Content'),
  );
  assert.match(scrollableHtml, /<main[^>]*id="main-content"[^>]*tabindex="0"[^>]*class="canvas"/);
});
