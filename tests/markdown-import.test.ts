import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from './helpers/backend';
import { readImport } from '../server/import';
import { MAX_TEXT } from '../server/paths';
import { zipSync, strToU8 } from 'fflate';

const origin = 'http://127.0.0.1:4318';
async function fixture() {
  const { app, store } = await buildApp({
    database: ':memory:',
    setupToken: 'markdown-import-test-key',
    rateLimit: false,
  });
  const setup = await app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    headers: { origin },
    payload: {
      username: 'reader',
      password: 'markdown-test-password',
      setupToken: 'markdown-import-test-key',
    },
  });
  assert.equal(setup.statusCode, 200, setup.body);
  const headers = { origin, cookie: setup.cookies[0].name + '=' + setup.cookies[0].value };
  const upload = (filename: string, bytes: Buffer, query = '', auth = headers) => {
    const boundary = 'codesip-markdown-test-boundary';
    return app.inject({
      method: 'POST',
      url: `/api/import?kind=notes${query}`,
      headers: { ...auth, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
        ),
        bytes,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]),
    });
  };
  return { app, store, headers, user: setup.json().user, upload };
}

test('direct Markdown import preserves original bytes, Unicode filename and read-only response policy', async (t) => {
  const { app, store, user, headers, upload } = await fixture();
  t.after(() => app.close());
  const bytes = Buffer.from(
    '\ufeff---\r\ntitle: 复习\r\n---\r\n# 学习笔记\r\n\r\n<script>alert(1)</script>\r\n',
  );
  const response = await upload('复习.MD', bytes);
  assert.equal(response.statusCode, 200, response.body);
  const library = response.json().library;
  assert.equal(library.name, '复习');
  assert.equal(library.kind, 'notes');
  const manifest = store.manifest(user.id, library.id);
  assert.equal(manifest.files.length, 1);
  assert.equal(manifest.files[0].path, '复习.MD');
  assert.equal(manifest.files[0].isText, true);
  const file = await app.inject({
    url: `/api/libraries/${library.id}/file?path=${encodeURIComponent('复习.MD')}`,
    headers,
  });
  assert.equal(file.statusCode, 200);
  assert.deepEqual(file.rawPayload, bytes);
  assert.match(String(file.headers['content-security-policy']), /sandbox/);
  const empty = await upload('空白.md', Buffer.alloc(0));
  assert.equal(empty.statusCode, 200, empty.body);
});

test('Markdown upserts retain sibling files, annotations and personal copies; stale and foreign imports are rejected', async (t) => {
  const { app, store, user, headers, upload } = await fixture();
  t.after(() => app.close());
  const first = await upload(
    'study.zip',
    Buffer.from(
      zipSync({
        'note.md': strToU8('# Old'),
        'keep.md': strToU8('# Keep'),
      }),
    ),
  );
  assert.equal(first.statusCode, 200, first.body);
  const library = first.json().library;
  const base = `/libraries/${library.id}`;
  const hash = store
    .manifest(user.id, library.id)
    .files.find((file) => file.path === 'note.md')!.hash;
  const annotation = await app.inject({
    method: 'PUT',
    url: `/api${base}/annotations/reading-note`,
    headers,
    payload: {
      path: 'note.md',
      line: 1,
      snippet: 'Old',
      note: 'Keep this annotation',
      expectedUpdatedAt: null,
    },
  });
  assert.equal(annotation.statusCode, 200, annotation.body);
  const copy = await app.inject({
    method: 'PUT',
    url: `/api${base}/document-copy`,
    headers,
    payload: { path: 'note.md', content: '# My notes', baseHash: hash, expectedUpdatedAt: null },
  });
  assert.equal(copy.statusCode, 200, copy.body);
  const target = `&libraryId=${library.id}&baseRevision=${library.revision}`;
  const update = await upload('note.md', Buffer.from('# New'), target);
  assert.equal(update.statusCode, 200, update.body);
  assert.equal(update.json().library.id, library.id);
  assert.deepEqual(
    store.manifest(user.id, library.id).files.map((file) => file.path),
    ['keep.md', 'note.md'],
  );
  assert.equal(
    (await app.inject({ url: `/api${base}/file?path=keep.md`, headers })).body,
    '# Keep',
  );
  assert.equal(
    (await app.inject({ url: `/api${base}/annotations?path=note.md`, headers })).json()
      .annotations[0].note,
    'Keep this annotation',
  );
  assert.equal(
    (await app.inject({ url: `/api${base}/document-copy?path=note.md`, headers })).json().copy
      .content,
    '# My notes',
  );
  const stale = await upload('note.md', Buffer.from('# Stale'), target);
  assert.equal(stale.statusCode, 409);
  assert.equal((await app.inject({ url: `/api${base}/file?path=note.md`, headers })).body, '# New');
  const append = await upload(
    'added.md',
    Buffer.from('# Added'),
    `&libraryId=${library.id}&baseRevision=${update.json().library.revision}`,
  );
  assert.equal(append.statusCode, 200, append.body);
  assert.equal(append.json().library.fileCount, 3);
  const other = await store.createUser('other', 'other-test-password');
  const hidden = store.createLibrary(other.id, 'Other', 'notes');
  const foreign = await upload(
    'note.md',
    Buffer.from('# Foreign'),
    `&libraryId=${hidden.id}&baseRevision=0`,
  );
  assert.equal(foreign.statusCode, 404);
  const token = store.issueToken(user.id, library.id);
  const forbidden = await upload('note.md', Buffer.from('# No'), target, {
    authorization: `Bearer ${token}`,
  } as unknown as typeof headers);
  assert.equal(forbidden.statusCode, 403);
});

test('invalid, binary and oversized Markdown uploads leave the existing library intact', async (t) => {
  const { app, store, user, upload } = await fixture();
  t.after(() => app.close());
  const first = await upload('note.md', Buffer.from('# Original'));
  assert.equal(first.statusCode, 200);
  const library = first.json().library;
  const query = `&libraryId=${library.id}&baseRevision=${library.revision}`;
  for (const [name, bytes, status] of [
    ['script.html', Buffer.from('<script/>'), 400],
    ['bad.md', Buffer.from([0xff, 0xfe, 0x61]), 400],
    ['bad.md', Buffer.from('a\0b'), 400],
    ['big.md', Buffer.alloc(MAX_TEXT + 1, 65), 413],
  ] as const) {
    const response = await upload(name, bytes, query);
    assert.equal(response.statusCode, status, response.body);
    assert.equal(store.library(user.id, library.id).revision, library.revision);
    assert.equal(store.library(user.id, library.id).fileCount, 1);
  }
  for (const name of ['../escape.md', '/escape.md', 'dir/note.md', '.env.md'])
    await assert.rejects(readImport(name, Buffer.from('# Test')));
});
