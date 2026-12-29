import { createServer, type Server } from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { test, expect, type Page } from './fixtures';

const WORKBENCH_DIST = path.resolve('dist/workbench');
const WEB_ORIGIN = 'http://127.0.0.1:4319';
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
let workbenchBaseUrl = '';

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
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind workbench server');
  }
  workbenchBaseUrl = `http://127.0.0.1:${address.port}`;
});

test.afterAll(async () => {
  await new Promise<void>((resolve) => workbenchServer.close(() => resolve()));
});

async function authWeb(page: Page) {
  const status = await (await page.request.get('/api/status')).json();
  const response = await page.request.post(
    status.needsSetup ? '/api/auth/setup' : '/api/auth/login',
    {
      headers: { origin: WEB_ORIGIN },
      data: {
        username: 'browser',
        password: 'browser-test-password',
        ...(status.needsSetup ? { setupToken: 'browser-test-setup-key' } : {}),
      },
    },
  );
  expect(response.ok()).toBeTruthy();
}

test('workbench CommandPalette exposes combobox semantics and AiHub renders progressbars', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop');

  await page.goto(`${workbenchBaseUrl}/overview`, { waitUntil: 'networkidle' });
  await page.keyboard.press('Control+k');

  const input = page.getByRole('combobox', { name: '搜索页面或执行操作' });
  const listbox = page.getByRole('listbox', { name: '命令列表' });
  await expect(input).toBeVisible();
  await expect(listbox).toBeVisible();

  const listboxId = await listbox.getAttribute('id');
  expect(listboxId).toBeTruthy();
  await expect(input).toHaveAttribute('aria-expanded', 'true');
  await expect(input).toHaveAttribute('aria-autocomplete', 'list');
  await expect(input).toHaveAttribute('aria-controls', listboxId!);

  const options = listbox.getByRole('option');
  const optionCount = await options.count();
  expect(optionCount).toBeGreaterThan(2);

  const optionIds = await options.evaluateAll((els) => els.map((el) => el.id));
  expect(new Set(optionIds).size).toBe(optionCount);
  expect(optionIds.every(Boolean)).toBe(true);

  await expect(input).toHaveAttribute('aria-activedescendant', optionIds[0]);
  await expect(options.nth(0)).toHaveAttribute('aria-selected', 'true');

  await input.focus();
  await page.keyboard.press('ArrowDown');
  await expect(input).toHaveAttribute('aria-activedescendant', optionIds[1]);
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(options.nth(0)).toHaveAttribute('aria-selected', 'false');

  await page.keyboard.press('ArrowUp');
  await expect(input).toHaveAttribute('aria-activedescendant', optionIds[0]);

  // Empty filtered list clears aria-activedescendant (WCAG F79)
  await input.fill('zzz-no-matching-command');
  await expect(options).toHaveCount(0);
  await expect(input).not.toHaveAttribute('aria-activedescendant', /.+/);

  // Filter and select AI Hub via Enter
  await input.fill('AI');
  await expect(options.first()).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'AI 智能体' })).toBeVisible();

  const bars = page.locator('.usage-bar');
  const barCount = await bars.count();
  expect(barCount).toBeGreaterThanOrEqual(2);
  for (let i = 0; i < barCount; i++) {
    const bar = bars.nth(i);
    await expect(bar).toHaveAttribute('role', 'progressbar');
    await expect(bar).toHaveAttribute('aria-valuemin', '0');
    await expect(bar).toHaveAttribute('aria-valuemax', '100');
    const valuenow = Number(await bar.getAttribute('aria-valuenow'));
    expect(valuenow).toBeGreaterThanOrEqual(0);
    expect(valuenow).toBeLessThanOrEqual(100);
    await expect(bar).toHaveAttribute('aria-label', /用量 \d+%/);
  }
});

