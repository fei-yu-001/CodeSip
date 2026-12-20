import { wrapNewKey, type WrappedKey } from './crypto';
import { notes, type NoteBenchmark } from './demo';
import { Vault } from './vault';

// Prototype vault: notes are encrypted at runtime with a fresh data key wrapped
// by a demo passphrase. Metadata and body share one encrypted blob per note.
export const DEMO_PASSPHRASE = 'codesip';

export interface SealedNote {
  id: string;
  slug: string;
  blob: Uint8Array;
}

export interface DecryptedNotePayload {
  title: string;
  folder: string;
  breadcrumb: string[];
  tags: string[];
  updated: string;
  benchmark?: NoteBenchmark;
  body: string;
}

export interface DemoVault {
  wrapped: WrappedKey;
  notes: SealedNote[];
}

let pending: Promise<DemoVault> | null = null;

async function build(): Promise<DemoVault> {
  const { wrapped } = await wrapNewKey(DEMO_PASSPHRASE);
  const vault = new Vault(() => {}, 60_000);
  await vault.unlock(wrapped, DEMO_PASSPHRASE);
  try {
    const sealed: SealedNote[] = [];
    for (const note of notes) {
      const payload: DecryptedNotePayload = {
        title: note.title,
        folder: note.folder,
        breadcrumb: note.breadcrumb,
        tags: note.tags,
        updated: note.updated,
        ...(note.benchmark ? { benchmark: note.benchmark } : {}),
        body: note.body,
      };
      const plaintext = new TextEncoder().encode(JSON.stringify(payload));
      const { id, blob } = await vault.seal(plaintext);
      sealed.push({ id, slug: note.id, blob });
    }
    return { wrapped, notes: sealed };
  } finally {
    vault.lock();
  }
}

export function loadDemoVault(): Promise<DemoVault> {
  if (!pending) pending = build();
  return pending;
}
