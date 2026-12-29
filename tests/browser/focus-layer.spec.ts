import { createServer, type Server } from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { test, expect } from './fixtures';

const origin = 'http://127.0.0.1:4319';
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

test('workbench CommandPalette traps focus, excludes backdrop from Tab order, and restores focus', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'Desktop CommandPalette focus trap test');
  await page.goto(`${workbenchUrl}/overview`, { waitUntil: 'networkidle' });

  // Docked desktop ThemeWorkshop should NOT have modal dialog semantics
  const dockedWorkshop = page.locator('.workshop-docked');
  await expect(dockedWorkshop).toBeVisible();
  await expect(dockedWorkshop).not.toHaveAttribute('role', 'dialog');
  await expect(dockedWorkshop).not.toHaveAttribute('aria-modal', 'true');

  // Open CommandPalette from trigger button
  const trigger = page.getByRole('button', { name: '搜索笔记与命令' });
  await trigger.focus();
  await trigger.click();

  const dialog = page.getByRole('dialog', { name: '命令面板' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute('aria-modal', 'true');

  // Backdrop must be excluded from Tab order and AT tree
  const backdrop = page.locator('.palette-backdrop');
  await expect(backdrop).toHaveAttribute('tabindex', '-1');
  await expect(backdrop).toHaveAttribute('aria-hidden', 'true');

  // Initial focus lands on the search input
  await expect(dialog.locator('input')).toBeFocused();

  // Background shell is marked inert
  await expect(page.locator('.shell')).toHaveAttribute('aria-hidden', 'true');
  expect(await page.locator('.shell').evaluate((el) => (el as HTMLElement).inert)).toBe(true);

  // Capture screenshot for visual verification
  await page.screenshot({ path: '/tmp/focus-command-palette-desktop.png' });

  // Cycle Shift+Tab and Tab: focus never leaves .palette-panel and never hits .palette-backdrop
  for (let i = 0; i < 6; i += 1) {
    await page.keyboard.press('Tab');
    const state = await page.evaluate(() => {
      const panel = document.querySelector('.palette-panel');
      const active = document.activeElement;
      return {
        inside: Boolean(panel && active && panel.contains(active)),
        isBackdrop: Boolean(active?.classList.contains('palette-backdrop')),
      };
    });
    expect(state.inside).toBe(true);
    expect(state.isBackdrop).toBe(false);
  }

  await page.keyboard.press('Shift+Tab');
  expect(
    await page.evaluate(() =>
      Boolean(document.querySelector('.palette-panel')?.contains(document.activeElement)),
    ),
  ).toBe(true);

  // Escape closes palette, removes inert, and restores focus to trigger
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(await page.locator('.shell').evaluate((el) => (el as HTMLElement).inert)).toBe(false);
  await expect(trigger).toBeFocused();
});

