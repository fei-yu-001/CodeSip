import { storeEdition } from './edition';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { MessageCircle, MessageSquarePlus } from 'lucide-react';
import { onPrivateDataCleared } from './data/session';
import {
  readReadingSelection,
  sameSelection,
  selectionActionsPosition,
  type ReadingSelection,
  type ReadingSelectionTarget,
} from './readerSelection';
import './selection-actions.css';

type Position = NonNullable<ReturnType<typeof selectionActionsPosition>>;
interface Props {
  active: boolean;
  source: string;
  container: RefObject<HTMLElement | null>;
  contentSelector: string;
  resolve: (range: Range) => ReadingSelectionTarget | null;
  annotate: (target: ReadingSelectionTarget) => void;
  ask: (target: ReadingSelectionTarget) => void;
}
// This supplements the native selection menu. It never intercepts long press,
// disables native copying, changes the document, or sends a model request.
export default function SelectionActions(props: Props) {
  const latest = useRef(props);
  latest.current = props;
  const menu = useRef<HTMLDivElement>(null);
  const current = useRef<ReadingSelection | null>(null);
  const dismissed = useRef<Range | null>(null);
  const pinned = useRef<ReadingSelection | null>(null);
  const [position, setPosition] = useState<Position | null>(null);
  useEffect(() => {
    setPosition(null);
    current.current = pinned.current = null;
    dismissed.current = null;
    if (!props.active) return;
    let alive = true,
      validSession = true,
      frame = 0;
    const root = props.container.current;
    if (!root) return;
    const surface = () => root.querySelector<HTMLElement>(props.contentSelector);
    const hide = () => {
      current.current = null;
      setPosition(null);
    };
    const measure = () => {
      frame = 0;
      if (!alive || !validSession || document.hidden) return hide();
      if (menu.current?.contains(document.activeElement)) return;
      if (
        document.activeElement?.matches('input, textarea, [contenteditable="true"]') ||
        [
          ...document.querySelectorAll<HTMLElement>('[role="dialog"]:not(.annotation-inline-body)'),
        ].some((el) => el.getClientRects().length)
      )
        return hide();
      const value = readReadingSelection(surface(), latest.current.resolve);
      if (!value || sameSelection(dismissed.current, value.range)) return hide();
      const viewport = window.visualViewport;
      const bounds = root.getBoundingClientRect();
      const left = viewport?.offsetLeft || 0,
        top = viewport?.offsetTop || 0;
      const next = selectionActionsPosition([...value.range.getClientRects()], {
        left: Math.max(bounds.left, left),
        right: Math.min(bounds.right, left + (viewport?.width || innerWidth)),
        top: Math.max(bounds.top, top),
        bottom: Math.min(bounds.bottom, top + (viewport?.height || innerHeight)),
      });
      if (!next) return hide();
      current.current = value;
      setPosition((old) =>
        old && old.left === next.left && old.top === next.top && old.width === next.width
          ? old
          : next,
      );
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const pointer = (event: PointerEvent) => {
      if (menu.current?.contains(event.target as Node)) return;
      pinned.current = null;
      dismissed.current = root.contains(event.target as Node)
        ? null
        : current.current?.range || null;
      hide();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && current.current) {
        dismissed.current = current.current.range;
        hide();
      }
    };
    const clear = onPrivateDataCleared(() => {
      validSession = false;
      pinned.current = null;
      dismissed.current = null;
      hide();
    });
    document.addEventListener('selectionchange', schedule);
    document.addEventListener('pointerdown', pointer, true);
    document.addEventListener('pointerup', schedule);
    document.addEventListener('pointercancel', schedule);
    document.addEventListener('contextmenu', schedule);
    document.addEventListener('focusin', schedule);
    document.addEventListener('keydown', key);
    document.addEventListener('scroll', schedule, true);
    document.addEventListener('visibilitychange', schedule);
    window.addEventListener('resize', schedule);
    window.visualViewport?.addEventListener('resize', schedule);
    window.visualViewport?.addEventListener('scroll', schedule);
    const observer = new ResizeObserver(schedule);
    observer.observe(root);
    schedule();
    return () => {
      alive = false;
      cancelAnimationFrame(frame);
      observer.disconnect();
      clear();
      current.current = pinned.current = null;
      document.removeEventListener('selectionchange', schedule);
      document.removeEventListener('pointerdown', pointer, true);
      document.removeEventListener('pointerup', schedule);
      document.removeEventListener('pointercancel', schedule);
      document.removeEventListener('contextmenu', schedule);
      document.removeEventListener('focusin', schedule);
      document.removeEventListener('keydown', key);
      document.removeEventListener('scroll', schedule, true);
      document.removeEventListener('visibilitychange', schedule);
      window.removeEventListener('resize', schedule);
      window.visualViewport?.removeEventListener('resize', schedule);
      window.visualViewport?.removeEventListener('scroll', schedule);
    };
  }, [props.active, props.source, props.container, props.contentSelector]);
  const act = (action: Props['annotate']) => {
    const value = pinned.current || current.current;
    const surface = props.container.current?.querySelector(props.contentSelector);
    if (
      !props.active ||
      !value ||
      !surface?.contains(value.range.startContainer) ||
      !surface.contains(value.range.endContainer)
    )
      return;
    dismissed.current = value.range;
    current.current = pinned.current = null;
    setPosition(null);
    // Freeze the excerpt before focus moves to a textarea or the native handles close.
    const target = { ...value.target };
    document.getSelection()?.removeAllRanges();
    action(target);
  };
  if (!props.active || !position) return null;
  return createPortal(
    <div
      ref={menu}
      className="selection-actions"
      role="toolbar"
      aria-label="选中文字操作"
      style={position}
      onPointerDown={(event) => {
        pinned.current = current.current;
        event.preventDefault();
      }}
      onMouseDown={(event) => event.preventDefault()}
    >
      <button type="button" aria-label="为选中文字添加批注" onClick={() => act(props.annotate)}>
        <MessageSquarePlus size={18} aria-hidden="true" />
        <span>批注</span>
      </button>
      {!storeEdition && (
        <button type="button" aria-label="询问阅读助手所选内容" onClick={() => act(props.ask)}>
          <MessageCircle size={18} aria-hidden="true" />
          <span>问阅读助手</span>
        </button>
      )}
    </div>,
    document.body,
  );
}
