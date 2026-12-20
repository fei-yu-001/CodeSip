import { useEffect, useState } from 'react';
import { Check, X } from 'lucide-react';
import type { QiqiAnnotationProposal } from './qiqiChat';

export default function QiqiAnnotationPreview({
  proposal,
  confirm,
  discard,
  saved,
  undo,
}: {
  proposal?: QiqiAnnotationProposal;
  confirm: () => Promise<boolean>;
  discard: () => void;
  saved?: boolean;
  undo: () => Promise<boolean>;
}) {
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'undoing'>('idle');
  const [error, setError] = useState('');
  useEffect(() => {
    setState(saved ? 'saved' : 'idle');
    setError('');
  }, [proposal, saved]);
  if (!proposal && !saved) return null;
  const accept = async () => {
    setState('saving');
    setError('');
    try {
      if (await confirm()) setState('saved');
      else {
        setState('idle');
        setError('本机批注未能保存，请检查存储空间后重试');
      }
    } catch (cause) {
      setState('idle');
      setError(cause instanceof Error ? cause.message : '批注未能保存');
    }
  };
  const revert = async () => {
    setState('undoing');
    setError('');
    try {
      if (await undo()) {
        setState('idle');
        discard();
      } else {
        setState('saved');
        setError('未能撤回这条批注，请从原文批注列表删除');
      }
    } catch {
      setState('saved');
      setError('未能撤回这条批注，请从原文批注列表删除');
    }
  };
  return (
    <section className="qiqi-edit-preview" aria-label="阅读助手批注预览">
      <h3>{state === 'saved' ? '批注已保存' : '确认批注'}</h3>
      <p>
        {proposal?.context.identity.path} · 第 {proposal?.line} 行
      </p>
      {proposal?.snippet && <blockquote>{proposal.snippet}</blockquote>}
      <pre className="qiqi-annotation-proposal">{proposal?.note}</pre>
      {error && <p role="alert">{error}</p>}
      <div className="qiqi-actions">
        {state === 'saved' ? (
          <button type="button" className="button secondary" onClick={() => void revert()}>
            撤回这条批注
          </button>
        ) : (
          <>
            <button
              type="button"
              className="button secondary"
              disabled={state === 'saving'}
              onClick={discard}
            >
              放弃
            </button>
            <button
              type="button"
              className="button primary"
              disabled={state === 'saving'}
              onClick={() => void accept()}
            >
              {state === 'saving' ? (
                '正在保存…'
              ) : (
                <>
                  <Check size={14} /> 确认保存批注
                </>
              )}
            </button>
          </>
        )}
        {state !== 'saved' && (
          <button type="button" className="icon-button" aria-label="关闭批注预览" onClick={discard}>
            <X size={16} />
          </button>
        )}
      </div>
    </section>
  );
}
