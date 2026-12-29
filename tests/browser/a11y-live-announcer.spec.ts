import { createServer, type Server } from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { test, expect } from './fixtures';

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
let workbenchUrl = '';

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
  workbenchUrl = `http://127.0.0.1:${address.port}`;
});

test.afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test('workbench exposes persistent live regions, FormField error bindings, and re-announces repeated copies', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'Desktop workbench layout exercises docked ThemeWorkshop and CommandPalette');

  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async () => undefined,
      },
    });
  });

  await page.goto(`${workbenchUrl}/reader`, { waitUntil: 'networkidle' });

  const politeRegion = page.locator('[data-live-announcer="polite"]');
  const assertiveRegion = page.locator('[data-live-announcer="assertive"]');
  await expect(politeRegion).toHaveAttribute('role', 'status');
  await expect(politeRegion).toHaveAttribute('aria-live', 'polite');
  await expect(politeRegion).toHaveAttribute('aria-atomic', 'true');
  await expect(assertiveRegion).toHaveAttribute('role', 'alert');
  await expect(assertiveRegion).toHaveAttribute('aria-live', 'assertive');
  await expect(assertiveRegion).toHaveAttribute('aria-atomic', 'true');

  // Vault unlock error: aria-invalid + aria-describedby + role="alert"
  const passphrase = page.locator('#vault-passphrase');
  await passphrase.fill('wrong-pass');
  await page.click('button[type="submit"]');
  const vaultError = page.locator('.form-error[role="alert"]');
  await expect(vaultError).toHaveText('口令无法解开数据密钥');
  await expect(passphrase).toHaveAttribute('aria-invalid', 'true');
  const describedBy = await passphrase.getAttribute('aria-describedby');
  expect(describedBy).toBeTruthy();
  await expect(page.locator(`#${describedBy}`)).toHaveText('口令无法解开数据密钥');

  // Unlock vault and verify CodeBlock repeated identical copy announcements without moving focus
  await passphrase.fill('codesip');
  await page.click('button[type="submit"]');
  await expect(page.locator('.article-title')).toHaveText('MaixCAM INT8 量化部署');

  const copyBtn = page.locator('.code-head button[aria-label="复制代码"]').first();
  await copyBtn.focus();
  await copyBtn.click();
  await expect(politeRegion).toHaveText('代码已复制');
  await expect(copyBtn).toBeFocused();

  // Observe clear-and-reapply mutation on a second consecutive identical copy click
  const reannounceObserved = page.evaluate(() => {
    return new Promise<string[]>((resolve) => {
      const target = document.querySelector('[data-live-announcer="polite"]')!;
      const seen: string[] = [];
      const observer = new MutationObserver(() => {
        seen.push(target.textContent ?? '');
        if (seen.includes('') && seen[seen.length - 1] === '代码已复制') {
          observer.disconnect();
          resolve(seen);
        }
      });
      observer.observe(target, { childList: true, characterData: true, subtree: true });
      setTimeout(() => {
        observer.disconnect();
        resolve(seen);
      }, 1500);
    });
  });
  await copyBtn.click();
  const mutations = await reannounceObserved;
  expect(mutations).toContain('');
  expect(mutations[mutations.length - 1]).toBe('代码已复制');
  await expect(copyBtn).toBeFocused();

  // ThemeWorkshop upload error binding + sync polite announcements (no duplicate role="status")
  const workshop = page.locator('.workshop-docked');
  await expect(workshop.locator('.sync-status-line')).not.toHaveAttribute('role', 'status');
  await workshop.locator('input[type="file"]').setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('not an image'),
  });
  const uploadError = workshop.locator('.form-error[role="alert"]');
  await expect(uploadError).toHaveText('仅支持 JPG / PNG / WebP / AVIF 壁纸');
  await expect(workshop.locator('input[type="file"]')).toHaveAttribute('aria-invalid', 'true');
  await expect(workshop.locator('.upload-wallpaper-btn')).toHaveAttribute('aria-invalid', 'true');
  const uploadDescribedBy = await workshop.locator('input[type="file"]').getAttribute('aria-describedby');
  expect(uploadDescribedBy).toBeTruthy();
  await expect(page.locator(`#${uploadDescribedBy}`)).toHaveText('仅支持 JPG / PNG / WebP / AVIF 壁纸');

  await workshop.locator('.sync-cta').click();
  await expect(politeRegion).toHaveText('已推送至 鸿蒙移动端 (ArkUI) 与桌面端');

  // CommandPalette zero-match announcement without shifting focus
  await page.keyboard.press('Control+k');
  const paletteInput = page.locator('.palette-input input');
  await expect(paletteInput).toBeFocused();
  await paletteInput.fill('zz-no-such-command-zz');
  await expect(page.locator('.palette-empty')).toBeVisible();
  await expect(page.locator('.palette-empty')).not.toHaveAttribute('role', 'status');
  await expect(politeRegion).toHaveText('没有匹配的页面或操作');
  await expect(paletteInput).toBeFocused();
  await page.keyboard.press('Escape');

  // Devices copy and revocation announcements
  await page.locator('.sidebar .nav-item', { hasText: '设备与安全' }).click();
  await page.getByRole('button', { name: '复制配对码' }).click();
  await expect(politeRegion).toHaveText('配对码已复制');
  await page.locator('.device-card button.danger').first().click();
  await expect(politeRegion).toContainText('已吊销设备');

  // Share page decryption announcement (no duplicate role="status" on pill)
  await page.goto(`${workbenchUrl}/s/demo-token`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: '填入演示密钥并解密' }).click();
  await expect(page.locator('.share-status')).toHaveText('已在浏览器内存中解密');
  await expect(page.locator('.share-status')).not.toHaveAttribute('role', 'status');
  await expect(politeRegion).toHaveText('已在浏览器内存中解密');
});

