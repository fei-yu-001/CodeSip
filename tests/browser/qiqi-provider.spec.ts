import { test, expect } from './fixtures';
const origin = 'http://127.0.0.1:4319';

async function openAssistant(page: import('@playwright/test').Page) {
  const status = await (await page.request.get('/api/status')).json();
  const response = await page.request.post(
    status.needsSetup ? '/api/auth/setup' : '/api/auth/login',
    {
      headers: { origin },
      data: {
        username: 'browser',
        password: 'browser-test-password',
        ...(status.needsSetup ? { setupToken: 'browser-test-setup-key' } : {}),
      },
    },
  );
  expect(response.ok()).toBeTruthy();
  await page.goto('/');
  await page.getByRole('button', { name: '打开阅读助手' }).click();
  return page.getByRole('dialog', { name: '阅读助手', exact: true });
}

test('blank settings accept a user model and clear the key when changing providers', async ({
  page,
}) => {
  const endpoint = 'https://model.example/v1/chat/completions';
  const requests: any[] = [];
  await page.route('https://model.example/**', async (route) => {
    const request = route.request();
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'POST,OPTIONS',
    };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    requests.push(request.postDataJSON());
    expect(request.url()).toBe(endpoint);
    expect(request.headers().authorization).toBe('Bearer synthetic-bitwise-key');
    await route.fulfill({
      headers,
      contentType: 'application/json',
      body: JSON.stringify({
        choices: [{ message: { content: '合成回答' }, finish_reason: 'stop' }],
      }),
    });
  });
  const dialog = await openAssistant(page);
  await dialog.getByRole('button', { name: '阅读助手 API 设置' }).click();
  const address = dialog.getByLabel('API 地址', { exact: true });
  const models = dialog.getByRole('combobox', { name: '模型', exact: true });
  await expect(address).toHaveValue('');
  await expect(models).toHaveValue('');
  await expect(dialog.getByLabel('API Key', { exact: true })).toHaveValue('');
  await address.fill('https://previous.example/v1');
  await dialog.getByLabel('API Key', { exact: true }).fill('synthetic-other-provider-key');
  await address.fill('https://model.example/v1');
  await models.fill('model-b');
  await expect(dialog.getByLabel('API Key', { exact: true })).toHaveValue('');
  await dialog.getByLabel('API Key', { exact: true }).fill('synthetic-bitwise-key');
  await dialog.getByRole('button', { name: '保存 API 设置' }).click();
  await dialog.getByRole('textbox', { name: '给阅读助手的消息' }).fill('测试模型调用');
  await dialog.getByRole('button', { name: '发送', exact: true }).click();
  await expect(dialog.locator('.qiqi-answer').last()).toContainText('合成回答');
  expect(requests).toHaveLength(1);
  expect(requests[0].model).toBe('model-b');
  expect(JSON.stringify(requests[0])).not.toContain('synthetic-bitwise-key');
});

test('assistant configuration JSON imports the personal settings and exports without a key by default', async ({
  page,
}) => {
  const dialog = await openAssistant(page);
  await dialog.getByRole('button', { name: '阅读助手 API 设置' }).click();
  await dialog.getByRole('textbox', { name: '助手昵称' }).fill('小斐阅读助手');
  await dialog.getByRole('textbox', { name: '附加角色设定' }).fill('回答简洁。');
  await dialog.getByLabel('API 地址', { exact: true }).fill('https://model.example/v1');
  await dialog.getByLabel('模型', { exact: true }).fill('model-a');
  await dialog.getByLabel('API Key', { exact: true }).fill('synthetic-config-key');
  const downloadPromise = page.waitForEvent('download');
  await dialog.getByRole('button', { name: '导出助手配置' }).click();
  const download = await downloadPromise;
  const path = await download.path();
  expect(path).toBeTruthy();
  const fs = await import('node:fs/promises');
  const exported = JSON.parse(await fs.readFile(path!, 'utf8'));
  expect(exported.name).toBe('小斐阅读助手');
  expect(exported.persona).toBe('回答简洁。');
  expect(exported.apiKey).toBeUndefined();

  const avatar =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=';
  const json = {
    version: 1,
    name: '书页',
    avatar,
    persona: '语气活泼。',
    baseUrl: 'https://imported.example/v1',
    model: 'glm-5.4',
    models: ['glm-5.4', 'glm-5.3'],
    rememberKey: true,
    apiKey: 'synthetic-imported-key',
  };
  await dialog.getByLabel('选择助手配置文件').setInputFiles({
    name: 'assistant.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(json)),
  });
  await expect(dialog.getByRole('textbox', { name: '助手昵称' })).toHaveValue('书页');
  await expect(dialog.getByRole('textbox', { name: 'API 地址', exact: true })).toHaveValue(
    'https://imported.example/v1',
  );
  const importedModels = dialog.getByRole('combobox', { name: '模型', exact: true });
  await expect(importedModels).toHaveValue('glm-5.4');
  await expect(dialog.locator('#codesip-assistant-models')).toHaveCount(0);
  await importedModels.focus();
  await page.keyboard.press('ArrowDown');
  await expect(dialog.getByRole('listbox', { name: '可用模型' }).getByRole('option')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(dialog.getByLabel('API Key', { exact: true })).toHaveValue('synthetic-imported-key');
  await expect(dialog.getByLabel('附加角色设定')).toHaveValue('语气活泼。');
  await dialog.getByRole('button', { name: '保存 API 设置' }).click();
  await expect(dialog.locator('.qiqi-assistant-identity strong')).toHaveText('书页');
  await expect(dialog.locator('.qiqi-assistant-identity img')).toHaveAttribute('src', avatar);
});
