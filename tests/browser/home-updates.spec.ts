import { test, expect, type Page } from './fixtures';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { readerControl } from './reader-controls';
const origin = 'http://127.0.0.1:4319';
const nextVersion = '789abcdef012';
const version = (page: Page) =>
  page.locator('meta[name="codesip-version"]').getAttribute('content');
const startup = (page: Page) => page.locator('.startup-update');
let baseVersion = '';
test.beforeEach(async ({ page }) => {
  const setup = (await (await page.request.get('/api/status')).json()).needsSetup;
  expect(
    (
      await page.request.post(setup ? '/api/auth/setup' : '/api/auth/login', {
        headers: { origin },
        data: {
          username: 'browser',
          password: 'browser-test-password',
          ...(setup ? { setupToken: 'browser-test-setup-key' } : {}),
        },
      })
    ).ok(),
  ).toBe(true);
  baseVersion = (
    await (
      await page.request.post('/__test/update-control', { headers: { origin }, data: {} })
    ).json()
  ).baseVersion;
  const build = await readFile('dist/web/index.html', 'utf8');
  expect(baseVersion).toBe(/name="codesip-version" content="([^"]+)"/.exec(build)![1]);
  await page.addInitScript(() => {
    (window as any).__updateCalls = 0;
    const register = navigator.serviceWorker.register.bind(navigator.serviceWorker);
    navigator.serviceWorker.register = async (...args) => {
      const registration = await register(...args);
      // Reproduce focus arriving before the first registration promise settles.
      window.dispatchEvent(new Event('focus'));
      return registration;
    };
    const update = ServiceWorkerRegistration.prototype.update;
    ServiceWorkerRegistration.prototype.update = function () {
      (window as any).__updateCalls++;
      return update.call(this);
    };
  });
  await page.goto('/#notes');
  await expect(page.getByRole('heading', { name: '学习笔记', exact: true })).toBeVisible();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.waitForFunction(
    async () => !(await navigator.serviceWorker.getRegistration())?.installing,
  );
});
test.afterEach(async ({ request }) => {
  await request.post('/__test/update-control', { headers: { origin }, data: {} });
});
async function publish(page: Page, failure = '') {
  expect(
    (
      await page.request.post('/__test/update-control', {
        headers: { origin },
        data: { version: nextVersion, slow: true, failure },
      })
    ).ok(),
  ).toBe(true);
  await page.evaluate(() => localStorage.removeItem('codesip:update-check:v1'));
}
async function checkFromAccount(page: Page) {
  await (await readerControl(page, '账号与退出')).click();
  await page
    .getByRole('dialog', { name: '当前账号', exact: true })
    .getByRole('button', { name: '检查应用更新', exact: true })
    .click();
}
for (const width of [373, 412, 1440]) {
  test(`real update progress stays on launch and home stays clean at ${width}`, async ({
    page,
  }, info) => {
    test.skip((width === 1440) !== (info.project.name === 'desktop'));
    await page.setViewportSize({ width, height: 915 });
    await publish(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    const progress = startup(page).getByRole('progressbar', { name: '应用更新进度' });
    await expect(startup(page)).toHaveAttribute('data-phase', 'downloading');
    await expect.poll(async () => Number(await progress.getAttribute('value'))).toBeGreaterThan(0);
    expect(Number(await progress.getAttribute('value'))).toBeLessThan(100);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.screenshot({ path: `.local/file-graph-20261204/startup-${width}.png` });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
    await expect.poll(() => version(page), { timeout: 20000 }).toBe(nextVersion);
    await expect(page.getByRole('heading', { name: '学习笔记', exact: true })).toBeVisible();
    await expect(
      page.locator('.dashboard .home-update, .dashboard [aria-label="应用更新"]'),
    ).toHaveCount(0);
    await page.screenshot({ path: `.local/file-graph-20261204/home-${width}.png` });
    const stats = await (await page.request.get('/__test/update-stats')).json();
    expect(stats['/index.html']).toBeGreaterThan(0);
    expect(stats['/art/notes-study.webp'] || 0).toBe(0);
    expect(Object.keys(stats).filter((url) => url.startsWith('/assets/'))).toHaveLength(0);
  });
}
test('no-update reloads, navigation and repeated focus do not start another explicit check', async ({
  page,
}) => {
  expect(await page.evaluate(() => (window as any).__updateCalls)).toBe(0);
  const stamp = await page.evaluate(() => localStorage.getItem('codesip:update-check:v1'));
  expect(stamp).toBeTruthy();
  await page.reload();
  await expect(page.getByRole('heading', { name: '学习笔记', exact: true })).toBeVisible();
  await page
    .getByRole('button', { name: /^代码项目/ })
    .first()
    .click();
  await page
    .getByRole('button', { name: /^学习笔记/ })
    .first()
    .click();
  await page.evaluate(() => {
    for (let i = 0; i < 6; i++) window.dispatchEvent(new Event('focus'));
  });
  expect(await page.evaluate(() => (window as any).__updateCalls)).toBe(0);
  expect(await page.evaluate(() => localStorage.getItem('codesip:update-check:v1'))).toBe(stamp);
  await expect(page.locator('.home-update')).toHaveCount(0);
  await expect(page.getByText('正在检查更新', { exact: true })).toHaveCount(0);
  await checkFromAccount(page);
  await expect(page.getByRole('dialog', { name: '已是最新版本', exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as any).__updateCalls)).toBe(1);
});
test('skip launch download keeps home usable and applies the prepared release at next launch', async ({
  page,
}) => {
  await publish(page);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(startup(page)).toHaveAttribute('data-phase', 'downloading');
  await page.getByRole('button', { name: '先进入阅读', exact: true }).click();
  await expect(page.getByRole('heading', { name: '学习笔记', exact: true })).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.waiting?.state),
    )
    .toBe('installed');
  const before = await page.evaluate(() => performance.timeOrigin);
  await page.waitForTimeout(1400);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(before);
  expect(await version(page)).toBe(baseVersion);
  await page.reload();
  await expect.poll(() => version(page)).toBe(nextVersion);
});
test('failed update retains current shell; explicit retry remains available outside home', async ({
  page,
}) => {
  await publish(page, 'corrupt');
  await page.reload();
  await expect(page.getByRole('heading', { name: '学习笔记', exact: true })).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(async () => !(await navigator.serviceWorker.getRegistration())?.installing),
    )
    .toBe(true);
  expect(await version(page)).toBe(baseVersion);
  expect(await page.evaluate(() => caches.keys())).not.toContain(`codesip-shell-${nextVersion}`);
  await expect(page.getByRole('button', { name: '导入笔记', exact: true })).toBeEnabled();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.request.post('/__test/update-control', {
    headers: { origin },
    data: { version: nextVersion },
  });
  await checkFromAccount(page);
  await expect(page.getByRole('dialog', { name: '新版已准备好', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '重载更新', exact: true }).click();
  await expect.poll(() => version(page)).toBe(nextVersion);
});
test('damaged reused asset is fetched and verified again; unrelated caches are retained', async ({
  page,
}) => {
  const bytes = await readFile('web/public/art/notes-study.webp');
  const expectedHash = createHash('sha256').update(bytes).digest('hex');
  await page.evaluate(
    async ({ baseVersion, size }) => {
      await (
        await caches.open(`codesip-shell-${baseVersion}`)
      ).put('/art/notes-study.webp', new Response(new Uint8Array(size)));
      await (
        await caches.open('synthetic-private-preserve')
      ).put('/synthetic-test-note', new Response('synthetic private data'));
    },
    { baseVersion, size: bytes.length },
  );
  await publish(page);
  await page.reload();
  await expect.poll(() => version(page), { timeout: 20000 }).toBe(nextVersion);
  const stats = await (await page.request.get('/__test/update-stats')).json();
  expect(stats['/art/notes-study.webp']).toBe(1);
  const actual = await page.evaluate(async (newVersion) => {
    const data = await (await (
      await caches.open(`codesip-shell-${newVersion}`)
    ).match('/art/notes-study.webp'))!.arrayBuffer();
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), (n) =>
      n.toString(16).padStart(2, '0'),
    ).join('');
  }, nextVersion);
  expect(actual).toBe(expectedHash);
  expect(
    await page.evaluate(async () =>
      (await (
        await caches.open('synthetic-private-preserve')
      ).match('/synthetic-test-note'))!.text(),
    ),
  ).toBe('synthetic private data');
});
test('background update leaves an open chat and another tab untouched', async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  await other.goto('/#notes');
  await expect(other.getByRole('heading', { name: '学习笔记', exact: true })).toBeVisible();
  const otherStart = await other.evaluate(() => performance.timeOrigin);
  await page.getByRole('button', { name: '打开阅读助手', exact: true }).click();
  const chat = page.getByRole('dialog', { name: '阅读助手', exact: true });
  await chat.getByRole('textbox', { name: '给阅读助手的消息' }).fill('尚未发送的合成问题');
  await publish(page);
  await page.evaluate(async () => {
    await (await navigator.serviceWorker.getRegistration())!.update();
  });
  await expect
    .poll(() =>
      page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.waiting?.state),
    )
    .toBe('installed');
  const before = await page.evaluate(() => performance.timeOrigin);
  await page.waitForTimeout(1400);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(before);
  await expect(chat.getByRole('textbox', { name: '给阅读助手的消息' })).toHaveValue(
    '尚未发送的合成问题',
  );
  expect(await other.evaluate(() => performance.timeOrigin)).toBe(otherStart);
  expect(await version(other)).toBe(baseVersion);
});
test('offline launch enters the saved home immediately and reconnect checks only when due', async ({
  page,
  context,
}) => {
  await page.addInitScript(() => {
    let injected = false;
    navigator.serviceWorker.addEventListener('message', (event) => {
      const current = document.querySelector<HTMLMetaElement>(
        'meta[name="codesip-version"]',
      )?.content;
      if (
        !injected &&
        event.data?.type === 'codesip:update' &&
        event.data.phase === 'ready' &&
        event.data.version !== current &&
        navigator.serviceWorker.controller &&
        event.source !== navigator.serviceWorker.controller
      ) {
        injected = true;
        sessionStorage.setItem('synthetic:stale-update-status', 'injected');
        // Force the old worker's late status to arrive before pending ready.
        navigator.serviceWorker.dispatchEvent(
          new MessageEvent('message', {
            data: { ...event.data, version: current },
            source: navigator.serviceWorker.controller,
          }),
        );
      }
    });
  });
  await publish(page);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: '学习笔记', exact: true })).toBeVisible();
  await expect(page.locator('.home-update, .startup-update')).toHaveCount(0);
  expect(await version(page)).toBe(baseVersion);
  await context.setOffline(false);
  await expect
    .poll(() =>
      page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.waiting?.state),
    )
    .toBe('installed');
  expect(await version(page)).toBe(baseVersion);
  await context.setOffline(true);
  await page.reload();
  await expect.poll(() => version(page)).toBe(nextVersion);
  expect(await page.evaluate(() => sessionStorage.getItem('synthetic:stale-update-status'))).toBe(
    'injected',
  );
});

