import { test, expect, type Page } from './fixtures';
import { readFile } from 'node:fs/promises';
import { readerControl } from './reader-controls';
import { zipSync, strToU8 } from 'fflate';
const origin = 'http://127.0.0.1:4319';
const endpoint = 'https://margins.example/v1/chat/completions';
const headers = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
};
const code = Array.from(
  { length: 160 },
  (_, i) => `export const value${String(i).padStart(3, '0')} = ${i};`,
).join('\n');
const note =
  '# Margin reading\n\nAn important paragraph for annotation.\n\n' +
  'Further reading.\n\n'.repeat(130);
let libraryId = '',
  userId = '';
const reader = (page: Page) => page.locator('.reader-panel:not([hidden])');
const chat = (page: Page) => page.getByRole('dialog', { name: '阅读助手', exact: true });
test.beforeEach(async ({ page }) => {
  const status = await (await page.request.get('/api/status')).json();
  const auth = await page.request.post(status.needsSetup ? '/api/auth/setup' : '/api/auth/login', {
    headers: { origin },
    data: {
      username: 'browser',
      password: 'browser-test-password',
      ...(status.needsSetup ? { setupToken: 'browser-test-setup-key' } : {}),
    },
  });
  expect(auth.ok()).toBeTruthy();
  userId = (await auth.json()).user.id;
  const imported = await page.request.post('/api/import?kind=code&name=margin-fixture', {
    headers: { origin },
    multipart: {
      file: {
        name: 'fixture.zip',
        mimeType: 'application/zip',
        buffer: Buffer.from(
          zipSync({
            'source.ts': strToU8(code),
            'other.ts': strToU8('PRIVATE_OTHER_FILE'),
            'notes.md': strToU8(note),
          }),
        ),
      },
    },
  });
  expect(imported.ok()).toBeTruthy();
  libraryId = (await imported.json()).library.id;
  await page.addInitScript(
    ({ userId }) =>
      localStorage.setItem(
        `codesip:qiqi:v1:${encodeURIComponent(userId)}:config`,
        JSON.stringify({
          baseUrl: 'https://margins.example/v1',
          model: 'synthetic-model',
          apiKey: '',
          rememberKey: false,
        }),
      ),
    { userId },
  );
});
test.afterEach(async ({ page }) => {
  if (libraryId) await page.request.delete(`/api/libraries/${libraryId}`, { headers: { origin } });
  libraryId = '';
});
async function open(page: Page, path = 'source.ts', line = 1) {
  await page.goto(`/#code/${libraryId}?file=${path}&line=${line}`);
  await expect(
    reader(page).locator(path.endsWith('.ts') ? '.cm-content' : '.markdown-content'),
  ).toBeVisible();
  const build = await readFile('dist/web/index.html', 'utf8');
  await expect(page.locator('meta[name="codesip-version"]')).toHaveAttribute(
    'content',
    /name="codesip-version" content="([^"]+)"/.exec(build)![1],
  );
}
async function selectLine(page: Page, n: number) {
  const text = code.split('\n')[n - 1];
  const line = reader(page).locator('.cm-line').filter({ hasText: text }).first();
  await line.click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+End');
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe(text);
  return line;
}
for (const width of [373, 412, 1440]) {
  test(`source annotations sit inline under their line without moving the code at ${width}`, async ({
    page,
  }, info) => {
    test.skip((width === 1440) !== (info.project.name === 'desktop'));
    await page.setViewportSize({ width, height: 915 });
    await open(page, 'source.ts', 30);
    const line = await selectLine(page, 30);
    const bounds = (await line.boundingBox())!;
    const scroll = await reader(page)
      .locator('.cm-scroller')
      .evaluate((el) => el.scrollTop);
    await reader(page).getByRole('button', { name: '添加标注', exact: true }).click();
    await expect(page.locator('.drawer-snippet')).toContainText(code.split('\n')[29]);
    await page.getByRole('textbox', { name: '批注内容' }).fill('这里为什么声明成常量？');
    await page.getByRole('button', { name: '保存批注', exact: true }).click();
    const strip = reader(page).locator('.cm-annotation-widget .annotation-pill');
    await expect(strip).toHaveCount(1);
    await expect(strip).toContainText('这里为什么声明成常量');
    // The strip is a 28px single line inside the annotated line's block.
    expect((await strip.boundingBox())!.height).toBeCloseTo(28, 0);
    await expect(reader(page).locator('.annotation-count')).toHaveText('1');
    await expect(reader(page).getByRole('complementary', { name: '阅读批注' })).toHaveCount(0);
    await expect(reader(page).locator('.cm-reading-reference')).toHaveAttribute(
      'data-reading-line',
      '30',
    );
    expect(
      await reader(page)
        .locator('.cm-scroller')
        .evaluate((el) => el.scrollTop),
    ).toBe(scroll);
    expect((await line.boundingBox())!.y).toBeCloseTo(bounds.y, 0);
    // The reader owns the full row: no reserved margin column.
    const geometry = await reader(page)
      .locator('.code-reader')
      .evaluate((element) => ({
        width: element.getBoundingClientRect().width,
        body: element.closest('.document-body')!.getBoundingClientRect().width,
      }));
    expect(Math.abs(geometry.width - geometry.body)).toBeLessThan(2);
    // The toolbar can fold every inline strip without touching the code.
    await reader(page).getByRole('button', { name: '切换行内批注' }).click();
    await expect(reader(page).locator('.cm-annotation-widget')).toHaveCount(0);
    await reader(page).getByRole('button', { name: '切换行内批注' }).click();
    await expect(reader(page).locator('.cm-annotation-widget .annotation-pill')).toHaveCount(1);
    await strip.click();
    const inline = page.getByRole('dialog', { name: '编辑批注', exact: true });
    await expect(inline).toBeVisible();
    await expect(inline).toHaveAttribute('aria-modal', 'false');
    expect(await inline.evaluate((element) => !!element.closest('.annotation-popover-card'))).toBe(true);
    await expect(page.locator('.annotation-float-layer')).toHaveCount(0);
    expect(
      await reader(page)
        .locator('.cm-scroller')
        .evaluate((el) => el.scrollTop),
    ).toBe(scroll);
    expect((await inline.boundingBox())!.width).toBeLessThan(width);
    await page.screenshot({ path: `.local/reading-margins-20261203/inline-${width}.png` });
    await inline.getByRole('button', { name: '编辑', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: '编辑批注', exact: true });
    await expect(sheet.getByRole('textbox', { name: '批注内容' })).toHaveValue(
      '这里为什么声明成常量？',
    );
    await expect
      .poll(() => sheet.evaluate((el) => el.getBoundingClientRect().bottom))
      .toBeCloseTo(915, 0);
    const box = (await sheet.boundingBox())!;
    expect(box.height / 915).toBeGreaterThanOrEqual(0.28);
    expect(box.height / 915).toBeLessThanOrEqual(0.32);
    const rows = await sheet
      .locator('footer button')
      .evaluateAll(
        (buttons) =>
          new Set(buttons.map((button) => Math.round(button.getBoundingClientRect().top))).size,
      );
    expect(rows).toBe(1);
    // The upper part of the page stays visible and scrollable while writing.
    const before = await reader(page)
      .locator('.cm-scroller')
      .evaluate((el) => el.scrollTop);
    await reader(page)
      .locator('.cm-scroller')
      .evaluate((el) => {
        el.scrollTop = el.scrollTop + 120;
      });
    expect(
      await reader(page)
        .locator('.cm-scroller')
        .evaluate((el) => el.scrollTop),
    ).toBeGreaterThan(before);
    await page.screenshot({ path: `.local/reading-margins-20261203/sheet-${width}.png` });
    await sheet.getByRole('button', { name: '关闭批注' }).click();
    await expect.poll(() => page.evaluate(() => history.state?.codesipLayer)).toBeUndefined();
    await page.reload();
    await expect(reader(page).locator('.annotation-pill')).toContainText('这里为什么声明成常量？');
    expect(
      await (await page.request.get(`/api/libraries/${libraryId}/file?path=source.ts`)).text(),
    ).toBe(code);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  });
  test(`AI explanations stay folded by their source and resume the original conversation at ${width}`, async ({
    page,
  }, info) => {
    test.skip((width === 1440) !== (info.project.name === 'desktop'));
    await page.setViewportSize({ width, height: 915 });
    const requests: any[] = [];
    await page.route(endpoint, async (route) => {
      if (route.request().method() === 'OPTIONS') {
        await route.fulfill({ status: 204, headers });
        return;
      }
      requests.push(route.request().postDataJSON());
      await route.fulfill({
        headers,
        contentType: 'text/event-stream',
        body: `data: ${JSON.stringify({ choices: [{ delta: { content: '这段常量保存当前数值。\n\n可以继续对照原文。' } }] })}\n\ndata: [DONE]\n\n`,
      });
    });
    await open(page);
    await selectLine(page, 1);
    await reader(page).getByRole('button', { name: '选段问阅读助手' }).click();
    await chat(page).getByRole('textbox', { name: '给阅读助手的消息' }).fill('解释一下');
    await chat(page).getByRole('button', { name: '发送', exact: true }).click();
    await expect(chat(page).locator('.qiqi-answer')).toContainText('保存当前数值');
    await chat(page).getByRole('button', { name: '关闭阅读助手' }).click();
    const pin = reader(page).getByRole('button', { name: '查看第 1 行阅读助手解释' });
    await expect(pin).toBeVisible();
    await expect(pin).toHaveAttribute('aria-expanded', 'false');
    expect(requests).toHaveLength(1);
    await expect(page.locator('.reading-explanation-answer')).toHaveCount(0);
    await pin.click();
    const explanation = page.getByRole('dialog', { name: '第 1 行阅读助手解释' });
    await expect(
      reader(page).locator('.annotation-popover-card .reading-explanation-card'),
    ).toBeVisible();
    await expect(page.locator('.annotation-float-layer')).toHaveCount(0);
    await expect(explanation).toHaveAttribute('aria-modal', 'false');
    await expect(explanation).toContainText('保存当前数值');
    await pin.click();
    await expect(explanation).toHaveCount(0);
    await pin.click();
    await expect(explanation).toContainText('保存当前数值');
    await page.screenshot({ path: `.local/reading-margins-20261203/explanation-${width}.png` });
    await explanation.getByRole('button', { name: '收起阅读助手解释' }).click();
    await expect.poll(() => page.evaluate(() => history.state?.codesipLayer)).toBeUndefined();
    await page.reload();
    await expect(pin).toBeVisible();
    await expect(page.locator('.reading-explanation-answer')).toHaveCount(0);
    await pin.click();
    await explanation.getByRole('button', { name: '继续问阅读助手' }).click();
    await expect(chat(page).locator('.qiqi-answer')).toContainText('保存当前数值');
    await expect(
      chat(page).getByRole('checkbox', { name: '本次允许读取这份原文', exact: false }),
    ).toHaveCount(0);
    await chat(page).getByRole('textbox', { name: '给阅读助手的消息' }).fill('再举例');
    await chat(page).getByRole('button', { name: '发送', exact: true }).click();
    await expect.poll(() => requests.length).toBe(2);
    await expect(chat(page).locator('.qiqi-answer')).toHaveCount(2);
    await expect(chat(page).locator('.qiqi-answer').last()).toContainText('保存当前数值');
    expect(requests[1].messages.map((message: any) => message.role)).toEqual([
      'system',
      'user',
      'assistant',
      'user',
    ]);
    expect(JSON.stringify(requests)).not.toContain('PRIVATE_OTHER_FILE');
    await chat(page).getByRole('button', { name: '关闭阅读助手' }).click();
    await expect(pin).toHaveCount(1);
    await pin.click();
    await explanation.getByRole('button', { name: '另存为批注' }).click();
    await expect(page.getByRole('textbox', { name: '批注内容' })).toHaveValue(/保存当前数值/);
    await page.getByRole('button', { name: '保存批注', exact: true }).click();
    await expect(reader(page).locator('.annotation-pill')).toHaveCount(1);
    await expect.poll(() => page.evaluate(() => history.state?.codesipLayer)).toBeUndefined();
    await page.evaluate((id) => {
      location.hash = `code/${id}?file=other.ts`;
    }, libraryId);
    await expect(reader(page).locator('.cm-content')).toContainText('PRIVATE_OTHER_FILE');
    await expect(reader(page).locator('.reader-explanation-pin')).toHaveCount(0);
    await expect(reader(page).locator('.annotation-pill')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  });
}
test('Markdown annotation strips sit directly under their paragraph and expand in place', async ({
  page,
}) => {
  await open(page, 'notes.md');
  await reader(page)
    .locator('.markdown-content p')
    .first()
    .evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
    });
  await reader(page).getByRole('button', { name: '添加笔记批注' }).click();
  await page.getByRole('textbox', { name: '批注内容' }).fill('段落旁的理解');
  await page.getByRole('button', { name: '保存批注', exact: true }).click();
  await expect(reader(page).locator('[data-reading-reference]')).toContainText(
    'important paragraph',
  );
  const paragraph = reader(page).locator('.markdown-content p').first();
  // The strip follows the block instead of living in a side column.
  expect(
    await paragraph.evaluate(
      (element) => element.nextElementSibling?.classList.contains('annotation-strips') || false,
    ),
  ).toBe(true);
  expect(await reader(page).getByRole('complementary', { name: '阅读批注' }).count()).toBe(0);
  const article = reader(page).locator('article.markdown');
  expect(
    await article.evaluate((node) =>
      Math.abs(
        node.getBoundingClientRect().width -
          node.closest('.document-body')!.getBoundingClientRect().width,
      ),
    ),
  ).toBeLessThan(2);
  const toggle = reader(page).getByRole('button', { name: '切换行内批注' });
  await expect(reader(page).locator('.annotation-count')).toHaveText('1');
  expect((await reader(page).locator('.annotation-pill').boundingBox())!.height).toBeCloseTo(28, 0);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(reader(page).locator('.annotation-pill')).toHaveCount(0);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  const before = (await paragraph.boundingBox())!;
  await reader(page).locator('.annotation-pill').click();
  const inline = page.getByRole('dialog', { name: '编辑批注', exact: true });
  await expect(inline).toContainText('段落旁的理解');
  expect(await inline.evaluate((element) => !!element.closest('.annotation-popover-card'))).toBe(true);
  expect((await paragraph.boundingBox())!.y).toBeCloseTo(before.y, 0);
  await reader(page).locator('.annotation-pill').click();
  await expect(inline).toHaveCount(0);
  await reader(page).locator('.annotation-pill').click();
  await expect(inline).toBeVisible();
  await paragraph.evaluate((first) => {
    const next = first.nextElementSibling!.nextElementSibling!;
    const range = document.createRange();
    range.setStartBefore(first.firstChild!);
    range.setEndAfter(next);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  });
  await page.getByRole('button', { name: '为选中文字添加批注' }).click();
  const quote = page.locator('.annotation-sheet .drawer-snippet');
  await expect(quote).toContainText('Further reading.');
  await expect(quote).not.toContainText('段落旁的理解');
  await page.getByRole('button', { name: '关闭批注' }).click();
  await expect.poll(() => page.evaluate(() => history.state?.codesipLayer)).toBeUndefined();
  await article.evaluate((el) => {
    el.scrollTop = 500;
  });
  const scroll = await article.evaluate((el) => el.scrollTop);
  expect(scroll).toBeGreaterThan(0);
  await page.reload();
  await expect(reader(page).locator('.annotation-pill')).toContainText('段落旁的理解');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

async function swipe(page: Page, x: number, y: number, distance: number) {
  const touch = await page.context().newCDPSession(page);
  try {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let step = 1; step <= 8; step++)
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x, y: y + (distance * step) / 8 }],
      });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await touch.detach();
  }
}

