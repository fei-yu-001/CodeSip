import { useEffect, useRef, useState, type RefObject } from 'react';

const FOCUSABLE_SELECTOR = [
  'button:not(:disabled)',
  'input:not(:disabled):not([type="hidden"])',
  'select:not(:disabled)',
  'textarea:not(:disabled)',
  'a[href]',
  'summary',
  'iframe',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

const NON_UI_TAGS = new Set(['SCRIPT', 'STYLE', 'LINK', 'TEMPLATE', 'NOSCRIPT']);

interface InertRecord {
  element: HTMLElement;
  hadInert: boolean;
  previousAriaHidden: string | null;
}

export interface FocusLayerEntry {
  id: number;
  getContainer: () => HTMLElement | null;
  isModal: () => boolean;
  shouldInertBackground?: () => boolean;
  hasEscape?: () => boolean;
  onEscape?: () => void;
  getExcludedElements?: () => HTMLElement[];
}

const activeLayers: FocusLayerEntry[] = [];
const inertRecords = new Map<HTMLElement, InertRecord>();
let nextLayerId = 0;
let listenerAttached = false;

function isElementVisible(element: HTMLElement): boolean {
  if (element.hasAttribute('hidden') || element.hasAttribute('inert')) return false;
  if (element.closest('[hidden], [inert]')) return false;

  const closedDetails = element.closest('details:not([open])');
  if (closedDetails) {
    const summary = closedDetails.querySelector(':scope > summary');
    if (!summary || (element !== summary && !summary.contains(element))) return false;
  }

  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const style = window.getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
  }

  if (typeof element.getClientRects === 'function' && element.getClientRects().length === 0) {
    return false;
  }

  return true;
}

function isElementDisabled(element: HTMLElement): boolean {
  if ('disabled' in element && Boolean((element as HTMLButtonElement).disabled)) return true;
  const disabledFieldset = element.closest('fieldset[disabled]');
  if (disabledFieldset) {
    const legend = disabledFieldset.querySelector(':scope > legend');
    if (!legend || !legend.contains(element)) return true;
  }
  return false;
}

function hasNegativeTabIndex(element: HTMLElement): boolean {
  const attr = element.getAttribute('tabindex');
  if (attr !== null) {
    const parsed = Number.parseInt(attr, 10);
    if (!Number.isNaN(parsed) && parsed < 0) return true;
  }
  return false;
}

export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const nodes = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  return nodes.filter(
    (element) =>
      !isElementDisabled(element) && !hasNegativeTabIndex(element) && isElementVisible(element),
  );
}

function getTopLayer(): FocusLayerEntry | undefined {
  return activeLayers[activeLayers.length - 1];
}

function getTopInertLayer(): FocusLayerEntry | undefined {
  for (let i = activeLayers.length - 1; i >= 0; i -= 1) {
    const layer = activeLayers[i];
    if (layer.isModal() && (layer.shouldInertBackground ? layer.shouldInertBackground() : true)) {
      return layer;
    }
  }
  return undefined;
}

export function hasActiveEscapeLayer(): boolean {
  const top = getTopLayer();
  if (!top) return false;
  if (top.hasEscape) return top.hasEscape();
  return Boolean(top.onEscape);
}

function supportsInert(): boolean {
  return typeof HTMLElement !== 'undefined' && 'inert' in HTMLElement.prototype;
}

function applyInert(element: HTMLElement) {
  if (inertRecords.has(element)) return;
  const hasInertProp = supportsInert();
  inertRecords.set(element, {
    element,
    hadInert: hasInertProp ? Boolean(element.inert) : false,
    previousAriaHidden: element.getAttribute('aria-hidden'),
  });
  if (hasInertProp) {
    element.inert = true;
  }
  element.setAttribute('aria-hidden', 'true');
}

function restoreInertRecord(record: InertRecord) {
  if (supportsInert()) {
    record.element.inert = record.hadInert;
  }
  if (record.previousAriaHidden === null) {
    record.element.removeAttribute('aria-hidden');
  } else {
    record.element.setAttribute('aria-hidden', record.previousAriaHidden);
  }
}

