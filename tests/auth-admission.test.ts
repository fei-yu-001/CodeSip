import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
// @ts-expect-error process lifecycle helper used by Rust-backed API tests
import { startRust, readyRust, stopRust } from '../scripts/rust.mjs';

const origin = 'https://app.example.invalid';

function sendPartialRequest(
  host: string,
  port: number,
  rawRequest: string,
  timeoutMs = 10_000,
): Promise<{ status: number; body: string; elapsedMs: number; close: () => void }> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const socket = net.createConnection({ host, port });
    let buffer = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        socket.destroy();
        reject(new Error(`Timed out after ${timeoutMs}ms waiting for response`));
      }
    }, timeoutMs);

    const finish = (status: number, body: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        status,
        body,
        elapsedMs: Date.now() - started,
        close: () => socket.destroy(),
      });
    };

    socket.on('connect', () => {
      socket.write(rawRequest);
    });

    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const headerEnd = buffer.indexOf('\r\n\r\n');
      if (headerEnd === -1) return;
      const head = buffer.slice(0, headerEnd);
      const statusLine = head.split('\r\n')[0] || '';
      const match = /^HTTP\/1\.[01]\s+(\d{3})/.exec(statusLine);
      if (!match) return;
      const status = Number(match[1]);
      const bodyPart = buffer.slice(headerEnd + 4);
      const lengthMatch = /\r\ncontent-length:\s*(\d+)/i.exec(head);
      if (!lengthMatch || Buffer.byteLength(bodyPart, 'utf8') >= Number(lengthMatch[1])) {
        finish(status, bodyPart);
      }
    });

    socket.on('end', () => {
      if (settled) return;
      const headerEnd = buffer.indexOf('\r\n\r\n');
      const statusLine = buffer.split('\r\n')[0] || '';
      const match = /^HTTP\/1\.[01]\s+(\d{3})/.exec(statusLine);
      if (match) {
        finish(Number(match[1]), headerEnd === -1 ? '' : buffer.slice(headerEnd + 4));
      } else {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`Connection closed before HTTP status line: ${buffer}`));
      }
    });

    socket.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });
  });
}

async function startProductionServer(t: test.TestContext, rateLimit = true) {
  const base = path.resolve('.local');
  await mkdir(base, { recursive: true });
  const dir = await mkdtemp(path.join(base, 'auth-admission-'));
  assert.equal(path.dirname(dir), base);
  const database = path.join(dir, 'fixture.sqlite');
  const setupToken = 'auth-admission-setup-token';
  const server = startRust({
    HOST: '127.0.0.1',
    PORT: '0',
    NODE_ENV: 'production',
    CODESIP_DB: database,
    CODESIP_SETUP_TOKEN: setupToken,
    CODESIP_PUBLIC_URL: origin,
    CODESIP_RATE_LIMIT: rateLimit ? 'on' : 'off',
  });
  t.after(async () => {
    await stopRust(server);
    assert.equal(path.dirname(dir), base);
    await rm(dir, { recursive: true, force: true });
  });
  const url = await readyRust(server);
  const parsed = new URL(url);
  return {
    url,
    host: parsed.hostname,
    port: Number(parsed.port),
    setupToken,
  };
}

