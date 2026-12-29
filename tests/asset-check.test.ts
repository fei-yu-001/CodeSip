import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { SyncServerStore } from '../server/syncServer';
import { digest } from '../server/store';
import { ApiError } from '../server/paths';
import { buildApp } from './helpers/backend';

function instrumentQueryCount(db: DatabaseSync) {
  let count = 0;
  const origPrepare = db.prepare.bind(db);
  (db as unknown as { prepare: DatabaseSync['prepare'] }).prepare = ((sql: string) => {
    const stmt = origPrepare(sql);
    const origGet = stmt.get.bind(stmt);
    const origAll = stmt.all.bind(stmt);
    stmt.get = ((...args: Parameters<typeof origGet>) => {
      count += 1;
      return origGet(...args);
    }) as typeof stmt.get;
    stmt.all = ((...args: Parameters<typeof origAll>) => {
      count += 1;
      return origAll(...args);
    }) as typeof stmt.all;
    return stmt;
  }) as DatabaseSync['prepare'];
  return {
    get count() {
      return count;
    },
    reset() {
      count = 0;
    },
  };
}

test('checkMissingAssets batches deduplicated IN queries, preserves order/duplicates, and enforces user isolation', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`
      CREATE TABLE users(id TEXT PRIMARY KEY);
      INSERT INTO users VALUES('owner');
      INSERT INTO users VALUES('other');
    `);
    const store = new SyncServerStore(db);

    const presentHashes: string[] = [];
    for (let i = 0; i < 650; i++) {
      const content = Buffer.from(`owner-asset-${i}`);
      const hash = digest(content);
      presentHashes.push(hash);
      store.saveAsset('owner', hash, content);
    }

    const otherOnlyHashes: string[] = [];
    for (let i = 0; i < 100; i++) {
      const content = Buffer.from(`other-asset-${i}`);
      const hash = digest(content);
      otherOnlyHashes.push(hash);
      store.saveAsset('other', hash, content);
    }

    const counter = instrumentQueryCount(db);

    // Empty / non-array inputs execute zero queries.
    assert.deepEqual(store.checkMissingAssets('owner', []), []);
    assert.equal(counter.count, 0);
    assert.deepEqual(store.checkMissingAssets('owner', null as unknown as string[]), []);
    assert.equal(counter.count, 0);

    // Non-string entry fails up front with HTTP 400 and zero queries.
    assert.throws(
      () => store.checkMissingAssets('owner', [presentHashes[0], 42 as unknown as string]),
      (err: unknown) => err instanceof ApiError && err.statusCode === 400,
    );
    assert.equal(counter.count, 0);

    // Build 1,250+ input hashes with 1,050 unique hashes (ceil(1050/500) = 3 queries),
    // duplicates, special characters, present, missing, and other-user-only hashes.
    const input: string[] = [];
    const expectedMissing: string[] = [];

    for (let i = 0; i < 650; i++) {
      input.push(presentHashes[i]);
      if (i < 100) input.push(presentHashes[i]); // duplicate present
    }
    for (let i = 0; i < 100; i++) {
      input.push(otherOnlyHashes[i]);
      expectedMissing.push(otherOnlyHashes[i]);
    }
    for (let i = 0; i < 300; i++) {
      const h = i === 150 ? 'odd/missing+hash' : `missing-hash-${i}`;
      input.push(h);
      expectedMissing.push(h);
      if (i < 100 || i === 150) {
        input.push(h); // duplicate missing
        expectedMissing.push(h);
      }
    }

    counter.reset();
    const missing = store.checkMissingAssets('owner', input);
    assert.equal(counter.count, 3);
    assert.deepEqual(missing, expectedMissing);

    // Chunk boundary checks: 500 -> 1 query, 501 -> 2 queries.
    counter.reset();
    assert.deepEqual(store.checkMissingAssets('owner', presentHashes.slice(0, 500)), []);
    assert.equal(counter.count, 1);

    counter.reset();
    assert.deepEqual(store.checkMissingAssets('owner', presentHashes.slice(0, 501)), []);
    assert.equal(counter.count, 2);

    // 2,000 unique hashes -> exactly 4 queries (would be 2,000 if reverted to per-hash queries).
    const batch2000 = Array.from({ length: 2000 }, (_, i) =>
      i < presentHashes.length ? presentHashes[i] : `batch-2000-missing-${i}`,
    );
    counter.reset();
    const missing2000 = store.checkMissingAssets('owner', batch2000);
    assert.equal(counter.count, 4);
    assert.equal(missing2000.length, 2000 - presentHashes.length);
  } finally {
    db.close();
  }
});

test('POST /api/v1/assets/check preserves upload_urls percent-encoding, duplicates, and 400 on non-string hashes', async (t) => {
  const { app, store } = await buildApp({
    database: ':memory:',
    setupToken: 'test-asset-check-route',
    rateLimit: false,
  });
  t.after(() => app.close());

  const user = await store.createUser('asset_owner', 'synthetic-password-123456');
  const headers = { authorization: `Bearer ${store.session(user.id)}` };
  const content = Buffer.from('present-content');
  const presentHash = digest(content);
  store.syncServer.saveAsset(user.id, presentHash, content);

  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/assets/check',
    headers,
    payload: {
      hashes: [presentHash, 'missing-1', presentHash, 'odd/hash', 'missing-1'],
    },
  });
  assert.equal(res.statusCode, 200, res.body);
  const body = res.json();
  assert.deepEqual(body.missing_hashes, ['missing-1', 'odd/hash', 'missing-1']);
  assert.equal(body.upload_urls['odd/hash'], '/api/v1/assets/upload?hash=odd%2Fhash');
  assert.equal(body.upload_urls['missing-1'], '/api/v1/assets/upload?hash=missing-1');

  const nonArray = await app.inject({
    method: 'POST',
    url: '/api/v1/assets/check',
    headers,
    payload: { hashes: 'not-an-array' },
  });
  assert.equal(nonArray.statusCode, 200, nonArray.body);
  assert.deepEqual(nonArray.json(), { missing_hashes: [], upload_urls: {} });

  const invalidEntry = await app.inject({
    method: 'POST',
    url: '/api/v1/assets/check',
    headers,
    payload: { hashes: [presentHash, 42] },
  });
  assert.equal(invalidEntry.statusCode, 400, invalidEntry.body);
});