export function syncBackgroundInert() {
  if (typeof document === 'undefined' || !document.body) return;

  const topModal = getTopInertLayer();
  const container = topModal?.getContainer() ?? null;

  if (!topModal || !container || !container.isConnected) {
    for (const record of inertRecords.values()) {
      restoreInertRecord(record);
    }
    inertRecords.clear();
    return;
  }

  const keepElements = new Set<Element>();
  let current: Element | null = container;
  while (current && current !== document.documentElement) {
    keepElements.add(current);
    current = current.parentElement;
  }

  const excluded = new Set<Element>(topModal.getExcludedElements?.() ?? []);
  const nextInert = new Set<HTMLElement>();

  let parent = container.parentElement;
  while (parent && parent !== document.documentElement) {
    for (const child of Array.from(parent.children)) {
      if (keepElements.has(child)) continue;
      if (excluded.has(child)) continue;
      if (NON_UI_TAGS.has(child.tagName)) continue;
      if (child.getAttribute('data-focus-layer-backdrop') === 'true') continue;
      if (child instanceof HTMLElement) {
        nextInert.add(child);
      }
    }
    if (parent === document.body) break;
    parent = parent.parentElement;
  }

  for (const [element, record] of Array.from(inertRecords.entries())) {
    if (!nextInert.has(element)) {
      restoreInertRecord(record);
      inertRecords.delete(element);
    }
  }

  for (const element of nextInert) {
    applyInert(element);
  }
}

export function handleFocusLayerKeyDown(event: KeyboardEvent) {
  const top = getTopLayer();
  if (!top) return;

  if (event.key === 'Escape') {
    const canEscape = top.hasEscape ? top.hasEscape() : Boolean(top.onEscape);
    if (event.defaultPrevented || !canEscape || !top.onEscape) return;
    event.preventDefault();
    top.onEscape();
    return;
  }

  if (event.key !== 'Tab' || !top.isModal()) return;

  const container = top.getContainer();
  if (!container) return;

  const focusable = getFocusableElements(container);
  if (focusable.length === 0) {
    event.preventDefault();
    container.focus({ preventScroll: true });
    return;
  }

  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const active = document.activeElement as HTMLElement | null;
  const inside = Boolean(active && container.contains(active));

  if (!inside) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus({ preventScroll: true });
    return;
  }

  if (event.shiftKey && (active === first || active === container)) {
    event.preventDefault();
    last.focus({ preventScroll: true });
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus({ preventScroll: true });
  }
}

function ensureGlobalListener() {
  if (listenerAttached || typeof document === 'undefined') return;
  document.addEventListener('keydown', handleFocusLayerKeyDown);
  listenerAttached = true;
}

function cleanupGlobalListener() {
  if (!listenerAttached || activeLayers.length > 0 || typeof document === 'undefined') return;
  document.removeEventListener('keydown', handleFocusLayerKeyDown);
  listenerAttached = false;
}

export function registerFocusLayer(entry: Omit<FocusLayerEntry, 'id'>): () => void {
  const layer: FocusLayerEntry = { ...entry, id: ++nextLayerId };
  activeLayers.push(layer);
  ensureGlobalListener();
  syncBackgroundInert();

  return () => {
    const index = activeLayers.indexOf(layer);
    if (index !== -1) activeLayers.splice(index, 1);
    cleanupGlobalListener();
    syncBackgroundInert();
  };
}

export interface UseFocusLayerOptions {
  active: boolean;
  containerRef: RefObject<HTMLElement | null>;
  modal?: boolean;
  inertBackground?: boolean;
  onEscape?: () => void;
  initialFocus?: 'first' | 'container' | 'none';
  initialFocusRef?: RefObject<HTMLElement | null>;
  restoreFocus?: boolean;
  fallbackFocusRef?: RefObject<HTMLElement | null>;
  excludeFromInertRefs?: Array<RefObject<HTMLElement | null>>;
}

