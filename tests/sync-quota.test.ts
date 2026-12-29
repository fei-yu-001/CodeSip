import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from './helpers/backend';
import { Store, digest, MAX_ACCOUNT_STORAGE, userStorageBytes } from '../server/store';
import { MAX_NOTE_BYTES, MAX_SYNC_BATCH, MAX_USER_CHANGELOG } from '../server/syncServer';
import { MAX_FILE } from '../server/paths';

const password = 'synthetic-quota-password';

function multipartFile(filename: string, bytes: Buffer) {
  const boundary = '----CodeSipQuotaTestBoundary';
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return {
    payload: Buffer.concat([head, bytes, tail]),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

async function httpFixture() {
  const { app, store } = await buildApp({
    database: ':memory:',
    setupToken: 'test-sync-quota-enforcement',
    rateLimit: false,
  });
  const alice = await store.createUser('quota_alice', password);
  const bob = await store.createUser('quota_bob', password);
  const headers = (id: string) => ({ authorization: `Bearer ${store.session(id)}` });
  return { app, store, alice, bob, a: headers(alice.id), b: headers(bob.id) };
}

test('v1 HTTP endpoints enforce 512 MiB shared quota, item/batch caps, path validation, net delta, and tombstones', async (t) => {
  const { app, store, alice, bob, a, b } = await httpFixture();
  t.after(() => app.close());

  // 1. Per-asset > 8 MiB rejected with HTTP 413
  const bigAsset = Buffer.alloc(MAX_FILE + 1, 0x41);
  const bigHash = digest(bigAsset);
  const bigForm = multipartFile('big.bin', bigAsset);
  const bigRes = await app.inject({
    method: 'POST',
    url: `/api/v1/assets/upload?hash=${bigHash}`,
    headers: { ...a, 'content-type': bigForm.contentType },
    payload: bigForm.payload,
  });
  assert.equal(bigRes.statusCode, 413, bigRes.body);

  // 2. Invalid file_path rejected with HTTP 400
  for (const badPath of ['../secret.md', '/etc/passwd', 'a\\b.md', 'a//b.md', '']) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/sync/push',
      headers: a,
      payload: {
        device_id: 'dev-1',
        notes: [
          {
            note_id: 'bad-path',
            file_path: badPath,
            content: 'hello',
            content_hash: digest('hello'),
          },
        ],
      },
    });
    assert.equal(res.statusCode, 400, `expected 400 for ${JSON.stringify(badPath)}: ${res.body}`);
  }

  // 3. Batch > 100 notes rejected with HTTP 413
  const tooMany = Array.from({ length: MAX_SYNC_BATCH + 1 }, (_, i) => ({
    note_id: `note-${i}`,
    file_path: `dir/note-${i}.md`,
    content: 'x',
    content_hash: digest('x'),
  }));
  const batchRes = await app.inject({
    method: 'POST',
    url: '/api/v1/sync/push',
    headers: a,
    payload: { device_id: 'dev-1', notes: tooMany },
  });
  assert.equal(batchRes.statusCode, 413, batchRes.body);

  // 4. Single note > 2 MiB rejected with HTTP 413
  const oversizedNote = 'a'.repeat(MAX_NOTE_BYTES + 1);
  const noteCapRes = await app.inject({
    method: 'POST',
    url: '/api/v1/sync/push',
    headers: a,
    payload: {
      device_id: 'dev-1',
      notes: [
        {
          note_id: 'oversized',
          file_path: 'oversized.md',
          content: oversizedNote,
          content_hash: digest(oversizedNote),
        },
      ],
    },
  });
  assert.equal(noteCapRes.statusCode, 413, noteCapRes.body);

  // 5. Seed cumulative storage across library files + server_assets to leave 200 bytes free
  const lib = store.createLibrary(alice.id, 'Shared Quota Lib', 'notes');
  const fileQuotaSeed = 200 * 1024 * 1024;
  const assetQuotaSeed = MAX_ACCOUNT_STORAGE - fileQuotaSeed - 200;
  store.db
    .prepare(`INSERT INTO files VALUES(?,?,?,?,?,?,?)`)
    .run(lib.id, 'seed.bin', 'h', fileQuotaSeed, 0, 'application/octet-stream', Buffer.alloc(1));
  store.db
    .prepare(
      `INSERT INTO server_assets(asset_hash,user_id,byte_size,content,created_at) VALUES(?,?,?,?,?)`,
    )
    .run('seed-asset', alice.id, assetQuotaSeed, Buffer.alloc(1), Date.now());

  // Upload a 100-byte asset -> HTTP 200 (100 bytes remaining)
  const asset100 = Buffer.alloc(100, 0x42);
  const hash100 = digest(asset100);
  const form100 = multipartFile('a.bin', asset100);
  const okAssetRes = await app.inject({
    method: 'POST',
    url: `/api/v1/assets/upload?hash=${hash100}`,
    headers: { ...a, 'content-type': form100.contentType },
    payload: form100.payload,
  });
  assert.equal(okAssetRes.statusCode, 200, okAssetRes.body);
  assert.deepEqual(okAssetRes.json(), { ok: true, hash: hash100 });

  // Push a 100-byte note -> HTTP 200 (exact 512 MiB)
  const note100 = 'n'.repeat(100);
  const okPushRes = await app.inject({
    method: 'POST',
    url: '/api/v1/sync/push',
    headers: a,
    payload: {
      device_id: 'dev-1',
      notes: [
        {
          note_id: 'quota-note',
          file_path: 'quota.md',
          content: note100,
          content_hash: digest(note100),
        },
      ],
    },
  });
  assert.equal(okPushRes.statusCode, 200, okPushRes.body);

  // Re-uploading the already-stored asset hash at exact quota remains idempotent (HTTP 200)
  const dupAssetRes = await app.inject({
    method: 'POST',
    url: `/api/v1/assets/upload?hash=${hash100}`,
    headers: { ...a, 'content-type': form100.contentType },
    payload: form100.payload,
  });
  assert.equal(dupAssetRes.statusCode, 200, dupAssetRes.body);

  // Uploading 1 new byte asset exceeds 512 MiB -> HTTP 413
  const extraAsset = Buffer.from('z');
  const extraHash = digest(extraAsset);
  const extraForm = multipartFile('z.bin', extraAsset);
  const overAssetRes = await app.inject({
    method: 'POST',
    url: `/api/v1/assets/upload?hash=${extraHash}`,
    headers: { ...a, 'content-type': extraForm.contentType },
    payload: extraForm.payload,
  });
  assert.equal(overAssetRes.statusCode, 413, overAssetRes.body);

  // Updating existing note to same size (net delta = 0) succeeds at exact 512 MiB
  const sameSizeNote = 'm'.repeat(100);
  const updateSameRes = await app.inject({
    method: 'POST',
    url: '/api/v1/sync/push',
    headers: a,
    payload: {
      device_id: 'dev-1',
      notes: [
        {
          note_id: 'quota-note',
          file_path: 'quota.md',
          content: sameSizeNote,
          content_hash: digest(sameSizeNote),
        },
      ],
    },
  });
  assert.equal(updateSameRes.statusCode, 200, updateSameRes.body);

  // Updating existing note to +1 byte exceeds 512 MiB -> HTTP 413
  const growNote = 'm'.repeat(101);
  const overPushRes = await app.inject({
    method: 'POST',
    url: '/api/v1/sync/push',
    headers: a,
    payload: {
      device_id: 'dev-1',
      notes: [
        {
          note_id: 'quota-note',
          file_path: 'quota.md',
          content: growNote,
          content_hash: digest(growNote),
        },
      ],
    },
  });
  assert.equal(overPushRes.statusCode, 413, overPushRes.body);

  // Deleting note (is_deleted = 1) clears stored content and reclaims 100 bytes
  const deleteRes = await app.inject({
    method: 'POST',
    url: '/api/v1/sync/push',
    headers: a,
    payload: {
      device_id: 'dev-1',
      notes: [
        {
          note_id: 'quota-note',
          file_path: 'quota.md',
          content: 'stale body that must be cleared',
          content_hash: '',
          is_deleted: 1,
        },
      ],
    },
  });
  assert.equal(deleteRes.statusCode, 200, deleteRes.body);
  const storedRow = store.db
    .prepare('SELECT content, is_deleted FROM server_notes WHERE user_id=? AND note_id=?')
    .get(alice.id, 'quota-note') as { content: string; is_deleted: number };
  assert.equal(storedRow.is_deleted, 1);
  assert.equal(storedRow.content, '');

  // Now the 1-byte asset upload succeeds using reclaimed space
  const afterReclaimRes = await app.inject({
    method: 'POST',
    url: `/api/v1/assets/upload?hash=${extraHash}`,
    headers: { ...a, 'content-type': extraForm.contentType },
    payload: extraForm.payload,
  });
  assert.equal(afterReclaimRes.statusCode, 200, afterReclaimRes.body);

  // Bob's quota is completely unaffected
  const bobRes = await app.inject({
    method: 'POST',
    url: `/api/v1/assets/upload?hash=${extraHash}`,
    headers: { ...b, 'content-type': extraForm.contentType },
    payload: extraForm.payload,
  });
  assert.equal(bobRes.statusCode, 200, bobRes.body);
});