for (const file of ['notes.md', 'source.ts']) {
  test(`touch scrolling and dragging keep the annotation draft on ${file}`, async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile);
    await page.setViewportSize({ width: 360, height: 740 });
    await open(page, file);
    const markdown = file.endsWith('.md');
    const surface = reader(page).locator(markdown ? 'article.markdown' : '.cm-scroller');
    await reader(page)
      .getByRole('button', { name: markdown ? '添加笔记批注' : '添加标注', exact: true })
      .tap();
    const sheet = page.locator('.annotation-sheet');
    const input = sheet.getByRole('textbox', { name: '批注内容' });
    const height = () => sheet.evaluate((node) => node.getBoundingClientRect().height);
    const drag = async (delta: number) => {
      const box = (await sheet.locator('.sheet-grip').boundingBox())!;
      await swipe(page, box.x + box.width / 2, box.y + box.height / 2, delta);
    };
    await expect.poll(height).toBeCloseTo(740 * 0.31, 0);
    const quote = sheet.locator('.drawer-snippet');
    await expect(quote).toHaveAttribute('aria-expanded', 'false');
    await quote.tap();
    await expect(quote).toHaveAttribute('aria-expanded', 'true');
    await quote.tap();
    await expect(quote).toHaveAttribute('aria-expanded', 'false');
    await swipe(page, 176, 382, -157);
    await expect.poll(() => surface.evaluate((node) => node.scrollTop)).toBeGreaterThan(50);
    await expect(input).toBeVisible();
    await input.fill('滑动和返回后还在的批注');
    await drag(-110);
    await expect.poll(height).toBeCloseTo(740 * 0.55, 0);
    await surface.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    const last = reader(page)
      .locator(markdown ? '.markdown-content > p:last-child' : '.cm-line')
      .last();
    if (!markdown) await expect(last).toHaveText(code.split('\n').at(-1)!);
    await expect
      .poll(() => last.evaluate((node) => node.getBoundingClientRect().bottom))
      .toBeLessThan((await sheet.boundingBox())!.y);
    await page.screenshot({ path: `.local/slice2/expanded-${file}.png`, scale: 'css' });
    await drag(110);
    await expect.poll(height).toBeCloseTo(740 * 0.31, 0);
    await drag(100);
    await expect(sheet.getByRole('alert')).toContainText('批注尚未保存');
    await sheet.getByRole('button', { name: '继续写' }).tap();
    await expect(input).toHaveValue('滑动和返回后还在的批注');
    await page.touchscreen.tap(320, 215);
    await expect(sheet.getByRole('alert')).toBeVisible();
    await sheet.getByRole('button', { name: '放弃修改' }).tap();
    await expect(sheet).toHaveCount(0);
    await expect(reader(page).locator('.annotation-pill')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => history.state?.codesipLayer)).toBeUndefined();
    await reader(page)
      .getByRole('button', { name: markdown ? '添加笔记批注' : '添加标注', exact: true })
      .tap();
    await expect(input).toHaveValue('');
    await page.touchscreen.tap(320, 215);
    await expect(sheet).toHaveCount(0);
  });
}

