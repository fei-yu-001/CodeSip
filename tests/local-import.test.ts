import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { strToU8, zipSync } from 'fflate';
import type { Manifest } from '../shared/types';
import {
  cleanLocalPath,
  excludedLocalPath,
  localImportConflicts,
  mirrorRemovals,
  prepareLocalImport,
  MAX_LOCAL_FILE,
} from '../web/src/localImport';

const entry = (path: string) => ({
  path,
  hash: 'a'.repeat(64),
  size: 1,
  isText: true,
  mediaType: 'text/plain; charset=utf-8',
});

 test('local path validation matches the server normalization and traversal boundaries', () => {
  assert.equal(cleanLocalPath('e\u0301/笔记.md'), 'é/笔记.md');
  for (const path of ['', '../x', 'x//y', 'C:/x', 'x\\y', '/x', 'x/./y', 'x\0y'])
    assert.throws(() => cleanLocalPath(path), /文件路径无效/);
  assert.equal(excludedLocalPath('project/.env.local'), true);
  assert.equal(excludedLocalPath('project/.envbackup.md'), true);
  assert.equal(excludedLocalPath('project/.TRASH/old.md'), true);
  assert.equal(excludedLocalPath('project/environment.md'), false);
});

test('local ZIP import keeps directory paths, skips private files and classifies text/media', async () => {
  const archive = zipSync({
    'project/README.md': strToU8('# 本机阅读'),
    'project/src/main.ts': strToU8('export const answer = 42;'),
    'project/images/cover.png': new Uint8Array([137, 80, 78, 71]),
    'project/.env.local': strToU8('secret'),
    'project/node_modules/pkg/index.js': strToU8('ignored'),
  });
  const plan = await prepareLocalImport('demo.zip', archive, 'code', '课程');
  assert.deepEqual(plan.files.map((file) => file.path).sort(), [
    '课程/README.md',
    '课程/images/cover.png',
    '课程/src/main.ts',
  ]);
  const preserved = await prepareLocalImport('demo.zip', archive, 'code', '', true);
  assert.ok(preserved.files.every((file) => file.path.startsWith('project/')));
  assert.equal(plan.files.find((file) => file.path.endsWith('cover.png'))?.entry.mediaType, 'image/png');
  assert.equal(plan.files.find((file) => file.path.endsWith('main.ts'))?.entry.isText, true);
});

test('local import rejects unsafe ZIP paths, oversized archives and invalid text encodings', async () => {
  const unsafe = zipSync({ '../escape.ts': strToU8('no') });
  await assert.rejects(prepareLocalImport('unsafe.zip', unsafe, 'code'), /文件路径无效/);
  await assert.rejects(
    prepareLocalImport('bad.md', new Uint8Array([0xff, 0xfe]), 'notes'),
    /UTF-8/,
  );
});

test('streaming ZIP import stops expansion at the per-file limit', async () => {
  const bomb = zipSync({ 'large.ts': new Uint8Array(MAX_LOCAL_FILE + 1) });
  await assert.rejects(prepareLocalImport('bomb.zip', bomb, 'code'), /单文件 8 MB/);
});

test('single-file imports enforce the selected library kind and apply a validated directory', async () => {
  const plan = await prepareLocalImport('hello.rs', strToU8('fn main() {}'), 'code', 'src/例子');
  assert.equal(plan.name, 'hello');
  assert.equal(plan.files[0].path, 'src/例子/hello.rs');
  await assert.rejects(prepareLocalImport('main.rs', strToU8('fn main() {}'), 'notes'), /Markdown/);
  await assert.rejects(prepareLocalImport('a.md', strToU8('ok'), 'notes', '../escape'), /文件路径无效/);
});

test('local import previews conflicts and rejects file-directory collisions', () => {
  const plan = {
    kind: 'code' as const,
    name: 'project',
    files: [
      { path: 'src/main.ts', bytes: new Uint8Array(), entry: entry('src/main.ts') },
      { path: 'README.md', bytes: new Uint8Array(), entry: entry('README.md') },
    ],
  };
  const current: Manifest = {
    library: { id: 'local', name: 'project', kind: 'code', revision: 1, updatedAt: '', fileCount: 1, totalBytes: 1 },
    files: [entry('src/main.ts')],
  };
  assert.deepEqual(localImportConflicts(plan, current), ['src/main.ts']);
  assert.throws(
    () => localImportConflicts({ ...plan, files: [plan.files[0], { ...plan.files[1], path: 'src/main.ts/child.ts' }] }, current),
    /同名文件和文件夹/,
  );
});

