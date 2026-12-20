import assert from 'node:assert/strict';
import test from 'node:test';
import {
  qiqiMessages,
  saveQiqiConversations,
  loadQiqiConversations,
  streamQiqi,
  type QiqiConfig,
  type QiqiMessage,
} from '../web/src/qiqiChat';
import { qiqiWorkspaceTools } from '../web/src/qiqiWorkspace';
import { streamQiqiCompletion } from '../web/src/qiqiTransport';
import { normalizeNotePath, prepareCreateNote } from '../web/src/qiqiNoteCreation';
import {
  buildWidgetSrcDoc,
  extractWidgetTitle,
  unwrapWidgetCode,
} from '../web/src/interactiveWidgetDoc';
import { repairNoteMarkdown, validateNoteWidgets } from '../web/src/qiqiNoteQuality';
import {
  classifyReadingEnvironment,
  formatReadingEnvironmentPrompt,
} from '../web/src/qiqiViewport';
import type { FileEntry, Manifest } from '../shared/types';
import type { LibraryListing } from '../web/src/data/libraryCatalog';

const config: QiqiConfig = {
  baseUrl: 'https://synthetic.example/v1',
  model: 'vision-reasoner',
  apiKey: 'synthetic-key',
  rememberKey: false,
};

function makeAccess(generationValue = { current: 1 }) {
  const libs: LibraryListing[] = [
    {
      id: 'lib-notes',
      name: '七七自习室',
      kind: 'notes',
      revision: 3,
      updatedAt: '2026-12-17T00:00:00Z',
      fileCount: 2,
      totalBytes: 200,
      localOnly: true,
    },
  ];
  const manifests = new Map<string, Manifest>([
    [
      'lib-notes',
      {
        library: libs[0],
        files: [
          {
            path: 'notes/spring.md',
            hash: 'a'.repeat(64),
            size: 64,
            isText: true,
            mediaType: 'text/markdown',
          },
          {
            path: 'notes/bin.png',
            hash: 'b'.repeat(64),
            size: 128,
            isText: false,
            mediaType: 'image/png',
          },
        ],
      },
    ],
  ]);
  const contents = new Map<string, string>([
    ['lib-notes:notes/spring.md', '# SpringBoot\n核心注解说明\n第三行细节'],
  ]);
  return qiqiWorkspaceTools('u1', {
    libraries: async () => libs,
    manifest: async (id) => manifests.get(id),
    text: async (id, entry: FileEntry) => contents.get(`${id}:${entry.path}`) || '',
    generation: () => generationValue.current,
  });
}

test('workspace tools list libraries, search cross-library, read bounded lines, and enforce generation/abort', async () => {
  const gen = { current: 1 };
  const workspace = makeAccess(gen);
  const controller = new AbortController();

  const listed = JSON.parse(await workspace.listLibraries(controller.signal));
  assert.equal(listed.libraries.length, 1);
  assert.equal(listed.libraries[0].name, '七七自习室');

  const searched = JSON.parse(await workspace.searchLibraries('核心注解', '', 0, controller.signal));
  assert.equal(searched.results.length, 1);
  assert.deepEqual(searched.results[0], {
    libraryId: 'lib-notes',
    libraryName: '七七自习室',
    path: 'notes/spring.md',
    line: 2,
    snippet: '核心注解说明',
  });

  const read = JSON.parse(
    await workspace.readLibraryFile('lib-notes', 'notes/spring.md', 2, 2, controller.signal),
  );
  assert.equal(read.path, 'notes/spring.md');
  assert.equal(read.text, '2: 核心注解说明\n3: 第三行细节');

  gen.current = 2;
  await assert.rejects(workspace.listLibraries(controller.signal), /已结束/);

  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(makeAccess().listLibraries(aborted.signal), { name: 'AbortError' });
});