test('the gutter opens a long annotation inline without clipping text or covering the next line', async ({
  page,
}) => {
  await open(page);
  await selectLine(page, 1);
  await reader(page).getByRole('button', { name: '添加标注', exact: true }).click();
  const value = '第一行想法\n' + 'longword'.repeat(120);
  await page.getByRole('textbox', { name: '批注内容' }).fill(value);
  await page.getByRole('button', { name: '保存批注', exact: true }).click();
  const gutter = reader(page).locator('.cm-lineNumbers .cm-reading-reference-gutter').first();
  const strip = reader(page).locator('.annotation-pill');
  await expect(strip).toBeVisible();
  const surface = reader(page).locator('.cm-scroller');
  const fits = () => surface.evaluate((node) => node.scrollWidth <= node.clientWidth + 1);
  expect(await fits()).toBe(true);
  await gutter.click();
  await expect(strip).toHaveAttribute('aria-expanded', 'true');
  const body = reader(page).locator('.annotation-popover-card .annotation-inline-body');
  await expect(body.locator('.annotation-inline-note')).toHaveText(value);
  await expect(body.locator('.annotation-inline-note')).toHaveCSS('white-space', 'pre-wrap');
  expect(await fits()).toBe(true);
  await expect(page.locator('.annotation-sheet')).toHaveCount(0);
  await expect
    .poll(() =>
      body.evaluate((node) => {
        const rect = node.getBoundingClientRect();
        return rect.bottom <= window.innerHeight + 1 && rect.right <= window.innerWidth + 1;
      }),
    )
    .toBe(true);
  await gutter.click();
  await expect(body).toHaveCount(0);
  await expect(strip).toHaveAttribute('aria-expanded', 'false');
});

