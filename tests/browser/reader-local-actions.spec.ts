import { test, expect, type Page } from './fixtures';
import { zipSync, strToU8 } from 'fflate';
const origin = 'http://127.0.0.1:4319';
const endpoint = 'https://edit-fixture.example/v1/chat/completions';
const reader = (page: Page) => page.locator('.reader-panel:not([hidden])');
const chat = (page: Page) => page.getByRole('dialog', { name: '阅读助手', exact: true });
const oldText = '这是需要更正的说明。';
const newText = '这是阅读助手更正后的说明。';
const note = '# 合成笔记\n\n' + oldText + '\n\n' + '保持阅读位置的段落。\n\n'.repeat(60);
let libraryId = '';
let userId = '';
test.beforeEach(async ({ page }) => {
  const setup = (await (await page.request.get('/api/status')).json()).needsSetup;
  const login = await page.request.post(setup ? '/api/auth/setup' : '/api/auth/login', {
    headers: { origin },
    data: {
      username: 'browser',
      password: 'browser-test-password',
      ...(setup ? { setupToken: 'browser-test-setup-key' } : {}),
    },
  });
  expect(login.ok()).toBeTruthy();
  userId = (await login.json()).user.id;
  const imported = await page.request.post('/api/import?kind=notes&name=local-actions', {
    headers: { origin },
    multipart: {
      file: {
        name: 'actions.zip',
        mimeType: 'application/zip',
        buffer: Buffer.from(
          zipSync({
            '当前/笔记.md': strToU8(note),
            '其他/深层/二级.md': strToU8('# 别的文件'),
            'source.ts': strToU8('export const value = 1;\n'.repeat(100)),
          }),
        ),
      },
    },
  });
  expect(imported.ok()).toBeTruthy();
  libraryId = (await imported.json()).library.id;
});
test.afterEach(async ({ page }) => {
  if (libraryId) await page.request.delete(`/api/libraries/${libraryId}`, { headers: { origin } });
});
async function openNote(page: Page) {
  await page.goto(`/#notes/${libraryId}?file=${encodeURIComponent('当前/笔记.md')}`);
  await expect(reader(page).locator('.markdown-content')).toHaveAttribute(
    'data-render-complete',
    'true',
  );
}
async function setupEdit(page: Page) {
  await reader(page).getByRole('button', { name: '阅读助手 选段提问', exact: true }).click();
  await chat(page).getByRole('button', { name: '阅读助手 API 设置' }).click();
  await chat(page)
    .getByRole('textbox', { name: 'API 地址', exact: true })
    .fill('https://edit-fixture.example/v1');
  await chat(page).getByRole('combobox', { name: '模型', exact: true }).fill('synthetic-model');
  await chat(page).getByLabel('API Key', { exact: true }).fill('synthetic-key');
  await chat(page).getByRole('button', { name: '保存 API 设置' }).click();
  await expect(chat(page).getByRole('checkbox')).toHaveCount(0);
}
async function propose(page: Page) {
  let calls = 0;
  await page.route(endpoint, async (route) => {
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'POST,OPTIONS',
    };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const body = route.request().postDataJSON();
    expect(
      body.tools.some((tool: any) => tool.function.name === 'propose_document_edit'),
    ).toBeTruthy();
    const message =
      ++calls === 1
        ? {
            tool_calls: [
              {
                id: 'edit-1',
                type: 'function',
                function: {
                  name: 'propose_document_edit',
                  arguments: JSON.stringify({ oldText, newText, summary: '更正说明' }),
                },
              },
            ],
          }
        : { content: '修改已准备好，请检查并确认。' };
    await route.fulfill({
      status: 200,
      headers,
      contentType: 'application/json',
      body: JSON.stringify({
        choices: [{ message, finish_reason: calls === 1 ? 'tool_calls' : 'stop' }],
      }),
    });
  });
  await chat(page).getByRole('textbox', { name: '给阅读助手的消息' }).fill('帮我更正这份文档');
  await chat(page).getByRole('button', { name: '发送', exact: true }).click();
  await expect(chat(page).getByRole('region', { name: '阅读助手文档修改' })).toBeVisible();
}
for (const width of [373, 412, 1440]) {
  test(`annotation jump and local AI edit confirmation at ${width}`, async ({ page }, info) => {
    test.skip((width === 1440) !== (info.project.name === 'desktop'));
    await page.setViewportSize({ width, height: 915 });
    await openNote(page);
    await reader(page).getByRole('button', { name: '批注', exact: true }).click();
    await page.getByRole('textbox', { name: '批注内容' }).fill('跳回首段');
    await page.getByRole('button', { name: '保存批注', exact: true }).click();
    await reader(page).locator('.annotation-pill').click();
    await page.getByRole('button', { name: '定位 跳转到原文', exact: true }).click();
    await expect(page.getByRole('dialog', { name: '编辑批注', exact: true })).toBeHidden();
    await expect
      .poll(() =>
        reader(page)
          .locator('article')
          .evaluate((node) => node.scrollTop),
      )
      .toBeLessThan(80);
    await reader(page).getByRole('button', { name: '批注列表', exact: true }).click();
    await page.getByRole('button', { name: '跳转到第 1 行' }).click();
    await expect(page.getByRole('dialog', { name: '批注列表', exact: true })).toBeHidden();
    await setupEdit(page);
    const writes: string[] = [];
    page.on('request', (request) => {
      if (request.method() !== 'GET' && request.url().includes('/api/libraries/'))
        writes.push(request.url());
    });
    await propose(page);
    await expect(reader(page).locator('.markdown-content')).toContainText(oldText);
    await page.screenshot({ path: `.local/reader-features-20261202/edit-preview-${width}.png` });
    expect(writes).toEqual([]);
    await chat(page).getByRole('button', { name: '确认保存编辑版', exact: true }).click();
    await expect(chat(page).getByRole('region', { name: '阅读助手文档修改' })).toBeHidden();
    await chat(page).getByRole('button', { name: '关闭阅读助手' }).click();
    await expect(reader(page).locator('.markdown-content')).toContainText(newText);
    expect(writes).toEqual([]);
    const remote = await page.request.get(
      `/api/libraries/${libraryId}/document-copy?path=${encodeURIComponent('当前/笔记.md')}`,
    );
    expect((await remote.json()).copy).toBeNull();
    const original = await page.request.get(
      `/api/libraries/${libraryId}/file?path=${encodeURIComponent('当前/笔记.md')}`,
    );
    expect(await original.text()).toBe(note);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    ).toBeTruthy();
    await page.reload();
    await expect(reader(page).locator('.markdown-content')).toContainText(newText);
  });
}
test('directory mounts only opened branches and preserves manual collapse across reader updates', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop');
  await openNote(page);
  const other = page
    .locator('.tree details')
    .filter({ has: page.locator(':scope > summary', { hasText: '其他' }) });
  await expect(other).not.toHaveAttribute('open', '');
  await expect(page.locator('.tree').getByText('深层', { exact: true })).toHaveCount(0);
  await other.locator(':scope > summary > span').click();
  await expect(page.locator('.tree').getByText('深层', { exact: true })).toBeVisible();
  await other.locator(':scope > summary > span').click();
  await reader(page).getByRole('button', { name: '阅读设置' }).click();
  await expect(other).not.toHaveAttribute('open', '');
});
test('a stale AI preview cannot overwrite a newer local edit', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await openNote(page);
  await setupEdit(page);
  await propose(page);
  await page.evaluate(
    ({ userId, libraryId }) => {
      const key = `codesip:document:v2:${userId}:${libraryId}:${encodeURIComponent('当前/笔记.md')}`;
      localStorage.setItem(
        key,
        JSON.stringify({
          copy: null,
          draft: { content: '另一标签页的草稿', baseHash: 'a'.repeat(64), expectedUpdatedAt: null },
        }),
      );
    },
    { userId, libraryId },
  );
  await chat(page).getByRole('button', { name: '确认保存编辑版', exact: true }).click();
  await expect(chat(page).getByRole('region', { name: '阅读助手文档修改' })).toContainText(
    '编辑版已变化',
  );
});