test('streamQiqiCompletion captures reasoning_content across SSE and JSON responses', async () => {
  const sseChunks = [
    `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: '先想一想' } }] })}\n\n`,
    `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: '，再验证' } }] })}\n\n`,
    `data: ${JSON.stringify({ choices: [{ delta: { content: '结论如下' } }] })}\n\n`,
    'data: [DONE]\n\n',
  ].join('');
  const reasoningTrace: string[] = [];
  const sseResult = await streamQiqiCompletion({
    config,
    messages: [{ role: 'user', content: '你好' }],
    signal: new AbortController().signal,
    onText() {},
    onReasoning: (value) => reasoningTrace.push(value),
    fetcher: async () =>
      new Response(sseChunks, { headers: { 'content-type': 'text/event-stream' } }),
  });
  assert.equal(sseResult.reasoning, '先想一想，再验证');
  assert.deepEqual(reasoningTrace, ['先想一想', '先想一想，再验证']);

  let jsonReasoning = '';
  const jsonResult = await streamQiqiCompletion({
    config,
    messages: [{ role: 'user', content: '你好' }],
    signal: new AbortController().signal,
    onText() {},
    onReasoning: (value) => {
      jsonReasoning = value;
    },
    fetcher: async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: { reasoning_content: '单步思考', content: '最终回答' },
              finish_reason: 'stop',
            },
          ],
        }),
        { headers: { 'content-type': 'application/json' } },
      ),
  });
  assert.equal(jsonReasoning, '单步思考');
  assert.equal(jsonResult.reasoning, '单步思考');
  assert.equal(jsonResult.text, '最终回答');
});

test('homepage agent executes workspace tools, records steps, forwards reasoning, and sends multimodal images', async () => {
  const workspace = makeAccess();
  const steps: string[] = [];
  let reasoningOut = '';
  const sampleImage = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
  const messages: QiqiMessage[] = [
    { id: 'u1', role: 'user', content: '帮我查笔记并看图', images: [sampleImage] },
  ];
  let callIndex = 0;
  const answer = await streamQiqi({
    config,
    messages,
    signal: new AbortController().signal,
    workspace,
    onText() {},
    onReasoning: (value) => {
      reasoningOut = value;
    },
    onStep: (step) => steps.push(step),
    fetcher: async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      callIndex++;
      if (callIndex === 1) {
        const userMessage = body.messages.find((item: any) => item.role === 'user');
        assert.ok(Array.isArray(userMessage.content));
        assert.equal(userMessage.content[1].type, 'image_url');
        assert.equal(userMessage.content[1].image_url.url, sampleImage);
        assert.ok(body.tools.some((tool: any) => tool.function.name === 'search_libraries'));
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  reasoning_content: '需要搜索本地资料库',
                  tool_calls: [
                    {
                      id: 'ws-1',
                      type: 'function',
                      function: {
                        name: 'search_libraries',
                        arguments: JSON.stringify({ query: '核心注解', libraryId: '', offset: 0 }),
                      },
                    },
                  ],
                },
                finish_reason: 'tool_calls',
              },
            ],
          }),
          { headers: { 'content-type': 'application/json' } },
        );
      }
      assert.match(body.messages.at(-1).content, /核心注解说明/);
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: { reasoning_content: '已确认笔记内容', content: '笔记中提到了核心注解说明。' },
              finish_reason: 'stop',
            },
          ],
        }),
        { headers: { 'content-type': 'application/json' } },
      );
    },
  });
  assert.equal(answer, '笔记中提到了核心注解说明。');
  assert.equal(reasoningOut, '需要搜索本地资料库\n\n已确认笔记内容');
  assert.equal(steps.length, 1);
  assert.match(steps[0], /跨库搜索内容/);

  // Only last 2 user turns retain images in qiqiMessages, and saveQiqiConversations strips images.
  const prepared = qiqiMessages([
    { id: 'm1', role: 'user', content: '1', images: [sampleImage] },
    { id: 'a1', role: 'assistant', content: 'r1', status: 'complete' },
    { id: 'm2', role: 'user', content: '2', images: [sampleImage] },
    { id: 'a2', role: 'assistant', content: 'r2', status: 'complete' },
    { id: 'm3', role: 'user', content: '3', images: [sampleImage] },
  ]);
  const userPrepared = prepared.filter((item) => item.role === 'user');
  assert.equal((userPrepared[0] as any).images, undefined);
  assert.deepEqual((userPrepared[1] as any).images, [sampleImage]);
  assert.deepEqual((userPrepared[2] as any).images, [sampleImage]);

  const store = new Map<string, string>();
  const storage = {
    get length() {
      return store.size;
    },
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i] ?? null,
  } satisfies Storage;
  saveQiqiConversations(storage, 'u1', [
    {
      id: 'c1',
      title: '测试',
      updatedAt: 1,
      messages: [
        { id: 'u1', role: 'user', content: '看图', images: [sampleImage] },
        { id: 'a1', role: 'assistant', content: '好了', reasoning: '思考', steps: ['步骤1'], status: 'complete' },
      ],
    },
  ]);
  const loaded = loadQiqiConversations(storage, 'u1');
  assert.equal(loaded[0].messages[0].images, undefined);
  assert.equal(loaded[0].messages[1].reasoning, '思考');
  assert.deepEqual(loaded[0].messages[1].steps, ['步骤1']);
});