for (const file of ['notes.md', 'source.ts']) {
  test(`a short keyboard viewport leaves the last line and save action reachable on ${file}`, async ({
    page, isMobile,
  }) => {
    test.skip(!isMobile);
    await page.setViewportSize({ width: 320, height: 568 });
    await open(page, file);
    const markdown = file.endsWith('.md');
    await reader(page).getByRole('button', {
      name: markdown ? '添加笔记批注' : '添加标注', exact: true,
    }).tap();
    const sheet = page.locator('.annotation-sheet');
    const input = sheet.getByRole('textbox', { name: '批注内容' });
    const save = sheet.getByRole('button', { name: '保存批注', exact: true });
    const value = '对照最后一行继续写';
    await input.fill(value);
    const viewport = (height: number, top: number) => page.evaluate(({ height, top }) => {
      const visual = window.visualViewport!;
      Object.defineProperties(visual, {
        height: { configurable: true, value: height },
        offsetTop: { configurable: true, value: top },
      });
      visual.dispatchEvent(new Event('resize'));
      visual.dispatchEvent(new Event('scroll'));
    }, { height, top });
    await viewport(300, 22);
    const height = () => sheet.evaluate((el) => Math.round(el.getBoundingClientRect().height));
    await expect.poll(height).toBe(148);
    await expect.poll(() => sheet.evaluate((el) => el.getBoundingClientRect().bottom)).toBeCloseTo(322, 0);
    const within = await sheet.evaluate((el) => {
      const body = el.querySelector('.sheet-body')!;
      const input = el.querySelector('textarea')!.getBoundingClientRect();
      return el.scrollWidth <= el.clientWidth && input.bottom <= body.getBoundingClientRect().bottom + 1;
    });
    expect(within).toBe(true);
    await expect(save).toBeInViewport({ ratio: 1 });
    expect(await save.evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(322);
    const surface = reader(page).locator(markdown ? 'article.markdown' : '.cm-scroller');
    await surface.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    const last = reader(page).locator(markdown ? '.markdown-content > p:last-child' : '.cm-line').last();
    if (!markdown) await expect(last).toHaveText(code.split('\n').at(-1)!);
    await expect.poll(() => last.evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThan(174);
    await page.screenshot({ path: `.local/slice2/short-${file}.png`, scale: 'css', clip: {
      x: 0, y: 22, width: 320, height: 300,
    } });
    await sheet.getByRole('button', { name: '展开批注编辑' }).tap();
    await expect.poll(height).toBe(192);
    await viewport(568, 0);
    await expect.poll(height).toBe(312);
    await expect(input).toHaveValue(value);
    await save.tap();
    await expect(sheet).toHaveCount(0);
  });
}

test('keyboard viewport and system back preserve a compact sheet draft', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile);
  await page.setViewportSize({ width: 360, height: 740 });
  await open(page, 'notes.md');
  await reader(page).getByRole('button', { name: '添加笔记批注' }).tap();
  const sheet = page.locator('.annotation-sheet');
  const input = sheet.getByRole('textbox', { name: '批注内容' });
  const value = '写了一半，还想继续对照原文';
  await input.fill(value);
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Object.defineProperties(viewport, { height: { value: 420 }, offsetTop: { value: 32 } });
    viewport.dispatchEvent(new Event('resize'));
  });
  await expect
    .poll(() => sheet.evaluate((node) => node.getBoundingClientRect().bottom))
    .toBeCloseTo(452, 0);
  await sheet.getByRole('button', { name: '展开批注编辑' }).tap();
  await expect
    .poll(() => sheet.evaluate((node) => node.getBoundingClientRect().height))
    .toBeCloseTo(420 * 0.55, 0);
  expect((await input.boundingBox())!.height).toBeGreaterThan(60);
  await sheet.getByRole('button', { name: '收起批注编辑' }).tap();
  await page.goBack();
  await expect(sheet.getByRole('alert')).toContainText('批注尚未保存');
  await expect.poll(() => page.evaluate(() => history.state?.codesipLayer)).toBeTruthy();
  await page.goBack();
  await expect(sheet.getByRole('alert')).toHaveCount(0);
  await expect(input).toHaveValue(value);
  await page.keyboard.press('Escape');
  await expect(sheet.getByRole('alert')).toBeVisible();
  await sheet.getByRole('button', { name: '继续写' }).tap();
  await sheet.getByRole('button', { name: '关闭批注' }).tap();
  await expect(sheet.getByRole('alert')).toBeVisible();
  await sheet.getByRole('button', { name: '继续写' }).tap();
  await page.screenshot({ path: '.local/slice2/keyboard-360.png', scale: 'css' });
  await sheet.getByRole('button', { name: '保存批注', exact: true }).tap();
  await expect(reader(page).locator('.annotation-pill')).toContainText(value);
  await expect.poll(() => page.evaluate(() => history.state?.codesipLayer)).toBeUndefined();
});

