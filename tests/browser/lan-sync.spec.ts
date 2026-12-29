import { test, expect } from './fixtures';
import { createHash } from 'node:crypto';
import { strToU8, zipSync } from 'fflate';

const localOrigin = 'https://codesip-local.invalid';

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

// Stands in for LanSyncBridge.ets: the page never touches the network and the
// test can assert exactly which pushes reached the computer.
const installBridge = () => {
  const encoder = new TextEncoder();
  const encode = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
  const computer: Record<string, string> = {
    '第一课/记录.md': '# 记录\n\n电脑上的第二版正文。',
    '第三课/新增.md': '# 新增\n\n电脑新增的笔记。',
  };
  const hashes = new Map<string, string>();
  const pushes = { annotations: [] as any[], edits: [] as any[], branch: false,
    downloads: [] as string[], dropReply: false, failDownload: false, unpaired: false };
  (window as any).__lanPushes = pushes;
  (window as any).__lanComputer = computer;
  const ready = (async () => {
    for (const [path, text] of Object.entries(computer)) {
      const digest = await crypto.subtle.digest('SHA-256', encoder.encode(text));
      hashes.set(
        path,
        Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join(''),
      );
    }
  })();
  (window as any).CodeSipLan = {
    version: () => 1,
    unpair: () => { pushes.unpaired = true; },
    pair: (raw: string) => {
      const value = JSON.parse(raw);
      return value.host === '192.168.1.10' && value.port === 4318;
    },
    request: (raw: string, callback: (event: string) => void) => {
      const request = JSON.parse(raw);
      const send = (status: number, body: string) => {
        callback(JSON.stringify({ id: request.id, type: 'headers', status }));
        callback(
          JSON.stringify({ id: request.id, type: 'data', data: encode(encoder.encode(body)) }),
        );
        callback(JSON.stringify({ id: request.id, type: 'end' }));
      };
      const sendBytes = (status: number, bytes: Uint8Array) => {
        callback(JSON.stringify({ id: request.id, type: 'headers', status }));
        callback(JSON.stringify({ id: request.id, type: 'data', data: encode(bytes) }));
        callback(JSON.stringify({ id: request.id, type: 'end' }));
      };
      void (async () => {
        await ready;
        if (request.method === 'GET' && request.path === '/status')
          return send(
            200,
            JSON.stringify({
              app: 'codesip-lan',
              version: 1,
              name: '电脑学习笔记',
              files: Object.keys(computer).length,
            }),
          );
        if (request.method === 'GET' && request.path === '/manifest')
          return send(
            200,
            JSON.stringify({
              files: Object.entries(computer).map(([path, text]) => ({
                path,
                hash: hashes.get(path),
                size: encoder.encode(text).byteLength,
              })),
            }),
          );
        if (request.method === 'GET' && request.path.startsWith('/file?path=')) {
          const path = decodeURIComponent(request.path.slice('/file?path='.length));
          pushes.downloads.push(path);
          if (pushes.failDownload) return send(409, JSON.stringify({ error: '文件已改变，请重试' }));
          const text = computer[path];
          return text === undefined
            ? send(404, '{"error":"找不到文件"}')
            : sendBytes(200, encoder.encode(text));
        }
        if (request.method === 'POST' && request.path === '/annotations') {
          pushes.annotations.push(JSON.parse(request.body));
          return send(200, JSON.stringify({ written: JSON.parse(request.body).files.length }));
        }
        if (request.method === 'POST' && request.path === '/edits') {
          const edit = JSON.parse(request.body);
          pushes.edits.push(edit);
          const current = computer[edit.path] || '';
          const same =
            hashes.get(edit.path) ===
            Array.from(
              new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(current))),
              (byte) => byte.toString(16).padStart(2, '0'),
            ).join('');
          if (current === edit.content || (same && hashes.get(edit.path) === edit.baseHash)) {
            computer[edit.path] = edit.content;
            if (pushes.dropReply) {
              pushes.dropReply = false;
              return callback(JSON.stringify({ id: request.id, type: 'error', code: 'network' }));
            }
            return send(200, JSON.stringify({ mode: 'fast-forward', path: edit.path }));
          }
          pushes.branch = true;
          return send(
            200,
            JSON.stringify({
              mode: 'branch',
              path: edit.path.replace(/\.md$/, '.codesip-edit-20261213-1200.md'),
            }),
          );
        }
        send(404, '{"error":"不支持的请求"}');
      })();
      return 'ok';
    },
  };
};

test.use({ serviceWorkers: 'block' });