test('read-only code context provides current file guidance and skips homepage library fallback', async () => {
  const answer = await streamQiqi({
    config,
    messages: [
      {
        id: 'u-code',
        role: 'user',
        content: '能不能编辑这个文件？',
        context: {
          identity: { userId: 'u1', libraryId: 'code-lib', path: 'src/envelope_crypto.py' },
          sourceHash: 'b'.repeat(64),
          editable: false,
          line: 5,
          snippet: '@dataclass(frozen=True)',
        },
      },
    ],
    signal: new AbortController().signal,
    readReference: async () => JSON.stringify({ text: '5: @dataclass(frozen=True)' }),
    project: {
      listFiles: async () => JSON.stringify({ files: ['src/envelope_crypto.py'] }),
      search: async () => JSON.stringify({ matches: [] }),
      readFile: async () => JSON.stringify({ text: '5: @dataclass(frozen=True)' }),
      resolveNoteLinks: async () => JSON.stringify({ outgoing: [], backlinks: [] }),
    },
    onText() {},
    fetcher: async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      const system = body.messages.find((item: any) => item.role === 'system')?.content || '';
      assert.match(system, /"src\/envelope_crypto\.py"/);
      assert.match(system, /只读代码\/源文件/);
      assert.doesNotMatch(system, /用户当前未打开具体文件/);
      assert.ok(body.tools.some((tool: any) => tool.function.name === 'read_reference'));
      assert.ok(!body.tools.some((tool: any) => tool.function.name === 'list_libraries'));
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '这是只读代码文件，暂不支持直接编辑。' }, finish_reason: 'stop' }],
        }),
        { headers: { 'content-type': 'application/json' } },
      );
    },
  });
  assert.equal(answer, '这是只读代码文件，暂不支持直接编辑。');
});

test('folder and library contexts enable project tools without sourceHash and disable document edits', async () => {
  for (const scenario of [
    {
      scope: 'folder' as const,
      path: 'src',
      expectSystem: /"src\/"/,
    },
    {
      scope: 'library' as const,
      path: '',
      libraryName: '七七自习室',
      expectSystem: /"七七自习室"/,
    },
  ]) {
    const answer = await streamQiqi({
      config,
      messages: [
        {
          id: `u-${scenario.scope}`,
          role: 'user',
          content: '总结一下这里面有哪些文件',
          context: {
            identity: { userId: 'u1', libraryId: 'lib-notes', path: scenario.path },
            scope: scenario.scope,
            libraryName: scenario.libraryName,
            line: 1,
            snippet: 'src/a.ts\nsrc/b.ts',
          },
        },
      ],
      signal: new AbortController().signal,
      project: {
        listFiles: async () => JSON.stringify({ files: ['src/a.ts', 'src/b.ts'] }),
        search: async () => JSON.stringify({ matches: [] }),
        readFile: async () => JSON.stringify({ text: '1: const ok = true;' }),
        resolveNoteLinks: async () => JSON.stringify({ outgoing: [], backlinks: [] }),
      },
      proposeAnnotation: async () => JSON.stringify({ status: 'awaiting_user_confirmation' }),
      proposeEdit: async () => JSON.stringify({ status: 'should_not_run' }),
      onText() {},
      fetcher: async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        const system = body.messages.find((item: any) => item.role === 'system')?.content || '';
        assert.match(system, scenario.expectSystem);
        assert.doesNotMatch(system, /用户当前未打开具体文件/);
        assert.ok(body.tools.some((tool: any) => tool.function.name === 'list_project_files'));
        assert.ok(body.tools.some((tool: any) => tool.function.name === 'search_project'));
        assert.ok(body.tools.some((tool: any) => tool.function.name === 'read_project_file'));
        assert.ok(body.tools.some((tool: any) => tool.function.name === 'propose_annotation'));
        assert.ok(!body.tools.some((tool: any) => tool.function.name === 'propose_document_edit'));
        assert.ok(!body.tools.some((tool: any) => tool.function.name === 'list_libraries'));
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: '已查阅目录内容。' }, finish_reason: 'stop' }],
          }),
          { headers: { 'content-type': 'application/json' } },
        );
      },
    });
    assert.equal(answer, '已查阅目录内容。');
  }
});

