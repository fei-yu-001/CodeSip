import { test, expect, type Page } from './fixtures';
import { zipSync, strToU8 } from 'fflate';
import type { Library, Manifest } from '../../shared/types';
const origin = 'http://127.0.0.1:4319';
const zip = (files: Record<string, string>) =>
  Buffer.from(
    zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, strToU8(text)]))),
  );
let library: Library;
const current = '课程/英语/intro.md';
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
  const response = await page.request.post('/api/import?kind=notes&name=树内导入', {
    headers: { origin },
    multipart: {
      file: {
        name: 'fixture.zip',
        mimeType: 'application/zip',
        buffer: zip({
          'root.md': '# Root',
          [current]: '# English',
          '课程/数学/readme.md': '# Maths',
        }),
      },
    },
  });
  expect(response.ok()).toBeTruthy();
  library = (await response.json()).library;
});
test.afterEach(async ({ page }) => {
  await page.request.delete(`/api/libraries/${library.id}`, { headers: { origin } });
});
const manifest = async (page: Page) =>
  (await (await page.request.get(`/api/libraries/${library.id}/manifest`)).json()) as Manifest;
const modal = (page: Page) => page.getByRole('dialog', { name: '导入笔记库' });
async function open(page: Page, mobile: boolean) {
  await page.goto(`/#notes/${library.id}?file=${encodeURIComponent(current)}`);
  await expect(
    page
      .locator('.reader-panel:not([hidden])')
      .getByRole('heading', { name: 'English', exact: true }),
  ).toBeVisible();
  if (mobile) await page.getByRole('button', { name: '打开目录', exact: true }).click();
}
const applied = (page: Page) =>
  page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === '/api/import/tree' &&
      !new URL(r.url()).searchParams.has('preview') &&
      r.request().method() === 'POST',
  );

for (const width of [373, 412, 1440]) {
  test(`imports into current folder and an explicit tree folder without extra projects at ${width}px`, async ({
    page,
  }, info) => {
    test.skip((width === 1440) !== (info.project.name === 'desktop'));
    await page.setViewportSize({ width, height: 915 });
    await open(page, width < 600);
    await page.getByRole('button', { name: '更新项目内容', exact: true }).click();
    const form = modal(page);
    await expect(form.getByLabel('导入目标')).toHaveValue(library.id);
    await expect(form.getByLabel('导入文件夹', { exact: true })).toHaveValue('课程/英语');
    await form.getByLabel('选择 ZIP 文件或 Markdown 文件', { exact: true }).setInputFiles({
      name: '生词.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('word: tree'),
    });
    const saved = applied(page);
    await form.getByRole('button', { name: '更新项目', exact: true }).click();
    expect((await saved).ok()).toBeTruthy();
    await expect(form).toHaveCount(0);
    expect(new URL(page.url()).hash).toContain(encodeURIComponent(current));
    expect((await manifest(page)).files.map((file) => file.path).sort()).toEqual(
      ['root.md', current, '课程/数学/readme.md', '课程/英语/生词.txt'].sort(),
    );
    if (
      width < 600 &&
      !(await page.getByRole('button', { name: '导入文件到 课程/数学', exact: true }).isVisible())
    )
      await page.getByRole('button', { name: '打开目录', exact: true }).click();
    await page.getByRole('button', { name: '导入文件到 课程/数学', exact: true }).click();
    await expect(form.getByLabel('导入文件夹', { exact: true })).toHaveValue('课程/数学');
    await form.getByLabel('选择 ZIP 文件或 Markdown 文件', { exact: true }).setInputFiles({
      name: '资料.zip',
      mimeType: 'application/zip',
      buffer: zip({ '第一章/作业.md': '# Homework' }),
    });
    await page.screenshot({ path: `.local/tree-import-20261202/import-${width}.png` });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    ).toBeTruthy();
    const zipped = applied(page);
    await form.getByRole('button', { name: '更新项目', exact: true }).click();
    expect((await zipped).ok()).toBeTruthy();
    await expect(form).toHaveCount(0);
    const updated = await manifest(page);
    expect(updated.files).toHaveLength(5);
    expect(updated.files.some((file) => file.path === '课程/数学/第一章/作业.md')).toBeTruthy();
    const listing = (await (await page.request.get('/api/libraries')).json())
      .libraries as Library[];
    expect(listing.filter((item) => item.name === '树内导入').map((item) => item.id)).toEqual([
      library.id,
    ]);
  });
}

