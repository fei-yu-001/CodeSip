import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const origin = 'http://127.0.0.1:4319';
const nextVersion = '789abcdef012';
const home = (page: Page) => page.locator('.dashboard .home-update');
const version = (page: Page) =>
  page.locator('meta[name="codesip-version"]').getAttribute('content');
let baseVersion = '';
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
  ).toBe(true);
  baseVersion = (
    await (
      await page.request.post('/__test/update-control', { headers: { origin }, data: {} })
    ).json()
  ).baseVersion;
  const build = await readFile('dist/web/index.html', 'utf8');
  expect(baseVersion).toBe(/name="codesip-version" content="([^"]+)"/.exec(build)![1]);
  await page.goto('/#notes');
  await expect(home(page)).toContainText('阅读器已是最新版本');
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
});
test.afterEach(async ({ request }) => {
  await request.post('/__test/update-control', { headers: { origin }, data: {} });
});
async function publish(page: Page, failure = '') {
  expect(
    (
      await page.request.post('/__test/update-control', {
        headers: { origin },
        data: { version: nextVersion, slow: true, failure },
      })
    ).ok(),
  ).toBe(true);
  // Opening the cached home screen must discover the new release itself.
  await page.reload({ waitUntil: 'domcontentloaded' });
}
for (const width of [373, 412, 1440]) {
  test(`home automatically prepares and opens the new release with real progress at ${width}`, async ({
    page,
  }, info) => {
    test.skip((width === 1440) !== (info.project.name === 'desktop'));
    await page.setViewportSize({ width, height: 915 });
    await publish(page);
    const progress = home(page).getByRole('progressbar', { name: '应用更新进度' });
    await expect(home(page)).toHaveAttribute('data-phase', 'downloading');
    await expect.poll(async () => Number(await progress.getAttribute('value'))).toBeGreaterThan(0);
    expect(Number(await progress.getAttribute('value'))).toBeLessThan(100);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.screenshot({ path: `.local/home-update-20261203/home-downloading-${width}.png` });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
    await expect.poll(() => version(page), { timeout: 20000 }).toBe(nextVersion);
    await expect(home(page)).toContainText('阅读器已是最新版本');
    await page.screenshot({ path: `.local/home-update-20261203/home-current-${width}.png` });
    const stats = await (await page.request.get('/__test/update-stats')).json();
    expect(stats['/index.html']).toBeGreaterThan(0);
    // Public artwork and chunks are already cached; reused bytes still receive SHA-256 checks.
    expect(stats['/art/notes-study.webp'] || 0).toBe(0);
    expect(Object.keys(stats).filter((url) => url.startsWith('/assets/'))).toHaveLength(0);
  });
}
test('failed update leaves the current home usable; inline retry succeeds without the account menu', async ({
  page,
}) => {
  await publish(page, 'corrupt');
  await expect(home(page)).toHaveAttribute('data-phase', 'error');
  expect(await version(page)).toBe(baseVersion);
  expect(await page.evaluate(() => caches.keys())).not.toContain(`codesip-shell-${nextVersion}`);
  await expect(page.getByRole('button', { name: '导入笔记', exact: true })).toBeEnabled();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.screenshot({ path: `.local/home-update-20261203/home-retry.png` });
  await page.request.post('/__test/update-control', {
    headers: { origin },
    data: { version: nextVersion },
  });
  await home(page).getByRole('button', { name: '重试更新' }).click();
  await expect.poll(() => version(page), { timeout: 20000 }).toBe(nextVersion);
});
test('a damaged reusable asset is fetched and verified again, while unrelated caches stay untouched', async ({
  page,
}) => {
  const bytes = await readFile('web/public/art/notes-study.webp');
  const expectedHash = createHash('sha256').update(bytes).digest('hex');
  await page.evaluate(
    async ({ baseVersion, size }) => {
      const cache = await caches.open(`codesip-shell-${baseVersion}`);
      await cache.put('/art/notes-study.webp', new Response(new Uint8Array(size)));
      const privateCache = await caches.open('synthetic-private-preserve');
      await privateCache.put('/synthetic-test-note', new Response('synthetic private data'));
    },
    { baseVersion, size: bytes.length },
  );
  await publish(page);
  await expect.poll(() => version(page), { timeout: 20000 }).toBe(nextVersion);
  const stats = await (await page.request.get('/__test/update-stats')).json();
  expect(stats['/art/notes-study.webp']).toBe(1);
  const actual = await page.evaluate(async (newVersion) => {
    const shell = await caches.open(`codesip-shell-${newVersion}`);
    const data = await (await shell.match('/art/notes-study.webp'))!.arrayBuffer();
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), (n) =>
      n.toString(16).padStart(2, '0'),
    ).join('');
  }, nextVersion);
  expect(actual).toBe(expectedHash);
  expect(
    await page.evaluate(async () =>
      (await (
        await caches.open('synthetic-private-preserve')
      ).match('/synthetic-test-note'))!.text(),
    ),
  ).toBe('synthetic private data');
});
test('automatic update waits for an open chat and its unsent draft; another tab keeps its page', async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  await other.goto('/#notes');
  await expect(home(other)).toContainText('阅读器已是最新版本');
  const otherStart = await other.evaluate(() => performance.timeOrigin);
  await publish(page);
  await page.getByRole('button', { name: '打开七七', exact: true }).click();
  const chat = page.getByRole('dialog', { name: '七七', exact: true });
  await chat.getByRole('textbox', { name: '给七七的消息' }).fill('尚未发送的合成问题');
  await expect(home(page)).toHaveAttribute('data-phase', 'ready');
  const before = await page.evaluate(() => performance.timeOrigin);
  await page.waitForTimeout(1500);
  expect(await version(page)).toBe(baseVersion);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(before);
  await chat.getByRole('button', { name: '关闭七七' }).click();
  await page.waitForTimeout(1500);
  expect(await version(page)).toBe(baseVersion);
  await page.getByRole('button', { name: '打开七七', exact: true }).click();
  await expect(chat.getByRole('textbox', { name: '给七七的消息' })).toHaveValue(
    '尚未发送的合成问题',
  );
  await chat.getByRole('textbox', { name: '给七七的消息' }).fill('');
  await chat.getByRole('button', { name: '关闭七七' }).click();
  await expect.poll(() => version(page), { timeout: 20000 }).toBe(nextVersion);
  expect(await other.evaluate(() => performance.timeOrigin)).toBe(otherStart);
  expect(await version(other)).toBe(baseVersion);
});
test('offline home remains readable and reconnecting automatically retries a check', async ({
  page,
  context,
}) => {
  await context.setOffline(true);
  await page.reload();
  await expect(home(page)).toHaveAttribute('data-phase', 'offline');
  await expect(page.getByRole('heading', { name: '学习笔记', exact: true })).toBeVisible();
  expect(await version(page)).toBe(baseVersion);
  await page.request.post('/__test/update-control', {
    headers: { origin },
    data: { version: nextVersion, slow: true },
  });
  await context.setOffline(false);
  await expect.poll(() => version(page), { timeout: 20000 }).toBe(nextVersion);
});