test('propose_create_note tool executes and system prompt includes note creation and widget guidance', async () => {
  const captured: Array<{ libraryId?: string; path: string; content: string; summary: string }> = [];
  let callIndex = 0;
  const answer = await streamQiqi({
    config,
    messages: [{ id: 'u-create', role: 'user', content: '新建一篇三角函数交互笔记' }],
    signal: new AbortController().signal,
    proposeCreateNote: async (note) => {
      captured.push(note);
      return JSON.stringify({
        status: 'awaiting_user_confirmation',
        libraryId: 'lib-notes',
        libraryName: '七七自习室',
        path: note.path,
        overwrites: false,
      });
    },
    onText() {},
    fetcher: async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      callIndex++;
      if (callIndex === 1) {
        const system = body.messages.find((item: any) => item.role === 'system')?.content || '';
        assert.match(system, /propose_create_note/);
        assert.match(system, /KaTeX/);
        assert.match(system, /callout/);
        assert.match(system, /不要在对话回复里重复粘贴整篇笔记正文/);
        assert.match(system, /codesip-widget/);
        assert.match(system, /\.w-card/);
        assert.match(system, /CodeSipWidget\.bindDrag/);
        assert.ok(body.tools.some((tool: any) => tool.function.name === 'propose_create_note'));
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  tool_calls: [
                    {
                      id: 'cn-1',
                      type: 'function',
                      function: {
                        name: 'propose_create_note',
                        arguments: JSON.stringify({
                          libraryId: '',
                          path: '数学/三角函数.md',
                          content:
                            '# 三角函数\n\n```codesip-widget\n<!-- title: 单位圆 -->\n<svg id="s" viewBox="0 0 100 100"></svg><script>CodeSipWidget.bindDrag("#s", function(x,y){});</script>\n```',
                          summary: '新建三角函数互动笔记',
                        }),
                      },
                    },
                  ],
                },
                finish_reason: 'tool_calls',
              },
            ],
          }),
          { headers: { 'content-type': 'application/json' } },
        );
      }
      assert.match(body.messages.at(-1).content, /awaiting_user_confirmation/);
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '已生成新建笔记预览，请确认保存。' }, finish_reason: 'stop' }],
        }),
        { headers: { 'content-type': 'application/json' } },
      );
    },
  });
  assert.equal(answer, '已生成新建笔记预览，请确认保存。');
  assert.equal(captured.length, 1);
  assert.equal(captured[0].path, '数学/三角函数.md');

  assert.equal(normalizeNotePath('三角函数从零学'), '三角函数从零学.md');
  assert.equal(normalizeNotePath('/数学/单位圆.md'), '数学/单位圆.md');
  assert.throws(() => normalizeNotePath('src/index.ts'), /Markdown/);
  assert.throws(() => normalizeNotePath('../escape.md'));
  await assert.rejects(
    () => prepareCreateNote('u1', { path: 'test.md', content: '   ', summary: '空' }),
    /不能为空/,
  );
  await assert.rejects(
    () => prepareCreateNote('u1', { path: 'hack.js', content: 'alert(1)', summary: '非法' }),
    /Markdown/,
  );
});

