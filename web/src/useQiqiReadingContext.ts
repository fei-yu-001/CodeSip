import { useLayoutEffect, useRef } from 'react';
import { storeEdition } from './edition';
import type { ReaderIdentity } from './readerIdentity';
import { qiqiContext, type QiqiContext } from './qiqiChat';

const requestEvent = 'codesip:qiqi-context-request';
export const readingContextChanged = 'codesip:qiqi-reading-changed';

// Only the active reader responds. The getter samples the current selection or
// visible paragraph on demand; reading does not load the chat/agent runtime.
export function useQiqiReadingContext(
  active: boolean,
  identity: ReaderIdentity,
  sourceHash: string | undefined,
  getContext: () => QiqiContext,
) {
  const getter = useRef(getContext);
  getter.current = getContext;
  useLayoutEffect(() => {
    if (storeEdition || !active) return;
    const respond = (event: Event) => {
      const receive = (event as CustomEvent<(context: QiqiContext) => void>).detail;
      receive(qiqiContext(getter.current()));
    };
    window.addEventListener(requestEvent, respond);
    window.dispatchEvent(new Event(readingContextChanged));
    return () => {
      window.removeEventListener(requestEvent, respond);
      window.dispatchEvent(new Event(readingContextChanged));
    };
  }, [active, identity.userId, identity.libraryId, identity.path, sourceHash]);
}

export function currentQiqiReadingContext(userId: string) {
  let context: QiqiContext | undefined;
  window.dispatchEvent(
    new CustomEvent(requestEvent, {
      detail: (value: QiqiContext) => {
        if (value.identity.userId === userId) context = value;
      },
    }),
  );
  return context;
}
