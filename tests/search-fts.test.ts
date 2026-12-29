import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { Store } from '../server/store';
import { buildApp } from './helpers/backend';

const origin = 'http://127.0.0.1:4318';

test('Node Store uses FTS5 trigram index, short-query index, and handles special chars, CJK, binary exclusion and limits', async () => {
  const store = new Store(':memory:');
  try {
    const user = await store.createUser('searcher', 'strong-search-password');
    const lib1 = store.createLibrary(user.id, 'Primary', 'notes');
    const lib2 = store.createLibrary(user.id, 'Secondary', 'notes');

    store.put(
      lib1.id,
      [
        {
          path: 'notes/both-needle.md',
          bytes: Buffer.from('first line\nBody Needle match\n'),
        },
        {
          path: 'notes/path-only-needle.md',
          bytes: Buffer.from('ordinary body without keyword\n'),
        },
        {
          path: 'notes/special.md',
          bytes: Buffer.from('say "quoted" foo-bar key:val a OR b star* (paren) 读懂函数 ÜBER\n'),
        },
        {
          path: 'assets/pic.png',
          bytes: Buffer.from([137, 80, 78, 71, 0, 1, ...Buffer.from('needle')]),
        },
      ],
      [],
      0,
    );
    store.put(
      lib2.id,
      [{ path: 'notes/other.md', bytes: Buffer.from('Needle in another library\n') }],
      [],
      0,
    );

    // Binary file must not be indexed in files_fts
    const ftsCount = (
      store.db
        .prepare('SELECT count(*) n FROM files_fts WHERE library_id=?')
        .get(lib1.id) as { n: number }
    ).n;
    assert.equal(ftsCount, 3);

    // Body-before-path precedence and path-only fallback
    const needleHits = store.search(user.id, lib1.id, 'needle');
    assert.equal(needleHits.length, 2);
    const bodyHit = needleHits.find((item) => item.path === 'notes/both-needle.md');
    assert.deepEqual(bodyHit, {
      path: 'notes/both-needle.md',
      line: 2,
      snippet: 'Body Needle match',
    });
    const pathHit = needleHits.find((item) => item.path === 'notes/path-only-needle.md');
    assert.deepEqual(pathHit, {
      path: 'notes/path-only-needle.md',
      line: 1,
      snippet: 'notes/path-only-needle.md',
    });

    // FTS5 operator characters, CJK >= 3 chars, and Unicode case folding
    for (const term of [
      '"quoted"',
      'foo-bar',
      'key:val',
      'a OR b',
      'star*',
      '(paren)',
      '读懂函数',
      'über',
      'ÜBER',
    ]) {
      const hits = store.search(user.id, lib1.id, term);
      assert.equal(hits.length, 1, `expected match for ${term}`);
      assert.equal(hits[0].path, 'notes/special.md');
    }

    // 1-char and 2-char fallback (including 2-char CJK)
    assert.equal(store.search(user.id, lib1.id, '函数').length, 1);
    assert.equal(store.search(user.id, lib1.id, '*').length, 1);

    // EXPLAIN QUERY PLAN checks
    const ftsPlan = store.db
      .prepare(
        'EXPLAIN QUERY PLAN SELECT path,content FROM files_fts WHERE files_fts MATCH ? AND library_id=?',
      )
      .all('"needle"', lib1.id) as Array<{ detail: string }>;
    assert.ok(
      ftsPlan.some((row) => row.detail.includes('files_fts')),
      `expected files_fts in plan: ${JSON.stringify(ftsPlan)}`,
    );

    const shortPlan = store.db
      .prepare(
        'EXPLAIN QUERY PLAN SELECT path,content FROM files WHERE library_id=? AND is_text=1 AND (instr(lower(path),?)>0 OR instr(lower(CAST(content AS TEXT)),?)>0)',
      )
      .all(lib1.id, 'ab', 'ab') as Array<{ detail: string }>;
    assert.ok(
      shortPlan.some((row) => row.detail.includes('files_library_text_path')),
      `expected files_library_text_path in plan: ${JSON.stringify(shortPlan)}`,
    );

    // 60-result cap
    const many = Array.from({ length: 75 }, (_, i) => ({
      path: `batch/file-${String(i).padStart(3, '0')}.md`,
      bytes: Buffer.from(`common_cap_token line ${i}\n`),
    }));
    store.put(lib1.id, many, [], 1);
    assert.equal(store.search(user.id, lib1.id, 'common_cap_token').length, 60);

    // Regression check: deleting from files_fts makes >= 3-char search return 0
    store.db.exec('DELETE FROM files_fts');
    assert.equal(store.search(user.id, lib1.id, 'needle').length, 0);
  } finally {
    store.db.close();
  }
});

