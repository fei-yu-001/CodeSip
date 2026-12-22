import { test, expect, type Page } from './fixtures';
import { readFile } from 'node:fs/promises';
import { zipSync, strToU8 } from 'fflate';

const origin = 'http://127.0.0.1:4319';
const endpoint = 'https://reading-sheet.example/v1/chat/completions';
const code = Array.from(
  { length: 180 },
  (_, i) => `export const value${String(i).padStart(3, '0')} = ${i};`,
).join('\n');
const chat = (page: Page) => page.getByRole('dialog', { name: '阅读助手', exact: true });
const reader = (page: Page) => page.locator('.reader-panel:not([hidden])');
const headers = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
};
let libraryId = '';
let userId = '';
const releases: Array<() => void> = [];

test.beforeEach(async ({ page }) => {
  const needsSetup = (await (await page.request.get('/api/status')).json()).needsSetup;
  const login = await page.request.post(needsSetup ? '/api/auth/setup' : '/api/auth/login', {
    headers: { origin },
    data: {
      username: 'browser',
      password: 'browser-test-password',
      ...(needsSetup ? { setupToken: 'browser-test-setup-key' } : {}),
    },
  });
  expect(login.ok()).toBeTruthy();
  userId = (await login.json()).user.id;
  const imported = await page.request.post('/api/import?kind=code&name=reading-sheet-fixture', {
    headers: { origin },
    multipart: {
      file: {
        name: 'fixture.zip',
        mimeType: 'application/zip',
        buffer: Buffer.from(
          zipSync({
            'source.ts': strToU8(code),
            'other.ts': strToU8('DO_NOT_SEND_OTHER_FILE'),
            'notes.md': strToU8(
              '# Reading\n\nA synthetic explanation.\n\n' + 'More reading.\n\n'.repeat(80),
            ),
          }),
        ),
      },
    },
  });
  expect(imported.ok()).toBeTruthy();
  libraryId = (await imported.json()).library.id;
  await page.addInitScript(
    ({ userId }) => {
      localStorage.setItem(
        `codesip:qiqi:v1:${encodeURIComponent(userId)}:config`,
        JSON.stringify({
          baseUrl: 'https://reading-sheet.example/v1',
          model: 'synthetic-model',
          apiKey: '',
          rememberKey: false,
        }),
      );
    },
    { userId },
  );
});
test.afterEach(async ({ page }) => {
  for (const release of releases.splice(0)) release();
  if (libraryId) await page.request.delete(`/api/libraries/${libraryId}`, { headers: { origin } });
  libraryId = '';
});
async function openCode(page: Page) {
  await page.goto(`/#code/${libraryId}?file=source.ts`);
  await expect(reader(page).locator('.cm-content')).toBeVisible();
  const built = await readFile('dist/web/index.html', 'utf8');
  const version = /name="codesip-version" content="([^"]+)"/.exec(built)![1];
  await expect(page.locator('meta[name="codesip-version"]')).toHaveAttribute('content', version);
}
async function attachVisibleLine(page: Page) {
  const scroller = reader(page).locator('.cm-scroller');
  await scroller.evaluate((element) => {
    element.scrollTop = 1400;
  });
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(1000);
  const visibleText = await scroller.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    return [...element.querySelectorAll<HTMLElement>('.cm-line')].find((row) => {
      const rect = row.getBoundingClientRect();
      return (
        rect.top > bounds.top + 5 &&
        rect.bottom < bounds.top + 170 &&
        row.textContent?.includes('export const')
      );
    })!.textContent!;
  });
  // Use real editor input. Dispatching selectionchange while holding a DOM row
  // can synchronously replace that row as CodeMirror reconciles the selection.
  const line = reader(page).locator('.cm-line').filter({ hasText: visibleText }).first();
  await line.click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+End');
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe(visibleText);
  const selected = {
    text: visibleText,
    y: (await line.boundingBox())!.y,
    scroll: await scroller.evaluate((el) => el.scrollTop),
  };
  await reader(page).getByRole('button', { name: '选段问阅读助手' }).click();
  await expect(chat(page)).toHaveAttribute('aria-modal', 'false');
  await expect(chat(page).locator('.qiqi-pending-context')).toContainText('source.ts');
  return selected;
}
async function sourceScroll(page: Page) {
  return reader(page)
    .locator('.cm-scroller')
    .evaluate((el) => el.scrollTop);
}
// Inline strips change the content height, so the stable expectation is the
// source row at the top of the viewport, not a raw scroll offset.
async function topSourceLine(page: Page) {
  return reader(page)
    .locator('.cm-line')
    .evaluateAll((lines) => {
      const scroller = lines[0]?.closest('.cm-scroller');
      if (!scroller) return '';
      const top = scroller.getBoundingClientRect().top + 4;
      return lines.find((line) => line.getBoundingClientRect().bottom > top)?.textContent || '';
    });
}
function sourceLineNumber(text: string): number {
  const match = /value(\d+)/.exec(text);
  return match ? Number(match[1]) : -1;
}
async function send(page: Page, text: string) {
  await chat(page).getByRole('textbox', { name: '给阅读助手的消息' }).fill(text);
  await chat(page).getByRole('button', { name: '发送', exact: true }).click();
}
for (const width of [373, 412, 1440]) {
  test(`reading question stays beside its source and survives the island at ${width}`, async ({
    page,
    context,
  }, info) => {
    test.skip((width === 1440) !== (info.project.name === 'desktop'));
    await page.setViewportSize({ width, height: 915 });
    const requests: any[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    releases.push(release);
    await page.route(endpoint, async (route) => {
      if (route.request().method() === 'OPTIONS') {
        await route.fulfill({ status: 204, headers });
        return;
      }
      requests.push(route.request().postDataJSON());
      await gate;
      await route
        .fulfill({
          headers,
          contentType: 'text/event-stream',
          body: `data: ${JSON.stringify({ choices: [{ delta: { content: '这是所选常量的解释。\n\n' + '可以继续对照代码阅读。\n\n'.repeat(30) } }] })}\n\ndata: [DONE]\n\n`,
        })
        .catch(() => {});
    });
    await openCode(page);
    const url = page.url();
    const selected = await attachVisibleLine(page);
    expect(await sourceScroll(page)).toBe(selected.scroll);
    expect(
      (await reader(page)
        .locator('.cm-line')
        .filter({ hasText: selected.text })
        .first()
        .boundingBox())!.y,
    ).toBeCloseTo(selected.y, 0);
    await expect(chat(page).getByRole('textbox', { name: '给阅读助手的消息' })).not.toBeFocused();
    await expect(
      chat(page).getByRole('checkbox', { name: '本次允许读取这份原文', exact: false }),
    ).toHaveCount(0);
    const bounds = (await chat(page).boundingBox())!;
    expect(bounds.height).toBeLessThanOrEqual(915 * (width < 600 ? 0.6 : 0.73));
    expect(bounds.y).toBeGreaterThan(180);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    const sourceBounds = (await reader(page).locator('.cm-scroller').boundingBox())!;
    await page.mouse.move(sourceBounds.x + 32, sourceBounds.y + 65);
    await page.mouse.wheel(0, 180);
    await expect.poll(() => sourceScroll(page)).toBeGreaterThan(selected.scroll);
    const retained = await sourceScroll(page);
    const anchorLine = await topSourceLine(page);
    await send(page, '请解释所选代码');
    await expect.poll(() => requests.length).toBe(1);
    await chat(page).getByRole('button', { name: '收起阅读助手' }).click();
    await expect(chat(page)).toHaveCount(0);
    await expect(page.getByRole('region', { name: '阅读助手浮窗' })).toContainText('正在回答');
    await expect.poll(() => page.evaluate(() => history.state?.codesipLayer)).toBeUndefined();
    expect(await topSourceLine(page)).toBe(anchorLine);
    if (width < 600) {
      const directory = (await page.getByRole('button', { name: '打开目录', exact: true }).boundingBox())!;
      const island = (await page.locator('.qiqi-island-actions').boundingBox())!;
      expect(island.y).toBeGreaterThan(directory.y + directory.height);
      expect(island.x + island.width).toBeLessThanOrEqual(width);
    }
    release();
    await expect(page.getByRole('region', { name: '阅读助手浮窗' })).toContainText('查看回答');
    await page.screenshot({ path: `.local/qiqi-reading-20261203/island-${width}.png` });
    await page.getByRole('button', { name: '展开阅读助手' }).click();
    await expect(chat(page).locator('.qiqi-answer')).toContainText('所选常量');
    expect(requests).toHaveLength(1);
    expect(requests[0].messages.at(-1).content).toContain(selected.text);
    expect(requests[0].tools.map((tool: any) => tool.function.name)).toContain('read_project_file');
    expect(JSON.stringify(requests)).not.toContain('DO_NOT_SEND_OTHER_FILE');
    expect(await topSourceLine(page)).toBe(anchorLine);
    await send(page, '再举一个例子');
    await expect(chat(page).locator('.qiqi-answer')).toHaveCount(2);
    await expect(chat(page).getByRole('button', { name: '停止生成' })).toHaveCount(0);
    expect(requests).toHaveLength(2);
    expect(requests[1].messages.map((message: any) => message.role)).toEqual([
      'system',
      'user',
      'assistant',
      'user',
    ]);
    await chat(page).getByRole('textbox', { name: '给阅读助手的消息' }).fill('尚未发送的追问');
    await chat(page).getByRole('button', { name: '展开完整对话' }).click();
    await expect(chat(page)).toHaveAttribute('aria-modal', 'true');
    await chat(page).getByRole('button', { name: '历史对话', exact: true }).click();
    await expect(chat(page).getByRole('combobox', { name: '阅读助手对话记录' })).toBeVisible();
    await chat(page).getByRole('button', { name: '返回半屏对话' }).click();
    await expect(chat(page)).toHaveAttribute('aria-modal', 'false');
    await chat(page)
      .locator('.qiqi-log')
      .evaluate((el) => {
        el.scrollTop = 0;
        el.dispatchEvent(new Event('scroll', { bubbles: true }));
      });
    await chat(page).getByRole('button', { name: '收起阅读助手' }).click();
    await page.getByRole('button', { name: '展开阅读助手' }).click();
    await expect(chat(page).getByRole('textbox', { name: '给阅读助手的消息' })).toHaveValue(
      '尚未发送的追问',
    );
    expect(
      await chat(page)
        .locator('.qiqi-log')
        .evaluate((el) => el.scrollTop),
    ).toBe(0);
    expect(Math.abs(sourceLineNumber(await topSourceLine(page)) - sourceLineNumber(anchorLine))).toBeLessThanOrEqual(1);
    expect(page.url()).toBe(url);
    expect(context.pages()).toHaveLength(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    await page.screenshot({ path: `.local/qiqi-reading-20261203/reading-${width}.png` });
    await page.goBack();
    await expect(chat(page)).toHaveCount(0);
    expect(page.url()).toBe(url);
    expect(Math.abs(sourceLineNumber(await topSourceLine(page)) - sourceLineNumber(anchorLine))).toBeLessThanOrEqual(1);
    const original = await page.request.get(`/api/libraries/${libraryId}/file?path=source.ts`);
    expect(await original.text()).toBe(code);
  });
}

test('mobile visual keyboard keeps the composer reachable without moving the source', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'mobile');
  await page.addInitScript(() => {
    const viewport = Object.assign(new EventTarget(), {
      offsetTop: 0,
      height: innerHeight,
      scale: 1,
    });
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
    (window as any).__setQiqiViewport = (height: number, offsetTop: number) => {
      Object.assign(viewport, { height, offsetTop });
      viewport.dispatchEvent(new Event('resize'));
    };
  });
  await openCode(page);
  const selected = await attachVisibleLine(page);
  await chat(page).getByRole('textbox', { name: '给阅读助手的消息' }).fill('输入时仍然能看原文');
  await page.evaluate(() => (window as any).__setQiqiViewport(450, 90));
  await expect
    .poll(
      async () => (await chat(page).boundingBox())!.y + (await chat(page).boundingBox())!.height,
    )
    .toBeLessThanOrEqual(541);
  await chat(page).getByRole('button', { name: '发送', exact: true }).scrollIntoViewIfNeeded();
  const sendBounds = (await chat(page)
    .getByRole('button', { name: '发送', exact: true })
    .boundingBox())!;
  expect(sendBounds.y + sendBounds.height).toBeLessThanOrEqual(541);
  expect(await sourceScroll(page)).toBe(selected.scroll);
  await page.evaluate(() => (window as any).__setQiqiViewport(innerHeight, 0));
  await expect.poll(async () => (await chat(page).boundingBox())!.height).toBeLessThan(550);
  await page.screenshot({ path: '.local/qiqi-reading-20261203/keyboard-restored.png' });
});

