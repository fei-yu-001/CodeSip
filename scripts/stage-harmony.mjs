import { existsSync } from 'node:fs';
import { cp, readFile, writeFile, mkdir, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'vite';

const [edition, directory, mode, devUrl = ''] = process.argv.slice(2);
if (!['oss', 'store'].includes(edition) || !['local', 'unsigned'].includes(mode))
  throw new Error('Invalid HarmonyOS build options');
const devMatch = devUrl ? devUrl.match(/^http:\/\/127\.0\.0\.1:(\d{2,5})$/) : null;
if (devUrl && (!devMatch || edition !== 'oss' || mode !== 'local'))
  throw new Error('DevUrl requires oss + local mode and must match http://127.0.0.1:<port>');
const devPort = devMatch ? devMatch[1] : '';
const root = path.resolve(directory);
if (path.dirname(root) !== path.resolve('.local') || !/^harmony-(store|oss)-[a-f0-9]{12}$/.test(path.basename(root)))
  throw new Error('Expected a new local build directory');
await mkdir(root);
const source = 'entry/src/main';
const store = edition === 'store';
const copy = (file) => cp(path.join('harmony', file), path.join(root, file), { recursive: true });
const read = (file) => readFile(path.join('harmony', file), 'utf8');
const write = (file, text) => writeFile(path.join(root, file), text);
for (const file of [
  'AppScope', 'hvigor', 'hvigorfile.ts', 'oh-package.json5',
  'entry/hvigorfile.ts', 'entry/build-profile.json5', 'entry/oh-package.json5',
  'entry/oh-package-lock.json5',
]) await copy(file);

const profile = 'build-profile.json5';
if (mode === 'unsigned') {
  const { app, modules } = JSON.parse(await read(profile));
  const products = app.products.map(({ name, compatibleSdkVersion, targetSdkVersion, runtimeOS, buildOption }) =>
    ({ name, compatibleSdkVersion, targetSdkVersion, runtimeOS, buildOption }));
  await write(profile, JSON.stringify({ app: { products, buildModeSet: app.buildModeSet }, modules }));
} else {
  await copy(profile);
  if (existsSync('harmony/.sign')) await copy('.sign');
}

for (const dir of await readdir(`harmony/${source}/ets`)) {
  if (store && ['lan', 'qiqi'].includes(dir)) continue;
  await copy(`${source}/ets/${dir}`);
}
const raw = `${source}/resources/rawfile`;
for (const dir of await readdir(`harmony/${source}/resources`))
  if (dir !== 'rawfile') await copy(`${source}/resources/${dir}`);
for (const dir of await readdir(`harmony/${raw}`))
  if (dir !== 'app' && dir !== 'local-reader') await copy(`${raw}/${dir}`);

const modulePath = `${source}/module.json5`;
const manifest = JSON.parse(await read(modulePath));
if (store) {
  const network = new Set(['ohos.permission.INTERNET', 'ohos.permission.GET_NETWORK_INFO']);
  const permissions = manifest.module.requestPermissions.filter(({ name }) => !network.has(name));
  if (permissions.length) manifest.module.requestPermissions = permissions;
  else delete manifest.module.requestPermissions;
  const index = `${source}/ets/pages/Index.ets`;
  const page = (await read(index)).replace(/^[ \t]*\/\/ #if oss\r?\n[\s\S]*?^[ \t]*\/\/ #endif\r?\n/gm, '');
  if (/Qiqi|\.qiqi|\.lan\b|LanSync|CodeSipLan|#if oss/.test(page))
    throw new Error('Network bridge still present in store entry');
  await write(index, page);
  await write(`${source}/ets/files/NetworkPolicy.ets`, 'export const NETWORK_ENABLED: boolean = false;\n');
}
await write(modulePath, JSON.stringify(manifest, null, 2));

if (devUrl) {
  const devOrigin = `http://127.0.0.1:${devPort}`;
  const patchStaged = async (relPath, transform) => {
    const filePath = path.join(root, relPath);
    const prev = await readFile(filePath, 'utf8');
    await writeFile(filePath, transform(prev));
  };
  await patchStaged(`${source}/ets/files/FilePolicy.ets`, (text) =>
    text.replaceAll('https://codesip-local.invalid', devOrigin),
  );
  const oldPerm = '{"scheme":"https","host":"codesip-local.invalid","port":"","path":""}';
  const newPerm = `{"scheme":"http","host":"127.0.0.1","port":"${devPort}","path":""}`;
  for (const bridge of [
    `${source}/ets/files/FileBridge.ets`,
    `${source}/ets/files/StorageBridge.ets`,
    `${source}/ets/ui/UiBridge.ets`,
    `${source}/ets/lan/LanSyncBridge.ets`,
    `${source}/ets/qiqi/QiqiBridge.ets`,
  ]) {
    await patchStaged(bridge, (text) => {
      let next = text.replaceAll(oldPerm, newPerm);
      if (bridge.endsWith('QiqiBridge.ets')) {
        next = next.replaceAll('https://codesip-local.invalid', devOrigin);
      }
      return next;
    });
  }
  await patchStaged(`${source}/ets/pages/Index.ets`, (text) =>
    text
      .replace(
        'aboutToAppear(): void {',
        'aboutToAppear(): void {\n    webview.WebviewController.setWebDebuggingAccess(true);',
      )
      .replace(
        /^[ \t]*\.onInterceptRequest\(\(event\) => localAsset\(event\.request, this\.getUIContext\(\)\.getHostContext\(\) as common\.UIAbilityContext, true\) as WebResourceResponse\)\r?\n/m,
        '',
      )
      .replace('.mixedMode(MixedMode.None)', '.mixedMode(MixedMode.All)'),
  );
  console.log(`Prepared ${edition} HarmonyOS dev-shell (${devUrl}) in ${root}`);
  process.exit(0);
}

process.env.CODESIP_EDITION = edition;
const outDir = path.join(root, raw, 'app');
await build({ build: { outDir }, logLevel: 'warn' });
if (store) {
  await rm(path.join(outDir, 'widget-sandbox.html'), { force: true });
  const assets = path.join(outDir, 'assets');
  for (const name of await readdir(assets)) {
    if (/^(QiqiPanel|qiqiAgent|LanSyncDialog|AccountDialog|ImportDialog)-/i.test(name))
      throw new Error(`Unexpected online component in store build: ${name}`);
    if (!name.endsWith('.js')) continue;
    const js = await readFile(path.join(assets, name), 'utf8');
    if (/CodeSipQiqi|CodeSipLan|chat\/completions|打开阅读助手|连接同步服务器|局域网同步|设置云端同步/.test(js))
      throw new Error(`Unexpected online entry in store build: ${name}`);
  }
} else {
  await import('./build-plugin.mjs');
  const { zipSync } = await import('fflate');
  const files = {};
  for (const file of await readdir('dist/obsidian/codesip-sync'))
    files['codesip-sync/' + file] = new Uint8Array(await readFile('dist/obsidian/codesip-sync/' + file));
  await writeFile(path.join(outDir, 'codesip-obsidian.zip'), zipSync(files));
}
console.log(`Prepared ${edition} HarmonyOS project in ${root}`);
