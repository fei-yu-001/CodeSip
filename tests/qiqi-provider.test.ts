import test from 'node:test';
import assert from 'node:assert/strict';
import { assistantModels } from '../web/src/qiqiProviders';
import { emptyQiqiConfig, qiqiEndpoint, streamQiqi } from '../web/src/qiqiChat';

test('an unconfigured assistant has no gateway, credential or model', () => {
  const config = emptyQiqiConfig();
  assert.equal(config.name, '阅读助手');
  assert.equal(config.apiKey, '');
  assert.equal(config.baseUrl, '');
  assert.equal(config.model, '');
  assert.deepEqual(config.models, []);
  assert.throws(() => qiqiEndpoint(config.baseUrl), /填写完整/);
});

test('model IDs keep their spelling and order within the configuration limits', () => {
  assert.deepEqual(assistantModels([' team/a ', '', 'Model-1', 'team/a']), ['team/a', 'Model-1']);
  assert.throws(() => assistantModels(['a'.repeat(201)]), /200/);
  assert.throws(() => assistantModels(Array.from({ length: 41 }, (_, index) => String(index))), /40/);
});

test('a configured gateway receives the chosen model with the key only in its request header', async () => {
  const baseUrl = 'https://model.example/v1';
  for (const model of ['team/a', 'Model-1']) {
    await streamQiqi({
      config: { baseUrl, model, apiKey: 'synthetic-key', rememberKey: false },
      messages: [{ id: 'question', role: 'user', content: '合成测试问题' }],
      signal: new AbortController().signal,
      onText: () => {},
      fetcher: async (url, init) => {
        assert.equal(url, qiqiEndpoint(baseUrl));
        assert.equal(JSON.parse(String(init?.body)).model, model);
        assert.equal(String(init?.body).includes('synthetic-key'), false);
        assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer synthetic-key');
        return Response.json({ choices: [{ message: { content: '合成回答' } }] });
      },
    });
  }
});
