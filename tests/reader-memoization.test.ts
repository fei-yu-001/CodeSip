import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { EditorState } from '@codemirror/state';
import { WidgetType } from '@codemirror/view';
import {
  buildAnnotationStrips,
  snapshotStripItems,
  StripWidget,
} from '../web/src/annotationDecorations';
import {
  AnnotationStrip,
  ExpandedAnnotationContext,
  type StripActions,
  type StripItem,
} from '../web/src/AnnotationStrip';
import { Tree } from '../web/src/LibraryTree';
import { MarkdownChunkView } from '../web/src/markdown/MarkdownChunkView';
import { parseMarkdown } from '../web/src/markdown/parse';
import type { Annotation } from '../web/src/readerState';
import type { AnnotationWorkspace } from '../web/src/useAnnotationWorkspace';

function makeAnnotation(overrides: Partial<Annotation> = {}): Annotation {
  return {
    id: 'ann-1',
    line: 2,
    snippet: 'const x = 1;',
    note: 'Initial note',
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    syncStatus: 'synced',
    pendingDelete: false,
    ...overrides,
  };
}

function makeStripItem(overrides: Partial<StripItem> = {}): StripItem {
  const annotation = overrides.annotation ?? makeAnnotation();
  return {
    key: `a:${annotation.id}`,
    kind: 'annotation',
    line: annotation.line,
    summary: annotation.note,
    annotation,
    ...overrides,
  };
}

class OtherWidget extends WidgetType {
  toDOM(): HTMLElement {
    throw new Error('not called in unit test');
  }
}

test('StripWidget.eq returns true for structurally equal widgets and false when any rendered field changes', () => {
  const itemA = makeStripItem();
  const base = new StripWidget('2', snapshotStripItems([itemA], undefined), () => null);
  const equal = new StripWidget('2', snapshotStripItems([makeStripItem()], undefined), () => null);

  assert.equal(base.eq(equal), true);
  assert.equal(base.eq(new OtherWidget()), false);

  // Different line key
  assert.equal(
    base.eq(new StripWidget('3', snapshotStripItems([itemA], undefined), () => null)),
    false,
  );

  // Different item ID / key
  const diffId = makeStripItem({ annotation: makeAnnotation({ id: 'ann-2' }) });
  assert.equal(
    base.eq(new StripWidget('2', snapshotStripItems([diffId], undefined), () => null)),
    false,
  );

  // Different item kind
  const diffKind: StripItem = {
    key: 'a:ann-1',
    kind: 'explanation',
    line: 2,
    summary: 'Initial note',
  };
  assert.equal(
    base.eq(new StripWidget('2', snapshotStripItems([diffKind], undefined), () => null)),
    false,
  );

  // Different note summary
  const diffNote = makeStripItem({ annotation: makeAnnotation({ note: 'Edited note' }) });
  assert.equal(
    base.eq(new StripWidget('2', snapshotStripItems([diffNote], undefined), () => null)),
    false,
  );

  // Different sync status
  const diffSync = makeStripItem({ annotation: makeAnnotation({ syncStatus: 'conflict' }) });
  assert.equal(
    base.eq(new StripWidget('2', snapshotStripItems([diffSync], undefined), () => null)),
    false,
  );

  // Different pendingDelete flag
  const diffDelete = makeStripItem({ annotation: makeAnnotation({ pendingDelete: true }) });
  assert.equal(
    base.eq(new StripWidget('2', snapshotStripItems([diffDelete], undefined), () => null)),
    false,
  );

  // Different item count
  const secondItem = makeStripItem({ annotation: makeAnnotation({ id: 'ann-2', note: 'Second' }) });
  assert.equal(
    base.eq(
      new StripWidget('2', snapshotStripItems([itemA, secondItem], undefined), () => null),
    ),
    false,
  );

  // Expanded state toggled for this line
  const expandedSelf = new StripWidget('2', snapshotStripItems([itemA], 'a:ann-1'), () => null);
  assert.equal(base.eq(expandedSelf), false);
  assert.equal(
    expandedSelf.eq(new StripWidget('2', snapshotStripItems([itemA], 'a:ann-1'), () => null)),
    true,
  );

  // Expanded state on a DIFFERENT line leaves this line structurally equal
  const expandedOther = new StripWidget('2', snapshotStripItems([itemA], 'a:ann-999'), () => null);
  assert.equal(base.eq(expandedOther), true);
});