test('collision preview can skip and stale overwrite is refused before a fresh confirmation', async ({
  page,
  isMobile,
}) => {
  await open(page, isMobile);
  await page.getByRole('button', { name: '更新项目内容', exact: true }).click();
  const form = modal(page);
  await form.getByLabel('选择 ZIP 文件或 Markdown 文件').setInputFiles({
    name: 'intro.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Upload'),
  });
  await form.getByRole('button', { name: '更新项目', exact: true }).click();
  await expect(form.getByRole('region', { name: '同名文件预览' })).toContainText(current);
  expect((await manifest(page)).library.revision).toBe(library.revision);
  await form.getByLabel('同名文件处理', { exact: true }).selectOption('overwrite');
  const remote = await page.request.post(
    `/api/import?kind=notes&mode=merge&libraryId=${library.id}&baseRevision=${library.revision}&directory=${encodeURIComponent('课程/英语')}&conflicts=overwrite`,
    {
      headers: { origin },
      multipart: {
        file: {
          name: 'intro.md',
          mimeType: 'text/markdown',
          buffer: Buffer.from('# Changed on desktop'),
        },
      },
    },
  );
  expect(remote.ok()).toBeTruthy();
  await form.getByRole('button', { name: '确认覆盖并导入' }).click();
  await expect(form.getByRole('alert')).toContainText('项目已更新');
  const source = await page.request.get(
    `/api/libraries/${library.id}/file?path=${encodeURIComponent(current)}`,
  );
  expect(await source.text()).toBe('# Changed on desktop');
  await form.getByRole('button', { name: '更新项目', exact: true }).click();
  await form.getByLabel('同名文件处理', { exact: true }).selectOption('skip');
  await form.getByRole('button', { name: '跳过同名并导入' }).click();
  await expect(form).toHaveCount(0);
  expect((await manifest(page)).library.revision).toBe((await remote.json()).library.revision);
});

test('a different filename does not silently create a project; New is an explicit choice', async ({
  page,
}) => {
  await page.goto('/#notes');
  await page.getByRole('button', { name: '导入笔记', exact: true }).click();
  const form = modal(page);
  await form.getByLabel('选择 ZIP 文件或 Markdown 文件').setInputFiles({
    name: '独立文件.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Explicit new'),
  });
  await expect(form.getByRole('button', { name: '导入并开始阅读' })).toBeDisabled();
  await form.getByLabel('导入目标').selectOption('new');
  await expect(form.getByRole('button', { name: '导入并开始阅读' })).toBeEnabled();
  const response = applied(page);
  await form.getByRole('button', { name: '导入并开始阅读' }).click();
  const result = await response;
  expect(result.ok()).toBeTruthy();
  const created = (await result.json()).library;
  try {
    await expect(form).toHaveCount(0);
    await expect(
      page.locator('.reader-panel:not([hidden])').getByRole('heading', { name: 'Explicit new' }),
    ).toBeVisible();
    expect(created.id).not.toBe(library.id);
  } finally {
    await page.request.delete(`/api/libraries/${created.id}`, { headers: { origin } });
  }
});

