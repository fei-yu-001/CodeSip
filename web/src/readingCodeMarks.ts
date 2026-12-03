import { RangeSet, StateEffect, StateField } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  GutterMarker,
  gutterLineClass,
  lineNumbers,
} from '@codemirror/view';

export const setReadingReferenceLines = StateEffect.define<number[]>();
const lines = StateField.define<number[]>({
  create: () => [],
  update: (value, transaction) => {
    for (const effect of transaction.effects)
      if (effect.is(setReadingReferenceLines)) return effect.value;
    return value;
  },
});
class ReferenceGutter extends GutterMarker {
  elementClass = 'cm-reading-reference-gutter';
}
const marker = new ReferenceGutter();
export function readingCodeMarks(open: (line: number) => void) {
  return [
    lines,
    EditorView.decorations.compute([lines], (state) =>
      Decoration.set(
        state
          .field(lines)
          .filter((line) => line <= state.doc.lines)
          .map((line) =>
            Decoration.line({
              class: 'cm-reading-reference',
              attributes: { 'data-reading-line': String(line) },
            }).range(state.doc.line(line).from),
          ),
      ),
    ),
    gutterLineClass.compute([lines], (state) =>
      RangeSet.of(
        state
          .field(lines)
          .filter((line) => line <= state.doc.lines)
          .map((line) => marker.range(state.doc.line(line).from)),
      ),
    ),
    lineNumbers({
      domEventHandlers: {
        click(view, block) {
          const line = view.state.doc.lineAt(block.from).number;
          if (!view.state.field(lines).includes(line)) return false;
          open(line);
          return true;
        },
      },
    }),
  ];
}