test('workbench Reader note tabs support roving tabIndex, arrow keys, Home/End, and tabpanel linkage', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'mobile');

  await page.goto(`${workbenchBaseUrl}/reader`, { waitUntil: 'networkidle' });
  await page.fill('#vault-passphrase', 'codesip');
  await page.click('button[type="submit"]');
  await expect(page.locator('.article-title')).toHaveText('MaixCAM INT8 量化部署');

  const tablist = page.getByRole('tablist', { name: '笔记切换' });
  const tabs = tablist.getByRole('tab');
  const tabCount = await tabs.count();
  expect(tabCount).toBeGreaterThanOrEqual(2);

  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
  await expect(tabs.nth(0)).toHaveAttribute('tabindex', '0');
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'false');
  await expect(tabs.nth(1)).toHaveAttribute('tabindex', '-1');

  const firstTabId = await tabs.nth(0).getAttribute('id');
  const firstPanelId = await tabs.nth(0).getAttribute('aria-controls');
  expect(firstTabId).toBeTruthy();
  expect(firstPanelId).toBeTruthy();
  const panel = page.getByRole('tabpanel');
  await expect(panel).toHaveAttribute('id', firstPanelId!);
  await expect(panel).toHaveAttribute('aria-labelledby', firstTabId!);

  await tabs.nth(0).focus();
  await page.keyboard.press('ArrowRight');
  await expect(tabs.nth(1)).toBeFocused();
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(tabs.nth(1)).toHaveAttribute('tabindex', '0');
  await expect(tabs.nth(0)).toHaveAttribute('tabindex', '-1');

  const secondTabId = await tabs.nth(1).getAttribute('id');
  const secondPanelId = await tabs.nth(1).getAttribute('aria-controls');
  await expect(panel).toHaveAttribute('id', secondPanelId!);
  await expect(panel).toHaveAttribute('aria-labelledby', secondTabId!);

  await page.keyboard.press('End');
  await expect(tabs.nth(tabCount - 1)).toBeFocused();
  await expect(tabs.nth(tabCount - 1)).toHaveAttribute('aria-selected', 'true');

  await page.keyboard.press('Home');
  await expect(tabs.nth(0)).toBeFocused();
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');

  await page.keyboard.press('ArrowLeft');
  await expect(tabs.nth(tabCount - 1)).toBeFocused();
  await expect(tabs.nth(tabCount - 1)).toHaveAttribute('aria-selected', 'true');
});

