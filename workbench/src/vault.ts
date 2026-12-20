import {
  computeBlobId,
  decryptBlob,
  deriveDedupKey,
  encryptBlob,
  importAesKey,
  unwrapKey,
  type WrappedKey,
} from './crypto';

export const AUTO_LOCK_MS = 15 * 60 * 1000;

// Session-only vault: the data key lives in this object's closure memory and is
// wiped on lock. Nothing here touches localStorage or IndexedDB.
export class Vault {
  private rawDek: Uint8Array | null = null;
  private key: CryptoKey | null = null;
  private dedupKey: Uint8Array | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly onChange: (unlocked: boolean) => void,
    private readonly autoLockMs = AUTO_LOCK_MS,
  ) {}

  get unlocked(): boolean {
    return this.key !== null;
  }

  async unlock(wrapped: WrappedKey, passphrase: string): Promise<boolean> {
    this.lock();
    let raw: Uint8Array;
    try {
      raw = await unwrapKey(wrapped, passphrase);
    } catch {
      return false;
    }
    this.rawDek = raw;
    this.key = await importAesKey(raw);
    this.dedupKey = await deriveDedupKey(raw);
    this.schedule();
    this.onChange(true);
    return true;
  }

  touch(): void {
    if (this.key) this.schedule();
  }

  lock(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const wasUnlocked = this.key !== null;
    this.rawDek?.fill(0);
    this.dedupKey?.fill(0);
    this.rawDek = null;
    this.dedupKey = null;
    this.key = null;
    if (wasUnlocked) this.onChange(false);
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.lock(), this.autoLockMs);
  }

  private requireKey(): CryptoKey {
    if (!this.key) throw new Error('locked');
    return this.key;
  }

  async encrypt(plaintext: Uint8Array): Promise<Uint8Array> {
    return encryptBlob(this.requireKey(), plaintext);
  }

  async decrypt(blob: Uint8Array): Promise<Uint8Array> {
    return decryptBlob(this.requireKey(), blob);
  }

  async blobId(plaintext: Uint8Array): Promise<string> {
    if (!this.dedupKey) throw new Error('locked');
    return computeBlobId(this.dedupKey, plaintext);
  }

  async seal(plaintext: Uint8Array): Promise<{ id: string; blob: Uint8Array }> {
    return { id: await this.blobId(plaintext), blob: await this.encrypt(plaintext) };
  }
}
