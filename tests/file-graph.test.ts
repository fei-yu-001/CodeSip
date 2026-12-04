import test from 'node:test';
import assert from 'node:assert/strict';
import {
  directoryEntries,
  extractFileLinks,
  nextGraphBatch,
  GRAPH_BATCH_BYTES,
  GRAPH_LINK_LIMIT,
} from '../web/src/fileGraphModel';
import {
  updateCheckDue,
  UPDATE_CHECK_INTERVAL,
  UPDATE_RETRY_INTERVAL,
} from '../web/src/updateSchedule';
const entry = (path: string, size = 100, isText = true) => ({
  path,
  size,
  isText,
  hash: 'fixture',
  mediaType: 'text/plain',
});
const targets = (file: string, source: string, paths: string[]) =>
  extractFileLinks(file, source, [file, ...paths])
    .map((link) => link.to)
    .sort();

test('directory graph includes only immediate children, with nested counts and literal paths', () => {
  assert.deepEqual(
    directoryEntries(['README.md', 'src/a.ts', 'src/deep/b.ts', 'src2/c.ts'].map((p) => entry(p))),
    [
      { path: 'src', name: 'src', directory: true, count: 2 },
      { path: 'src2', name: 'src2', directory: true, count: 1 },
      { path: 'README.md', name: 'README.md', directory: false, count: 1 },
    ],
  );
  assert.deepEqual(
    directoryEntries(
      ['src/a.ts', 'src2/b.ts'].map((p) => entry(p)),
      'src',
    ).map((n) => n.path),
    ['src/a.ts'],
  );
});
test('markdown resolves local links, definitions, wiki links and encoded paths without code examples', () => {
  const source = [
    '[guide](../docs/guide.md#heading)',
    '[logo][asset]',
    '[asset]: ../images/logo.png',
    '[[notes/课 堂|课堂]]',
    '[encoded](../notes/%E8%AF%BE%20%E5%A0%82.md)',
    '`[ignored](../secret.md)`',
    '```md',
    '[[secret]]',
    '```',
    '---',
    '[web](https://example.com/secret.md)',
    '[escape](../../secret.md)',
    '[drive](C:/secret.md)',
  ].join('\n\n');
  assert.deepEqual(
    targets('src/README.md', source, [
      'docs/guide.md',
      'images/logo.png',
      'notes/课 堂.md',
      'secret.md',
    ]),
    ['docs/guide.md', 'images/logo.png', 'notes/课 堂.md'],
  );
});
test('ambiguous wiki basenames and ambiguous module extensions are never guessed', () => {
  assert.deepEqual(targets('README.md', '[[guide]]', ['a/guide.md', 'b/guide.md']), []);
  assert.deepEqual(targets('main.ts', 'import "./helper";', ['helper.ts', 'helper.js']), []);
});
test('JS syntax identifies imports, exports, require and dynamic imports without comments or strings', () => {
  const source = `import { x } from './a.js'; export * from './b'; const c = require('./c'); import('./d'); // import './fake';
const example = "import './fake'"; const regex = /import(\\".\\/fake\\")/; obj.require('./fake'); require('./fake' + suffix); import(alias);`;
  assert.deepEqual(
    targets('src/main.ts', source, [
      'src/a.ts',
      'src/b/index.ts',
      'src/c.js',
      'src/d.ts',
      'src/fake.ts',
    ]),
    ['src/a.ts', 'src/b/index.ts', 'src/c.js', 'src/d.ts'],
  );
});
test('TSX and explicit assets resolve, aliases and external dependencies do not', () => {
  assert.deepEqual(
    targets(
      'src/main.tsx',
      `import type { A } from './a'; import './theme.css'; import React from 'react'; import B from '@/B'; const v = <div>import './fake'</div>;`,
      ['src/a.ts', 'src/theme.css', 'src/fake.ts', 'react', '@/B'],
    ),
    ['src/a.ts', 'src/theme.css'],
  );
});
test('Java imports match an unambiguous class path, ignoring commented imports and wildcards', () => {
  assert.deepEqual(
    targets(
      'src/main/java/app/Main.java',
      'import app.service.UserService;\nimport static app.util.Text.trim;\nimport app.other.*;\n/* import app.Fake; */',
      [
        'src/main/java/app/service/UserService.java',
        'src/main/java/app/util/Text.java',
        'src/main/java/app/Fake.java',
      ],
    ),
    ['src/main/java/app/service/UserService.java', 'src/main/java/app/util/Text.java'],
  );
  assert.deepEqual(
    targets('Main.java', 'import app.Service;', ['a/app/Service.java', 'b/app/Service.java']),
    [],
  );
});
test('scan budget excludes binary, unsupported, oversized and already visited files', () => {
  const files = [
    entry('image.ts', 2, false),
    entry('big.ts', 129 * 1024),
    entry('unknown.bin'),
    ...Array.from({ length: 40 }, (_, i) => entry(`${i}.ts`, 128 * 1024)),
  ];
  const batch = nextGraphBatch(files, new Set(['0.ts']));
  assert.equal(batch.length, 16);
  assert.equal(batch[0].path, '1.ts');
  assert.ok(batch.reduce((sum, file) => sum + file.size, 0) <= GRAPH_BATCH_BYTES);
  assert.equal(
    nextGraphBatch(
      Array.from({ length: 80 }, (_, i) => entry(`${i}.md`)),
      new Set(),
    ).length,
    24,
  );
});
test('deduplicates self links and bounds unusually dense documents', () => {
  const paths = Array.from({ length: 300 }, (_, i) => `${i}.md`);
  assert.equal(
    extractFileLinks('README.md', paths.map((path) => `[link](${path})`).join('\n'), paths).length,
    GRAPH_LINK_LIMIT,
  );
  assert.deepEqual(targets('README.md', '[self](README.md) [a](a.md) [again](a.md)', ['a.md']), [
    'a.md',
  ]);
});
test('update cooldown survives reopen, retries failures sooner, tolerates invalid or future clocks', () => {
  const now = 10 * UPDATE_CHECK_INTERVAL;
  assert.equal(updateCheckDue({ at: now }, now), false);
  assert.equal(updateCheckDue({ at: now - UPDATE_CHECK_INTERVAL + 1 }, now), false);
  assert.equal(updateCheckDue({ at: now - UPDATE_CHECK_INTERVAL }, now), true);
  assert.equal(updateCheckDue({ at: now - UPDATE_RETRY_INTERVAL, failed: true }, now), true);
  for (const at of [0, NaN, Infinity, now + 1]) assert.equal(updateCheckDue({ at }, now), true);
  assert.equal(updateCheckDue(undefined, now), true);
});
