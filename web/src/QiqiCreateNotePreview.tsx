import { useEffect, useState } from 'react';
import type { QiqiCreateNoteProposal } from './qiqiNoteCreation';

export default function QiqiCreateNotePreview({
  proposal,
  close,
  openNote,
  notify,
}: {
  proposal: QiqiCreateNoteProposal;
  close: () => void;
  openNote: (libraryId: string, path: string) => void;
  notify: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [applied, setApplied] = useState(proposal.applied);
  const [savedTarget, setSavedTarget] = useState<{ libraryId: string; path: string } | null>(
    proposal.applied && proposal.libraryId
      ? { libraryId: proposal.libraryId, path: proposal.path }
      : null,
  );

  useEffect(() => {
    setApplied(proposal.applied);
    setSavedTarget(
      proposal.applied && proposal.libraryId
        ? { libraryId: proposal.libraryId, path: proposal.path }
        : null,
    );
    setError('');
  }, [proposal]);

  if (applied && savedTarget) {
    return (
      <section className="qiqi-edit-preview qiqi-create-note-preview" aria-label="阅读助手笔记已创建">
        <div className="qiqi-preview-head">
          <p>
            {proposal.libraryName} / {savedTarget.path} · 已保存到本机笔记库
          </p>
        </div>
        <div className="qiqi-actions">
          <button type="button" className="button secondary" onClick={close}>
            关闭
          </button>
          <button
            type="button"
            className="button primary"
            onClick={() => openNote(savedTarget.libraryId, savedTarget.path)}
          >
            打开阅读
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="qiqi-edit-preview qiqi-create-note-preview" aria-label="阅读助手新建笔记">
      <div className="qiqi-preview-head">
        <h3>{proposal.overwrites ? '确认覆盖笔记' : '确认新建笔记'}</h3>
        <p>
          {proposal.libraryName} / {proposal.path}
        </p>
        <p>{proposal.summary}</p>
      </div>
      <div className="qiqi-edit-diff">
        <div>
          <strong>内容预览</strong>
          <pre>{proposal.content}</pre>
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="qiqi-actions">
        <button type="button" className="button secondary" disabled={busy} onClick={close}>
          放弃
        </button>
        <button
          type="button"
          className="button primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError('');
            try {
              const target = await proposal.apply();
              setSavedTarget(target);
              setApplied(true);
              notify(proposal.overwrites ? '已更新本机笔记' : '已创建本机笔记');
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : '未能保存笔记');
            } finally {
              setBusy(false);
            }
          }}
        >
          {proposal.overwrites ? '确认覆盖保存' : '确认创建笔记'}
        </button>
      </div>
    </section>
  );
}
