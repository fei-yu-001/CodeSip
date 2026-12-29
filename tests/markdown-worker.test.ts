import assert from 'node:assert/strict';
import test from 'node:test';
import type { RootContent } from 'hast';
import { parseMarkdown } from '../web/src/markdown/parse';
import { createMarkdownWorkerHandler } from '../web/src/markdown/workerHandler';
import {
  DEFAULT_IDLE_TIMEOUT_MS,
  MarkdownWorkerClient,
  type MarkdownWorkerLike,
} from '../web/src/markdown/workerClient';
import type {
  MarkdownChunk,
  MarkdownDocument,
  ParseRequest,
  ParseResponse,
} from '../web/src/markdown/types';

function elements(nodes: RootContent[]): Extract<RootContent, { type: 'element' }>[] {
  return nodes.flatMap((node) =>
    node.type === 'element' ? [node, ...elements(node.children)] : [],
  );
}
test('worker parser preserves whole-document references, GFM, wiki links and source lines across chunks', () => {
  const source =
    '# **开始**\n\n[后面的定义][target]\n\n' +
    Array.from({ length: 110 }, (_, i) => `## 章节 ${i}\n\n段落 **强调**。\n\n`).join('') +
    '末尾标题\n--------\n\n| 列一 | 列二 |\n| --- | --- |\n| 值 | 值 |\n\n' +
    '- [x] 已读\n- [ ] 待读\n\n[[目标|别名]] ![[图.png]]\n\n' +
    '```ts\n// # 假标题\nconst x = 1;\n```\n\n[target]: https://example.com/reference\n';
  const parsed = parseMarkdown(source);
  assert.ok(parsed.chunks.length > 1);
  const all = elements(parsed.chunks.flatMap((chunk) => chunk.tree.children));
  assert.equal(
    all.find((el) => el.tagName === 'a')?.properties.href,
    'https://example.com/reference',
  );
  assert.ok(all.some((el) => el.tagName === 'table'));
  assert.equal(
    all.filter((el) => el.tagName === 'input' && el.properties.type === 'checkbox').length,
    2,
  );
  assert.ok(all.some((el) => el.tagName === 'a' && el.properties.href === encodeURI('目标')));
  assert.ok(all.some((el) => el.tagName === 'img' && el.properties.src === encodeURI('图.png')));
  assert.ok(
    all.some((el) => (el.properties.className as string[] | undefined)?.includes('hljs-keyword')),
  );
  assert.equal(parsed.outline.length, 112);
  assert.equal(parsed.outline[0].name, '开始');
  assert.equal(parsed.outline.at(-1)?.name, '末尾标题');
  const lines = source.split('\n');
  for (const heading of parsed.outline) assert.ok(lines[heading.line - 1].includes(heading.name));
  for (let i = 1; i < parsed.chunks.length; i++)
    assert.ok(parsed.chunks[i].startLine >= parsed.chunks[i - 1].endLine);
  // The payload must be safe to clone into a Worker and contains no React/function objects.
  assert.deepEqual(structuredClone(parsed), parsed);
});

test('worker parser keeps imported HTML inert and rejects executable URL protocols', () => {
  const parsed = parseMarkdown(
    '<script>globalThis.unsafe=true</script>\n\n' +
      '[bad](javascript:alert%281%29) ![bad](data:text/html;base64,ZXZpbA==)\n\n' +
      '<img src=x onerror=alert(1)>\n\n[relative](folder/note.md) [email](mailto:reader@example.com)',
  );
  const all = elements(parsed.chunks.flatMap((chunk) => chunk.tree.children));
  assert.ok(!all.some((node) => node.tagName === 'script'));
  assert.ok(!all.some((node) => Object.keys(node.properties).some((key) => /^on/i.test(key))));
  assert.equal(all.find((node) => node.tagName === 'a')?.properties.href ?? '', '');
  assert.equal(all.find((node) => node.tagName === 'img')?.properties.src ?? '', '');
  assert.ok(all.some((node) => node.properties.href === 'folder/note.md'));
  assert.ok(!JSON.stringify(parsed).includes('globalThis.unsafe'));
});

