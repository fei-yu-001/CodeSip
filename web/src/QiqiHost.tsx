import { lazy, Suspense, useEffect, useState } from 'react';
import type { QiqiContext } from './qiqiChat';
const QiqiPanel = lazy(() => import('./QiqiPanel'));
// Capture the first invocation while the chat chunk loads; reading does not mount chat stores.
export default function QiqiHost({
  userId,
  notify,
}: {
  userId: string;
  notify: (message: string) => void;
}) {
  const [launch, setLaunch] = useState<{ context?: QiqiContext; nonce: number }>();
  useEffect(() => {
    let nonce = 0;
    const open = () => setLaunch({ nonce: ++nonce });
    const attach = (event: Event) => {
      const context = (event as CustomEvent<QiqiContext>).detail;
      if (context?.identity.userId === userId) setLaunch({ context, nonce: ++nonce });
    };
    window.addEventListener('codesip:open-qiqi', open);
    window.addEventListener('codesip:ask-qiqi', attach);
    return () => {
      window.removeEventListener('codesip:open-qiqi', open);
      window.removeEventListener('codesip:ask-qiqi', attach);
    };
  }, [userId]);
  return launch ? (
    <Suspense fallback={<span role="status">正在打开七七…</span>}>
      <QiqiPanel userId={userId} notify={notify} launch={launch} />
    </Suspense>
  ) : null;
}
