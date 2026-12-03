import test from 'node:test';
import assert from 'node:assert/strict';
import { readerKey } from '../web/src/readerIdentity';
import { invalidatePrivateData } from '../web/src/data/session';
let full = false;
class MemoryStorage implements Storage {
  [key: string]: any;
  get length() {
    return Object.keys(this).length;
  }
  getItem(key: string) {
    return Object.hasOwn(this, key) ? String(this[key]) : null;
  }
  setItem(key: string, value: string) {
    if (full) throw new DOMException('synthetic full storage', 'QuotaExceededError');
    this[key] = String(value);
  }
  removeItem(key: string) {
    delete this[key];
  }
  clear() {
    for (const key of Object.keys(this)) delete this[key];
  }
  key(index: number) {
    return Object.keys(this)[index] ?? null;
  }
}
const storage = new MemoryStorage();
Object.defineProperty(globalThis, 'window', { configurable: true, value: new EventTarget() });
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
const {
  documentStore,
  documentPendingCount,
  syncLibraryDocumentCopies,
  mergeLibraryDocumentCopies,
} = await import('../web/src/documentStore');
const identity = { userId: 'owner', libraryId: 'synthetic', path: 'note.md' };
const hash = 'a'.repeat(64);
const nativeFetch = globalThis.fetch;
test.afterEach(() => {
  invalidatePrivateData();
  storage.clear();
  full = false;
  globalThis.fetch = nativeFetch;
});
test('a first draft that cannot reach storage remains pending and retries through library sync', async () => {
  const store = documentStore(identity);
  let requests = 0;
  globalThis.fetch = async (_url, init) => {
    requests++;
    const body = JSON.parse(String(init?.body));
    return Response.json({ copy: { ...body, updatedAt: 123 } });
  };
  full = true;
  assert.equal(store.change('memory-only draft', hash), false);
  assert.equal(storage.getItem(readerKey('document', identity)), null);
  assert.equal(documentPendingCount(identity.userId), 1);
  await assert.rejects(
    syncLibraryDocumentCopies(identity.userId, identity.libraryId),
    /1 份编辑版/,
  );
  assert.equal(requests, 0);
  assert.equal(store.getSnapshot().draft?.content, 'memory-only draft');
  full = false;
  await syncLibraryDocumentCopies(identity.userId, identity.libraryId);
  assert.equal(requests, 1);
  assert.equal(documentPendingCount(identity.userId), 0);
  assert.equal(store.getSnapshot().copy?.content, 'memory-only draft');
});
test('library synchronization reports a new edit made during an upload as still pending', async () => {
  const store = documentStore(identity);
  store.change('first', hash);
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    store.change('newer edit', hash);
    return Response.json({ copy: { ...body, updatedAt: 123 } });
  };
  await assert.rejects(
    syncLibraryDocumentCopies(identity.userId, identity.libraryId),
    /1 份编辑版/,
  );
  assert.equal(documentPendingCount(identity.userId), 1);
  assert.equal(store.getSnapshot().draft?.content, 'newer edit');
  assert.equal(store.getSnapshot().draft?.expectedUpdatedAt, 123);
});
test('memory-only drafts are included in remote merges without crossing account or library boundaries', () => {
  const local = documentStore(identity);
  const other = documentStore({ ...identity, userId: 'other' });
  const separate = documentStore({ ...identity, libraryId: 'other-library' });
  full = true;
  local.change('mine', hash);
  other.change('another account', hash);
  separate.change('another library', hash);
  full = false;
  // A remote deletion also visits the in-memory draft and persists it when storage recovers.
  mergeLibraryDocumentCopies(identity.userId, identity.libraryId, []);
  assert.equal(JSON.parse(storage.getItem(readerKey('document', identity))!).draft.content, 'mine');
  assert.equal(other.getSnapshot().draft?.content, 'another account');
  assert.equal(separate.getSnapshot().draft?.content, 'another library');
  assert.equal(documentPendingCount('owner'), 2);
  assert.equal(documentPendingCount('other'), 1);
  window.dispatchEvent(new CustomEvent('codesip:library-removed', { detail: identity }));
  storage.removeItem(readerKey('document', identity));
  assert.equal(documentPendingCount('owner'), 1);
  invalidatePrivateData();
  assert.equal(documentPendingCount('owner'), 0);
  assert.equal(documentPendingCount('other'), 0);
});