test('4 concurrent unauthenticated slow POSTs return 401 immediately and do not exhaust permits for /api/status', async (t) => {
  const { url, host, port } = await startProductionServer(t, true);

  const makePartial = (targetPath: string) =>
    `POST ${targetPath} HTTP/1.1\r\n` +
    `Host: ${host}:${port}\r\n` +
    `Authorization: Bearer INERT_MARKER\r\n` +
    `Content-Type: application/json\r\n` +
    `Content-Length: 1024\r\n\r\n{`;

  // Fire 4 concurrent unauthenticated slow POSTs to /api/libraries (same pattern as the DoS repro)
  const slowPosts = Array.from({ length: 4 }, () =>
    sendPartialRequest(host, port, makePartial('/api/libraries'), 5_000),
  );

  await new Promise((r) => setTimeout(r, 300));

  const statusStarted = Date.now();
  const statusRes = await fetch(`${url}/api/status`);
  const statusElapsed = Date.now() - statusStarted;
  assert.equal(statusRes.status, 200);
  assert.deepEqual(await statusRes.json(), { needsSetup: true });
  assert.ok(statusElapsed < 2_000, `GET /api/status took too long: ${statusElapsed}ms`);

  const results = await Promise.all(slowPosts);
  for (const res of results) {
    res.close();
    assert.equal(res.status, 401, res.body);
    assert.ok(res.elapsedMs < 3_000, `Unauthenticated POST waited too long: ${res.elapsedMs}ms`);
  }

  // Also verify upload routes reject unauthenticated partial-body POSTs immediately with 401
  for (const uploadPath of ['/api/import', '/api/import/tree', '/api/v1/assets/upload']) {
    const res = await sendPartialRequest(host, port, makePartial(uploadPath), 5_000);
    res.close();
    assert.equal(res.status, 401, `${uploadPath} returned ${res.status}: ${res.body}`);
    assert.ok(res.elapsedMs < 2_000, `${uploadPath} waited too long: ${res.elapsedMs}ms`);
  }
});

test('library-scoped tokens are rejected before permits/body on disallowed routes while valid Bearer writes work without Origin', async (t) => {
  const { url, host, port, setupToken } = await startProductionServer(t, true);

  // Setup account
  const setupRes = await fetch(`${url}/api/auth/setup`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({
      username: 'scopeduser',
      password: 'strong-scoped-password',
      setupToken,
    }),
  });
  assert.equal(setupRes.status, 200);
  const cookie = setupRes.headers.getSetCookie()[0].split(';')[0];

  // Login via /api/v1/auth/login to obtain a full session Bearer token
  const loginRes = await fetch(`${url}/api/v1/auth/login`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({
      username: 'scopeduser',
      password: 'strong-scoped-password',
      device_id: 'desktop-1',
      device_name: 'Desktop',
      platform: 'linux',
    }),
  });
  assert.equal(loginRes.status, 200);
  const sessionBearer = (await loginRes.json()).access_token as string;

  // Valid session Bearer write WITHOUT Origin header must still work (desktop/mobile shells)
  const createLibRes = await fetch(`${url}/api/libraries`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${sessionBearer}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ name: 'Scoped Notes', kind: 'notes' }),
  });
  assert.equal(createLibRes.status, 200);
  const libId = (await createLibRes.json()).library.id as string;

  // Cookie-authenticated write without approved Origin must fail fast with 403 before reading body
  const csrfPartial =
    `POST /api/libraries HTTP/1.1\r\n` +
    `Host: ${host}:${port}\r\n` +
    `Cookie: ${cookie}\r\n` +
    `Origin: https://evil.invalid\r\n` +
    `Content-Type: application/json\r\n` +
    `Content-Length: 1024\r\n\r\n{`;
  const csrfRes = await sendPartialRequest(host, port, csrfPartial, 5_000);
  csrfRes.close();
  assert.equal(csrfRes.status, 403, csrfRes.body);
  assert.ok(csrfRes.elapsedMs < 2_000);

  // Issue library-scoped token
  const tokenRes = await fetch(`${url}/api/libraries/${libId}/token`, {
    method: 'POST',
    headers: { origin, cookie },
  });
  assert.equal(tokenRes.status, 200);
  const libraryToken = (await tokenRes.json()).token as string;

  // Send 4 concurrent slow partial-body requests to disallowed routes with the library-scoped token
  const disallowedPaths = [
    '/api/import',
    '/api/import/tree',
    '/api/v1/assets/upload',
    '/api/libraries',
  ];
  const scopedRejects = await Promise.all(
    disallowedPaths.map((targetPath) =>
      sendPartialRequest(
        host,
        port,
        `POST ${targetPath} HTTP/1.1\r\n` +
          `Host: ${host}:${port}\r\n` +
          `Authorization: Bearer ${libraryToken}\r\n` +
          `Content-Type: application/json\r\n` +
          `Content-Length: 1024\r\n\r\n{`,
        5_000,
      ),
    ),
  );
  for (const res of scopedRejects) {
    res.close();
    assert.equal(res.status, 403, res.body);
    assert.ok(res.elapsedMs < 2_000, `Disallowed scoped route waited too long: ${res.elapsedMs}ms`);
  }

  // Allowed library-scoped routes still work without an Origin header
  const manifestRes = await fetch(`${url}/api/libraries/${libId}/manifest`, {
    headers: { authorization: `Bearer ${libraryToken}` },
  });
  assert.equal(manifestRes.status, 200);

  const syncRes = await fetch(`${url}/api/libraries/${libId}/sync`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${libraryToken}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ baseRevision: 0, upserts: [], deleted: [] }),
  });
  assert.equal(syncRes.status, 200);
});

