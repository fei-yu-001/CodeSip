import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { createServer, get, type RequestListener } from 'node:http';
import { strFromU8, unzipSync } from 'fflate';
import { buildApp } from './helpers/backend';
const require = createRequire(import.meta.url);
test('Obsidian bridge uploads notes and linked attachments, handles rename/delete, preserves excluded files and refuses rebinding', async (t) => {
  const { app, store } = await buildApp({
    database: ':memory:',
    setupToken: 'plugin-test-setup-key',
    rateLimit: false,
  });
  t.after(() => app.close());
  const user = await store.createUser('plugin', 'plugin-test-password');
  const library = store.createLibrary(user.id, 'Study', 'notes');
  const token = store.issueToken(user.id, library.id);
  class TFile {
    path: string;
    extension: string;
    stat: { size: number; mtime: number };
    constructor(
      path: string,
      public bytes: Buffer,
    ) {
      this.path = path;
      this.extension = path.split('.').pop()!;
      this.stat = { size: bytes.length, mtime: 1 };
    }
  }
  const local = new Map<string, TFile>();
  const add = (path: string, text: string | Buffer) => {
    const file = new TFile(path, Buffer.isBuffer(text) ? text : Buffer.from(text));
    local.set(path, file);
    return file;
  };
  add('学习/记录.md', '# Study\n![[image.png]]');
  add('学习/未引用.png', Buffer.from([137, 80, 78, 71, 0]));
  add('附件/image.png', Buffer.from([137, 80, 78, 71]));
  add('附件/闲置.jpg', Buffer.from([255, 216, 255, 224]));
  add('其他/私密.md', 'not selected');
  add('.obsidian/config.md', 'private');
  const notices: string[] = [];
  const emitted = await build({
    entryPoints: ['plugin/src/main.ts'],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    external: ['obsidian', 'crypto'],
  });
  const mod = { exports: {} as any };
  const mocks = {
    Plugin: class {},
    PluginSettingTab: class {},
    Setting: class {},
    App: class {},
    TFile,
    Notice: class {
      constructor(message: string) {
        notices.push(message);
      }
    },
    requestUrl: async (options: any) => {
      const response = await app.inject({
        method: options.method,
        url: new URL(options.url).pathname,
        headers: options.headers,
        payload: options.body,
      });
      return { status: response.statusCode, json: response.json() };
    },
  };
  vm.runInNewContext(emitted.outputFiles[0].text, {
    module: mod,
    exports: mod.exports,
    require: (name: string) => (name === 'obsidian' ? mocks : require(name)),
    Buffer,
    console,
    window: { setTimeout, clearTimeout },
    URL,
  });
  const Plugin = mod.exports.default;
  const plugin = new Plugin();
  plugin.settings = {
    server: 'https://example.invalid',
    libraryId: library.id,
    token,
    folder: '学习',
    automatic: false,
    boundVault: '',
    boundFolder: '',
    bindingId: '',
    lanEnabled: false,
    lanToken: '',
    lanPairingId: '',
    lanPort: 0,
    annotationFolder: 'CodeSip Annotations',
  };
  plugin.saveData = async () => {};
  plugin.app = {
    vault: {
      getName: () => 'test-vault',
      getFiles: () => [...local.values()],
      getAbstractFileByPath: (p: string) =>
        local.get(p) || (p === '学习' || p === '空目录' ? { path: p } : null),
      readBinary: async (f: TFile) => f.bytes,
    },
    metadataCache: {
      getFileCache: () => ({ embeds: [{ link: 'image.png' }] }),
      getFirstLinkpathDest: () => local.get('附件/image.png'),
    },
  };
  // An invalid first selection must not claim success or lock the connection.
  plugin.settings.folder = '不存在';
  await plugin.sync(true);
  assert.match(notices.at(-1)!, /找不到同步目录/);
  assert.equal(plugin.settings.bindingId, '');
  assert.equal(store.library(user.id, library.id).revision, 0);
  plugin.settings.folder = '空目录';
  await plugin.sync(true);
  assert.match(notices.at(-1)!, /没有 Markdown 笔记/);
  assert.equal(plugin.settings.bindingId, '');
  assert.equal(store.library(user.id, library.id).revision, 0);
  plugin.settings.folder = '学习';
  await plugin.sync(true);
  assert.deepEqual(
    store.manifest(user.id, library.id).files.map((f) => f.path),
    ['学习/记录.md', '附件/image.png'],
  );
  assert.match(notices.at(-1)!, /同步完成/);
  const revision = store.library(user.id, library.id).revision;
  await plugin.sync(true);
  assert.equal(store.library(user.id, library.id).revision, revision);
  local.delete('学习/记录.md');
  add('学习/改名.md', '# Renamed');
  await plugin.sync(true);
  assert.deepEqual(
    store.manifest(user.id, library.id).files.map((f) => f.path),
    ['学习/改名.md', '附件/image.png'],
  );
  const getPath = plugin.app.vault.getAbstractFileByPath;
  plugin.app.vault.getAbstractFileByPath = (path: string) =>
    path === '学习' ? null : getPath(path);
  const beforeMissing = store.library(user.id, library.id).revision;
  await plugin.sync(true);
  assert.match(notices.at(-1)!, /找不到同步目录/);
  assert.equal(store.library(user.id, library.id).revision, beforeMissing);
  plugin.app.vault.getAbstractFileByPath = getPath;
  plugin.settings.folder = '其他';
  await plugin.sync(true);
  assert.match(notices.at(-1)!, /绑定其他笔记库或目录/);
  assert.deepEqual(
    store.manifest(user.id, library.id).files.map((f) => f.path),
    ['学习/改名.md', '附件/image.png'],
  );
});