test('workbench mobile drawers expose dialog roles, aria-expanded, LIFO Escape, and focus trapping', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'Mobile workbench drawer focus test');
  await page.goto(`${workbenchUrl}/overview`, { waitUntil: 'networkidle' });

  const menuTrigger = page.locator('.menu-button');
  const workshopTrigger = page.locator('.workshop-toggle');

  await expect(menuTrigger).toHaveAttribute('aria-expanded', 'false');
  await expect(workshopTrigger).toHaveAttribute('aria-expanded', 'false');

  // Open mobile sidebar drawer
  await menuTrigger.click();
  await expect(menuTrigger).toHaveAttribute('aria-expanded', 'true');
  // Background canvas-wrap is hidden from AT while drawer is open
  await expect(page.locator('.canvas-wrap')).toHaveAttribute('aria-hidden', 'true');
  expect(await page.locator('.canvas-wrap').evaluate((el) => (el as HTMLElement).inert)).toBe(true);
  const sidebarDialog = page.locator('#workbench-sidebar');
  await expect(sidebarDialog).toHaveAttribute('role', 'dialog');
  await expect(sidebarDialog).toHaveAttribute('aria-modal', 'true');
  await expect(page.locator('.scrim')).toHaveAttribute('tabindex', '-1');
  await expect(page.locator('.scrim')).toHaveAttribute('aria-hidden', 'true');

  // Focus is inside sidebar dialog
  expect(
    await page.evaluate(() =>
      Boolean(document.querySelector('#workbench-sidebar')?.contains(document.activeElement)),
    ),
  ).toBe(true);

  // Open CommandPalette nested on top of mobile sidebar
  const searchTrigger = sidebarDialog.getByRole('button', { name: '搜索笔记与命令' });
  await searchTrigger.click();
  const palette = page.getByRole('dialog', { name: '命令面板' });
  await expect(palette).toBeVisible();
  await expect(palette.locator('input')).toBeFocused();

  // First Escape closes ONLY CommandPalette (LIFO) and keeps sidebar open
  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();
  await expect(sidebarDialog).toHaveClass(/open/);
  await expect(searchTrigger).toBeFocused();

  // Second Escape closes sidebar and restores focus to menuTrigger
  await page.keyboard.press('Escape');
  await expect(sidebarDialog).not.toHaveClass(/open/);
  await expect(menuTrigger).toHaveAttribute('aria-expanded', 'false');
  await expect(menuTrigger).toBeFocused();

  // Open mobile ThemeWorkshop drawer
  await workshopTrigger.click();
  await expect(workshopTrigger).toHaveAttribute('aria-expanded', 'true');
  const workshopDrawer = page.locator('.workshop-drawer');
  await expect(workshopDrawer).toBeVisible();
  await expect(workshopDrawer).toHaveAttribute('role', 'dialog');
  await expect(workshopDrawer).toHaveAttribute('aria-modal', 'true');
  await expect(page.locator('.mobile-workshop-backdrop')).toHaveAttribute('tabindex', '-1');
  await expect(page.locator('.mobile-workshop-backdrop')).toHaveAttribute('aria-hidden', 'true');

  await page.screenshot({ path: '/tmp/focus-workshop-drawer-mobile.png' });

  // Tab stays trapped inside workshop drawer
  for (let i = 0; i < 4; i += 1) {
    await page.keyboard.press('Tab');
    expect(
      await page.evaluate(() =>
        Boolean(document.querySelector('.workshop-drawer')?.contains(document.activeElement)),
      ),
    ).toBe(true);
  }

  // Escape closes workshop drawer and restores focus to workshopTrigger
  await page.keyboard.press('Escape');
  await expect(workshopDrawer).toBeHidden();
  await expect(workshopTrigger).toHaveAttribute('aria-expanded', 'false');
  await expect(workshopTrigger).toBeFocused();
});

