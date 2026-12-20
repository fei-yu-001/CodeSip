import { useEffect, useState } from 'react';
import type { QiqiEditProposal } from './qiqiDocumentEdits';
import { sessionSignal } from './data/session';
export default function QiqiEditPreview({
  proposal,
  close,
  notify,
}: {
  proposal: QiqiEditProposal;
  close: () => void;
  notify: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [applied, setApplied] = useState(proposal.applied);
  useEffect(() => {
    setApplied(proposal.applied);
    setError('');
  }, [proposal]);
  if (applied)
    return (
      <section className="qiqi-edit-preview" aria-label="阅读助手修改已保存">
        <p>{proposal.path} · 已保存编辑版</p>
        {error && <p role="alert">{error}</p>}
        <button
          type="button"
          className="button secondary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError('');
            try {
              await proposal.undo(sessionSignal());
              notify('已撤回这次修改');
              close();
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : '未能撤回修改');
            } finally {
              setBusy(false);
            }
          }}
        >
          撤回这次修改
        </button>
      </section>
    );
  return (
    <section className="qiqi-edit-preview" aria-label="阅读助手文档修改">
      <h3>确认文档修改</h3>
      <p>
        {proposal.path} · 第 {proposal.line} 行
      </p>
      <p>{proposal.summary}</p>
      <div className="qiqi-edit-diff">
        <div>
          <strong>修改前</strong>
          <pre>{proposal.oldText}</pre>
        </div>
        <div>
          <strong>修改后</strong>
          <pre>{proposal.newText || '（删除此片段）'}</pre>
        </div>
      </div>
      <p>
        {proposal.localOnly
          ? '确认后保存到本机“我的编辑版”。'
          : '确认后保存到本机“我的编辑版”，点击同步后上传。'}
      </p>
      {error && <p role="alert">{error}</p>}
      <div className="qiqi-actions">
        <button type="button" className="button secondary" disabled={busy} onClick={close}>
          放弃修改
        </button>
        <button
          type="button"
          className="button primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError('');
            try {
              await proposal.apply(sessionSignal());
              notify(
                proposal.localOnly
                  ? '已保存到本机编辑版'
                  : '已保存到本机编辑版，等待同步',
              );
              setApplied(true);
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : '未能保存修改');
            } finally {
              setBusy(false);
            }
          }}
        >
          确认保存编辑版
        </button>
      </div>
    </section>
  );
}