test('Obsidian exports a self-describing offline package with only referenced attachments', async () => {
  class TFile {
    path: string;
    extension: string;
    stat: { size: number; mtime: number };
    constructor(
      path: string,
      public bytes: Buffer,
    ) {
      this.path = path;
      this.extension = path.split('.').pop()!;
      this.stat = { size: bytes.length, mtime: 1 };
    }
  }
  const local = new Map<string, TFile>();
  const add = (path: string, text: string | Buffer) => {
    const file = new TFile(path, Buffer.isBuffer(text) ? text : Buffer.from(text));
    local.set(path, file);
    return file;
  };
  add('学习/记录.md', '# Study\n![[image.png]]');
  add('学习/未引用.png', Buffer.from([137, 80, 78, 71, 0]));
  add('附件/image.png', Buffer.from([137, 80, 78, 71]));
  add('.obsidian/config.md', 'private');
  for (const path of ['.trash/removed.md', '.envx.md', '.git/config.md', 'node_modules/a.md', '.obsidian/ignored.md'])
    add('学习/' + path, 'excluded');
  const created = new Map<string, Uint8Array>();
  const notices: string[] = [];
  const emitted = await build({
    entryPoints: ['plugin/src/main.ts'],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    external: ['obsidian', 'electron', 'crypto'],
  });
  const mod = { exports: {} as any };
  const mocks = {
    Plugin: class {},
    PluginSettingTab: class {},
    Setting: class {},
    App: class {},
    TFile,
    Notice: class {
      constructor(message: string) {
        notices.push(message);
      }
    },
    requestUrl: async () => {
      throw new Error('offline export must not contact a server');
    },
  };
  vm.runInNewContext(emitted.outputFiles[0].text, {
    module: mod,
    exports: mod.exports,
    require: (name: string) => (name === 'obsidian' ? mocks : require(name)),
    Buffer,
    console,
    window: { setTimeout, clearTimeout },
    URL,
    Date,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    ArrayBuffer,
  });
  const Plugin = mod.exports.default;
  const plugin = new Plugin();
  plugin.settings = {
    server: '',
    libraryId: '',
    token: '',
    folder: '学习',
    automatic: false,
    boundVault: '',
    boundFolder: '',
    bindingId: '',
    lanEnabled: false,
    lanToken: '',
    lanPairingId: '',
    lanPort: 0,
    annotationFolder: 'CodeSip Annotations',
  };
  plugin.app = {
    vault: {
      getName: () => 'test-vault',
      getFiles: () => [...local.values()],
      getAbstractFileByPath: (path: string) =>
        local.get(path) || (path === '学习' ? { path } : null),
      readBinary: async (file: TFile) => file.bytes,
      createBinary: async (path: string, data: ArrayBuffer) => {
        created.set(path, new Uint8Array(data));
        return { path };
      },
    },
    metadataCache: {
      getFileCache: () => ({ embeds: [{ link: 'image.png' }] }),
      getFirstLinkpathDest: () => local.get('附件/image.png'),
    },
  };
  const path = await plugin.exportPackage(true);
  assert.ok(path);
  assert.match(path, /^CodeSip离线包-学习-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}\.zip$/);
  const archive = unzipSync(created.get(path)!);
  const manifest = JSON.parse(strFromU8(archive['.codesip/package.json']));
  assert.equal(manifest.format, 'codesip.offline-package');
  assert.equal(manifest.version, 1);
  assert.equal(manifest.name, '学习');
  assert.deepEqual(
    manifest.files.map((file: { path: string }) => file.path),
    ['学习/记录.md', '附件/image.png'],
  );
  for (const file of manifest.files) {
    const bytes = archive[file.path];
    assert.ok(bytes, file.path);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), file.hash);
    assert.equal(bytes.byteLength, file.size);
  }
  assert.equal(archive['学习/未引用.png'], undefined);
  assert.equal(archive['.obsidian/config.md'], undefined);
  assert.match(notices.at(-1)!, /已导出 2 个文件/);
});

