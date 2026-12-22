// Exercise a cold offline launch with the bytes from the HAP and the ArkTS resource
// interceptor. Chromium and the document bridge stand in for ArkWeb and the phone.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate';
import { chromium, expect } from '@playwright/test';

const hap = process.argv[2];
if (!hap) throw new Error('Usage: node scripts/verify-harmony-local.mjs <file.hap|file.app> [store|oss]');
const archive = await readFile(hap);
const body = hap.endsWith('.app') ? unzipSync(archive)['entry-default.hap'] : archive;
assert.ok(body, 'Missing entry HAP');
const prefix = 'resources/rawfile/local-reader/';
const appPrefix = 'resources/rawfile/app/';
const files = unzipSync(body, {
  filter: ({ name }) => name === 'module.json' || name.endsWith('.abc') || name.startsWith(prefix) || name.startsWith(appPrefix),
});
const { app, module } = JSON.parse(strFromU8(files['module.json']));
const permissions = (module.requestPermissions ?? []).map(({ name }) => name);
const edition = process.argv[3] ?? 'oss';
assert.ok(['store', 'oss'].includes(edition), 'Expected store or oss edition');
const store = edition === 'store';
for (const name of ['ohos.permission.INTERNET', 'ohos.permission.GET_NETWORK_INFO'])
  assert.equal(permissions.includes(name), !store, name);
const bytecode = Buffer.concat(Object.entries(files).filter(([name]) => name.endsWith('.abc')).map(([, bytes]) => bytes));
assert.ok(bytecode.includes('CodeSipStorage'));
for (const bridge of ['CodeSipLan', 'CodeSipQiqi'])
  assert.equal(bytecode.includes(bridge), !store, bridge);