test('web QiqiSettings combobox, QiqiPanel attach menu, and QiqiContextPicker tabs are keyboard accessible', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop');

  await authWeb(page);

  // Import two libraries so QiqiContextPicker renders multiple library tabs
  const createdIds: string[] = [];
  for (const [name, file] of [
    ['Aria-Alpha', 'alpha.md'],
    ['Aria-Beta', 'beta.md'],
  ] as const) {
    const res = await page.request.post(`/api/import?kind=notes&name=${name}`, {
      headers: { origin: WEB_ORIGIN },
      multipart: {
        file: {
          name: `${name}.zip`,
          mimeType: 'application/zip',
          buffer: Buffer.from(zipSync({ [file]: strToU8(`# ${name}\n`) })),
        },
      },
    });
    expect(res.ok()).toBeTruthy();
    createdIds.push((await res.json()).library.id);
  }

  try {
    // Visit both libraries once so their manifests are cached locally for QiqiContextPicker
    await page.goto(`/#notes/${createdIds[0]}?file=alpha.md`);
    await expect(page.locator('.reader-panel:not([hidden]) .markdown-content')).toContainText('Aria-Alpha');
    await page.goto(`/#notes/${createdIds[1]}?file=beta.md`);
    await expect(page.locator('.reader-panel:not([hidden]) .markdown-content')).toContainText('Aria-Beta');

    await page.route('https://models-aria.example/**', async (route) => {
      const headers = {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': 'authorization,content-type',
        'access-control-allow-methods': 'GET,OPTIONS',
      };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      await route.fulfill({
        headers,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [{ id: 'gpt-4o' }, { id: 'claude-3.7-sonnet' }, { id: 'deepseek-r1' }],
        }),
      });
    });

    await page.getByRole('button', { name: '打开阅读助手', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '阅读助手', exact: true });
    await expect(dialog).toBeVisible();

    // 1. QiqiSettings Combobox
    await dialog.getByRole('button', { name: '阅读助手 API 设置' }).click();
    await dialog.getByLabel('API 地址', { exact: true }).fill('https://models-aria.example/v1');
    await dialog.getByRole('button', { name: '获取模型' }).click();

    await expect(dialog.locator('#codesip-assistant-models')).toHaveCount(0);
    const modelInput = dialog.getByRole('combobox', { name: '模型', exact: true });
    const modelListbox = dialog.getByRole('listbox', { name: '可用模型' });
    await expect(modelListbox).toBeVisible();

    const modelListboxId = await modelListbox.getAttribute('id');
    expect(modelListboxId).toBeTruthy();
    await expect(modelInput).toHaveAttribute('aria-expanded', 'true');
    await expect(modelInput).toHaveAttribute('aria-autocomplete', 'list');
    await expect(modelInput).toHaveAttribute('aria-controls', modelListboxId!);

    const modelOptions = modelListbox.getByRole('option');
    await expect(modelOptions).toHaveCount(3);
    const secondModelId = await modelOptions.nth(1).getAttribute('id');
    expect(secondModelId).toBeTruthy();

    await modelInput.focus();
    await page.keyboard.press('ArrowDown');
    await expect(modelInput).toHaveAttribute('aria-activedescendant', secondModelId!);
    await expect(modelOptions.nth(1)).toHaveAttribute('aria-selected', 'true');

    await page.keyboard.press('Enter');
    await expect(modelInput).toHaveValue('deepseek-r1');
    await expect(modelListbox).toBeHidden();
    await expect(modelInput).toHaveAttribute('aria-expanded', 'false');
    await expect(modelInput).not.toHaveAttribute('aria-activedescendant', /.+/);

    // Reopen via ArrowDown and dismiss with Escape without closing dialog
    await page.keyboard.press('ArrowDown');
    await expect(modelListbox).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(modelListbox).toBeHidden();
    await expect(dialog).toBeVisible();

    // Save settings to return to chat view
    await dialog.getByRole('button', { name: '保存 API 设置' }).click();

    // 2. QiqiPanel Attach Menu
    const attachTrigger = dialog.getByRole('button', { name: '添加附件或范围' });
    await expect(attachTrigger).toHaveAttribute('aria-haspopup', 'menu');
    await expect(attachTrigger).toHaveAttribute('aria-expanded', 'false');
    const menuId = await attachTrigger.getAttribute('aria-controls');
    expect(menuId).toBeTruthy();

    await attachTrigger.focus();
    await page.keyboard.press('ArrowDown');
    const attachMenu = dialog.getByRole('menu', { name: '附加内容或阅读范围' });
    await expect(attachMenu).toBeVisible();
    await expect(attachMenu).toHaveAttribute('id', menuId!);
    await expect(attachTrigger).toHaveAttribute('aria-expanded', 'true');

    const menuItems = attachMenu.getByRole('menuitem');
    await expect(menuItems.nth(0)).toBeFocused();

    await page.keyboard.press('ArrowDown');
    await expect(menuItems.nth(1)).toBeFocused();

    await page.keyboard.press('Home');
    await expect(menuItems.nth(0)).toBeFocused();

    await page.keyboard.press('End');
    const lastIdx = (await menuItems.count()) - 1;
    await expect(menuItems.nth(lastIdx)).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(attachMenu).toBeHidden();
    await expect(dialog).toBeVisible();
    await expect(attachTrigger).toBeFocused();

    // 3. QiqiContextPicker Tabs
    await attachTrigger.click();
    await attachMenu.getByRole('menuitem', { name: '选择文件 / 文件夹' }).click();

    const pickerTablist = dialog.getByRole('tablist', { name: '资料库列表' });
    await expect(pickerTablist).toBeVisible();
    const libTabs = pickerTablist.getByRole('tab');
    const libCount = await libTabs.count();
    expect(libCount).toBeGreaterThanOrEqual(2);

    const activeLibTab = pickerTablist.locator('[role="tab"][aria-selected="true"]');
    await expect(activeLibTab).toHaveAttribute('tabindex', '0');
    const activeLibTabId = await activeLibTab.getAttribute('id');
    const activeLibPanelId = await activeLibTab.getAttribute('aria-controls');
    const pickerPanel = dialog.getByRole('tabpanel');
    await expect(pickerPanel).toHaveAttribute('id', activeLibPanelId!);
    await expect(pickerPanel).toHaveAttribute('aria-labelledby', activeLibTabId!);

    await activeLibTab.focus();
    await page.keyboard.press('ArrowRight');
    const nextActiveTab = pickerTablist.locator('[role="tab"][aria-selected="true"]');
    const nextTabId = await nextActiveTab.getAttribute('id');
    expect(nextTabId).not.toBe(activeLibTabId);
    await expect(nextActiveTab).toBeFocused();
    await expect(nextActiveTab).toHaveAttribute('tabindex', '0');
    await expect(pickerPanel).toHaveAttribute('aria-labelledby', nextTabId!);
  } finally {
    for (const id of createdIds) {
      await page.request.delete(`/api/libraries/${id}`, { headers: { origin: WEB_ORIGIN } });
    }
  }
});
