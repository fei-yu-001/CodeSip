import test from 'node:test';
import assert from 'node:assert/strict';
const memory = new Map<string, string>();
const events = new EventTarget();
let full = false;
Object.defineProperty(globalThis, 'window', { configurable: true, value: events });
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (full) throw new Error('quota');
      memory.set(key, value);
    },
    removeItem: (key: string) => memory.delete(key),
  },
});
const { documentStore } = await import('../web/src/documentStore');
const { readerKey } = await import('../web/src/readerIdentity');
const identity = { userId: 'synthetic-user', libraryId: 'synthetic-library', path: 'note.md' };
const hash = 'a'.repeat(64);
function reset() {
  full = false;
  events.dispatchEvent(new Event('codesip:private-data-cleared'));
  memory.clear();
  return documentStore(identity);
}
test('confirmed AI changes save only a local copy, preserve the draft base and reject stale previews', () => {
  const store = reset();
  const initial = store.getSnapshot();
  store.applyConfirmedEdit(initial, 'first edit', hash);
  assert.equal(store.getSnapshot().draft?.content, 'first edit');
  assert.equal(store.getSnapshot().draft?.expectedUpdatedAt, null);
  assert.throws(() => store.applyConfirmedEdit(initial, 'stale overwrite', hash), /变化/);
  assert.equal(store.getSnapshot().draft?.content, 'first edit');
});
test('full storage, another tab and session disposal do not apply edits', () => {
  const store = reset();
  const initial = store.getSnapshot();
  full = true;
  assert.throws(() => store.applyConfirmedEdit(initial, 'lost edit', hash), /空间不足/);
  assert.equal(store.getSnapshot(), initial);
  assert.equal(memory.size, 0);
  full = false;
  const key = readerKey('document', identity);
  memory.set(
    key,
    JSON.stringify({
      copy: null,
      draft: { content: 'another tab', baseHash: hash, expectedUpdatedAt: null },
    }),
  );
  assert.throws(() => store.applyConfirmedEdit(initial, 'overwrite', hash), /变化/);
  assert.match(memory.get(key)!, /another tab/);
  store.dispose();
  assert.throws(() => store.applyConfirmedEdit(initial, 'closed account', hash), /变化/);
});

test('undo restores the exact previous draft and refuses newer writes, full storage and ended sessions', () => {
  const store = reset();
  store.change('my previous draft', hash);
  const previous = store.getSnapshot();
  store.applyConfirmedEdit(previous, 'AI edit', hash);
  const applied = store.getSnapshot();
  full = true;
  assert.throws(() => store.restoreConfirmedEdit(applied, previous), /空间不足/);
  assert.equal(store.getSnapshot(), applied);
  full = false;
  store.restoreConfirmedEdit(applied, previous);
  assert.equal(store.getSnapshot().draft?.content, 'my previous draft');
  store.applyConfirmedEdit(store.getSnapshot(), 'AI edit again', hash);
  const second = store.getSnapshot();
  const key = readerKey('document', identity);
  memory.set(key, JSON.stringify({ ...second, draft: { ...second.draft, content: 'newer tab' } }));
  assert.throws(() => store.restoreConfirmedEdit(second, previous), /变化/);
  assert.match(memory.get(key)!, /newer tab/);
  store.dispose();
  assert.throws(() => store.restoreConfirmedEdit(second, previous), /变化/);
});