assert.equal(app.bundleName, 'io.github.feiyu001.codesip');
const skills = module.abilities.find((ability) => ability.name === 'EntryAbility').skills;
for (const action of ['ohos.want.action.viewData', 'ohos.want.action.sendData']) {
  const skill = skills.find((entry) => entry.actions.includes(action));
  for (const type of [
    'general.markdown',
    'general.plain-text',
    'general.source-code',
    'general.zip-archive',
  ]) {
    const registration = skill?.uris.find((uri) =>
      action.endsWith('sendData') ? uri.utd === type : uri.type === type,
    );
    assert.ok(
      registration,
      `${action} missing ${action.endsWith('sendData') ? 'utd' : 'type'} for ${type}`,
    );
    assert.equal(registration.scheme, 'file', `${action} file URI scheme for ${type}`);
    if (action.endsWith('sendData')) {
      assert.equal(registration.maxFileSupported, 1, `Share Kit must accept one ${type} file`);
    } else {
      assert.equal(registration.linkFeature, 'FileOpen', `FileOpen registration for ${type}`);
    }
  }
}
const compiled = await build({
  entryPoints: ['harmony/entry/src/main/ets/files/LocalAssets.ets'],
  resolveExtensions: ['.ets'],
  loader: { '.ets': 'ts' },
  bundle: true,
  format: 'esm',
  write: false,
  plugins: store ? [{
    name: 'store-network-policy',
    setup(builder) {
      builder.onLoad({ filter: /NetworkPolicy\.ets$/ }, () => ({
        contents: 'export const NETWORK_ENABLED = false;', loader: 'ts',
      }));
    },
  }] : [],
});
const { localAsset } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].contents).toString('base64')}`
);
class ResourceResponse {
  headers = {};
  setResponseHeader(list) {
    this.headers = Object.fromEntries(
      list.map(({ headerKey, headerValue }) => [headerKey, headerValue]),
    );
  }
  setResponseData(data) {
    this.body = typeof data === 'string' ? data : Buffer.from(data);
  }
  setResponseCode(code) {
    this.status = code;
  }
  setResponseMimeType(type) {
    this.contentType = type;
  }
  setResponseEncoding() {}
  setReasonMessage() {}
}
globalThis.WebResourceResponse = ResourceResponse;
const resourceManager = {
  getRawFileContentSync(name) {
    const asset = files['resources/rawfile/' + name];
    assert.ok(asset, `Missing in HAP: ${name}`);
    return asset;
  },
};
const origin = 'https://codesip-local.invalid';
const respond = (url, method) =>
  localAsset({ getRequestUrl: () => url, getRequestMethod: () => method }, { resourceManager });
const external = localAsset({
  getRequestUrl: () => 'https://fixture.invalid/test', getRequestMethod: () => 'GET',
}, { resourceManager }, true);
if (store) {
  assert.equal(external.status, 404);
  assert.match(respond(origin + '/index.html', 'GET').headers['Content-Security-Policy'], /connect-src 'none'/);
} else assert.equal(external, null);
assert.ok(!Object.keys(files).some((name) => name.startsWith(prefix)), 'Duplicate reader assets');
const packagedApp = Object.keys(files).filter(
  (name) => name.startsWith(appPrefix) && !name.endsWith('/'),
);
assert.ok(packagedApp.includes(appPrefix + 'index.html'), 'Complete reader entry missing from HAP');
assert.ok(packagedApp.includes(appPrefix + 'local-reader.html'), 'File preview missing from HAP');
assert.ok(!packagedApp.includes(appPrefix + 'sw.js'), 'Web updater in offline bundle');
assert.equal(packagedApp.includes(appPrefix + 'codesip-obsidian.zip'), !store);
assert.equal(packagedApp.includes(appPrefix + 'widget-sandbox.html'), !store, 'widget-sandbox.html');
for (const component of ['QiqiPanel', 'qiqiAgent', 'LanSyncDialog', 'AccountDialog']) {
  assert.equal(packagedApp.some((name) => name.includes('/assets/' + component + '-')), !store, component);
}
assert.ok(packagedApp.some((name) => /\/assets\/main-[^/]+\.js$/.test(name)), 'Complete app bundle missing from HAP');
for (const file of packagedApp) {
  const urlPath = file.slice(appPrefix.length);
  assert.equal(respond(`${origin}/${urlPath}`, 'GET').status, 200, file);
}
const browser = await chromium.launch();
const requests = [];
try {
  const context = await browser.newContext({
    offline: true,
    serviceWorkers: 'block',
    viewport: { width: 373, height: 854 },
  });
  await context.route('**/*', async (route) => {
    const { status, headers, body, contentType } = respond(
      route.request().url(),
      route.request().method(),
    );
    requests.push({ url: route.request().url(), status });
    await route.fulfill({ status, headers, contentType, body });
  });
  await context.addInitScript(() => {
    window.__localCSP = [];
    document.addEventListener('securitypolicyviolation', (event) =>
      window.__localCSP.push(event.violatedDirective),
    );
    const id = 'synthetic-cold-file-0001';
    const text =
      '# 离线验收\r\n\r\n纸上有 **松树**。\r\n\r\n![远端图片](https://fixture.invalid/pixel.png)\r\n\r\n$\\sum_{i=0}^n i$\r\n';
    const bytes = new TextEncoder().encode(text);
    window.CodeSipFiles = {
      version: () => 1,
      snapshot: () => JSON.stringify({ file: { id, name: '断网冷启动.md', size: bytes.length } }),
      read: (key, offset) =>
        key === id && offset === 0 ? btoa(String.fromCharCode(...bytes)) : '',
      shareStatus: () => '',
    };
  });
  const page = await context.newPage();
  await page.goto(origin + '/local-reader.html');
  assert.equal(await page.evaluate(() => navigator.onLine), false);
  await expect(page.getByRole('heading', { name: '离线验收', exact: true })).toBeVisible({
    timeout: 12000,
  });
  await expect(page.locator('.local-content strong')).toHaveText('松树');
  await expect(page.locator('.local-content img')).toHaveCount(0);
  await expect(page.locator('.katex')).toHaveCount(1);
  await page.evaluate(async () => {
    await Promise.all(
      [...document.fonts]
        .filter((font) => font.family.startsWith('KaTeX'))
        .map((font) => font.load()),
    );
  });
  assert.equal(await page.evaluate(() => document.fonts.check('16px KaTeX_Size4')), true);
  assert.deepEqual(await page.evaluate(() => window.__localCSP), []);
  await page.getByRole('button', { name: '查看原文', exact: true }).click();
  await expect(page.locator('.local-source')).toContainText('# 离线验收');
  assert.ok(
    requests.some(({ url }) => /\/assets\/markdown\.worker-[^/]+\.js$/.test(url)),
    'Markdown worker was not loaded',
  );
  assert.ok(
    requests.every(({ url, status }) => new URL(url).origin === origin && status === 200),
    'Unexpected resource request',
  );
  await context.close();

  const appContext = await browser.newContext({
    offline: true,
    serviceWorkers: 'block',
    viewport: { width: 412, height: 915 },
  });
  const appRequests = [];
  await appContext.addInitScript((store) => {
    window.__localCSP = [];
    document.addEventListener('securitypolicyviolation', (event) =>
      window.__localCSP.push(event.violatedDirective),
    );
    if (store) {
      localStorage.setItem('codesip:cloud-active', 'true');
      localStorage.setItem('codesip:server-url', 'https://fixture.invalid');
    }
  }, store);
  await appContext.route('**/*', async (route) => {
    const { status, headers, body, contentType } = respond(
      route.request().url(),
      route.request().method(),
    );
    appRequests.push({ url: route.request().url(), status });
    await route.fulfill({ status, headers, contentType, body });
  });
  const appPage = await appContext.newPage();
  await appPage.goto(origin + '/index.html');
  assert.equal(await appPage.evaluate(() => navigator.onLine), false);
  await expect(appPage.getByRole('heading', { name: '代码项目', exact: true })).toBeVisible({ timeout: 12000 });
  const onlineButtons = appPage.getByRole('button', { name: /阅读助手|连接同步服务器|局域网同步|云端同步|账号与退出/ });
  if (store) await expect(onlineButtons).toHaveCount(0);
  else await expect(appPage.getByRole('button', { name: '打开阅读助手' })).toBeVisible();
  await appPage.getByRole('button', { name: '学习笔记', exact: true }).click();
  await expect(appPage.getByRole('heading', { name: '学习笔记', exact: true })).toBeVisible();
  if (store) await expect(onlineButtons).toHaveCount(0);
  else await expect(appPage.getByRole('button', { name: '局域网同步' })).toBeVisible();
  await expect.poll(() => appPage.locator('.mobile-nav').evaluate((nav) => {
    const active = nav.querySelector('button.active');
    const highlight = getComputedStyle(nav, '::after');
    return active && Math.abs(parseFloat(highlight.left) - active.offsetLeft) < 1 &&
      Math.abs(parseFloat(highlight.width) - active.offsetWidth) < 1;
  })).toBe(true);
  await mkdir('.local/edition-check', { recursive: true });
  await appPage.screenshot({ path: `.local/edition-check/${edition}-notes.png` });
  await appPage.getByRole('button', { name: '代码项目', exact: true }).click();
  const projectZip = zipSync({ 'README.md': strToU8('# HAP 本机项目\n\n完整阅读器已打包。\n\n[外链](https://fixture.invalid/)') });
  await appPage.getByRole('button', { name: '导入项目', exact: true }).click();
  const localImport = appPage.getByRole('dialog', { name: '导入本机代码项目', exact: true });
  await localImport.getByLabel('选择 ZIP 文件或文档').setInputFiles({
    name: 'hap-local.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from(projectZip),
  });
  await expect(localImport.getByText('已验证 1 个文件')).toBeVisible();
  await localImport.getByRole('button', { name: '导入并开始阅读', exact: true }).click();
  await expect(appPage.getByRole('heading', { name: 'HAP 本机项目', exact: true })).toBeVisible();
  if (store) {
    await expect(onlineButtons).toHaveCount(0);
    await expect(appPage.getByRole('link', { name: '外链' })).toHaveCount(0);
    await appPage.getByRole('button', { name: '添加笔记批注' }).click();
    await expect(onlineButtons).toHaveCount(0);
    await appPage.getByRole('textbox', { name: '批注内容' }).fill('本机批注');
    await appPage.getByRole('button', { name: '保存批注', exact: true }).click();
    await appPage.locator('.annotation-pill').click();
    await expect(onlineButtons).toHaveCount(0);
    await appPage.screenshot({ path: '.local/edition-check/store-reader.png', animations: 'disabled' });
  }
  assert.deepEqual(await appPage.evaluate(() => window.__localCSP), []);
  assert.ok(appRequests.length > 0 && appRequests.every(({ url, status }) => new URL(url).origin === origin && status === 200));
  assert.equal(appRequests.some(({ url }) => /\/api\//.test(url)), false);
  await appContext.close();
  console.log(
    JSON.stringify(
      {
        version: app.versionName,
        edition,
        permissions,
        onlineEntryPoints: store ? 'absent' : 'present',
        versionCode: app.versionCode,
        sha256: createHash('sha256').update(archive).digest('hex'),
        sharedAssets: true,
        packagedAppFiles: packagedApp.length,
        offlineRequests: requests.length,
        offlineAppRequests: appRequests.length,
        completeReaderImport: 'passed',
        coldMarkdown: 'passed',
        coldMathFonts: 'passed',
        cspViolations: 0,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
