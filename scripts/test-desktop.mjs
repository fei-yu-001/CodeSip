// Real WebView2 integration checks using an isolated profile and synthetic Rust DB.
// No production requests, credentials or user documents are needed.
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, writeFile, cp, rm } from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import assert from 'node:assert/strict';
import { chromium, expect, request as playwrightRequest } from '@playwright/test';
import { zipSync, strToU8 } from 'fflate';
import { startRust, readyRust, stopRust } from './rust.mjs';

if (process.platform !== 'win32') throw new Error('WebView2 desktop checks require Windows.');
const project = 'desktop/windows/tests/CodeSip.Desktop.Tests.csproj';
for (const args of [
  ['restore', project, '--locked-mode', '--nologo'],
  ['build', project, '-c', 'Release', '--no-restore', '--nologo'],
]) {
  const result = spawnSync('dotnet', args, { stdio: 'inherit', windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('Desktop test build failed.');
}
const testExe = path.resolve('desktop/windows/tests/bin/Release/net48/CodeSip.Desktop.Tests.exe');
const testRoot = path.dirname(testExe);
await rm(path.join(testRoot, 'www'), { recursive: true, force: true });
await cp(path.resolve('dist/web'), path.join(testRoot, 'www'), { recursive: true });
const policies = spawnSync(testExe, [], { stdio: 'inherit', windowsHide: true });
if (policies.status !== 0) throw new Error('Desktop policy checks failed.');
await mkdir('.local/desktop-20261203', { recursive: true });
const runRoot = await mkdtemp(path.resolve('.local/desktop-20261203/run-'));
const origin = 'https://codesip.ddyu.online';
const localOrigin = 'https://codesip-local.invalid';
const child = startRust({
  HOST: '127.0.0.1',
  PORT: '0',
  NODE_ENV: 'test',
  CODESIP_DB: path.join(runRoot, 'synthetic.sqlite'),
  CODESIP_SETUP_TOKEN: 'desktop-test-setup-key',
  CODESIP_PUBLIC_URL: origin,
  CODESIP_ALLOWED_ORIGINS: localOrigin,
  CODESIP_CROSS_SITE_COOKIES: 'on',
  CODESIP_RATE_LIMIT: 'off',
});
let app;
let browser;
let local;
let api;
let output = '';
let outputCursor = 0;
let context;
const unexpectedRequests = [];
let failDocuments = false;
let probingForeignNavigation = false;
let blockedProbes = 0;
const errors = [];
const checks = [];
async function check(label, action) {
  await action();
  checks.push(label);
  console.log('PASS ' + label);
}
async function expectOutput(pattern) {
  try {
    await expect.poll(() => output.slice(outputCursor), { timeout: 20000 }).toMatch(pattern);
  } catch (error) {
    console.log(output);
    throw error;
  }
  outputCursor = output.length;
}
async function closeApp() {
  if (!app) return;
  const closed = once(app, 'exit');
  app.stdin.write('close\n');
  const timeout = setTimeout(() => app?.kill(), 10000);
  await closed;
  clearTimeout(timeout);
  app = undefined;
  await browser?.close().catch(() => {});
  browser = undefined;
}
try {
  local = await readyRust(child);
  api = await playwrightRequest.newContext({ baseURL: local, extraHTTPHeaders: { origin } });
  const setup = await api.post('/api/auth/setup', {
    data: {
      username: 'desktop-learner',
      password: 'desktop-synthetic-password',
      setupToken: 'desktop-test-setup-key',
    },
  });
  assert.equal(setup.ok(), true);
  const archive = Buffer.from(
    zipSync({
      'README.md': strToU8(
        '# Desktop learning\n\nA synthetic lesson for the Windows reader.\n\n[Next lesson](next.md)\n\n<video src="lesson.mp4"></video>',
      ),
      'next.md': strToU8('# Next lesson\n\nVariables store values.'),
      'Demo.java': strToU8(
        'public class Demo {\n  public static void main(String[] args) {\n    int cups = 2;\n    System.out.println(cups);\n  }\n}\n',
      ),
      'lesson.mp4': new Uint8Array(await readFile('tests/fixtures/reader-media.mp4')),
    }),
  );
  const imported = await api.post('/api/import?kind=code&name=Desktop%20lesson', {
    multipart: {
      file: { name: 'desktop-lesson.zip', mimeType: 'application/zip', buffer: archive },
    },
  });
  assert.equal(imported.ok(), true);
  const id = (await imported.json()).library.id;
  async function launch() {
    const portServer = net.createServer();
    await new Promise((resolve) => portServer.listen(0, '127.0.0.1', resolve));
    const port = portServer.address().port;
    await new Promise((resolve) => portServer.close(resolve));
    output = '';
    outputCursor = 0;
    app = spawn(testExe, ['browser', path.join(runRoot, 'profile')], {
      env: {
        ...process.env,
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --remote-debugging-address=127.0.0.1`,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    app.stdout.on('data', (data) => {
      output += data.toString();
    });
    app.stderr.on('data', (data) => {
      output += data.toString();
    });
    await expectOutput(/READY False False False/);
    await expect
      .poll(
        async () => {
          try {
            return (await fetch(`http://127.0.0.1:${port}/json/version`)).ok;
          } catch {
            return false;
          }
        },
        { timeout: 15000 },
      )
      .toBe(true);
    // Preserve native downloads and visibility; Playwright defaults override both.
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { noDefaults: true });
    context = browser.contexts()[0];
    // This test view starts at about:blank; install interception before any navigation.
    await context.route('**/*', async (route) => {
      const incoming = route.request();
      const url = new URL(incoming.url());
      if (url.origin === localOrigin) {
        if (url.pathname === '/desktop-test-permissions') {
          await route.fulfill({
            status: 200,
            contentType: 'text/html',
            body: '<title>Permission test</title><body>Permission test</body>',
          });
          return;
        }
        await route.continue();
        return;
      }
      if (url.origin !== origin) {
        if (probingForeignNavigation && url.origin === 'https://example.invalid') blockedProbes++;
        else if (url.protocol === 'http:' || url.protocol === 'https:')
          unexpectedRequests.push(url.origin + url.pathname);
        await route.abort();
        return;
      }
      if (failDocuments) {
        await route.abort('internetdisconnected');
        return;
      }
      const headers = { ...incoming.headers(), host: new URL(local).host };
      delete headers['content-length'];
      // Route.fetch targets a synthetic localhost server, never the production host.
      const response = await route.fetch({
        url: local + url.pathname + url.search,
        headers,
        maxRedirects: 0,
      });
      await route.fulfill({ response });
    });
    const page = context.pages()[0];
    await page.addInitScript((serverOrigin) => localStorage.setItem('codesip:server-url', serverOrigin), origin);
    page.on('pageerror', (error) => errors.push(error.message));
    return page;
  }
  let page = await launch();
  await check('real WebView2 opens the complete local reader without a native bridge', async () => {
    await page.goto(localOrigin + '/index.html');
    await expect(page.getByRole('heading', { name: '代码项目', exact: true })).toBeVisible();
    assert.equal(await page.evaluate(() => typeof window.CodeSipQiqi), 'undefined');
  });
  await check('local ZIP import and reading work before connecting a server', async () => {
    const localArchive = Buffer.from(
      zipSync({ 'README.md': strToU8('# Local desktop project' + String.fromCharCode(10, 10) + 'Offline content.') }),
    );
    await page.getByRole('button', { name: '导入项目', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '导入本机代码项目', exact: true });
    await dialog.getByLabel('选择 ZIP 文件或文档').setInputFiles({
      name: 'local-desktop.zip', mimeType: 'application/zip', buffer: localArchive,
    });
    await expect(dialog.getByText('已验证 1 个文件')).toBeVisible();
    await dialog.getByRole('button', { name: '导入并开始阅读', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Local desktop project', exact: true })).toBeVisible();
    assert.equal(await page.evaluate(() => typeof window.CodeSipQiqi), 'undefined');
  });
  await check('optional BYOS login works in the desktop view', async () => {
    await page.getByRole('button', { name: '账号与退出', exact: true }).click();
    await page.getByRole('dialog', { name: '当前账号', exact: true })
      .getByRole('button', { name: '连接同步服务器', exact: true })
      .click();
    await page.getByLabel('同步服务器').fill(origin);
    await page.getByRole('button', { name: '检查服务器地址', exact: true }).click();
    await expect(page.getByRole('heading', { name: '欢迎回来', exact: true })).toBeVisible();
    await page.getByLabel('账号', { exact: true }).fill('desktop-learner');
    await page.getByLabel('密码', { exact: true }).fill('desktop-synthetic-password');
    await page.getByRole('button', { name: '登录并同步', exact: true }).click();
    await expect(page.getByRole('button', { name: '账号与退出', exact: true })).toBeVisible();
  });
  await check('project import accepts a file chosen from the desktop', async () => {
    await page.getByRole('button', { name: '导入项目', exact: true }).click();
    await page.getByLabel('导入目标').selectOption('new');
    await page.getByLabel('名称', { exact: true }).fill('Desktop import verification');
    await page
      .getByLabel('选择 ZIP 文件')
      .setInputFiles({ name: 'desktop-lesson.zip', mimeType: 'application/zip', buffer: archive });
    await page.getByRole('button', { name: '导入并开始阅读' }).click();
    await expect(page.getByRole('heading', { name: 'Desktop learning' })).toBeVisible();
  });
  await check('markdown links and readonly code work at the native window size', async () => {
    await page.goto(`${localOrigin}/index.html#code/${id}?file=README.md`);
    await expect(page.getByRole('heading', { name: 'Desktop learning' })).toBeVisible();
    await page.getByRole('link', { name: 'Next lesson', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Next lesson', exact: true })).toBeVisible();
    await page.evaluate((id) => {
      location.hash = `code/${id}?file=Demo.java`;
    }, id);
    await expect(page.locator('.reader-panel:not([hidden]) .cm-content')).toContainText(
      'int cups = 2',
    );
    await expect(page.locator('.reader-panel:not([hidden]) .cm-content')).toHaveAttribute(
      'contenteditable',
      'false',
    );
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
    );
    await page.screenshot({ path: path.join(runRoot, 'code.png') });
  });
  await check('teaching video plays, seeks, changes speed and pauses when minimized', async () => {
    await page.evaluate((id) => {
      location.hash = `code/${id}?file=README.md`;
    }, id);
    await page.getByRole('button', { name: /加载视频/ }).click();
    const video = page.locator('.reader-panel:not([hidden]) video');
    await expect.poll(() => video.evaluate((el) => el.readyState)).toBeGreaterThanOrEqual(1);
    await video.evaluate(async (el) => {
      el.muted = true;
      await el.play();
    });
    await expect.poll(() => video.evaluate((el) => el.currentTime)).toBeGreaterThan(0);
    await page.getByLabel('lesson.mp4播放速度').selectOption('1.5');
    assert.equal(await video.evaluate((el) => el.playbackRate), 1.5);
    await video.evaluate((el) => {
      el.pause();
      el.currentTime = 1.5;
    });
    await expect.poll(() => video.evaluate((el) => el.currentTime)).toBeCloseTo(1.5, 1);
    await video.evaluate(async (el) => {
      el.currentTime = 0;
      await el.play();
    });
    app.stdin.write('minimize\n');
    await expectOutput(/RESTORED/);
    await expect.poll(() => video.evaluate((el) => el.paused)).toBe(true);
    await page.screenshot({ path: path.join(runRoot, 'lesson.png') });
  });
  await check('project downloads use the native save dialog and preserve file bytes', async () => {
    const destination = path.join(runRoot, 'saved-synthetic.txt');
    const helper = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        path.resolve('desktop/windows/tests/Save-DesktopDialog.ps1'),
        '-AppProcessId',
        String(app.pid),
        '-Destination',
        destination,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
    );
    let helperOutput = '';
    helper.stdout.on('data', (data) => {
      helperOutput += data;
    });
    helper.stderr.on('data', (data) => {
      helperOutput += data;
    });
    const done = once(helper, 'exit');
    await page.evaluate(() => {
      const blob = new Blob(['synthetic desktop download'], { type: 'text/plain' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'synthetic.txt';
      link.textContent = '下载测试文件';
      link.id = 'desktop-test-download';
      document.body.append(link);
    });
    await page.locator('#desktop-test-download').click();
    const [exitCode] = await done;
    if (exitCode !== 0) console.log(output);
    assert.equal(exitCode, 0, helperOutput);
    await expect
      .poll(async () => {
        try {
          return await readFile(destination, 'utf8');
        } catch {
          return '';
        }
      })
      .toBe('synthetic desktop download');
    await page.evaluate(() => {
      const link = document.querySelector('#desktop-test-download');
      URL.revokeObjectURL(link.href);
      link.remove();
    });
  });
  await check('camera access and scripted popup windows remain blocked', async () => {
    await page.setContent('<title>Permission test</title><body>Permission test</body>');
    const result = await page.evaluate(async () => {
      try {
        const media = await navigator.mediaDevices.getUserMedia({ video: true });
        media.getTracks().forEach((track) => track.stop());
        return 'allowed';
      } catch (error) {
        return error.name;
      }
    });
    assert.notEqual(result, 'allowed');
    const before = context.pages().length;
    await page.evaluate(() => {
      window.open('https://example.invalid/desktop-test');
    });
    assert.equal(context.pages().length, before);
  });
  await check('foreign navigation is rejected and the app can return home', async () => {
    probingForeignNavigation = true;
    await page.goto('https://example.invalid/desktop-test').catch(() => {});
    await expectOutput(/NAV-START \d+ True/);
    probingForeignNavigation = false;
    assert.equal(page.url().startsWith(localOrigin), true);
    await page.goto(localOrigin + '/index.html');
  });
  await check('an unavailable BYOS server does not block the local reader', async () => {
    failDocuments = true;
    await page.goto(localOrigin + '/index.html#code');
    await expect(page.getByRole('heading', { name: '代码项目', exact: true })).toBeVisible();
    await page.getByRole('button', { name: '账号与退出', exact: true }).click();
    await page.getByRole('dialog', { name: '当前账号', exact: true })
      .getByRole('button', { name: '连接同步服务器', exact: true })
      .click();
    await page.getByRole('button', { name: '检查服务器地址', exact: true }).click();
    await expect(page.locator('.toast')).toContainText('Failed to fetch');
    await page.getByRole('button', { name: '返回本机空间', exact: true }).click();
    await expect(page.getByRole('heading', { name: '代码项目', exact: true })).toBeVisible();
    failDocuments = false;
  });
  await check('BYOS session and local preferences survive a desktop restart', async () => {
    await page.evaluate(() => {
      localStorage.setItem('desktop-test-marker', 'persisted');
    });
    await closeApp();
    page = await launch();
    await page.goto(localOrigin + '/index.html');
    await expect(page.getByRole('button', { name: '账号与退出', exact: true })).toBeVisible();
    await expect(page.locator('.profile strong')).toHaveText('desktop-learner');
    assert.equal(
      await page.evaluate(() => localStorage.getItem('desktop-test-marker')),
      'persisted',
    );
  });
  assert.deepEqual(unexpectedRequests, []);
  assert.deepEqual(errors, []);
  await writeFile(
    path.join(runRoot, 'results.json'),
    JSON.stringify(
      {
        passed: checks,
        blockedNavigationProbes: blockedProbes,
        unexpectedNetworkRequests: unexpectedRequests,
        pageErrors: errors,
        webview: await browser.version(),
      },
      null,
      2,
    ),
  );
  console.log(`Desktop results: ${runRoot}`);
} finally {
  await closeApp();
  await api?.dispose();
  await stopRust(child);
}
