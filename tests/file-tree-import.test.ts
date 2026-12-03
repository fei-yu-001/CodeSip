import test from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'fflate';
import { buildApp } from './helpers/backend';
const origin = 'http://127.0.0.1:4318';
const zip = (files: Record<string, string>) =>
  Buffer.from(
    zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, strToU8(text)]))),
  );
async function fixture() {
  const { app, store } = await buildApp({
    database: ':memory:',
    setupToken: 'file-tree-import-fixture-key',
    rateLimit: false,
  });
  const setup = await app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    headers: { origin },
    payload: {
      username: 'reader',
      password: 'file-tree-import-password',
      setupToken: 'file-tree-import-fixture-key',
    },
  });
  assert.equal(setup.statusCode, 200, setup.body);
  const user = setup.json().user;
  const headers: Record<string, string> = {
    origin,
    cookie: setup.cookies[0].name + '=' + setup.cookies[0].value,
  };
  const upload = (
    filename: string,
    bytes: Buffer,
    query: Record<string, string | number> = {},
    auth = headers,
  ) => {
    const boundary = 'codesip-tree-import-boundary';
    return app.inject({
      method: 'POST',
      url:
        '/api/import/tree?' +
        new URLSearchParams({
          kind: 'notes',
          mode: 'merge',
          ...Object.fromEntries(Object.entries(query).map(([key, value]) => [key, String(value)])),
        }),
      headers: { ...auth, 'content-type': 'multipart/form-data; boundary=' + boundary },
      payload: Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
        ),
        bytes,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]),
    });
  };
  const first = await upload(
    'existing.zip',
    zip({ 'Keep.md': '# Keep', '学习/英语/old.md': '# Old' }),
  );
  assert.equal(first.statusCode, 200, first.body);
  const library = first.json().library;
  const target = { libraryId: library.id, baseRevision: library.revision };
  return { app, store, user, headers, upload, library, target };
}

test('tree import preserves ZIP folders, exact document bytes and sibling files in the same library', async (t) => {
  const f = await fixture();
  t.after(() => f.app.close());
  const bytes = Buffer.from('\ufeff# 笔记\r\n正文\r\n');
  const imported = await f.upload('新笔记.markdown', bytes, {
    ...f.target,
    directory: '学习/英语',
  });
  assert.equal(imported.statusCode, 200, imported.body);
  assert.equal(imported.json().library.id, f.library.id);
  assert.deepEqual(
    f.store
      .manifest(f.user.id, f.library.id)
      .files.map((file) => file.path)
      .sort(),
    ['Keep.md', '学习/英语/old.md', '学习/英语/新笔记.markdown'].sort(),
  );
  assert.deepEqual(
    Buffer.from(f.store.file(f.user.id, f.library.id, '学习/英语/新笔记.markdown').content),
    bytes,
  );
  const archive = await f.upload('新资料.zip', zip({ '第1章/练习.txt': 'Practice' }), {
    ...f.target,
    baseRevision: imported.json().library.revision,
    directory: '学习/英语',
  });
  assert.equal(archive.statusCode, 200, archive.body);
  assert.equal(
    Buffer.from(
      f.store.file(f.user.id, f.library.id, '学习/英语/第1章/练习.txt').content,
    ).toString(),
    'Practice',
  );
  assert.equal(f.store.libraries(f.user.id).length, 1);
});

test('preview is read-only; collisions require a choice; skip is a no-op and overwrite retains editing copies', async (t) => {
  const f = await fixture();
  t.after(() => f.app.close());
  const base = `/api/libraries/${f.library.id}`;
  const original = f.store
    .manifest(f.user.id, f.library.id)
    .files.find((file) => file.path === 'Keep.md')!;
  const copy = await f.app.inject({
    method: 'PUT',
    url: base + '/document-copy',
    headers: f.headers,
    payload: {
      path: 'Keep.md',
      baseHash: original.hash,
      content: '# My draft',
      expectedUpdatedAt: null,
    },
  });
  assert.equal(copy.statusCode, 200, copy.body);
  const preview = await f.upload('Keep.md', Buffer.from('# New'), { ...f.target, preview: '1' });
  assert.equal(preview.statusCode, 200, preview.body);
  assert.deepEqual(preview.json(), {
    revision: f.library.revision,
    paths: ['Keep.md'],
    conflicts: ['Keep.md'],
  });
  assert.equal(f.store.library(f.user.id, f.library.id).revision, f.library.revision);
  assert.equal(
    Buffer.from(f.store.file(f.user.id, f.library.id, 'Keep.md').content).toString(),
    '# Keep',
  );
  const refused = await f.upload('Keep.md', Buffer.from('# New'), f.target);
  assert.equal(refused.statusCode, 409);
  const skip = await f.upload('Keep.md', Buffer.from('# New'), { ...f.target, conflicts: 'skip' });
  assert.equal(skip.statusCode, 200, skip.body);
  assert.equal(skip.json().imported, 0);
  assert.equal(skip.json().skipped, 1);
  assert.equal(skip.json().library.revision, f.library.revision);
  const overwrite = await f.upload('Keep.md', Buffer.from('# New'), {
    ...f.target,
    conflicts: 'overwrite',
  });
  assert.equal(overwrite.statusCode, 200, overwrite.body);
  assert.equal(overwrite.json().library.fileCount, 2);
  assert.equal(
    Buffer.from(f.store.file(f.user.id, f.library.id, 'Keep.md').content).toString(),
    '# New',
  );
  const retained = await f.app.inject({
    url: base + '/document-copy?path=Keep.md',
    headers: f.headers,
  });
  assert.equal(retained.json().copy.content, '# My draft');
  const newPreview = await f.upload('新建.txt', Buffer.from('text'), { preview: '1' });
  assert.equal(newPreview.statusCode, 200, newPreview.body);
  assert.equal(f.store.libraries(f.user.id).length, 1);
});

