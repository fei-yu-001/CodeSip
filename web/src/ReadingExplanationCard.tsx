import { lazy, Suspense } from 'react';
import { X } from 'lucide-react';
import type { ReadingExplanation } from './readingExplanations';
import { resumeQiqi } from './qiqiChat';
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
  return (
    <section
      className="annotation-inline-body reading-explanation-card"
      role="dialog"
      aria-modal="false"
      aria-label={`第 ${value.context.line} 行阅读助手解释`}
    >
      <header className="drawer-header">
        <strong>阅读助手解释 · L{value.context.line}</strong>
        <button type="button" className="icon-button" aria-label="收起阅读助手解释" onClick={close}>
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
          继续问阅读助手
        </button>
      </footer>
    </section>
  );
}
