import { useEffect, useState } from 'react';
import { storeEdition } from './edition';
import { onPrivateDataCleared } from './data/session';
import { loadQiqiConversations } from './qiqiChat';
import { readingExplanations, type ReadingExplanation } from './readingExplanations';
import type { ReaderIdentity } from './readerIdentity';

export function useReadingExplanations(
  identity: ReaderIdentity,
  sourceHash?: string,
  visible = true,
) {
  const [values, setValues] = useState<ReadingExplanation[]>([]);
  useEffect(() => {
    // Hidden file tabs do not need to parse chat history on every saved reply.
    if (storeEdition || !visible) {
      setValues([]);
      return;
    }
    let active = true;
    const refresh = () => {
      if (!active) return;
      try {
        setValues(
          readingExplanations(
            loadQiqiConversations(localStorage, identity.userId),
            identity,
            sourceHash,
          ),
        );
      } catch {
        setValues([]);
      }
    };
    const saved = (event: Event) => {
      if ((event as CustomEvent<{ userId: string }>).detail?.userId === identity.userId) refresh();
    };
    const storage = (event: StorageEvent) => {
      if (
        event.key === null ||
        event.key === `codesip:qiqi:v1:${encodeURIComponent(identity.userId)}:conversations`
      )
        refresh();
    };
    const clear = onPrivateDataCleared(() => {
      active = false;
      setValues([]);
    });
    const removed = (event: Event) => {
      const detail = (event as CustomEvent<ReaderIdentity>).detail;
      if (detail?.userId === identity.userId && detail.libraryId === identity.libraryId) {
        active = false;
        setValues([]);
      }
    };
    refresh();
    window.addEventListener('codesip:qiqi-saved', saved);
    window.addEventListener('storage', storage);
    window.addEventListener('codesip:library-removed', removed);
    return () => {
      active = false;
      clear();
      window.removeEventListener('codesip:qiqi-saved', saved);
      window.removeEventListener('storage', storage);
      window.removeEventListener('codesip:library-removed', removed);
    };
  }, [identity.userId, identity.libraryId, identity.path, sourceHash, visible]);
  return values;
}
