import { useUpdateGuard } from './useUpdateGuard';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Trash2, MessageCircle } from 'lucide-react';
import { type Annotation, type ReaderIdentity, useAnnotations } from './readerState';
import Modal from './Modal';
import { askQiqi } from './qiqiChat';
import { useDismissibleLayer } from './readerNavigation';
import { useReadingExplanations } from './useReadingExplanations';
import { useQiqiViewport } from './useQiqiViewport';
import './reading-margins.css';
const ReadingExplanationCard = lazy(() => import('./ReadingExplanationCard'));

export interface AnnotationTarget {
  line: number;
  snippet: string;
  id?: string;
  draft?: string;
}
export function AnnotationPanel({
  identity,
  sourceHash,
  target,
  setTarget,
  notify,
  code = false,
  listOpen = false,
  closeList = () => {},
  jumpTo,
  editable = false,
  active = true,
  onReferenceLines,
  referenceRequest,
}: {
  identity: ReaderIdentity;
  sourceHash?: string;
  target: AnnotationTarget | null;
  setTarget: (target: AnnotationTarget | null) => void;
  notify: (message: string) => void;
  code?: boolean;
  listOpen?: boolean;
  closeList?: () => void;
  jumpTo?: (target: AnnotationTarget) => void;
  editable?: boolean;
  active?: boolean;
  onReferenceLines?: (lines: number[]) => void;
  referenceRequest?: { line: number };
}) {
  const { annotations, persist, error, legacy, sync, resolveConflict } = useAnnotations(
    identity,
    notify,
    code,
  );
  const explanations = useReadingExplanations(identity, sourceHash, active);
  const [explanationId, setExplanationId] = useState<string>();
  const explanation = explanations.find((value) => value.id === explanationId);
  const referenceLines = useMemo(
    () =>
      [
        ...new Set([
          ...annotations
            .filter((value) => !value.pendingDelete && value.syncStatus !== 'deleting')
            .map((value) => value.line),
          ...explanations.filter((value) => !value.outdated).map((value) => value.context.line),
        ]),
      ].sort((a, b) => a - b),
    [annotations, explanations],
  );
  useEffect(() => {
    onReferenceLines?.(referenceLines);
  }, [referenceLines, onReferenceLines]);
  useEffect(() => {
    if (!active) setExplanationId(undefined);
  }, [active]);
  const [input, setInput] = useState('');
  const [baseline, setBaseline] = useState<Annotation | null>(null);
  const [legacyOpen, setLegacyOpen] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const editing = annotations.find((item) => item.id === target?.id);
  const open = active && (!!target || legacyOpen);
  const canSwitchReference = () => {
    if (open && input !== (baseline?.note || '')) {
      notify('请先保存或关闭正在编辑的批注');
      return false;
    }
    return true;
  };
  useEffect(() => {
    if (!referenceRequest || !active || !canSwitchReference()) return;
    const item = annotations.find(
      (value) =>
        value.line === referenceRequest.line &&
        !value.pendingDelete &&
        value.syncStatus !== 'deleting',
    );
    setExplanationId(undefined);
    if (item) setTarget({ line: item.line, snippet: item.snippet, id: item.id });
    else {
      setTarget(null);
      setExplanationId(
        explanations.find(
          (value) => !value.outdated && value.context.line === referenceRequest.line,
        )?.id,
      );
    }
  }, [referenceRequest]);
  const viewport = useQiqiViewport(open);
  useDismissibleLayer(listOpen && !open, closeList);
  useDismissibleLayer(open, () => {
    setTarget(null);
    setLegacyOpen(false);
  });
  useEffect(() => {
    setInput(editing?.note || target?.draft || '');
    setBaseline(editing ? { ...editing } : null);
  }, [target]);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    (editing ? panelRef.current : inputRef.current)?.focus({ preventScroll: true });
    const trap = (event: KeyboardEvent) => {
      if (!legacyOpen || event.key !== 'Tab' || !panelRef.current?.contains(document.activeElement))
        return;
      const items = panelRef.current?.querySelectorAll<HTMLElement>(
        'button:not(:disabled), textarea',
      );
      if (!items?.length) return;
      const first = items[0],
        last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', trap);
    return () => {
      document.removeEventListener('keydown', trap);
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [open]);
  const close = () => {
    setTarget(null);
    setLegacyOpen(false);
  };
  useUpdateGuard(
    target && input !== (baseline?.note || '') ? '请先保存或关闭正在编辑的批注' : undefined,
  );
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
      persist(
        [...annotations.filter((value) => value.id !== item.id), item].sort(
          (a, b) => a.line - b.line,
        ),
        { type: 'save', item },
      )
    ) {
      close();
    }
  };
  return (
    <>
      <aside className="reader-annotations reader-margin" aria-label="阅读批注">
        <div className="reader-margin-heading" title="批注与七七解释">
          <MessageCircle size={16} />
          <span className="reader-margin-label">批注与解释</span>
        </div>
        {error && <p role="alert">{error}</p>}
        <div className="annotations-pills">
          {annotations.map((item) => (
            <button
              key={item.id}
              type="button"
              title={`L${item.line} · ${item.note}`}
              className={`annotation-pill status-${item.syncStatus || 'synced'}`}
              aria-expanded={target?.id === item.id}
              onClick={() => {
                if (target?.id !== item.id && !canSwitchReference()) return;
                setExplanationId(undefined);
                setTarget(
                  target?.id === item.id
                    ? null
                    : { line: item.line, snippet: item.snippet, id: item.id },
                );
              }}
            >
              <MessageCircle size={15} aria-hidden="true" />
              <strong>L{item.line}</strong>
              <span className="reader-margin-label">{item.note}</span>
              <span className="reader-margin-label">
                {item.syncStatus === 'deleting'
                  ? '待删除'
                  : item.syncStatus === 'conflict'
                    ? '冲突'
                    : item.syncStatus === 'pending'
                      ? '草稿'
                      : '已同步'}
              </span>
              {(item.syncStatus === 'pending' || item.syncStatus === 'conflict') && (
                <span
                  className="reader-margin-status"
                  aria-label={item.syncStatus === 'conflict' ? '批注有冲突' : '批注待同步'}
                />
              )}
            </button>
          ))}
          {explanations.map((value) => (
            <button
              key={value.id}
              type="button"
              className="reader-explanation-pin"
              aria-label={`查看第 ${value.context.line} 行七七解释`}
              aria-expanded={explanationId === value.id}
              title={`L${value.context.line} · 七七解释${value.outdated ? ' · 原文已更新' : ''}`}
              onClick={() => {
                if (!canSwitchReference()) return;
                close();
                setExplanationId(explanationId === value.id ? undefined : value.id);
              }}
            >
              <span aria-hidden="true">AI</span>
              <strong>L{value.context.line}</strong>
            </button>
          ))}
        </div>
        {legacy.length > 0 && (
          <button
            className="legacy-annotations-button"
            type="button"
            onClick={() => setLegacyOpen(true)}
          >
            查看旧版批注（{legacy.length}）
          </button>
        )}
      </aside>
      {active && explanation && !open && (
        <Suspense fallback={<span role="status">正在显示解释…</span>}>
          <ReadingExplanationCard
            value={explanation}
            close={() => setExplanationId(undefined)}
            jumpTo={
              jumpTo
                ? () => {
                    setExplanationId(undefined);
                    requestAnimationFrame(() => jumpTo(explanation.context));
                  }
                : undefined
            }
            save={() => {
              setExplanationId(undefined);
              setTarget({
                line: explanation.context.line,
                snippet: explanation.context.snippet,
                draft: explanation.content,
              });
            }}
          />
        </Suspense>
      )}
      {listOpen &&
        !open &&
        createPortal(
          <Modal title="批注列表" close={closeList} scrimClassName="reader-sheet-scrim">
            <div className="reader-annotation-list">
              {error && <p role="alert">{error}</p>}
              {!annotations.length && (
                <p className="editor-help">还没有批注。选中文字后，点底部“批注”记录想法。</p>
              )}
              {annotations.map((item) => (
                <div key={item.id}>
                  <button
                    type="button"
                    className="annotation-list-item"
                    onClick={() => {
                      closeList();
                      setTarget({ line: item.line, snippet: item.snippet, id: item.id });
                    }}
                  >
                    <span>
                      第 {item.line} 行 ·{' '}
                      {item.syncStatus === 'pending'
                        ? '待同步'
                        : item.syncStatus === 'conflict'
                          ? '有冲突'
                          : item.syncStatus === 'deleting'
                            ? '待删除'
                            : '已同步'}
                    </span>
                    <blockquote>{item.snippet}</blockquote>
                    <p>{item.note}</p>
                  </button>
                  {jumpTo && (
                    <button
                      type="button"
                      className="button secondary compact"
                      aria-label={`跳转到第 ${item.line} 行`}
                      onClick={() => {
                        closeList();
                        requestAnimationFrame(() =>
                          jumpTo({ line: item.line, snippet: item.snippet, id: item.id }),
                        );
                      }}
                    >
                      跳转到原文
                    </button>
                  )}
                </div>
              ))}
            </div>
          </Modal>,
          document.body,
        )}
      {open &&
        createPortal(
          <div className="annotation-float-layer" style={viewport.style}>
            {legacyOpen && <div className="bottom-sheet-backdrop" onClick={close} />}
            <div
              ref={panelRef}
              className="code-annotation-drawer annotation-side-card"
              tabIndex={-1}
              role="dialog"
              aria-modal={legacyOpen}
              aria-label={legacyOpen ? '导入旧版批注' : editing ? '编辑批注' : '添加批注'}
            >
              <div className="drawer-header">
                <strong>
                  {legacyOpen
                    ? '旧版批注'
                    : `${code ? '代码批注' : '笔记批注'} · 第 ${target!.line} 行`}
                </strong>
                <button type="button" className="icon-button" aria-label="关闭批注" onClick={close}>
                  <X size={18} />
                </button>
              </div>
              {legacyOpen ? (
                <div className="drawer-body">
                  <p className="annotation-help">
                    旧记录没有项目归属。确认属于当前文件后导入，原记录会保留。
                  </p>
                  {legacy.map((item) => (
                    <div className="legacy-annotation" key={item.id}>
                      <blockquote>{item.snippet || `第 ${item.line} 行`}</blockquote>
                      <p>{item.note}</p>
                      <button
                        className="button secondary"
                        onClick={() => {
                          if (
                            persist(
                              [...annotations, item].sort((a, b) => a.line - b.line),
                              { type: 'save', item },
                            )
                          )
                            notify('已导入当前文件');
                        }}
                      >
                        导入此条
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <>
                  {target!.snippet && (
                    <div className="drawer-snippet">
                      <code>{target!.snippet}</code>
                    </div>
                  )}
                  <div className="drawer-body">
                    {editing?.syncStatus === 'conflict' && (
                      <div className="annotation-conflict-banner" role="alert">
                        <strong>版本冲突</strong>
                        <p>服务器版本已改变。选择要保留的版本后，可继续编辑。</p>
                        <div className="conflict-actions">
                          <button
                            type="button"
                            className="button primary compact"
                            onClick={async () => {
                              if (await resolveConflict(editing.id, 'local')) close();
                            }}
                          >
                            {editing.pendingDelete ? '确认删除服务器版本' : '保留我的版本'}
                          </button>
                          <button
                            type="button"
                            className="button secondary compact"
                            onClick={async () => {
                              if (await resolveConflict(editing.id, 'remote')) close();
                            }}
                          >
                            采用服务器版本
                          </button>
                        </div>
                      </div>
                    )}
                    {editing?.syncStatus === 'deleting' && (
                      <div className="annotation-deleting-banner" role="alert">
                        该批注已标记为待从自习室删除（离线保留）。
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
                          {sync && (
                            <button
                              type="button"
                              className="button text-button compact"
                              onClick={() => sync()}
                            >
                              立即重试同步
                            </button>
                          )}
                        </div>
                      )}
                    <p className="annotation-help">
                      {editing?.syncStatus === 'pending'
                        ? '本机草稿（未同步到自习室）。'
                        : editing?.syncStatus === 'synced'
                          ? '已同步到自习室。'
                          : '支持在线同步自习室与离线本机草稿。原文保持只读。'}
                    </p>
                    {editing?.lastError && (
                      <p className="annotation-help" role="status">
                        {editing.lastError}
                      </p>
                    )}
                    <textarea
                      ref={inputRef}
                      className="drawer-input"
                      aria-label="批注内容"
                      rows={4}
                      maxLength={10000}
                      readOnly={editing?.syncStatus === 'conflict'}
                      placeholder="记录你的理解或疑问"
                      value={input}
                      onChange={(event) => setInput(event.target.value)}
                    />
                    {input.length > 10000 && (
                      <p role="alert">
                        解释超过批注的 10000 字限制，请精简后保存；完整回答仍保留在对话中。
                      </p>
                    )}
                  </div>
                  <div className="drawer-actions">
                    {jumpTo && target && (
                      <button
                        type="button"
                        className="button secondary"
                        onClick={() => {
                          const destination = target;
                          close();
                          closeList();
                          requestAnimationFrame(() => jumpTo(destination));
                        }}
                      >
                        跳转到原文
                      </button>
                    )}
                    <button
                      type="button"
                      className="button secondary qiqi-ask"
                      onClick={() =>
                        askQiqi({
                          identity,
                          sourceHash,
                          editable,
                          line: target!.line,
                          snippet: target!.snippet,
                          note: input,
                        })
                      }
                    >
                      <MessageCircle size={14} />
                      问七七
                    </button>
                    {editing && (
                      <button
                        type="button"
                        className="button secondary"
                        onClick={() => {
                          const deleteItem: Annotation = {
                            ...(baseline || editing),
                            updatedAt: editorVersion(),
                            syncStatus: 'deleting',
                            pendingDelete: true,
                          };
                          if (persist(annotations, { type: 'delete', item: deleteItem })) close();
                        }}
                      >
                        <Trash2 size={14} />
                        {editing.syncStatus === 'deleting' ? '重试删除' : '删除批注'}
                      </button>
                    )}
                    <button
                      type="button"
                      className="button primary"
                      disabled={
                        !input.trim() ||
                        input.length > 10000 ||
                        !!error ||
                        editing?.syncStatus === 'conflict'
                      }
                      onClick={save}
                    >
                      保存批注
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
