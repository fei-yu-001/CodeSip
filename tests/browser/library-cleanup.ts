import type { APIRequestContext, TestType } from '@playwright/test';

const origin = 'http://127.0.0.1:4319';

async function libraryIds(request: APIRequestContext): Promise<string[] | null> {
  const response = await request.get('/api/libraries', { headers: { origin } });
  if (!response.ok()) return null;
  const body = (await response.json()) as { libraries?: { id: string }[] };
  return (body.libraries ?? []).map((library) => library.id);
}

/**
 * Deletes every library a test created, so specs sharing the `browser` account
 * (desktop and mobile run against one server) never hit the 60-library limit.
 * Register after the spec's own login hooks so the baseline is authenticated.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function cleanupLibraries(test: TestType<any, any>) {
  let baseline = new Set<string>();
  test.beforeEach(async ({ page }) => {
    baseline = new Set((await libraryIds(page.request)) ?? []);
  });
  test.afterEach(async ({ page }) => {
    const ids = await libraryIds(page.request);
    if (!ids) return;
    for (const id of ids) {
      if (baseline.has(id)) continue;
      const response = await page.request.delete(`/api/libraries/${id}`, { headers: { origin } });
      if (!response.ok() && response.status() !== 404)
        console.warn(`library cleanup ${id}: ${response.status()} ${await response.text()}`);
    }
  });
}
