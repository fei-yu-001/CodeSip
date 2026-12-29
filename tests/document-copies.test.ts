import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { buildApp } from './helpers/backend';
import { Store, digest } from '../server/store';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';

const origin = 'http://127.0.0.1:4318';
async function fixture(database = ':memory:') {
  const instance = await buildApp({
    database,
    setupToken: 'document-test-key',
    rateLimit: false,
  });
  await instance.app.ready();
  const user = await instance.store.createUser('copy-reader', 'reading-copy-password');
  const headers = { cookie: `codesip_session=${instance.store.session(user.id)}`, origin };
  const lib = instance.store.createLibrary(user.id, '阅读笔记', 'notes');
  instance.store.sync(user.id, lib.id, {
    baseRevision: 0,
    deleted: [],
    upserts: [{ path: 'note.md', content: Buffer.from('# 电脑原文').toString('base64') }],
  });
  const url = `/api/libraries/${lib.id}/document-copy`;
  const draft = {
    path: 'note.md',
    content: '# 我的编辑版',
    baseHash: digest('# 电脑原文'),
    expectedUpdatedAt: null,
  };
  return { ...instance, user, lib, headers, url, draft };
}

test('reading copies preserve source and revision, survive plugin updates and detect stale writes with idempotent retries', async (t) => {
  const { app, store, user, lib, headers, url, draft } = await fixture();
  t.after(() => app.close());
  const before = store.manifest(user.id, lib.id);
  const first = await app.inject({ method: 'PUT', url, headers, payload: draft });
  assert.equal(first.statusCode, 200, first.body);
  const copy = first.json().copy;
  assert.deepEqual(store.manifest(user.id, lib.id), before);
  assert.equal(
    Buffer.from(store.file(user.id, lib.id, 'note.md').content).toString(),
    '# 电脑原文',
  );
  const retry = await app.inject({ method: 'PUT', url, headers, payload: draft });
  assert.deepEqual(retry.json().copy, copy);
  const second = await app.inject({
    method: 'PUT',
    url,
    headers,
    payload: { ...draft, content: '# 新的编辑', expectedUpdatedAt: copy.updatedAt },
  });
  assert.equal(second.statusCode, 200);
  assert.ok(second.json().copy.updatedAt > copy.updatedAt);
  assert.equal(
    (
      await app.inject({
        method: 'PUT',
        url,
        headers,
        payload: { ...draft, content: '# 过期草稿', expectedUpdatedAt: copy.updatedAt },
      })
    ).statusCode,
    409,
  );
  store.sync(user.id, lib.id, {
    baseRevision: before.library.revision,
    deleted: [],
    upserts: [{ path: 'note.md', content: Buffer.from('# 电脑更新').toString('base64') }],
  });
  const otherSession = { ...headers, cookie: `codesip_session=${store.session(user.id)}` };
  const get = await app.inject({ url: `${url}?path=note.md`, headers: otherSession });
  assert.deepEqual(get.json().copy, second.json().copy);
  store.sync(user.id, lib.id, {
    baseRevision: before.library.revision + 1,
    deleted: ['note.md'],
    upserts: [],
  });
  assert.deepEqual(
    (await app.inject({ url: `${url}?path=note.md`, headers })).json().copy,
    second.json().copy,
  );
});

test('reading-copy routes isolate accounts and reject plugin tokens, unauthenticated access and cross-origin writes', async (t) => {
  const { app, store, user, lib, headers, url, draft } = await fixture();
  t.after(() => app.close());
  const other = await store.createUser('copy-other', 'another-reading-password');
  const foreign = { ...headers, cookie: `codesip_session=${store.session(other.id)}` };
  const plugin = { origin, authorization: `Bearer ${store.issueToken(user.id, lib.id)}` };
  for (const method of ['GET', 'PUT'] as const) {
    const target = method === 'GET' ? `${url}?path=note.md` : url;
    const payload = method === 'PUT' ? draft : undefined;
    for (const [credentials, status] of [
      [foreign, 404],
      [plugin, 403],
      [{ origin }, 401],
    ] as const)
      assert.equal(
        (await app.inject({ method, url: target, headers: credentials, payload })).statusCode,
        status,
      );
  }
  assert.equal(
    (
      await app.inject({
        method: 'PUT',
        url,
        headers: { ...headers, origin: 'https://foreign.invalid' },
        payload: draft,
      })
    ).statusCode,
    403,
  );
  assert.equal((await app.inject({ url: `${url}?path=note.md`, headers })).json().copy, null);
});

