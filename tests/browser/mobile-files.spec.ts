import { readerControl } from './reader-controls';
import { test, expect, type Page } from './fixtures';
const origin = 'http://127.0.0.1:4319';
async function login(page: Page) {
  await page.goto('/');
  const setup = (await (await page.request.get('/api/status')).json()).needsSetup;
  await page.getByRole('button', { name: '账号与退出', exact: true }).click();
  await page.getByRole('dialog', { name: '当前账号', exact: true })
    .getByRole('button', { name: '连接同步服务器', exact: true })
    .click();
  await page.getByRole('button', { name: '检查服务器地址', exact: true }).click();
  if (setup) {
    await page.getByLabel('账号', { exact: true }).fill('browser');
    await page.getByLabel('密码', { exact: true }).fill('browser-test-password');
    await page.locator('input[name="setupToken"]').fill('browser-test-setup-key');
    await page.getByRole('button', { name: '创建账号', exact: true }).click();
  } else {
    await page.getByLabel('账号', { exact: true }).fill('browser');
    await page.getByLabel('密码', { exact: true }).fill('browser-test-password');
    await page.getByRole('button', { name: '登录并同步', exact: true }).click();
  }
  await expect(page.getByRole('button', { name: '账号与退出', exact: true })).toBeVisible();
}
for (const width of [373, 412, 1440]) {
  test(`local files remain private, sanitized and readable offline at ${width}`, async ({
    page,
    context,
  }, info) => {
    test.skip((width === 1440) !== (info.project.name === 'desktop'));
    await page.setViewportSize({ width, height: 915 });
    const requests: string[] = [];
    page.on('request', (r) => requests.push(r.url()));
    // Web delivery needs the shell's worker asset downloaded first. The HAP
    // serves this same asset from packaged resources even on a cold offline launch.
    const worker = page.waitForResponse((response) =>
      /\/assets\/markdown\.worker-[^/]+\.js$/.test(new URL(response.url()).pathname),
    );
    await page.goto('/local-reader.html');
    await (await worker).finished();
    await context.setOffline(true);
    await page.getByLabel('选择本地文件', { exact: true }).setInputFiles({
      name: '背诵.markdown',
      mimeType: 'text/markdown',
      buffer: Buffer.from(
        '# 本地复习\n\n正文支持 **强调**。\n\n<script>window.__executed=true</script>\n\n![private](https://outside.invalid/track)\n\n[外部链接](https://outside.invalid/go)\n\n<img src=x onerror="window.__executed=true">\n\n<iframe src="https://outside.invalid"></iframe>',
      ),
    });
    await expect(page.getByRole('heading', { name: '本地复习', exact: true })).toBeVisible();
    await expect(page.getByText('原文件只读 · 未上传', { exact: true })).toBeVisible();
    await expect(
      page.locator(
        '.local-content a, .local-content img, .local-content iframe, .local-content script',
      ),
    ).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).__executed)).toBeUndefined();
    expect(requests.some((url) => url.includes('/api/') || url.includes('outside.invalid'))).toBe(
      false,
    );
    await page.getByRole('button', { name: '查看原文', exact: true }).click();
    await expect(page.locator('.local-source')).toContainText(
      '<script>window.__executed=true</script>',
    );
    const content = await page.locator('.local-source').textContent();
    await page.getByRole('button', { name: '增大字号' }).click();
    expect(await page.locator('.local-source').textContent()).toEqual(content);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await page.screenshot({ path: `.local/mobile-files-20261201/local-${width}.png` });
    await context.setOffline(false);
  });
}
test('phone Markdown confines wide content to its own block at large text sizes', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile');
  await page.goto('/local-reader.html');
  const long = 'CodeSipMarkdown'.repeat(12);
  const markdown = [
    '# 关于 Markdown 的一份读书笔记',
    '> 引用与 **强调**，以及行内代码 `' + long + '`。',
    'https://example.invalid/' + long,
    '| 章节 | 标题 | 进度 | 备注 | 链接 |\n|---|---|---|---|---|\n| 1 | 示例 | 已读 | 需要复习 | ' + long + ' |',
    '```ts\nconst label = "' + long + '";\n```',
    '$$\n' + 'x_1+'.repeat(20) + 'x_2\n$$',
    '最后一段。',
  ].join('\n\n');
  await page.getByLabel('选择本地文件').setInputFiles({
    name: '移动端排版.md', mimeType: 'text/markdown', buffer: Buffer.from(markdown),
  });
  const content = page.locator('.local-content');
  await expect(content.locator('table')).toBeVisible();
  await expect(content.locator('.katex-display')).toBeVisible();
  await expect(content.locator('pre')).toContainText(long);
  for (const width of [320, 373, 412]) {
    await page.setViewportSize({ width, height: 710 });
    await page.getByRole('button', { name: '增大字号' }).click();
    await expect.poll(() => content.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    const last = content.getByText('最后一段。');
    await content.evaluate((node) => { node.scrollTop = node.scrollHeight; });
    const area = (await content.boundingBox())!;
    const paragraph = (await last.boundingBox())!;
    expect(paragraph.y).toBeGreaterThanOrEqual(area.y);
    expect(paragraph.y + paragraph.height).toBeLessThanOrEqual(area.y + area.height + 1);
  }
});
test('invalid local files do not leave a previous file enabled for sharing', async ({ page }) => {
  await page.goto('/local-reader.html');
  const input = page.getByLabel('选择本地文件', { exact: true });
  await input.setInputFiles({
    name: '正文.md',
    mimeType: 'text/plain',
    buffer: Buffer.from('# 正文'),
  });
  await expect(page.getByRole('button', { name: '分享文件', exact: true })).toBeVisible();
  await input.setInputFiles({
    name: '恶意.md',
    mimeType: 'text/plain',
    buffer: Buffer.from([0xff, 0xfe]),
  });
  await expect(page.getByRole('alert')).toContainText('UTF-8');
  await expect(page.getByRole('button', { name: '分享文件', exact: true })).toHaveCount(0);
  await input.setInputFiles({
    name: '大文件.md',
    mimeType: 'text/plain',
    buffer: Buffer.alloc(2 * 1024 * 1024 + 1, 65),
  });
  await expect(page.getByRole('alert')).toContainText('2 MB');
});
test('native bridge initial and subsequent delivery replace content; only explicit action stages cloud import', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const state = {
      id: 'native-file-00000001',
      name: '收到.md',
      text: '# 初次收到',
      imports: 0,
      shares: 0,
    };
    (window as any).__incoming = state;
    window.CodeSipFiles = {
      version: () => 1,
      events: () => true,
      snapshot: () =>
        JSON.stringify({
          file: {
            id: state.id,
            name: state.name,
            size: new TextEncoder().encode(state.text).length,
          },
        }),
      read: (id, offset) =>
        id === state.id
          ? btoa(
              String.fromCharCode(
                ...new TextEncoder().encode(state.text).slice(offset, offset + 48 * 1024),
              ),
            )
          : '',
      openLibrary: () => {
        state.imports++;
        return true;
      },
      share: () => {
        state.shares++;
        return true;
      },
      shareStatus: () => '',
      shareText: () => false,
      pendingImport: () => '',
      acknowledgeImport: () => true,
      close: () => true,
    };
  });
  await page.goto('/local-reader.html');
  await expect(page.getByRole('heading', { name: '初次收到', exact: true })).toBeVisible();
  await page.evaluate(() => {
    const s = (window as any).__incoming;
    s.id = 'native-file-00000002';
    s.text = '# 第二份文件';
    window.dispatchEvent(new Event('codesip:files-changed'));
  });
  await expect(page.getByRole('heading', { name: '第二份文件', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: '初次收到', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__incoming.imports)).toBe(0);
  await page.getByRole('button', { name: '分享文件', exact: true }).click();
  expect(await page.evaluate(() => (window as any).__incoming.shares)).toBe(1);
  await page.getByRole('button', { name: '加入资料库', exact: true }).click();
  expect(await page.evaluate(() => (window as any).__incoming.imports)).toBe(1);
});
test('native import waits for confirmation and repeat receipt updates the existing note', async ({
  page,
}) => {
  await login(page);
  const name = `手机接收-${Date.now()}`;
  await page.addInitScript(
    ({ name }) => {
      const state = { id: 'native-file-00000003', text: '# 从手机收到', pending: true };
      (window as any).__incoming = state;
      window.CodeSipFiles = {
        version: () => 1,
        snapshot: () => '{}',
        pendingImport: () =>
          state.pending
            ? JSON.stringify({
                id: state.id,
                name: `${name}.md`,
                size: new TextEncoder().encode(state.text).length,
              })
            : '',
        read: (id, offset) =>
          id === state.id
            ? btoa(
                String.fromCharCode(
                  ...new TextEncoder().encode(state.text).slice(offset, offset + 48 * 1024),
                ),
              )
            : '',
        acknowledgeImport: () => {
          state.pending = false;
          return true;
        },
        openLibrary: () => false,
        share: () => false,
        shareStatus: () => '',
        shareText: () => true,
        close: () => true,
      };
    },
    { name },
  );
  let uploads = 0;
  page.on('request', (req) => {
    if (
      req.method() === 'POST' &&
      new URL(req.url()).pathname === '/api/import/tree' &&
      !new URL(req.url()).searchParams.has('preview')
    )
      uploads++;
  });
  await page.goto('/?native-test=1#notes');
  const modal = page.getByRole('dialog', { name: '导入笔记库' });
  await expect(modal).toBeVisible();
  await expect(modal).toContainText(`${name}.md`);
  expect(uploads).toBe(0);
  const response = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/api/import/tree' && r.request().method() === 'POST',
  );
  await modal.getByLabel('导入目标').selectOption('new');
  await modal.getByRole('button', { name: '导入并开始阅读', exact: true }).click();
  const library = (await (await response).json()).library;
  try {
    await expect(
      page
        .locator('.reader-panel:not([hidden])')
        .getByRole('heading', { name: '从手机收到', exact: true }),
    ).toBeVisible();
    await page.evaluate(() => {
      const s = (window as any).__incoming;
      s.id = 'native-file-00000004';
      s.text = '# 再次收到';
      s.pending = true;
      window.dispatchEvent(new Event('focus'));
    });
    await expect(modal).toBeVisible();
    await expect(modal.getByRole('button', { name: '更新项目', exact: true })).toBeVisible();
    await modal.getByRole('button', { name: '更新项目', exact: true }).click();
    await modal.getByLabel('同名文件处理', { exact: true }).selectOption('overwrite');
    await modal.getByRole('button', { name: '确认覆盖并导入' }).click();
    await expect(
      page
        .locator('.reader-panel:not([hidden])')
        .getByRole('heading', { name: '再次收到', exact: true }),
    ).toBeVisible();
    expect(uploads).toBe(2);
    const listing = await (await page.request.get('/api/libraries')).json();
    expect(listing.libraries.filter((item: { name: string }) => item.name === name)).toHaveLength(
      1,
    );
  } finally {
    await page.request.delete(`/api/libraries/${library.id}`, { headers: { origin } });
  }
});