test('reader toolbar opens a sheet, the library menu opens full chat, and drafts persist', async ({
  page,
}) => {
  await page.goto('/#code');
  await page.getByRole('button', { name: '打开阅读助手', exact: true }).click();
  await expect(chat(page)).toHaveAttribute('aria-modal', 'true');
  await chat(page).getByRole('textbox', { name: '给阅读助手的消息' }).fill('保留同一段对话');
  const closeHomeChat = chat(page).getByRole('button', { name: '关闭阅读助手' });
  if (await closeHomeChat.isVisible()) await closeHomeChat.click();
  else await page.locator('.mobile-nav').getByRole('button', { name: '代码项目', exact: true }).click();
  await page.evaluate((id) => {
    location.hash = `code/${id}?file=notes.md`;
  }, libraryId);
  await expect(reader(page).locator('.markdown-content')).toHaveAttribute(
    'data-render-complete',
    'true',
  );
  await page.getByRole('button', { name: '打开阅读助手', exact: true }).click();
  await expect(chat(page)).toHaveAttribute('aria-modal', 'false');
  await expect(chat(page).getByRole('textbox', { name: '给阅读助手的消息' })).toHaveValue(
    '保留同一段对话',
  );
  await chat(page).getByRole('button', { name: '收起阅读助手' }).click();
  const actions = (await reader(page).locator('.reading-actions').boundingBox())!;
  const island = (await page.locator('.qiqi-island-actions').boundingBox())!;
  expect(island.y + island.height).toBeLessThanOrEqual(actions.y);
  await page
    .getByRole('region', { name: '阅读助手浮窗' })
    .getByRole('button', { name: '关闭阅读助手' })
    .click();
  await expect(page.getByRole('region', { name: '阅读助手浮窗' })).toHaveCount(0);
  await page.getByRole('button', { name: '打开阅读助手', exact: true }).click();
  await expect(chat(page).getByRole('textbox', { name: '给阅读助手的消息' })).toHaveValue(
    '保留同一段对话',
  );
});

