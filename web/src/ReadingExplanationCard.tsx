import { lazy, Suspense, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import type { ReadingExplanation } from './readingExplanations';
import { resumeQiqi } from './qiqiChat';
import { useDismissibleLayer } from './readerNavigation';
import { useQiqiViewport } from './useQiqiViewport';
const QiqiAnswer = lazy(() => import('./QiqiAnswer'));

export default function ReadingExplanationCard({
  value,
  close,
  jumpTo,
  save,
}: {
  value: ReadingExplanation;
  close: () => void;
  jumpTo?: () => void;
  save: () => void;
}) {
  const ref = useRef<HTMLElement>(null);
  const viewport = useQiqiViewport(true);
  useDismissibleLayer(true, close);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.focus({ preventScroll: true });
    return () => {
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  return createPortal(
    <div className="annotation-float-layer" style={viewport.style}>
      <section
        ref={ref}
        className="reading-explanation-card"
        role="dialog"
        aria-modal="false"
        aria-label={`第 ${value.context.line} 行七七解释`}
        tabIndex={-1}
      >
        <header className="drawer-header">
          <strong>七七解释 · L{value.context.line}</strong>
          <button type="button" className="icon-button" aria-label="收起七七解释" onClick={close}>
            <X size={18} />
          </button>
        </header>
        {value.outdated && <p role="status">原文已更新，这条解释对应之前的版本。</p>}
        <details className="reading-explanation-source">
          <summary>引用原文</summary>
          <pre>{value.context.snippet}</pre>
        </details>
        <p className="reading-explanation-question">{value.question}</p>
        <div className="reading-explanation-answer">
          <Suspense fallback={<p role="status">正在显示解释…</p>}>
            <QiqiAnswer content={value.content} />
          </Suspense>
        </div>
        <footer className="drawer-actions">
          {jumpTo && !value.outdated && (
            <button type="button" className="button secondary" onClick={jumpTo}>
              跳转到原文
            </button>
          )}
          {!value.outdated && (
            <button type="button" className="button secondary" onClick={save}>
              另存为批注
            </button>
          )}
          <button
            type="button"
            className="button primary"
            onClick={() => {
              close();
              resumeQiqi(value.conversationId, value.context);
            }}
          >
            继续问七七
          </button>
        </footer>
      </section>
    </div>,
    document.body,
  );
}