test('public auth routes enforce small body cap, Origin check, and short timeout before acquiring jobs', async (t) => {
  const { url, host, port, setupToken } = await startProductionServer(t, true);

  // Setup account first so we can verify authenticated GET /api/libraries stays responsive
  const setupRes = await fetch(`${url}/api/auth/setup`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({
      username: 'authlimit',
      password: 'strong-limit-password',
      setupToken,
    }),
  });
  assert.equal(setupRes.status, 200);
  const cookie = setupRes.headers.getSetCookie()[0].split(';')[0];

  // Forged Bearer header must NOT bypass Origin check on public auth routes
  const badOriginLogin = await fetch(`${url}/api/auth/login`, {
    method: 'POST',
    headers: {
      authorization: 'Bearer INERT_MARKER',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ username: 'authlimit', password: 'strong-limit-password' }),
  });
  assert.equal(badOriginLogin.status, 403);

  // Oversized body (> 16 KiB) on public auth route must return 413
  const hugePayload = JSON.stringify({
    username: 'authlimit',
    password: 'x'.repeat(20 * 1024),
  });
  const oversizeRes = await fetch(`${url}/api/auth/login`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: hugePayload,
  });
  assert.equal(oversizeRes.status, 413);

  // 4 concurrent slow partial-body POSTs to /api/auth/login must NOT hold state.jobs permits
  // and must time out with HTTP 408 around 5 seconds
  const slowLogins = Array.from({ length: 4 }, () =>
    sendPartialRequest(
      host,
      port,
      `POST /api/auth/login HTTP/1.1\r\n` +
        `Host: ${host}:${port}\r\n` +
        `Origin: ${origin}\r\n` +
        `Content-Type: application/json\r\n` +
        `Content-Length: 1024\r\n\r\n{`,
      10_000,
    ),
  );

  await new Promise((r) => setTimeout(r, 500));

  // While the 4 slow login requests are mid-body, both /api/status and authenticated /api/libraries
  // (which acquires state.jobs) must respond 200 immediately!
  const probeStart = Date.now();
  const [statusRes, libsRes] = await Promise.all([
    fetch(`${url}/api/status`),
    fetch(`${url}/api/libraries`, { headers: { cookie } }),
  ]);
  const probeElapsed = Date.now() - probeStart;
  assert.equal(statusRes.status, 200);
  assert.equal(libsRes.status, 200);
  assert.ok(probeElapsed < 2_000, `Probes were delayed by slow login bodies: ${probeElapsed}ms`);

  const loginResults = await Promise.all(slowLogins);
  for (const res of loginResults) {
    res.close();
    assert.equal(res.status, 408, res.body);
    assert.ok(
      res.elapsedMs >= 4_000 && res.elapsedMs < 9_000,
      `Expected ~5s auth body timeout, got ${res.elapsedMs}ms`,
    );
  }
});
