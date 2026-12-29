import { createContext, useContext } from 'react';
import { storeEdition } from './edition';
import { ArrowDownToLine, MessageCircle, Pencil, RefreshCw, Trash2, X } from 'lucide-react';
import type { Annotation } from './readerState';
import type { ReadingExplanation } from './readingExplanations';
import { LOCAL_USER_ID } from './localAccount';
import type { AnnotationWorkspace } from './useAnnotationWorkspace';

export interface StripItem {
  key: string;
  kind: 'annotation' | 'explanation';
  line: number;
  summary: string;
  annotation?: Annotation;
  explanation?: ReadingExplanation;
}
export interface StripActions {
  workspace: AnnotationWorkspace;
  userId: string;
  ask: (value: { line: number; snippet: string; note?: string }) => void;
  jumpTo?: (line: number) => void;
  remove: (item: Annotation) => void;
  retry: () => void;
}

export function stripItems(workspace: AnnotationWorkspace): StripItem[] {
  return [
    ...workspace.annotations.map((annotation): StripItem => ({
      key: `a:${annotation.id}`,
      kind: 'annotation',
      line: annotation.line,
      summary: annotation.note,
      annotation,
    })),
    ...workspace.explanations.map((explanation): StripItem => ({
      key: `x:${explanation.id}`,
      kind: 'explanation',
      line: explanation.context.line,
      summary: explanation.content,
      explanation,
    })),
  ].sort((a, b) => a.line - b.line || a.key.localeCompare(b.key));
}

export function annotationState(annotation: Annotation, userId: string): string {
  if (annotation.syncStatus === 'deleting' || annotation.pendingDelete) return '待删除';
  if (annotation.syncStatus === 'conflict') return '冲突';
  if (annotation.syncStatus === 'pending') return '草稿';
  return userId === LOCAL_USER_ID ? '本机' : '已同步';
}

export function ExpandedAnnotation({
  annotation,
  actions,
}: {
  annotation: Annotation;
  actions: StripActions;
}) {
  const { workspace, jumpTo } = actions;
  const conflict = annotation.syncStatus === 'conflict';
  const pending = annotation.syncStatus === 'pending';
  const deleting = annotation.syncStatus === 'deleting' || annotation.pendingDelete;
  return (
    <div className="annotation-inline-body" role="dialog" aria-modal="false" aria-label="编辑批注">
      <div className="annotation-inline-head">
        <span>
          L{annotation.line} · {annotationState(annotation, actions.userId)}
        </span>
        <button
          type="button"
          className="icon-button"
          aria-label="关闭批注"
          onClick={workspace.closeExpanded}
        >
          <X size={16} />
        </button>
      </div>
      <div className="annotation-inline-scroll">
        {annotation.snippet && (
          <blockquote className="drawer-snippet">{annotation.snippet}</blockquote>
        )}
        <p className="annotation-inline-note">{annotation.note}</p>
        {annotation.lastError && <p className="annotation-inline-note">{annotation.lastError}</p>}
        {conflict && (
          <div className="annotation-conflict-banner" role="alert">
            <strong>版本冲突</strong>
            <p>服务器版本已改变。选择要保留的版本后，可继续编辑。</p>
            <div className="conflict-actions">
              <button
                type="button"
                className="button primary compact"
                onClick={() => void workspace.resolveConflict(annotation.id, 'local')}
              >
                {annotation.pendingDelete ? '确认删除服务器版本' : '保留我的版本'}
              </button>
              <button
                type="button"
                className="button secondary compact"
                onClick={() => void workspace.resolveConflict(annotation.id, 'remote')}
              >
                采用服务器版本
              </button>
            </div>
          </div>
        )}
        {(pending || deleting) && !conflict && (
          <div className="annotation-status-bar">
            <span className="status-desc">
              {deleting ? '待删除同步（离线）' : '待同步草稿（未上传）'}
            </span>
            <button type="button" className="button text-button compact" onClick={actions.retry}>
              <RefreshCw size={13} /> 立即重试同步
            </button>
          </div>
        )}
      </div>
      <div className="drawer-actions">
        <button
          type="button"
          className="button secondary"
          aria-label="编辑"
          onClick={() => workspace.openEditor(annotation.id)}
        >
          <Pencil size={13} />
          <span>编辑</span>
        </button>
        {!storeEdition && (
          <button
            type="button"
            className="button secondary qiqi-ask"
            aria-label="问阅读助手"
            onClick={() =>
              actions.ask({
                line: annotation.line,
                snippet: annotation.snippet,
                note: annotation.note,
              })
            }
          >
            <MessageCircle size={13} />
            <span>问助手</span>
          </button>
        )}
        {jumpTo && (
          <button
            type="button"
            className="button secondary"
            aria-label="跳转到原文"
            onClick={() => {
              workspace.closeExpanded();
              jumpTo(annotation.line);
            }}
          >
            <ArrowDownToLine size={13} />
            <span>定位</span>
          </button>
        )}
        <button
          type="button"
          className="button secondary"
          aria-label="删除批注"
          onClick={() => actions.remove(annotation)}
        >
          <Trash2 size={13} />
          <span>删除</span>
        </button>
      </div>
    </div>
  );
}

const UNSET = Symbol('expanded-annotation-unset');
export const ExpandedAnnotationContext = createContext<string | undefined | typeof UNSET>(UNSET);

export function AnnotationStrip({ item, actions }: { item: StripItem; actions: StripActions }) {
  const { workspace } = actions;
  const contextExpanded = useContext(ExpandedAnnotationContext);
  const annotation = item.annotation;
  const explanation = item.explanation;
  const expanded = (contextExpanded === UNSET ? workspace.expanded : contextExpanded) === item.key;
  const state = annotation ? annotationState(annotation, actions.userId) : '';
  return (
    <div className="annotation-strips">
      <div
        className={`annotation-inline ${
          annotation ? `status-${annotation.syncStatus || 'synced'}` : 'explanation'
        }`}
      >
        <button
          type="button"
          className={
            annotation
              ? `annotation-pill status-${annotation.syncStatus || 'synced'}`
              : 'reader-explanation-pin'
          }
          aria-label={explanation ? `查看第 ${item.line} 行阅读助手解释` : undefined}
          aria-expanded={expanded}
          title={`L${item.line} · ${item.summary.slice(0, 80)}`}
          onClick={() => workspace.toggle(item.key)}
        >
          <span className="annotation-strip-tag" aria-hidden="true">
            {explanation ? 'AI' : '批注'}
          </span>
          <strong>L{item.line}</strong>
          <span className="annotation-strip-text">{item.summary}</span>
          {annotation && (
            <span
              className={`annotation-strip-state state-${annotation.syncStatus || 'synced'}`}
              title={state}
            >
              <span>{state}</span>
            </span>
          )}
        </button>
      </div>
    </div>
  );
}