test('code annotation jump restores its line without affecting the other file', async ({
  page,
}) => {
  await page.goto(`/#notes/${libraryId}?file=source.ts&line=70`);
  await expect(reader(page).locator('.cm-editor')).toBeVisible();
  await reader(page).getByRole('button', { name: '批注', exact: true }).click();
  await page.getByRole('textbox', { name: '批注内容' }).fill('代码第七十行');
  await page.getByRole('button', { name: '保存批注', exact: true }).click();
  await reader(page).getByRole('button', { name: '批注列表', exact: true }).click();
  const search = page.getByLabel('筛选批注');
  await search.fill('L71');
  await expect(page.getByText('没有匹配的批注')).toBeVisible();
  await search.fill('第七十行');
  await expect(page.locator('.annotation-list-item')).toHaveCount(1);
  await search.fill('L70');
  await page.getByRole('button', { name: '跳转到第 70 行' }).click();
  await expect(page.getByRole('dialog', { name: '批注列表' })).toBeHidden();
  await reader(page)
    .locator('.cm-scroller')
    .evaluate((node) => {
      node.scrollTop = 0;
    });
  await reader(page).locator('.annotation-pill').click();
  await page.getByRole('button', { name: '定位 跳转到原文', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '编辑批注', exact: true })).toBeHidden();
  await expect
    .poll(() =>
      reader(page)
        .locator('.cm-scroller')
        .evaluate((node) => node.scrollTop),
    )
    .toBeGreaterThan(600);
  await expect(reader(page).locator('.annotation-pill')).toContainText('L70');
});

