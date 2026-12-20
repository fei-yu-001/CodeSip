import { cleanupLibraries } from './library-cleanup';
import { test, expect, type Page } from './fixtures';
import { zipSync, strToU8 } from 'fflate';
import { readFile } from 'node:fs/promises';
const origin = 'http://127.0.0.1:4319';
test.use({ serviceWorkers: 'block' });
const graph = (page: Page) => page.getByRole('dialog', { name: '文件知识图谱', exact: true });
test.beforeEach(async ({ page }) => {
  const setup = (await (await page.request.get('/api/status')).json()).needsSetup;
  expect(
    (
      await page.request.post(setup ? '/api/auth/setup' : '/api/auth/login', {
        headers: { origin },
        data: {
          username: 'browser',
          password: 'browser-test-password',
          ...(setup ? { setupToken: 'browser-test-setup-key' } : {}),
        },
      })
    ).ok(),
  ).toBeTruthy();
});
async function fixture(page: Page, extra: Record<string, Uint8Array> = {}) {
  const imported = await page.request.post('/api/import?kind=code&name=graph-fixture', {
    headers: { origin },
    multipart: {
      file: {
        name: 'graph.zip',
        mimeType: 'application/zip',
        buffer: Buffer.from(
          zipSync({
            'README.md': strToU8(
              '# Graph fixture\n\n[Guide](docs/guide.md)\n\n`[fake](src/helper.ts)`',
            ),
            'docs/guide.md': strToU8('# Guide\n\n[[README]]'),
            'src/main.ts': strToU8(
              'import { helper } from "./helper";\nexport const main = helper;',
            ),
            'src/helper.ts': strToU8('export const helper = 1;'),
            ...extra,
          }),
        ),
      },
    },
  });
  expect(imported.ok()).toBeTruthy();
  const id = (await imported.json()).library.id;
  await page.goto(`/#code/${id}?file=README.md`);
  await expect(page.getByRole('heading', { name: 'Graph fixture', exact: true })).toBeVisible();
  const build = await readFile('dist/web/index.html', 'utf8');
  expect(await page.locator('meta[name="codesip-version"]').getAttribute('content')).toBe(
    /name="codesip-version" content="([^"]+)"/.exec(build)![1],
  );
  return id;
}
async function openGraph(page: Page) {
  const entry = page.getByRole('button', { name: '文件知识图谱', exact: true });
  if (!(await entry.isVisible()))
    await page.getByRole('button', { name: '打开目录', exact: true }).click();
  await entry.click();
  await expect(graph(page)).toBeVisible();
}
for (const width of [373, 412, 1440]) {
  test(`directory graph opens files, drills down, searches and remains usable at ${width}`, async ({
    page,
  }, info) => {
    test.skip((width === 1440) !== (info.project.name === 'desktop'));
    await page.setViewportSize({ width, height: 915 });
    await fixture(page);
    let reads = 0;
    page.on('request', (request) => {
      if (/\/file\?/.test(request.url())) reads++;
    });
    await openGraph(page);
    await graph(page).getByRole('button', { name: '展开目录 src', exact: true }).click();
    await expect(
      graph(page).getByRole('button', { name: '打开文件 src/main.ts', exact: true }),
    ).toBeVisible();
    await page.screenshot({ path: `.local/file-graph-20261204/directory-${width}.png` });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
    const bounds = await graph(page).boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width + 1);
    await graph(page).getByRole('button', { name: '返回上级目录', exact: true }).click();
    await graph(page).getByRole('textbox', { name: '搜索图谱文件' }).fill('guide');
    await expect(
      graph(page).getByRole('button', { name: '打开文件 docs/guide.md', exact: true }),
    ).toBeVisible();
    expect(reads).toBe(0);
    await graph(page).getByRole('button', { name: '打开文件 docs/guide.md', exact: true }).click();
    await expect(graph(page)).toHaveCount(0);
    await expect(
      page
        .locator('.reader-panel:not([hidden])')
        .getByRole('heading', { name: 'Guide', exact: true }),
    ).toBeVisible();
    await page.goBack();
    await expect(
      page
        .locator('.reader-panel:not([hidden])')
        .getByRole('heading', { name: 'Graph fixture', exact: true }),
    ).toBeVisible();
  });
}
test('references are opt-in, show only real links, open the related file, and reuse cached files offline', async ({
  page,
  context,
}, info) => {
  await fixture(page);
  await openGraph(page);
  await graph(page).getByRole('button', { name: '文件引用', exact: true }).click();
  await expect(graph(page).getByRole('status')).toContainText('已分析 0 / 4');
  await graph(page).getByRole('button', { name: '分析文件引用', exact: true }).click();
  await expect(graph(page).getByRole('status')).toContainText('已分析 4 / 4');
  await expect(
    graph(page).getByRole('button', { name: '打开文件 docs/guide.md', exact: true }),
  ).toBeVisible();
  await expect(
    graph(page).getByRole('button', { name: '打开文件 src/helper.ts', exact: true }),
  ).toHaveCount(0);
  await expect(graph(page).locator('.graph-node')).toContainText(['互相引用']);
  await page.screenshot({ path: `.local/file-graph-20261204/references-${info.project.name}.png` });
  await graph(page).getByRole('button', { name: '切换为列表', exact: true }).click();
  await graph(page).getByRole('button', { name: '打开文件 docs/guide.md', exact: true }).click();
  await expect(
    page
      .locator('.reader-panel:not([hidden])')
      .getByRole('heading', { name: 'Guide', exact: true }),
  ).toBeVisible();
  await context.setOffline(true);
  await openGraph(page);
  await graph(page).getByRole('button', { name: '文件引用', exact: true }).click();
  await graph(page).getByRole('button', { name: '分析文件引用', exact: true }).click();
  await expect(graph(page).getByRole('status')).toContainText('已分析 4 / 4');
  await graph(page).getByRole('button', { name: '打开文件 README.md', exact: true }).click();
  await expect(
    page
      .locator('.reader-panel:not([hidden])')
      .getByRole('heading', { name: 'Graph fixture', exact: true }),
  ).toBeVisible();
});
test('large projects analyze only one batch and paginate directory nodes', async ({ page }) => {
  const extra = Object.fromEntries(
    Array.from({ length: 70 }, (_, i) => [
      `part-${String(i).padStart(2, '0')}.ts`,
      strToU8('export const value = 1;'),
    ]),
  );
  await fixture(page, extra);
  const reads: string[] = [];
  page.on('request', (request) => {
    if (/\/file\?/.test(request.url())) reads.push(request.url());
  });
  await openGraph(page);
  expect(await graph(page).locator('.graph-node').count()).toBe(32);
  await graph(page).getByRole('button', { name: '下一页', exact: true }).click();
  await expect(graph(page).locator('.graph-footer')).toContainText('2 / 3');
  await graph(page).getByRole('button', { name: '文件引用', exact: true }).click();
  await graph(page).getByRole('button', { name: '分析文件引用', exact: true }).click();
  await expect(graph(page).getByRole('status')).toContainText('已分析 24 / 74');
  expect(reads.length).toBeLessThanOrEqual(24);
  await expect(
    graph(page).getByRole('button', { name: '继续分析引用', exact: true }),
  ).toBeEnabled();
  const before = reads.length;
  await page.waitForTimeout(400);
  expect(reads.length).toBe(before);
});
test('closing the graph cancels its pending read and does not scan the next file', async ({
  page,
}) => {
  const id = await fixture(page);
  let started = false;
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  let reads = 0;
  await page.route(`**/api/libraries/${id}/file?**`, async (route) => {
    reads++;
    started = true;
    await hold;
    await route.continue().catch(() => {});
  });
  try {
    await openGraph(page);
    await graph(page).getByRole('button', { name: '文件引用', exact: true }).click();
    await graph(page).getByRole('button', { name: '分析文件引用', exact: true }).click();
    await expect.poll(() => started).toBe(true);
    await page.keyboard.press('Escape');
    await expect(graph(page)).toHaveCount(0);
    release();
    await page.waitForTimeout(200);
    expect(reads).toBe(1);
    await expect(
      page
        .locator('.reader-panel:not([hidden])')
        .getByRole('heading', { name: 'Graph fixture', exact: true }),
    ).toBeVisible();
  } finally {
    release();
  }
});

cleanupLibraries(test);
