import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LiveAnnouncerProvider, useLiveAnnouncer } from '../shared/ui/LiveAnnouncer.tsx';
import { FormField } from '../shared/ui/FormField.tsx';

test('LiveAnnouncerProvider renders persistent polite role="status" and assertive role="alert" sr-only regions', () => {
  const html = renderToStaticMarkup(
    createElement(LiveAnnouncerProvider, null, createElement('main', null, 'content')),
  );
  assert.match(
    html,
    /<div role="status" aria-live="polite" aria-atomic="true" class="sr-only" data-live-announcer="polite"><\/div>/,
  );
  assert.match(
    html,
    /<div role="alert" aria-live="assertive" aria-atomic="true" aria-hidden="true" class="sr-only" data-live-announcer="assertive"><\/div>/,
  );
});

test('useLiveAnnouncer returns safe no-op helpers outside provider', () => {
  let api: ReturnType<typeof useLiveAnnouncer> | undefined;
  function Probe() {
    api = useLiveAnnouncer();
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  assert.ok(api);
  assert.doesNotThrow(() => {
    api!.announce('hello', 'polite');
    api!.clear();
  });
});

test('FormField binds stable label htmlFor, id, hint, aria-invalid, aria-describedby, and role="alert" error', () => {
  const validHtml = renderToStaticMarkup(
    createElement(FormField, {
      id: 'vault-passphrase',
      label: '主口令',
      hint: '输入主口令',
      children: (controlProps) => createElement('input', { ...controlProps, type: 'password' }),
    }),
  );
  assert.match(validHtml, /<label for="vault-passphrase">主口令<\/label>/);
  assert.match(validHtml, /id="vault-passphrase"/);
  assert.match(validHtml, /aria-describedby="vault-passphrase-hint"/);
  assert.doesNotMatch(validHtml, /aria-invalid=/);
  assert.doesNotMatch(validHtml, /role="alert"/);

  const invalidHtml = renderToStaticMarkup(
    createElement(FormField, {
      id: 'vault-passphrase',
      label: '主口令',
      hint: '输入主口令',
      error: '口令无法解开数据密钥',
      children: (controlProps) => createElement('input', { ...controlProps, type: 'password' }),
    }),
  );
  assert.match(invalidHtml, /aria-invalid="true"/);
  assert.match(invalidHtml, /aria-describedby="vault-passphrase-error vault-passphrase-hint"/);
  assert.match(
    invalidHtml,
    /<p id="vault-passphrase-error" role="alert" class="form-error">口令无法解开数据密钥<\/p>/,
  );
});

test('FormField generates a stable id with useId when no explicit id is passed', () => {
  const html = renderToStaticMarkup(
    createElement(FormField, {
      label: '密码',
      error: '密码错误',
      children: (controlProps) => createElement('input', { ...controlProps, type: 'password' }),
    }),
  );
  const labelFor = html.match(/<label for="([^"]+)">/)?.[1];
  const inputId = html.match(/<input id="([^"]+)"/)?.[1];
  const errorId = html.match(/<p id="([^"]+)" role="alert"/)?.[1];
  assert.ok(labelFor && labelFor.length > 0);
  assert.equal(labelFor, inputId);
  assert.equal(errorId, `${labelFor}-error`);
  assert.ok(html.includes(`aria-describedby="${errorId}"`));
  assert.ok(html.includes('aria-invalid="true"'));
});