test('sharing original and edited copies sends distinct bytes and leaves the source unchanged', async ({
  page,
}) => {
  await login(page);
  await page.addInitScript(() => {
    (window as any).__exports = [];
    window.CodeSipFiles = {
      version: () => 1,
      snapshot: () => '{}',
      pendingImport: () => '',
      read: () => '',
      shareText: (raw) => {
        (window as any).__exports.push(JSON.parse(raw));
        return true;
      },
      shareStatus: () => 'shown',
      acknowledgeImport: () => false,
      share: () => false,
      openLibrary: () => false,
      close: () => false,
    };
  });
  const original = Buffer.from('\ufeff# 分享原文\r\n\r\n保留换行。\r\n');
  const response = await page.request.post('/api/import?kind=notes&name=分享隔离用例', {
    headers: { origin },
    multipart: { file: { name: '正文.md', mimeType: 'text/markdown', buffer: original } },
  });
  expect(response.ok()).toBeTruthy();
  const library = (await response.json()).library;
  try {
    await page.goto(`/?native-test=1#notes/${library.id}?file=${encodeURIComponent('正文.md')}`);
    await expect(
      page.locator('.reader-panel:not([hidden])').getByRole('heading', { name: '分享原文' }),
    ).toBeVisible();
    await (await readerControl(page, '分享原文件')).click();
    await page.getByRole('button', { name: '系统分享', exact: true }).click();
    await expect.poll(() => page.evaluate(() => (window as any).__exports.length)).toBe(1);
    const first = await page.evaluate(() => (window as any).__exports[0]);
    expect(Buffer.from(first.data, 'base64')).toEqual(original);
    await page.getByRole('button', { name: '编辑文档', exact: true }).click();
    await page.getByRole('textbox', { name: '文档内容' }).fill('# 我的理解\n\n编辑的内容。');
    await page.getByRole('button', { name: '分享编辑版', exact: true }).click();
    await expect.poll(() => page.evaluate(() => (window as any).__exports.length)).toBe(2);
    const second = await page.evaluate(() => (window as any).__exports[1]);
    expect(second.name).toBe('正文-我的编辑版.md');
    expect(Buffer.from(second.data, 'base64').toString()).toBe('# 我的理解\n\n编辑的内容。');
    const stillOriginal = await page.request.get(
      `/api/libraries/${library.id}/file?path=${encodeURIComponent('正文.md')}`,
    );
    expect(await stillOriginal.body()).toEqual(original);
  } finally {
    await page.request.delete(`/api/libraries/${library.id}`, { headers: { origin } });
  }
});

