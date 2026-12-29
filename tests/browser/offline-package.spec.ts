import { test, expect } from './fixtures';
import { createHash } from 'node:crypto';
import { strToU8, zipSync } from 'fflate';

const localOrigin = 'https://codesip-local.invalid';

// Stands in for the Obsidian plugin export: manifest plus files at vault paths.
function offlinePackage(files: Record<string, string>) {
  const entries: Record<string, Uint8Array> = {};
  const listing = Object.entries(files).map(([path, text]) => {
    const bytes = strToU8(text);
    entries[path] = bytes;
    return { path, hash: createHash('sha256').update(bytes).digest('hex'), size: bytes.length };
  });
  entries['.codesip/package.json'] = strToU8(
    JSON.stringify({
      format: 'codesip.offline-package',
      version: 1,
      name: '学习笔记',
      generatedAt: '2026-12-13T00:00:00.000Z',
      files: listing,
    }),
  );
  return zipSync(entries);
}

test.use({ serviceWorkers: 'block' });

test.beforeEach(async ({ page }) => {
  await page.route(`${localOrigin}/**`, async (route) => {
    const url = new URL(route.request().url());
    const response = await page.request.get(`http://127.0.0.1:4319${url.pathname}${url.search}`);
    await route.fulfill({ response });
  });
});

async function importPackage(
  page: import('@playwright/test').Page,
  files: Record<string, string>,
  target?: string,
) {
  await page.goto(`${localOrigin}/index.html#notes`);
  await expect(
    page.getByRole('heading', { name: '学习笔记', exact: true }).first(),
  ).toBeVisible();
  await page.getByRole('button', { name: '导入笔记', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '导入本机笔记', exact: true });
  if (target) await dialog.getByLabel('导入目标').selectOption(target);
  await dialog.getByLabel('选择 ZIP 文件或文档').setInputFiles({
    name: 'CodeSip离线包.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from(offlinePackage(files)),
  });
  await expect(dialog.getByText(/CodeSip 离线包/)).toBeVisible();
  return dialog;
}

test('a mirror update removes stale files but keeps annotations and the personal copy', async ({
  page,
}) => {
  const first = await importPackage(page, {
    '第一课/记录.md': '# 记录\n\n第一版正文。',
    '第二课/草稿.md': '# 草稿\n\n即将从包里移除。',
  });
  await expect(first.getByRole('button', { name: '镜像更新本机库' })).toHaveCount(0);
  await first.getByRole('button', { name: '导入并开始阅读', exact: true }).click();
  // The import opens the first file directly.
  await expect(page.getByRole('heading', { name: '记录', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '批注', exact: true }).click();
  await page.getByRole('textbox', { name: '批注内容' }).fill('镜像后仍要保留的批注');
  await page.getByRole('button', { name: '保存批注', exact: true }).click();
  await expect(page.locator('.annotation-pill')).toContainText('镜像后仍要保留的批注');

  await page.getByRole('button', { name: '编辑文档', exact: true }).click();
  const editor = page.getByRole('dialog', { name: '编辑文档', exact: true });
  await editor.getByRole('textbox', { name: '文档内容' }).fill('# 记录\n\n我的编辑版正文。');
  await editor.getByRole('button', { name: '保存编辑版', exact: true }).click();
  await expect(page.locator('.toast')).toContainText('我的编辑版已保存到本机');
  await expect(page.locator('.document-body')).toContainText('我的编辑版正文');

  const library = await page.evaluate(
    () =>
      new Promise<{ id: string; name: string }[]>((resolve, reject) => {
        const request = indexedDB.open('codesip-reader', 1);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const read = request.result
            .transaction('cache', 'readonly')
            .objectStore('cache')
            .get('codesip-local-device:libraries');
          read.onsuccess = () => resolve(read.result || []);
          read.onerror = () => reject(read.error);
        };
      }),
  );
  const target = library.find((item) => item.name === '学习笔记')!;
  expect(target).toBeTruthy();

  // Mirror: modify one note, drop another, add a third.
  const second = await importPackage(
    page,
    {
      '第一课/记录.md': '# 记录\n\n第二版正文。',
      '第三课/新增.md': '# 新增\n\n新加入的笔记。',
    },
    target.id,
  );
  await expect(second.getByLabel('更新方式')).toHaveValue('mirror');
  await expect(second.getByRole('button', { name: '镜像更新本机库' })).toBeVisible();
  await second.getByRole('button', { name: '镜像更新本机库' }).click();
  await expect(page.locator('.tree')).toContainText('第一课');
  await expect(page.locator('.tree')).toContainText('第三课');
  await expect(page.locator('.tree')).not.toContainText('第二课');

  await expect(page.locator('.document-body')).toContainText('我的编辑版正文');
  await expect(page.locator('.annotation-pill')).toContainText('镜像后仍要保留的批注');

  // Merge mode keeps files that the package no longer lists.
  const third = await importPackage(
    page,
    { '第一课/记录.md': '# 记录\n\n第三版正文。' },
    target.id,
  );
  await third.getByLabel('更新方式').selectOption('merge');
  await third.getByLabel('同名文件处理').selectOption('overwrite');
  await third.getByRole('button', { name: '更新本机项目' }).click();
  await expect(page.locator('.tree')).toContainText('第三课');
  await expect(page.locator('.tree')).toContainText('记录.md');
});

test('a nested mirror removes only in-scope files and collects only unused blobs', async ({ page }) => {
  const first = await importPackage(page, {
    '课程/记录.md': '# 旧内容',
    '课程/原图.png': 'shared bytes',
    '其他/共用.png': 'shared bytes',
    '其他/笔记.md': '# 其他',
  });
  await first.getByRole('button', { name: '导入并开始阅读' }).click();
  await expect(page.getByRole('heading', { name: '旧内容' })).toBeVisible();
  const inspect = () => page.evaluate(async () => {
    const read = <T>(request: IDBRequest<T>) =>
      new Promise<T>((resolve) => { request.onsuccess = () => resolve(request.result); });
    const db = await read(indexedDB.open('codesip-reader', 1));
    const cache = db.transaction('cache').objectStore('cache');
    const [{ id }] = await read(cache.get('codesip-local-device:libraries'));
    const { files } = await read(cache.get('codesip-local-device:manifest:' + id));
    const prefix = 'codesip-local-device:blob:' + id + ':';
    const keys = await read(cache.getAllKeys(IDBKeyRange.bound(prefix, prefix + '\uffff')));
    db.close();
    return {
      id, paths: files.map((file: { path: string }) => file.path).sort(),
      hashes: keys.map((key) => String(key).slice(prefix.length)).sort(),
    };
  });
  const { id } = await inspect();
  for (const [text, removed] of [['# 新内容', 1], ['# 第三版', 0]] as const) {
    const dialog = await importPackage(page, { '记录.md': text }, id);
    await dialog.getByLabel('导入文件夹').fill('课程');
    await expect(dialog.getByText(`将从「课程」移除 ${removed} 个文件`, { exact: false })).toBeVisible();
    await dialog.getByRole('button', { name: '镜像更新本机库' }).click();
    await expect(page.getByRole('heading', { name: text.slice(2), exact: true })).toBeVisible();
    const next = await inspect();
    expect(next.paths).toEqual(['课程/记录.md', '其他/共用.png', '其他/笔记.md'].sort());
    expect(next.hashes).toEqual([text, '# 其他', 'shared bytes'].map((body) =>
      createHash('sha256').update(body).digest('hex')).sort());
  }
});
