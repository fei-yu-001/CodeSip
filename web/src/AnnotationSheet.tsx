import { storeEdition } from './edition';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDownToLine, ChevronDown, ChevronUp, MessageCircle, Trash2, X } from 'lucide-react';
import { askQiqi } from './qiqiChat';
import { useDismissibleLayer } from './readerNavigation';
import { useQiqiViewport } from './useQiqiViewport';
import { useUpdateGuard } from './useUpdateGuard';
import type { Annotation } from './readerState';
import type { ReaderIdentity } from './readerIdentity';
import type { AnnotationWorkspace } from './useAnnotationWorkspace';

// A two-step bottom drawer: a compact writing height that leaves the upper part
// of the page visible and scrollable, and a taller height for long notes.
export function AnnotationSheet({
  workspace,
  surface,
  identity,
  sourceHash,
  editable,
  code,
  jumpTo,
}: {
  workspace: AnnotationWorkspace;
  surface: RefObject<HTMLElement | null>;
  identity: ReaderIdentity;
  sourceHash?: string;
  editable?: boolean;
  code?: boolean;
  jumpTo?: (line: number) => void;
}) {
  const { target, editing, closeEditor } = workspace;
  const open = !!target;
  const [input, setInput] = useState('');
  const [baseline, setBaseline] = useState<Annotation | null>(null);
  const [tall, setTall] = useState(false);
  const [showQuote, setShowQuote] = useState(false);
  const [discard, setDiscard] = useState<'close' | 'jump' | 'delete'>();
  const dragStart = useRef<number | null>(null);
  const dragged = useRef(false);
  const sheet = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const viewport = useQiqiViewport(open);
  const dirty = !!target && input !== (baseline?.note || '');

  // Leave enough scroll range to bring the last line above the keyboard and sheet.
  useLayoutEffect(() => {
    const reader = surface.current;
    const drawer = sheet.current;
    if (!reader || !drawer || !open) return;
    const measure = () => {
      const top = drawer.parentElement!.getBoundingClientRect().bottom - drawer.offsetHeight;
      const inset = Math.max(0, reader.getBoundingClientRect().bottom - top);
      reader.style.setProperty('--annotation-inset', `${inset}px`);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(reader);
    observer.observe(drawer);
    measure();
    return () => {
      observer.disconnect();
      reader.style.removeProperty('--annotation-inset');
    };
  }, [open, surface, viewport.style?.top, viewport.style?.height]);

  useEffect(() => {
    setDiscard(undefined);
    setShowQuote(false);
    dragStart.current = null;
    if (!target) return;
    setInput(editing?.note || target.draft || '');
    setBaseline(editing ? { ...editing } : null);
    setTall(false);
  }, [target]);
  useEffect(() => {
    workspace.markDirty(dirty);
  }, [dirty, workspace]);
  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus({ preventScroll: true });
  }, [open]);
  const requestClose = () => {
    if (dirty) setDiscard('close');
    else closeEditor();
  };
  const resume = () => {
    setDiscard(undefined);
    inputRef.current?.focus({ preventScroll: true });
  };
  // A system back consumes the history entry. Re-arm it for the discard prompt
  // so backing out of the prompt returns to the same draft.
  useDismissibleLayer(open && !discard, requestClose);
  useDismissibleLayer(open && !!discard, resume);
  useUpdateGuard(dirty ? '请先保存或关闭正在编辑的批注' : undefined);
  useEffect(() => {
    if (!open || discard) return;
    const outside = (event: MouseEvent) => {
      const node = event.target;
      if (!(node instanceof Element) || !node.closest('article.markdown, .cm-editor')) return;
      if (node.closest('a, button, summary, .annotation-strips, .cm-gutters')) return;
      if (!window.getSelection()?.isCollapsed) return;
      requestClose();
    };
    // A touch scroll starts with pointerdown but never produces a tap.
    document.addEventListener('click', outside, true);
    return () => document.removeEventListener('click', outside, true);
  }, [open, dirty, discard]);

  const editorVersion = () => {
    // An acknowledgement of our own unchanged content may advance the version.
    // A remote edit while the drawer is open must still conflict with this draft.
    if (
      baseline &&
      editing &&
      baseline.note === editing.note &&
      baseline.snippet === editing.snippet &&
      baseline.line === editing.line
    )
      return editing.updatedAt ?? baseline.updatedAt;
    return baseline?.updatedAt;
  };
  const save = () => {
    if (!target || !input.trim() || input.length > 10000) return;
    const item: Annotation = {
      id: editing?.id || crypto.randomUUID(),
      line: target.line,
      snippet: target.snippet.slice(0, 2000),
      note: input.trim(),
      createdAt: editing?.createdAt || Date.now(),
      updatedAt: editorVersion(),
      localRev: (editing?.localRev || 0) + 1,
      syncStatus: 'pending',
    };
    if (
      workspace.persist(
        [...workspace.annotations.filter((value) => value.id !== item.id), item].sort(
          (a, b) => a.line - b.line,
        ),
        { type: 'save', item },
      )
    )
      closeEditor();
  };
  const remove = () => {
    if (!editing) return;
    const item: Annotation = {
      ...editing,
      updatedAt: editorVersion(),
      syncStatus: 'deleting',
      pendingDelete: true,
    };
    if (workspace.persist(workspace.annotations, { type: 'delete', item })) closeEditor();
  };
  const jump = () => {
    if (!target || !jumpTo) return;
    closeEditor();
    jumpTo(target.line);
  };

  if (!open) return null;
  return createPortal(
    <div
      className="annotation-sheet-layer"
      style={viewport.style}
      data-keyboard={viewport.keyboardOpen}
      data-short={Number(viewport.style?.height) < 360}
    >
      <section
        ref={sheet}
        className={`annotation-sheet ${tall ? 'expanded' : 'compact'}`}
        role="dialog"
        aria-modal="false"
        aria-label={editing ? '编辑批注' : '添加批注'}
        tabIndex={-1}
      >
        <header className="sheet-head">
          <button
            type="button"
            className="sheet-grip"
            aria-label={tall ? '收起批注编辑' : '展开批注编辑'}
            aria-expanded={tall}
            title={tall ? '收起批注编辑' : '展开批注编辑'}
            onMouseDown={(event) => event.preventDefault()}
            onPointerDown={(event) => {
              if (!event.isPrimary || event.button !== 0) return;
              dragged.current = false;
              dragStart.current = event.clientY;
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerCancel={() => {
              dragStart.current = null;
            }}
            onPointerUp={(event) => {
              if (!event.isPrimary || dragStart.current === null) return;
              const delta = event.clientY - dragStart.current;
              dragStart.current = null;
              dragged.current = Math.abs(delta) > 8;
              if (delta < -32) setTall(true);
              if (delta > 32) {
                if (tall) setTall(false);
                else requestClose();
              }
            }}
            onClick={(event) => {
              if (!dragged.current || !event.detail) setTall(!tall);
            }}
          >
            {tall ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
            <span>
              {code ? `代码批注 · 第 ${target.line} 行` : `笔记批注 · 第 ${target.line} 行`}
            </span>
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label="关闭批注"
            onClick={requestClose}
          >
            <X size={17} />
          </button>
        </header>
        <div className="sheet-body">
          {target.snippet && (
            <button
              type="button"
              className="drawer-snippet"
              aria-label={showQuote ? '收起原文引用' : '展开原文引用'}
              aria-expanded={showQuote}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                if (!showQuote && target.snippet.length > 60) setTall(true);
                setShowQuote(!showQuote);
              }}
            >
              <code>{target.snippet}</code>
              {showQuote ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
          )}
          {editing?.lastError && <p className="annotation-inline-note">{editing.lastError}</p>}
          {editing?.syncStatus === 'conflict' && (
            <div className="annotation-conflict-banner" role="alert">
              <strong>版本冲突</strong>
              <p>服务器版本已改变。选择要保留的版本后，可继续编辑。</p>
              <div className="conflict-actions">
                <button
                  type="button"
                  className="button primary compact"
                  onClick={async () => {
                    if (await workspace.resolveConflict(editing.id, 'local')) closeEditor();
                  }}
                >
                  {editing.pendingDelete ? '确认删除服务器版本' : '保留我的版本'}
                </button>
                <button
                  type="button"
                  className="button secondary compact"
                  onClick={async () => {
                    if (await workspace.resolveConflict(editing.id, 'remote')) closeEditor();
                  }}
                >
                  采用服务器版本
                </button>
              </div>
            </div>
          )}
          {editing &&
            editing.syncStatus !== 'conflict' &&
            (editing.syncStatus === 'pending' ||
              editing.syncStatus === 'deleting' ||
              editing.pendingDelete) && (
              <div className="annotation-status-bar">
                <span className="status-desc">
                  {editing.pendingDelete || editing.syncStatus === 'deleting'
                    ? '待删除同步（离线）'
                    : '待同步草稿（未上传）'}
                </span>
                {workspace.sync && (
                  <button
                    type="button"
                    className="button text-button compact"
                    onClick={() => workspace.sync()}
                  >
                    立即重试同步
                  </button>
                )}
              </div>
            )}
          <textarea
            ref={inputRef}
            className="drawer-input"
            aria-label="批注内容"
            rows={3}
            maxLength={10000}
            readOnly={editing?.syncStatus === 'conflict'}
            placeholder="记录你的理解或疑问"
            value={input}
            onChange={(event) => {
              setInput(event.target.value);
              setDiscard(undefined);
            }}
          />
          {input.length > 10000 && (
            <p role="alert">解释超过批注的 10000 字限制，请精简后保存；完整回答仍保留在对话中。</p>
          )}
        </div>
        {discard ? (
          <footer className="drawer-actions discard-prompt" role="alert">
            <span>批注尚未保存</span>
            <button type="button" className="button secondary" onClick={resume}>
              继续写
            </button>
            <button
              type="button"
              className="button secondary"
              onClick={() => {
                if (discard === 'delete') remove();
                else if (discard === 'jump') jump();
                else closeEditor();
              }}
            >
              {discard === 'delete' ? '放弃并删除' : discard === 'jump' ? '放弃并跳转' : '放弃修改'}
            </button>
          </footer>
        ) : (
          <footer className="drawer-actions">
            {jumpTo && (
              <button
                type="button"
                className="icon-button"
                aria-label="跳转到原文"
                title="跳转到原文"
                onClick={() => (dirty ? setDiscard('jump') : jump())}
              >
                <ArrowDownToLine size={18} />
              </button>
            )}
            {!storeEdition && (
              <button
                type="button"
                className="icon-button qiqi-ask"
                aria-label="问阅读助手"
                title="问阅读助手"
                onClick={() =>
                  askQiqi({
                    identity,
                    sourceHash,
                    editable,
                    line: target.line,
                    snippet: target.snippet,
                    note: input,
                  })
                }
              >
                <MessageCircle size={18} />
              </button>
            )}
            {editing && (
              <button
                type="button"
                className="icon-button"
                aria-label={editing.syncStatus === 'deleting' ? '重试删除' : '删除批注'}
                title={editing.syncStatus === 'deleting' ? '重试删除' : '删除批注'}
                onClick={() => (dirty ? setDiscard('delete') : remove())}
              >
                <Trash2 size={18} />
              </button>
            )}
            <button
              type="button"
              className="button primary"
              disabled={!input.trim() || input.length > 10000 || editing?.syncStatus === 'conflict'}
              onClick={save}
            >
              保存批注
            </button>
          </footer>
        )}
      </section>
    </div>,
    document.body,
  );
}