test('reading copies validate paths, size, type and versions and refuse to edit imported code', async (t) => {
  const { app, store, user, headers, url, draft } = await fixture();
  t.after(() => app.close());
  for (const invalid of [
    { path: '../note.md' },
    { path: '' },
    { path: 'image.png' },
    { content: 42 },
    { content: 'x'.repeat(500001) },
    { baseHash: '' },
    { expectedUpdatedAt: -1 },
    { expectedUpdatedAt: 1.5 },
    { expectedUpdatedAt: 'wrong' },
  ]) {
    const response = await app.inject({
      method: 'PUT',
      url,
      headers,
      payload: { ...draft, ...invalid },
    });
    assert.equal(response.statusCode, 400, response.body);
  }
  assert.equal(
    (await app.inject({ method: 'PUT', url, headers, payload: { ...draft, path: 'missing.md' } }))
      .statusCode,
    404,
  );
  const code = store.createLibrary(user.id, '代码', 'code');
  assert.equal(
    (
      await app.inject({
        method: 'PUT',
        url: `/api/libraries/${code.id}/document-copy`,
        headers,
        payload: draft,
      })
    ).statusCode,
    400,
  );
  const empty = await app.inject({
    method: 'PUT',
    url,
    headers,
    payload: { ...draft, content: '' },
  });
  assert.equal(empty.statusCode, 200);
  assert.equal(empty.json().copy.content, '');
});

test('reading copies persist across a server restart without changing the existing library', async (t) => {
  const local = path.resolve('.local');
  mkdirSync(local, { recursive: true });
  const directory = mkdtempSync(path.join(local, 'document-copy-'));
  let running: Awaited<ReturnType<typeof buildApp>> | undefined;
  t.after(async () => {
    await running?.app.close();
    assert.equal(path.dirname(path.resolve(directory)), local);
    rmSync(directory, { recursive: true, force: true });
  });
  const database = path.join(directory, 'reader.sqlite');
  const first = await fixture(database);
  running = first;
  const response = await first.app.inject({
    method: 'PUT',
    url: first.url,
    headers: first.headers,
    payload: first.draft,
  });
  assert.equal(response.statusCode, 200);
  const before = first.store.manifest(first.user.id, first.lib.id);
  await running.app.close();
  running = undefined;
  running = await buildApp({ database, setupToken: 'document-test-key', rateLimit: false });
  await running.app.ready();
  const responseAfter = await running.app.inject({
    url: first.url + '?path=note.md',
    headers: first.headers,
  });
  assert.equal(responseAfter.statusCode, 200);
  assert.deepEqual(responseAfter.json(), response.json());
  assert.deepEqual(running.store.manifest(first.user.id, first.lib.id), before);
});

test('document copy quota query uses covering index without main-table lookups', async (t) => {
  const { app, store, user } = await fixture();
  t.after(() => app.close());
  const plan = store.db
    .prepare(
      `EXPLAIN QUERY PLAN SELECT coalesce(sum(c.byte_size),0) AS bytes FROM reader_document_copies c JOIN libraries l ON l.id=c.library_id WHERE l.user_id=?`,
    )
    .all(user.id) as Array<{ detail: string }>;
  const details = plan.map((row) => row.detail).join('\n');
  assert.match(details, /USING INDEX library_owner/);
  assert.match(details, /COVERING INDEX reader_document_copies_library_byte_size/);
});