test('native source receipt keeps the active library and folder even when its inferred kind differs', async ({
  page,
  isMobile,
}) => {
  await page.addInitScript(() => {
    const source = 'window.__importExecuted = true;';
    const state = { pending: false };
    (window as any).__sourceReceipt = state;
    window.CodeSipFiles = {
      version: () => 1,
      snapshot: () => '{}',
      pendingImport: () =>
        state.pending
          ? JSON.stringify({ id: 'source-file-000000001', name: 'example.js', size: source.length })
          : '',
      acknowledgeImport: () => {
        state.pending = false;
        return true;
      },
      read: () => btoa(source),
      openLibrary: () => false,
      share: () => false,
      shareText: () => false,
      shareStatus: () => '',
      close: () => false,
    };
  });
  await open(page, false);
  await page.evaluate(() => {
    (window as any).__sourceReceipt.pending = true;
    window.dispatchEvent(new Event('focus'));
  });
  const form = modal(page);
  await expect(form).toBeVisible();
  await expect(form.getByLabel('导入目标')).toHaveValue(library.id);
  await expect(form.getByLabel('导入文件夹', { exact: true })).toHaveValue('课程/英语');
  await expect(form).toContainText('example.js.zip');
  const response = applied(page);
  await form.getByRole('button', { name: '更新项目', exact: true }).click();
  expect((await response).ok()).toBeTruthy();
  await expect(form).toHaveCount(0);
  const updated = await manifest(page);
  expect(updated.library.kind).toBe('notes');
  expect(updated.files).toHaveLength(4);
  expect(updated.files.some((file) => file.path === '课程/英语/example.js')).toBeTruthy();
  await page.goto(`/#notes/${library.id}?file=${encodeURIComponent('课程/英语/example.js')}`);
  await expect(page.locator('.reader-panel:not([hidden]) .cm-content')).toContainText(
    'window.__importExecuted',
  );
  expect(await page.evaluate(() => (window as any).__importExecuted)).toBeUndefined();
});

test('an older server cannot fall back to replacing the project during tree import', async ({
  page,
  isMobile,
}) => {
  await open(page, isMobile);
  let legacyWrites = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/import')
      legacyWrites++;
  });
  await page.route('**/api/import/tree?*', (route) =>
    route.fulfill({ status: 404, json: { error: '接口不存在' } }),
  );
  await page.getByRole('button', { name: '更新项目内容', exact: true }).click();
  const form = modal(page);
  await form.getByLabel('选择 ZIP 文件或 Markdown 文件').setInputFiles({
    name: 'extra.zip',
    mimeType: 'application/zip',
    buffer: zip({ 'new.md': '# New' }),
  });
  await form.getByRole('button', { name: '更新项目', exact: true }).click();
  await expect(form.getByRole('alert')).toContainText('服务端尚未支持目录导入');
  expect((await manifest(page)).library.revision).toBe(library.revision);
  expect(legacyWrites).toBe(0);
});

test('folder toggle and import buttons are sibling controls with full keyboard operability', async ({
  page,
  isMobile,
}) => {
  await open(page, isMobile);
  const tree = page.locator('.tree');
  await expect(tree.locator('summary, details')).toHaveCount(0);
  const nestedInteractive = await tree.evaluate(
    (root) =>
      root.querySelectorAll(
        'button button, button a[href], button summary, summary button, a[href] button',
      ).length,
  );
  expect(nestedInteractive).toBe(0);

  const mathToggle = tree.locator('.tree-folder-toggle').filter({ hasText: /^数学$/ });
  const mathImport = tree.getByRole('button', { name: '导入文件到 课程/数学', exact: true });
  await expect(mathToggle).toHaveAttribute('aria-expanded', 'false');
  const controlsId = await mathToggle.getAttribute('aria-controls');
  expect(controlsId).toBeTruthy();
  await expect(page.locator(`[id="${controlsId}"]`)).toBeHidden();
  await expect(tree.locator('.tree-file').filter({ hasText: 'readme.md' })).toHaveCount(0);

  await mathToggle.focus();
  await expect(mathToggle).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(mathToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(tree.locator('.tree-file').filter({ hasText: 'readme.md' })).toBeVisible();

  await page.keyboard.press('Space');
  await expect(mathToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(tree.locator('.tree-file').filter({ hasText: 'readme.md' })).toHaveCount(0);

  await page.keyboard.press('Tab');
  await expect(mathImport).toBeFocused();
  await page.keyboard.press('Enter');
  const form = modal(page);
  await expect(form).toBeVisible();
  await expect(form.getByLabel('导入文件夹', { exact: true })).toHaveValue('课程/数学');
  await expect(mathToggle).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('Escape');
  await expect(form).toHaveCount(0);

  await page.getByLabel('筛选文件').fill('readme');
  await expect(mathToggle).toHaveAttribute('aria-expanded', 'true');
  await mathToggle.click();
  await expect(mathToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(tree.locator('.tree-file').filter({ hasText: 'readme.md' })).toBeVisible();
});
