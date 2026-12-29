import { test, expect } from './fixtures';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { strToU8, zipSync } from 'fflate';

const localOrigin = 'https://codesip-local.invalid';
const webDist = path.resolve('dist/web');
const mimeByExt: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.zip': 'application/zip',
};
const byosCookies: string[] = [];

test.use({ serviceWorkers: 'block' });

async function openAccount(page: import('@playwright/test').Page) {
  const sidebarAccount = page.getByRole('button', { name: '账号与退出', exact: true });
  if (await sidebarAccount.isVisible().catch(() => false)) {
    await sidebarAccount.click();
    return;
  }
  await page.getByRole('button', { name: '阅读工具', exact: true }).click();
  await page.getByRole('button', { name: '账号与退出', exact: true }).click();
}

test.beforeEach(async ({ page }) => {
  byosCookies.length = 0;
  await page.route(`${localOrigin}/**`, async (route) => {
    const url = new URL(route.request().url());
    const rel = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
    const filePath = path.resolve(webDist, rel);
    if (!filePath.startsWith(webDist + path.sep) && filePath !== webDist) {
      await route.fulfill({ status: 404, body: '' });
      return;
    }
    try {
      const body = await readFile(filePath);
      const ext = path.extname(filePath).toLowerCase();
      await route.fulfill({
        status: 200,
        contentType: mimeByExt[ext] || 'application/octet-stream',
        body,
      });
    } catch {
      await route.fulfill({ status: 404, body: '' });
    }
  });
  await page.route('https://byos.example.test/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const headers = await request.allHeaders();
    delete headers.host;
    if (url.pathname === '/api/libraries') byosCookies.push(headers.cookie || '');
    const response = await page.request.fetch(`http://127.0.0.1:4319${url.pathname}${url.search}`, {
      method: request.method(),
      headers,
      data: request.postDataBuffer() || undefined,
    });
    await route.fulfill({ response });
  });
});

test('packaged-local app imports a ZIP, reads and edits it without requesting a server session', async ({ page, context }, info) => {
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 320, height: 568 });
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  await page.goto(`${localOrigin}/index.html`);
  await expect(page.getByRole('heading', { name: '代码项目', exact: true })).toBeVisible();
  expect(requests.some((url) => /\/api\/(status|session|libraries)/.test(url))).toBe(false);

  const archive = zipSync({
    'demo/README.md': strToU8('# 本机项目\n\n无需账号或服务器即可阅读。'),
    'demo/src/main.ts': strToU8('export const answer = 42;'),
    'demo/.env.local': strToU8('not imported'),
  });
  await page.getByRole('button', { name: '导入项目', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '导入本机代码项目', exact: true });
  await dialog.getByLabel('选择 ZIP 文件或文档').setInputFiles({
    name: 'demo.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from(archive),
  });
  await expect(dialog.getByText('已验证 2 个文件')).toBeVisible();
  const submit = dialog.getByRole('button', { name: '导入并开始阅读', exact: true });
  await expect(submit).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole('button', { name: '关闭', exact: true })).toBeInViewport({ ratio: 1 });
  await submit.click();
  await expect(page.getByRole('heading', { name: '本机项目', exact: true })).toBeVisible();
  await expect(page.locator('.document-body')).toContainText('无需账号或服务器即可阅读');
  expect(requests.some((url) => new URL(url).origin !== localOrigin)).toBe(false);

  await page.getByRole('button', { name: '批注', exact: true }).click();
  await page.getByRole('textbox', { name: '批注内容' }).fill('本机批注');
  await page.getByRole('button', { name: '保存批注', exact: true }).click();
  await expect(page.locator('.annotation-pill')).toContainText('本机批注');
  expect(requests.some((url) => /\/api\/libraries\//.test(url))).toBe(false);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: '本机项目', exact: true })).toBeVisible();
  await expect(page.locator('.document-body')).toContainText('无需账号或服务器即可阅读');
  await expect(page.locator('.annotation-pill')).toContainText('本机批注');
  expect(requests.some((url) => /\/api\//.test(url))).toBe(false);
});

test('packaged-local app exposes an optional BYOS server and no web app update controls', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('codesip:server-url', 'https://byos.example.test'));
  await page.goto(`${localOrigin}/index.html`);
  await page.getByRole('button', { name: '账号与退出' }).click();
  const account = page.getByRole('dialog', { name: '当前账号', exact: true });
  await account.getByRole('button', { name: '连接同步服务器', exact: true }).click();
  await expect(page.getByRole('heading', { name: '欢迎回来', exact: true })).toBeVisible();
  await expect(page.getByLabel('同步服务器')).toHaveValue('https://byos.example.test');
  await page.getByRole('button', { name: '检查服务器地址', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('服务器已连接');
  await expect(page.locator('meta[name="codesip-version"]')).toHaveAttribute('content', /.+/);
  await expect(page.getByText('检查应用更新')).toHaveCount(0);
});

test('BYOS CORS supports preflight, account setup, credentials and preserves the local space', async ({ page }) => {
  const status = await page.request.get('/api/status').then((response) => response.json());
  if (status.needsSetup) {
    const setup = await page.request.post('/api/auth/setup', {
      headers: { origin: 'http://127.0.0.1:4319' },
      data: {
        username: 'browser',
        password: 'browser-test-password',
        setupToken: 'browser-test-setup-key',
      },
    });
    expect(setup.ok()).toBeTruthy();
  }
  await page.addInitScript(() => localStorage.setItem('codesip:server-url', 'https://byos.example.test'));
  await page.goto(`${localOrigin}/index.html`);
  const archive = zipSync({ 'README.md': strToU8('# 保留本机项目\n\n本机资料不随云账号退出而删除。') });
  await page.getByRole('button', { name: '导入项目', exact: true }).click();
  const localImport = page.getByRole('dialog', { name: '导入本机代码项目', exact: true });
  await localImport.getByLabel('选择 ZIP 文件或文档').setInputFiles({
    name: 'keep-local.zip', mimeType: 'application/zip', buffer: Buffer.from(archive),
  });
  await expect(localImport.getByText('已验证 1 个文件')).toBeVisible();
  await localImport.getByRole('button', { name: '导入并开始阅读', exact: true }).click();
  await expect(page.getByRole('heading', { name: '保留本机项目', exact: true })).toBeVisible();

  await openAccount(page);
  await page.getByRole('dialog', { name: '当前账号', exact: true })
    .getByRole('button', { name: '连接同步服务器', exact: true })
    .click();
  await page.getByRole('button', { name: '检查服务器地址', exact: true }).click();
  await page.getByLabel('账号', { exact: true }).fill('browser');
  await page.getByLabel('密码', { exact: true }).fill('browser-test-password');
  await page.getByRole('button', { name: '登录并同步', exact: true }).click();
  await expect(page.getByRole('button', { name: '账号与退出' })).toBeVisible();
  await expect.poll(() => byosCookies.some((cookie) => cookie.includes('codesip_session='))).toBe(true);
  const localLibraries = await page.evaluate(() => new Promise<any[]>((resolve, reject) => {
    const request = indexedDB.open('codesip-reader', 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const transaction = request.result.transaction('cache', 'readonly');
      const read = transaction.objectStore('cache').get('codesip-local-device:libraries');
      read.onsuccess = () => resolve(read.result || []);
      read.onerror = () => reject(read.error);
    };
  }));
  expect(localLibraries.some((library) => library.name === 'keep-local')).toBe(true);
});