test('the LAN endpoint pairs over a bearer token, serves files and merges pushes into the vault', async () => {
  class TFile {
    path: string;
    extension: string;
    stat: { size: number; mtime: number };
    constructor(
      path: string,
      public bytes: Buffer,
    ) {
      this.path = path;
      this.extension = path.split('.').pop()!;
      this.stat = { size: bytes.length, mtime: 1 };
    }
  }
  const local = new Map<string, TFile>();
  const folders = new Set<string>(['学习']);
  const add = (path: string, text: string | Buffer) => {
    const file = new TFile(path, Buffer.isBuffer(text) ? text : Buffer.from(text));
    local.set(path, file);
    return file;
  };
  add('学习/记录.md', '# Study\n![[image.png]]');
  add('附件/image.png', Buffer.from([137, 80, 78, 71]));
  add('其他/私密.md', 'not selected');
  const emitted = await build({
    entryPoints: ['plugin/src/main.ts'],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    external: ['obsidian', 'electron', 'crypto'],
  });
  const mod = { exports: {} as any };
  const mocks = {
    Plugin: class {},
    PluginSettingTab: class {},
    Setting: class {},
    App: class {},
    TFile,
    Notice: class {
      constructor(message: string) { notices.push(message); }
    },
    requestUrl: async () => {
      throw new Error('LAN must not use the HTTP API');
    },
  };
  const notices: string[] = [];
  let binaryReads = 0;
  let writes = 0;
  const localHttp = {
    createServer(listener: RequestListener) {
      const server = createServer(listener);
      const listen = server.listen.bind(server);
      server.listen = ((port: number, host: string, ready: () => void) => {
        assert.equal(host, '192.168.1.12');
        return listen(port, '127.0.0.1', ready);
      }) as typeof server.listen;
      return server;
    },
  };
  const localNetwork = {
    networkInterfaces: () => ({ wifi: [
      { family: 'IPv4', address: '127.0.0.1', internal: true },
      { family: 'IPv4', address: '203.0.113.12', internal: false },
      { family: 'IPv4', address: '192.168.1.12', internal: false },
    ] }),
  };
  vm.runInNewContext(emitted.outputFiles[0].text, {
    module: mod,
    exports: mod.exports,
    require: (name: string) => {
      if (name === 'http') return localHttp;
      if (name === 'os') return localNetwork;
      return name === 'obsidian' ? mocks : require(name);
    },
    Buffer,
    console,
    window: { setTimeout, clearTimeout },
    URL,
    Date,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    ArrayBuffer,
    fetch,
    navigator: { clipboard: { writeText: async () => {} } },
  });
  const Plugin = mod.exports.default;
  const plugin = new Plugin();
  plugin.settings = {
    server: '',
    libraryId: '',
    token: '',
    folder: '学习',
    automatic: false,
    boundVault: '',
    boundFolder: '',
    bindingId: '',
    lanEnabled: true,
    lanToken: '',
    lanPairingId: '',
    lanPort: 0,
    annotationFolder: 'CodeSip Annotations',
  };
  plugin.saveData = async () => {};
  plugin.app = {
    vault: {
      getName: () => 'test-vault',
      getFiles: () => [...local.values()],
      getAbstractFileByPath: (path: string) =>
        local.get(path) || (folders.has(path) ? { path } : null),
      readBinary: async (file: TFile) => {
        binaryReads++;
        return file.bytes;
      },
      read: async (file: TFile) => file.bytes.toString(),
      createFolder: async (path: string) => {
        folders.add(path);
      },
      create: async (path: string, content: string) => add(path, content),
      process: async (file: TFile, transform: (content: string) => string) => {
        const content = transform(file.bytes.toString());
        file.bytes = Buffer.from(content);
        writes++;
        return content;
      },
      createBinary: async () => {
        throw new Error('not used');
      },
    },
    metadataCache: {
      getFileCache: () => ({ embeds: [{ link: 'image.png' }] }),
      getFirstLinkpathDest: () => local.get('附件/image.png'),
    },
  };
  try {
    assert.equal(await plugin.startLan(), true);
    const pairing = JSON.parse(plugin.lanPairing());
    assert.equal(pairing.host, '192.168.1.12');
    assert.equal(pairing.token.startsWith('csl_'), true);
    assert.ok(pairing.port > 0);
    const base = `http://127.0.0.1:${pairing.port}`;
    const auth = { authorization: `Bearer ${pairing.token}` };
    assert.equal((await fetch(`${base}/status`)).status, 401);
    const status = await (await fetch(`${base}/status`, { headers: auth })).json();
    assert.equal(status.app, 'codesip-lan');
    assert.equal(status.name, '学习');
    assert.equal(status.files, 2);
    assert.equal(binaryReads, 0);
    const manifest = await (await fetch(`${base}/manifest`, { headers: auth })).json();
    assert.deepEqual(
      manifest.files.map((file: { path: string }) => file.path),
      ['学习/记录.md', '附件/image.png'],
    );
    const beforeDownload = binaryReads;
    const note = await fetch(`${base}/file?path=${encodeURIComponent('学习/记录.md')}`, {
      headers: auth,
    });
    assert.match(await note.text(), /Study/);
    assert.equal(binaryReads - beforeDownload, 1);
    assert.equal(
      (await fetch(`${base}/file?path=${encodeURIComponent('../secret.md')}`, { headers: auth }))
        .status,
      400,
    );
    const pushed = await fetch(`${base}/annotations`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({
        files: [
          {
            path: '学习/记录.md',
            notes: [{ line: 3, snippet: '引用片段', note: '我的批注' }],
          },
        ],
      }),
    });
    assert.equal(pushed.status, 200);
    const companion = local.get('CodeSip Annotations/学习/学习/记录.md.annotations.md');
    assert.ok(companion);
    assert.match(companion!.bytes.toString('utf8'), /\[\[学习\/记录\.md\]\]/);
    assert.match(companion!.bytes.toString('utf8'), /我的批注/);
    assert.equal(
      (
        await fetch(`${base}/annotations`, {
          method: 'POST',
          headers: { ...auth, 'content-type': 'application/json' },
          body: JSON.stringify({
            files: [
              { path: '学习/记录.md', notes: [{ line: 3, snippet: '引用片段', note: '我的批注' }] },
            ],
          }),
        })
      ).status,
      200,
    );
    assert.equal(
      (companion!.bytes.toString('utf8').match(/我的批注/g) || []).length,
      1,
      'repeat pushes rewrite the same companion file',
    );
    assert.equal(writes, 0, 'identical annotations must not rewrite the file');
    const original = createHash('sha256').update(local.get('学习/记录.md')!.bytes).digest('hex');
    const edit = (path: string, content: string) => fetch(base + '/edits', {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ path, content, baseHash: original }),
    });
    for (const path of ['其他/私密.md', '附件/image.png'])
      assert.equal((await edit(path, 'wrong folder')).status, 400);
    const fast = await (
      await fetch(`${base}/edits`, {
        method: 'POST',
        headers: { ...auth, 'content-type': 'application/json' },
        body: JSON.stringify({
          path: '学习/记录.md',
          baseHash: original,
          content: '# Study\n![[image.png]]\n\n手机改过的正文',
        }),
      })
    ).json();
    assert.deepEqual(fast, { mode: 'fast-forward', path: '学习/记录.md' });
    assert.match(local.get('学习/记录.md')!.bytes.toString('utf8'), /手机改过的正文/);
    assert.deepEqual(await (await edit('学习/记录.md', '# Study\n![[image.png]]\n\n手机改过的正文')).json(), fast);
    assert.equal(writes, 1, 'a lost acknowledgement must not trigger a second write');
    const branch = await (
      await fetch(`${base}/edits`, {
        method: 'POST',
        headers: { ...auth, 'content-type': 'application/json' },
        body: JSON.stringify({
          path: '学习/记录.md',
          baseHash: original,
          content: '并发修改',
        }),
      })
    ).json();
    assert.equal(branch.mode, 'branch');
    assert.match(branch.path, /^学习\/记录\.codesip-edit-\d{8}-\d{4}\.md$/);
    assert.equal(local.get(branch.path)!.bytes.toString('utf8'), '并发修改');
    assert.match(local.get('学习/记录.md')!.bytes.toString(), /手机改过的正文/);
    assert.deepEqual(await (await edit('学习/记录.md', '并发修改')).json(), branch);
    assert.equal(notices.filter((message) => message.includes(branch.path)).length, 1);
    const [firstRetry, secondRetry] = await Promise.all([
      edit('学习/记录.md', '另一份并发修改'), edit('学习/记录.md', '另一份并发修改'),
    ]);
    const nextBranch = await firstRetry.json();
    assert.equal(nextBranch.mode, 'branch');
    assert.notEqual(nextBranch.path, branch.path);
    assert.deepEqual(await secondRetry.json(), nextBranch);
    assert.equal(local.get(branch.path)!.bytes.toString(), '并发修改');
    const clear = await fetch(base + '/annotations', {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ files: [{ path: '学习/记录.md', notes: [] }] }),
    });
    assert.equal(clear.status, 200);
    assert.doesNotMatch(companion.bytes.toString(), /我的批注/);
    await plugin.resetLanToken();
    const oldStatus = await new Promise<number | undefined>((resolve, reject) => {
      get(base + '/status', { agent: false, headers: auth }, (response) => {
        response.resume();
        resolve(response.statusCode);
      }).on('error', reject);
    });
    assert.equal(oldStatus, 401);
  } finally {
    await plugin.stopLan();
  }
});

