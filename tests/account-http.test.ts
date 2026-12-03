import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
// @ts-expect-error process lifecycle helper used by Rust-backed API tests
import { startRust, readyRust, stopRust } from '../scripts/rust.mjs';

for (const legacy of [false, true])
  test(`password sessions work after OAuth retirement (legacy installation=${legacy})`, async (t) => {
    const base = path.resolve('.local');
    await mkdir(base, { recursive: true });
    const dir = await mkdtemp(path.join(base, 'account-http-'));
    assert.equal(path.dirname(dir), base);
    const database = path.join(dir, 'synthetic.sqlite');
    const origin = 'https://app.example.invalid';
    const environment = {
      HOST: '127.0.0.1',
      PORT: '0',
      NODE_ENV: 'production',
      CODESIP_DB: database,
      CODESIP_SETUP_TOKEN: 'account-http-fixture-setup',
      CODESIP_PUBLIC_URL: origin,
      // A stale private config must not re-enable retired authorization endpoints.
      CODESIP_WECHAT_APP_ID: legacy ? 'wx' + '1'.repeat(16) : '',
      CODESIP_WECHAT_APP_SECRET: legacy ? '1'.repeat(32) : '',
    };
    let server = startRust(environment);
    t.after(async () => {
      await stopRust(server);
      assert.equal(path.dirname(dir), base);
      await rm(dir, { recursive: true, force: true });
    });
    let url = await readyRust(server);
    const post = (name: string, data: object, extra: Record<string, string> = {}) =>
      fetch(url + '/api/' + name, {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json', ...extra },
        body: JSON.stringify(data),
      });
    const credentials = { username: 'fixture', password: 'synthetic-http-password' };
    const setup = await post('auth/setup', {
      ...credentials,
      setupToken: environment.CODESIP_SETUP_TOKEN,
    });
    assert.equal(setup.status, 200);
    const user = (await setup.json()).user;
    const db = new DatabaseSync(database);
    assert.equal(
      db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='wechat_bindings'").get()!.n,
      0,
    );
    if (legacy) {
      // Simulate the old schema with a binding to this synthetic user. Upgrading
      // must not drop user data even though no current code consumes the table.
      db.exec(`CREATE TABLE wechat_bindings (
        app_id TEXT NOT NULL, identity_hash TEXT NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        PRIMARY KEY(app_id,identity_hash), UNIQUE(app_id,user_id));`);
      db.prepare('INSERT INTO wechat_bindings VALUES(?,?,?)').run(
        'wx-fixture',
        'fixture-identity',
        user.id,
      );
    }
    db.close();
    await stopRust(server);
    server = startRust(environment);
    url = await readyRust(server);
    const status = await fetch(url + '/api/auth/wechat/status');
    assert.equal(status.status, 200);
    assert.equal(status.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await status.json(), { enabled: false });
    for (const action of ['begin', 'finish', 'cancel']) {
      const retired = await post('auth/wechat/' + action, {
        intent: 'login',
        state: 'a'.repeat(32),
        code: 'synthetic',
      });
      assert.equal(retired.status, 404);
      assert.equal(retired.headers.get('set-cookie'), null);
    }
    assert.equal(
      (await post('auth/login', credentials, { origin: 'https://foreign.invalid' })).status,
      403,
    );
    assert.equal((await post('auth/login', { ...credentials, password: 'wrong' })).status, 401);
    const login = await post('auth/login', credentials);
    assert.equal(login.status, 200);
    assert.deepEqual((await login.json()).user, user);
    const cookie = login.headers.getSetCookie()[0];
    for (const flag of ['HttpOnly', 'Secure', 'SameSite=Strict']) assert.ok(cookie.includes(flag));
    const session = cookie.split(';')[0];
    assert.equal((await fetch(url + '/api/session', { headers: { cookie: session } })).status, 200);
    assert.equal((await post('auth/logout', {}, { cookie: session })).status, 200);
    assert.equal((await fetch(url + '/api/session', { headers: { cookie: session } })).status, 401);
    const check = new DatabaseSync(database);
    try {
      assert.equal(check.prepare('PRAGMA quick_check').get()!.quick_check, 'ok');
      assert.deepEqual(check.prepare('PRAGMA foreign_key_check').all(), []);
      if (legacy)
        assert.equal(check.prepare('SELECT user_id FROM wechat_bindings').get()!.user_id, user.id);
    } finally {
      check.close();
    }
  });
