import { test as base, expect } from '@playwright/test';

export * from '@playwright/test';

const origin = 'http://127.0.0.1:4319';

/**
 * Every spec shares the `browser` account on one server for both projects.
 * Start each test from an empty library list so leftovers never hit the
 * server's 60-library limit. Uses its own request context, so the page's
 * cookies and each spec's own login hooks are untouched.
 */
export const test = base.extend<{ emptyLibraries: void }>({
  emptyLibraries: [
    async ({ playwright }, use) => {
      const request = await playwright.request.newContext({ baseURL: origin });
      try {
        await request
          .post('/__test/update-control', { headers: { origin }, data: {} })
          .catch(() => {});
        const status = await (await request.get('/api/status')).json();
        if (!status.needsSetup) {
          const login = await request.post('/api/auth/login', {
            headers: { origin },
            data: { username: 'browser', password: 'browser-test-password' },
          });
          if (login.ok()) {
            const list = await request.get('/api/libraries', { headers: { origin } });
            const body = (await list.json()) as { libraries?: { id: string }[] };
            for (const { id } of body.libraries ?? []) {
              const res = await request.delete(`/api/libraries/${id}`, { headers: { origin } });
              if (!res.ok() && res.status() !== 404)
                throw new Error(`library cleanup ${id}: ${res.status()} ${await res.text()}`);
            }
          }
        }
      } finally {
        await request.dispose();
      }
      await use();
    },
    { auto: true },
  ],
});

export { expect };