test('LAN /status counts files from vault metadata without binary reads and enforces vault limits', async () => {
  class TFile {
    path: string;
    extension: string;
    stat: { size: number; mtime: number };
    constructor(
      path: string,
      size: number,
    ) {
      this.path = path;
      this.extension = path.split('.').pop()!;
      this.stat = { size, mtime: 1 };
    }
  }
  const local = new Map<string, TFile>();
  const folders = new Set<string>(['学习']);
  const add = (path: string, size = 16) => {
    const file = new TFile(path, size);
    local.set(path, file);
    return file;
  };
  const emitted = await build({
    entryPoints: ['plugin/src/main.ts'],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    external: ['obsidian', 'electron', 'crypto'],
  });
  const mod = { exports: {} as any };
  const mocks = {
    Plugin: class {},
    PluginSettingTab: class {},
    Setting: class {},
    App: class {},
    TFile,
    Notice: class {},
    requestUrl: async () => {
      throw new Error('LAN must not use the HTTP API');
    },
  };
  let binaryReads = 0;
  const localHttp = {
    createServer(listener: RequestListener) {
      const server = createServer(listener);
      const listen = server.listen.bind(server);
      server.listen = ((port: number, _host: string, ready: () => void) =>
        listen(port, '127.0.0.1', ready)) as typeof server.listen;
      return server;
    },
  };
  const localNetwork = {
    networkInterfaces: () => ({
      wifi: [{ family: 'IPv4', address: '192.168.1.12', internal: false }],
    }),
  };
  vm.runInNewContext(emitted.outputFiles[0].text, {
    module: mod,
    exports: mod.exports,
    require: (name: string) => {
      if (name === 'http') return localHttp;
      if (name === 'os') return localNetwork;
      return name === 'obsidian' ? mocks : require(name);
    },
    Buffer,
    console,
    window: { setTimeout, clearTimeout },
    URL,
    Date,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    ArrayBuffer,
    fetch,
    navigator: { clipboard: { writeText: async () => {} } },
  });
  const Plugin = mod.exports.default;
  const plugin = new Plugin();
  plugin.settings = {
    server: '',
    libraryId: '',
    token: '',
    folder: '学习',
    automatic: false,
    boundVault: '',
    boundFolder: '',
    bindingId: '',
    lanEnabled: true,
    lanToken: '',
    lanPairingId: '',
    lanPort: 0,
    annotationFolder: 'CodeSip Annotations',
  };
  plugin.saveData = async () => {};
  plugin.app = {
    vault: {
      getName: () => 'test-vault',
      getFiles: () => [...local.values()],
      getAbstractFileByPath: (path: string) =>
        local.get(path) || (folders.has(path) ? { path } : null),
      readBinary: async () => {
        binaryReads++;
        throw new Error('GET /status must not call readBinary');
      },
    },
    metadataCache: {
      getFileCache: () => null,
      getFirstLinkpathDest: () => null,
    },
  };
  try {
    assert.equal(await plugin.startLan(), true);
    const pairing = JSON.parse(plugin.lanPairing());
    const base = `http://127.0.0.1:${pairing.port}`;
    const auth = { authorization: `Bearer ${pairing.token}` };

    // Large valid vault: 500 notes, zero binary reads
    for (let i = 0; i < 500; i++) add(`学习/note-${i}.md`, 1024);
    const okRes = await fetch(`${base}/status`, { headers: auth });
    assert.equal(okRes.status, 200);
    const okBody = await okRes.json();
    assert.deepEqual(okBody, {
      app: 'codesip-lan',
      version: 1,
      name: '学习',
      libraryId: pairing.libraryId,
      files: 500,
    });
    assert.equal(binaryReads, 0);

    // Reject single file exceeding MAX_LOCAL_FILE (8 MB)
    local.clear();
    add('学习/huge.md', 8 * 1024 * 1024 + 1);
    const hugeRes = await fetch(`${base}/status`, { headers: auth });
    assert.equal(hugeRes.status, 500);
    assert.equal(binaryReads, 0);

    // Reject total size exceeding MAX_LOCAL_LIBRARY (64 MB)
    local.clear();
    for (let i = 0; i < 9; i++) add(`学习/part-${i}.md`, 8 * 1024 * 1024);
    const overLibRes = await fetch(`${base}/status`, { headers: auth });
    assert.equal(overLibRes.status, 500);
    assert.equal(binaryReads, 0);

    // Reject file count exceeding MAX_LOCAL_FILES (4000)
    local.clear();
    for (let i = 0; i < 4001; i++) add(`学习/n-${i}.md`, 16);
    const overFilesRes = await fetch(`${base}/status`, { headers: auth });
    assert.equal(overFilesRes.status, 500);
    assert.equal(binaryReads, 0);

    // Reject when sync folder is removed after LAN starts
    local.clear();
    add('学习/ok.md', 16);
    folders.delete('学习');
    const missingFolderRes = await fetch(`${base}/status`, { headers: auth });
    assert.equal(missingFolderRes.status, 500);
    assert.equal(binaryReads, 0);
  } finally {
    await plugin.stopLan();
  }
});
