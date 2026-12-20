import { test, expect, type Page } from './fixtures';
import { zipSync, strToU8 } from 'fflate';
import { readFile } from 'node:fs/promises';
const origin = 'http://127.0.0.1:4319';
const paragraph = '长按选择这里的文字，然后添加批注或询问阅读助手，阅读位置应该保持。';
const markdown = '# 选段操作\n\n' + paragraph + '\n\n' + '用于测试滚动的后续段落。\n\n'.repeat(100);
const code =
  'export function explain() {\n  const selected = "SOURCE_SELECTED";\n  return selected;\n}\n' +
  'export const untouched = "NEVER_SEND_REST";\n'.repeat(100);
let libraryId = '',
  userId = '';
const reader = (page: Page) => page.locator('.reader-panel:not([hidden])');
const toolbar = (page: Page) => page.getByRole('toolbar', { name: '选中文字操作' });
const chat = (page: Page) => page.getByRole('dialog', { name: '阅读助手', exact: true });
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
  const imported = await page.request.post('/api/import?kind=notes&name=selection-fixture', {
    headers: { origin },
    multipart: {
      file: {
        name: 'selection.zip',
        mimeType: 'application/zip',
        buffer: Buffer.from(
          zipSync({
            'note.md': strToU8(markdown),
            'source.ts': strToU8(code),
            'other.md': strToU8('# OTHER_PRIVATE_FILE'),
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
  libraryId = '';
});
async function open(page: Page, path = 'note.md') {
  await page.goto(`/#notes/${libraryId}?file=${path}`);
  await expect(
    reader(page).locator(path.endsWith('.md') ? '.markdown-content' : '.cm-content'),
  ).toBeVisible();
  const build = await readFile('dist/web/index.html', 'utf8');
  await expect(page.locator('meta[name="codesip-version"]')).toHaveAttribute(
    'content',
    /name="codesip-version" content="([^"]+)"/.exec(build)![1],
  );
}
async function selectParagraph(page: Page, start = 0, end = 12) {
  await reader(page)
    .locator('.markdown-content p')
    .first()
    .evaluate(
      (element, { start, end }) => {
        const text = element.firstChild!;
        const range = document.createRange();
        range.setStart(text, start);
        range.setEnd(text, end);
        const selection = getSelection()!;
        selection.removeAllRanges();
        selection.addRange(range);
      },
      { start, end },
    );
  await expect(toolbar(page)).toBeVisible();
}
for (const width of [373, 412, 1440]) {
  test(`selecting markdown reveals contextual annotation actions without moving text at ${width}`, async ({
    page,
  }, info) => {
    test.skip((width === 1440) !== (info.project.name === 'desktop'));
    await page.setViewportSize({ width, height: 915 });
    await open(page);
    const source = reader(page).locator('article.markdown');
    const before = await source.evaluate((el) => el.scrollTop);
    await selectParagraph(page, 2, 17);
    const bar = (await toolbar(page).boundingBox())!;
    expect(bar.x).toBeGreaterThanOrEqual(0);
    expect(bar.x + bar.width).toBeLessThanOrEqual(width);
    await page.screenshot({ path: `.local/selection-actions-20261203/selected-${width}.png` });
    const annotate = toolbar(page).getByRole('button', { name: '为选中文字添加批注' });
    if (width < 760) await annotate.tap();
    else await annotate.click();
    await expect(page.locator('.drawer-snippet')).toHaveText(paragraph.slice(2, 17));
    await expect(page.getByRole('dialog', { name: '添加批注', exact: true })).toContainText(
      '第 3 行',
    );
    expect(await source.evaluate((el) => el.scrollTop)).toBe(before);
    await page.getByRole('textbox', { name: '批注内容' }).fill('长按入口添加的理解');
    await page.getByRole('button', { name: '保存批注', exact: true }).click();
    await expect(reader(page).locator('.annotation-pill')).toContainText('长按入口添加的理解');
    await expect(toolbar(page)).toHaveCount(0);
    expect(
      await (await page.request.get(`/api/libraries/${libraryId}/file?path=note.md`)).text(),
    ).toBe(markdown);
  });
  test(`selected multi-line code goes to the reading chat only after asking at ${width}`, async ({
    page,
  }, info) => {
    test.skip((width === 1440) !== (info.project.name === 'desktop'));
    await page.setViewportSize({ width, height: 915 });
    await open(page, 'source.ts');
    let requests: any[] = [];
    await page.route('https://selection.example/v1/chat/completions', async (route) => {
      const headers = {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': 'authorization, content-type',
        'access-control-allow-methods': 'POST, OPTIONS',
      };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      requests.push(route.request().postDataJSON());
      await route.fulfill({
        headers,
        contentType: 'text/event-stream',
        body:
          'data: ' +
          JSON.stringify({ choices: [{ delta: { content: '这是对所选两行的解释' } }] }) +
          '\n\ndata: [DONE]\n\n',
      });
    });
    await reader(page)
      .locator('.cm-content')
      .evaluate((el) => {
        const lines = el.querySelectorAll('.cm-line');
        const range = document.createRange();
        range.setStart(lines[1], 0);
        range.setEnd(lines[2], lines[2].childNodes.length);
        const selected = getSelection()!;
        selected.removeAllRanges();
        selected.addRange(range);
      });
    await expect(toolbar(page)).toBeVisible();
    const ask = toolbar(page).getByRole('button', { name: '询问阅读助手所选内容' });
    if (width < 760) await ask.tap();
    else await ask.click();
    await expect(chat(page)).toHaveAttribute('aria-modal', 'false');
    await expect(chat(page).locator('.qiqi-context pre').last()).toHaveText(
      code.split('\n').slice(1, 3).join('\n'),
    );
    expect(requests).toHaveLength(0);
    await chat(page).getByRole('button', { name: '阅读助手 API 设置' }).click();
    await chat(page)
      .getByRole('textbox', { name: 'API 地址', exact: true })
      .fill('https://selection.example/v1');
    await chat(page).getByRole('combobox', { name: '模型', exact: true }).fill('synthetic-model');
    await chat(page).getByRole('button', { name: '保存 API 设置' }).click();
    await chat(page).getByRole('textbox', { name: '给阅读助手的消息' }).fill('请解释所选两行');
    await chat(page).getByRole('button', { name: '发送', exact: true }).click();
    await expect(chat(page).locator('.qiqi-answer')).toContainText('这是对所选两行的解释');
    expect(requests).toHaveLength(1);
    expect(JSON.stringify(requests)).toContain('SOURCE_SELECTED');
    expect(JSON.stringify(requests)).not.toContain('NEVER_SEND_REST');
    expect(JSON.stringify(requests)).not.toContain('OTHER_PRIVATE_FILE');
    expect(
      await (await page.request.get(`/api/libraries/${libraryId}/file?path=source.ts`)).text(),
    ).toBe(code);
  });
}
test('changing or clearing selection and switching files cannot reuse a stale excerpt', async ({
  page,
}) => {
  await open(page);
  await selectParagraph(page, 0, 6);
  await selectParagraph(page, 6, 18);
  await toolbar(page).getByRole('button', { name: '为选中文字添加批注' }).click();
  await expect(page.locator('.drawer-snippet')).toHaveText(paragraph.slice(6, 18));
  await page.getByRole('button', { name: '关闭批注' }).click();
  await expect.poll(() => page.evaluate(() => history.state?.codesipLayer)).toBeUndefined();
  await selectParagraph(page);
  await page.evaluate(() => getSelection()?.removeAllRanges());
  await expect(toolbar(page)).toHaveCount(0);
  await selectParagraph(page);
  await page.evaluate((id) => {
    location.hash = `notes/${id}?file=other.md`;
  }, libraryId);
  await expect(reader(page).locator('.markdown-content')).toContainText('OTHER_PRIVATE_FILE');
  await expect(toolbar(page)).toHaveCount(0);
  await page.evaluate(() => {
    const range = document.createRange();
    range.selectNodeContents(
      document.querySelector('.mobile-reader-toolbar') || document.querySelector('.topbar')!,
    );
    const selected = getSelection()!;
    selected.removeAllRanges();
    selected.addRange(range);
  });
  await expect(toolbar(page)).toHaveCount(0);
});
test('selection actions follow scroll and visual viewport changes, dismiss on Escape and ignore input fields', async ({
  page,
}) => {
  await open(page);
  await selectParagraph(page);
  const article = reader(page).locator('article.markdown');
  await article.evaluate((el) => (el.scrollTop = 600));
  await expect(toolbar(page)).toHaveCount(0);
  await article.evaluate((el) => (el.scrollTop = 0));
  await expect(toolbar(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(toolbar(page)).toHaveCount(0);
  await selectParagraph(page, 3, 15);
  await page.setViewportSize({ width: 373, height: 360 });
  await expect(toolbar(page)).toBeVisible();
  const box = (await toolbar(page).boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(360);
  await toolbar(page).getByRole('button', { name: '为选中文字添加批注' }).click();
  const input = page.getByRole('textbox', { name: '批注内容' });
  await input.fill('仅批注草稿中的文字');
  await input.selectText();
  await expect(toolbar(page)).toHaveCount(0);
});

test('touch actions retain the captured excerpt when the native selection collapses on pointerdown', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'mobile');
  await open(page);
  await selectParagraph(page, 1, 14);
  await page.evaluate(() =>
    document.addEventListener(
      'pointerdown',
      () => {
        getSelection()?.removeAllRanges();
      },
      { capture: true, once: true },
    ),
  );
  const button = toolbar(page).getByRole('button', { name: '为选中文字添加批注' });
  const box = (await button.boundingBox())!;
  const touch = await page.context().newCDPSession(page);
  await touch.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
  });
  try {
    await expect.poll(() => page.evaluate(() => getSelection()?.isCollapsed)).toBe(true);
    // Native selectionchange can run between pressing the action and releasing it.
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    await expect(toolbar(page)).toBeVisible();
  } finally {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await touch.detach();
  }
  await expect(page.locator('.drawer-snippet')).toHaveText(paragraph.slice(1, 14));
});
