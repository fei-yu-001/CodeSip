import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp as buildRustApp } from './helpers/backend';
import { buildApp as buildNodeApp } from '../server/app';

const origin = 'http://127.0.0.1:4318';

for (const [label, createBackend] of [
  ['rust', buildRustApp],
  ['node', buildNodeApp],
] as const) {
  test(`[${label}] POST /api/v1/auth/login reuses one session and POST /api/auth/logout revokes Bearer and cookie tokens`, async (t) => {
    const { app, store } = await createBackend({
      database: ':memory:',
      setupToken: 'test-setup-key-codesip',
      rateLimit: false,
    });
    t.after(() => app.close());
    await app.ready();

    const setup = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      headers: { origin },
      payload: {
        username: 'reader',
        password: 'strong-test-password',
        setupToken: 'test-setup-key-codesip',
      },
    });
    assert.equal(setup.statusCode, 200, setup.body);
    const userId = setup.json().user.id;
    const setupCookie = `${setup.cookies[0].name}=${setup.cookies[0].value}`;

    const sessionCount = () =>
      (store.db.prepare('SELECT count(*) AS n FROM sessions WHERE user_id=?').get(userId) as any)
        .n as number;

    // Clear initial setup session so counts reflect v1 logins directly.
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/api/auth/logout',
          headers: { origin, cookie: setupCookie },
        })
      ).statusCode,
      200,
    );
    assert.equal(sessionCount(), 0);

    // 1. Bearer-only logout invalidates the Bearer token and v1 login creates a single session row.
    const login1 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { origin },
      payload: {
        username: 'reader',
        password: 'strong-test-password',
        device_id: 'device-1',
      },
    });
    assert.equal(login1.statusCode, 200, login1.body);
    const body1 = login1.json();
    const cookieVal1 = login1.cookies.find((c) => c.name === 'codesip_session')?.value;
    assert.ok(body1.access_token);
    assert.equal(body1.access_token, body1.refresh_token);
    assert.equal(cookieVal1, body1.access_token);
    assert.equal(sessionCount(), 1);

    const bearer1 = { authorization: `Bearer ${body1.access_token}` };
    assert.equal((await app.inject({ url: '/api/session', headers: bearer1 })).statusCode, 200);
    assert.equal(
      (await app.inject({ method: 'POST', url: '/api/auth/logout', headers: bearer1 })).statusCode,
      200,
    );
    assert.equal((await app.inject({ url: '/api/session', headers: bearer1 })).statusCode, 401);
    assert.equal(sessionCount(), 0);

    // 2. Cookie logout invalidates both the cookie and the paired Bearer token from v1 login.
    const login2 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { origin },
      payload: {
        username: 'reader',
        password: 'strong-test-password',
        device_id: 'device-2',
      },
    });
    assert.equal(login2.statusCode, 200, login2.body);
    const body2 = login2.json();
    const cookie2 = `codesip_session=${login2.cookies.find((c) => c.name === 'codesip_session')!.value}`;
    const bearer2 = { authorization: `Bearer ${body2.access_token}` };
    assert.equal(sessionCount(), 1);

    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/api/auth/logout',
          headers: { origin, cookie: cookie2 },
        })
      ).statusCode,
      200,
    );
    assert.equal(
      (await app.inject({ url: '/api/session', headers: { cookie: cookie2 } })).statusCode,
      401,
    );
    assert.equal((await app.inject({ url: '/api/session', headers: bearer2 })).statusCode, 401);
    assert.equal(sessionCount(), 0);

    // 3. Logout with both a cookie and a different Bearer token revokes both.
    const webLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { origin },
      payload: { username: 'reader', password: 'strong-test-password' },
    });
    assert.equal(webLogin.statusCode, 200, webLogin.body);
    const cookieA = `codesip_session=${webLogin.cookies.find((c) => c.name === 'codesip_session')!.value}`;

    const apiLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { origin },
      payload: {
        username: 'reader',
        password: 'strong-test-password',
        device_id: 'device-3',
      },
    });
    assert.equal(apiLogin.statusCode, 200, apiLogin.body);
    const bearerB = { authorization: `Bearer ${apiLogin.json().access_token}` };
    assert.equal(sessionCount(), 2);

    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/api/auth/logout',
          headers: { origin, cookie: cookieA, ...bearerB },
        })
      ).statusCode,
      200,
    );
    assert.equal(
      (await app.inject({ url: '/api/session', headers: { cookie: cookieA } })).statusCode,
      401,
    );
    assert.equal((await app.inject({ url: '/api/session', headers: bearerB })).statusCode, 401);
    assert.equal(sessionCount(), 0);
  });
}
