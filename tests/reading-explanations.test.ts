import test from 'node:test';
import assert from 'node:assert/strict';
import { readingExplanations } from '../web/src/readingExplanations';
import type { QiqiContext, QiqiConversation, QiqiMessage } from '../web/src/qiqiChat';
const identity = { userId: 'user', libraryId: 'library', path: 'source.ts' };
const context: QiqiContext = {
  identity,
  line: 10,
  snippet: 'const value = 1;',
  sourceHash: 'a'.repeat(64),
};
const answer = (id: string, content = id, reference = context): QiqiMessage => ({
  id,
  role: 'assistant',
  content,
  context: reference,
  status: 'complete',
});
const conversation = (...messages: QiqiMessage[]): QiqiConversation => ({
  id: 'thread',
  title: 'Reading',
  messages,
  updatedAt: 1,
});

test('margin shows only completed replies from the exact account, library and file', () => {
  const history = conversation(
    answer('kept'),
    { ...answer('partial'), status: 'stopped' },
    { ...answer('failed'), status: 'error' },
    answer('empty', ' '),
    ...[
      { ...identity, userId: 'other' },
      { ...identity, libraryId: 'other' },
      { ...identity, path: 'other.ts' },
    ].map((other, i) => answer('wrong' + i, 'private', { ...context, identity: other })),
  );
  assert.deepEqual(
    readingExplanations([history], identity).map((v) => v.content),
    ['kept'],
  );
});
test('follow-ups replace the same source card but distinct excerpts and versions remain separate', () => {
  const history = conversation(
    { id: 'q1', role: 'user', content: 'Explain', context },
    answer('first'),
    { id: 'q2', role: 'user', content: 'An example?' },
    answer('latest'),
    answer('other-excerpt', 'Other', { ...context, snippet: 'different' }),
    answer('new-version', 'Updated', { ...context, sourceHash: 'b'.repeat(64) }),
  );
  const result = readingExplanations([history], identity, 'b'.repeat(64));
  assert.equal(result.length, 3);
  assert.equal(result[0].content, 'latest');
  assert.equal(result[0].question, 'An example?');
  assert.equal(result[0].outdated, true);
  assert.equal(result[2].outdated, false);
  assert.equal(result[0].conversationId, 'thread');
});
test('explanations remain ordered by source line without mutating chat history', () => {
  const history = conversation(
    answer('last', 'Last', { ...context, line: 90 }),
    answer('first', 'First', { ...context, line: 1 }),
  );
  const original = JSON.stringify(history);
  assert.deepEqual(
    readingExplanations([history], identity).map((v) => v.context.line),
    [1, 90],
  );
  assert.equal(JSON.stringify(history), original);
  assert.deepEqual(readingExplanations([], identity), []);
});
