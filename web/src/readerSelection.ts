export interface ReadingSelectionTarget {
  line: number;
  snippet: string;
  truncated?: boolean;
}
export interface ReadingSelection {
  range: Range;
  target: ReadingSelectionTarget;
}
export function readReadingSelection(
  surface: HTMLElement | null,
  resolve: (range: Range) => ReadingSelectionTarget | null,
): ReadingSelection | null {
  if (!surface?.isConnected) return null;
  const selected = surface.ownerDocument.getSelection();
  if (!selected?.rangeCount || selected.isCollapsed) return null;
  const range = selected.getRangeAt(0);
  if (!surface.contains(range.startContainer) || !surface.contains(range.endContainer)) return null;
  for (const node of [range.startContainer, range.endContainer]) {
    const element = node instanceof Element ? node : node.parentElement;
    if (element?.closest('.annotation-strips')) return null;
  }
  try {
    const target = resolve(range);
    return target?.snippet.trim() ? { range: range.cloneRange(), target } : null;
  } catch {
    // A virtualized code line may disappear while a native handle is moving.
    return null;
  }
}
export function sameSelection(a: Range | null, b: Range) {
  return (
    !!a &&
    a.startContainer === b.startContainer &&
    a.startOffset === b.startOffset &&
    a.endContainer === b.endContainer &&
    a.endOffset === b.endOffset
  );
}
export interface SelectionRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
export function selectionActionsPosition(rects: SelectionRect[], clip: SelectionRect) {
  const visible = rects.filter(
    (rect) =>
      rect.right > rect.left &&
      rect.bottom > rect.top &&
      rect.right > clip.left &&
      rect.left < clip.right &&
      rect.bottom > clip.top &&
      rect.top < clip.bottom,
  );
  if (!visible.length || clip.right - clip.left < 176 || clip.bottom - clip.top < 64) return null;
  const width = Math.min(196, clip.right - clip.left - 16),
    height = 48,
    gap = 16;
  const first = visible[0],
    last = visible.at(-1)!;
  const below = last.bottom + gap;
  const above = first.top - gap - height;
  const top =
    below + height <= clip.bottom - 8
      ? below
      : above >= clip.top + 8
        ? above
        : clip.bottom - height - 8;
  const center = (Math.max(last.left, clip.left) + Math.min(last.right, clip.right)) / 2;
  return {
    left: Math.max(clip.left + 8, Math.min(center - width / 2, clip.right - width - 8)),
    top,
    width,
    height,
  };
}
