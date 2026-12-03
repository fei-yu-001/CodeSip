import { test, expect, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { readerControl } from './reader-controls';
import { zipSync, strToU8 } from 'fflate';
import { readingFixture } from '../fixtures/reader-layout';
const origin = 'http://127.0.0.1:4319';
let cookies: Awaited<ReturnType<BrowserContext['cookies']>>;
let libraryId: string | undefined;
const phase = process.env.READER_VISUAL_PHASE || 'after';
const screenshots = '.local/reader-polish-20261203';

test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext({ baseURL: origin });
  const setup = (await (await request.get('/api/status')).json()).needsSetup;
  const response = await request.post(setup ? '/api/auth/setup' : '/api/auth/login', {
    headers: { origin },
    data: {
      username: 'browser',
      password: 'browser-test-password',
      ...(setup ? { setupToken: 'browser-test-setup-key' } : {}),
    },
  });
  expect(response.ok()).toBeTruthy();
  cookies = (await request.storageState()).cookies;
  await request.dispose();
});
test.afterEach(async ({ page, context }) => {
  await context.setOffline(false);
  if (libraryId) {
    expect(
      (await page.request.delete(`/api/libraries/${libraryId}`, { headers: { origin } })).ok(),
    ).toBeTruthy();
    libraryId = undefined;
  }
});
async function openDocument(page: Page, context: BrowserContext) {
  await context.addCookies(cookies);
  const response = await page.request.post('/api/import?kind=notes&name=readability-fixture', {
    headers: { origin },
    multipart: {
      file: {
        name: 'reading.zip',
        mimeType: 'application/zip',
        buffer: Buffer.from(zipSync({ 'reading.md': strToU8(readingFixture) })),
      },
    },
  });
  expect(response.ok()).toBeTruthy();
  libraryId = (await response.json()).library.id;
  await page.goto(`/#notes/${libraryId}?file=reading.md`);
  await expect(page.locator('.markdown-content')).toHaveAttribute('data-render-complete', 'true');
  const built = await readFile('dist/web/index.html', 'utf8');
  const version = /name="codesip-version" content="([^"]+)"/.exec(built)?.[1];
  expect(version).toBeTruthy();
  await expect(page.locator('meta[name="codesip-version"]')).toHaveAttribute('content', version!);
}
async function checkCellBounds(table: Locator) {
  const overlaps = await table.evaluate((root) => {
    const problems: string[] = [];
    for (const cell of root.querySelectorAll('th, td')) {
      const bounds = cell.getBoundingClientRect();
      const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        if (!walker.currentNode.textContent?.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(walker.currentNode);
        if (
          [...range.getClientRects()].some(
            (r) => r.left < bounds.left - 1 || r.right > bounds.right + 1,
          )
        ) {
          problems.push(cell.textContent?.slice(0, 25) || 'cell');
          break;
        }
      }
    }
    return problems;
  });
  expect(overlaps, 'every line of text must stay inside its own cell').toEqual([]);
}
for (const width of [373, 412, 1440]) {
  test(`wide tables stay readable at ${width}`, async ({ page, context }, info) => {
    test.skip((width === 1440) !== (info.project.name === 'desktop'));
    await page.setViewportSize({ width, height: 915 });
    await openDocument(page, context);
    const content = page.locator('.markdown-content');
    const table = content.locator('table').first();
    await page.screenshot({ path: `${screenshots}/${phase}-table-${width}.png` });
    await checkCellBounds(table);
    await expect(content.locator('th[colspan="2"]')).toHaveText('分组');
    await expect(content.locator('td[rowspan="2"]')).toHaveText('共同项');
    expect(
      await table
        .locator('th')
        .last()
        .evaluate((el) => getComputedStyle(el).textAlign),
    ).toBe('right');
    const scroll = table.locator('..');
    const dimensions = await scroll.evaluate((el) => ({
      client: el.clientWidth,
      scroll: el.scrollWidth,
    }));
    expect(dimensions.scroll).toBeGreaterThan(dimensions.client);
    await scroll.evaluate((el) => {
      el.scrollLeft = el.scrollWidth;
    });
    await expect(table.locator('th').last()).toBeInViewport();
    await checkCellBounds(table);
    await expect(scroll).toHaveAttribute('tabindex', '0');
    await scroll.focus();
    const rightEdge = await scroll.evaluate((el) => el.scrollLeft);
    await page.keyboard.press('ArrowLeft');
    await expect.poll(() => scroll.evaluate((el) => el.scrollLeft)).toBeLessThan(rightEdge);
    await scroll.evaluate((el) => {
      el.scrollLeft = 0;
    });
    // Real reader settings, at both supported size limits and in dark mode.
    for (const size of [22, 14]) {
      await page.getByRole('button', { name: '阅读设置', exact: true }).click();
      const output = page.getByLabel('当前字号');
      let current = Number(await output.textContent());
      while (current !== size) {
        const direction = current < size ? 1 : -1;
        await page
          .getByRole('button', { name: direction > 0 ? '增大字号' : '减小字号', exact: true })
          .click();
        current += direction;
      }
      if (size === 14) await page.getByRole('button', { name: /松烟暖灰/ }).click();
      await page
        .getByRole('dialog', { name: '阅读设置' })
        .getByRole('button', { name: '关闭', exact: true })
        .click();
      await expect
        .poll(() => content.evaluate((el) => parseFloat(getComputedStyle(el).fontSize)))
        .toBe(size);
      await checkCellBounds(table);
      await page.screenshot({ path: `${screenshots}/${phase}-table-${width}-${size}.png` });
    }
    await (await readerControl(page, '文件大纲')).click();
    await page.locator('.outline').getByRole('button', { name: '更深一层', exact: true }).click();
    const heading = content.getByRole('heading', { name: '更深一层', exact: true });
    await expect(heading).toBeInViewport();
    await expect(heading).toHaveAttribute(
      'data-source-line',
      String(readingFixture.split('\n').indexOf('#### 更深一层') + 1),
    );
    await expect(content.getByRole('link', { name: '全文引用', exact: true })).toHaveAttribute(
      'href',
      'https://example.com/reference',
    );
    await expect(content.locator('script, style, iframe')).toHaveCount(0);
    await expect(content).not.toContainText('<caption>');
    const smallTable = content.locator('table').last().locator('..');
    expect(await smallTable.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    if (width === 1440) {
      const before = (await scroll.boundingBox())!.width;
      await page.getByRole('button', { name: '阅读设置', exact: true }).click();
      await page.getByRole('button', { name: '铺满', exact: true }).click();
      await page.keyboard.press('Escape');
      // Wide mode must fill the actual reader viewport, including its scrollbar
      // gutter. A fixed increase assumes a specific platform scrollbar width.
      await expect(content).toHaveCSS('max-width', 'none');
      const availableWidth = await content.evaluate((el) => {
        const article = el.closest('article')!;
        const style = getComputedStyle(article);
        return article.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      });
      await expect
        .poll(async () => Math.abs((await scroll.boundingBox())!.width - availableWidth))
        .toBeLessThanOrEqual(1);
      expect((await scroll.boundingBox())!.width).toBeGreaterThan(before);
      await info.attach('wide-reader-viewport', {
        contentType: 'application/json',
        body: JSON.stringify({
          before,
          availableWidth,
          tableWidth: (await scroll.boundingBox())!.width,
        }),
      });
      await checkCellBounds(table);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
  });
}

for (const width of [373, 412, 1440]) {
  test(`local reader shares the layout offline at ${width}`, async ({ page, context }, info) => {
    test.skip((width === 1440) !== (info.project.name === 'desktop'));
    await page.setViewportSize({ width, height: 915 });
    const requests: string[] = [];
    page.on('request', (request) => requests.push(request.url()));
    const worker = page.waitForResponse((response) =>
      /\/assets\/markdown\.worker-[^/]+\.js$/.test(new URL(response.url()).pathname),
    );
    await page.goto('/local-reader.html');
    await (await worker).finished();
    await context.setOffline(true);
    await page.getByLabel('选择本地文件', { exact: true }).setInputFiles({
      name: '阅读验收.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from(readingFixture),
    });
    const content = page.locator('.markdown-body');
    await expect(content.getByRole('heading', { name: '阅读排版验收', exact: true })).toBeVisible();
    await checkCellBounds(content.locator('table').first());
    await expect(content.locator('th[colspan="2"]')).toHaveText('分组');
    await content.locator('summary').filter({ hasText: '展开解题过程' }).click();
    await expect(content.getByRole('heading', { name: '折叠中的标题', exact: true })).toBeVisible();
    await expect(content.locator('a, img, script, iframe, style')).toHaveCount(0);
    for (let i = 0; i < 9; i++)
      await page.getByRole('button', { name: '增大字号', exact: true }).click();
    await expect(page.getByLabel('当前字号')).toHaveText('26');
    await checkCellBounds(content.locator('table').first());
    await page.screenshot({ path: `${screenshots}/${phase}-local-${width}.png` });
    await page.getByRole('button', { name: '查看原文', exact: true }).click();
    expect(await page.locator('.local-source').textContent()).toBe(readingFixture);
    expect(requests.some((url) => url.includes('/api/') || url.includes('outside.invalid'))).toBe(
      false,
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
  });

  test(`startup is visible before JavaScript and dashboard stays compact at ${width}`, async ({
    page,
    context,
  }, info) => {
    test.skip((width === 1440) !== (info.project.name === 'desktop'));
    await page.setViewportSize({ width, height: 915 });
    await context.addCookies(cookies);
    await page.route('**/assets/*.js', (route) => route.abort());
    await page.goto('/');
    const startup = page.getByRole('main', { name: 'CodeSip 正在启动' });
    await expect(startup).toBeVisible();
    expect(
      await startup
        .locator('.startup-art')
        .evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0),
    ).toBe(true);
    await page.screenshot({ path: `${screenshots}/startup-${width}.png` });
    await page.unroute('**/assets/*.js');
    let releaseAccount!: () => void;
    const holdAccount = new Promise<void>((resolve) => {
      releaseAccount = resolve;
    });
    await page.route('**/api/session', async (route) => {
      await holdAccount;
      await route.continue();
    });
    const sessionRequest = page.waitForRequest('**/api/session');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await sessionRequest;
    await expect(startup).toBeVisible();
    releaseAccount();
    await expect(page.getByRole('heading', { name: '代码项目', exact: true })).toBeVisible();
    await expect(startup).toHaveCount(0);
    const theme = page.getByRole('button', { name: '切换明暗主题', exact: true });
    await expect(theme).toBeInViewport();
    expect(
      await theme.locator('span').evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return range.getClientRects().length;
      }),
    ).toBe(1);
    await page.screenshot({ path: `${screenshots}/dashboard-${width}.png` });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
  });
}
