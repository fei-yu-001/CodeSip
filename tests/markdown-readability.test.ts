import assert from 'node:assert/strict';
import test from 'node:test';
import type { RootContent, Element } from 'hast';
import { parseMarkdown } from '../web/src/markdown/parse';
import { readingFixture } from './fixtures/reader-layout';

function elements(nodes: RootContent[]): Element[] {
  return nodes.flatMap((node) =>
    node.type === 'element' ? [node, ...elements(node.children)] : [],
  );
}
function text(node: RootContent): string {
  return node.type === 'text'
    ? node.value
    : 'children' in node
      ? node.children.map(text).join('')
      : '';
}
for (const newline of ['\n', '\r\n']) {
  test(`compact details render Markdown and retain source lines (${JSON.stringify(newline)})`, () => {
    const source = readingFixture.replaceAll('\n', newline);
    const document = parseMarkdown(source);
    const all = elements(document.chunks.flatMap((c) => c.tree.children));
    const heading = all.find((el) => el.tagName === 'h3' && text(el) === '折叠中的标题');
    assert.ok(heading, 'Markdown immediately after summary must render');
    assert.equal(
      heading.properties['data-source-line'],
      source.split(newline).indexOf('### 折叠中的标题') + 1,
    );
    const nested = all.find((el) => el.tagName === 'h4');
    assert.equal(
      nested?.properties['data-source-line'],
      source.split(newline).indexOf('#### 更深一层') + 1,
    );
    assert.ok(all.some((el) => el.tagName === 'strong' && text(el) === '重要结论'));
    assert.ok(
      all.some(
        (el) => el.tagName === 'a' && el.properties.href === 'https://example.com/reference',
      ),
    );
    assert.equal(all.filter((el) => el.tagName === 'details').length, 2);
    assert.equal(all.filter((el) => el.tagName === 'table').length, 3);
    assert.ok(all.some((el) => el.tagName === 'pre' && text(el).includes('**保留标记**')));
    assert.ok(!all.some((el) => ['script', 'style', 'iframe'].includes(el.tagName)));
    assert.ok(!JSON.stringify(document).includes('globalThis.readerUnsafe'));
  });
}

test('fold normalization preserves literal examples, raw HTML and multiline summaries', () => {
  const literal = '<details>\n<summary>示例</summary>\n\n**literal**\n</details>';
  const source =
    '<details open><summary>合并行</summary>\n**正文**\n```html\n' +
    literal +
    '\n```\n</details>\n' +
    '<details>\n<summary>多行\n<strong>标题</strong>\n</summary>\n## 后续标题\n</details>\n\n' +
    '    <details>\n    <summary>缩进代码</summary>\n    **不处理**\n    </details>\n\n' +
    '<pre><code>' +
    literal.replaceAll('<', '&lt;') +
    '</code></pre>\n\n' +
    '<script>\n<details>\n**unsafe**\n</details>\n</script>';
  const document = parseMarkdown(source);
  const all = elements(document.chunks.flatMap((c) => c.tree.children));
  assert.equal(all.filter((el) => el.tagName === 'details').length, 2);
  const examples = all.filter((el) => el.tagName === 'pre').map(text);
  assert.ok(
    examples.some((value) => value === literal + '\n'),
    'fenced HTML must be byte-for-byte literal',
  );
  assert.ok(examples.some((value) => value.includes('**不处理**')));
  assert.ok(all.some((el) => el.tagName === 'strong' && text(el) === '正文'));
  const heading = all.find((el) => el.tagName === 'h2');
  assert.equal(
    heading?.properties['data-source-line'],
    source.split('\n').indexOf('## 后续标题') + 1,
  );
  assert.ok(!JSON.stringify(document).includes('unsafe'));
});

test('large consecutive folds keep all references and source positions without recursive reparsing', () => {
  const source =
    Array.from(
      { length: 120 },
      (_, i) =>
        `<details>\n<summary>第${i}题</summary>\n### 题目${i}\n答案 **重点** [链接][ref]\n</details>`,
    ).join('\n') + '\n\n[ref]: https://example.com/answer';
  const document = parseMarkdown(source);
  const all = elements(document.chunks.flatMap((c) => c.tree.children));
  assert.equal(all.filter((el) => el.tagName === 'details').length, 120);
  assert.equal(all.filter((el) => el.tagName === 'a').length, 120);
  assert.equal(document.outline.length, 120);
  assert.equal(document.outline.at(-1)?.line, 598);
});
