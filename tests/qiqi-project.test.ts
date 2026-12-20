import assert from 'node:assert/strict';
import test from 'node:test';
import type { Manifest } from '../shared/types';
import type { QiqiContext } from '../web/src/qiqiChat';
import { qiqiProjectTools } from '../web/src/qiqiProject';
const context: QiqiContext = {
  identity: { userId: 'u', libraryId: 'project', path: 'Controller.java' },
  sourceHash: 'a'.repeat(64),
  line: 1,
  snippet: '',
};
const signal = () => new AbortController().signal;
function fixture(count = 3) {
  let generation = 1;
  const manifest: Manifest = {
    library: {
      id: 'project',
      name: 'Fixture',
      kind: 'code',
      revision: 1,
      updatedAt: '',
      fileCount: count,
      totalBytes: count * 80,
    },
    files: Array.from({ length: count }, (_, i) => ({
      path: i === 0 ? 'Controller.java' : `service/Service${i}.java`,
      hash: 'a'.repeat(64),
      size: 80,
      isText: true,
      mediaType: 'text/plain',
    })),
  };
  const reads: string[] = [];
  const tools = qiqiProjectTools(context, {
    manifest: async () => manifest,
    generation: () => generation,
    text: async (entry) => {
      reads.push(entry.path);
      return `// ${entry.path}\nconst springBean = 42;\nuse(springBean);`;
    },
  });
  return { tools, reads, manifest, invalidate: () => generation++ };
}
test('project tools list without loading contents, search related files and read exact paths with line numbers', async () => {
  const { tools, reads } = fixture();
  const list = JSON.parse(await tools.listFiles('service', 0, signal()));
  assert.equal(list.files.length, 2);
  assert.deepEqual(reads, []);
  const matches = JSON.parse(await tools.search('springBean', 0, signal()));
  assert.equal(matches.results.length, 6);
  assert.equal(matches.nextOffset, null);
  assert.deepEqual(matches.results[2], {
    path: 'service/Service1.java',
    line: 2,
    snippet: 'const springBean = 42;',
  });
  const read = JSON.parse(await tools.readFile('service/Service1.java', 2, 2, signal()));
  assert.equal(read.text, '2: const springBean = 42;\n3: use(springBean);');
});
test('project tools reject outside paths, changed manifests and ended sessions before exposing bytes', async () => {
  const { tools, reads, manifest, invalidate } = fixture();
  for (const path of [
    '../other/secret.md',
    '/etc/passwd',
    'https://elsewhere/file',
    'service/Service99.java',
  ])
    await assert.rejects(tools.readFile(path, 1, 2, signal()), /当前项目/);
  assert.deepEqual(reads, []);
  await tools.listFiles('', 0, signal());
  manifest.library.revision++;
  await assert.rejects(tools.readFile('Controller.java', 1, 1, signal()), /版本已变化/);
  manifest.library.revision--;
  invalidate();
  await assert.rejects(tools.listFiles('', 0, signal()), /会话已结束/);
  assert.deepEqual(reads, []);
});
test('project search reports pagination, unreadable files and validates its budget parameters', async () => {
  const { tools, reads, manifest } = fixture(30);
  const page = JSON.parse(await tools.search('missing', 0, signal()));
  assert.equal(reads.length, 24);
  assert.equal(page.nextOffset, 24);
  const rest = JSON.parse(await tools.search('missing', page.nextOffset, signal()));
  assert.equal(rest.scannedFiles, 6);
  assert.equal(rest.nextOffset, null);
  for (const offset of [-1, 0.5, NaN])
    await assert.rejects(tools.listFiles('', offset, signal()), /分页/);
  await assert.rejects(tools.search('', 0, signal()), /搜索词/);
  manifest.files[0].isText = false;
  await assert.rejects(tools.readFile('Controller.java', 1, 1, signal()), /不是文本/);
  const offline = qiqiProjectTools(context, {
    manifest: async () => manifest,
    generation: () => 1,
    text: async () => {
      throw new Error('offline');
    },
  });
  const partial = JSON.parse(await offline.search('spring', 0, signal()));
  assert.equal(partial.unavailable.length, 24);
  assert.equal(partial.results.length, 0);
});
test('logout or revision change while a file is loading cannot leak a completed tool result', async () => {
  for (const change of ['logout', 'revision']) {
    const { manifest } = fixture();
    let generation = 1;
    const tools = qiqiProjectTools(context, {
      manifest: async () => manifest,
      generation: () => generation,
      text: async () => {
        if (change === 'logout') generation++;
        else manifest.library.revision++;
        return 'must not be returned';
      },
    });
    await assert.rejects(
      tools.readFile('Controller.java', 1, 1, signal()),
      /会话已结束|版本已变化/,
    );
  }
});
test('cancelling project search stops the next file and model data', async () => {
  const { manifest } = fixture();
  const abort = new AbortController();
  let reads = 0;
  const tools = qiqiProjectTools(context, {
    manifest: async () => manifest,
    generation: () => 1,
    text: async () => {
      reads++;
      abort.abort();
      return 'source';
    },
  });
  await assert.rejects(tools.search('source', 0, abort.signal), { name: 'AbortError' });
  assert.equal(reads, 1);
});
test('note-link resolver ignores code examples and returns precise backlinks', async () => {
  const files: Manifest['files'] = [
    {
      path: 'Notes/start.md',
      hash: 'a'.repeat(64),
      size: 40,
      isText: true,
      mediaType: 'text/markdown',
    },
    {
      path: 'Notes/target.md',
      hash: 'b'.repeat(64),
      size: 20,
      isText: true,
      mediaType: 'text/markdown',
    },
    {
      path: 'Other/linked.md',
      hash: 'c'.repeat(64),
      size: 60,
      isText: true,
      mediaType: 'text/markdown',
    },
  ];
  const manifest: Manifest = {
    library: {
      ...fixture().manifest.library,
      kind: 'notes',
      fileCount: files.length,
      totalBytes: 120,
    },
    files,
  };
  const contents: Record<string, string> = {
    'Notes/start.md': '[[target]]\n`[[inline-code]]`\n```md\n[[fenced-code]]\n```',
    'Notes/target.md': '# Target',
    'Other/linked.md': 'See [[Notes/start]] and ![[../Notes/start|embed]].',
  };
  const tools = qiqiProjectTools(
    { ...context, identity: { ...context.identity, path: 'Notes/start.md' } },
    {
      manifest: async () => manifest,
      generation: () => 1,
      text: async (file) => contents[file.path],
    },
  );
  const links = JSON.parse(await tools.resolveNoteLinks('Notes/start.md', signal()));
  assert.deepEqual(links.outgoing, [{ link: 'target', path: 'Notes/target.md' }]);
  assert.deepEqual(
    links.incoming.map((item: { path: string }) => item.path),
    ['Other/linked.md'],
  );
  await assert.rejects(tools.resolveNoteLinks('../secret.md', signal()), /当前项目|Markdown/);
});