test('confirmed edits work without the sync service and preserve an existing local draft', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop');
  await openNote(page);
  await reader(page).getByRole('button', { name: '编辑文档', exact: true }).click();
  const editor = page.getByRole('dialog', { name: '编辑文档', exact: true });
  await editor.getByRole('textbox', { name: '文档内容' }).fill(note + '\n我的已有草稿');
  await editor.getByRole('button', { name: '返回阅读', exact: true }).click();
  await setupEdit(page);
  await propose(page);
  let syncRequests = 0;
  await page.route('**/api/**', async (route) => {
    syncRequests++;
    await route.abort();
  });
  await chat(page).getByRole('button', { name: '确认保存编辑版', exact: true }).click();
  await expect(chat(page).getByRole('region', { name: '阅读助手文档修改' })).toBeHidden();
  await chat(page).getByRole('button', { name: '关闭阅读助手' }).click();
  await expect(reader(page).locator('.markdown-content')).toContainText(newText);
  await expect(reader(page).locator('.markdown-content')).toContainText('我的已有草稿');
  expect(syncRequests).toBe(0);
});

test('a changed source version invalidates the preview before saving', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await openNote(page);
  await setupEdit(page);
  await propose(page);
  await page.evaluate(
    async ({ userId, libraryId }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('codesip-reader', 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('cache', 'readwrite');
        const store = tx.objectStore('cache');
        const key = `${userId}:manifest:${libraryId}`;
        const request = store.get(key);
        request.onsuccess = () => {
          const manifest = request.result;
          manifest.files.find((file: { path: string }) => file.path === '当前/笔记.md').hash =
            'f'.repeat(64);
          store.put(manifest, key);
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    },
    { userId, libraryId },
  );
  await chat(page).getByRole('button', { name: '确认保存编辑版', exact: true }).click();
  await expect(chat(page).getByRole('region', { name: '阅读助手文档修改' })).toContainText(
    '文档版本已变化',
  );
  await expect(reader(page).locator('.markdown-content')).toContainText(oldText);
});

test('Qiqi edits need no permission checkbox and can be undone without touching the imported note', async ({
  page,
}) => {
  await openNote(page);
  await setupEdit(page);
  await propose(page);
  await chat(page).getByRole('button', { name: '确认保存编辑版', exact: true }).click();
  await expect(reader(page).locator('.markdown-content')).toContainText(newText);
  await expect(chat(page).getByRole('button', { name: '撤回这次修改' })).toBeVisible();
  await chat(page).getByRole('button', { name: '撤回这次修改' }).click();
  await expect(reader(page).locator('.markdown-content')).toContainText(oldText);
  await expect(reader(page).locator('.markdown-content')).not.toContainText(newText);
  expect(
    await (
      await page.request.get(
        `/api/libraries/${libraryId}/file?path=${encodeURIComponent('当前/笔记.md')}`,
      )
    ).text(),
  ).toBe(note);
});