test('Node Store keeps files_fts synchronized across updates, deletes, library deletion, and idempotent legacy backfill', async (t) => {
  const root = path.resolve('.local');
  mkdirSync(root, { recursive: true });
  const tempDir = mkdtempSync(path.join(root, 'node-fts-backfill-'));
  const dbPath = path.join(tempDir, 'legacy.sqlite');
  t.after(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  // Create a legacy database without files_fts or files_library_text_path
  const legacy = new DatabaseSync(dbPath);
  legacy.exec(`
    CREATE TABLE users(id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password TEXT NOT NULL);
    CREATE TABLE sessions(hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
    CREATE TABLE libraries(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),name TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('code','notes')),revision INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL);
    CREATE TABLE files(library_id TEXT NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,path TEXT NOT NULL,hash TEXT NOT NULL,size INTEGER NOT NULL,is_text INTEGER NOT NULL,media_type TEXT NOT NULL,content BLOB NOT NULL,PRIMARY KEY(library_id,path));
    CREATE TABLE tokens(id TEXT PRIMARY KEY,hash TEXT UNIQUE NOT NULL,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,library_id TEXT NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,created_at TEXT NOT NULL);
    INSERT INTO users VALUES('u1','legacy_user','unused');
    INSERT INTO libraries VALUES('lib-legacy','u1','Legacy','notes',0,'now');
  `);
  legacy
    .prepare('INSERT INTO files VALUES(?,?,?,?,?,?,?)')
    .run('lib-legacy', 'old.md', 'h1', 15, 1, 'text/plain', Buffer.from('legacy haystack'));
  legacy
    .prepare('INSERT INTO files VALUES(?,?,?,?,?,?,?)')
    .run('lib-legacy', 'img.png', 'h2', 6, 0, 'image/png', Buffer.from([137, 80, 78, 71, 0, 1]));
  legacy.close();

  // First startup backfills text files only; second startup is idempotent
  for (let run = 0; run < 2; run++) {
    const store = new Store(dbPath);
    try {
      const ftsCount = (store.db.prepare('SELECT count(*) n FROM files_fts').get() as { n: number })
        .n;
      assert.equal(ftsCount, 1);
      const hits = store.search('u1', 'lib-legacy', 'haystack');
      assert.equal(hits.length, 1);
      assert.equal(hits[0].path, 'old.md');
    } finally {
      store.db.close();
    }
  }

  // Verify update, removeFile, and deleteLibrary keep files_fts in sync
  const store = new Store(dbPath);
  try {
    store.put(
      'lib-legacy',
      [{ path: 'old.md', bytes: Buffer.from('replaced_token_xyz\n') }],
      [],
      0,
    );
    assert.equal(store.search('u1', 'lib-legacy', 'haystack').length, 0);
    assert.equal(store.search('u1', 'lib-legacy', 'replaced_token_xyz').length, 1);

    store.removeFile('u1', 'lib-legacy', { path: 'old.md', baseRevision: 1 });
    assert.equal(store.search('u1', 'lib-legacy', 'replaced_token_xyz').length, 0);
    assert.equal(
      (store.db.prepare('SELECT count(*) n FROM files_fts').get() as { n: number }).n,
      0,
    );

    store.put(
      'lib-legacy',
      [{ path: 'ephemeral.md', bytes: Buffer.from('library_delete_token\n') }],
      [],
      2,
    );
    assert.equal(store.search('u1', 'lib-legacy', 'library_delete_token').length, 1);

    store.deleteLibrary('u1', 'lib-legacy');
    assert.equal(
      (store.db.prepare('SELECT count(*) n FROM files_fts').get() as { n: number }).n,
      0,
    );
  } finally {
    store.db.close();
  }
});

test('HTTP /api/libraries/:id/search stays synchronized across sync, delete file, and delete library', async (t) => {
  const { app, store } = await buildApp({
    database: ':memory:',
    setupToken: 'test-fts-setup-token-16',
    rateLimit: false,
  });
  t.after(() => app.close());
  await app.ready();

  const setup = await app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    headers: { origin },
    payload: {
      username: 'fts_reader',
      password: 'strong-fts-password',
      setupToken: 'test-fts-setup-token-16',
    },
  });
  assert.equal(setup.statusCode, 200, setup.body);
  const headers = {
    origin,
    cookie: `${setup.cookies[0].name}=${setup.cookies[0].value}`,
  };

  const lib = (
    await app.inject({
      method: 'POST',
      url: '/api/libraries',
      headers,
      payload: { name: 'FTS Library', kind: 'notes' },
    })
  ).json().library;

  const syncRes = await app.inject({
    method: 'POST',
    url: `/api/libraries/${lib.id}/sync`,
    headers,
    payload: {
      baseRevision: 0,
      upserts: [
        {
          path: 'docs/alpha.md',
          content: Buffer.from('line1\nfind "foo-bar:baz" and 读懂函数\n').toString('base64'),
        },
        {
          path: 'docs/beta.md',
          content: Buffer.from('removable_token_123\n').toString('base64'),
        },
      ],
      deleted: [],
    },
  });
  assert.equal(syncRes.statusCode, 200, syncRes.body);

  for (const [term, expectedPath, expectedLine] of [
    ['"foo-bar:baz"', 'docs/alpha.md', 2],
    ['读懂函数', 'docs/alpha.md', 2],
    ['函数', 'docs/alpha.md', 2],
    ['removable_token_123', 'docs/beta.md', 1],
  ] as const) {
    const res = await app.inject({
      url: `/api/libraries/${lib.id}/search?q=${encodeURIComponent(term)}`,
      headers,
    });
    assert.equal(res.statusCode, 200, res.body);
    const items = res.json().results;
    assert.equal(items.length, 1, `expected 1 hit for ${term}`);
    assert.equal(items[0].path, expectedPath);
    assert.equal(items[0].line, expectedLine);
  }

  // Delete single file via HTTP
  const delFile = await app.inject({
    method: 'DELETE',
    url: `/api/libraries/${lib.id}/file`,
    headers,
    payload: { path: 'docs/beta.md', baseRevision: 1 },
  });
  assert.equal(delFile.statusCode, 200, delFile.body);
  const afterDel = await app.inject({
    url: `/api/libraries/${lib.id}/search?q=removable_token_123`,
    headers,
  });
  assert.equal(afterDel.json().results.length, 0);

  // Delete library via HTTP and confirm files_fts is cleaned up
  const delLib = await app.inject({
    method: 'DELETE',
    url: `/api/libraries/${lib.id}`,
    headers,
  });
  assert.equal(delLib.statusCode, 200, delLib.body);
  const remainingFts = (
    store.db
      .prepare('SELECT count(*) n FROM files_fts WHERE library_id=?')
      .get(lib.id) as { n: number }
  ).n;
  assert.equal(remainingFts, 0);
});