test('safe HTML folds and line breaks render while code examples and technical tokens stay literal', () => {
  const source =
    '# HTML 排版\n\n<details>\n<summary>展开 <strong>说明</strong></summary>\n\n' +
    '## 内部标题\n\n折叠里的 **Markdown**。\n\n| 一 | 二 |\n| --- | --- |\n| 上<br>下 | 内容 |\n\n</details>\n\n' +
    '技术标记 <CR><LF>\n\n```html\n<details><summary>示例代码</summary></details>\n```';
  const parsed = parseMarkdown(source);
  const all = elements(parsed.chunks.flatMap((c) => c.tree.children));
  const fold = all.find((el) => el.tagName === 'details')!;
  assert.ok(fold);
  assert.equal(fold.properties['data-source-line'], 3);
  assert.equal(all.filter((el) => el.tagName === 'details').length, 1);
  assert.ok(elements(fold.children).some((el) => el.tagName === 'strong'));
  assert.ok(elements(fold.children).some((el) => el.tagName === 'table'));
  assert.equal(all.filter((el) => el.tagName === 'br').length, 1);
  assert.ok(JSON.stringify(parsed).includes('<CR><LF>'));
  assert.ok(JSON.stringify(parsed).includes('示例代码'));
  assert.equal(parsed.outline.find((h) => h.name === '内部标题')?.line, 6);
  assert.deepEqual(structuredClone(parsed), parsed);
});

test('frontmatter is omitted and Obsidian callouts retain formatted titles, bodies and fold state', () => {
  const source =
    '---\ntitle: hidden-metadata\ntags: [fixture]\n---\n\n# 正文\n\n' +
    '> [!note]\n> 正常 **内容**。\n\n> [!warning]+ 自定义 **标题**\n> 展开的正文\n\n' +
    '> [!tip]-\n> 折叠的正文\n\n```text\n> [!note] 保留代码示例\n```';
  const parsed = parseMarkdown(source);
  const all = elements(parsed.chunks.flatMap((c) => c.tree.children));
  const callouts = all.filter((el) =>
    (el.properties.className as string[] | undefined)?.includes('markdown-callout'),
  );
  assert.equal(callouts.length, 3);
  assert.equal(callouts[0].tagName, 'aside');
  assert.equal(callouts[0].properties.dataCallout, 'note');
  assert.equal(callouts[1].tagName, 'details');
  assert.equal(callouts[1].properties.open, true);
  assert.ok(!callouts[2].properties.open);
  assert.ok(!JSON.stringify(parsed).includes('hidden-metadata'));
  assert.equal(parsed.outline[0].line, 6);
  assert.equal(all.filter((el) => el.tagName === 'strong').length, 2);
  assert.ok(JSON.stringify(parsed).includes('保留代码示例'));
});

test('inline and display formulas render with local source positions and untrusted TeX cannot create links', () => {
  const source =
    '# 公式\n\n行内 $a \\times b$，代码 `$literal$`。\n\n$$\n\\frac{a}{b}\n$$\n\n' +
    '$\\href{javascript:alert(1)}{危险}$\n\n```text\n$$not math$$\n```';
  const parsed = parseMarkdown(source);
  const all = elements(parsed.chunks.flatMap((c) => c.tree.children));
  const classes = (el: (typeof all)[number]) => el.properties.className as string[] | undefined;
  assert.ok(all.some((el) => classes(el)?.includes('katex')));
  assert.equal(all.filter((el) => classes(el)?.includes('katex-display')).length, 1);
  assert.equal(
    all.find((el) => classes(el)?.includes('markdown-math-block'))?.properties['data-source-line'],
    5,
  );
  assert.ok(!all.some((el) => el.tagName === 'a'));
  assert.ok(JSON.stringify(parsed).includes('$literal$'));
  assert.ok(JSON.stringify(parsed).includes('$$not math$$'));
  assert.deepEqual(structuredClone(parsed), parsed);
});

test('formatted HTML cannot execute scripts, inject styles, load frames or enable form inputs', () => {
  const parsed = parseMarkdown(
    '<details open onclick="alert(1)"><summary>安全标题</summary>\n\n正文\n\n</details>\n\n' +
      '<style>body{display:none}</style>\n<iframe src="https://example.com"></iframe>\n' +
      '<img src="javascript:alert(1)" onerror="alert(1)">\n' +
      '<input type="text" autofocus>\n\n<span style="position:fixed;inset:0" id="location">文字</span>',
  );
  const all = elements(parsed.chunks.flatMap((c) => c.tree.children));
  assert.ok(
    !all.some((el) => ['script', 'style', 'iframe', 'object', 'form'].includes(el.tagName)),
  );
  assert.ok(
    !all.some((el) =>
      Object.keys(el.properties).some((key) => /^on/i.test(key) || key === 'style'),
    ),
  );
  assert.ok(!all.some((el) => el.properties.src === 'javascript:alert(1)'));
  const input = all.find((el) => el.tagName === 'input');
  assert.equal(input?.properties.disabled, true);
  assert.equal(input?.properties.type, 'checkbox');
  assert.ok(!JSON.stringify(parsed).includes('body{display:none}'));
  assert.ok(all.some((el) => el.properties.id === 'user-content-location'));
});

