import { cleanupLibraries } from './library-cleanup';
import { test, expect, type BrowserContext, type Page } from './fixtures';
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
  const response = await page.request.post('/api/import?kind=notes&name=memoization-fixture', {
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

async function createAnnotation(
  page: Page,
  libraryId: string,
  id: string,
  payload: { path: string; line: number; snippet: string; note: string },
) {
  const response = await page.request.put(`/api/libraries/${libraryId}/annotations/${id}`, {
    headers: { origin },
    data: { ...payload, expectedUpdatedAt: null },
  });
  expect(response.ok()).toBeTruthy();
}

const activePanel = (page: Page) => page.locator('.reader-panel:not([hidden])');

test('file filter typing and tab switches preserve Markdown DOM nodes, and toggling one Markdown annotation leaves other strips untouched', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'Desktop sidebar filter + tab workspace check');
  const id = await importNotes(page, {
    'guide.md':
      '# Guide\n\nFirst annotated paragraph.\n\nMiddle plain paragraph.\n\nSecond annotated paragraph.\n',
    'other.md': '# Other\n\nAnother markdown document.\n',
    'sample.ts': 'export const alpha = 1;\nexport const beta = 2;\n',
  });
  await createAnnotation(page, id, 'md-1', {
    path: 'guide.md',
    line: 3,
    snippet: 'First annotated paragraph.',
    note: 'First note',
  });
  await createAnnotation(page, id, 'md-2', {
    path: 'guide.md',
    line: 7,
    snippet: 'Second annotated paragraph.',
    note: 'Second note',
  });

  await page.goto(`/#notes/${id}?file=guide.md`);
  await expect(activePanel(page).locator('.markdown-content')).toHaveAttribute(
    'data-render-complete',
    'true',
  );
  await expect(activePanel(page).locator('.annotation-pill')).toHaveCount(2);

  // Record paragraph and strip DOM references on guide.md
  await activePanel(page).evaluate((panel) => {
    const paragraphs = Array.from(panel.querySelectorAll('.markdown-content p'));
    const pills = Array.from(panel.querySelectorAll('.annotation-pill'));
    (window as any).__guideParagraphs = paragraphs;
    (window as any).__guidePills = pills;
    (window as any).__guideMiddleMutations = 0;
    const observer = new MutationObserver((records) => {
      (window as any).__guideMiddleMutations += records.length;
    });
    observer.observe(paragraphs[1], { attributes: true, childList: true, subtree: true });
    (window as any).__guideObserver = observer;
  });

  // Typing in sidebar file filter must not disturb mounted Markdown content
  const filter = page.getByLabel('筛选文件');
  await filter.fill('other');
  await expect(page.locator('.tree-file', { hasText: 'other.md' })).toBeVisible();
  await filter.fill('');

  // Open second tab and switch back to guide.md
  await page.locator('.tree-file', { hasText: 'other.md' }).click();
  await expect(activePanel(page).getByRole('heading', { name: 'Other', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'guide.md', exact: true }).click();
  await expect(activePanel(page).getByRole('heading', { name: 'Guide', exact: true })).toBeVisible();

  // Toggling first annotation strip updates its aria-expanded without recreating paragraphs
  const firstPill = activePanel(page).locator('.annotation-pill', { hasText: 'First note' });
  const secondPill = activePanel(page).locator('.annotation-pill', { hasText: 'Second note' });
  await firstPill.click();
  await expect(firstPill).toHaveAttribute('aria-expanded', 'true');
  await expect(secondPill).toHaveAttribute('aria-expanded', 'false');

  const preserved = await activePanel(page).evaluate((panel) => {
    (window as any).__guideObserver?.disconnect();
    const paragraphs = Array.from(panel.querySelectorAll('.markdown-content p'));
    const original = (window as any).__guideParagraphs as Element[];
    return {
      sameParagraphs:
        paragraphs.length === original.length &&
        paragraphs.every((node, index) => node === original[index]),
      middleMutations: (window as any).__guideMiddleMutations as number,
    };
  });
  expect(preserved.sameParagraphs).toBe(true);
  expect(preserved.middleMutations).toBe(0);
});

test('toggling a CodeReader annotation strip preserves unchanged StripWidget DOM nodes', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'Desktop CodeMirror inline widget check');
  const code = Array.from({ length: 30 }, (_, i) => `export const line${i + 1} = ${i + 1};`).join(
    '\n',
  );
  const id = await importNotes(page, { 'code.ts': code });
  await createAnnotation(page, id, 'code-2', {
    path: 'code.ts',
    line: 2,
    snippet: 'export const line2 = 2;',
    note: 'Line 2 note',
  });
  await createAnnotation(page, id, 'code-6', {
    path: 'code.ts',
    line: 6,
    snippet: 'export const line6 = 6;',
    note: 'Line 6 note',
  });
  await createAnnotation(page, id, 'code-10', {
    path: 'code.ts',
    line: 10,
    snippet: 'export const line10 = 10;',
    note: 'Line 10 note',
  });

  await page.goto(`/#notes/${id}?file=code.ts`);
  await expect(activePanel(page).locator('.cm-annotation-widget .annotation-pill')).toHaveCount(3);

  // Capture widget DOM nodes and observe line 6 & line 10 widgets
  await activePanel(page).evaluate((panel) => {
    const w2 = panel.querySelector('.cm-annotation-widget[data-annotation-key="2"]')!;
    const w6 = panel.querySelector('.cm-annotation-widget[data-annotation-key="6"]')!;
    const w10 = panel.querySelector('.cm-annotation-widget[data-annotation-key="10"]')!;
    (window as any).__widgets = { w2, w6, w10 };
    (window as any).__mutations = { w6: 0, w10: 0 };
    const obs6 = new MutationObserver((records) => {
      (window as any).__mutations.w6 += records.length;
    });
    const obs10 = new MutationObserver((records) => {
      (window as any).__mutations.w10 += records.length;
    });
    obs6.observe(w6, { attributes: true, childList: true, subtree: true, characterData: true });
    obs10.observe(w10, { attributes: true, childList: true, subtree: true, characterData: true });
    (window as any).__observers = [obs6, obs10];
  });

  // Expand line 2 strip: line 6 and line 10 widgets must remain untouched
  const pill2 = activePanel(page).locator('.cm-annotation-widget[data-annotation-key="2"] .annotation-pill');
  const pill6 = activePanel(page).locator('.cm-annotation-widget[data-annotation-key="6"] .annotation-pill');
  const pill10 = activePanel(page).locator('.cm-annotation-widget[data-annotation-key="10"] .annotation-pill');
  await pill2.click();
  await expect(pill2).toHaveAttribute('aria-expanded', 'true');
  await expect(pill6).toHaveAttribute('aria-expanded', 'false');
  await expect(pill10).toHaveAttribute('aria-expanded', 'false');

  const afterFirstToggle = await activePanel(page).evaluate((panel) => {
    const w6 = panel.querySelector('.cm-annotation-widget[data-annotation-key="6"]');
    const w10 = panel.querySelector('.cm-annotation-widget[data-annotation-key="10"]');
    return {
      sameW6: w6 === (window as any).__widgets.w6,
      sameW10: w10 === (window as any).__widgets.w10,
      mutationsW6: (window as any).__mutations.w6 as number,
      mutationsW10: (window as any).__mutations.w10 as number,
    };
  });
  expect(afterFirstToggle.sameW6).toBe(true);
  expect(afterFirstToggle.sameW10).toBe(true);
  expect(afterFirstToggle.mutationsW6).toBe(0);
  expect(afterFirstToggle.mutationsW10).toBe(0);

  // Switch expanded from line 2 to line 6: line 10 must STILL have zero mutations
  await pill6.click();
  await expect(pill2).toHaveAttribute('aria-expanded', 'false');
  await expect(pill6).toHaveAttribute('aria-expanded', 'true');
  await expect(pill10).toHaveAttribute('aria-expanded', 'false');

  const afterSecondToggle = await activePanel(page).evaluate((panel) => {
    for (const obs of (window as any).__observers as MutationObserver[]) obs.disconnect();
    const w10 = panel.querySelector('.cm-annotation-widget[data-annotation-key="10"]');
    return {
      sameW10: w10 === (window as any).__widgets.w10,
      mutationsW10: (window as any).__mutations.w10 as number,
    };
  });
  expect(afterSecondToggle.sameW10).toBe(true);
  expect(afterSecondToggle.mutationsW10).toBe(0);
});

cleanupLibraries(test);
