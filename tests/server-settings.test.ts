import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeServerUrl } from '../web/src/serverSettings';

test('custom sync server URLs must be HTTPS origins without paths or credentials', () => {
  assert.equal(normalizeServerUrl('https://codesip.example/', 'codesip-local.invalid'), 'https://codesip.example');
  assert.equal(normalizeServerUrl('http://127.0.0.1:4318', 'codesip-local.invalid'), 'http://127.0.0.1:4318');
  for (const value of [
    'http://codesip.example',
    'https://user:pass@codesip.example',
    'https://codesip.example/base',
    'https://codesip.example?x=1',
    'not a URL',
  ])
    assert.throws(() => normalizeServerUrl(value, 'codesip-local.invalid'));
});

test('a local app cannot be configured as its own sync server', () => {
  assert.throws(() => normalizeServerUrl('https://codesip-local.invalid', 'codesip-local.invalid'));
});
