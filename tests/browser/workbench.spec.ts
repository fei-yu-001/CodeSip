import { createServer, type Server } from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { test, expect } from '@playwright/test';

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

let server: Server;
let baseUrl = '';

test.beforeAll(async () => {
  server = createServer(async (req, res) => {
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
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Failed to bind workbench server');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

test.afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test('workbench reader unlocks vault, switches notes, themes and resolves conflicts', async ({
  page,
  isMobile,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto(`${baseUrl}/reader`, { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { name: '解锁 E2EE 内存 Vault' })).toBeVisible();

  await page.fill('#vault-passphrase', 'wrong-pass');
  await page.click('button[type="submit"]');
  await expect(page.locator('.form-error')).toHaveText('口令无法解开数据密钥');

  await page.fill('#vault-passphrase', 'codesip');
  await page.click('button[type="submit"]');
  await expect(page.locator('.article-title')).toHaveText('MaixCAM INT8 量化部署');
  await expect(page.locator('.benchmark-bar')).toContainText('FP32 Baseline: 14.8 ms');
  await expect(page.locator('.code-lang')).toHaveText('python');

  await page.locator('.code-head button').first().click();
  await expect(page.locator('.code-block')).toHaveClass(/wrap/);

  if (isMobile) {
    await page.locator('.reader-tab', { hasText: 'BLE 近场直传协议' }).click();
    await expect(page.locator('.article-title')).toHaveText('BLE 近场直传协议');

    await page.getByRole('button', { name: /展开壁纸与多端主题面板|收起壁纸与多端主题面板/ }).click();
    const drawer = page.locator('.workshop-drawer');
    await expect(drawer).toBeVisible();
    await drawer.getByRole('button', { name: '落日檀林' }).click();
    await expect(drawer.getByRole('button', { name: '落日檀林' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await drawer.getByRole('button', { name: '收起主题面板' }).click();
    await expect(drawer).toBeHidden();

    await page.getByRole('button', { name: '打开导航' }).click();
    await expect(page.locator('.sidebar.open')).toBeVisible();
    await page.locator('.sidebar .nav-item', { hasText: '冲突仲裁' }).click();
  } else {
    await expect(page.locator('.sidebar .vault-pill')).toContainText('E2EE 内存已解锁');
    await page.locator('.sidebar-note-item', { hasText: 'BLE 近场直传协议' }).click();
    await expect(page.locator('.article-title')).toHaveText('BLE 近场直传协议');
    await expect(page.locator('.workshop-docked .phone-title')).toHaveText('BLE 近场直传协议');

    await page.locator('.workshop-docked').getByRole('button', { name: '落日檀林' }).click();
    await expect(
      page.locator('.workshop-docked').getByRole('button', { name: '落日檀林' }),
    ).toHaveAttribute('aria-pressed', 'true');

    await page.locator('.workshop-docked input[type="file"]').setInputFiles({
      name: 'custom.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        'base64',
      ),
    });
    await expect(page.locator('.workshop-docked .upload-wallpaper-btn')).toContainText('已选：custom');

    await page.locator('.workshop-docked .sync-cta').click();
    await expect(page.locator('.workshop-docked .sync-status-line')).toContainText('已推送至');

    await page.keyboard.press('Control+k');
    await expect(page.locator('.palette-panel')).toBeVisible();
    await page.keyboard.press('Escape');

    await page.locator('.sidebar .nav-item', { hasText: '冲突仲裁' }).click();
  }

  await expect(page.locator('.conflict-card')).toHaveCount(2);
  await page.locator('.conflict-card button.primary-button').first().click();
  await expect(page.locator('.conflict-card')).toHaveCount(1);
  await page.locator('.conflict-card button.primary-button').first().click();
  await expect(page.getByRole('heading', { name: '冲突角标已归零' })).toBeVisible();

  await page.goto(`${baseUrl}/s/demo-token`, { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { name: '缺少解密密钥' })).toBeVisible();
  await page.getByRole('button', { name: '填入演示密钥并解密' }).click();
  await expect(page.locator('.share-status')).toContainText('已在浏览器内存中解密');

  await page.goto(`${baseUrl}/overview?mode=cloud`, { waitUntil: 'networkidle' });
  await expect(page.locator('.sidebar .nav-item', { hasText: '阅读库' })).toHaveCount(0);
  await expect(page.locator('.sidebar .nav-item', { hasText: '冲突仲裁' })).toHaveCount(0);
  await expect(page.locator('.sidebar .vault-pill')).toContainText('官方控制面 · 零笔记落库');

  expect(errors).toEqual([]);
});