test('local source preserves a reading anchor through font changes and contains long lines', async ({
  page,
}) => {
  await page.goto('/local-reader.html');
  const source = Array.from(
    { length: 300 },
    (_, i) => `第 ${i} 行：` + '学习内容 '.repeat(30),
  ).join('\n');
  await page
    .getByLabel('选择本地文件', { exact: true })
    .setInputFiles({ name: '背诵.txt', mimeType: 'text/plain', buffer: Buffer.from(source) });
  const viewport = page.locator('.local-content');
  await expect(page.locator('.local-source')).toBeVisible();
  const before = await viewport.evaluate((element) => {
    element.scrollTop = 2600;
    const rect = element.getBoundingClientRect();
    const range = document.caretRangeFromPoint(rect.left + 24, rect.top + 12)!;
    range.setEnd(range.startContainer, range.startOffset + 1);
    (window as any).__localAnchor = range;
    return range.getBoundingClientRect().top;
  });
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: '增大字号' }).click();
  await expect
    .poll(() =>
      page.evaluate(
        (top) => Math.abs((window as any).__localAnchor.getBoundingClientRect().top - top),
        before,
      ),
    )
    .toBeLessThan(3);
  await page.getByRole('button', { name: '自动换行', exact: true }).click();
  expect(
    await page
      .locator('.local-source')
      .evaluate((element) => element.scrollWidth > element.clientWidth),
  ).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await expect(page.locator('.local-source')).toHaveText(source);
});

