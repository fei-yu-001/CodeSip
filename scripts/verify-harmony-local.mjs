// Exercise a cold offline launch with the bytes from the HAP and the ArkTS resource
// interceptor. Chromium and the document bridge stand in for ArkWeb and the phone.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { unzipSync, strFromU8 } from 'fflate';
import { chromium, expect } from '@playwright/test';

const hap = process.argv[2];
if (!hap) throw new Error('Usage: node scripts/verify-harmony-local.mjs <signed.hap>');
const archive = await readFile(hap);
const prefix = 'resources/rawfile/local-reader/';
const files = unzipSync(archive, {
  filter: ({ name }) => name === 'module.json' || name.startsWith(prefix),
});
const { app, module } = JSON.parse(strFromU8(files['module.json']));
assert.equal(app.bundleName, 'online.ddyu.codesip');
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
const packaged = Object.keys(files).filter(
  (name) => name.startsWith(prefix) && !name.endsWith('/'),
);
for (const file of packaged)
  assert.equal(respond(`${origin}/${file.slice(prefix.length)}`, 'GET').status, 200, file);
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
  console.log(
    JSON.stringify(
      {
        version: app.versionName,
        versionCode: app.versionCode,
        sha256: createHash('sha256').update(archive).digest('hex'),
        packagedFiles: packaged.length,
        offlineRequests: requests.length,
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
