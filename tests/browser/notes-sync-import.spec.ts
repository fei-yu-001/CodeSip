import { test, expect, type Page } from '@playwright/test';
import type { Library, Manifest } from '../../shared/types';
import { readerControl, closeReaderTools } from './reader-controls';

const origin = 'http://127.0.0.1:4319';
const active = (page: Page) => page.locator('.reader-panel:not([hidden])');
let ids: string[] = [];
let userId = '';
test.beforeEach(async ({ page }) => {
  ids = [];
  const setup = (await (await page.request.get('/api/status')).json()).needsSetup;
  const response = await page.request.post(setup ? '/api/auth/setup' : '/api/auth/login', {
    headers: { origin },
    data: {
      username: 'browser',
      password: 'browser-test-password',
      ...(setup ? { setupToken: 'browser-test-setup-key' } : {}),
    },
  });
  expect(response.ok()).toBeTruthy();
  userId = (await response.json()).user.id;
});
test.afterEach(async ({ page, context }) => {
  await context.setOffline(false);
  for (const id of ids) {
    const result = await page.request.delete(`/api/libraries/${id}`, { headers: { origin } });
    expect([200, 404]).toContain(result.status());
  }
});
async function importUI(page: Page, name: string, text: string, target?: string): Promise<Library> {
  await page.goto('/#notes');
  await page.getByRole('button', { name: '导入笔记', exact: true }).click();
  const modal = page.getByRole('dialog', { name: '导入笔记库' });
  const picker = modal.getByLabel('选择 ZIP 文件或 Markdown 文件', { exact: true });
  await expect(picker).toHaveAttribute('accept', /\.md/);
  await picker.setInputFiles({ name, mimeType: 'text/markdown', buffer: Buffer.from(text) });
  await modal.getByLabel('导入目标').selectOption(target || 'new');
  if (target) await expect(modal).toContainText('仅新增或更新同名笔记');
  const responsePromise = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/import/tree' &&
      !new URL(response.url()).searchParams.has('preview') &&
      response.request().method() === 'POST',
  );
  await modal
    .getByRole('button', { name: target ? '更新项目' : '导入并开始阅读', exact: true })
    .click();
  if (target) {
    await expect
      .poll(
        async () =>
          (await modal.count()) === 0 ||
          (await modal.getByRole('region', { name: '同名文件预览' }).count()) > 0,
      )
      .toBeTruthy();
    if (await modal.count()) {
      await modal.getByLabel('同名文件处理', { exact: true }).selectOption('overwrite');
      await modal.getByRole('button', { name: '确认覆盖并导入' }).click();
    }
  }
  const response = await responsePromise;
  expect(response.ok()).toBeTruthy();
  const library = (await response.json()).library as Library;
  if (!ids.includes(library.id)) ids.push(library.id);
  await expect(modal).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => history.state?.codesipLayer)).toBeUndefined();
  return library;
}
async function remoteNote(page: Page, name: string, text: string): Promise<Library> {
  const response = await page.request.post(
    `/api/import?kind=notes&name=${encodeURIComponent(name)}`,
    {
      headers: { origin },
      multipart: {
        file: { name: 'note.md', mimeType: 'text/markdown', buffer: Buffer.from(text) },
      },
    },
  );
  expect(response.ok()).toBeTruthy();
  const library = (await response.json()).library as Library;
  ids.push(library.id);
  return library;
}
async function synchronize(page: Page) {
  await closeReaderTools(page);
  await (await readerControl(page, '同步')).click();
  await expect(page.getByRole('button', { name: '正在同步', exact: true })).toHaveCount(0, {
    timeout: 30000,
  });
  await closeReaderTools(page);
  await expect(page.locator('.toast')).toContainText('同步完成');
}

