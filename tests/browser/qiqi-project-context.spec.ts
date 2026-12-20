import { test, expect, type Page } from './fixtures';
import { readFile } from 'node:fs/promises';
import { zipSync, strToU8 } from 'fflate';
const origin = 'http://127.0.0.1:4319';
const endpoint = 'https://project-context.example/v1/chat/completions';
const headers = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
};
const chat = (page: Page) => page.getByRole('dialog', { name: '阅读助手', exact: true });
const reader = (page: Page) => page.locator('.reader-panel:not([hidden])');
let libraryId = '',
  otherLibraryId = '',
  userId = '';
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
  const imported = await page.request.post('/api/import?kind=code&name=Project-context-fixture', {
    headers: { origin },
    multipart: {
      file: {
        name: 'project.zip',
        mimeType: 'application/zip',
        buffer: Buffer.from(
          zipSync({
            'README.md': strToU8(
              '# PROJECT_ONE_ENTRY\n\n从这个文件开始阅读项目。\n\n' +
                '这是合成教学文档。\n\n'.repeat(25),
            ),
            'src/Controller.java': strToU8('class Controller {\n  Service springBean;\n}\n'),
            'src/Service.java': strToU8(
              'class Service {\n  String explain() { return "PROJECT_ONE_SERVICE"; }\n}\n',
            ),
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
          baseUrl: 'https://project-context.example/v1',
          model: 'synthetic-model',
          apiKey: '',
          rememberKey: false,
        }),
      ),
    { userId },
  );
});
test.afterEach(async ({ page }) => {
  for (const id of [libraryId, otherLibraryId])
    if (id) await page.request.delete(`/api/libraries/${id}`, { headers: { origin } });
  libraryId = '';
  otherLibraryId = '';
});
async function send(page: Page, text: string) {
  await chat(page).getByRole('textbox', { name: '给阅读助手的消息' }).fill(text);
  await chat(page).getByRole('button', { name: '发送', exact: true }).click();
}
async function open(page: Page) {
  await page.goto(`/#code/${libraryId}?file=README.md`);
  await expect(reader(page).locator('.markdown-content')).toBeVisible();
  const built = await readFile('dist/web/index.html', 'utf8');
  await expect(page.locator('meta[name="codesip-version"]')).toHaveAttribute(
    'content',
    /name="codesip-version" content="([^"]+)"/.exec(built)![1],
  );
  await page.getByRole('button', { name: '打开阅读助手', exact: true }).click();
}
for (const width of [373, 412, 1440]) {
  test(`automatic file context, related code and follow-ups at ${width}px`, async ({
    page,
  }, info) => {
    test.skip((width === 1440) !== (info.project.name === 'desktop'));
    await page.setViewportSize({ width, height: 915 });
    const requests: any[] = [];
    await page.route(endpoint, async (route) => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      const body = route.request().postDataJSON();
      requests.push(body);
      const userAt = body.messages.findLastIndex((message: any) => message.role === 'user');
      const results = body.messages.slice(userAt).filter((message: any) => message.role === 'tool');
      const calls = [
        ['list_project_files', { query: '', offset: 0 }],
        ['search_project', { query: 'springBean', offset: 0 }],
        ['read_project_file', { path: 'src/Service.java', startLine: 1, lineCount: 3 }],
      ];
      const step = calls[results.length];
      const message = step
        ? {
            tool_calls: [
              {
                id: `tool-${results.length}`,
                type: 'function',
                function: { name: step[0], arguments: JSON.stringify(step[1]) },
              },
            ],
          }
        : { content: '已结合 Controller 与 Service 的实现解释调用关系。' };
      await route.fulfill({
        headers,
        contentType: 'application/json',
        body: JSON.stringify({
          choices: [{ message, finish_reason: step ? 'tool_calls' : 'stop' }],
        }),
      });
    });
    await open(page);
    await expect(chat(page).locator('.qiqi-pending-context')).toContainText('README.md');
    await expect(chat(page).getByRole('checkbox')).toHaveCount(0);
    await expect(reader(page).getByRole('complementary', { name: '阅读批注' })).toHaveCount(0);
    const dimensions = await reader(page).evaluate((el) => {
      const parent = el.querySelector('.markdown-reader')!.getBoundingClientRect();
      const article = el.querySelector('article.markdown')!.getBoundingClientRect();
      return { parent: parent.width, article: article.width };
    });
    expect(dimensions.article).toBeCloseTo(dimensions.parent, 0);
    await send(page, '这个项目如何调用 Service？');
    await expect(chat(page).locator('.qiqi-answer').last()).toContainText('调用关系');
    expect(requests).toHaveLength(4);
    expect(requests[0].messages.at(-1).content).toContain('PROJECT_ONE_ENTRY');
    expect(requests[1].messages.at(-1).content).toContain('src/Service.java');
    expect(requests[2].messages.at(-1).content).toContain('Service springBean');
    expect(requests[3].messages.at(-1).content).toContain('PROJECT_ONE_SERVICE');
    expect(JSON.stringify(requests)).not.toContain('当前账号');
    await send(page, '再结合实现详细说说');
    await expect(chat(page).locator('.qiqi-answer').last()).toContainText('调用关系');
    expect(requests).toHaveLength(8);
    expect(requests[4].messages.at(-1).content).toContain('README.md');
    await chat(page).getByRole('button', { name: '收起阅读助手', exact: true }).click();
    await expect(chat(page)).toBeHidden();
    await reader(page)
      .locator('article.markdown')
      .evaluate((el) => {
        el.scrollTop = 100;
      });
    await expect
      .poll(() =>
        reader(page)
          .locator('article.markdown')
          .evaluate((el) => el.scrollTop),
      )
      .toBeGreaterThan(0);
    await page.getByRole('button', { name: '展开阅读助手', exact: true }).click();
    await expect(chat(page)).toBeVisible();
    await chat(page).getByRole('button', { name: '关闭阅读助手', exact: true }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    await page.screenshot({ path: `.local/qiqi-context-20261204/reader-${width}.png` });
  });
}
test('changing projects or active tabs does not forward another project or a hidden tab', async ({
  page,
}) => {
  const requests: any[] = [];
  await page.route(endpoint, async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    requests.push(route.request().postDataJSON());
    await route.fulfill({
      headers,
      contentType: 'application/json',
      body: JSON.stringify({
        choices: [{ message: { content: '收到当前文件。' }, finish_reason: 'stop' }],
      }),
    });
  });
  await open(page);
  await send(page, 'PROJECT_ONE_QUESTION');
  await expect(chat(page).locator('.qiqi-answer').last()).toContainText('收到');
  await chat(page).getByRole('button', { name: '关闭阅读助手' }).click();
  // A direct hash change bypasses the app's overlay-aware navigation.
  await expect.poll(() => page.evaluate(() => history.state?.codesipLayer)).toBeUndefined();
  await page.evaluate((id) => {
    location.hash = `code/${id}?file=src/Controller.java`;
  }, libraryId);
  await expect(reader(page).locator('.cm-content')).toBeVisible();
  await page.getByRole('button', { name: '打开阅读助手', exact: true }).click();
  await expect(chat(page).locator('.qiqi-pending-context')).toContainText('src/Controller.java');
  await send(page, '这个类呢？');
  await expect(chat(page).locator('.qiqi-answer').last()).toContainText('收到');
  expect(requests[1].messages.at(-1).content).toContain('src/Controller.java');
  await chat(page).getByRole('button', { name: '关闭阅读助手' }).click();
  await expect.poll(() => page.evaluate(() => history.state?.codesipLayer)).toBeUndefined();
  const imported = await page.request.post('/api/import?kind=code&name=Other-project', {
    headers: { origin },
    multipart: {
      file: {
        name: 'other.zip',
        mimeType: 'application/zip',
        buffer: Buffer.from(
          zipSync({ 'second.ts': strToU8('export const PROJECT_TWO_ENTRY = true;') }),
        ),
      },
    },
  });
  expect(imported.ok()).toBeTruthy();
  otherLibraryId = (await imported.json()).library.id;
  await page.evaluate((id) => {
    location.hash = `code/${id}?file=second.ts`;
  }, otherLibraryId);
  await expect(reader(page).locator('.cm-content')).toContainText('PROJECT_TWO_ENTRY');
  await page.getByRole('button', { name: '打开阅读助手', exact: true }).click();
  await send(page, '解释当前项目');
  await expect(chat(page).locator('.qiqi-answer').last()).toContainText('收到');
  expect(requests).toHaveLength(3);
  expect(JSON.stringify(requests[2])).toContain('PROJECT_TWO_ENTRY');
  expect(JSON.stringify(requests[2])).not.toContain('PROJECT_ONE_');
  await expect(chat(page).locator('.qiqi-user')).toHaveCount(1);
});
