import test from 'node:test';
import assert from 'node:assert/strict';
import { selectionActionsPosition } from '../web/src/readerSelection';
const clip = { left: 0, right: 321, top: 90, bottom: 820 };
test('selection actions prefer space below native selection handles and stay inside narrow readers', () => {
  const value = selectionActionsPosition([{ left: 280, right: 420, top: 100, bottom: 130 }], clip)!;
  assert.equal(value.top, 146);
  assert.ok(value.left >= clip.left + 8);
  assert.ok(value.left + value.width <= clip.right - 8);
  assert.equal(value.height, 48);
});
test('selection actions use the top edge when a selection is at the bottom of the reader', () => {
  const value = selectionActionsPosition([{ left: 20, right: 140, top: 760, bottom: 790 }], clip)!;
  assert.equal(value.top, 696);
  assert.ok(value.top + value.height < 760);
});
test('offscreen selections do not produce floating actions, including horizontally scrolled cells', () => {
  assert.equal(
    selectionActionsPosition([{ left: 340, right: 400, top: 100, bottom: 130 }], clip),
    null,
  );
  assert.equal(
    selectionActionsPosition([{ left: 40, right: 100, top: 30, bottom: 60 }], clip),
    null,
  );
  assert.equal(selectionActionsPosition([], clip), null);
});
test('a selection spanning the viewport uses a reachable position inside the visual viewport', () => {
  const value = selectionActionsPosition(
    [
      { left: 20, right: 140, top: 40, bottom: 130 },
      { left: 20, right: 140, top: 790, bottom: 850 },
    ],
    clip,
  )!;
  assert.equal(value.top, 764);
  const keyboard = selectionActionsPosition([{ left: 20, right: 100, top: 300, bottom: 340 }], {
    ...clip,
    top: 180,
    bottom: 460,
  })!;
  assert.ok(keyboard.top >= 180 && keyboard.top + keyboard.height <= 460);
});
