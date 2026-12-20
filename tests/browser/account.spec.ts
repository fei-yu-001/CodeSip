import { test, expect, type Page } from './fixtures';
const origin = 'http://127.0.0.1:4319';
const username = 'browser';
const password = 'browser-test-password';
async function prepare(page: Page) {
  const status = await (await page.request.get('/api/status')).json();
  const response = await page.request.post(
    status.needsSetup ? '/api/auth/setup' : '/api/auth/login',
    {
      headers: { origin },
      data: {
        username,
        password,
        ...(status.needsSetup ? { setupToken: 'browser-test-setup-key' } : {}),
      },
    },
  );
  expect(response.ok()).toBeTruthy();
  return (await response.json()).user;
}
async function cache(page: Page, key: string) {
  return page.evaluate(async (key) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('codesip-reader', 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const req = db.transaction('cache').objectStore('cache').get(key);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    } finally {
      db.close();
    }
  }, key);
}
async function openLogin(page: Page) {
  await page.getByRole('button', { name: '账号与退出', exact: true }).click();
  await page
    .getByRole('dialog', { name: '当前账号', exact: true })
    .getByRole('button', { name: '连接同步服务器', exact: true })
    .click();
  await page.getByRole('button', { name: '检查服务器地址', exact: true }).click();
  await expect(page.getByRole('button', { name: '登录并同步', exact: true })).toBeEnabled();
}
async function submitLogin(page: Page, secret = password) {
  await page.getByLabel('账号', { exact: true }).fill(username);
  await page.getByLabel('密码', { exact: true }).fill(secret);
  await page.getByRole('button', { name: '登录并同步', exact: true }).click();
}
/** Logout and expiry land in the local-first space. The top-bar button exists at every width. */
async function expectLocalSpace(page: Page) {
  await expect(page.getByRole('button', { name: '账号与退出', exact: true })).toHaveAttribute(
    'title',
    /当前空间：本机/,
  );
}
async function expectCloudAccount(page: Page) {
  await expect(page.getByRole('button', { name: '账号与退出', exact: true })).toHaveAttribute(
    'title',
    new RegExp(`当前空间：${username}`),
  );
}
async function cloudLogin(page: Page) {
  await openLogin(page);
  await submitLogin(page);
  await expectCloudAccount(page);
}

for (const width of [373, 412, 1440]) {
  test(`password login, cached offline account and logout without OAuth at ${width}`, async ({
    page,
    context,
  }, info) => {
    test.skip((width === 1440) !== (info.project.name === 'desktop'));
    await page.setViewportSize({ width, height: 915 });
    const user = await prepare(page);
    await context.clearCookies();
    const oauth: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/auth/wechat/')) oauth.push(request.url());
    });
    await page.addInitScript(() => {
      (window as any).__legacyAuthReads = 0;
      Object.defineProperty(window, 'CodeSipWeChat', {
        get() {
          (window as any).__legacyAuthReads++;
          throw new Error('Retired native auth must never be invoked');
        },
      });
    });
    await page.goto('/');
    await expectLocalSpace(page);
    await openLogin(page);
    await submitLogin(page, 'wrong');
    await expect(page.getByText('账号或密码不正确', { exact: true })).toBeVisible();
    await page.getByLabel('密码', { exact: true }).fill(password);
    await page.getByRole('button', { name: '登录并同步', exact: true }).click();
    await expectCloudAccount(page);
    await expect.poll(() => cache(page, 'profile')).toEqual(user);
    await expect.poll(() => cache(page, `${user.id}:libraries`)).toBeDefined();
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await context.setOffline(true);
    await page.reload();
    await page.getByRole('button', { name: '账号与退出', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '当前账号' });
    await expect(dialog).toContainText(username);
    await expect(dialog).toContainText('离线模式');
    await expect(page.getByText(/微信登录|绑定微信|暂未启用/)).toHaveCount(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await context.setOffline(false);
    await expect(dialog).toContainText('已连接同步服务器');
    await page.evaluate(() => history.back());
    await expect(dialog).toHaveCount(0);
    await page.getByRole('button', { name: '账号与退出', exact: true }).click();
    await expect(dialog.getByRole('button', { name: '检查应用更新', exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: '取消', exact: true }).click();
    await expect(page.locator('.dashboard .home-update')).toHaveCount(0);
    await page.getByRole('button', { name: '账号与退出', exact: true }).click();
    await page.evaluate(() => {
      localStorage.setItem('codesip:annotations:synthetic-account', 'synthetic draft');
      localStorage.setItem('codesip:document:synthetic-account', 'synthetic draft');
    });
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    let logouts = 0;
    await page.route('**/api/auth/logout', async (route) => {
      logouts++;
      await hold;
      await route.continue();
    });
    try {
      await dialog.getByRole('button', { name: '退出登录', exact: true }).click();
      await expect(dialog.getByRole('button', { name: '正在退出…', exact: true })).toBeDisabled();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeVisible();
    } finally {
      release();
    }
    await expectLocalSpace(page);
    expect(logouts).toBe(1);
    expect(await cache(page, 'profile')).toBeUndefined();
    expect(
      await page.evaluate(() =>
        Object.keys(localStorage).filter((k) => /^codesip:(annotations|document):/.test(k)),
      ),
    ).toEqual([]);
    expect((await page.request.get('/api/session')).status()).toBe(401);
    expect(oauth).toEqual([]);
    expect(await page.evaluate(() => (window as any).__legacyAuthReads)).toBe(0);
  });
}

