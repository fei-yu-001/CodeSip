import { createServer, type Server } from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { test, expect, type Page } from './fixtures';

const WORKBENCH_DIST = path.resolve('dist/workbench');
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.json': 'application/json',
};

let workbenchServer: Server;
let workbenchUrl = '';

test.beforeAll(async () => {
  workbenchServer = createServer(async (req, res) => {
    const urlPath = (req.url || '/').split('?')[0];
    if (urlPath === '/api/v1/system/capabilities') {
      res.writeHead(404);
      res.end();
      return;
    }
    let filePath = path.join(WORKBENCH_DIST, urlPath === '/' ? 'index.html' : urlPath);
    try {
      const stat = await fs.stat(filePath);
      if (stat.isDirectory()) filePath = path.join(WORKBENCH_DIST, 'index.html');
    } catch {
      filePath = path.join(WORKBENCH_DIST, 'index.html');
    }
    const ext = path.extname(filePath);
    const data = await fs.readFile(filePath);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
  await new Promise<void>((resolve) => workbenchServer.listen(0, '127.0.0.1', resolve));
  const address = workbenchServer.address();
  if (!address || typeof address === 'string') throw new Error('Failed to bind workbench server');
  workbenchUrl = `http://127.0.0.1:${address.port}`;
});

test.afterAll(async () => {
  await new Promise<void>((resolve) => workbenchServer.close(() => resolve()));
});

async function assertLandmarkAndH1(page: Page, requireVisibleH1 = true) {
  await expect(page.locator('main#main-content')).toHaveCount(1);
  await expect(page.locator('main')).toHaveCount(1);
  const h1Count = await page.locator('h1').count();
  expect(h1Count).toBeGreaterThanOrEqual(1);
  if (requireVisibleH1) {
    await expect(page.locator('h1').first()).toBeVisible();
  }
}

test('web app exposes skip link, dynamic titles, nav landmarks, aria-current, and h1 across views', async ({
  page,
  isMobile,
}) => {
  await page.goto('/', { waitUntil: 'networkidle' });
  await assertLandmarkAndH1(page);
  await expect(page).toHaveTitle(/代码项目 · CodeSip/);

  // First Tab reveals the skip link, and Enter moves focus to #main-content without clobbering hash.
  await page.keyboard.press('Tab');
  const skipLink = page.locator('a.skip-link[href="#main-content"]');
  await expect(skipLink).toBeFocused();
  await expect(skipLink).toBeVisible();
  const skipBox = await skipLink.boundingBox();
  expect(skipBox).not.toBeNull();
  expect(skipBox!.y).toBeGreaterThanOrEqual(0);
  await page.keyboard.press('Enter');
  await expect(page.locator('#main-content')).toBeFocused();

  // Desktop and mobile nav elements have distinct aria-label attributes and aria-current="page".
  const desktopNav = page.locator('aside.sidebar nav');
  const mobileNav = page.locator('nav.mobile-nav');
  const desktopLabel = await desktopNav.getAttribute('aria-label');
  const mobileLabel = await mobileNav.getAttribute('aria-label');
  expect(desktopLabel).toBeTruthy();
  expect(mobileLabel).toBeTruthy();
  expect(desktopLabel).not.toBe(mobileLabel);

  const activeNav = isMobile ? mobileNav : desktopNav;
  await expect(activeNav.locator('button[aria-current="page"]')).toContainText('代码项目');

  // Switch to Notes view and verify title and aria-current update.
  await activeNav.getByRole('button', { name: /学习笔记/ }).click();
  await expect(page).toHaveTitle(/学习笔记 · CodeSip/);
  await expect(activeNav.locator('button[aria-current="page"]')).toContainText('学习笔记');
  await assertLandmarkAndH1(page);

  // Switch back to Code view and import a local file to verify reading view h1 and dynamic file title.
  await activeNav.getByRole('button', { name: /代码项目/ }).click();
  await expect(page).toHaveTitle(/代码项目 · CodeSip/);
  await page.getByRole('button', { name: '导入项目' }).click();
  await page.locator('.modal input[type="file"]').first().setInputFiles({
    name: 'hello.ts',
    mimeType: 'text/plain',
    buffer: Buffer.from('export const greeting = "hello";\n'),
  });
  await page.locator('.modal button.primary').click();
  await expect(page.locator('.document-name h1')).toHaveText('hello.ts');
  await expect(page).toHaveTitle(/hello\.ts · .* · CodeSip/);
  await assertLandmarkAndH1(page, !isMobile);

  // Return to library and open AuthScreen to verify PageMain, h1, and title.
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: '账号与退出' }).click();
  const connectBtn = page
    .locator('.modal')
    .getByRole('button', { name: /登录|连接同步服务器/ })
    .first();
  if (await connectBtn.isVisible()) {
    await connectBtn.click();
    await expect(page.locator('main#main-content.auth-page')).toBeVisible();
    await expect(page.locator('.auth-card h1')).toBeVisible();
    await expect(page).toHaveTitle(/(创建账号|登录) · CodeSip/);
  }

  // Local reader updates document.title and exposes skip link + PageMain.
  await page.goto('/local-reader.html', { waitUntil: 'networkidle' });
  await assertLandmarkAndH1(page);
  await expect(page).toHaveTitle('本地阅读 · CodeSip');
  await page.locator('input[type="file"]').setInputFiles({
    name: 'notes.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Local Note\n\nHello world.\n'),
  });
  await expect(page).toHaveTitle('notes.md · 本地阅读 · CodeSip');
  await expect(page.locator('h1').first()).toHaveText('notes.md');
});