test('unresponsive activation releases startup instead of automatically retrying forever', async ({
  page,
}) => {
  await page.clock.install();
  await page.addInitScript(() => {
    const post = ServiceWorker.prototype.postMessage;
    ServiceWorker.prototype.postMessage = function (message: any, ...args: any[]) {
      if (message?.type === 'CODESIP_APPLY_UPDATE') {
        sessionStorage.setItem(
          'synthetic:activation-attempts',
          String(Number(sessionStorage.getItem('synthetic:activation-attempts') || 0) + 1),
        );
        return;
      }
      return (post as any).call(this, message, ...args);
    };
  });
  await publish(page);
  // Prepare it before launch so the test isolates activation, not network timing.
  await page.evaluate(async () => {
    await (await navigator.serviceWorker.getRegistration())!.update();
  });
  await expect
    .poll(() =>
      page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.waiting?.state),
    )
    .toBe('installed');
  await page.reload();
  await expect(startup(page)).toHaveAttribute('data-phase', 'applying');
  await page.clock.runFor(16000);
  await expect(page.getByRole('heading', { name: '学习笔记', exact: true })).toBeVisible();
  await page.clock.runFor(16000);
  expect(await page.evaluate(() => sessionStorage.getItem('synthetic:activation-attempts'))).toBe(
    '1',
  );
  expect(await version(page)).toBe(baseVersion);
});