test('expired password sessions retain unsynced drafts while removing the cached identity', async ({
  page,
}) => {
  const user = await prepare(page);
  await page.goto('/');
  await expectCloudAccount(page);
  await expect.poll(() => cache(page, `${user.id}:libraries`)).toBeDefined();
  await page.evaluate(async (key) => {
    localStorage.setItem('codesip:annotations:synthetic-expiry', 'unsynced annotation');
    localStorage.setItem('codesip:document:synthetic-expiry', 'unsynced edit');
    const db = await new Promise<IDBDatabase>((resolve) => {
      const req = indexedDB.open('codesip-reader', 1);
      req.onsuccess = () => resolve(req.result);
    });
    await new Promise<void>((resolve) => {
      const tx = db.transaction('cache', 'readwrite');
      tx.objectStore('cache').delete(key);
      tx.oncomplete = () => resolve();
    });
    db.close();
  }, `${user.id}:libraries`);
  await page.route('**/api/libraries', (route) =>
    route.fulfill({ status: 401, json: { error: 'Session expired' } }),
  );
  await page.reload();
  await expectLocalSpace(page);
  await expect(page.locator('.toast')).toContainText('登录已过期');
  await expect.poll(() => cache(page, 'profile')).toBeUndefined();
  expect(
    await page.evaluate(() => [
      localStorage.getItem('codesip:annotations:synthetic-expiry'),
      localStorage.getItem('codesip:document:synthetic-expiry'),
    ]),
  ).toEqual(['unsynced annotation', 'unsynced edit']);
});

for (const width of [373, 412, 1440]) {
  test(`offline logout cannot restore the old server cookie at ${width}`, async ({
    page,
    context,
  }, info) => {
    test.skip((width === 1440) !== (info.project.name === 'desktop'));
    await page.setViewportSize({ width, height: 915 });
    await prepare(page);
    await page.goto('/');
    await page.getByRole('button', { name: '账号与退出', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '当前账号' });
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await context.setOffline(true);
    await expect(dialog).toContainText('离线模式');
    await dialog.getByRole('button', { name: '退出登录', exact: true }).click();
    await expectLocalSpace(page);
    await page.reload();
    await expectLocalSpace(page);
    await context.setOffline(false);
    // Offline logout cannot revoke the HTTP-only cookie; local intent wins on startup.
    expect((await page.request.get('/api/session')).status()).toBe(200);
    const privateReads: string[] = [];
    page.on('request', (request) => {
      if (/\/api\/(session|libraries)(?:[/?]|$)/.test(request.url()))
        privateReads.push(request.url());
    });
    await page.reload();
    await expectLocalSpace(page);
    expect(privateReads).toEqual([]);
    expect(await cache(page, 'profile')).toBeUndefined();
    await cloudLogin(page);
  });
}