test('workbench exposes skip link, scrollable PageMain, dynamic titles, aria-current, and h1 across routes', async ({
  page,
  isMobile,
}) => {
  await page.goto(`${workbenchUrl}/overview`, { waitUntil: 'networkidle' });
  await assertLandmarkAndH1(page);
  await expect(page).toHaveTitle('概览 · CodeSip 工作台');
  await expect(page.locator('main#main-content.canvas')).toHaveAttribute('tabindex', '0');

  // Skip link focus jump.
  await page.keyboard.press('Tab');
  const skipLink = page.locator('a.skip-link[href="#main-content"]');
  await expect(skipLink).toBeFocused();
  await expect(skipLink).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.locator('main#main-content')).toBeFocused();

  if (!isMobile) {
    await expect(page.locator('.sidebar .nav-item[aria-current="page"]')).toContainText('概览');
  }

  // Navigate to AI Hub and verify dynamic title, aria-current, and keyboard scrolling of .canvas.
  await page.goto(`${workbenchUrl}/ai-hub`, { waitUntil: 'networkidle' });
  await assertLandmarkAndH1(page);
  await expect(page).toHaveTitle('AI 智能体 · CodeSip 工作台');
  if (!isMobile) {
    await expect(page.locator('.sidebar .nav-item[aria-current="page"]')).toContainText('AI 智能体');
  }

  const canvas = page.locator('main#main-content.canvas');
  const canScroll = await canvas.evaluate((el) => el.scrollHeight > el.clientHeight);
  if (canScroll) {
    await canvas.focus();
    const before = await canvas.evaluate((el) => el.scrollTop);
    await page.keyboard.press('PageDown');
    await expect
      .poll(() => canvas.evaluate((el) => el.scrollTop))
      .toBeGreaterThan(before);
  }

  // Devices, Conflicts, Settings routes.
  for (const [routePath, expectedTitle] of [
    ['/devices', '设备与安全 · CodeSip 工作台'],
    ['/conflicts', '冲突仲裁 · CodeSip 工作台'],
    ['/settings', '偏好与部署 · CodeSip 工作台'],
  ] as const) {
    await page.goto(`${workbenchUrl}${routePath}`, { waitUntil: 'networkidle' });
    await assertLandmarkAndH1(page);
    await expect(page).toHaveTitle(expectedTitle);
  }

  // Reader locked -> unlocked -> active note title + aria-current on note list.
  await page.goto(`${workbenchUrl}/reader`, { waitUntil: 'networkidle' });
  await assertLandmarkAndH1(page);
  await expect(page).toHaveTitle('阅读库 · CodeSip 工作台');
  await page.fill('#vault-passphrase', 'codesip');
  await page.click('button[type="submit"]');
  await expect(page.locator('.article-title')).toHaveText('MaixCAM INT8 量化部署');
  await expect(page).toHaveTitle('MaixCAM INT8 量化部署 · 阅读库 · CodeSip 工作台');
  if (!isMobile) {
    await expect(page.locator('.sidebar-note-item[aria-current="page"]')).toHaveText(
      'MaixCAM INT8 量化部署',
    );
  }

  // Share locked -> invalid -> open states all have h1, PageMain, and updated title.
  await page.goto(`${workbenchUrl}/s/demo-token`, { waitUntil: 'networkidle' });
  await assertLandmarkAndH1(page);
  await expect(page.locator('h1')).toHaveText('缺少解密密钥');
  await expect(page).toHaveTitle('缺少解密密钥 · 零知识分享 · CodeSip');

  await page.goto(`${workbenchUrl}/s/demo-token#k=invalid-key`, { waitUntil: 'networkidle' });
  await assertLandmarkAndH1(page);
  await expect(page.locator('h1')).toHaveText('密钥无法解开快照');
  await expect(page).toHaveTitle('密钥无法解开快照 · 零知识分享 · CodeSip');

  await page.getByRole('button', { name: '换用演示密钥' }).click();
  await expect(page.locator('.share-status')).toContainText('已在浏览器内存中解密');
  await assertLandmarkAndH1(page);
  await expect(page).toHaveTitle('局域网同步协议笔记 · 零知识分享 · CodeSip');

  // Cloud mode unavailable module and unavailable share screens have h1 and PageMain.
  await page.goto(`${workbenchUrl}/reader?mode=cloud`, { waitUntil: 'networkidle' });
  await assertLandmarkAndH1(page);
  await expect(page.locator('h1')).toHaveText('当前部署模式未启用这个模块');
  await expect(page).toHaveTitle('模块未启用 · CodeSip 工作台');

  await page.goto(`${workbenchUrl}/s/demo-token?mode=cloud`, { waitUntil: 'networkidle' });
  await assertLandmarkAndH1(page);
  await expect(page.locator('h1')).toHaveText('当前部署模式未启用外链分享');
  await expect(page).toHaveTitle('外链分享不可用 · CodeSip 工作台');
});