test('Obsidian highlights, comments, image sizes and line breaks preserve code and source lines', () => {
  const source =
    '# Title\n\n第一行\n第二行 ==重点 **加粗**==\n\n' +
    '%% hidden\n\n# hidden heading\n\n**secret** %%\n\n' +
    '## Visible\n\n![[photo.png|240x120]]\n\n' +
    '`==literal== %%code%%`\n\n```ts\nconst example = "%%literal%% ==plain==";\n```\n\n' +
    '\\==escaped==\n\nUnclosed ==marker\n';
  const parsed = parseMarkdown(source);
  const all = elements(parsed.chunks.flatMap((chunk) => chunk.tree.children));
  assert.equal(all.filter((el) => el.tagName === 'mark').length, 1);
  const mark = all.find((el) => el.tagName === 'mark')!;
  assert.ok(elements(mark.children).some((el) => el.tagName === 'strong'));
  assert.ok(all.some((el) => el.tagName === 'br'));
  assert.ok(!JSON.stringify(parsed).includes('secret'));
  assert.deepEqual(
    parsed.outline.map((item) => item.name),
    ['Title', 'Visible'],
  );
  assert.equal(parsed.outline[1].line, source.split('\n').indexOf('## Visible') + 1);
  const image = all.find((el) => el.tagName === 'img')!;
  assert.equal(image.properties.width, 240);
  assert.equal(image.properties.height, 120);
  assert.ok(JSON.stringify(parsed).includes('%%literal%% ==plain=='));
  assert.ok(JSON.stringify(parsed).includes('==literal== %%code%%'));
  assert.ok(JSON.stringify(parsed).includes('Unclosed ==marker'));
});

test('markdown following </details> without a blank line still parses headings, inline code and source lines', () => {
  const source =
    '<details>\n<summary>查看答案</summary>\n\n> 答案：`C`\n\n</details>\n' +
    '#### 第 5 题 【单选题】`超文本传送协议HTTP` · `1.0分`\n\n正文段落。';
  const parsed = parseMarkdown(source);
  const all = elements(parsed.chunks.flatMap((chunk) => chunk.tree.children));
  assert.equal(all.filter((el) => el.tagName === 'details').length, 1);
  const heading = all.find((el) => el.tagName === 'h4');
  assert.ok(heading);
  assert.equal(heading.properties['data-source-line'], 7);
  assert.ok(elements(heading.children).some((el) => el.tagName === 'code'));
  assert.equal(parsed.outline.length, 1);
  assert.equal(parsed.outline[0].line, 7);
  assert.match(parsed.outline[0].name, /第 5 题/);
  assert.deepEqual(structuredClone(parsed), parsed);
});