for (const failure of ['cache-clear', 'one-local-key'] as const) {
  test(`logout continues cleanup and blocks identity restoration after ${failure}`, async ({
    page,
  }) => {
    await prepare(page);
    await page.goto('/');
    await page.getByRole('button', { name: '账号与退出', exact: true }).click();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.evaluate((failure) => {
      localStorage.setItem('codesip:synthetic-stuck', 'synthetic data');
      localStorage.setItem('codesip:annotations:synthetic-cleanup', 'synthetic draft');
      localStorage.setItem('codesip:document:synthetic-cleanup', 'synthetic edit');
      localStorage.setItem('unrelated-app', 'must stay');
      if (failure === 'cache-clear') {
        // Cleanup enumerates entries with a cursor; failing synchronously rejects the clearing step.
        IDBObjectStore.prototype.openCursor = function () {
          throw new DOMException('Synthetic clear failure', 'UnknownError');
        };
      } else {
        const remove = Storage.prototype.removeItem;
        Storage.prototype.removeItem = function (key) {
          if (this === localStorage && key === 'codesip:synthetic-stuck')
            throw new DOMException('Synthetic remove failure', 'SecurityError');
          return remove.call(this, key);
        };
      }
    }, failure);
    await page
      .getByRole('dialog', { name: '当前账号' })
      .getByRole('button', { name: '退出登录', exact: true })
      .click();
    await expectLocalSpace(page);
    await expect(page.getByRole('alert')).toContainText('部分本机数据未能清除');
    expect(await cache(page, 'profile')).toBeUndefined();
    expect(
      await page.evaluate(() => [
        localStorage.getItem('codesip:annotations:synthetic-cleanup'),
        localStorage.getItem('codesip:document:synthetic-cleanup'),
        localStorage.getItem('unrelated-app'),
      ]),
    ).toEqual([null, null, 'must stay']);
    expect(errors).toEqual([]);
    // Even an independent server session must not override the local logout marker.
    await prepare(page);
    await page.reload();
    await expectLocalSpace(page);
    await expect(page.getByRole('alert')).toContainText('部分本机数据未能清除');
    await cloudLogin(page);
    expect(await page.evaluate(() => localStorage.getItem('codesip:synthetic-stuck'))).toBeNull();
    expect(await page.evaluate(() => localStorage.getItem('codesip:session-ended'))).toBeNull();
  });
}

test('failed login persistence rolls back removal of the logout marker', async ({ page }) => {
  await prepare(page);
  await page.goto('/');
  await page.getByRole('button', { name: '账号与退出', exact: true }).click();
  await page
    .getByRole('dialog', { name: '当前账号' })
    .getByRole('button', { name: '退出登录', exact: true })
    .click();
  await expectLocalSpace(page);
  await openLogin(page);
  await page.evaluate(() => {
    // Exercise the IndexedDB fallback even if localStorage has been evicted.
    localStorage.removeItem('codesip:session-ended');
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (key === 'profile') throw new DOMException('Synthetic full cache', 'QuotaExceededError');
      return put.call(this, value, key);
    };
  });
  await submitLogin(page);
  await expect(page.locator('.toast')).toContainText('无法保存本机登录状态');
  expect(await cache(page, 'codesip:session-ended')).toBe('closed');
  expect(await cache(page, 'profile')).toBeUndefined();
  await page.reload();
  await expectLocalSpace(page);
});

test('expired-session cleanup errors retain drafts through a manual login retry', async ({
  page,
}) => {
  const user = await prepare(page);
  await page.goto('/');
  await expectCloudAccount(page);
  await expect.poll(() => cache(page, `${user.id}:libraries`)).toBeDefined();
  await page.evaluate(() => {
    localStorage.setItem('codesip:annotations:synthetic-expiry-retry', 'unsynced annotation');
    localStorage.setItem('codesip:document:synthetic-expiry-retry', 'unsynced edit');
    IDBObjectStore.prototype.openCursor = function () {
      throw new DOMException('Synthetic clear failure', 'UnknownError');
    };
  });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/api/session', (route) =>
    route.fulfill({ status: 401, json: { error: 'expired' } }),
  );
  await page.getByRole('button', { name: '同步', exact: true }).click();
  await expectLocalSpace(page);
  await expect(page.getByRole('alert')).toContainText('部分本机数据未能清除');
  expect(errors).toEqual([]);
  await page.unroute('**/api/session');
  await page.reload();
  await cloudLogin(page);
  expect(
    await page.evaluate(() => [
      localStorage.getItem('codesip:annotations:synthetic-expiry-retry'),
      localStorage.getItem('codesip:document:synthetic-expiry-retry'),
    ]),
  ).toEqual(['unsynced annotation', 'unsynced edit']);
});

