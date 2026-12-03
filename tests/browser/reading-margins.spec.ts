import { test, expect, type Page } from '@playwright/test';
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
const chat = (page: Page) => page.getByRole('dialog', { name: '七七', exact: true });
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
  test(`source annotations sit in the margin without moving the reading position at ${width}`, async ({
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
    const pin = reader(page).locator('.annotation-pill');
    await expect(pin).toHaveCount(1);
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
    const source = (await reader(page).locator('.code-reader').boundingBox())!;
    const margin = (await reader(page)
      .getByRole('complementary', { name: '阅读批注' })
      .boundingBox())!;
    expect(margin.x).toBeGreaterThanOrEqual(source.x + source.width - 1);
    await pin.click();
    const dialog = page.getByRole('dialog', { name: '编辑批注', exact: true });
    await expect(dialog).toHaveAttribute('aria-modal', 'false');
    await expect(dialog.getByRole('textbox', { name: '批注内容' })).toHaveValue(
      '这里为什么声明成常量？',
    );
    expect(
      await reader(page)
        .locator('.cm-scroller')
        .evaluate((el) => el.scrollTop),
    ).toBe(scroll);
    expect((await dialog.boundingBox())!.width).toBeLessThan(width);
    await page.screenshot({ path: `.local/reading-margins-20261203/comment-${width}.png` });
    await dialog.getByRole('button', { name: '关闭批注' }).click();
    await reader(page).locator('.cm-lineNumbers .cm-reading-reference-gutter').click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: '关闭批注' }).click();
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
    await reader(page).getByRole('button', { name: '选段问七七' }).click();
    await chat(page).getByRole('textbox', { name: '给七七的消息' }).fill('解释一下');
    await chat(page).getByRole('button', { name: '发送', exact: true }).click();
    await expect(chat(page).locator('.qiqi-answer')).toContainText('保存当前数值');
    await chat(page).getByRole('button', { name: '关闭七七' }).click();
    const pin = reader(page).getByRole('button', { name: '查看第 1 行七七解释' });
    await expect(pin).toBeVisible();
    await expect(pin).toHaveAttribute('aria-expanded', 'false');
    expect(requests).toHaveLength(1);
    await expect(page.locator('.reading-explanation-answer')).toHaveCount(0);
    await pin.click();
    const explanation = page.getByRole('dialog', { name: '第 1 行七七解释' });
    await expect(explanation).toHaveAttribute('aria-modal', 'false');
    await expect(explanation).toContainText('保存当前数值');
    await page.screenshot({ path: `.local/reading-margins-20261203/explanation-${width}.png` });
    await explanation.getByRole('button', { name: '收起七七解释' }).click();
    await expect.poll(() => page.evaluate(() => history.state?.codesipLayer)).toBeUndefined();
    await page.reload();
    await expect(pin).toBeVisible();
    await expect(page.locator('.reading-explanation-answer')).toHaveCount(0);
    await pin.click();
    await explanation.getByRole('button', { name: '继续问七七' }).click();
    await expect(chat(page).locator('.qiqi-answer')).toContainText('保存当前数值');
    await expect(
      chat(page).getByRole('checkbox', { name: '本次允许读取这份原文', exact: false }),
    ).not.toBeChecked();
    await chat(page).getByRole('textbox', { name: '给七七的消息' }).fill('再举例');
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
    await chat(page).getByRole('button', { name: '关闭七七' }).click();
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
test('Markdown annotations remain beside the document while its marked paragraph and position survive reopening', async ({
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
  const article = reader(page).locator('article.markdown');
  await article.evaluate((el) => {
    el.scrollTop = 500;
  });
  const scroll = await article.evaluate((el) => el.scrollTop);
  await reader(page).locator('.annotation-pill').click();
  expect(await article.evaluate((el) => el.scrollTop)).toBe(scroll);
  await page.getByRole('button', { name: '关闭批注' }).click();
  await expect(reader(page).locator('.annotation-pill')).toBeInViewport();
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
  const pin = reader(page).getByRole('button', { name: '查看第 1 行七七解释' });
  await pin.click();
  await page.getByRole('button', { name: '继续问七七', exact: true }).click();
  await chat(page).getByRole('button', { name: '新建七七对话' }).click();
  const input = chat(page).getByRole('textbox', { name: '给七七的消息' });
  await input.fill('还没有发送的另一段想法');
  await chat(page).getByRole('button', { name: '收起七七', exact: true }).click();
  await pin.click();
  await page.getByRole('button', { name: '继续问七七', exact: true }).click();
  await expect(input).toHaveValue('还没有发送的另一段想法');
  await expect(chat(page)).toContainText('请先处理当前对话中的草稿或回答');
  await expect(chat(page).locator('.qiqi-answer')).toHaveCount(0);
  await input.fill('');
  await chat(page).getByRole('button', { name: '收起七七', exact: true }).click();
  await pin.click();
  await page.getByRole('button', { name: '继续问七七', exact: true }).click();
  await expect(chat(page).locator('.qiqi-answer')).toContainText('完整保留的解释');
  await chat(page).getByRole('button', { name: '展开完整对话', exact: true }).click();
  await chat(page).getByRole('button', { name: '删除当前七七对话' }).click();
  await chat(page).getByRole('button', { name: '确认删除对话' }).click();
  await expect(pin).toHaveCount(0);
  await expect(reader(page).locator('.cm-reading-reference')).toHaveCount(0);
});

test('outdated explanations cannot target changed source and long replies stay intact before saving', async ({
  page,
}) => {
  await open(page);
  await seedExplanation(page, { outdated: true });
  const pin = reader(page).getByRole('button', { name: '查看第 1 行七七解释' });
  await pin.click();
  const explanation = page.getByRole('dialog', { name: '第 1 行七七解释' });
  await expect(explanation).toContainText('原文已更新');
  await expect(explanation.getByRole('button', { name: '另存为批注' })).toHaveCount(0);
  await expect(explanation.getByRole('button', { name: '跳转到原文' })).toHaveCount(0);
  await expect(reader(page).locator('.cm-reading-reference')).toHaveCount(0);
  await explanation.getByRole('button', { name: '收起七七解释' }).click();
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
  await reader(page).getByRole('button', { name: '查看第 1 行七七解释' }).click();
  const card = page.getByRole('dialog', { name: '第 1 行七七解释' });
  await expect(card.locator('table')).toBeVisible();
  await expect(card.locator('.reading-explanation-answer pre')).toBeVisible();
  expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(
    await page.evaluate(() => (window as Window & { marginExecuted?: boolean }).marginExecuted),
  ).toBeUndefined();
  expect(imageRequests).toBe(0);
  await expect(card.locator('script,img')).toHaveCount(0);
  await card.getByRole('button', { name: '收起七七解释' }).click();
  await expect.poll(() => page.evaluate(() => history.state?.codesipLayer)).toBeUndefined();
  await page.request.delete(`/api/libraries/${libraryId}`, { headers: { origin } });
  libraryId = '';
  await (await readerControl(page, '账号与退出')).click();
  await page
    .getByRole('dialog', { name: '当前账号' })
    .getByRole('button', { name: '退出登录', exact: true })
    .click();
  await expect(page.getByRole('button', { name: '进入 CodeSip', exact: true })).toBeVisible();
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
