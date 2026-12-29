import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getFocusableElements,
  handleFocusLayerKeyDown,
  hasActiveEscapeLayer,
  registerFocusLayer,
  syncBackgroundInert,
} from '../shared/ui/focusLayer.ts';

class MockElement {
  tagName: string;
  children: MockElement[] = [];
  parentElement: MockElement | null = null;
  attributes = new Map<string, string>();
  disabled = false;
  private _inert = false;
  isConnected = true;

  get inert(): boolean {
    return this._inert;
  }

  set inert(value: boolean) {
    this._inert = value;
  }
  visible = true;
  computedDisplay = 'block';
  computedVisibility = 'visible';
  focusCalls = 0;

  constructor(tagName: string, attrs: Record<string, string> = {}) {
    this.tagName = tagName.toUpperCase();
    for (const [key, value] of Object.entries(attrs)) {
      this.attributes.set(key.toLowerCase(), value);
    }
  }

  appendChild(child: MockElement): MockElement {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name.toLowerCase()) ?? null;
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name.toLowerCase(), value);
  }

  removeAttribute(name: string) {
    this.attributes.delete(name.toLowerCase());
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name.toLowerCase());
  }

  contains(other: unknown): boolean {
    let cur = other as MockElement | null;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  closest(selector: string): MockElement | null {
    let cur: MockElement | null = this;
    while (cur) {
      if (matchesSimpleSelector(cur, selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelector(selector: string): MockElement | null {
    if (selector === ':scope > summary') {
      return this.children.find((c) => c.tagName === 'SUMMARY') ?? null;
    }
    if (selector === ':scope > legend') {
      return this.children.find((c) => c.tagName === 'LEGEND') ?? null;
    }
    return null;
  }

  querySelectorAll(_selector: string): MockElement[] {
    const results: MockElement[] = [];
    const walk = (node: MockElement) => {
      for (const child of node.children) {
        if (isCandidateFocusable(child)) results.push(child);
        walk(child);
      }
    };
    walk(this);
    return results;
  }

  getClientRects() {
    return this.visible ? [{ width: 10, height: 10 }] : [];
  }

  focus() {
    this.focusCalls += 1;
    (globalThis.document as unknown as { activeElement: MockElement | null }).activeElement = this;
  }
}

function matchesSimpleSelector(el: MockElement, selector: string): boolean {
  if (selector === '[hidden], [inert]') {
    return el.hasAttribute('hidden') || el.hasAttribute('inert') || el.inert;
  }
  if (selector === 'details:not([open])') {
    return el.tagName === 'DETAILS' && !el.hasAttribute('open');
  }
  if (selector === 'fieldset[disabled]') {
    return el.tagName === 'FIELDSET' && (el.disabled || el.hasAttribute('disabled'));
  }
  return false;
}

function isCandidateFocusable(el: MockElement): boolean {
  if (el.tagName === 'BUTTON' && !el.disabled) return true;
  if (el.tagName === 'INPUT' && !el.disabled && el.getAttribute('type') !== 'hidden') return true;
  if (el.tagName === 'SELECT' && !el.disabled) return true;
  if (el.tagName === 'TEXTAREA' && !el.disabled) return true;
  if (el.tagName === 'A' && el.hasAttribute('href')) return true;
  if (el.tagName === 'SUMMARY') return true;
  if (el.tagName === 'IFRAME') return true;
  if (el.getAttribute('contenteditable') === 'true') return true;
  const tabIndex = el.getAttribute('tabindex');
  if (tabIndex !== null && tabIndex !== '-1') return true;
  return false;
}

function setupMockDom() {
  const prevDocument = globalThis.document;
  const prevWindow = globalThis.window;
  const prevHTMLElement = globalThis.HTMLElement;

  const html = new MockElement('html');
  const body = new MockElement('body');
  html.appendChild(body);

  const listeners = new Map<string, Set<(event: KeyboardEvent) => void>>();

  (globalThis as unknown as { HTMLElement: unknown }).HTMLElement = MockElement;
  (globalThis as unknown as { document: unknown }).document = {
    documentElement: html,
    body,
    activeElement: null as MockElement | null,
    addEventListener(type: string, fn: (event: KeyboardEvent) => void) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type: string, fn: (event: KeyboardEvent) => void) {
      listeners.get(type)?.delete(fn);
    },
  };
  (globalThis as unknown as { window: unknown }).window = {
    getComputedStyle(el: MockElement) {
      return {
        display: el.computedDisplay,
        visibility: el.computedVisibility,
      };
    },
  };

  return {
    body,
    restore() {
      (globalThis as unknown as { document: unknown }).document = prevDocument;
      (globalThis as unknown as { window: unknown }).window = prevWindow;
      (globalThis as unknown as { HTMLElement: unknown }).HTMLElement = prevHTMLElement;
    },
  };
}

function createKeyEvent(key: string, shiftKey = false) {
  let defaultPrevented = false;
  return {
    key,
    shiftKey,
    get defaultPrevented() {
      return defaultPrevented;
    },
    preventDefault() {
      defaultPrevented = true;
    },
  } as unknown as KeyboardEvent;
}

test('getFocusableElements includes summary, iframe, contenteditable, and excludes hidden/disabled/negative tabindex', () => {
  const env = setupMockDom();
  try {
    const dialog = new MockElement('section');
    const btn = dialog.appendChild(new MockElement('button'));
    const disabledBtn = dialog.appendChild(new MockElement('button'));
    disabledBtn.disabled = true;
    const hiddenInput = dialog.appendChild(new MockElement('input', { type: 'hidden' }));
    const visibleInput = dialog.appendChild(new MockElement('input', { type: 'text' }));
    const details = dialog.appendChild(new MockElement('details'));
    const summary = details.appendChild(new MockElement('summary'));
    const hiddenInsideClosedDetails = details.appendChild(new MockElement('button'));
    const iframe = dialog.appendChild(new MockElement('iframe'));
    const editable = dialog.appendChild(new MockElement('div', { contenteditable: 'true' }));
    const negativeTab = dialog.appendChild(new MockElement('div', { tabindex: '-2' }));
    const zeroTab = dialog.appendChild(new MockElement('div', { tabindex: '0' }));
    const invisibleBtn = dialog.appendChild(new MockElement('button'));
    invisibleBtn.visible = false;

    env.body.appendChild(dialog);

    const found = getFocusableElements(dialog as unknown as HTMLElement);
    assert.deepEqual(found, [btn, visibleInput, summary, iframe, editable, zeroTab]);
    assert.ok(!found.includes(disabledBtn as unknown as HTMLElement));
    assert.ok(!found.includes(hiddenInput as unknown as HTMLElement));
    assert.ok(!found.includes(hiddenInsideClosedDetails as unknown as HTMLElement));
    assert.ok(!found.includes(negativeTab as unknown as HTMLElement));
    assert.ok(!found.includes(invisibleBtn as unknown as HTMLElement));
  } finally {
    env.restore();
  }
});

test('LIFO stack routes Escape only to the topmost layer and tracks hasActiveEscapeLayer', () => {
  const env = setupMockDom();
  try {
    const outer = env.body.appendChild(new MockElement('section'));
    const inner = outer.appendChild(new MockElement('div'));
    const order: string[] = [];

    assert.equal(hasActiveEscapeLayer(), false);

    const unregisterOuter = registerFocusLayer({
      getContainer: () => outer as unknown as HTMLElement,
      isModal: () => true,
      onEscape: () => order.push('outer'),
    });
    assert.equal(hasActiveEscapeLayer(), true);

    const unregisterInner = registerFocusLayer({
      getContainer: () => inner as unknown as HTMLElement,
      isModal: () => true,
      onEscape: () => order.push('inner'),
    });

    const ev1 = createKeyEvent('Escape');
    handleFocusLayerKeyDown(ev1);
    assert.equal(ev1.defaultPrevented, true);
    assert.deepEqual(order, ['inner']);

    unregisterInner();
    const ev2 = createKeyEvent('Escape');
    handleFocusLayerKeyDown(ev2);
    assert.equal(ev2.defaultPrevented, true);
    assert.deepEqual(order, ['inner', 'outer']);

    unregisterOuter();
    assert.equal(hasActiveEscapeLayer(), false);
  } finally {
    env.restore();
  }
});

test('Tab trapping wraps boundaries and reclaims focus from outside the active modal', () => {
  const env = setupMockDom();
  try {
    const outsideBtn = env.body.appendChild(new MockElement('button'));
    const dialog = env.body.appendChild(new MockElement('section', { tabindex: '-1' }));
    const first = dialog.appendChild(new MockElement('button'));
    const last = dialog.appendChild(new MockElement('summary'));

    const unregister = registerFocusLayer({
      getContainer: () => dialog as unknown as HTMLElement,
      isModal: () => true,
    });

    // Focus outside -> Tab reclaims to first
    outsideBtn.focus();
    const tabOutside = createKeyEvent('Tab', false);
    handleFocusLayerKeyDown(tabOutside);
    assert.equal(tabOutside.defaultPrevented, true);
    assert.equal(document.activeElement, first as unknown as Element);

    // Focus outside -> Shift+Tab reclaims to last
    outsideBtn.focus();
    const shiftTabOutside = createKeyEvent('Tab', true);
    handleFocusLayerKeyDown(shiftTabOutside);
    assert.equal(shiftTabOutside.defaultPrevented, true);
    assert.equal(document.activeElement, last as unknown as Element);

    // At last -> Tab wraps to first
    last.focus();
    const tabWrap = createKeyEvent('Tab', false);
    handleFocusLayerKeyDown(tabWrap);
    assert.equal(tabWrap.defaultPrevented, true);
    assert.equal(document.activeElement, first as unknown as Element);

    // At first -> Shift+Tab wraps to last
    first.focus();
    const shiftTabWrap = createKeyEvent('Tab', true);
    handleFocusLayerKeyDown(shiftTabWrap);
    assert.equal(shiftTabWrap.defaultPrevented, true);
    assert.equal(document.activeElement, last as unknown as Element);

    // At container -> Shift+Tab wraps to last
    dialog.focus();
    const shiftTabContainer = createKeyEvent('Tab', true);
    handleFocusLayerKeyDown(shiftTabContainer);
    assert.equal(shiftTabContainer.defaultPrevented, true);
    assert.equal(document.activeElement, last as unknown as Element);

    unregister();
  } finally {
    env.restore();
  }
});

test('syncBackgroundInert marks background siblings inert/aria-hidden, skips backdrops, and restores state', () => {
  const env = setupMockDom();
  try {
    const appMain = env.body.appendChild(new MockElement('div'));
    const backdrop = env.body.appendChild(
      new MockElement('div', { 'data-focus-layer-backdrop': 'true', 'aria-hidden': 'true' }),
    );
    const dialog = env.body.appendChild(new MockElement('section'));
    const dialogHeader = dialog.appendChild(new MockElement('header'));
    const nestedDialog = dialog.appendChild(new MockElement('div'));

    const unregisterOuter = registerFocusLayer({
      getContainer: () => dialog as unknown as HTMLElement,
      isModal: () => true,
    });

    assert.equal(appMain.inert, true);
    assert.equal(appMain.getAttribute('aria-hidden'), 'true');
    assert.equal(backdrop.inert, false);
    assert.equal(dialog.inert, false);
    assert.equal(dialogHeader.inert, false);

    // Nested modal makes outer dialog header inert too
    const unregisterInner = registerFocusLayer({
      getContainer: () => nestedDialog as unknown as HTMLElement,
      isModal: () => true,
    });
    assert.equal(appMain.inert, true);
    assert.equal(dialogHeader.inert, true);
    assert.equal(dialogHeader.getAttribute('aria-hidden'), 'true');
    assert.equal(nestedDialog.inert, false);

    // Closing nested modal restores outer dialog header while keeping appMain inert
    unregisterInner();
    assert.equal(dialogHeader.inert, false);
    assert.equal(dialogHeader.getAttribute('aria-hidden'), null);
    assert.equal(appMain.inert, true);

    // Closing outer modal restores appMain completely
    unregisterOuter();
    syncBackgroundInert();
    assert.equal(appMain.inert, false);
    assert.equal(appMain.getAttribute('aria-hidden'), null);
  } finally {
    env.restore();
  }
});
