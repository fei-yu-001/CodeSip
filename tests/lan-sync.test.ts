import test from 'node:test';
import assert from 'node:assert/strict';
// The client module registers page-level listeners on import.
const listeners = new Map<string, Set<() => void>>();
Object.assign(globalThis, {
  window: {
    addEventListener: (name: string, listener: () => void) => {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name)!.add(listener);
    },
    removeEventListener: () => {},
    dispatchEvent: () => true,
  },
});
const { isPrivateHost, parseLanPairing, LanClient } = await import('../web/src/lanSync');
type LanTransport = import('../web/src/lanSync').LanTransport;

test('a merge receipt advances newer drafts and saved edits without losing text', async () => {
  const { documentStore } = await import('../web/src/documentStore');
  const { LOCAL_USER_ID } = await import('../web/src/localAccount');
  const rows = new Map<string, string>();
  Object.assign(globalThis, { localStorage: {
    getItem: (key: string) => rows.get(key) ?? null,
    setItem: (key: string, value: string) => rows.set(key, value),
    removeItem: (key: string) => rows.delete(key),
  } });
  for (const saveAgain of [true, false]) {
    const store = documentStore({ userId: LOCAL_USER_ID, libraryId: 'notes', path: String(saveAgain) + '.md' });
    store.change('first', 'a'.repeat(64));
    await store.saveLocal();
    const sent = store.getSnapshot().copy!;
    store.change('newer', sent.baseHash);
    if (saveAgain) await store.saveLocal();
    store.acknowledgeLanMerge(sent, 'b'.repeat(64));
    const { copy, draft } = store.getSnapshot();
    const kept = saveAgain ? copy : draft;
    assert.equal(kept?.content, 'newer');
    assert.equal(kept?.baseHash, 'b'.repeat(64));
    assert.equal(saveAgain ? draft : copy, null);
  }
});

test('only private IPv4 computers can be paired', () => {
  for (const host of ['192.168.1.20', '10.0.0.5', '172.16.0.1', '172.31.255.254'])
    assert.equal(isPrivateHost(host), true, host);
  for (const host of [
    '8.8.8.8',
    '127.0.0.1',
    '169.254.1.1',
    '192.168.01.10',
    '010.0.0.1',
    '172.32.0.1',
    '192.169.1.1',
    'example.com',
    '192.168.1',
    '192.168.1.256',
    '01.2.3.4',
  ])
    assert.equal(isPrivateHost(host), false, host);
});

test('pairing JSON is validated before it becomes a transport target', () => {
  const token = 'csl_' + 'a'.repeat(32);
  const valid = JSON.stringify({ host: '192.168.1.20', port: 4318, token, pairingId: 'pair' });
  assert.deepEqual(parseLanPairing(valid), {
    host: '192.168.1.20',
    port: 4318,
    token,
    pairingId: 'pair',
    name: '',
  });
  for (const text of [
    'not json',
    JSON.stringify({ ...JSON.parse(valid), pairingId: '' }),
    JSON.stringify({ ...JSON.parse(valid), protocol: 'file' }),
    JSON.stringify({ host: '8.8.8.8', port: 4318, token, pairingId: 'pair' }),
    JSON.stringify({ host: 'example.com', port: 4318, token, pairingId: 'pair' }),
    JSON.stringify({ host: '192.168.1.20', port: 80, token, pairingId: 'pair' }),
    JSON.stringify({ host: '192.168.1.20', port: 70000, token, pairingId: 'pair' }),
    JSON.stringify({ host: '192.168.1.20', port: 4318, token: 'short', pairingId: 'pair' }),
    JSON.stringify({ host: '192.168.1.20', port: 4318, token, pairingId: 'p'.repeat(201) }),
  ])
    assert.throws(() => parseLanPairing(text), Error, text);
});

test('the client sends only the paired bearer token and rejects error bodies', async () => {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const transport: LanTransport = {
    async request(method, path, body) {
      calls.push({ method, path, body });
      if (path === '/manifest')
        return {
          status: 200,
          bytes: new TextEncoder().encode(
            JSON.stringify({ files: [{ path: 'a.md', hash: 'f'.repeat(64), size: 1 }] }),
          ),
        };
      return {
        status: 409,
        bytes: new TextEncoder().encode(JSON.stringify({ error: '文件已改变，请重试' })),
      };
    },
  };
  const client = new LanClient(
    { host: '192.168.1.20', port: 4318, token: 'csl_' + 'a'.repeat(32), pairingId: 'p', name: '' },
    transport,
  );
  assert.deepEqual(await client.manifest(), [{ path: 'a.md', hash: 'f'.repeat(64), size: 1 }]);
  await assert.rejects(client.file('a.md'), /文件已改变，请重试/);
  assert.deepEqual(
    calls.map((call) => `${call.method} ${call.path}`),
    ['GET /manifest', 'GET /file?path=a.md'],
  );
});