export function useFocusLayer({
  active,
  containerRef,
  modal = true,
  inertBackground = true,
  onEscape,
  initialFocus = 'first',
  initialFocusRef,
  restoreFocus = true,
  fallbackFocusRef,
  excludeFromInertRefs,
}: UseFocusLayerOptions) {
  const modalRef = useRef(modal);
  modalRef.current = modal;

  const inertBackgroundRef = useRef(inertBackground);
  inertBackgroundRef.current = inertBackground;

  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;

  const initialFocusRefHolder = useRef(initialFocusRef);
  initialFocusRefHolder.current = initialFocusRef;

  const initialFocusModeRef = useRef(initialFocus);
  initialFocusModeRef.current = initialFocus;

  const restoreFocusRef = useRef(restoreFocus);
  restoreFocusRef.current = restoreFocus;

  const fallbackFocusRefHolder = useRef(fallbackFocusRef);
  fallbackFocusRefHolder.current = fallbackFocusRef;

  const excludeRefsHolder = useRef(excludeFromInertRefs);
  excludeRefsHolder.current = excludeFromInertRefs;

  useEffect(() => {
    if (!active) return;

    const previous =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const unregister = registerFocusLayer({
      getContainer: () => containerRef.current,
      isModal: () => modalRef.current,
      shouldInertBackground: () => inertBackgroundRef.current,
      hasEscape: () => Boolean(onEscapeRef.current),
      onEscape: () => onEscapeRef.current?.(),
      getExcludedElements: () =>
        (excludeRefsHolder.current ?? [])
          .map((ref) => ref.current)
          .filter((el): el is HTMLElement => el !== null),
    });

    const focusInitialTarget = (): boolean => {
      const container = containerRef.current;
      if (!container) return false;

      const explicitTarget = initialFocusRefHolder.current?.current;
      if (explicitTarget && explicitTarget.isConnected && !isElementDisabled(explicitTarget)) {
        explicitTarget.focus({ preventScroll: true });
        return document.activeElement === explicitTarget;
      }

      const mode = initialFocusModeRef.current;
      if (mode === 'none') return true;
      if (mode === 'container') {
        container.focus({ preventScroll: true });
        return document.activeElement === container;
      }

      const first = getFocusableElements(container)[0];
      if (first) {
        first.focus({ preventScroll: true });
        return document.activeElement === first;
      }

      container.focus({ preventScroll: true });
      return document.activeElement === container;
    };

    let frameId: number | null = null;
    if (!focusInitialTarget() && typeof requestAnimationFrame === 'function') {
      frameId = requestAnimationFrame(() => {
        focusInitialTarget();
      });
    }

    return () => {
      if (frameId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(frameId);
      }
      unregister();

      if (!restoreFocusRef.current) return;

      const hasSpecificPrevious =
        previous &&
        previous.isConnected &&
        previous !== document.body &&
        previous !== document.documentElement;

      if (hasSpecificPrevious) {
        previous.focus({ preventScroll: true });
        return;
      }

      const fallback = fallbackFocusRefHolder.current?.current;
      if (fallback && fallback.isConnected) {
        fallback.focus({ preventScroll: true });
        return;
      }

      if (fallbackFocusRefHolder.current) {
        queueMicrotask(() => {
          const deferredFallback = fallbackFocusRefHolder.current?.current;
          if (deferredFallback && deferredFallback.isConnected) {
            deferredFallback.focus({ preventScroll: true });
          }
        });
        return;
      }

      if (previous && previous.isConnected) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [active, containerRef]);

  useEffect(() => {
    if (!active) return;
    syncBackgroundInert();
  }, [active, modal, inertBackground]);
}

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(query).matches
      : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', update);
      return () => media.removeEventListener('change', update);
    }
    media.addListener(update);
    return () => media.removeListener(update);
  }, [query]);

  return matches;
}