async function seedExplanation(page: Page, options: { outdated?: boolean; content?: string } = {}) {
  await page.evaluate(
    ({ userId, libraryId, options }) => {
      const context = {
        identity: { userId, libraryId, path: 'source.ts' },
        line: 1,
        snippet: 'export const value000 = 0;',
        ...(options.outdated ? { sourceHash: 'outdated-version' } : {}),
      };
      localStorage.setItem(
        `codesip:qiqi:v1:${encodeURIComponent(userId)}:conversations`,
        JSON.stringify([
          {
            id: 'saved-explanation',
            title: '原文的解释',
            updatedAt: Date.now(),
            messages: [
              { id: 'question', role: 'user', content: '解释这段', context },
              {
                id: 'answer',
                role: 'assistant',
                content: options.content || '完整保留的解释',
                status: 'complete',
                context,
              },
            ],
          },
        ]),
      );
      window.dispatchEvent(new CustomEvent('codesip:qiqi-saved', { detail: { userId } }));
    },
    { userId, libraryId, options },
  );
}

test('resuming a margin explanation preserves another draft and deleting its conversation removes the mark', async ({
  page,
}) => {
  await open(page);
  await seedExplanation(page);
  const pin = reader(page).getByRole('button', { name: '查看第 1 行阅读助手解释' });
  await pin.click();
  await page.getByRole('button', { name: '继续问阅读助手', exact: true }).click();
  await chat(page).getByRole('button', { name: '新建阅读助手对话' }).click();
  const input = chat(page).getByRole('textbox', { name: '给阅读助手的消息' });
  await input.fill('还没有发送的另一段想法');
  await chat(page).getByRole('button', { name: '收起阅读助手', exact: true }).click();
  await pin.click();
  await page.getByRole('button', { name: '继续问阅读助手', exact: true }).click();
  await expect(input).toHaveValue('还没有发送的另一段想法');
  await expect(chat(page)).toContainText('请先处理当前对话中的草稿或回答');
  await expect(chat(page).locator('.qiqi-answer')).toHaveCount(0);
  await input.fill('');
  await chat(page).getByRole('button', { name: '收起阅读助手', exact: true }).click();
  await pin.click();
  await page.getByRole('button', { name: '继续问阅读助手', exact: true }).click();
  await expect(chat(page).locator('.qiqi-answer')).toContainText('完整保留的解释');
  await chat(page).getByRole('button', { name: '展开完整对话', exact: true }).click();
  await chat(page).getByRole('button', { name: '历史对话', exact: true }).click();
  await chat(page).getByRole('button', { name: '删除当前阅读助手对话' }).click();
  await chat(page).getByRole('button', { name: '确认删除对话' }).click();
  await expect(pin).toHaveCount(0);
  await expect(reader(page).locator('.cm-reading-reference')).toHaveCount(0);
});