test('a surviving cached profile is ignored when IndexedDB cleanup is unavailable', async ({
  page,
}) => {
  const user = await prepare(page);
  await page.goto('/');
  await page.getByRole('button', { name: '账号与退出', exact: true }).click();
  await page.evaluate(() => {
    const transaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (storeNames, mode, options) {
      if (this.name === 'codesip-reader' && mode === 'readwrite')
        throw new DOMException('Synthetic cache unavailable', 'UnknownError');
      return transaction.call(this, storeNames, mode, options);
    };
    localStorage.setItem('codesip:document:synthetic-blocked-cache', 'synthetic draft');
  });
  await page
    .getByRole('dialog', { name: '当前账号' })
    .getByRole('button', { name: '退出登录', exact: true })
    .click();
  await expectLocalSpace(page);
  await expect(page.getByRole('alert')).toContainText('部分本机数据未能清除');
  expect(await cache(page, 'profile')).toEqual(user);
  expect(
    await page.evaluate(() => localStorage.getItem('codesip:document:synthetic-blocked-cache')),
  ).toBeNull();
  await page.reload();
  // The stale cached profile must not be restored as the active identity.
  await expectLocalSpace(page);
  // An explicit login retries cleanup and replaces the old identity only after storage recovers.
  await cloudLogin(page);
});

test('the IndexedDB logout marker also works when localStorage cannot accept a new key', async ({
  page,
  context,
}) => {
  await prepare(page);
  await page.goto('/');
  await page.getByRole('button', { name: '账号与退出', exact: true }).click();
  await page.evaluate(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (this === localStorage && key === 'codesip:session-ended')
        throw new DOMException('Synthetic full storage', 'QuotaExceededError');
      return setItem.call(this, key, value);
    };
  });
  await context.setOffline(true);
  const dialog = page.getByRole('dialog', { name: '当前账号' });
  await expect(dialog).toContainText('离线模式');
  await dialog.getByRole('button', { name: '退出登录', exact: true }).click();
  await expectLocalSpace(page);
  expect(await page.evaluate(() => localStorage.getItem('codesip:session-ended'))).toBeNull();
  expect(await cache(page, 'codesip:session-ended')).toBe('closed');
  await context.setOffline(false);
  expect((await page.request.get('/api/session')).status()).toBe(200);
  await page.reload();
  await expectLocalSpace(page);
});

test('unreadable login storage never turns a normal login into deletion of unsynced drafts', async ({
  page,
}) => {
  const user = await prepare(page);
  await page.goto('/');
  await expectCloudAccount(page);
  await page.evaluate(() =>
    localStorage.setItem('codesip:document:synthetic-read-error', 'unsynced edit'),
  );
  await page.addInitScript(() => {
    (window as any).__unreadableSessionMarker = true;
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) {
      if (key === 'codesip:session-ended' && (window as any).__unreadableSessionMarker)
        throw new DOMException('Synthetic unreadable marker', 'UnknownError');
      return get.call(this, key);
    };
  });
  const writes: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/auth/login')) writes.push(request.url());
  });
  await page.reload();
  await expectLocalSpace(page);
  // Assert before checking the server: a successful server check clears this warning.
  await expect(page.getByRole('alert')).toContainText('无法读取本机登录状态');
  await openLogin(page);
  await submitLogin(page);
  await expect(page.locator('.toast')).toContainText('无法读取本机登录状态');
  expect(
    await page.evaluate(() => localStorage.getItem('codesip:document:synthetic-read-error')),
  ).toBe('unsynced edit');
  expect(await cache(page, 'profile')).toEqual(user);
  expect(writes).toEqual([]);
  await page.evaluate(() => {
    (window as any).__unreadableSessionMarker = false;
  });
  await page.getByRole('button', { name: '登录并同步', exact: true }).click();
  await expectCloudAccount(page);
  expect(
    await page.evaluate(() => localStorage.getItem('codesip:document:synthetic-read-error')),
  ).toBe('unsynced edit');
});
