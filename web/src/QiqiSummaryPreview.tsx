import { useState, type FormEvent } from 'react';
import { Check, LoaderCircle, Trash2, X } from 'lucide-react';
import type { Library, Manifest } from '../../shared/types';
import { manifestKey, removeLibraryCache } from './data/libraryRepository';
import { readerIdentities, removeLibraryReaderData } from './readerIdentity';
import { commitLocalImport, prepareLocalImport } from './localImport';
import { LOCAL_USER } from './localAccount';
import { cached } from './data/localCache';
import type { QiqiContext } from './qiqiChat';
import type { QiqiEditProposal } from './qiqiDocumentEdits';

export default function QiqiSummaryPreview({
  context,
  content,
  close,
  notify,
}: {
  context?: QiqiContext;
  content: string;
  close: () => void;
  notify: (message: string) => void;
}) {
  const [title, setTitle] = useState('阅读总结');
  const [draft, setDraft] = useState(content);
  const [saved, setSaved] = useState<Library | QiqiEditProposal>();
  const [append, setAppend] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || saved || (!append && !title.trim()) || !draft.trim()) return;
    setBusy(true);
    setError('');
    try {
      if (append && context) {
        const { prepareDocumentEdit } = await import('./qiqiDocumentEdits');
        const signal = new AbortController().signal;
        const document = await prepareDocumentEdit(context, signal);
        const proposal = await document.appendSummary(draft);
        await proposal.apply(signal);
        setSaved(proposal);
        notify('阅读总结已追加到我的编辑版');
        return;
      }
      const safe = title
        .trim()
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')
        .slice(0, 80);
      const plan = await prepareLocalImport(`${safe}.md`, new TextEncoder().encode(draft), 'notes');
      const result = await commitLocalImport(LOCAL_USER, plan, {
        conflicts: 'overwrite',
      });
      setSaved(result.library);
      notify('阅读总结已保存为本机笔记');
      window.dispatchEvent(new Event('codesip:local-library-changed'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '阅读总结保存失败');
    } finally {
      setBusy(false);
    }
  };
  const undo = async () => {
    if (!saved || busy) return;
    setBusy(true);
    setError('');
    try {
      if ('undo' in saved) {
        await saved.undo(new AbortController().signal);
      } else {
        const current = await cached<Manifest>(manifestKey(LOCAL_USER, saved.id));
        if (
          current?.library.revision !== saved.revision ||
          readerIdentities('document', LOCAL_USER.id, saved.id).length ||
          readerIdentities('annotations', LOCAL_USER.id, saved.id).length
        )
          throw new Error('总结笔记已有改动，请在本机空间核对');
        await removeLibraryCache(LOCAL_USER, saved.id);
        removeLibraryReaderData(LOCAL_USER.id, saved.id);
      }
      setSaved(undefined);
      notify('已撤回阅读总结');
      window.dispatchEvent(new Event('codesip:local-library-changed'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '撤回失败');
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="qiqi-edit-preview qiqi-summary-preview" onSubmit={save}>
      <header className="qiqi-summary-header">
        <h3>{saved ? '总结已保存' : '阅读总结草稿'}</h3>
        <button
          type="button"
          className="icon-button"
          aria-label="关闭总结预览"
          disabled={busy}
          onClick={close}
        >
          <X size={16} />
        </button>
      </header>
      {saved ? (
        <>
          <p>{'path' in saved ? saved.path + ' · 我的编辑版' : saved.name + ' · 本机笔记'}</p>
          {error && <p role="alert">{error}</p>}
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={() => void undo()}
          >
            {busy ? <LoaderCircle className="spin" size={15} /> : <Trash2 size={15} />}
            撤回这份总结
          </button>
        </>
      ) : (
        <>
          {context?.editable && (
            <label>
              保存位置
              <select
                aria-label="总结保存位置"
                disabled={busy}
                value={append ? 'append' : 'new'}
                onChange={(event) => setAppend(event.target.value === 'append')}
              >
                <option value="new">新建本机笔记</option>
                <option value="append">追加到我的编辑版 · {context.identity.path}</option>
              </select>
            </label>
          )}
          {!append && (
            <label>
              笔记标题
              <input
                aria-label="总结笔记标题"
                value={title}
                maxLength={80}
                onChange={(event) => setTitle(event.target.value)}
              />
            </label>
          )}
          <label>
            总结内容预览
            <textarea
              aria-label="总结内容预览"
              rows={8}
              maxLength={500000}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
            />
          </label>
          {error && <p role="alert">{error}</p>}
          <div className="qiqi-actions">
            <button type="button" className="button secondary" disabled={busy} onClick={close}>
              放弃
            </button>
            <button type="submit" className="button primary" disabled={busy || !draft.trim()}>
              {busy ? <LoaderCircle className="spin" size={15} /> : <Check size={15} />}
              {append ? '确认追加到编辑版' : '确认保存为本机笔记'}
            </button>
          </div>
        </>
      )}
    </form>
  );
}
