import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { readerControl, closeReaderTools } from './reader-controls';
import type { Library } from '../../shared/types';

const origin = 'http://127.0.0.1:4319';
const previousSync = '2026-12-01T00:00:00.000Z';
const builtVersion = readFileSync('dist/web/index.html', 'utf8').match(
  /name="codesip-version" content="([^"]+)"/,
)?.[1];
let userId: string;
let libraryIds: string[];
test.beforeEach(async ({ page }) => {
  libraryIds = [];
  const status = await (await page.request.get('/api/status')).json();
  const response = await page.request.post(
    status.needsSetup ? '/api/auth/setup' : '/api/auth/login',
    {
      headers: { origin },
      data: {
        username: 'browser',
        password: 'browser-test-password',
        ...(status.needsSetup ? { setupToken: 'browser-test-setup-key' } : {}),
      },
    },
  );
  expect(response.ok()).toBeTruthy();
  userId = (await response.json()).user.id;
});
test.afterEach(async ({ page }) => {
  for (const id of libraryIds) {
    const response = await page.request.delete(`/api/libraries/${id}`, { headers: { origin } });
    expect([200, 204, 404]).toContain(response.status());
  }
});
async function project(page: Page): Promise<Library> {
  const response = await page.request.post('/api/import?kind=notes&name=stability-fixture', {
    headers: { origin },
    multipart: {
      file: {
        name: 'note.md',
        mimeType: 'text/markdown',
        buffer: Buffer.from('# 合成原文\n\n只用于验证，原文保持不变。'),
      },
    },
  });
  expect(response.ok()).toBeTruthy();
  const library = (await response.json()).library;
  libraryIds.push(library.id);
  await page.goto(`/#notes/${library.id}?file=note.md`);
  expect(builtVersion).toBeTruthy();
  await expect(page.locator('meta[name="codesip-version"]')).toHaveAttribute(
    'content',
    builtVersion!,
  );
  await expect(page.getByRole('heading', { name: '合成原文', exact: true })).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        ({ userId, id }) =>
          localStorage.getItem(`codesip:document-loaded:v2:${userId}:${id}:note.md`),
        { userId, id: library.id },
      ),
    )
    .toBe('1');
  await cache(page, `${userId}:last-sync`, previousSync);
  return library;
}
async function cache(page: Page, key: string, value?: string) {
  return page.evaluate(
    async ({ key, value }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('codesip-reader', 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        return await new Promise((resolve, reject) => {
          const tx = db.transaction('cache', value === undefined ? 'readonly' : 'readwrite');
          const store = tx.objectStore('cache');
          const request = value === undefined ? store.get(key) : store.put(value, key);
          tx.oncomplete = () => resolve(request.result);
          tx.onerror = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    },
    { key, value },
  );
}
async function start(page: Page) {
  await (await readerControl(page, '同步')).click();
  await closeReaderTools(page);
  await expect(page.getByRole('button', { name: '取消同步', exact: true })).toHaveCount(0, {
    timeout: 30000,
  });
}

for (const width of [373, 412, 1440]) {
  test(`a memory-only draft survives failed synchronization and can retry at ${width}`, async ({
    page,
  }, info) => {
    test.skip((width === 1440) !== (info.project.name === 'desktop'));
    await page.setViewportSize({ width, height: 915 });
    const library = await project(page);
    const key = `codesip:document:v2:${userId}:${library.id}:note.md`;
    await page.evaluate((key) => {
      (window as any).__fullDocumentStorage = true;
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (name, value) {
        if (this === localStorage && name === key && (window as any).__fullDocumentStorage)
          throw new DOMException('Synthetic full document storage', 'QuotaExceededError');
        return set.call(this, name, value);
      };
    }, key);
    await page.getByRole('button', { name: '编辑文档', exact: true }).click();
    const editor = page.getByRole('dialog', { name: '编辑文档', exact: true });
    await editor.getByRole('textbox', { name: '文档内容' }).fill('# 尚未落盘的合成草稿');
    await expect(editor).toContainText('草稿尚未保存到本机');
    expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBeNull();
    const downloaded = page.waitForEvent('download');
    await editor.getByRole('button', { name: '下载备份', exact: true }).click();
    expect((await downloaded).suggestedFilename()).toBe('note-我的编辑版.md');
    await editor.getByRole('button', { name: '返回阅读', exact: true }).click();
    await expect(editor).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => history.state?.codesipLayer)).toBeUndefined();
    await page.evaluate(() => {
      location.hash = '#notes';
    });
    await expect(page.locator('.dashboard')).toBeVisible();
    await start(page);
    const result = page.getByRole('region', { name: '同步结果' });
    await expect(result).toContainText('1 个项目尚未同步完成');
    expect(await cache(page, `${userId}:last-sync`)).toBe(previousSync);
    const remote = () =>
      page.request
        .get(`/api/libraries/${library.id}/document-copy?path=note.md`)
        .then((r) => r.json());
    expect((await remote()).copy).toBeNull();
    await page.evaluate(() => {
      (window as any).__fullDocumentStorage = false;
    });
    await result.getByRole('button', { name: '重试未完成项目', exact: true }).click();
    await expect(page.getByRole('button', { name: '取消同步', exact: true })).toHaveCount(0, {
      timeout: 30000,
    });
    await expect(result).toHaveCount(0);
    expect((await remote()).copy.content).toBe('# 尚未落盘的合成草稿');
    expect(await cache(page, `${userId}:last-sync`)).not.toBe(previousSync);
    const source = await page.request.get(`/api/libraries/${library.id}/file?path=note.md`);
    expect(await source.text()).toBe('# 合成原文\n\n只用于验证，原文保持不变。');
    await page.reload();
    await page.goto(`/#notes/${library.id}?file=note.md`);
    await expect(
      page.getByRole('heading', { name: '尚未落盘的合成草稿', exact: true }),
    ).toBeVisible();
  });

  test(`a retained draft keeps an unfinished status without publishing a successful sync at ${width}`, async ({
    page,
  }, info) => {
    test.skip((width === 1440) !== (info.project.name === 'desktop'));
    await page.setViewportSize({ width, height: 915 });
    const library = await project(page);
    await page.getByRole('button', { name: '编辑文档', exact: true }).click();
    const editor = page.getByRole('dialog', { name: '编辑文档', exact: true });
    await editor.getByRole('textbox', { name: '文档内容' }).fill('# 本机保留草稿');
    await editor.getByRole('button', { name: '保存编辑版', exact: true }).click();
    await expect(editor).toHaveCount(0);
    // Keep this case independent of earlier suites: a long library list once
    // placed the retained archive beneath the fixed sync feedback on phones.
    for (let index = 0; index < 8; index++) {
      const extra = await page.request.post(`/api/import?kind=notes&name=synthetic-list-${index}`, {
        headers: { origin },
        multipart: {
          file: {
            name: 'filler.md',
            mimeType: 'text/markdown',
            buffer: Buffer.from('# 合成长列表'),
          },
        },
      });
      expect(extra.ok()).toBeTruthy();
      libraryIds.push((await extra.json()).library.id);
    }
    const removed = await page.request.delete(`/api/libraries/${library.id}`, {
      headers: { origin },
    });
    expect(removed.ok()).toBeTruthy();
    await page.goto('/#notes');
    await start(page);
    const result = page.getByRole('region', { name: '同步结果' });
    await expect(result).toContainText('1 项本机修改仍待处理');
    expect(await cache(page, `${userId}:last-sync`)).toBe(previousSync);
    const toast = page.getByRole('button', { name: '关闭提示', exact: true });
    if (await toast.isVisible()) await toast.click();
    await expect(result).toBeVisible();
    await expect(page.locator('.local-library-archives > summary')).toHaveText('仅本机保留 (1)');
    await page.screenshot({ path: `.local/stability-20261203/pending-${width}.png` });
    await page.locator('.local-library-archives > summary').click();
    await expect(page.getByRole('region', { name: '仅本机保留的项目', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    // Repeating sync must keep one retained project, and never discard its draft.
    await result.getByRole('button', { name: '重试未完成项目', exact: true }).click();
    await expect(page.getByRole('button', { name: '取消同步', exact: true })).toHaveCount(0, {
      timeout: 30000,
    });
    await expect(result).toContainText('1 项本机修改仍待处理');
    expect(await cache(page, `${userId}:last-sync`)).toBe(previousSync);
    const listing = (await cache(page, `${userId}:libraries`)) as Library[];
    expect(listing.filter((item) => item.id === library.id)).toHaveLength(1);
  });
}