test('closing a minimized request stops it, and logout removes a minimized draft', async ({
  page,
}) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  releases.push(release);
  let requested = false;
  let delivered = false;
  await page.route(endpoint, async (route) => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers });
      return;
    }
    requested = true;
    await gate;
    await route
      .fulfill({
        headers,
        contentType: 'text/event-stream',
        body: 'data: {"choices":[{"delta":{"content":"不应接受的迟到回复"}}]}\n\ndata: [DONE]\n\n',
      })
      .catch(() => {});
    delivered = true;
  });
  await openCode(page);
  await page.getByRole('button', { name: '打开阅读助手', exact: true }).click();
  await send(page, '先问一个问题');
  await expect.poll(() => requested).toBe(true);
  await chat(page).getByRole('button', { name: '收起阅读助手' }).click();
  await page
    .getByRole('region', { name: '阅读助手浮窗' })
    .getByRole('button', { name: '关闭阅读助手' })
    .click();
  release();
  await expect.poll(() => delivered).toBe(true);
  await page.getByRole('button', { name: '打开阅读助手', exact: true }).click();
  await expect(chat(page).locator('.qiqi-message-status')).toHaveText('已停止');
  await expect(chat(page)).not.toContainText('不应接受的迟到回复');
  await chat(page).getByRole('textbox', { name: '给阅读助手的消息' }).fill('退出时仍收起的草稿');
  await chat(page).getByRole('button', { name: '收起阅读助手' }).click();
  await expect.poll(() => page.evaluate(() => history.state?.codesipLayer)).toBeUndefined();
  // Remove only this synthetic fixture, then reach the existing account controls.
  await page.request.delete(`/api/libraries/${libraryId}`, { headers: { origin } });
  libraryId = '';
  await page.evaluate(() => {
    location.hash = 'code';
  });
  await page.getByRole('button', { name: '账号与退出' }).click();
  await page
    .getByRole('dialog', { name: '当前账号' })
    .getByRole('button', { name: '退出登录', exact: true })
    .click();
  await expect(
    page.getByRole('button', { name: '账号与退出' }).filter({ hasText: '连接' }).first(),
  ).toBeVisible();
  await expect(page.getByRole('region', { name: '阅读助手浮窗' })).toHaveCount(0);
  await expect(page.locator('.qiqi-panel')).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      Object.keys(localStorage).filter((key) => key.startsWith('codesip:qiqi:')),
    ),
  ).toEqual([]);
});

