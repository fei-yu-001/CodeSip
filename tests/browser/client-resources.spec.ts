import { test, expect, type Page } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
const origin = 'http://127.0.0.1:4319';
const output = '.local/client-resources-20261203';
const phase = process.env.RESOURCE_AUDIT_PHASE || 'after';
test.use({ serviceWorkers: 'block' });

async function instrument(page: Page) {
  await page.addInitScript(() => {
    const state = {
      workers: 0,
      parses: 0,
      fullGlassScans: 0,
      navigationWrites: 0,
      csp: [] as string[],
    };
    (window as any).__resources = state;
    document.addEventListener('securitypolicyviolation', (event) =>
      state.csp.push(event.violatedDirective),
    );
    const WorkerBase = window.Worker;
    window.Worker = class extends WorkerBase {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        state.workers++;
      }
      postMessage(message: any, options?: any) {
        if (message?.type === 'parse') state.parses++;
        super.postMessage(message, options);
      }
    };
    const query = Document.prototype.querySelectorAll;
    Document.prototype.querySelectorAll = function (this: Document, selector: string) {
      if (
        selector === '.mobile-nav,.sidebar nav' ||
        selector.includes('.search-input,.topbar,.modal')
      )
        state.fullGlassScans++;
      return query.call(this, selector);
    } as typeof query;
    const set = CSSStyleDeclaration.prototype.setProperty;
    CSSStyleDeclaration.prototype.setProperty = function (key, value, priority) {
      if (key.startsWith('--selection-')) state.navigationWrites++;
      return set.call(this, key, value, priority);
    };
  });
}
async function capture(page: Page) {
  return page.evaluate(() => ({
    ...(window as any).__resources,
    js: performance
      .getEntriesByType('resource')
      .filter((entry) => /\/assets\/[^/?]+\.js$/.test(new URL(entry.name, location.href).pathname))
      .map((entry) => ({
        path: new URL(entry.name, location.href).pathname,
        bytes: (entry as PerformanceResourceTiming).decodedBodySize,
      })),
  }));
}
async function record(name: string, value: unknown) {
  await mkdir(output, { recursive: true });
  await writeFile(`${output}/${phase}-${name}.json`, JSON.stringify(value, null, 2) + '\n');
}
async function login(page: Page) {
  const setup = (await (await page.request.get('/api/status')).json()).needsSetup;
  const response = await page.request.post(setup ? '/api/auth/setup' : '/api/auth/login', {
    headers: { origin },
    data: {
      username: 'browser',
      password: 'browser-test-password',
      ...(setup ? { setupToken: 'browser-test-setup-key' } : {}),
    },
  });
  expect(response.ok()).toBeTruthy();
}
for (const width of [373, 412, 1440]) {
  test(`home payload and reading decoration work at ${width}`, async ({ page }, info) => {
    test.skip((width === 1440) !== (info.project.name === 'desktop'));
    await page.setViewportSize({ width, height: 915 });
    await instrument(page);
    await login(page);
    await page.goto('/#notes');
    await expect(page.getByRole('heading', { name: '学习笔记', exact: true })).toBeVisible();
    const version = /name="codesip-version" content="([a-f0-9]+)"/.exec(
      await readFile('dist/web/index.html', 'utf8'),
    )![1];
    await expect(page.locator('meta[name="codesip-version"]')).toHaveAttribute('content', version);
    const home = await capture(page);
    const response = await page.request.post('/api/import/tree?kind=notes&name=resource-fixture', {
      headers: { origin },
      multipart: {
        file: {
          name: 'resource.md',
          mimeType: 'text/markdown',
          buffer: Buffer.from('# 资源测试\n\n' + '正文只读，不需要装饰重新计算。\n\n'.repeat(80)),
        },
      },
    });
    expect(response.ok()).toBeTruthy();
    const id = (await response.json()).library.id;
    try {
      await page.goto(`/#notes/${id}?file=resource.md`);
      await expect(page.locator('.markdown-content')).toHaveAttribute(
        'data-render-complete',
        'true',
      );
      const reading = await capture(page);
      await page.locator('.markdown-content').evaluate(async (root) => {
        // Simulate independent document commits; no application chrome changes.
        for (let i = 0; i < 8; i++) {
          const note = document.createElement('p');
          note.textContent = `合成正文 ${i}`;
          root.append(note);
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
          note.remove();
        }
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      });
      const after = await capture(page);
      await record(`reading-${width}`, {
        version,
        home,
        reading,
        after,
        documentMutationScans: after.fullGlassScans - reading.fullGlassScans,
        documentMutationNavigationWrites: after.navigationWrites - reading.navigationWrites,
      });
      expect(home.workers).toBe(0);
      expect(
        home.js.some((resource: { path: string }) =>
          /ImportDialog|AccountDialog|FileShareDialog|CodeReader|MarkdownReader|qiqiAgent/.test(
            resource.path,
          ),
        ),
      ).toBe(false);
      expect(after.fullGlassScans - reading.fullGlassScans).toBe(0);
      expect(after.navigationWrites - reading.navigationWrites).toBe(0);
    } finally {
      expect(
        (await page.request.delete(`/api/libraries/${id}`, { headers: { origin } })).ok(),
      ).toBeTruthy();
    }
  });
  test(`local parser starts only for a document and keeps offline math at ${width}`, async ({
    page,
    context,
  }, info) => {
    test.skip((width === 1440) !== (info.project.name === 'desktop'));
    await page.setViewportSize({ width, height: 915 });
    await instrument(page);
    const ready = page.waitForResponse((response) =>
      /\/assets\/markdown\.worker-[^/]+\.js$/.test(new URL(response.url()).pathname),
    );
    await page.goto('/local-reader.html');
    await (await ready).finished();
    const empty = await capture(page);
    await page.getByLabel('选择本地文件', { exact: true }).setInputFiles({
      name: 'plain.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('纯文本不需要 Markdown 解析。'),
    });
    await expect(page.locator('.local-source')).toContainText('纯文本不需要 Markdown 解析。');
    const plain = await capture(page);
    // Match a prepared offline shell: every math face must be usable under the
    // isolated page policy, including the small Size4 face formerly inlined.
    await page.evaluate(async () => {
      await Promise.all(
        [...document.fonts]
          .filter((font) => font.family.startsWith('KaTeX'))
          .map((font) => font.load()),
      );
    });
    await context.setOffline(true);
    await page.getByLabel('选择本地文件', { exact: true }).setInputFiles({
      name: 'math.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from(
        '# 离线数学\n\n$$\n\\int_0^1 x^2 dx = \\frac{1}{3}\n$$\n\n$\\mathbb{R} \\subset \\mathcal{S}$',
      ),
    });
    await expect(page.getByRole('heading', { name: '离线数学', exact: true })).toBeVisible();
    await expect(page.locator('.katex')).toHaveCount(2);
    await page.getByRole('button', { name: '查看原文', exact: true }).click();
    await expect(page.locator('.local-source')).toContainText('\\int_0^1');
    const source = await capture(page);
    await record(`local-${width}`, { empty, plain, source });
    expect(empty.workers).toBe(0);
    expect(plain.workers).toBe(0);
    expect(source.workers).toBe(1);
    expect(source.parses).toBe(1);
    expect(source.csp).toEqual([]);
    expect(await page.evaluate(() => document.fonts.check('16px KaTeX_Size4'))).toBe(true);
  });
}

test('built offline shell contains full modern math fonts without duplicate legacy formats', async () => {
  const worker = await readFile('dist/web/sw.js', 'utf8');
  const assets: { url: string; size: number }[] = JSON.parse(
    /const ASSETS=(\[.*?\]);/.exec(worker)![1],
  );
  expect(assets.some((asset) => /\.(ttf|woff)$/.test(asset.url))).toBe(false);
  expect(assets.filter((asset) => /\.woff2$/.test(asset.url)).length).toBe(20);
  for (const module of ['ImportDialog', 'AccountDialog', 'FileShareDialog'])
    expect(assets.some((asset) => asset.url.includes('/assets/' + module + '-'))).toBe(true);
});