test('web app exposes persistent live regions, AuthScreen and ImportDialog FormField bindings, and empty search announcement', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'Desktop web layout exercises AuthScreen, ImportDialog, and in-document search');

  const origin = 'http://127.0.0.1:4319';
  const status = await (await page.request.get('/api/status')).json();
  const auth = await page.request.post(status.needsSetup ? '/api/auth/setup' : '/api/auth/login', {
    headers: { origin },
    data: {
      username: 'browser',
      password: 'browser-test-password',
      ...(status.needsSetup ? { setupToken: 'browser-test-setup-key' } : {}),
    },
  });
  expect(auth.ok()).toBeTruthy();

  await page.context().clearCookies();
  await page.goto('/');
  const politeRegion = page.locator('[data-live-announcer="polite"]');
  const assertiveRegion = page.locator('[data-live-announcer="assertive"]');
  await expect(politeRegion).toHaveAttribute('role', 'status');
  await expect(politeRegion).toHaveAttribute('aria-live', 'polite');
  await expect(assertiveRegion).toHaveAttribute('role', 'alert');
  await expect(assertiveRegion).toHaveAttribute('aria-live', 'assertive');

  // Verify AuthScreen FormField error binding
  await page.getByRole('button', { name: '账号与退出', exact: true }).click();
  await page
    .getByRole('dialog', { name: '当前账号', exact: true })
    .getByRole('button', { name: '连接同步服务器', exact: true })
    .click();
  await page.getByRole('button', { name: '检查服务器地址', exact: true }).click();
  await expect(politeRegion).toContainText('服务器已连接');
  await page.getByLabel('账号', { exact: true }).fill('browser');
  const usernameInput = page.getByLabel('账号', { exact: true });
  const passwordInput = page.getByLabel('密码', { exact: true });
  await passwordInput.fill('wrong-password');
  await page.getByRole('button', { name: '登录并同步', exact: true }).click();
  await expect(passwordInput).toHaveAttribute('aria-invalid', 'true');
  await expect(usernameInput).toHaveAttribute('aria-invalid', 'true');
  const pwDescribedBy = await passwordInput.getAttribute('aria-describedby');
  expect(pwDescribedBy).toBeTruthy();
  await expect(usernameInput).toHaveAttribute('aria-describedby', pwDescribedBy!);
  const pwError = page.locator(`[id="${pwDescribedBy}"]`);
  await expect(pwError).toHaveAttribute('role', 'alert');
  await expect(pwError).toContainText('账号或密码不正确');

  // Log in and verify ImportDialog FormField error binding + empty in-document search announcement
  await passwordInput.fill('browser-test-password');
  await page.getByRole('button', { name: '登录并同步', exact: true }).click();
  await expect(page.getByRole('button', { name: '账号与退出', exact: true })).toHaveAttribute(
    'title',
    /当前空间：browser/,
  );

  // ImportDialog unsupported file error binding
  await page.getByRole('button', { name: /导入/ }).first().click();
  const importDialog = page.getByRole('dialog');
  await importDialog.getByLabel('导入目标').selectOption('new');
  const fileInput = importDialog.getByLabel('选择 ZIP 文件或 Markdown 文件', { exact: true });
  await fileInput.setInputFiles({
    name: 'bad.bin',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from('binary'),
  });
  await importDialog.getByRole('button', { name: '导入并开始阅读', exact: true }).click();
  await expect(fileInput).toHaveAttribute('aria-invalid', 'true');
  const fileDescribedBy = await fileInput.getAttribute('aria-describedby');
  expect(fileDescribedBy).toBeTruthy();
  const errorId = fileDescribedBy!.split(/\s+/)[0];
  await expect(page.locator(`[id="${errorId}"]`)).toHaveAttribute('role', 'alert');
  await expect(page.locator(`[id="${errorId}"]`)).toContainText('请选择 Markdown、文本或 ZIP 文件');
  await importDialog.getByRole('button', { name: '关闭' }).click();
  await expect(importDialog).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => history.state?.codesipLayer)).toBeUndefined();

  // Create a small note library, open it, and run a zero-match in-document search
  const created = await page.request.post('/api/import?kind=notes&name=a11y-search-test', {
    headers: { origin },
    multipart: {
      file: {
        name: 'note.md',
        mimeType: 'text/markdown',
        buffer: Buffer.from('# Hello\n\nAccessible status announcement test.\n'),
      },
    },
  });
  expect(created.ok()).toBeTruthy();
  const { library } = await created.json();
  try {
    await page.goto(`/#notes/${library.id}?file=note.md`);
    await expect(page.getByRole('heading', { name: 'Hello', exact: true })).toBeVisible();
    await page.getByRole('button', { name: '搜索项目内容', exact: true }).click();
    const searchInput = page.getByLabel('项目内全文搜索', { exact: true });
    await searchInput.fill('zzz-definitely-missing-token-zzz');
    await searchInput.press('Enter');
    await expect(page.locator('.search-results p')).toHaveText('没有找到匹配内容。');
    await expect(page.locator('.search-results p')).not.toHaveAttribute('role', 'status');
    await expect(politeRegion).toHaveText('没有找到匹配内容。');
  } finally {
    await page.request.delete(`/api/libraries/${library.id}`, { headers: { origin } });
  }
});