test('interactiveWidgetDoc unwraps full HTML, keeps strict CSP, adds touch drag shim and micro UI kit', () => {
  const raw = [
    '<!doctype html>',
    '<html lang="zh"><head><meta charset="utf-8"><title>单位圆探索器</title><style>.x{color:red}</style></head>',
    '<body><!-- title: 单位圆联动 --><div class="w-card"><svg id="s"></svg></div><script>window.ok=1;</script></body></html>',
  ].join('\n');

  assert.equal(extractWidgetTitle(raw), '单位圆联动');
  assert.equal(extractWidgetTitle('<title>波形图</title><div></div>'), '波形图');
  assert.equal(extractWidgetTitle('<div>plain</div>'), '交互图解');

  const unwrapped = unwrapWidgetCode(raw);
  assert.ok(!/<!doctype|<\/?html|<\/?head|<\/?body|<meta|<title/i.test(unwrapped));
  assert.match(unwrapped, /<style>\.x\{color:red\}<\/style>/);
  assert.match(unwrapped, /<svg id="s"><\/svg>/);
  assert.match(unwrapped, /window\.ok=1;/);

  const doc = buildWidgetSrcDoc(raw, 'w-1', {
    bg: '#F8F6F0',
    surface: '#FFFEFA',
    surfaceMuted: '#F1EEE7',
    border: '#E3DDD2',
    text: '#242321',
    textMuted: '#63605B',
    accent: '#3D7EA6',
    accentGreen: '#3B9A6D',
    accentPink: '#C96B84',
  });
  assert.match(
    doc,
    /content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:;"/,
  );
  assert.match(doc, /origAdd\.call\(document,\s*'touchstart'/);
  assert.ok(!/document\.addEventListener\('touchstart'/.test(doc));
  assert.match(doc, /window\.CodeSipWidget\s*=/);
  assert.match(doc, /toLocal:\s*toLocal/);
  assert.match(doc, /bindDrag:\s*bindDrag/);
  assert.match(doc, /syncHeight:\s*syncHeight/);
  assert.match(doc, /touch-action:\s*none;/);
  assert.match(doc, /dispatchMouse\(activeTarget, 'mousedown'/);
  assert.match(doc, /dispatchMouse\(activeTarget \|\| e\.target, 'mousemove'/);
  assert.match(doc, /\.w-card\s*\{/);
  assert.match(doc, /\.w-pill\s*\{/);
  assert.match(doc, /\.w-stat\s*\{/);
  assert.match(doc, /codesip-widget-height/);
});

test('qiqiNoteQuality repairs JSON-escaped LaTeX and validates interactive widgets', () => {
  const broken = [
    '# 公式',
    '行内 $\x09heta + \x08eta = \x0crac{1}{2}$ 以及 $\x0dight)$',
    '$$',
    '\x0crac{\x09an \x09heta}{\x08inom{n}{k}}',
    '$$',
    '正文里的制表符\t保留，代码 `$\x0crac{1}{2}$` 不动。',
  ].join('\n');
  const repaired = repairNoteMarkdown(broken);
  assert.match(repaired, /\$\\theta \+ \\beta = \\frac\{1\}\{2\}\$/);
  assert.match(repaired, /\$\\right\)\$/);
  assert.match(repaired, /\\frac\{\\tan \\theta\}\{\\binom\{n\}\{k\}\}/);
  assert.match(repaired, /正文里的制表符\t保留/);
  assert.match(repaired, /`\$\x0crac\{1\}\{2\}\$`/);

  const staticIssues = validateNoteWidgets(
    '```codesip-widget\n<svg viewBox="0 0 100 100"></svg>\n```',
  );
  assert.ok(staticIssues.some((msg) => /缺少 <script>/.test(msg)));
  assert.ok(staticIssues.some((msg) => /未检测到拖动或控件事件绑定/.test(msg)));

  const badIssues = validateNoteWidgets(
    '```codesip-widget\n<svg viewBox="0 0 100 100"></svg><script src="https://cdn.example/a.js"></script><script>el.addEventListener("click", function(e){return e.offsetX;});</script>\n```',
  );
  assert.ok(badIssues.some((msg) => /外部资源/.test(msg)));
  assert.ok(badIssues.some((msg) => /offsetX\/offsetY/.test(msg)));

  const validIssues = validateNoteWidgets(
    '```codesip-widget\n<!-- title: 单位圆 -->\n<svg id="s" viewBox="0 0 280 280" style="width:100%;max-width:300px"></svg>\n<script>CodeSipWidget.bindDrag("#s", function(x, y) { return x + y; });</script>\n```',
  );
  assert.deepEqual(validIssues, []);

  const wideIssues = validateNoteWidgets(
    '```codesip-widget\n<style>.box{min-width:540px}</style><div class="box"><svg id="s" viewBox="0 0 280 280"></svg></div>\n<script>CodeSipWidget.bindDrag("#s", function(x, y) { return x + y; });</script>\n```',
  );
  assert.ok(wideIssues.some((msg) => /固定大像素宽度/.test(msg)));
});

test('qiqiViewport classifies devices and injects responsive reading environment into system prompt', async () => {
  const compact = classifyReadingEnvironment({
    viewportWidth: 360,
    viewportHeight: 780,
    touch: true,
    theme: 'paper-light',
    fontSize: 16,
  });
  assert.equal(compact.deviceClass, 'compact-phone');
  assert.equal(compact.orientation, 'portrait');
  assert.equal(compact.contentWidth, 320);
  assert.match(formatReadingEnvironmentPrompt(compact), /小屏手机/);
  assert.match(formatReadingEnvironmentPrompt(compact), /360x780px/);
  assert.match(formatReadingEnvironmentPrompt(compact), /14 字以内/);

  const phone = classifyReadingEnvironment({
    viewportWidth: 390,
    viewportHeight: 844,
    touch: true,
    theme: 'warm-slate',
    fontSize: 17,
  });
  assert.equal(phone.deviceClass, 'phone');
  assert.equal(phone.contentWidth, 350);
  assert.match(formatReadingEnvironmentPrompt(phone), /深灰夜间/);

  const tablet = classifyReadingEnvironment({
    viewportWidth: 820,
    viewportHeight: 1180,
    touch: true,
    theme: 'sepia-parchment',
    fontSize: 18,
  });
  assert.equal(tablet.deviceClass, 'tablet');
  assert.equal(tablet.contentWidth, 724);
  assert.match(formatReadingEnvironmentPrompt(tablet), /平板/);
  assert.match(formatReadingEnvironmentPrompt(tablet), /兼顾手机小屏/);

  const desktop = classifyReadingEnvironment({
    viewportWidth: 1440,
    viewportHeight: 900,
    touch: false,
  });
  assert.equal(desktop.deviceClass, 'desktop');
  assert.equal(desktop.orientation, 'landscape');
  assert.equal(desktop.contentWidth, 740);
  assert.match(formatReadingEnvironmentPrompt(desktop), /桌面端/);

  let seenSystem = '';
  const answer = await streamQiqi({
    config,
    environment: phone,
    messages: [{ id: 'u-env', role: 'user', content: '帮我整理三角函数笔记' }],
    signal: new AbortController().signal,
    onText() {},
    fetcher: async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      seenSystem = body.messages.find((item: any) => item.role === 'system')?.content || '';
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '已按手机竖屏排版生成。' }, finish_reason: 'stop' }],
        }),
        { headers: { 'content-type': 'application/json' } },
      );
    },
  });
  assert.equal(answer, '已按手机竖屏排版生成。');
  assert.match(seenSystem, /390x844px/);
  assert.match(seenSystem, /有效阅读列宽约 350px/);
  assert.match(seenSystem, /推荐四步结构模板/);
});