test('web reader overlays manage focus for fullscreen CodeBlock, QiqiPanel nested delete confirmation, and mobile file drawer', async ({
  page,
  isMobile,
}) => {
  const needsSetup = (await (await page.request.get('/api/status')).json()).needsSetup;
  const login = await page.request.post(needsSetup ? '/api/auth/setup' : '/api/auth/login', {
    headers: { origin },
    data: {
      username: 'browser',
      password: 'browser-test-password',
      ...(needsSetup ? { setupToken: 'browser-test-setup-key' } : {}),
    },
  });
  expect(login.ok()).toBeTruthy();

  const markdown = [
    '# Focus Layer Verification',
    '',
    '```ts',
    'export function greet(name: string) {',
    '  return `Hello ${name}`;',
    '}',
    '```',
  ].join('\n');
  const archive = zipSync({
    'note.md': strToU8(markdown),
  });
  const upload = await page.request.post('/api/import?kind=notes&name=focus-fixture', {
    headers: { origin },
    multipart: {
      file: { name: 'focus.zip', mimeType: 'application/zip', buffer: Buffer.from(archive) },
    },
  });
  expect(upload.ok()).toBeTruthy();
  const libraryId = (await upload.json()).library.id as string;

  try {
    await page.goto(`/#notes/${libraryId}/note.md`);
    await expect(page.locator('.code-block-card')).toBeVisible();

    // 1. CodeBlockView fullscreen dialog: initial focus, Tab trap, Escape, focus restoration
    const fsBtn = page.locator('.code-block-card button[title="全屏沉浸查看"]');
    await fsBtn.click();
    const fsDialog = page.getByRole('dialog', { name: '代码全屏阅读' });
    await expect(fsDialog).toBeVisible();
    await expect(fsDialog).toHaveAttribute('aria-modal', 'true');
    await expect(fsDialog.locator('button[title="退出全屏"]')).toBeFocused();

    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.press('Tab');
      expect(
        await page.evaluate(() =>
          Boolean(
            document
              .querySelector('.code-block-card.is-fullscreen')
              ?.contains(document.activeElement),
          ),
        ),
      ).toBe(true);
    }

    await page.keyboard.press('Escape');
    await expect(fsDialog).toBeHidden();
    await expect(page.locator('.code-block-card button[title="全屏沉浸查看"]')).toBeFocused();

    // 2. Mobile file-panel drawer (mobile only) vs desktop docked file-panel
    const fileTree = page.locator('#project-file-tree');
    if (isMobile) {
      const dirTrigger = page.locator('.mobile-reader-file');
      await expect(dirTrigger).toHaveAttribute('aria-expanded', 'false');
      await dirTrigger.click();
      await expect(dirTrigger).toHaveAttribute('aria-expanded', 'true');
      await expect(fileTree).toHaveAttribute('role', 'dialog');
      await expect(fileTree).toHaveAttribute('aria-modal', 'true');

      for (let i = 0; i < 4; i += 1) {
        await page.keyboard.press('Tab');
        expect(
          await page.evaluate(() =>
            Boolean(document.querySelector('#project-file-tree')?.contains(document.activeElement)),
          ),
        ).toBe(true);
      }

      await page.keyboard.press('Escape');
      await expect(fileTree).not.toHaveClass(/open/);
      await expect(dirTrigger).toHaveAttribute('aria-expanded', 'false');
      await expect(dirTrigger).toBeFocused();
    } else {
      await expect(fileTree).not.toHaveAttribute('role', 'dialog');
    }

    // 3. QiqiPanel outer container focus + nested delete confirmation LIFO Escape & focus restoration
    const qiqiLauncher = page.getByRole('button', { name: '打开阅读助手' }).first();
    await qiqiLauncher.click();
    const qiqiDialog = page.getByRole('dialog', { name: '阅读助手', exact: true });
    await expect(qiqiDialog).toBeVisible();

    // Expand to modal mode so history + delete controls are shown
    const expandBtn = qiqiDialog.getByRole('button', { name: '展开完整对话' });
    if (await expandBtn.isVisible()) {
      await expandBtn.click();
    }
    await expect(qiqiDialog).toHaveAttribute('aria-modal', 'true');

    // Open history drawer and trigger delete confirmation
    await qiqiDialog.getByRole('button', { name: '历史对话' }).click();
    const deleteTrigger = qiqiDialog.getByRole('button', { name: '删除当前阅读助手对话' });
    await deleteTrigger.click();

    const confirmDialog = page.getByRole('dialog', { name: '删除对话' });
    await expect(confirmDialog).toBeVisible();
    await expect(confirmDialog).toHaveAttribute('aria-modal', 'true');

    // Focus is trapped inside delete confirmation card
    for (let i = 0; i < 4; i += 1) {
      await page.keyboard.press('Tab');
      expect(
        await page.evaluate(() =>
          Boolean(document.querySelector('.qiqi-delete-card')?.contains(document.activeElement)),
        ),
      ).toBe(true);
    }

    // First Escape closes ONLY the delete confirmation and restores focus to deleteTrigger
    await page.keyboard.press('Escape');
    await expect(confirmDialog).toBeHidden();
    await expect(qiqiDialog).toBeVisible();
    await expect(deleteTrigger).toBeFocused();

    // Second Escape closes the outer QiqiPanel
    await page.keyboard.press('Escape');
    await expect(qiqiDialog).toBeHidden();
  } finally {
    await page.request.delete(`/api/libraries/${libraryId}`, { headers: { origin } });
  }
});
