import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { StateEffect, StateField, type EditorState } from '@codemirror/state';
import { createRoot, type Root } from 'react-dom/client';
import type { ReactNode } from 'react';
import type { StripItem } from './AnnotationStrip';

const roots = new WeakMap<HTMLElement, Root>();
const observers = new WeakMap<HTMLElement, ResizeObserver>();

export interface StripItemSnapshot {
  key: string;
  kind: 'annotation' | 'explanation';
  summary: string;
  syncStatus: string;
  pendingDelete: boolean;
  expanded: boolean;
}

export function snapshotStripItems(
  items: readonly StripItem[],
  expanded?: string,
): StripItemSnapshot[] {
  return items.map((item) => ({
    key: item.key,
    kind: item.kind,
    summary: item.summary,
    syncStatus: item.annotation?.syncStatus ?? '',
    pendingDelete: !!item.annotation?.pendingDelete,
    expanded: expanded !== undefined && item.key === expanded,
  }));
}

export class StripWidget extends WidgetType {
  constructor(
    private readonly key: string,
    private readonly items: readonly StripItemSnapshot[],
    private readonly render: () => ReactNode,
  ) {
    super();
  }
  eq(other: WidgetType) {
    if (!(other instanceof StripWidget)) return false;
    if (this.key !== other.key || this.items.length !== other.items.length) return false;
    for (let i = 0; i < this.items.length; i++) {
      const a = this.items[i];
      const b = other.items[i];
      if (
        a.key !== b.key ||
        a.kind !== b.kind ||
        a.summary !== b.summary ||
        a.syncStatus !== b.syncStatus ||
        a.pendingDelete !== b.pendingDelete ||
        a.expanded !== b.expanded
      ) {
        return false;
      }
    }
    return true;
  }
  get estimatedHeight() {
    return 36;
  }
  ignoreEvent() {
    return true;
  }
  updateDOM(dom: HTMLElement, view: EditorView) {
    const root = roots.get(dom);
    if (!root || dom.dataset.annotationKey !== this.key) return false;
    root.render(this.render());
    requestAnimationFrame(() => view.requestMeasure());
    return true;
  }
  toDOM(view: EditorView) {
    const dom = document.createElement('div');
    dom.className = 'cm-annotation-widget';
    dom.dataset.annotationKey = this.key;
    const root = createRoot(dom);
    roots.set(dom, root);
    root.render(this.render());
    requestAnimationFrame(() => view.requestMeasure());
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(() => view.requestMeasure());
      observer.observe(dom);
      observers.set(dom, observer);
    }
    return dom;
  }
  destroy(dom: HTMLElement) {
    observers.get(dom)?.disconnect();
    observers.delete(dom);
    const root = roots.get(dom);
    roots.delete(dom);
    if (root) queueMicrotask(() => root.unmount());
  }
}

export const setAnnotationStrips = StateEffect.define<DecorationSet>();

// Block widgets sit under the annotated source line without touching the
// document. A changed annotation set rebuilds them; the editor text is untouched.
export const annotationStripField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    let next = value.map(transaction.changes);
    for (const effect of transaction.effects)
      if (effect.is(setAnnotationStrips)) next = effect.value;
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

export function buildAnnotationStrips(
  state: EditorState,
  groups: Map<number, StripItem[]>,
  render: (line: number, items: StripItem[]) => ReactNode,
  expanded?: string,
): DecorationSet {
  const ranges = [];
  for (const [line, items] of groups) {
    if (!items.length || line < 1 || line > state.doc.lines) continue;
    const position = state.doc.line(line).to;
    ranges.push(
      Decoration.widget({
        widget: new StripWidget(`${line}`, snapshotStripItems(items, expanded), () =>
          render(line, items),
        ),
        side: 1,
        block: true,
      }).range(position),
    );
  }
  ranges.sort((a, b) => a.from - b.from);
  return Decoration.set(ranges, true);
}