test('outdated explanations cannot target changed source and long replies stay intact before saving', async ({
  page,
}) => {
  await open(page);
  await seedExplanation(page, { outdated: true });
  const pin = reader(page).getByRole('button', { name: '查看第 1 行阅读助手解释' });
  await pin.click();
  const explanation = page.getByRole('dialog', { name: '第 1 行阅读助手解释' });
  await expect(explanation).toContainText('原文已更新');
  await expect(explanation.getByRole('button', { name: '另存为批注' })).toHaveCount(0);
  await expect(explanation.getByRole('button', { name: '跳转到原文' })).toHaveCount(0);
  await expect(reader(page).locator('.cm-reading-reference')).toHaveCount(0);
  await explanation.getByRole('button', { name: '收起阅读助手解释' }).click();
  const longReply = '完整回答'.repeat(2600);
  await seedExplanation(page, { content: longReply });
  await pin.click();
  await explanation.getByRole('button', { name: '另存为批注' }).click();
  const draft = page.getByRole('textbox', { name: '批注内容' });
  await expect(draft).toHaveValue(longReply);
  await expect(page.getByRole('button', { name: '保存批注', exact: true })).toBeDisabled();
  await expect(page.getByRole('dialog', { name: '添加批注', exact: true })).toContainText(
    '10000 字限制',
  );
  await pin.click();
  await expect(draft).toHaveValue(longReply);
  await draft.fill('我精简后的解释');
  await page.getByRole('button', { name: '保存批注', exact: true }).click();
  await expect(reader(page).locator('.annotation-pill')).toContainText('我精简后的解释');
  expect(
    await page.evaluate(
      (userId) =>
        JSON.parse(
          localStorage.getItem(`codesip:qiqi:v1:${encodeURIComponent(userId)}:conversations`) ||
            '[]',
        )[0].messages[1].content,
      userId,
    ),
  ).toBe(longReply);
});

