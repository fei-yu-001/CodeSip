import { cleanupLibraries } from './library-cleanup';
import { test, expect, type Page, type BrowserContext } from './fixtures';
import { zipSync, strToU8 } from 'fflate';

const origin = 'http://127.0.0.1:4319';
let cookies: Awaited<ReturnType<BrowserContext['cookies']>>;

test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext({ baseURL: origin });
  const setup = (await (await request.get('/api/status')).json()).needsSetup;
  const response = await request.post(setup ? '/api/auth/setup' : '/api/auth/login', {
    headers: { origin },
    data: {
      username: 'browser',
      password: 'browser-test-password',
      ...(setup ? { setupToken: 'browser-test-setup-key' } : {}),
    },
  });
  expect(response.ok()).toBeTruthy();
  cookies = (await request.storageState()).cookies;
  await request.dispose();
});

test.beforeEach(async ({ context }) => {
  await context.addCookies(cookies);
});

async function importNotes(page: Page, files: Record<string, string>) {
  const response = await page.request.post('/api/import?kind=notes&name=worker-reuse-fixture', {
    headers: { origin },
    multipart: {
      file: {
        name: 'notes.zip',
        mimeType: 'application/zip',
        buffer: Buffer.from(
          zipSync(
            Object.fromEntries(Object.entries(files).map(([name, data]) => [name, strToU8(data)])),
          ),
        ),
      },
    },
  });
  expect(response.ok()).toBeTruthy();
  return (await response.json()).library.id as string;
}

test('switching notes reuses a single warm Markdown Worker and recovers from simulated worker error', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const NativeWorker = window.Worker;
    const stats = {
      created: 0,
      terminated: 0,
      parses: 0,
      instances: [] as Worker[],
      parseLatencyMs: [] as number[],
    };
    const parseStarts = new Map<number, number>();
    (window as any).__workerStats = stats;

    window.Worker = class extends NativeWorker {
      constructor(scriptURL: string | URL, options?: WorkerOptions) {
        super(scriptURL, options);
        stats.created++;
        stats.instances.push(this);
        this.addEventListener('message', (event: MessageEvent) => {
          const data = event.data;
          if (data?.type === 'document' && typeof data.requestId === 'number') {
            const started = parseStarts.get(data.requestId);
            if (started !== undefined) {
              stats.parseLatencyMs.push(performance.now() - started);
              parseStarts.delete(data.requestId);
            }
          }
        });
      }
      postMessage(message: any, options?: any) {
        if (message?.type === 'parse') {
          stats.parses++;
          if (typeof message.requestId === 'number') {
            parseStarts.set(message.requestId, performance.now());
          }
        }
        super.postMessage(message, options);
      }
      terminate() {
        stats.terminated++;
        super.terminate();
      }
    };
  });

  const id = await importNotes(page, {
    'first.md': '# 第一篇笔记\n\n初始加载内容。',
    'second.md': '# 第二篇笔记\n\n切换后复用同一个 Worker。',
    'third.md': '# 第三篇笔记\n\n再次切换仍然复用。',
    'fourth.md': '# 第四篇笔记\n\nWorker 崩溃后自动重建并恢复。',
  });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await page.goto(`/#notes/${id}?file=first.md`);
  await expect(page.getByRole('heading', { name: '第一篇笔记', exact: true })).toBeVisible();
  await expect(page.locator('.reader-panel:not([hidden]) .markdown-content')).toHaveAttribute(
    'data-render-complete',
    'true',
  );

  await page.goto(`/#notes/${id}?file=second.md`);
  await expect(page.getByRole('heading', { name: '第二篇笔记', exact: true })).toBeVisible();
  await expect(page.locator('.reader-panel:not([hidden]) .markdown-content')).toHaveAttribute(
    'data-render-complete',
    'true',
  );

  await page.goto(`/#notes/${id}?file=third.md`);
  await expect(page.getByRole('heading', { name: '第三篇笔记', exact: true })).toBeVisible();
  await expect(page.locator('.reader-panel:not([hidden]) .markdown-content')).toHaveAttribute(
    'data-render-complete',
    'true',
  );

  const afterSwitches = await page.evaluate(() => {
    const s = (window as any).__workerStats;
    return {
      created: s.created,
      terminated: s.terminated,
      parses: s.parses,
      latencies: s.parseLatencyMs,
    };
  });
  expect(afterSwitches.created).toBe(1);
  expect(afterSwitches.terminated).toBe(0);
  expect(afterSwitches.parses).toBe(3);

  // Simulate a worker crash and verify recovery on the next note navigation.
  await page.evaluate(() => {
    const worker = (window as any).__workerStats.instances[0] as Worker;
    worker.dispatchEvent(new Event('error', { cancelable: true }));
  });
  expect(await page.evaluate(() => (window as any).__workerStats.terminated)).toBe(1);

  await page.goto(`/#notes/${id}?file=fourth.md`);
  await expect(page.getByRole('heading', { name: '第四篇笔记', exact: true })).toBeVisible();
  await expect(page.locator('.reader-panel:not([hidden]) .markdown-content')).toHaveAttribute(
    'data-render-complete',
    'true',
  );

  const afterRecovery = await page.evaluate(() => {
    const s = (window as any).__workerStats;
    return { created: s.created, terminated: s.terminated };
  });
  expect(afterRecovery.created).toBe(2);
  expect(afterRecovery.terminated).toBe(1);
  expect(errors).toEqual([]);
});

test('idle timeout terminates the Markdown Worker after 60s and recreates it on next parse', async ({
  page,
}) => {
  await page.clock.install();
  await page.addInitScript(() => {
    const NativeWorker = window.Worker;
    const stats = { created: 0, terminated: 0, parses: 0 };
    (window as any).__workerStats = stats;
    window.Worker = class extends NativeWorker {
      constructor(scriptURL: string | URL, options?: WorkerOptions) {
        super(scriptURL, options);
        stats.created++;
      }
      postMessage(message: any, options?: any) {
        if (message?.type === 'parse') stats.parses++;
        super.postMessage(message, options);
      }
      terminate() {
        stats.terminated++;
        super.terminate();
      }
    };
  });

  const id = await importNotes(page, {
    'alpha.md': '# 空闲回收测试\n\n第一篇。',
    'beta.md': '# 重新创建测试\n\n第二篇。',
  });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await page.goto(`/#notes/${id}?file=alpha.md`);
  await expect(page.getByRole('heading', { name: '空闲回收测试', exact: true })).toBeVisible();
  await expect(page.locator('.reader-panel:not([hidden]) .markdown-content')).toHaveAttribute(
    'data-render-complete',
    'true',
  );

  expect(await page.evaluate(() => (window as any).__workerStats)).toEqual({
    created: 1,
    terminated: 0,
    parses: 1,
  });

  await page.clock.runFor(61_000);
  expect(await page.evaluate(() => (window as any).__workerStats)).toEqual({
    created: 1,
    terminated: 1,
    parses: 1,
  });

  await page.goto(`/#notes/${id}?file=beta.md`);
  await expect(page.getByRole('heading', { name: '重新创建测试', exact: true })).toBeVisible();
  await expect(page.locator('.reader-panel:not([hidden]) .markdown-content')).toHaveAttribute(
    'data-render-complete',
    'true',
  );

  expect(await page.evaluate(() => (window as any).__workerStats)).toEqual({
    created: 2,
    terminated: 1,
    parses: 2,
  });
  expect(errors).toEqual([]);
});

cleanupLibraries(test);