test('revoking a received file before confirmation keeps the obsolete file out of the import form', async ({
  page,
}) => {
  await login(page);
  await page.addInitScript(() => {
    const a = { id: 'staged-fixture-00001', name: '原选择.md', size: 1 };
    const b = { id: 'staged-fixture-00002', name: '最终选择.md', size: 1 };
    let staged: typeof a | undefined = a;
    window.addEventListener('stage-third-fixture', () => {
      staged = { id: 'staged-fixture-00003', name: '后来选择.md', size: 1 };
      window.dispatchEvent(new Event('codesip:files-changed'));
    });
    window.CodeSipFiles = {
      version: () => 1,
      events: () => true,
      pendingImport: () => (staged ? JSON.stringify(staged) : ''),
      read: (id) => {
        // A new system delivery replaces the old selection as the last chunk returns.
        if (id === a.id) {
          staged = b;
          window.dispatchEvent(new Event('codesip:files-changed'));
        }
        return btoa(id === a.id ? 'A' : 'B');
      },
      acknowledgeImport: (id) => {
        if (id !== staged?.id) return false;
        staged = undefined;
        return true;
      },
      close: () => false,
      share: () => false,
      shareText: () => false,
      shareStatus: () => '',
      openLibrary: () => false,
      snapshot: () => '{}',
    };
  });
  const uploads: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/import/tree')
      uploads.push(request.url());
  });
  await page.goto('/?native-test=1#notes');
  const modal = page.getByRole('dialog', { name: '导入笔记库' });
  await expect(modal).toContainText('最终选择.md');
  await expect(modal).not.toContainText('原选择.md');
  // The old confirmation button must not submit while a replacement is being read.
  await modal.locator('form').evaluate((form) => {
    window.dispatchEvent(new Event('stage-third-fixture'));
    if (!(form instanceof HTMLFormElement)) throw new Error('Expected the import form');
    form.requestSubmit();
  });
  await expect(modal).toContainText('后来选择.md');
  expect(uploads).toEqual([]);
});

test('installed offline shell navigates directly to the packaged browser local reader', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.goto('/local-reader.html');
  await page.getByLabel('选择本地文件', { exact: true }).setInputFiles({
    name: '离线直达.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# 离线直达'),
  });
  await expect(page.getByRole('heading', { name: '离线直达', exact: true })).toBeVisible();
});

test('WeChat sharing in a browser without a file-share API downloads a copy and reports that honestly', async ({
  page,
}) => {
  await login(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => false });
  });
  const bytes = Buffer.from('\ufeff# 分享下载\r\nOriginal bytes\r\n');
  const response = await page.request.post('/api/import?kind=notes&name=分享下载用例', {
    headers: { origin },
    multipart: { file: { name: 'share.md', mimeType: 'text/markdown', buffer: bytes } },
  });
  expect(response.ok()).toBeTruthy();
  const library = (await response.json()).library;
  try {
    await page.goto(`/?native-test=1#notes/${library.id}?file=share.md`);
    await expect(
      page.locator('.reader-panel:not([hidden])').getByRole('heading', { name: '分享下载' }),
    ).toBeVisible();
    await (await readerControl(page, '分享原文件')).click();
    const dialog = page.getByRole('dialog', { name: '分享原文件' });
    const downloading = page.waitForEvent('download');
    await dialog.getByRole('button', { name: '下载原文件' }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toBe('share.md');
    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
    expect(Buffer.concat(chunks)).toEqual(bytes);
    await expect(dialog.getByRole('status')).toHaveText('文件已下载，请在微信中选择该文件发送。');
    const source = await page.request.get(`/api/libraries/${library.id}/file?path=share.md`);
    expect(await source.body()).toEqual(bytes);
  } finally {
    await page.request.delete(`/api/libraries/${library.id}`, { headers: { origin } });
  }
});