test('legacy databases without byte_size migrate idempotently and backfill UTF-8 byte lengths', async (t) => {
  const local = path.resolve('.local');
  mkdirSync(local, { recursive: true });
  const directory = mkdtempSync(path.join(local, 'document-copy-migration-'));
  t.after(() => {
    assert.equal(path.dirname(path.resolve(directory)), local);
    rmSync(directory, { recursive: true, force: true });
  });
  const database = path.join(directory, 'legacy.sqlite');
  const legacyDb = new DatabaseSync(database);
  const utf8Content = '# 标题\n你好😀 world';
  legacyDb.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE users(id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password TEXT NOT NULL);
    CREATE TABLE libraries(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),name TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('code','notes')),revision INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL);
    CREATE TABLE reader_document_copies(
      library_id TEXT NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
      path TEXT NOT NULL, content TEXT NOT NULL, base_hash TEXT NOT NULL,
      updated_at INTEGER NOT NULL, PRIMARY KEY(library_id,path)
    );
    INSERT INTO users VALUES('owner','owner@example.test','unused');
    INSERT INTO libraries VALUES('lib1','owner','Notes','notes',0,'2026-01-01T00:00:00.000Z');
  `);
  legacyDb
    .prepare(
      `INSERT INTO reader_document_copies(library_id,path,content,base_hash,updated_at) VALUES('lib1','note.md',?,?,100)`,
    )
    .run(utf8Content, digest('# base'));
  legacyDb
    .prepare(
      `INSERT INTO reader_document_copies(library_id,path,content,base_hash,updated_at) VALUES('lib1','empty.md','',?,101)`,
    )
    .run(digest('# base'));
  legacyDb.close();

  // First open migrates and backfills; second open is idempotent.
  const firstStore = new Store(database);
  firstStore.db.close();
  const secondStore = new Store(database);
  t.after(() => secondStore.db.close());

  const columns = secondStore.db
    .prepare('PRAGMA table_info(reader_document_copies)')
    .all() as Array<{ name: string }>;
  assert.ok(columns.some((col) => col.name === 'byte_size'));

  const index = secondStore.db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='index' AND name='reader_document_copies_library_byte_size'",
    )
    .get() as { name: string } | undefined;
  assert.equal(index?.name, 'reader_document_copies_library_byte_size');

  const utf8Row = secondStore.db
    .prepare(
      "SELECT content, byte_size FROM reader_document_copies WHERE library_id='lib1' AND path='note.md'",
    )
    .get() as { content: string; byte_size: number };
  assert.equal(utf8Row.content, utf8Content);
  assert.equal(utf8Row.byte_size, Buffer.byteLength(utf8Content));

  const emptyRow = secondStore.db
    .prepare(
      "SELECT byte_size FROM reader_document_copies WHERE library_id='lib1' AND path='empty.md'",
    )
    .get() as { byte_size: number };
  assert.equal(emptyRow.byte_size, 0);
});

test('document copy quota enforces 32 MB boundary across growing/shrinking UTF-8 updates and library deletion cascade', async (t) => {
  const { app, store, user, lib, headers, url, draft } = await fixture();
  t.after(() => app.close());

  // Add a second file in lib and a second library lib2.
  store.sync(user.id, lib.id, {
    baseRevision: 1,
    deleted: [],
    upserts: [{ path: 'second.md', content: Buffer.from('# second').toString('base64') }],
  });
  const lib2 = store.createLibrary(user.id, '待删笔记库', 'notes');
  store.sync(user.id, lib2.id, {
    baseRevision: 0,
    deleted: [],
    upserts: [{ path: 'large.md', content: Buffer.from('# large').toString('base64') }],
  });

  const limit = 32 * 1024 * 1024;
  // Seed lib2/large.md so exactly 12 bytes remain under the 32 MB account limit.
  store.db
    .prepare(
      `INSERT INTO reader_document_copies(library_id,path,content,base_hash,updated_at,byte_size) VALUES(?,?,?,?,?,?)`,
    )
    .run(lib2.id, 'large.md', 'seeded', digest('# large'), 10, limit - 12);

  // 4 Chinese characters = 12 UTF-8 bytes -> exact boundary succeeds (200).
  const exact = '你好世界';
  assert.equal(Buffer.byteLength(exact), 12);
  const atLimit = await app.inject({
    method: 'PUT',
    url,
    headers,
    payload: { ...draft, content: exact },
  });
  assert.equal(atLimit.statusCode, 200, atLimit.body);
  const firstUpdatedAt = atLimit.json().copy.updatedAt;
  const storedSize = (
    store.db
      .prepare('SELECT byte_size FROM reader_document_copies WHERE library_id=? AND path=?')
      .get(lib.id, 'note.md') as { byte_size: number }
  ).byte_size;
  assert.equal(storedSize, 12);

  // Growing by 1 byte over 32 MB fails with 413.
  const overGrow = await app.inject({
    method: 'PUT',
    url,
    headers,
    payload: { ...draft, content: `${exact}!`, expectedUpdatedAt: firstUpdatedAt },
  });
  assert.equal(overGrow.statusCode, 413, overGrow.body);

  // Shrinking note.md from 12 bytes to 3 bytes frees 9 bytes.
  const shrunk = await app.inject({
    method: 'PUT',
    url,
    headers,
    payload: { ...draft, content: '你', expectedUpdatedAt: firstUpdatedAt },
  });
  assert.equal(shrunk.statusCode, 200, shrunk.body);
  const shrunkSize = (
    store.db
      .prepare('SELECT byte_size FROM reader_document_copies WHERE library_id=? AND path=?')
      .get(lib.id, 'note.md') as { byte_size: number }
  ).byte_size;
  assert.equal(shrunkSize, 3);

  // 10 bytes on second.md still exceeds limit (413), 9 bytes succeeds (200).
  const overSecond = await app.inject({
    method: 'PUT',
    url,
    headers,
    payload: {
      path: 'second.md',
      content: '0123456789',
      baseHash: digest('# second'),
      expectedUpdatedAt: null,
    },
  });
  assert.equal(overSecond.statusCode, 413, overSecond.body);

  const okSecond = await app.inject({
    method: 'PUT',
    url,
    headers,
    payload: {
      path: 'second.md',
      content: '123456789',
      baseHash: digest('# second'),
      expectedUpdatedAt: null,
    },
  });
  assert.equal(okSecond.statusCode, 200, okSecond.body);
  const secondUpdatedAt = okSecond.json().copy.updatedAt;

  // Deleting lib2 cascades to reader_document_copies and immediately frees its quota.
  const del = await app.inject({
    method: 'DELETE',
    url: `/api/libraries/${lib2.id}`,
    headers,
  });
  assert.equal(del.statusCode, 200, del.body);
  const cascadedCount = (
    store.db
      .prepare('SELECT count(*) AS count FROM reader_document_copies WHERE library_id=?')
      .get(lib2.id) as { count: number }
  ).count;
  assert.equal(cascadedCount, 0);

  // Now growing second.md well past the old remaining space succeeds.
  const afterDelete = await app.inject({
    method: 'PUT',
    url,
    headers,
    payload: {
      path: 'second.md',
      content: 'x'.repeat(1024),
      baseHash: digest('# second'),
      expectedUpdatedAt: secondUpdatedAt,
    },
  });
  assert.equal(afterDelete.statusCode, 200, afterDelete.body);
});