class FakeWorker implements MarkdownWorkerLike {
  onmessage: ((event: MessageEvent<ParseResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  readonly posted: ParseRequest[] = [];
  terminated = false;
  readonly handler: ReturnType<typeof createMarkdownWorkerHandler>;
  private queued: ParseResponse[] = [];
  private manualDelivery: boolean;

  constructor(
    parse: (text: string) => MarkdownDocument = parseMarkdown,
    options?: { manualDelivery?: boolean },
  ) {
    this.manualDelivery = options?.manualDelivery ?? false;
    this.handler = createMarkdownWorkerHandler((message) => {
      if (this.terminated) return;
      if (this.manualDelivery) {
        this.queued.push(message);
      } else {
        this.deliver(message);
      }
    }, parse);
  }

  postMessage(message: ParseRequest): void {
    this.posted.push(message);
    if (!this.terminated) {
      this.handler(message);
    }
  }

  deliver(message: ParseResponse): void {
    if (this.terminated) return;
    this.onmessage?.({ data: message } as MessageEvent<ParseResponse>);
  }

  flush(filter?: (message: ParseResponse) => boolean): void {
    const remaining: ParseResponse[] = [];
    for (const message of this.queued) {
      if (!filter || filter(message)) {
        this.deliver(message);
      } else {
        remaining.push(message);
      }
    }
    this.queued = remaining;
  }

  emitError(): boolean {
    let prevented = false;
    const event = {
      preventDefault() {
        prevented = true;
      },
    } as ErrorEvent;
    this.onerror?.(event);
    return prevented;
  }

  emitMessageError(): void {
    this.onmessageerror?.({} as MessageEvent);
  }

  terminate(): void {
    this.terminated = true;
  }
}

function createFakeTimers() {
  let nextId = 1;
  const timers = new Map<number, { callback: () => void; ms: number }>();
  return {
    timers,
    setTimeoutFn: (callback: () => void, ms: number) => {
      const id = nextId++;
      timers.set(id, { callback, ms });
      return id as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimeoutFn: (timer: ReturnType<typeof setTimeout>) => {
      timers.delete(timer as unknown as number);
    },
    runAll() {
      for (const [id, entry] of Array.from(timers.entries())) {
        timers.delete(id);
        entry.callback();
      }
    },
  };
}

function makeDoc(label: string, chunkCount: number): MarkdownDocument {
  const chunks: MarkdownChunk[] = Array.from({ length: chunkCount }, (_, i) => ({
    tree: {
      type: 'root',
      children: [{ type: 'text', value: `${label}-chunk-${i}` }],
    },
    startLine: i + 1,
    endLine: i + 1,
  }));
  return {
    outline: [{ name: label, line: 1, level: 1 }],
    chunks,
  };
}

test('switching between multiple documents reuses a single Worker instance and clears buffers', () => {
  const workers: FakeWorker[] = [];
  const fakeTimers = createFakeTimers();
  const client = new MarkdownWorkerClient({
    createWorker: () => {
      const w = new FakeWorker((text) => {
        if (text === 'empty-doc') return { outline: [], chunks: [] };
        return makeDoc(text, 2);
      });
      workers.push(w);
      return w;
    },
    setTimeoutFn: fakeTimers.setTimeoutFn,
    clearTimeoutFn: fakeTimers.clearTimeoutFn,
  });

  const results: Array<{ outline: string[]; chunks: string[]; total?: number }> = [];
  for (const docText of ['doc-a', 'empty-doc', 'doc-b']) {
    const rec: { outline: string[]; chunks: string[]; total?: number } = {
      outline: [],
      chunks: [],
    };
    const handle = client.start(docText, {
      onDocument(outline, total) {
        rec.outline = outline.map((item) => item.name);
        rec.total = total;
      },
      onChunk(chunk) {
        const textNode = chunk.tree.children[0] as { value: string };
        rec.chunks.push(textNode.value);
      },
      onError() {
        assert.fail('unexpected error');
      },
    });
    for (let i = 0; i < (rec.total ?? 0); i++) {
      handle.requestNext();
    }
    results.push(rec);
  }

  assert.equal(workers.length, 1);
  assert.equal(workers[0].terminated, false);
  assert.equal(workers[0].handler.activeStreamCount, 0);
  assert.equal(client.activeCount, 0);
  assert.deepEqual(results, [
    { outline: ['doc-a'], chunks: ['doc-a-chunk-0', 'doc-a-chunk-1'], total: 2 },
    { outline: [], chunks: [], total: 0 },
    { outline: ['doc-b'], chunks: ['doc-b-chunk-0', 'doc-b-chunk-1'], total: 2 },
  ]);
  // Parse requests keep type: 'parse' and monotonic requestId.
  const parseRequests = workers[0].posted.filter((m) => m.type === 'parse');
  assert.deepEqual(
    parseRequests.map((m) => m.requestId),
    [1, 2, 3],
  );
  client.dispose();
});

test('concurrent callers receive only their own requestId chunks without cross-talk', () => {
  const workers: FakeWorker[] = [];
  const fakeTimers = createFakeTimers();
  const client = new MarkdownWorkerClient({
    createWorker: () => {
      const w = new FakeWorker((text) => makeDoc(text, 2), { manualDelivery: true });
      workers.push(w);
      return w;
    },
    setTimeoutFn: fakeTimers.setTimeoutFn,
    clearTimeoutFn: fakeTimers.clearTimeoutFn,
  });

  const left = { outline: [] as string[], chunks: [] as string[], errors: 0 };
  const right = { outline: [] as string[], chunks: [] as string[], errors: 0 };

  const h1 = client.start('left', {
    onDocument(outline) {
      left.outline = outline.map((o) => o.name);
    },
    onChunk(chunk) {
      left.chunks.push((chunk.tree.children[0] as { value: string }).value);
    },
    onError() {
      left.errors++;
    },
  });
  const h2 = client.start('right', {
    onDocument(outline) {
      right.outline = outline.map((o) => o.name);
    },
    onChunk(chunk) {
      right.chunks.push((chunk.tree.children[0] as { value: string }).value);
    },
    onError() {
      right.errors++;
    },
  });

  assert.equal(workers.length, 1);
  assert.equal(workers[0].handler.activeStreamCount, 2);

  // Deliver right document first, then left document (out of order).
  workers[0].flush((m) => m.requestId === h2.requestId);
  workers[0].flush((m) => m.requestId === h1.requestId);

  // Interleave next-chunk requests across both callers.
  h1.requestNext();
  h2.requestNext();
  workers[0].flush((m) => m.requestId === h2.requestId);
  workers[0].flush((m) => m.requestId === h1.requestId);

  h2.requestNext();
  h1.requestNext();
  workers[0].flush();

  assert.deepEqual(left, {
    outline: ['left'],
    chunks: ['left-chunk-0', 'left-chunk-1'],
    errors: 0,
  });
  assert.deepEqual(right, {
    outline: ['right'],
    chunks: ['right-chunk-0', 'right-chunk-1'],
    errors: 0,
  });
  assert.equal(workers[0].handler.activeStreamCount, 0);
  assert.equal(client.activeCount, 0);
  client.dispose();
});

test('cancelling clears worker buffers and drops stale responses', () => {
  const workers: FakeWorker[] = [];
  const fakeTimers = createFakeTimers();
  const client = new MarkdownWorkerClient({
    createWorker: () => {
      const w = new FakeWorker((text) => makeDoc(text, 3), { manualDelivery: true });
      workers.push(w);
      return w;
    },
    setTimeoutFn: fakeTimers.setTimeoutFn,
    clearTimeoutFn: fakeTimers.clearTimeoutFn,
  });

  let staleEvents = 0;
  const first = client.start('first-doc', {
    onDocument() {
      staleEvents++;
    },
    onChunk() {
      staleEvents++;
    },
    onError() {
      staleEvents++;
    },
  });

  assert.equal(workers[0].handler.activeStreamCount, 1);
  // Cancel before queued document response is delivered.
  first.cancel();
  assert.equal(workers[0].handler.activeStreamCount, 0);
  assert.ok(workers[0].posted.some((m) => m.type === 'cancel' && m.requestId === first.requestId));

  // Flushing stale responses from cancelled request must be ignored.
  workers[0].flush();
  assert.equal(staleEvents, 0);

  // Subsequent requestNext on cancelled handle is a no-op.
  const postedCount = workers[0].posted.length;
  first.requestNext();
  assert.equal(workers[0].posted.length, postedCount);
  client.dispose();
});

test('idle timeout terminates the worker after 60s and recreates it on the next parse', () => {
  const workers: FakeWorker[] = [];
  const fakeTimers = createFakeTimers();
  const client = new MarkdownWorkerClient({
    createWorker: () => {
      const w = new FakeWorker((text) => makeDoc(text, 1));
      workers.push(w);
      return w;
    },
    setTimeoutFn: fakeTimers.setTimeoutFn,
    clearTimeoutFn: fakeTimers.clearTimeoutFn,
  });

  const h1 = client.start('note-1', {
    onDocument() {},
    onChunk() {},
    onError() {
      assert.fail('unexpected error');
    },
  });
  // Active request in progress -> no idle timer yet.
  assert.equal(fakeTimers.timers.size, 0);

  h1.requestNext();
  // Completed -> 60s idle timer scheduled.
  assert.equal(fakeTimers.timers.size, 1);
  const [timer] = Array.from(fakeTimers.timers.values());
  assert.equal(timer.ms, DEFAULT_IDLE_TIMEOUT_MS);
  assert.equal(timer.ms, 60_000);

  // Starting a new request before timeout cancels the idle timer and reuses worker #1.
  const h2 = client.start('note-2', {
    onDocument() {},
    onChunk() {},
    onError() {
      assert.fail('unexpected error');
    },
  });
  assert.equal(fakeTimers.timers.size, 0);
  assert.equal(workers.length, 1);
  h2.requestNext();
  assert.equal(fakeTimers.timers.size, 1);

  // Letting the 60s idle timer fire terminates worker #1.
  fakeTimers.runAll();
  assert.equal(workers[0].terminated, true);
  assert.equal(client.hasWorker, false);

  // Next parse transparently spawns worker #2.
  const chunks: string[] = [];
  const h3 = client.start('note-3', {
    onDocument() {},
    onChunk(chunk) {
      chunks.push((chunk.tree.children[0] as { value: string }).value);
    },
    onError() {
      assert.fail('unexpected error');
    },
  });
  h3.requestNext();
  assert.equal(workers.length, 2);
  assert.equal(workers[1].terminated, false);
  assert.deepEqual(chunks, ['note-3-chunk-0']);
  client.dispose();
});

test('worker crash (onerror, onmessageerror, constructor failure) notifies callers and recovers cleanly', () => {
  const workers: FakeWorker[] = [];
  let failConstructor = true;
  const fakeTimers = createFakeTimers();
  const client = new MarkdownWorkerClient({
    createWorker: () => {
      if (failConstructor) {
        failConstructor = false;
        throw new Error('spawn failed');
      }
      const w = new FakeWorker((text) => makeDoc(text, 2), { manualDelivery: true });
      workers.push(w);
      return w;
    },
    setTimeoutFn: fakeTimers.setTimeoutFn,
    clearTimeoutFn: fakeTimers.clearTimeoutFn,
  });

  // 1. Constructor failure marks caller with error and leaves singleton unset.
  let ctorErrors = 0;
  client.start('doc-ctor-fail', {
    onDocument() {},
    onChunk() {},
    onError() {
      ctorErrors++;
    },
  });
  assert.equal(ctorErrors, 1);
  assert.equal(client.hasWorker, false);

  // 2. Worker onerror marks all in-flight callers with error and resets singleton.
  let errA = 0;
  let errB = 0;
  client.start('doc-a', {
    onDocument() {},
    onChunk() {},
    onError() {
      errA++;
    },
  });
  client.start('doc-b', {
    onDocument() {},
    onChunk() {},
    onError() {
      errB++;
    },
  });
  assert.equal(workers.length, 1);
  const prevented = workers[0].emitError();
  assert.equal(prevented, true);
  assert.equal(errA, 1);
  assert.equal(errB, 1);
  assert.equal(workers[0].terminated, true);
  assert.equal(client.hasWorker, false);

  // 3. Subsequent parse spawns a fresh worker and succeeds; onmessageerror also recovers.
  let msgErr = 0;
  client.start('doc-msg-err', {
    onDocument() {},
    onChunk() {},
    onError() {
      msgErr++;
    },
  });
  assert.equal(workers.length, 2);
  workers[1].emitMessageError();
  assert.equal(msgErr, 1);
  assert.equal(workers[1].terminated, true);
  assert.equal(client.hasWorker, false);

  const recovered: string[] = [];
  const h = client.start('recovered', {
    onDocument() {},
    onChunk(chunk) {
      recovered.push((chunk.tree.children[0] as { value: string }).value);
    },
    onError() {
      assert.fail('unexpected error');
    },
  });
  assert.equal(workers.length, 3);
  workers[2].flush();
  h.requestNext();
  h.requestNext();
  workers[2].flush();
  assert.deepEqual(recovered, ['recovered-chunk-0', 'recovered-chunk-1']);
  client.dispose();
});

test('per-request parser exception only errors that request without terminating the shared worker', () => {
  const workers: FakeWorker[] = [];
  const fakeTimers = createFakeTimers();
  const client = new MarkdownWorkerClient({
    createWorker: () => {
      const w = new FakeWorker((text) => {
        if (text === 'bad-secret-note') throw new Error('boom: bad-secret-note');
        return makeDoc(text, 1);
      });
      workers.push(w);
      return w;
    },
    setTimeoutFn: fakeTimers.setTimeoutFn,
    clearTimeoutFn: fakeTimers.clearTimeoutFn,
  });

  let badErrors = 0;
  client.start('bad-secret-note', {
    onDocument() {
      assert.fail('should not deliver document');
    },
    onChunk() {
      assert.fail('should not deliver chunk');
    },
    onError() {
      badErrors++;
    },
  });
  assert.equal(badErrors, 1);
  assert.equal(workers.length, 1);
  assert.equal(workers[0].terminated, false);
  assert.equal(workers[0].handler.activeStreamCount, 0);

  const goodChunks: string[] = [];
  const good = client.start('good-note', {
    onDocument() {},
    onChunk(chunk) {
      goodChunks.push((chunk.tree.children[0] as { value: string }).value);
    },
    onError() {
      assert.fail('unexpected error');
    },
  });
  good.requestNext();
  assert.equal(workers.length, 1);
  assert.deepEqual(goodChunks, ['good-note-chunk-0']);
  client.dispose();
});
