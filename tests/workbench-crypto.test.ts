import test from 'node:test';
import assert from 'node:assert/strict';
import {
  base64,
  base64Url,
  computeBlobId,
  createShareSnapshot,
  decryptBlob,
  decryptShareSnapshot,
  deriveDedupKey,
  encryptBlob,
  fromBase64,
  fromBase64Url,
  importAesKey,
  parseShareKey,
  unwrapKey,
  wrapKey,
  wrapNewKey,
} from '../workbench/src/crypto';
import { Vault } from '../workbench/src/vault';
import { DEMO_PASSPHRASE, loadDemoVault } from '../workbench/src/demoVault';
import { notes as demoNotes } from '../workbench/src/demo';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

test('workbench base64 helpers round-trip binary data', () => {
  const bytes = new Uint8Array([0, 1, 127, 128, 200, 254, 255]);
  assert.deepEqual(fromBase64(base64(bytes)), bytes);
  const url = base64Url(bytes);
  assert.ok(!url.includes('+') && !url.includes('/') && !url.includes('='));
  assert.deepEqual(fromBase64Url(url), bytes);
  assert.equal(parseShareKey('#k=abc_DEF-123'), 'abc_DEF-123');
  assert.equal(parseShareKey('#other=1&k=xyz'), 'xyz');
  assert.equal(parseShareKey(''), null);
  assert.equal(parseShareKey('#token=abc'), null);
});

test('workbench envelope key wraps and unwraps only with the right passphrase', async () => {
  const { wrapped, rawDek } = await wrapNewKey('correct horse');
  assert.equal(wrapped.kdf, 'argon2id');
  assert.equal(wrapped.version, 1);
  assert.equal(wrapped.params.memorySize, 19456);
  assert.notEqual(base64(rawDek), wrapped.ciphertext);
  const opened = await unwrapKey(wrapped, 'correct horse');
  assert.deepEqual(opened, rawDek);
  await assert.rejects(unwrapKey(wrapped, 'wrong horse'), /passphrase/);
  const tampered = { ...wrapped, ciphertext: base64(new Uint8Array(48)) };
  await assert.rejects(unwrapKey(tampered, 'correct horse'), /passphrase/);
  await assert.rejects(
    unwrapKey({ ...wrapped, kdf: 'scrypt' as 'argon2id' }, 'correct horse'),
    /unsupported-key/,
  );
});

test('workbench blobs are self-contained AES-GCM ciphertexts with random nonces', async () => {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const key = await importAesKey(raw);
  const plaintext = encoder.encode('代码与笔记，静心细读');
  const first = await encryptBlob(key, plaintext);
  const second = await encryptBlob(key, plaintext);
  assert.notDeepEqual(first, second);
  assert.equal(first[0], 1);
  assert.equal(first[1], 1);
  assert.equal(decoder.decode(await decryptBlob(key, first)), '代码与笔记，静心细读');
  assert.equal(decoder.decode(await decryptBlob(key, second)), '代码与笔记，静心细读');
  const tampered = new Uint8Array(first);
  tampered[tampered.length - 1] ^= 1;
  await assert.rejects(decryptBlob(key, tampered), /blob-integrity/);
  await assert.rejects(decryptBlob(key, new Uint8Array([2, 1, 0])), /blob-format/);
  await assert.rejects(decryptBlob(key, first.subarray(0, 20)), /blob-format/);
});

test('workbench blob ids are deterministic within one user domain', async () => {
  const { rawDek } = await wrapNewKey('pass');
  const dedupKey = await deriveDedupKey(rawDek);
  const other = await deriveDedupKey(crypto.getRandomValues(new Uint8Array(32)));
  const a = encoder.encode('same plaintext');
  const b = encoder.encode('same plaintext!');
  const idA = await computeBlobId(dedupKey, a);
  assert.match(idA, /^[0-9a-f]{64}$/);
  assert.equal(await computeBlobId(dedupKey, a), idA);
  assert.notEqual(await computeBlobId(dedupKey, b), idA);
  assert.notEqual(await computeBlobId(other, a), idA);
});

test('workbench share snapshots decrypt only with the fragment key', async () => {
  const { blob, key } = await createShareSnapshot('# 标题\n\n正文');
  assert.match(key, /^[A-Za-z0-9_-]{43}$/);
  const parsed = parseShareKey(`#k=${key}`);
  assert.equal(parsed, key);
  assert.equal(await decryptShareSnapshot(parsed!, blob), '# 标题\n\n正文');
  const wrong = (await createShareSnapshot('other')).key;
  await assert.rejects(decryptShareSnapshot(wrong, blob), /blob-integrity/);
  await assert.rejects(decryptShareSnapshot('short', blob), /key-format/);
});

test('workbench vault keeps the key in memory and wipes it on lock', async () => {
  const { wrapped } = await wrapNewKey('vault-pass');
  const events: boolean[] = [];
  const vault = new Vault((unlocked) => events.push(unlocked), 5000);
  assert.equal(vault.unlocked, false);
  await assert.rejects(vault.encrypt(encoder.encode('x')), /locked/);
  assert.equal(await vault.unlock(wrapped, 'nope'), false);
  assert.equal(vault.unlocked, false);
  assert.equal(await vault.unlock(wrapped, 'vault-pass'), true);
  assert.equal(vault.unlocked, true);
  const plaintext = encoder.encode('secret note');
  const { id, blob } = await vault.seal(plaintext);
  assert.match(id, /^[0-9a-f]{64}$/);
  assert.equal(decoder.decode(await vault.decrypt(blob)), 'secret note');
  vault.lock();
  assert.equal(vault.unlocked, false);
  assert.deepEqual(events, [true, false]);
  await assert.rejects(vault.decrypt(blob), /locked/);
  await assert.rejects(vault.blobId(plaintext), /locked/);
  vault.lock();
  assert.deepEqual(events, [true, false]);
});

test('workbench vault auto-locks after inactivity and touch extends the window', async () => {
  const { wrapped } = await wrapNewKey('vault-pass');
  const events: boolean[] = [];
  const vault = new Vault((unlocked) => events.push(unlocked), 60);
  await vault.unlock(wrapped, 'vault-pass');
  await new Promise((resolve) => setTimeout(resolve, 30));
  vault.touch();
  await new Promise((resolve) => setTimeout(resolve, 35));
  assert.equal(vault.unlocked, true);
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(vault.unlocked, false);
  assert.deepEqual(events, [true, false]);
});

test('workbench demo vault seals notes with the demo passphrase', async () => {
  const data = await loadDemoVault();
  const vault = new Vault(() => {}, 5000);
  assert.equal(await vault.unlock(data.wrapped, 'wrong'), false);
  assert.equal(await vault.unlock(data.wrapped, DEMO_PASSPHRASE), true);
  try {
    assert.equal(data.notes.length, demoNotes.length);
    for (const [index, sealed] of data.notes.entries()) {
      const plain = await vault.decrypt(sealed.blob);
      const meta = JSON.parse(decoder.decode(plain)) as { title: string; body: string };
      assert.equal(meta.title, demoNotes[index].title);
      assert.equal(meta.body, demoNotes[index].body);
      assert.equal(await vault.blobId(plain), sealed.id);
    }
  } finally {
    vault.lock();
  }
});
