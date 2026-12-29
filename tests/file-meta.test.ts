import test from 'node:test';
import assert from 'node:assert/strict';
import { Store, digest } from '../server/store';
import { buildApp as buildNodeApp } from '../server/app';
import { buildApp } from './helpers/backend';
import { ApiError } from '../server/paths';

test('Store.fileMeta returns metadata without content and preserves validation errors', async () => {
  const store = new Store(':memory:');
  try {
    const owner = await store.createUser('meta-owner', 'meta-owner-password');
    const other = await store.createUser('meta-other', 'meta-other-password');
    const library = store.createLibrary(owner.id, '元数据测试', 'notes');
    store.put(
      library.id,
      [
        { path: 'notes/\u00e9.md', bytes: Buffer.from('# Hello') },
        { path: 'assets/pic.png', bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]) },
        { path: 'notes/binary.md', bytes: Buffer.from([0, 1, 2, 3]) },
      ],
      [],
      0,
    );

    const textMeta = store.fileMeta(owner.id, library.id, 'notes/e\u0301.md');
    assert.deepEqual({ ...textMeta }, { is_text: 1, media_type: 'text/plain; charset=utf-8' });
    assert.equal('content' in textMeta, false);

    const binMeta = store.fileMeta(owner.id, library.id, 'assets/pic.png');
    assert.deepEqual({ ...binMeta }, { is_text: 0, media_type: 'image/png' });
    assert.equal('content' in binMeta, false);

    const full = store.file(owner.id, library.id, 'notes/\u00e9.md');
    assert.equal(Buffer.from(full.content).toString(), '# Hello');

    assert.throws(
      () => store.fileMeta(owner.id, library.id, 'notes/missing.md'),
      (err: unknown) =>
        err instanceof ApiError && err.statusCode === 404 && err.message === '文件不存在或尚未同步',
    );
    assert.throws(
      () => store.fileMeta(other.id, library.id, 'notes/\u00e9.md'),
      (err: unknown) =>
        err instanceof ApiError && err.statusCode === 404 && err.message === '找不到这个项目',
    );
    assert.throws(
      () => store.fileMeta(owner.id, 'no-such-lib', 'notes/\u00e9.md'),
      (err: unknown) =>
        err instanceof ApiError && err.statusCode === 404 && err.message === '找不到这个项目',
    );
    assert.throws(
      () => store.fileMeta(owner.id, library.id, '../secret.md'),
      (err: unknown) =>
        err instanceof ApiError && err.statusCode === 400 && err.message === '文件路径无效',
    );
    assert.throws(
      () =>
        store.annotations.put(owner.id, library.id, 'ann-bin', {
          path: 'assets/pic.png',
          line: 1,
          snippet: '',
          note: 'note',
          expectedUpdatedAt: null,
        }),
      (err: unknown) =>
        err instanceof ApiError &&
        err.statusCode === 400 &&
        err.message === '当前文件不支持文字批注',
    );
    assert.throws(
      () =>
        store.documentCopies.put(owner.id, library.id, {
          path: 'notes/binary.md',
          content: '# edited',
          baseHash: digest('unused'),
          expectedUpdatedAt: null,
        }),
      (err: unknown) =>
        err instanceof ApiError && err.statusCode === 400 && err.message === '这份文件不支持编辑',
    );
  } finally {
    store.db.close();
  }
});

test('Node write paths query only metadata columns and never select content from files', async () => {
  const store = new Store(':memory:');
  try {
    const owner = await store.createUser('spy-owner', 'spy-owner-password');
    const library = store.createLibrary(owner.id, 'SQL检测', 'notes');
    const payload = Buffer.from('# Hello metadata');
    const hash = digest(payload);
    store.put(library.id, [{ path: 'doc.md', bytes: payload }], [], 0);

    const preparedSql: string[] = [];
    const originalPrepare = store.db.prepare.bind(store.db);
    store.db.prepare = ((sql: string) => {
      preparedSql.push(sql);
      return originalPrepare(sql);
    }) as typeof store.db.prepare;

    const assertNoContentSelect = (label: string) => {
      const fileQueries = preparedSql.filter((sql) => /\bFROM\s+files\b/i.test(sql));
      assert.ok(fileQueries.length > 0, `${label} should query files table`);
      for (const sql of fileQueries) {
        assert.equal(
          /\bSELECT\s+\*/i.test(sql) || /\bcontent\b/i.test(sql),
          false,
          `${label} must not select content from files: ${sql}`,
        );
      }
      preparedSql.length = 0;
    };

    store.fileMeta(owner.id, library.id, 'doc.md');
    assertNoContentSelect('Store.fileMeta');

    store.annotations.put(owner.id, library.id, 'ann-1', {
      path: 'doc.md',
      line: 1,
      snippet: 'Hello',
      note: 'Metadata only check',
      expectedUpdatedAt: null,
    });
    assertNoContentSelect('AnnotationStore.put');

    store.documentCopies.put(owner.id, library.id, {
      path: 'doc.md',
      content: '# Updated',
      baseHash: hash,
      expectedUpdatedAt: null,
    });
    assertNoContentSelect('DocumentCopyStore.put');

    store.removeFile(owner.id, library.id, { path: 'doc.md', baseRevision: 1 });
    assertNoContentSelect('Store.removeFile');
  } finally {
    store.db.close();
  }
});

test('GET /api/libraries/:id/file still returns full file bytes on both Rust and Node servers', async (t) => {
  for (const factory of [buildApp, buildNodeApp]) {
    const instance = await factory({
      database: ':memory:',
      setupToken: 'file-bytes-test-token',
      rateLimit: false,
    });
    t.after(() => instance.app.close());
    const user = await instance.store.createUser('bytes-reader', 'bytes-reader-password');
    const headers = {
      cookie: `codesip_session=${instance.store.session(user.id)}`,
      origin: 'http://127.0.0.1:4318',
    };
    const library = instance.store.createLibrary(user.id, '读取验证', 'notes');
    const body = '# Full file bytes\nLine 2\n';
    instance.store.put(library.id, [{ path: 'readme.md', bytes: Buffer.from(body) }], [], 0);
    const res = await instance.app.inject({
      method: 'GET',
      url: `/api/libraries/${library.id}/file?path=readme.md`,
      headers,
    });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.body, body);
  }
});