test('propose_create_note self-repairs invalid widget before surfacing preview and repairs LaTeX', async () => {
  const captured: Array<{ content: string }> = [];
  let callIndex = 0;
  const answer = await streamQiqi({
    config,
    messages: [{ id: 'u-repair', role: 'user', content: '新建一篇带单位圆的笔记' }],
    signal: new AbortController().signal,
    proposeCreateNote: async (note) => {
      captured.push({ content: note.content });
      return JSON.stringify({ status: 'awaiting_user_confirmation', path: note.path });
    },
    onText() {},
    fetcher: async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      callIndex++;
      if (callIndex === 1) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  tool_calls: [
                    {
                      id: 'cn-bad',
                      type: 'function',
                      function: {
                        name: 'propose_create_note',
                        arguments: JSON.stringify({
                          libraryId: '',
                          path: '单位圆.md',
                          content: '# 单位圆\n\n```codesip-widget\n<svg viewBox="0 0 100 100"></svg>\n```',
                          summary: '初稿',
                        }),
                      },
                    },
                  ],
                },
                finish_reason: 'tool_calls',
              },
            ],
          }),
          { headers: { 'content-type': 'application/json' } },
        );
      }
      if (callIndex === 2) {
        assert.match(body.messages.at(-1).content, /交互图解质量校验未通过/);
        assert.equal(captured.length, 0);
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  tool_calls: [
                    {
                      id: 'cn-good',
                      type: 'function',
                      function: {
                        name: 'propose_create_note',
                        arguments: JSON.stringify({
                          libraryId: '',
                          path: '单位圆.md',
                          content:
                            '# 单位圆\n\n核心公式 $\x09heta = \x0crac{\\pi}{6}$\n\n```codesip-widget\n<!-- title: 单位圆 -->\n<svg id="s" viewBox="0 0 280 280"></svg>\n<script>CodeSipWidget.bindDrag("#s", function(x,y){});</script>\n```',
                          summary: '修复版',
                        }),
                      },
                    },
                  ],
                },
                finish_reason: 'tool_calls',
              },
            ],
          }),
          { headers: { 'content-type': 'application/json' } },
        );
      }
      assert.match(body.messages.at(-1).content, /awaiting_user_confirmation/);
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '已修复交互图解并生成预览。' }, finish_reason: 'stop' }],
        }),
        { headers: { 'content-type': 'application/json' } },
      );
    },
  });
  assert.equal(answer, '已修复交互图解并生成预览。');
  assert.equal(captured.length, 1);
  assert.match(captured[0].content, /\$\\theta = \\frac\{\\pi\}\{6\}\$/);
});
