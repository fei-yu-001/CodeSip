import { test, expect } from './fixtures';
import { readerControl } from './reader-controls';

const origin = 'http://127.0.0.1:4319';
const headers = { origin };
const tinyPngBase64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=';

test('reader, code block, and AI panel controls expose accessible names, states, focus, and >=24px targets', async ({
  page,
}, info) => {
  const status = await (await page.request.get('/api/status')).json();
  const auth = await page.request.post(status.needsSetup ? '/api/auth/setup' : '/api/auth/login', {
    headers,
    data: {
      username: 'browser',
      password: 'browser-test-password',
      ...(status.needsSetup ? { setupToken: 'browser-test-setup-key' } : {}),
    },
  });
  expect(auth.ok()).toBeTruthy();

  // Create a notes library with a markdown note containing a code block and an image attachment
  // so that tree-filter-pills (notes + assets) and CodeBlockView both render.
  const created = await page.request.post('/api/libraries', {
    headers,
    data: { name: `无障碍测试-${info.project.name}`, kind: 'notes' },
  });
  expect(created.ok()).toBeTruthy();
  const lib = (await created.json()).library;
  const token = (
    await (await page.request.post(`/api/libraries/${lib.id}/token`, { headers })).json()
  ).token;

  const md = [
    '# 无障碍回归测试',
    '',
    '## 代码块检查',
    '',
    '```typescript',
    'export function greet(name: string) {',
    '  return `Hello, ${name}!`;',
    '}',
    '```',
  ].join('\n');

  const sync = await page.request.post(`/api/libraries/${lib.id}/sync`, {
    headers: { authorization: `Bearer ${token}` },
    data: {
      baseRevision: 0,
      upserts: [
        { path: '指南.md', content: Buffer.from(md).toString('base64') },
        { path: 'photo.png', content: tinyPngBase64 },
      ],
      deleted: [],
    },
  });
  expect(sync.ok()).toBeTruthy();

  await page.goto(`/#notes/${lib.id}?file=${encodeURIComponent('指南.md')}`);
  await expect(page.getByRole('heading', { name: '无障碍回归测试' })).toBeVisible();

  // 1. CodeBlockView controls: wrap toggle, fullscreen toggle, A-/A+, focus restoration, target size
  const codeCard = page.locator('.code-block-card').first();
  await expect(codeCard).toBeVisible();

  const wrapBtn = codeCard.locator('.code-tool-btn').filter({ hasText: /换行|滚动/ });
  await expect(wrapBtn).toHaveAttribute('aria-pressed', 'true');
  await wrapBtn.click();
  await expect(wrapBtn).toHaveAttribute('aria-pressed', 'false');
  await wrapBtn.click();
  await expect(wrapBtn).toHaveAttribute('aria-pressed', 'true');

  const codeToolButtons = codeCard.locator('.code-tool-btn');
  const toolCount = await codeToolButtons.count();
  expect(toolCount).toBeGreaterThanOrEqual(3);
  for (let i = 0; i < toolCount; i++) {
    const box = await codeToolButtons.nth(i).boundingBox();
    expect(box).not.toBeNull();
    if (info.project.name === 'mobile') {
      expect(box!.width).toBeGreaterThanOrEqual(36);
      expect(box!.height).toBeGreaterThanOrEqual(34);
    } else {
      expect(box!.width).toBeGreaterThanOrEqual(24);
      expect(box!.height).toBeGreaterThanOrEqual(24);
    }
  }

  // Fullscreen toggle: dynamic aria-label, aria-pressed, focus entry & restoration, A-/A+ labels & size
  const enterFullscreenBtn = codeCard.getByRole('button', { name: '全屏沉浸查看', exact: true });
  await expect(enterFullscreenBtn).toHaveAttribute('aria-pressed', 'false');
  await enterFullscreenBtn.click();

  const fullscreenDialog = page.getByRole('dialog', { name: '代码全屏阅读', exact: true });
  await expect(fullscreenDialog).toBeVisible();
  const exitFullscreenBtn = fullscreenDialog.getByRole('button', { name: '退出全屏', exact: true });
  await expect(exitFullscreenBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(exitFullscreenBtn).toBeFocused();

  const decreaseFontBtn = fullscreenDialog.getByRole('button', {
    name: '减小代码字号',
    exact: true,
  });
  const increaseFontBtn = fullscreenDialog.getByRole('button', {
    name: '增大代码字号',
    exact: true,
  });
  await expect(decreaseFontBtn).toBeVisible();
  await expect(increaseFontBtn).toBeVisible();

  const decBox = await decreaseFontBtn.boundingBox();
  const incBox = await increaseFontBtn.boundingBox();
  expect(decBox!.width).toBeGreaterThanOrEqual(24);
  expect(decBox!.height).toBeGreaterThanOrEqual(24);
  expect(incBox!.width).toBeGreaterThanOrEqual(24);
  expect(incBox!.height).toBeGreaterThanOrEqual(24);

  await increaseFontBtn.click();
  await expect(fullscreenDialog.locator('.font-size-indicator')).toHaveText('14px');
  await decreaseFontBtn.click();
  await expect(fullscreenDialog.locator('.font-size-indicator')).toHaveText('13px');

  // Exit fullscreen via Escape or exit button and verify focus returns to trigger button
  await exitFullscreenBtn.click();
  await expect(fullscreenDialog).toBeHidden();
  await expect(codeCard.getByRole('button', { name: '全屏沉浸查看', exact: true })).toBeFocused();

  // 2. App.tsx: tree-filter-pills (aria-pressed & >= 24px tall) and showSearch / showOutline (aria-expanded)
  if (info.project.name === 'desktop') {
    const notesPill = page.locator('.tree-filter-pills .tree-pill').nth(0);
    const allPill = page.locator('.tree-filter-pills .tree-pill').nth(1);
    await expect(notesPill).toHaveAttribute('aria-pressed', 'true');
    await expect(allPill).toHaveAttribute('aria-pressed', 'false');

    const notesBox = await notesPill.boundingBox();
    const allBox = await allPill.boundingBox();
    expect(notesBox!.height).toBeGreaterThanOrEqual(24);
    expect(allBox!.height).toBeGreaterThanOrEqual(24);

    await allPill.click();
    await expect(notesPill).toHaveAttribute('aria-pressed', 'false');
    await expect(allPill).toHaveAttribute('aria-pressed', 'true');
    await notesPill.click();
    await expect(notesPill).toHaveAttribute('aria-pressed', 'true');

    const searchBtn = await readerControl(page, '搜索项目内容');
    await expect(searchBtn).toHaveAttribute('aria-expanded', 'false');
    await searchBtn.click();
    await expect(searchBtn).toHaveAttribute('aria-expanded', 'true');
    await searchBtn.click();
    await expect(searchBtn).toHaveAttribute('aria-expanded', 'false');

    const outlineBtn = await readerControl(page, '文件大纲');
    await expect(outlineBtn).toHaveAttribute('aria-expanded', 'false');
    await outlineBtn.click();
    await expect(outlineBtn).toHaveAttribute('aria-expanded', 'true');
    await outlineBtn.click();
    await expect(outlineBtn).toHaveAttribute('aria-expanded', 'false');
  }

  // 3. QiqiPanel: .qiqi-pending-thumb button >= 24x24px without clipping
  await page.getByRole('button', { name: '打开阅读助手' }).click();
  const qiqiDialog = page.getByRole('dialog', { name: '阅读助手', exact: true });
  await expect(qiqiDialog).toBeVisible();

  await qiqiDialog.locator('.qiqi-composer input[type="file"]').setInputFiles({
    name: 'sample.png',
    mimeType: 'image/png',
    buffer: Buffer.from(tinyPngBase64, 'base64'),
  });

  const pendingThumb = qiqiDialog.locator('.qiqi-pending-thumb').first();
  const removeImgBtn = qiqiDialog.getByRole('button', { name: '移除图片 1', exact: true });
  await expect(removeImgBtn).toBeVisible();

  const thumbBox = await pendingThumb.boundingBox();
  const removeBox = await removeImgBtn.boundingBox();
  expect(thumbBox).not.toBeNull();
  expect(removeBox).not.toBeNull();
  expect(removeBox!.width).toBeGreaterThanOrEqual(24);
  expect(removeBox!.height).toBeGreaterThanOrEqual(24);
  expect(removeBox!.x).toBeGreaterThanOrEqual(thumbBox!.x);
  expect(removeBox!.y).toBeGreaterThanOrEqual(thumbBox!.y);
  expect(removeBox!.x + removeBox!.width).toBeLessThanOrEqual(thumbBox!.x + thumbBox!.width + 0.5);
  expect(removeBox!.y + removeBox!.height).toBeLessThanOrEqual(
    thumbBox!.y + thumbBox!.height + 0.5,
  );

  await removeImgBtn.click();
  await expect(removeImgBtn).toBeHidden();

  // 4. QiqiContextPicker: .qiqi-picker-clear >= 24x24px without clipping
  await qiqiDialog.getByRole('button', { name: '添加附件或范围', exact: true }).click();
  await qiqiDialog.getByRole('menuitem', { name: '选择文件 / 文件夹' }).click();
  const picker = qiqiDialog.getByRole('region', { name: '选择阅读范围', exact: true });
  await expect(picker).toBeVisible();

  const searchInput = picker.getByRole('searchbox', { name: '搜索文件或文件夹', exact: true });
  await searchInput.fill('指南');
  const clearBtn = picker.getByRole('button', { name: '清空搜索', exact: true });
  await expect(clearBtn).toBeVisible();

  const searchBox = await picker.locator('.qiqi-picker-search').boundingBox();
  const clearBox = await clearBtn.boundingBox();
  expect(searchBox).not.toBeNull();
  expect(clearBox).not.toBeNull();
  expect(clearBox!.width).toBeGreaterThanOrEqual(24);
  expect(clearBox!.height).toBeGreaterThanOrEqual(24);
  expect(clearBox!.x).toBeGreaterThanOrEqual(searchBox!.x);
  expect(clearBox!.y).toBeGreaterThanOrEqual(searchBox!.y);
  expect(clearBox!.x + clearBox!.width).toBeLessThanOrEqual(searchBox!.x + searchBox!.width + 0.5);
  expect(clearBox!.y + clearBox!.height).toBeLessThanOrEqual(
    searchBox!.y + searchBox!.height + 0.5,
  );

  await clearBtn.click();
  await expect(searchInput).toHaveValue('');
});