test('buildAnnotationStrips reuses unchanged line widgets when toggling another line', () => {
  const state = EditorState.create({ doc: 'line 1\nline 2\nline 3\nline 4\nline 5\n' });
  const line2Item = makeStripItem({ annotation: makeAnnotation({ id: 'one', line: 2 }) });
  const line4Item = makeStripItem({
    annotation: makeAnnotation({ id: 'two', line: 4, note: 'Fourth line note' }),
  });
  const groups = new Map<number, StripItem[]>([
    [2, [line2Item]],
    [4, [line4Item]],
  ]);

  const widgetsByLine = (expanded?: string) => {
    const set = buildAnnotationStrips(state, groups, () => null, expanded);
    const out = new Map<number, WidgetType>();
    const iter = set.iter();
    while (iter.value) {
      const line = state.doc.lineAt(iter.from).number;
      out.set(line, iter.value.spec.widget as WidgetType);
      iter.next();
    }
    return out;
  };

  const collapsed = widgetsByLine(undefined);
  const line2Expanded = widgetsByLine('a:one');
  const line4Expanded = widgetsByLine('a:two');

  // Expanding line 2 only invalidates line 2; line 4 stays equal
  assert.equal(collapsed.get(2)!.eq(line2Expanded.get(2)!), false);
  assert.equal(collapsed.get(4)!.eq(line2Expanded.get(4)!), true);

  // Switching expanded from line 2 to line 4 invalidates both lines
  assert.equal(line2Expanded.get(2)!.eq(line4Expanded.get(2)!), false);
  assert.equal(line2Expanded.get(4)!.eq(line4Expanded.get(4)!), false);

  // Returning to collapsed keeps line 2 equal to initial collapsed state
  assert.equal(collapsed.get(2)!.eq(line4Expanded.get(2)!), true);
});

test('Tree and MarkdownChunkView are memoized with React.memo', () => {
  const memoSymbol = Symbol.for('react.memo');
  assert.equal((Tree as unknown as { $$typeof?: symbol }).$$typeof, memoSymbol);
  assert.equal((MarkdownChunkView as unknown as { $$typeof?: symbol }).$$typeof, memoSymbol);
});

test('AnnotationStrip reads ExpandedAnnotationContext when provided and falls back to workspace.expanded otherwise', () => {
  const item = makeStripItem({ annotation: makeAnnotation({ id: 'ctx-1', line: 1 }) });
  const workspace = {
    expanded: undefined,
    toggle: () => {},
  } as unknown as AnnotationWorkspace;
  const actions: StripActions = {
    workspace,
    userId: 'user-1',
    ask: () => {},
    remove: () => {},
    retry: () => {},
  };

  // Without provider: falls back to workspace.expanded (undefined -> false)
  const fallbackFalse = renderToStaticMarkup(createElement(AnnotationStrip, { item, actions }));
  assert.match(fallbackFalse, /aria-expanded="false"/);

  // Without provider: falls back to workspace.expanded (matching -> true)
  const fallbackTrue = renderToStaticMarkup(
    createElement(AnnotationStrip, {
      item,
      actions: {
        ...actions,
        workspace: { ...workspace, expanded: item.key } as AnnotationWorkspace,
      },
    }),
  );
  assert.match(fallbackTrue, /aria-expanded="true"/);

  // With provider: context value overrides stale workspace.expanded in actions
  const viaContextTrue = renderToStaticMarkup(
    createElement(
      ExpandedAnnotationContext.Provider,
      { value: item.key },
      createElement(AnnotationStrip, { item, actions }),
    ),
  );
  assert.match(viaContextTrue, /aria-expanded="true"/);

  const viaContextFalse = renderToStaticMarkup(
    createElement(
      ExpandedAnnotationContext.Provider,
      { value: 'a:other' },
      createElement(AnnotationStrip, {
        item,
        actions: {
          ...actions,
          workspace: { ...workspace, expanded: item.key } as AnnotationWorkspace,
        },
      }),
    ),
  );
  assert.match(viaContextFalse, /aria-expanded="false"/);

  // MarkdownChunkView renders chunks with stable after callback reading ExpandedAnnotationContext
  const parsed = parseMarkdown('# Heading\n\nParagraph text\n');
  const after = (_node: unknown, index: number): ReactNode =>
    index === 1 ? createElement(AnnotationStrip, { item, actions }) : null;
  const html = renderToStaticMarkup(
    createElement(
      ExpandedAnnotationContext.Provider,
      { value: item.key },
      createElement(MarkdownChunkView, {
        chunk: parsed.chunks[0],
        components: {},
        after,
      }),
    ),
  );
  assert.match(html, /Paragraph text/);
  assert.match(html, /aria-expanded="true"/);
});