test('TypeScript Store and SyncServerStore enforce shared quota, net delta, tombstones, path validation, and changelog pruning', async () => {
  const store = new Store(':memory:');
  try {
    const alice = await store.createUser('ts_quota_alice', password);
    const lib = store.createLibrary(alice.id, 'TS Notes', 'notes');

    // Oversized asset > 8 MiB -> 413
    const big = Buffer.alloc(MAX_FILE + 1, 0x43);
    assert.throws(
      () => store.syncServer.saveAsset(alice.id, digest(big), big),
      (err: any) => err.statusCode === 413,
    );

    // Invalid file_path -> 400
    assert.throws(
      () =>
        store.syncServer.pushNotes(alice.id, 'dev-ts', [
          { note_id: 'n1', file_path: '../evil.md', content: 'x', content_hash: digest('x') },
        ]),
      (err: any) => err.statusCode === 400,
    );

    // Batch > 100 -> 413
    assert.throws(
      () =>
        store.syncServer.pushNotes(
          alice.id,
          'dev-ts',
          Array.from({ length: MAX_SYNC_BATCH + 1 }, (_, i) => ({
            note_id: `n${i}`,
            file_path: `n${i}.md`,
            content: 'x',
            content_hash: digest('x'),
          })),
        ),
      (err: any) => err.statusCode === 413,
    );

    // Oversized note > 2 MiB -> 413
    const oversized = 'k'.repeat(MAX_NOTE_BYTES + 1);
    assert.throws(
      () =>
        store.syncServer.pushNotes(alice.id, 'dev-ts', [
          {
            note_id: 'big',
            file_path: 'big.md',
            content: oversized,
            content_hash: digest(oversized),
          },
        ]),
      (err: any) => err.statusCode === 413,
    );

    // Seed 512 MiB - 50 bytes in server_assets
    store.db
      .prepare(
        'INSERT INTO server_assets(asset_hash,user_id,byte_size,content,created_at) VALUES(?,?,?,?,?)',
      )
      .run('seed-ts', alice.id, MAX_ACCOUNT_STORAGE - 50, Buffer.alloc(1), Date.now());

    // Push 50-byte note -> exact 512 MiB
    store.syncServer.pushNotes(alice.id, 'dev-ts', [
      { note_id: 'n1', file_path: 'n1.md', content: 'a'.repeat(50), content_hash: '' },
    ]);
    assert.equal(userStorageBytes(store.db, alice.id), MAX_ACCOUNT_STORAGE);

    // Library Store.put shares the same 512 MiB quota -> 413
    assert.throws(
      () => store.put(lib.id, [{ path: 'one.md', bytes: Buffer.from('1') }], [], 0),
      (err: any) => err.statusCode === 413,
    );

    // Tombstone delete clears content and reclaims 50 bytes
    store.syncServer.pushNotes(alice.id, 'dev-ts', [
      {
        note_id: 'n1',
        file_path: 'n1.md',
        content: 'must clear',
        content_hash: '',
        is_deleted: 1,
      },
    ]);
    assert.equal(userStorageBytes(store.db, alice.id), MAX_ACCOUNT_STORAGE - 50);

    // Now Store.put succeeds with a 50-byte file
    store.put(lib.id, [{ path: 'fit.md', bytes: Buffer.alloc(50, 0x61) }], [], 0);
    assert.equal(userStorageBytes(store.db, alice.id), MAX_ACCOUNT_STORAGE);

    // Changelog pruning caps rows at MAX_USER_CHANGELOG
    store.db.exec('BEGIN IMMEDIATE');
    const insertLog = store.db.prepare(
      `INSERT INTO server_changelog(user_id,note_id,file_path,content_hash,device_id,device_name,is_deleted,updated_at)
       VALUES(?,'seed','seed.md','h','dev-ts','dev',0,1)`,
    );
    for (let i = 0; i < MAX_USER_CHANGELOG + 3; i++) {
      insertLog.run(alice.id);
    }
    store.db.exec('COMMIT');

    store.syncServer.pushNotes(alice.id, 'dev-ts', [
      { note_id: 'n1', file_path: 'n1.md', content: '', content_hash: '', is_deleted: 1 },
    ]);
    const logCount = (
      store.db
        .prepare('SELECT count(*) AS n FROM server_changelog WHERE user_id=?')
        .get(alice.id) as { n: number }
    ).n;
    assert.equal(logCount, MAX_USER_CHANGELOG);
  } finally {
    store.db.close();
  }
});