test('ZIP skip merges non-conflicting paths and a stale preview cannot overwrite a later change', async (t) => {
  const f = await fixture();
  t.after(() => f.app.close());
  const incoming = zip({ 'Keep.md': '# Stale', 'other.md': '# Added' });
  const preview = await f.upload('add.zip', incoming, { ...f.target, preview: '1' });
  assert.equal(preview.statusCode, 200, preview.body);
  const next = await f.upload('Keep.md', Buffer.from('# Another device'), {
    ...f.target,
    conflicts: 'overwrite',
  });
  assert.equal(next.statusCode, 200, next.body);
  const stale = await f.upload('add.zip', incoming, { ...f.target, conflicts: 'overwrite' });
  assert.equal(stale.statusCode, 409);
  assert.equal(f.store.library(f.user.id, f.library.id).fileCount, 2);
  const skip = await f.upload('add.zip', incoming, {
    ...f.target,
    baseRevision: next.json().library.revision,
    conflicts: 'skip',
  });
  assert.equal(skip.statusCode, 200, skip.body);
  assert.equal(skip.json().library.fileCount, 3);
  assert.equal(skip.json().imported, 1);
  assert.equal(skip.json().skipped, 1);
  assert.equal(
    Buffer.from(f.store.file(f.user.id, f.library.id, 'Keep.md').content).toString(),
    '# Another device',
  );
});

test('unsafe directories and file/directory collisions reject atomically, including incoming ZIP conflicts', async (t) => {
  const f = await fixture();
  t.after(() => f.app.close());
  for (const directory of [
    '../escape',
    '/absolute',
    'C:/drive',
    'one//two',
    'a/./b',
    'a\\b',
    '.git',
    'new/.env',
    'new/node_modules',
    'Keep.md',
  ]) {
    const response = await f.upload('a.md', Buffer.from('text'), { ...f.target, directory });
    assert.equal(response.statusCode, 400, directory + ': ' + response.body);
  }
  for (const files of [{ 学习: 'file' }, { folder: 'file', 'folder/a.md': 'child' }] as Record<
    string,
    string
  >[]) {
    const response = await f.upload('bad.zip', zip(files), f.target);
    assert.equal(response.statusCode, 400, response.body);
  }
  for (const mode of ['replace', 'unknown']) {
    assert.equal(
      (await f.upload('a.md', Buffer.from('text'), { ...f.target, mode })).statusCode,
      400,
    );
  }
  const unknown = await f.upload('a.md', Buffer.from('text'), { ...f.target, conflicts: 'guess' });
  assert.equal(unknown.statusCode, 400);
  assert.equal(f.store.library(f.user.id, f.library.id).revision, f.library.revision);
  assert.equal(f.store.library(f.user.id, f.library.id).fileCount, 2);
});

test('tree preview and apply enforce account ownership, origin and sync-token scope', async (t) => {
  const f = await fixture();
  t.after(() => f.app.close());
  const other = await f.store.createUser('other', 'other-tree-test-password');
  const library = f.store.createLibrary(other.id, 'Other', 'notes');
  const token = f.store.issueToken(f.user.id, f.library.id);
  for (const preview of ['', '1']) {
    const foreign = await f.upload('a.md', Buffer.from('text'), {
      libraryId: library.id,
      baseRevision: 0,
      preview,
    });
    assert.equal(foreign.statusCode, 404);
    const forbidden = await f.upload(
      'a.md',
      Buffer.from('text'),
      { ...f.target, preview },
      { authorization: `Bearer ${token}` },
    );
    assert.equal(forbidden.statusCode, 403);
    const csrf = await f.upload(
      'a.md',
      Buffer.from('text'),
      { ...f.target, preview },
      { ...f.headers, origin: 'https://not-codesip.example' },
    );
    assert.equal(csrf.statusCode, 403);
  }
  assert.equal(f.store.library(f.user.id, f.library.id).revision, f.library.revision);
});

test('merged file count is enforced and failure preserves all previous files', async (t) => {
  const f = await fixture();
  t.after(() => f.app.close());
  f.store.put(
    f.library.id,
    Array.from({ length: 3998 }, (_, index) => ({
      path: `bulk/${index}.txt`,
      bytes: Buffer.from('x'),
    })),
    [],
    f.library.revision,
  );
  const revision = f.store.library(f.user.id, f.library.id).revision;
  for (const preview of ['1', '']) {
    const response = await f.upload('extra.md', Buffer.from('over quota'), {
      ...f.target,
      baseRevision: revision,
      preview,
    });
    assert.equal(response.statusCode, 413, response.body);
    assert.equal(f.store.library(f.user.id, f.library.id).revision, revision);
    assert.equal(f.store.library(f.user.id, f.library.id).fileCount, 4000);
  }
});
