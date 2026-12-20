import { cleanupLibraries } from './library-cleanup';
import { test, expect, type Page } from './fixtures';
const origin = 'http://127.0.0.1:4319';
test.use({ serviceWorkers: 'block' });

async function instrument(page: Page, events = true) {
  // Install before application timers are created, so the idle checks include them.
  await page.clock.install();
  await page.addInitScript(
    ({ events }) => {
      const state = {
        id: 'idle-fixture-native-00001',
        text: '# 本地空闲测试\n\n只有文件变化才读取。',
        pending: false,
        calls: { snapshot: 0, pending: 0, read: 0, shareStatus: 0 },
        updates: 0,
        parses: 0,
        registrations: 0,
        shareError: false,
      };
      (window as any).__idle = state;
      const worker = window.Worker;
      window.Worker = class extends worker {
        postMessage(value: any, options?: any) {
          if (value?.type === 'parse') state.parses++;
          super.postMessage(value, options);
        }
      };
      const info = () => ({
        id: state.id,
        name: 'idle.md',
        size: new TextEncoder().encode(state.text).length,
      });
      window.CodeSipFiles = {
        version: () => 1,
        ...(events ? { events: () => true } : {}),
        snapshot: () => {
          state.calls.snapshot++;
          return JSON.stringify({ file: info() });
        },
        pendingImport: () => {
          state.calls.pending++;
          return state.pending ? JSON.stringify(info()) : '';
        },
        read: (id, offset) => {
          state.calls.read++;
          return id === state.id
            ? btoa(
                String.fromCharCode(
                  ...new TextEncoder().encode(state.text).slice(offset, offset + 48 * 1024),
                ),
              )
            : '';
        },
        acknowledgeImport: (id) => {
          if (id !== state.id) return false;
          state.pending = false;
          return true;
        },
        shareStatus: () => {
          state.calls.shareStatus++;
          return state.shareError ? 'error' : 'shown';
        },
        share: () => true,
        shareText: () => true,
        openLibrary: () => true,
        close: () => true,
      };
      // Observe calls across the update boundary without installing a worker or
      // depending on network caching. app-updates.spec exercises real downloads.
      const registration = Object.assign(new EventTarget(), {
        active: { postMessage() {}, addEventListener() {}, state: 'activated' },
        installing: null,
        waiting: null,
        update: async () => {
          state.updates++;
        },
      });
      Object.defineProperty(navigator.serviceWorker, 'getRegistration', {
        value: async () => registration,
      });
      Object.defineProperty(navigator.serviceWorker, 'register', {
        value: async () => {
          state.registrations++;
          return registration;
        },
      });
    },
    { events },
  );
}
async function snapshot(page: Page) {
  return page.evaluate(() => {
    const value = (window as any).__idle;
    return { calls: { ...value.calls }, updates: value.updates, parses: value.parses };
  });
}
async function note(page: Page) {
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
  const result = await page.request.post('/api/import/tree?kind=notes&name=idle-fixture', {
    headers: { origin },
    multipart: {
      file: {
        name: 'idle.md',
        mimeType: 'text/markdown',
        buffer: Buffer.from('# 空闲阅读\n\n' + '这是一份合成笔记。\n\n'.repeat(60)),
      },
    },
  });
  expect(result.ok()).toBeTruthy();
  const id = (await result.json()).library.id as string;
  await page.goto(`/#notes/${id}?file=idle.md`);
  await expect(page.locator('.reader-panel:not([hidden]) .markdown-content')).toHaveAttribute(
    'data-render-complete',
    'true',
  );
  // This fixture supplies an existing registration; startup updates it directly.
  await expect.poll(() => page.evaluate(() => (window as any).__idle.updates)).toBe(1);
  expect(await page.evaluate(() => (window as any).__idle.registrations)).toBe(0);
}
for (const width of [373, 412, 1440]) {
  test(`quiet reading has no native polling, reparsing or periodic update at ${width}`, async ({
    page,
  }, info) => {
    test.skip((width === 1440) !== (info.project.name === 'desktop'));
    await page.setViewportSize({ width, height: 915 });
    await instrument(page);
    await note(page);
    const before = await snapshot(page);
    const requests: string[] = [];
    page.on('request', (request) => requests.push(request.url()));
    await page.clock.runFor(6 * 60 * 60000 + 1000);
    expect(await snapshot(page)).toEqual(before);
    expect(requests).toEqual([]);
    expect(
      await page.evaluate(
        () =>
          document.getAnimations().filter((animation) => animation.playState === 'running').length,
      ),
    ).toBe(0);
    if (width < 600) {
      expect(
        await page
          .locator('.liquid')
          .evaluateAll((elements) =>
            elements.every((element) => getComputedStyle(element).backdropFilter === 'none'),
          ),
      ).toBe(true);
    }
    await page.screenshot({ path: `.local/power-audit-20261202/reading-${width}.png` });
    // Returning after the cooldown checks once; repeated focus events do not.
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect.poll(async () => (await snapshot(page)).updates).toBe(before.updates + 1);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    expect((await snapshot(page)).updates).toBe(before.updates + 1);
    // The explicit account action is never throttled by the automatic cooldown.
    await page.evaluate(() => window.dispatchEvent(new Event('codesip:check-update')));
    await expect.poll(async () => (await snapshot(page)).updates).toBe(before.updates + 2);
  });
  test(`local reader waits for changes and stops sharing status checks at ${width}`, async ({
    page,
  }, info) => {
    test.skip((width === 1440) !== (info.project.name === 'desktop'));
    await page.setViewportSize({ width, height: 915 });
    await instrument(page);
    await page.goto('/local-reader.html');
    await expect(page.getByRole('heading', { name: '本地空闲测试', exact: true })).toBeVisible();
    const before = await snapshot(page);
    await page.clock.runFor(10 * 60000);
    expect(await snapshot(page)).toEqual(before);
    await page.evaluate(() => {
      window.__codesipActive = false;
      window.dispatchEvent(new Event('codesip:activity'));
      const state = (window as any).__idle;
      state.id = 'idle-fixture-native-00002';
      state.text = '# 返回后收到\n\n不会在后台读取。';
      window.dispatchEvent(new Event('codesip:files-changed'));
    });
    await page.clock.runFor(60000);
    expect(await snapshot(page)).toEqual(before);
    await page.evaluate(() => {
      window.__codesipActive = true;
      window.dispatchEvent(new Event('codesip:activity'));
    });
    await page.clock.runFor(100);
    await expect(page.getByRole('heading', { name: '返回后收到', exact: true })).toBeVisible();
    await page.evaluate(() => {
      (window as any).__idle.shareError = true;
    });
    await page.getByRole('button', { name: '分享文件', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('无法分享此文件');
    const afterShare = await snapshot(page);
    expect(afterShare.calls.shareStatus).toBe(1);
    await page.clock.runFor(60000);
    expect(await snapshot(page)).toEqual(afterShare);
  });
}
test('legacy native bridge has four visible checks per minute, none while hidden, and resumes file import', async ({
  page,
}) => {
  await instrument(page, false);
  await note(page);
  const before = await snapshot(page);
  for (let i = 0; i < 4; i++) await page.clock.runFor(15000);
  expect((await snapshot(page)).calls.pending - before.calls.pending).toBe(4);
  await page.evaluate(() => {
    window.__codesipActive = false;
    window.dispatchEvent(new Event('codesip:activity'));
    const state = (window as any).__idle;
    state.id = 'idle-fixture-native-00003';
    state.pending = true;
  });
  const hidden = await snapshot(page);
  await page.clock.runFor(60 * 60000);
  expect(await snapshot(page)).toEqual(hidden);
  await page.evaluate(() => {
    window.__codesipActive = true;
    window.dispatchEvent(new Event('codesip:activity'));
  });
  await page.clock.runFor(100);
  await expect(page.getByRole('dialog', { name: '导入笔记库', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toContainText('idle.md');
});

cleanupLibraries(test);
