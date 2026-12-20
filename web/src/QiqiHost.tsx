import { currentQiqiReadingContext } from './useQiqiReadingContext';
import { lazy, Suspense, useEffect, useState } from 'react';
import type { QiqiContext } from './qiqiChat';
const QiqiPanel = lazy(() => import('./QiqiPanel'));
// Capture the first invocation while the chat chunk loads; reading does not mount chat stores.
export default function QiqiHost({
  userId,
  reading,
  bottomControls,
  notify,
}: {
  userId: string;
  reading: boolean;
  bottomControls?: 'document' | 'focus' | 'navigation';
  notify: (message: string) => void;
}) {
  const [launch, setLaunch] = useState<{
    context?: QiqiContext;
    conversationId?: string;
    reading: boolean;
    nonce: number;
  }>();
  useEffect(() => {
    let nonce = 0;
    const open = () =>
      setLaunch({ context: currentQiqiReadingContext(userId), reading, nonce: ++nonce });
    const attach = (event: Event) => {
      const context = (event as CustomEvent<QiqiContext>).detail;
      if (context?.identity.userId === userId)
        setLaunch({ context, reading: true, nonce: ++nonce });
    };
    const resume = (event: Event) => {
      const detail = (event as CustomEvent<{ conversationId: string; context: QiqiContext }>)
        .detail;
      if (detail?.context?.identity.userId === userId && typeof detail.conversationId === 'string')
        setLaunch({ ...detail, reading: true, nonce: ++nonce });
    };
    window.addEventListener('codesip:resume-qiqi', resume);
    window.addEventListener('codesip:open-qiqi', open);
    window.addEventListener('codesip:ask-qiqi', attach);
    return () => {
      window.removeEventListener('codesip:resume-qiqi', resume);
      window.removeEventListener('codesip:open-qiqi', open);
      window.removeEventListener('codesip:ask-qiqi', attach);
    };
  }, [userId, reading]);
  return launch ? (
    <Suspense fallback={<span role="status">正在打开阅读助手…</span>}>
      <QiqiPanel userId={userId} notify={notify} launch={launch} bottomControls={bottomControls} />
    </Suspense>
  ) : null;
}