test.beforeEach(async ({ page }) => {
  await page.route(`${localOrigin}/**`, async (route) => {
    const url = new URL(route.request().url());
    const response = await page.request.get(`http://127.0.0.1:4319${url.pathname}${url.search}`);
    await route.fulfill({ response });
  });
  await page.addInitScript(installBridge);
});

async function importPackage(page: import('@playwright/test').Page, files: Record<string, string>) {
  await page.goto(`${localOrigin}/index.html#notes`);
  await page.getByRole('button', { name: '导入笔记', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '导入本机笔记', exact: true });
  await dialog.getByLabel('选择 ZIP 文件或文档').setInputFiles({
    name: 'CodeSip离线包.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from(offlinePackage(files)),
  });
  await expect(dialog.getByText(/CodeSip 离线包/)).toBeVisible();
  await dialog.getByRole('button', { name: '导入并开始阅读', exact: true }).click();
}

async function pair(page: import('@playwright/test').Page) {
  await page.goto(`${localOrigin}/index.html#notes`);
  await page.getByRole('button', { name: '局域网同步', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '局域网同步', exact: true });
  await dialog.getByLabel('配对信息').fill(
    JSON.stringify({
      host: '192.168.1.10',
      port: 4318,
      token: 'csl_' + 'a'.repeat(32),
      pairingId: 'pair-test',
      name: '电脑学习笔记',
    }),
  );
  await dialog.getByRole('button', { name: '连接电脑' }).click();
  await expect(dialog.getByText(/已连接：电脑学习笔记/)).toBeVisible();
  await expect(dialog.getByLabel('配对信息')).toHaveCount(0);
  await expect(dialog.getByLabel('本机笔记库')).toHaveValue('');
  await expect(dialog.getByRole('button', { name: '从电脑拉取' })).toBeDisabled();
  await dialog.getByLabel('本机笔记库').selectOption({ index: 1 });
  return dialog;
}

async function saveCopy(page: import('@playwright/test').Page, content = editedNote) {
  await page.getByRole('button', { name: '编辑文档', exact: true }).click();
  const editor = page.getByRole('dialog', { name: '编辑文档', exact: true });
  await editor.getByRole('textbox', { name: '文档内容' }).fill(content);
  await editor.getByRole('button', { name: '保存编辑版', exact: true }).click();
  await expect(page.locator('.toast')).toContainText('我的编辑版已保存到本机');
}

