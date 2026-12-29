import { test, expect, type Page } from './fixtures';
import { strToU8, zipSync } from 'fflate';

const localOrigin = 'https://codesip-local.invalid';

// The packaged app keeps durable keys in the native sandbox. This spec stands a
// sessionStorage-backed bridge for that sandbox and clears every Web store to
// prove the catalog, annotations and the personal copy come back from it.
test.use({ serviceWorkers: 'block' });

const installBridge = () => {
  const prefix = 'native-record:';
  const blobs = 'native-blob:';
  (window as any).CodeSipStorage = {
    version: () => 1,
    list: () =>
      JSON.stringify(
        Object.keys(sessionStorage)
          .filter((name) => name.startsWith(prefix))
          .map((name) => name.slice(prefix.length))
          .filter((name) => /^[a-f0-9]{64}\.json$/.test(name)),
      ),
    read: (name: string) => sessionStorage.getItem(prefix + name) || '',
    write: (name: string, value: string) => {
      sessionStorage.setItem(prefix + name, value);
      return true;
    },
    remove: (name: string) => {
      sessionStorage.removeItem(prefix + name);
      sessionStorage.removeItem(blobs + name);
      return true;
    },
    listBlobs: (scope: string) => JSON.stringify(Object.keys(sessionStorage)
      .filter((key) => key.startsWith(blobs + scope + '.') && key.endsWith('.blob'))
      .map((key) => key.split('.')[1])),
    writeBlob(name: string, offset: number, size: number, encoded: string) {
      const data = (offset ? sessionStorage.getItem(blobs + name) || '' : '') + encoded;
      if (atob(data).length !== Math.min(offset + 49152, size)) return false;
      sessionStorage.setItem(blobs + name, data);
      return true;
    },
    readBlob(name: string, offset: number, size: number) {
      const data = sessionStorage.getItem(blobs + name);
      if (data === null || atob(data).length !== size) return '';
      return size ? data.slice(offset / 3 * 4, offset / 3 * 4 + 65536) : 'empty';
    },
  };
};

test.beforeEach(async ({ page, context }) => {
  await context.setOffline(true);
  await page.route('**/*', (route) => route.abort());
  await page.route(`${localOrigin}/**`, async (route) => {
    const url = new URL(route.request().url());
    const response = await page.request.get(`http://127.0.0.1:4319${url.pathname}${url.search}`);
    await route.fulfill({ response });
  });
  await page.addInitScript(installBridge);
});

async function clearWebData(page: Page) {
  await page.evaluate(async () => {
    localStorage.clear();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('codesip-reader', 1);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const database = request.result;
        const tx = database.transaction('cache', 'readwrite');
        tx.objectStore('cache').clear();
        tx.oncomplete = () => {
          database.close();
          resolve();
        };
        tx.onabort = () => reject(tx.error);
      };
    });
  });
}

async function importAndAnnotate(page: Page) {
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  await page.goto(`${localOrigin}/index.html#notes`);
  expect(await page.evaluate(() => navigator.onLine)).toBe(false);
  await expect(page.getByRole('heading', { name: '学习笔记', exact: true })).toBeVisible();

  const image = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aJXkAAAAASUVORK5CYII=', 'base64',
  );
  const archive = zipSync({
    'note.md': strToU8('# 沙箱恢复\n\n原始正文。\n\n![附件](pixel.png)'),
    'pixel.png': Buffer.concat([image, Buffer.alloc(50000)]),
  });
  await page.getByRole('button', { name: '导入笔记', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '导入本机笔记', exact: true });
  await dialog.getByLabel('选择 ZIP 文件或文档').setInputFiles({
    name: 'sandbox-note.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from(archive),
  });
  await expect(dialog.getByText('已验证 2 个文件')).toBeVisible();
  await dialog.getByRole('button', { name: '导入并开始阅读', exact: true }).click();
  await expect(page.getByRole('heading', { name: '沙箱恢复', exact: true })).toBeVisible();

  await page.getByRole('button', { name: '批注', exact: true }).click();
  await page.getByRole('textbox', { name: '批注内容' }).fill('沙箱里的批注');
  await page.getByRole('button', { name: '保存批注', exact: true }).click();
  await expect(page.locator('.annotation-pill')).toContainText('沙箱里的批注');
  await expect.poll(() => page.evaluate(() =>
    Object.values(sessionStorage).some((value) => value.includes('沙箱里的批注')),
  )).toBe(true);
  return { dialog, requests };
}

