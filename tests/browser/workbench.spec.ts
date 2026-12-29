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

    await page
      .getByRole('button', { name: /展开壁纸与多端主题面板|收起壁纸与多端主题面板/ })
      .click();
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
    await expect(page.locator('.workshop-docked .upload-wallpaper-btn')).toContainText(
      '已选：custom',
    );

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

test('theme workshop exposes accessible controls, unique IDs, and mounts a single instance', async ({
  page,
  isMobile,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto(`${baseUrl}/overview`, { waitUntil: 'networkidle' });

  const toggleButton = page.locator('.workshop-toggle');
  const allWorkshops = page.locator('aside[aria-label="壁纸与多端主题"]');

  if (isMobile) {
    await expect(toggleButton).toHaveAttribute('aria-expanded', 'false');
    await expect(allWorkshops).toHaveCount(0);
    await expect(page.locator('.workshop-slot')).toHaveCount(0);

    // Open, close, and reopen the mobile drawer to verify only one instance ever mounts.
    await toggleButton.click();
    await expect(toggleButton).toHaveAttribute('aria-expanded', 'true');
    await expect(allWorkshops).toHaveCount(1);
    await expect(page.locator('.workshop-drawer')).toHaveCount(1);
    await expect(page.locator('.workshop-docked')).toHaveCount(0);

    await page.locator('.workshop-drawer').getByRole('button', { name: '收起主题面板' }).click();
    await expect(toggleButton).toHaveAttribute('aria-expanded', 'false');
    await expect(allWorkshops).toHaveCount(0);

    await toggleButton.click();
    await expect(toggleButton).toHaveAttribute('aria-expanded', 'true');
    await expect(allWorkshops).toHaveCount(1);
    await expect(page.locator('.workshop-drawer')).toHaveCount(1);
    await expect(page.locator('.workshop-docked')).toHaveCount(0);
  } else {
    await expect(toggleButton).toHaveAttribute('aria-expanded', 'true');
    await expect(allWorkshops).toHaveCount(1);
    await expect(page.locator('.workshop-docked')).toHaveCount(1);
    await expect(page.locator('.workshop-drawer')).toHaveCount(0);
  }

  const activeWorkshop = allWorkshops.first();

  // Verify unique IDs across the document and valid label-to-slider associations.
  const sliderAudit = await page.evaluate(() => {
    const ids = Array.from(document.querySelectorAll('[id]')).map((el) => el.id);
    const duplicateIds = ids.filter((id, index) => ids.indexOf(id) !== index);
    const ranges = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="range"]'));
    const rangeInfo = ranges.map((input) => ({
      id: input.id,
      hasMatchingLabel: Boolean(
        input.id && document.querySelector(`label[for="${CSS.escape(input.id)}"]`),
      ),
      ariaLabel: input.getAttribute('aria-label'),
    }));
    return { duplicateIds, rangeInfo };
  });
  expect(sliderAudit.duplicateIds).toEqual([]);
  expect(sliderAudit.rangeInfo).toHaveLength(2);
  for (const slider of sliderAudit.rangeInfo) {
    expect(slider.id).toBeTruthy();
    expect(slider.hasMatchingLabel).toBe(true);
    expect(slider.ariaLabel).toBeTruthy();
  }
  expect(new Set(sliderAudit.rangeInfo.map((s) => s.id)).size).toBe(2);

  // Verify code-skin group labeling and aria-pressed toggle states.
  const codeSkinGroup = activeWorkshop.getByRole('group', { name: '代码切片' });
  await expect(codeSkinGroup).toBeVisible();
  const obsidianBtn = codeSkinGroup.getByRole('button', { name: '黑曜石' });
  const paperBtn = codeSkinGroup.getByRole('button', { name: '素笺浅纸' });
  await expect(obsidianBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(paperBtn).toHaveAttribute('aria-pressed', 'false');

  await paperBtn.click();
  await expect(obsidianBtn).toHaveAttribute('aria-pressed', 'false');
  await expect(paperBtn).toHaveAttribute('aria-pressed', 'true');

  // Verify hidden file input is excluded from tab order & a11y tree while keeping fallback label.
  const fileInput = activeWorkshop.locator('input[type="file"]');
  await expect(fileInput).toHaveAttribute('hidden', '');
  await expect(fileInput).toHaveAttribute('tabindex', '-1');
  await expect(fileInput).toHaveAttribute('aria-hidden', 'true');
  await expect(fileInput).toHaveAttribute('aria-label', '上传自定义壁纸');

  const lastWallpaperTile = activeWorkshop.locator('.wallpaper-tile').last();
  await lastWallpaperTile.focus();
  await page.keyboard.press('Tab');
  const focusedInfo = await page.evaluate(() => ({
    tag: document.activeElement?.tagName,
    className: document.activeElement?.className ?? '',
    type: document.activeElement?.getAttribute('type') ?? '',
  }));
  expect(focusedInfo.tag).toBe('BUTTON');
  expect(focusedInfo.className).toContain('upload-wallpaper-btn');
  expect(focusedInfo.type).not.toBe('file');

  // Verify programmatic file upload works and blob URL survives closing/reopening or resizing.
  await fileInput.setInputFiles({
    name: 'a11y-custom.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    ),
  });
  await expect(activeWorkshop.locator('.upload-wallpaper-btn')).toContainText('已选：a11y-custom');

  if (!isMobile) {
    // Crossing 1240px breakpoint closes the panel on mobile and preserves the custom blob URL.
    await page.setViewportSize({ width: 900, height: 900 });
    await expect(toggleButton).toHaveAttribute('aria-expanded', 'false');
    await expect(allWorkshops).toHaveCount(0);

    await page.setViewportSize({ width: 1440, height: 960 });
    await expect(toggleButton).toHaveAttribute('aria-expanded', 'true');
    await expect(allWorkshops).toHaveCount(1);
    await expect(page.locator('.workshop-docked .upload-wallpaper-btn')).toContainText(
      '已选：a11y-custom',
    );
    const blobValid = await page.evaluate(async () => {
      const frame = document.querySelector<HTMLElement>('.app-frame');
      const cssVar = frame?.style.getPropertyValue('--wallpaper-url') ?? '';
      const match = /url\("([^"]+)"\)/.exec(cssVar);
      if (!match || !match[1].startsWith('blob:')) return false;
      return await new Promise<boolean>((resolve) => {
        const img = new Image();
        img.onload = () => resolve(img.naturalWidth > 0 && img.naturalHeight > 0);
        img.onerror = () => resolve(false);
        img.src = match[1];
      });
    });
    expect(blobValid).toBe(true);
  }

  expect(errors).toEqual([]);
});