test('pairing pulls modifications and pushes annotations and the personal copy', async ({
  page,
}) => {
  await importPackage(page, {
    '第一课/记录.md': '# 记录\n\n手机上的第一版。',
    '第二课/草稿.md': '# 草稿\n\n电脑上已经删掉。',
  });
  await expect(page.getByRole('heading', { name: '记录', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '批注', exact: true }).click();
  await page.getByRole('textbox', { name: '批注内容' }).fill('要在电脑上留档的批注');
  await page.getByRole('button', { name: '保存批注', exact: true }).click();
  await saveCopy(page);
  const dialog = await pair(page);
  await dialog.getByRole('button', { name: '从电脑拉取' }).click();
  await expect(page.locator('.toast')).toContainText('新增 1，修改 1，移除 1');
  await expect(dialog.getByLabel('本机笔记库')).toHaveValue(/.+/);
  await page
    .getByRole('dialog', { name: '局域网同步', exact: true })
    .getByRole('button', { name: '关闭' })
    .click();

  await page.goto(`${localOrigin}/index.html#notes`);
  await page
    .locator('.library-grid')
    .getByRole('button', { name: /学习笔记/ })
    .first()
    .click();
  await expect(page.locator('.tree')).toContainText('第三课');
  await expect(page.locator('.tree')).not.toContainText('第二课');
  await expect(page.locator('.annotation-pill')).toContainText('要在电脑上留档的批注');
  await expect(page.locator('.document-body')).toContainText('我的编辑版正文');

  await page.goto(`${localOrigin}/index.html#notes`);
  await page.getByRole('button', { name: '局域网同步', exact: true }).click();
  const again = page.getByRole('dialog', { name: '局域网同步', exact: true });
  await again.getByRole('button', { name: '连接电脑' }).click();
  await expect(again.getByText(/已连接：/)).toBeVisible();
  await again.getByLabel('本机笔记库').selectOption({ index: 1 });
  await again.getByRole('button', { name: '推回批注与编辑版' }).click();
  await expect(page.locator('.toast')).toContainText('已推送');
  const pushes = await page.evaluate(() => (window as any).__lanPushes);
  expect(JSON.stringify(pushes.annotations)).toContain('要在电脑上留档的批注');
  expect(JSON.stringify(pushes.edits)).toContain('我的编辑版正文');
  expect(pushes.branch).toBe(true);
  await expect(again.getByText(/电脑上生成了分支/)).toBeVisible();
  expect(await page.evaluate(() => Object.keys(localStorage).some((key) => key.startsWith('codesip:document:v2:')))).toBe(true);
});

const originalNote = '# 记录\n\n电脑上的第二版正文。';
const editedNote = '# 记录\n\n我的编辑版正文。';

async function readLibrary(page: import('@playwright/test').Page, removeBlob = false) {
  return page.evaluate(async (remove) => {
    const open = indexedDB.open('codesip-reader', 1);
    const db = await new Promise<IDBDatabase>((resolve) => { open.onsuccess = () => resolve(open.result); });
    const tx = db.transaction('cache', 'readwrite');
    const cache = tx.objectStore('cache');
    const read = <T>(request: IDBRequest<T>) =>
      new Promise<T>((resolve) => { request.onsuccess = () => resolve(request.result); });
    const [{ id }] = await read(cache.get('codesip-local-device:libraries'));
    const manifest = await read(cache.get('codesip-local-device:manifest:' + id));
    const name = '第一课/记录.md';
    const hash = manifest.files.find((entry: { path: string }) => entry.path === name).hash;
    const key = 'codesip-local-device:blob:' + id + ':' + hash;
    const blob = await read(cache.get(key));
    if (remove) await read(cache.delete(key));
    db.close();
    const copy = localStorage.getItem('codesip:document:v2:codesip-local-device:' + id + ':' + encodeURIComponent(name));
    return { hash, copy, text: await blob?.text(), revision: manifest.library.revision };
  }, removeBlob);
}

test('a lost fast-forward receipt keeps the copy until retry, then advances the local source', async ({ page }) => {
  await importPackage(page, { '第一课/记录.md': originalNote });
  await saveCopy(page);
  const dialog = await pair(page);
  const push = dialog.getByRole('button', { name: '推回批注与编辑版' });
  await page.evaluate(() => { (window as any).__lanPushes.dropReply = true; });
  await push.click();
  await expect(dialog.getByRole('alert')).toContainText('局域网连接失败');
  const failed = await readLibrary(page);
  expect(failed.text).toBe(originalNote);
  expect(failed.copy).toContain('我的编辑版正文');
  await push.click();
  await expect(page.locator('.toast')).toContainText('1 份编辑版');
  const saved = await readLibrary(page);
  expect(saved.copy).toBeNull();
  expect(saved.text).toBe(editedNote);
  expect(saved.hash).toBe(createHash('sha256').update(editedNote).digest('hex'));
  await push.click();
  await expect(page.locator('.toast')).toContainText('0 份编辑版');
  expect(await page.evaluate(() => (window as any).__lanPushes.edits.length)).toBe(2);
  await dialog.getByRole('button', { name: '清除配对' }).click();
  expect(await page.evaluate(() => (window as any).__lanPushes.unpaired)).toBe(true);
  await page.reload();
  await page.locator('.library-grid').getByRole('button', { name: /学习笔记/ }).first().click();
  await expect(page.locator('.document-body')).toContainText('我的编辑版正文');
  await saveCopy(page, editedNote + '\n\n下一次修改');
  expect(JSON.parse((await readLibrary(page)).copy!).copy.baseHash).toBe(saved.hash);
});

test('incremental pull is atomic on failure and restores missing cached originals', async ({ page }) => {
  await importPackage(page, { '第一课/记录.md': originalNote });
  await expect(page.getByRole('heading', { name: '记录', exact: true })).toBeVisible();
  const dialog = await pair(page);
  const pull = dialog.getByRole('button', { name: '从电脑拉取' });
  await page.evaluate(() => { (window as any).__lanPushes.failDownload = true; });
  const initial = await readLibrary(page);
  await pull.click();
  await expect(dialog.getByRole('alert')).toContainText('文件已改变');
  expect(await readLibrary(page)).toEqual(initial);
  await page.evaluate(() => { (window as any).__lanPushes.failDownload = false; });
  await pull.click();
  await expect(page.locator('.toast')).toContainText('新增 1，修改 0，移除 0');
  const updated = await readLibrary(page);
  await pull.click();
  await expect(page.locator('.toast')).toContainText('新增 0，修改 0，移除 0');
  expect(await readLibrary(page, true)).toEqual(updated);
  await pull.click();
  await expect(page.locator('.toast')).toContainText('新增 0，修改 1，移除 0');
  expect((await readLibrary(page)).text).toBe(originalNote);
  expect(await page.evaluate(() => (window as any).__lanPushes.downloads)).toEqual([
    '第三课/新增.md', '第三课/新增.md', '第一课/记录.md',
  ]);
});