test('expanded explanations contain long content safely and logout removes the source cards', async ({
  page,
}) => {
  await open(page);
  let imageRequests = 0;
  await page.route('https://margin-tracker.example/**', async (route) => {
    imageRequests++;
    await route.fulfill({ body: '' });
  });
  await seedExplanation(page, {
    content:
      '<script>window.marginExecuted = true</script>\n\n![tracker](https://margin-tracker.example/pixel)\n\n' +
      '| 项目 | 说明 |\n| --- | --- |\n| ' +
      '长表格内容'.repeat(100) +
      ' | 保持内部滚动 |\n\n```text\n' +
      'LONG_SOURCE'.repeat(100) +
      '\n```',
  });
  await reader(page).getByRole('button', { name: '查看第 1 行阅读助手解释' }).click();
  const card = page.getByRole('dialog', { name: '第 1 行阅读助手解释' });
  await expect(card.locator('table')).toBeVisible();
  await expect(card.locator('.reading-explanation-answer pre')).toBeVisible();
  expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(
    await page.evaluate(() => (window as Window & { marginExecuted?: boolean }).marginExecuted),
  ).toBeUndefined();
  expect(imageRequests).toBe(0);
  await expect(card.locator('script,img')).toHaveCount(0);
  await card.getByRole('button', { name: '收起阅读助手解释' }).click();
  await expect.poll(() => page.evaluate(() => history.state?.codesipLayer)).toBeUndefined();
  await page.request.delete(`/api/libraries/${libraryId}`, { headers: { origin } });
  libraryId = '';
  await (await readerControl(page, '账号与退出')).click();
  await page
    .getByRole('dialog', { name: '当前账号' })
    .getByRole('button', { name: '退出登录', exact: true })
    .click();
  await expect(
    page.getByRole('button', { name: '账号与退出' }).filter({ hasText: '连接' }).first(),
  ).toBeVisible();
  await expect(page.locator('.reader-explanation-pin,.reading-explanation-card')).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      Object.keys(localStorage).some((key) => key.startsWith('codesip:qiqi:')),
    ),
  ).toBe(false);
  await page.evaluate(
    (userId) => window.dispatchEvent(new CustomEvent('codesip:qiqi-saved', { detail: { userId } })),
    userId,
  );
  await expect(page.locator('.reader-explanation-pin,.reading-explanation-card')).toHaveCount(0);
});
