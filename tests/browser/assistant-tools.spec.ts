import { test, expect } from './fixtures';
import { strToU8, zipSync } from 'fflate';

test.use({ serviceWorkers: 'block' });

test('reading tools resolve links and preview, save and undo annotations and summaries', async ({
  page,
}) => {
  const origin = 'https://codesip-local.invalid';
  await page.route(origin + '/**', async (route) => {
    const url = new URL(route.request().url());
    const response = await page.request.get('http://127.0.0.1:4319' + url.pathname + url.search);
    await route.fulfill({ response });
  });
  await page.addInitScript(() => {
    localStorage.setItem(
      'codesip:qiqi:v1:codesip-local-device:config',
      JSON.stringify({
        baseUrl: 'https://model.example/v1',
        model: 'test',
        rememberKey: false,
      }),
    );
  });
  const calls = [
    ['resolve_note_links', { path: 'README.md' }],
    ['propose_annotation', { line: 3, snippet: '第一段正文', note: '从第一段开始复习' }],
    null,
    ['list_annotations', { scope: 'project', folder: '' }],
    ['compile_reading_summary', { folder: '' }],
    null,
  ] as const;
  let count = 0;
  const results: string[] = [];
  await page.route('https://model.example/**', async (route) => {
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'POST,OPTIONS',
    };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const last = route.request().postDataJSON().messages.at(-1);
    if (last.role === 'tool') results.push(last.content);
    const call = calls[count++];
    const message = call
      ? {
          tool_calls: [
            {
              id: 'step-' + count,
              type: 'function',
              function: { name: call[0], arguments: JSON.stringify(call[1]) },
            },
          ],
        }
      : { content: count === 3 ? '批注预览已生成' : '总结草稿正文' };
    await route.fulfill({
      headers,
      json: { choices: [{ message, finish_reason: call ? 'tool_calls' : 'stop' }] },
    });
  });
  await page.goto(origin + '/index.html#notes');
  await page.getByRole('button', { name: '导入笔记', exact: true }).click();
  await page.getByLabel('选择 ZIP 文件或文档').setInputFiles({
    name: '课程.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from(
      zipSync({
        'README.md': strToU8('# 课程\n\n第一段正文 [[参考]]'),
        '参考.md': strToU8('[[README]]'),
      }),
    ),
  });
  await page.getByRole('button', { name: '导入并开始阅读' }).click();
  await page.getByRole('button', { name: '阅读助手 选段提问', exact: true }).click();
  const chat = page.getByRole('dialog', { name: '阅读助手', exact: true });
  const ask = async (question: string) => {
    await chat.getByLabel('给阅读助手的消息').fill(question);
    await chat.getByRole('button', { name: '发送', exact: true }).click();
  };
  await chat.getByText(/阅读工具 ·/).click();
  await expect(chat.locator('.qiqi-toolbox')).toContainText('解析笔记双链');
  await chat.getByText(/阅读工具 ·/).click();
  await ask('沿着双链查阅并批注');
  const confirm = chat.getByRole('button', { name: '确认保存批注' });
  await expect(confirm).toBeVisible();
  expect(JSON.parse(results[0]).incoming[0].path).toBe('参考.md');
  expect(JSON.parse(results[0]).outgoing[0].path).toBe('参考.md');
  const stored = (kind: string) =>
    page.evaluate(
      (prefix) =>
        Object.keys(localStorage)
          .filter((key) => key.startsWith(prefix))
          .map((key) => localStorage.getItem(key))
          .join(''),
      'codesip:' + kind + ':v2:',
    );
  expect(await stored('annotations')).not.toContain('从第一段开始复习');
  await confirm.click();
  await expect(chat.getByText('批注已保存', { exact: true })).toBeVisible();
  expect(await stored('annotations')).toContain('从第一段开始复习');
  await chat.getByRole('button', { name: '撤回这条批注' }).click();
  expect(await stored('annotations')).not.toContain('从第一段开始复习');
  await ask('汇总本库批注');
  await chat.getByRole('button', { name: '预览阅读总结' }).click();
  await expect(chat.getByLabel('总结内容预览')).toHaveValue('总结草稿正文');
  await chat.getByRole('button', { name: '确认保存为本机笔记' }).click();
  await expect(chat.getByRole('heading', { name: '总结已保存' })).toBeVisible();
  await chat.getByRole('button', { name: '撤回这份总结' }).click();
  await chat.getByLabel('总结保存位置').selectOption('append');
  expect(await stored('document')).not.toContain('总结草稿正文');
  await chat.getByRole('button', { name: '确认追加到编辑版' }).click();
  await expect(chat.getByRole('heading', { name: '总结已保存' })).toBeVisible();
  expect(JSON.parse(await stored('document')).copy.content).toContain('总结草稿正文');
  await chat.getByRole('button', { name: '撤回这份总结' }).click();
  await expect(chat.getByLabel('总结内容预览')).toBeVisible();
  expect(await stored('document')).not.toContain('总结草稿正文');
  // Undoing a summary refreshes the reader and may start a new Markdown worker.
  await page.unrouteAll({ behavior: 'wait' });
});
