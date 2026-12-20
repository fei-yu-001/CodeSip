import { argon2id } from 'hash-wasm';

export interface KdfParams {
  memorySize: number;
  iterations: number;
  parallelism: number;
}

export interface WrappedKey {
  version: 1;
  kdf: 'argon2id';
  salt: string;
  params: KdfParams;
  nonce: string;
  ciphertext: string;
}

const KDF_DEFAULTS: KdfParams = { memorySize: 19456, iterations: 2, parallelism: 1 };
const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const BLOB_VERSION = 1;
const BLOB_AES_GCM = 1;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let index = 0; index < bytes.length; index++) binary += String.fromCharCode(bytes[index]);
  return btoa(binary);
}

export function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export function base64Url(bytes: Uint8Array): string {
  return base64(bytes).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function fromBase64Url(value: string): Uint8Array {
  const padded = value.replaceAll('-', '+').replaceAll('_', '/');
  return fromBase64(padded + '='.repeat((4 - (value.length % 4)) % 4));
}

// Fresh ArrayBuffer-backed copy so Web Crypto accepts the bytes as BufferSource.
function view(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(bytes);
}

async function deriveKek(
  passphrase: string,
  salt: Uint8Array,
  params: KdfParams,
): Promise<Uint8Array> {
  return argon2id({
    password: encoder.encode(passphrase),
    salt: view(salt),
    parallelism: params.parallelism,
    iterations: params.iterations,
    memorySize: params.memorySize,
    hashLength: KEY_BYTES,
    outputType: 'binary',
  });
}

export async function importAesKey(raw: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', view(raw), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function wrapKey(rawDek: Uint8Array, passphrase: string): Promise<WrappedKey> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const params = { ...KDF_DEFAULTS };
  const kek = await deriveKek(passphrase, salt, params);
  const key = await importAesKey(kek);
  kek.fill(0);
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, view(rawDek)),
  );
  return {
    version: 1,
    kdf: 'argon2id',
    salt: base64(salt),
    params,
    nonce: base64(nonce),
    ciphertext: base64(ciphertext),
  };
}

export async function wrapNewKey(
  passphrase: string,
): Promise<{ wrapped: WrappedKey; rawDek: Uint8Array }> {
  const rawDek = crypto.getRandomValues(new Uint8Array(KEY_BYTES));
  const wrapped = await wrapKey(rawDek, passphrase);
  return { wrapped, rawDek };
}

export async function unwrapKey(wrapped: WrappedKey, passphrase: string): Promise<Uint8Array> {
  if (wrapped.kdf !== 'argon2id' || wrapped.version !== 1) throw new Error('unsupported-key');
  const kek = await deriveKek(passphrase, fromBase64(wrapped.salt), wrapped.params);
  const key = await importAesKey(kek);
  kek.fill(0);
  try {
    const raw = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: view(fromBase64(wrapped.nonce)) },
      key,
      view(fromBase64(wrapped.ciphertext)),
    );
    const bytes = new Uint8Array(raw);
    if (bytes.length !== KEY_BYTES) throw new Error('bad-key');
    return bytes;
  } catch {
    throw new Error('passphrase');
  }
}

// Self-contained ciphertext: version | algorithm | nonce | ciphertext+tag.
export async function encryptBlob(key: CryptoKey, plaintext: Uint8Array): Promise<Uint8Array> {
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, view(plaintext)),
  );
  const output = new Uint8Array(2 + NONCE_BYTES + ciphertext.length);
  output[0] = BLOB_VERSION;
  output[1] = BLOB_AES_GCM;
  output.set(nonce, 2);
  output.set(ciphertext, 2 + NONCE_BYTES);
  return output;
}

export async function decryptBlob(key: CryptoKey, blob: Uint8Array): Promise<Uint8Array> {
  if (
    blob.length < 2 + NONCE_BYTES + 16 ||
    blob[0] !== BLOB_VERSION ||
    blob[1] !== BLOB_AES_GCM
  ) {
    throw new Error('blob-format');
  }
  const nonce = blob.subarray(2, 2 + NONCE_BYTES);
  const ciphertext = blob.subarray(2 + NONCE_BYTES);
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: view(nonce) }, key, view(ciphertext));
    return new Uint8Array(plain);
  } catch {
    throw new Error('blob-integrity');
  }
}

export async function deriveDedupKey(rawDek: Uint8Array): Promise<Uint8Array> {
  const base = await crypto.subtle.importKey('raw', view(rawDek), 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: view(encoder.encode('codesip-dedup-v1')),
      info: view(encoder.encode('blob-id')),
    },
    base,
    256,
  );
  return new Uint8Array(bits);
}

export async function computeBlobId(dedupKey: Uint8Array, plaintext: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    view(dedupKey),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, view(plaintext)));
  return Array.from(mac, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function createShareSnapshot(text: string): Promise<{ blob: Uint8Array; key: string }> {
  const rawKey = crypto.getRandomValues(new Uint8Array(KEY_BYTES));
  const key = await importAesKey(rawKey);
  const blob = await encryptBlob(key, encoder.encode(text));
  return { blob, key: base64Url(rawKey) };
}

export async function decryptShareSnapshot(fragmentKey: string, blob: Uint8Array): Promise<string> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(fragmentKey)) throw new Error('key-format');
  const rawKey = fromBase64Url(fragmentKey);
  if (rawKey.length !== KEY_BYTES) throw new Error('key-format');
  const key = await importAesKey(rawKey);
  return decoder.decode(await decryptBlob(key, blob));
}

export function parseShareKey(hash: string): string | null {
  const match = /(?:^#|&)k=([A-Za-z0-9_-]+)/.exec(hash);
  return match ? match[1] : null;
}
