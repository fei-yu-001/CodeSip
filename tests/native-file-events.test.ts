import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { observeNativeFiles } from '../web/src/mobile/nativeFileEvents';
import type { NativeFiles } from '../web/src/mobile/nativeFiles';

function environment(t: TestContext) {
  const win = Object.assign(new EventTarget(), { __codesipActive: true });
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const beforeWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const beforeDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: win });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: doc });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => {
    t.mock.timers.reset();
    if (beforeWindow) Object.defineProperty(globalThis, 'window', beforeWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (beforeDocument) Object.defineProperty(globalThis, 'document', beforeDocument);
    else Reflect.deleteProperty(globalThis, 'document');
  });
  return { win, doc, fire: () => win.dispatchEvent(new Event('codesip:files-changed')) };
}
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

test('event-capable file bridge stays idle and reads once on change or foreground', async (t) => {
  const { win, fire } = environment(t);
  let checks = 0;
  const stop = observeNativeFiles({ events: () => true } as NativeFiles, () => {
    checks++;
  });
  await flush();
  assert.equal(checks, 1);
  t.mock.timers.tick(60 * 60 * 1000);
  await flush();
  assert.equal(checks, 1, 'an hour of reading must not poll the native bridge');
  fire();
  await flush();
  assert.equal(checks, 2);
  win.__codesipActive = false;
  win.dispatchEvent(new Event('codesip:activity'));
  fire();
  await flush();
  assert.equal(checks, 2, 'the hidden WebView leaves the file pending');
  win.__codesipActive = true;
  win.dispatchEvent(new Event('codesip:activity'));
  await flush();
  assert.equal(checks, 3, 'resume consumes changes missed in the background');
  stop();
  fire();
  win.dispatchEvent(new Event('focus'));
  await flush();
  assert.equal(checks, 3);
});

test('legacy shell fallback is bounded, stops in background and resumes immediately', async (t) => {
  const { win, doc } = environment(t);
  let checks = 0;
  const stop = observeNativeFiles({} as NativeFiles, () => {
    checks++;
  });
  await flush();
  for (let i = 0; i < 4; i++) {
    t.mock.timers.tick(15000);
    await flush();
  }
  assert.equal(checks, 5, 'four fallback checks per visible minute, plus initial read');
  doc.visibilityState = 'hidden';
  doc.dispatchEvent(new Event('visibilitychange'));
  t.mock.timers.tick(60 * 60 * 1000);
  await flush();
  assert.equal(checks, 5);
  doc.visibilityState = 'visible';
  win.dispatchEvent(new Event('focus'));
  await flush();
  assert.equal(checks, 6);
  stop();
  t.mock.timers.tick(60000);
  await flush();
  assert.equal(checks, 6);
});

test('notifications arriving during a file read are coalesced without losing the last file', async (t) => {
  const { fire } = environment(t);
  let checks = 0;
  let finish!: () => void;
  const stop = observeNativeFiles({ events: () => true } as NativeFiles, async () => {
    checks++;
    if (checks === 1)
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
  });
  fire();
  fire();
  assert.equal(checks, 1);
  finish();
  await flush();
  assert.equal(checks, 2);
  stop();
});

test('unmount during an asynchronous read cancels queued work and legacy fallback', async (t) => {
  const { fire } = environment(t);
  let checks = 0;
  let finish!: () => void;
  const stop = observeNativeFiles({} as NativeFiles, async () => {
    checks++;
    await new Promise<void>((resolve) => {
      finish = resolve;
    });
  });
  fire();
  stop();
  finish();
  await flush();
  t.mock.timers.tick(60000);
  await flush();
  assert.equal(checks, 1);
});