test('the minimized assistant leaves focus exit and library navigation reachable', async ({
  page,
}, info) => {
  await openCode(page);
  await page.getByRole('button', { name: '打开阅读助手', exact: true }).click();
  await chat(page).getByRole('textbox', { name: '给阅读助手的消息' }).fill('继续阅读时保留这个问题');
  await chat(page).getByRole('button', { name: '收起阅读助手' }).click();
  await expect.poll(() => page.evaluate(() => history.state?.codesipLayer)).toBeUndefined();
  await page.getByRole('button', { name: '专注阅读', exact: true }).click();
  const exit = page.getByRole('button', { name: '退出专注阅读' });
  await expect(exit).toBeVisible();
  const focusBounds = (await exit.boundingBox())!;
  const island = (await page.locator('.qiqi-island-actions').boundingBox())!;
  expect(island.y + island.height).toBeLessThanOrEqual(focusBounds.y);
  await exit.click();
  await expect(exit).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => history.state?.codesipLayer)).toBeUndefined();
  await page.evaluate(() => {
    location.hash = 'code';
  });
  await expect(reader(page)).toHaveCount(0);
  if (info.project.name === 'mobile') {
    for (const width of [412, 700]) {
      await page.setViewportSize({ width, height: 915 });
      const nav = (await page.locator('.mobile-nav').boundingBox())!;
      const bounds = (await page.locator('.qiqi-island-actions').boundingBox())!;
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(nav.y);
    }
  }
  await page.getByRole('button', { name: '展开阅读助手' }).click();
  await expect(chat(page).getByRole('textbox', { name: '给阅读助手的消息' })).toHaveValue(
    '继续阅读时保留这个问题',
  );
});
