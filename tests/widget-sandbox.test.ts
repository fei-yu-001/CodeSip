import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildApp as buildFastifyApp } from '../server/app';
import { buildApp as buildBackendApp } from './helpers/backend';

const sandboxHtmlPath = new URL('../web/public/widget-sandbox.html', import.meta.url);
const sandboxHtml = readFileSync(sandboxHtmlPath, 'utf8');
const scriptMatch = sandboxHtml.match(/<script>([\s\S]*?)<\/script>/);
assert.ok(scriptMatch, 'widget-sandbox.html should contain an inline script');
const sandboxScript = scriptMatch[1];

function createStaticFixture() {
  const root = path.resolve('.local');
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(path.join(root, 'widget-sandbox-static-'));
  writeFileSync(path.join(dir, 'index.html'), '<!doctype html><html><body>app</body></html>');
  writeFileSync(path.join(dir, 'widget-sandbox.html'), sandboxHtml);
  return {
    dir,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

function runSandboxScript({
  origin,
  topLevel = false,
}: {
  origin: string;
  topLevel?: boolean;
}) {
  const windowListeners = new Map<string, Array<(event: any) => void>>();
  const documentListeners = new Map<string, Array<(event: any) => void>>();
  const postedToParent: Array<{ message: any; targetOrigin: string }> = [];
  const rootChildren: any[] = [];
  const appendedScripts: any[] = [];
  const cssProps = new Map<string, string>();
  const timers: Array<ReturnType<typeof setTimeout>> = [];

  class MockEventTarget {
    addEventListener(type: string, listener: (event: any) => void) {
      const bucket = this === mockWindow ? windowListeners : documentListeners;
      const list = bucket.get(type) ?? [];
      list.push(listener);
      bucket.set(type, list);
    }
  }

  const mockParent: any = {
    postMessage(message: any, targetOrigin: string) {
      postedToParent.push({ message, targetOrigin });
    },
  };

  const mockWindow: any = new MockEventTarget();
  mockWindow.origin = origin;
  mockWindow.parent = topLevel ? mockWindow : mockParent;
  mockWindow.postMessage = (message: any, targetOrigin: string) => {
    postedToParent.push({ message, targetOrigin });
  };

  const mockRoot = {
    appendChild(node: any) {
      rootChildren.push(node);
    },
  };

  const mockDocument: any = new MockEventTarget();
  mockDocument.documentElement = {
    scrollHeight: 240,
    style: {
      colorScheme: '',
      setProperty(key: string, value: string) {
        cssProps.set(key, value);
      },
    },
  };
  mockDocument.body = {
    scrollHeight: 240,
    appendChild(node: any) {
      appendedScripts.push(node);
    },
  };
  mockDocument.getElementById = (id: string) => (id === 'widget-root' ? mockRoot : null);
  mockDocument.createElement = (tag: string) => {
    if (tag === 'template') {
      let html = '';
      return {
        set innerHTML(value: string) {
          html = value;
        },
        get innerHTML() {
          return html;
        },
        content: {
          get html() {
            return html;
          },
          querySelectorAll() {
            return [];
          },
        },
      };
    }
    return { tagName: tag.toUpperCase(), textContent: '' };
  };

  const mockSetTimeout = (fn: () => void, ms?: number) => {
    const handle = setTimeout(fn, ms);
    handle.unref();
    timers.push(handle);
    return handle;
  };

  const fn = new Function(
    'window',
    'document',
    'parent',
    'EventTarget',
    'ResizeObserver',
    'setTimeout',
    sandboxScript,
  );
  fn(
    mockWindow,
    mockDocument,
    mockWindow.parent,
    MockEventTarget,
    undefined,
    mockSetTimeout,
  );

  return {
    window: mockWindow,
    parent: mockWindow.parent,
    postedToParent,
    rootChildren,
    appendedScripts,
    cssProps,
    dispatchDOMContentLoaded() {
      for (const listener of windowListeners.get('DOMContentLoaded') ?? []) {
        listener({});
      }
    },
    dispatchMessage(event: { source: unknown; data: unknown }) {
      for (const listener of windowListeners.get('message') ?? []) {
        listener(event);
      }
    },
    cleanup() {
      for (const handle of timers) clearTimeout(handle);
    },
  };
}

test('Fastify serves /widget-sandbox.html with CSP sandbox allow-scripts and COOP same-origin', async (t) => {
  const fixture = createStaticFixture();
  t.after(() => fixture.cleanup());
  const { app } = await buildFastifyApp({
    database: ':memory:',
    setupToken: 'widget-sandbox-fastify-test',
    staticDir: fixture.dir,
    rateLimit: false,
  });
  t.after(() => app.close());
  await app.ready();

  const res = await app.inject({ method: 'GET', url: '/widget-sandbox.html' });
  assert.equal(res.statusCode, 200);
  const csp = String(res.headers['content-security-policy'] ?? '');
  assert.match(csp, /\bsandbox allow-scripts\b/);
  assert.equal(res.headers['cross-origin-opener-policy'], 'same-origin');
  assert.equal(res.headers['x-frame-options'], 'SAMEORIGIN');
});

test('Rust server serves /widget-sandbox.html with CSP sandbox allow-scripts and COOP same-origin', async (t) => {
  const fixture = createStaticFixture();
  t.after(() => fixture.cleanup());
  const { app } = await buildBackendApp({
    database: ':memory:',
    setupToken: 'widget-sandbox-rust-test',
    staticDir: fixture.dir,
    rateLimit: false,
  });
  t.after(() => app.close());
  await app.ready();

  const res = await app.inject({ method: 'GET', url: '/widget-sandbox.html' });
  assert.equal(res.statusCode, 200);
  const csp = String(res.headers['content-security-policy'] ?? '');
  assert.match(csp, /\bsandbox allow-scripts\b/);
  assert.equal(res.headers['cross-origin-opener-policy'], 'same-origin');
  assert.equal(res.headers['x-frame-options'], 'SAMEORIGIN');
});

test('widget-sandbox.html rejects messages from non-opaque origin, top-level window, or non-parent source', (t) => {
  const nonOpaque = runSandboxScript({ origin: 'http://127.0.0.1:4318', topLevel: false });
  t.after(() => nonOpaque.cleanup());
  nonOpaque.dispatchDOMContentLoaded();
  assert.equal(nonOpaque.postedToParent.length, 0);
  nonOpaque.dispatchMessage({
    source: nonOpaque.parent,
    data: { type: 'codesip-widget-render', id: 'w1', code: '<div id="inert-marker">x</div>' },
  });
  assert.equal(nonOpaque.rootChildren.length, 0);

  const topLevel = runSandboxScript({ origin: 'null', topLevel: true });
  t.after(() => topLevel.cleanup());
  topLevel.dispatchDOMContentLoaded();
  assert.equal(topLevel.postedToParent.length, 0);
  topLevel.dispatchMessage({
    source: topLevel.window,
    data: { type: 'codesip-widget-render', id: 'w2', code: '<div id="inert-marker">x</div>' },
  });
  assert.equal(topLevel.rootChildren.length, 0);

  const foreignSource = runSandboxScript({ origin: 'null', topLevel: false });
  t.after(() => foreignSource.cleanup());
  foreignSource.dispatchMessage({
    source: {},
    data: { type: 'codesip-widget-render', id: 'w3', code: '<div id="inert-marker">x</div>' },
  });
  foreignSource.dispatchMessage({
    source: {},
    data: { type: 'codesip-widget-palette', palette: { bg: '#141518' } },
  });
  assert.equal(foreignSource.rootChildren.length, 0);
  assert.equal(foreignSource.cssProps.size, 0);
});

test('widget-sandbox.html posts ready and renders when opaque and embedded by window.parent', (t) => {
  const embedded = runSandboxScript({ origin: 'null', topLevel: false });
  t.after(() => embedded.cleanup());

  embedded.dispatchDOMContentLoaded();
  assert.equal(embedded.postedToParent.length, 1);
  assert.deepEqual(embedded.postedToParent[0], {
    message: { type: 'codesip-widget-ready' },
    targetOrigin: '*',
  });

  embedded.dispatchMessage({
    source: embedded.parent,
    data: {
      type: 'codesip-widget-render',
      id: 'legit-widget',
      code: '<div id="ok">hello</div>',
      palette: { bg: '#141518' },
    },
  });
  assert.equal(embedded.rootChildren.length, 1);
  assert.equal(embedded.rootChildren[0].html, '<div id="ok">hello</div>');
  assert.equal(embedded.cssProps.get('--bg'), '#141518');
  assert.ok(
    embedded.postedToParent.some(
      (entry) =>
        entry.message?.type === 'codesip-widget-height' &&
        entry.message?.id === 'legit-widget',
    ),
  );
});