test('an orphaned cloud session flag never contacts an unconfigured server', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  await page.addInitScript(() => {
    localStorage.setItem('codesip:cloud-active', 'true');
    const open = indexedDB.open('codesip-reader', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('cache');
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('cache', 'readwrite');
      tx.objectStore('cache').put({ id: 'old-profile', username: 'previous' }, 'profile');
      tx.oncomplete = () => db.close();
    };
  });
  await page.goto(`${localOrigin}/index.html`);
  await expect(page.getByRole('heading', { name: '代码项目', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '导入项目', exact: true })).toBeEnabled();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(requests.some((url) => /\/api\//.test(url))).toBe(false);
});

test('a damaged native file still leaves its annotations available offline', async ({ page }) => {
  await importAndAnnotate(page);
  await page.evaluate(() => {
    for (const key of Object.keys(sessionStorage).filter((name) => name.startsWith('native-blob:')))
      sessionStorage.setItem(key, btoa('x'.repeat(atob(sessionStorage.getItem(key)!).length)));
  });
  await clearWebData(page);
  await page.reload();
  const notes = page.getByRole('region', { name: '本机批注' });
  await expect(notes).toContainText('沙箱里的批注');
  await expect(notes.locator('blockquote')).toContainText('L1');
  await expect(page.locator('.reader-directory-shortcut')).toBeHidden();
  await expect(page.getByRole('button', { name: '重新导入原文' })).toBeVisible();
});

test('a cleared WebView store rebuilds its catalog and drafts from the native sandbox', async ({
  page,
}) => {
  const { requests } = await importAndAnnotate(page);

  await page.getByRole('button', { name: '编辑文档', exact: true }).click();
  const editor = page.getByRole('dialog', { name: '编辑文档', exact: true });
  await editor.getByRole('textbox', { name: '文档内容' }).fill('# 沙箱恢复\n\n我的编辑版正文。');
  await editor.getByRole('button', { name: '保存编辑版', exact: true }).click();
  await expect(page.locator('.toast')).toContainText('我的编辑版已保存到本机');
  await expect(page.locator('.document-body')).toContainText('我的编辑版正文');
  await page.getByRole('button', { name: '编辑文档', exact: true }).click();
  await editor.getByRole('textbox', { name: '文档内容' }).fill('# 沙箱恢复\n\n新草稿仍在。');
  await expect(editor.getByRole('status')).toHaveText('草稿已保存在本机');
  await expect.poll(() => page.evaluate(() =>
    Object.values(sessionStorage).some((value) => value.includes('新草稿仍在')),
  )).toBe(true);

  // The native copy is written after each Web store succeeds.
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            Object.keys(sessionStorage).filter((key) => key.startsWith('native-record:')).length,
        ),
      { timeout: 15000 },
    )
    .toBeGreaterThanOrEqual(4);
  const mirrored = await page.evaluate(() =>
    Object.keys(sessionStorage)
      .filter((key) => key.startsWith('native-record:'))
      .map((key) => sessionStorage.getItem(key) || '')
      .join('\n'),
  );
  expect(mirrored).toContain('沙箱里的批注');
  expect(mirrored).toContain('我的编辑版正文');
  expect(mirrored).toContain('sandbox-note');

  // Lose every Web store while the app-side copy survives.
  await clearWebData(page);
  // A slow cold start must restore the current route on the first render.
  await page.addInitScript(() => {
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    let first = true;
    crypto.subtle.digest = async (algorithm, data) => {
      if (first) {
        first = false;
        await new Promise((resolve) => setTimeout(resolve, 1650));
      }
      return digest(algorithm, data);
    };
  });
  await page.reload();
  await expect(page.locator('.document-body')).toContainText('新草稿仍在', { timeout: 10000 });
  await expect(page.locator('.annotation-pill')).toContainText('沙箱里的批注');
  await expect(page.getByRole('button', { name: '查看原文', exact: true })).toBeVisible();
  const restored = await page.evaluate(() => {
    const values: string[] = [];
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (key?.startsWith('codesip:')) values.push(localStorage.getItem(key) || '');
    }
    return values.join('\n');
  });
  expect(restored).toContain('沙箱里的批注');
  expect(restored).toContain('我的编辑版正文');
  expect(restored).toContain('新草稿仍在');
  await page.getByRole('button', { name: '查看原文', exact: true }).click();
  await expect(page.locator('.document-body')).toContainText('原始正文。');
  await expect(page.locator('.document-body img')).toHaveJSProperty('naturalWidth', 1);
  await page.getByRole('button', { name: '查看我的编辑版', exact: true }).click();
  await expect(page.locator('.document-body')).toContainText('新草稿仍在');
  await expect(page.locator('.annotation-pill')).toContainText('沙箱里的批注');
  expect(requests.every((url) => new URL(url).origin === localOrigin)).toBe(true);
  expect(requests.some((url) => /\/api\//.test(url))).toBe(false);
});

test('an upgrade backfills existing files before WebView storage is reclaimed', async ({ page }) => {
  await importAndAnnotate(page);
  await page.evaluate(() => {
    for (const key of Object.keys(sessionStorage))
      if (key.startsWith('native-blob:')) sessionStorage.removeItem(key);
  });
  await page.reload();
  await expect.poll(() => page.evaluate(() =>
    Object.keys(sessionStorage).filter((key) => key.startsWith('native-blob:')).length,
  )).toBe(2);
  await clearWebData(page);
  await page.reload();
  await expect(page.locator('.document-body')).toContainText('原始正文。');
  await expect(page.locator('.document-body img')).toHaveJSProperty('naturalWidth', 1);
});