for (const width of [373, 412, 1440]) {
  test(`Markdown imports and updates preserve sibling notes and read offline at ${width}px`, async ({
    page,
    context,
  }, info) => {
    test.skip((width === 1440) !== (info.project.name === 'desktop'));
    await page.setViewportSize({ width, height: 915 });
    const first = await importUI(page, '背诵.md', '# 第一版背诵\n\n原文内容');
    await expect(
      active(page).getByRole('heading', { name: '第一版背诵', exact: true }),
    ).toBeVisible();
    const sibling = await importUI(page, '补充.md', '# 补充笔记\n\n必须保留', first.id);
    expect(sibling.id).toBe(first.id);
    await expect(
      active(page).getByRole('heading', { name: '补充笔记', exact: true }),
    ).toBeVisible();
    const next = await importUI(page, '背诵.md', '# 第二版背诵\n\n更新后的原文', first.id);
    expect(next.id).toBe(first.id);
    expect(next.fileCount).toBe(2);
    await expect(
      active(page).getByRole('heading', { name: '第二版背诵', exact: true }),
    ).toBeVisible();
    const manifest = (await (
      await page.request.get(`/api/libraries/${first.id}/manifest`)
    ).json()) as Manifest;
    expect(manifest.files.map((file) => file.path).sort()).toEqual(['背诵.md', '补充.md'].sort());
    await context.setOffline(true);
    await page.goto(`/#notes/${first.id}?file=${encodeURIComponent('补充.md')}`);
    await expect(
      active(page).getByRole('heading', { name: '补充笔记', exact: true }),
    ).toBeVisible();
    await page.goto(`/#notes/${first.id}?file=${encodeURIComponent('背诵.md')}`);
    await expect(
      active(page).getByRole('heading', { name: '第二版背诵', exact: true }),
    ).toBeVisible();
    await page.screenshot({ path: `.local/notes-sync-import-20261128/markdown-${width}.png` });
  });

  test(`sync in another reader pulls saved notes whose first metadata fetch failed at ${width}px`, async ({
    page,
    context,
  }, info) => {
    test.skip((width === 1440) !== (info.project.name === 'desktop'));
    await page.setViewportSize({ width, height: 915 });
    const first = await remoteNote(page, '当前项目', '# 当前阅读');
    const second = await remoteNote(page, '远端复习', '# 旧版复习');
    const blockMetadata = new RegExp(`/api/libraries/${second.id}/(annotations|document-copy)\\?`);
    await page.route(blockMetadata, (route) => route.abort());
    await page.goto(`/#notes/${second.id}?file=note.md`);
    await expect(
      active(page).getByRole('heading', { name: '旧版复习', exact: true }),
    ).toBeVisible();
    await page.goto(`/#notes/${first.id}?file=note.md`);
    await expect(
      active(page).getByRole('heading', { name: '当前阅读', exact: true }),
    ).toBeVisible();
    await page.unroute(blockMetadata);
    const records = await page.evaluate(
      ({ uid, id }) =>
        Object.keys(localStorage).filter(
          (key) =>
            key.startsWith(`codesip:annotations:v2:${uid}:${id}:`) ||
            key.startsWith(`codesip:document:v2:${uid}:${id}:`),
        ),
      { uid: userId, id: second.id },
    );
    expect(records).toEqual([]);
    const tokenResponse = await page.request.post(`/api/libraries/${second.id}/token`, {
      headers: { origin },
    });
    expect(tokenResponse.ok()).toBeTruthy();
    const token = (await tokenResponse.json()).token;
    const patch = await page.request.post(`/api/libraries/${second.id}/sync`, {
      headers: { authorization: `Bearer ${token}` },
      data: {
        baseRevision: second.revision,
        deleted: [],
        upserts: [
          { path: 'note.md', content: Buffer.from('# 远端更新已到手机').toString('base64') },
          { path: 'unread.md', content: Buffer.from('# 未打开的笔记').toString('base64') },
        ],
      },
    });
    expect(patch.ok()).toBeTruthy();
    const fetched: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.pathname === `/api/libraries/${second.id}/file`)
        fetched.push(url.searchParams.get('path')!);
    });
    await synchronize(page);
    expect(fetched).toEqual(['note.md']);
    await synchronize(page);
    expect(fetched).toEqual(['note.md']);
    await context.setOffline(true);
    await page.goto(`/#notes/${second.id}?file=note.md`);
    await expect(
      active(page).getByRole('heading', { name: '远端更新已到手机', exact: true }),
    ).toBeVisible();
    await page.screenshot({ path: `.local/notes-sync-import-20261128/synced-${width}.png` });
  });
}
