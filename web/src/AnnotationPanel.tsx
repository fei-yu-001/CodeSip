import { useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Search, X } from 'lucide-react';
import { storeEdition } from './edition';
import { askQiqi } from './qiqiChat';
import Modal from './Modal';
import { useDismissibleLayer } from './readerNavigation';
import { AnnotationSheet } from './AnnotationSheet';
import { ExpandedAnnotation, stripItems, type StripActions } from './AnnotationStrip';
import ReadingExplanationCard from './ReadingExplanationCard';
import type { ReaderIdentity } from './readerIdentity';
import { LOCAL_USER_ID } from './localAccount';
import type { AnnotationWorkspace } from './useAnnotationWorkspace';
import './reading-margins.css';

export type { AnnotationTarget } from './useAnnotationWorkspace';
export function AnnotationPanel({
  workspace,
  surface,
  identity,
  sourceHash,
  editable,
  code,
  notify,
  jumpTo,
}: {
  workspace: AnnotationWorkspace;
  surface: RefObject<HTMLElement | null>;
  identity: ReaderIdentity;
  sourceHash?: string;
  editable?: boolean;
  code?: boolean;
  notify: (message: string) => void;
  jumpTo?: (line: number) => void;
}) {
  const { listOpen, setListOpen, legacyOpen, setLegacyOpen } = workspace;
  const [query, setQuery] = useState('');
  const search = query.trim().toLowerCase();
  const closeList = () => {
    setQuery('');
    setListOpen(false);
  };
  const matches = listOpen && search ? workspace.annotations.filter((item) =>
    String(item.line) === search.replace(/^l/, '') ||
    item.snippet?.toLowerCase().includes(search) || item.note.toLowerCase().includes(search)
  ) : workspace.annotations;
  const sheetOpen = !!workspace.target;
  const expandedItem =
    workspace.expanded && !sheetOpen && !listOpen && !legacyOpen
      ? stripItems(workspace).find((item) => item.key === workspace.expanded)
      : undefined;
  useDismissibleLayer(listOpen && !sheetOpen, closeList);
  useDismissibleLayer(legacyOpen && !sheetOpen, () => setLegacyOpen(false));
  useDismissibleLayer(!!expandedItem, workspace.closeExpanded);
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  const expandedKey = expandedItem?.key;
  useEffect(() => {
    if (!expandedKey) return;
    const armedAt = performance.now();
    const onOutsideClick = (event: MouseEvent) => {
      // The click that opened the card must not immediately close it.
      if (event.timeStamp <= armedAt) return;
      const node = event.target;
      if (!(node instanceof Element)) return;
      if (
        node.closest(
          '.annotation-popover-card, .annotation-strips, .cm-gutters, .cm-reading-reference, [data-reading-reference], a, button, summary',
        )
      )
        return;
      if (!window.getSelection()?.isCollapsed) return;
      workspaceRef.current.toggle(expandedKey);
    };
    document.addEventListener('click', onOutsideClick);
    return () => document.removeEventListener('click', onOutsideClick);
  }, [expandedKey]);
  const detailActions: StripActions = {
    workspace,
    userId: identity.userId,
    ask: (value) => askQiqi({ identity, sourceHash, editable, ...value }),
    jumpTo,
    remove: (item) => {
      workspace.closeExpanded();
      workspace.persist(workspace.annotations, {
        type: 'delete',
        item: { ...item, syncStatus: 'deleting', pendingDelete: true },
      });
    },
    retry: () => {
      void workspace.sync?.();
    },
  };
  return (
    <>
      {listOpen &&
        !sheetOpen &&
        createPortal(
          <Modal
            title="批注列表"
            close={closeList}
            scrimClassName="reader-sheet-scrim"
          >
            <div className="reader-annotation-list">
              {workspace.error && <p role="alert">{workspace.error}</p>}
              {!workspace.annotations.length && (
                <p className="editor-help">还没有批注。选中文字后，点底部“批注”记录想法。</p>
              )}
              {workspace.annotations.length > 0 && (
                <label className="file-filter annotation-filter">
                  <Search size={16} />
                  <input type="search" aria-label="筛选批注" placeholder="行号、原文或批注" value={query}
                    onChange={(event) => setQuery(event.target.value)} />
                </label>
              )}
              {search && !matches.length && <p role="status">没有匹配的批注</p>}
              {matches.map((item) => (
                <div key={item.id}>
                  <button
                    type="button"
                    className="annotation-list-item"
                    onClick={() => {
                      closeList();
                      workspace.openEditor(item.id);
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
                            : identity.userId === LOCAL_USER_ID
                              ? '本机'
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
                        requestAnimationFrame(() => jumpTo(item.line));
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
      {legacyOpen &&
        !sheetOpen &&
        createPortal(
          <Modal
            title="旧版批注"
            close={() => setLegacyOpen(false)}
            scrimClassName="reader-sheet-scrim"
          >
            <div className="drawer-body">
              <div className="legacy-modal-head">
                <p className="annotation-help">
                  旧记录没有项目归属。确认属于当前文件后导入，原记录会保留。
                </p>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="关闭批注"
                  onClick={() => setLegacyOpen(false)}
                >
                  <X size={16} />
                </button>
              </div>
              {workspace.legacy.map((item) => (
                <div className="legacy-annotation" key={item.id}>
                  <blockquote>{item.snippet || `第 ${item.line} 行`}</blockquote>
                  <p>{item.note}</p>
                  <button
                    className="button secondary"
                    onClick={() => {
                      if (
                        workspace.persist(
                          [...workspace.annotations, item].sort((a, b) => a.line - b.line),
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
          </Modal>,
          document.body,
        )}
      {expandedItem && (
        <div className="annotation-popover-layer">
          <div className="annotation-popover-card">
            {expandedItem.annotation ? (
              <ExpandedAnnotation annotation={expandedItem.annotation} actions={detailActions} />
            ) : !storeEdition && expandedItem.explanation ? (
              <ReadingExplanationCard
                value={expandedItem.explanation}
                close={workspace.closeExpanded}
                jumpTo={
                  jumpTo &&
                  (() => {
                    workspace.closeExpanded();
                    jumpTo(expandedItem.line);
                  })
                }
                save={() =>
                  workspace.openCreate({
                    line: expandedItem.line,
                    snippet: expandedItem.explanation!.context.snippet,
                    draft: expandedItem.explanation!.content,
                  })
                }
              />
            ) : null}
          </div>
        </div>
      )}
      <AnnotationSheet
        workspace={workspace}
        surface={surface}
        identity={identity}
        sourceHash={sourceHash}
        editable={editable}
        code={code}
        jumpTo={jumpTo}
      />
    </>
  );
}