function packageZip(
  files: Record<string, string>,
  overrides: { manifest?: Record<string, unknown>; entries?: Record<string, string> } = {},
) {
  const entries: Record<string, Uint8Array> = {};
  const manifestFiles = Object.entries(files).map(([path, text]) => {
    const bytes = strToU8(text);
    entries[path] = bytes;
    return {
      path,
      hash: createHash('sha256').update(bytes).digest('hex'),
      size: bytes.length,
    };
  });
  for (const [path, text] of Object.entries(overrides.entries || {}))
    entries[path] = strToU8(text);
  entries['.codesip/package.json'] = strToU8(
    JSON.stringify({
      format: 'codesip.offline-package',
      version: 1,
      name: '学习笔记',
      generatedAt: '2026-12-13T00:00:00.000Z',
      files: manifestFiles,
      ...(overrides.manifest || {}),
    }),
  );
  return zipSync(entries);
}

test('an offline package keeps its exact paths, name and verified hashes', async () => {
  const archive = packageZip({
    '学习/记录.md': '# 记录',
    '附件/图.png': 'png-bytes',
  });
  const plan = await prepareLocalImport('CodeSip离线包.zip', archive, 'notes');
  assert.equal(plan.name, '学习笔记');
  assert.deepEqual(plan.package, { name: '学习笔记', files: 2 });
  assert.deepEqual(plan.files.map((file) => file.path).sort(), ['学习/记录.md', '附件/图.png']);
  const nested = await prepareLocalImport('CodeSip离线包.zip', archive, 'notes', '手机');
  assert.deepEqual(
    nested.files.map((file) => file.path).sort(),
    ['手机/学习/记录.md', '手机/附件/图.png'],
  );
});

test('the package manifest does not consume one of the 4000 library file slots', async () => {
  const files = Object.fromEntries(Array.from({ length: 4000 }, (_, i) => [i + '.md', 'x']));
  const plan = await prepareLocalImport('full.zip', packageZip(files), 'notes');
  assert.equal(plan.files.length, 4000);
});

test('a nested mirror can replace a folder with a file and keeps sibling directories', async () => {
  const plan = await prepareLocalImport('notes.zip', packageZip({ 'a.md': 'new' }), 'notes', 'A');
  const current: Manifest = {
    library: { id: 'a', name: 'A', kind: 'notes', revision: 1, updatedAt: '', fileCount: 3, totalBytes: 3 },
    files: [entry('A/a.md/b.md'), entry('AB/c.md'), entry('d.md')],
  };
  assert.deepEqual(mirrorRemovals(plan, current).map((file) => file.path), ['A/a.md/b.md']);
  assert.deepEqual(localImportConflicts(plan, current, true), []);
  assert.throws(() => localImportConflicts(plan, current, false), /同名文件和文件夹/);
});

test('an offline package refuses mismatched contents and broken manifests', async () => {
  await assert.rejects(
    prepareLocalImport(
      'tampered.zip',
      packageZip({ 'a.md': '# a' }, { entries: { 'a.md': '# changed' } }),
      'notes',
    ),
    /校验失败/,
  );
  await assert.rejects(
    prepareLocalImport(
      'extra.zip',
      packageZip({ 'a.md': '# a' }, { entries: { 'b.md': '# b' } }),
      'notes',
    ),
    /与清单不一致/,
  );
  await assert.rejects(
    prepareLocalImport(
      'version.zip',
      packageZip({ 'a.md': '# a' }, { manifest: { version: 99 } }),
      'notes',
    ),
    /不支持的离线包版本/,
  );
  await assert.rejects(
    prepareLocalImport(
      'format.zip',
      packageZip({ 'a.md': '# a' }, { manifest: { format: 'other' } }),
      'notes',
    ),
    /不支持的离线包版本/,
  );
});
