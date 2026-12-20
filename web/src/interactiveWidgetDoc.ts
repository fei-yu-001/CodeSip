export interface WidgetPalette {
  bg: string;
  surface: string;
  surfaceMuted: string;
  border: string;
  text: string;
  textMuted: string;
  accent: string;
  accentGreen: string;
  accentPink: string;
}

export function extractWidgetTitle(code: string): string {
  const commentMatch = /<!--\s*title\s*:\s*([^-\n<>]{1,80}?)\s*-->/i.exec(code);
  if (commentMatch?.[1]) return commentMatch[1].trim();
  const titleMatch = /<title[^>]*>([^<]{1,80})<\/title>/i.exec(code);
  if (titleMatch?.[1]) return titleMatch[1].trim();
  return '交互图解';
}

export function unwrapWidgetCode(code: string): string {
  return code
    .replace(/<!doctype[^>]*>/gi, '')
    .replace(/<\/?(?:html|head|body)\b[^>]*>/gi, '')
    .replace(/<meta\b[^>]*>/gi, '')
    .replace(/<title\b[^>]*>[\s\S]*?<\/title>/gi, '')
    .trim();
}

export function buildWidgetSrcDoc(code: string, widgetId: string, palette: WidgetPalette): string {
  const safeId = JSON.stringify(widgetId);
  const csp =
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:;";
  const cleanCode = unwrapWidgetCode(code);
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<style>
:root {
  --bg: ${palette.bg};
  --surface: ${palette.surface};
  --surface-muted: ${palette.surfaceMuted};
  --border: ${palette.border};
  --text: ${palette.text};
  --text-muted: ${palette.textMuted};
  --accent: ${palette.accent};
  --accent-green: ${palette.accentGreen};
  --accent-pink: ${palette.accentPink};
  color-scheme: ${palette.bg === '#141518' ? 'dark' : 'light'};
}
*, *::before, *::after { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  background: var(--bg);
  color: var(--text);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
  font-size: 13.5px;
  line-height: 1.5;
  overflow-x: hidden;
  -webkit-font-smoothing: antialiased;
}
body { padding: 12px; }
svg, canvas {
  max-width: 100%;
  display: block;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}
svg text {
  font-family: inherit;
  user-select: none;
  -webkit-user-select: none;
}
button {
  font: inherit;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
  padding: 6px 11px;
  cursor: pointer;
  touch-action: manipulation;
}
button:hover { border-color: var(--accent); }
input[type="range"] {
  width: 100%;
  accent-color: var(--accent);
  touch-action: none;
  cursor: pointer;
}
.w-wrap { display: grid; gap: 10px; }
.w-head { display: flex; flex-direction: column; gap: 2px; }
.w-head h1, .w-head h2, .w-head h3 { margin: 0; font-size: 15px; font-weight: 650; color: var(--text); }
.w-head p { margin: 0; font-size: 12px; color: var(--text-muted); }
.w-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; }
.w-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 12px;
  display: grid;
  gap: 8px;
}
.w-card svg { margin: 0 auto; }
.w-card-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text);
}
.w-card-title small { font-size: 11px; font-weight: 400; color: var(--text-muted); }
.w-stats {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.w-stat {
  background: var(--surface-muted);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 8px 10px;
  display: grid;
  gap: 2px;
  min-width: 0;
}
.w-stat-label { font-size: 11px; color: var(--text-muted); }
.w-stat-val {
  font-size: 16px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
  color: var(--text);
}
.w-stat-sub { font-size: 11px; color: var(--text-muted); font-variant-numeric: tabular-nums; }
.w-pills { display: flex; flex-wrap: wrap; gap: 6px; }
.w-pill {
  min-height: 32px;
  font-size: 12px;
  padding: 5px 11px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text-muted);
  cursor: pointer;
  touch-action: manipulation;
}
@media (min-width: 560px) {
  .w-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .w-stats { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}
@media (max-width: 380px) {
  body { padding: 8px; }
  .w-card { padding: 10px; }
  .w-stat { padding: 7px 8px; }
  .w-stat-val { font-size: 15px; }
}
.w-pill.is-active {
  background: var(--accent);
  border-color: var(--accent);
  color: #ffffff;
}
.w-slider-row { display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: 10px; font-size: 12px; }
.w-formula {
  padding: 8px 10px;
  border-radius: 10px;
  background: var(--surface-muted);
  border: 1px solid var(--border);
  font-family: "Cascadia Code", "SF Mono", Consolas, monospace;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  overflow-x: auto;
}
.w-error {
  margin-top: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--accent-pink);
  background: var(--surface);
  color: var(--accent-pink);
  font-size: 12px;
}
</style>
<script>
(function() {
  var hasTouchOrPointer = false;
  var origAdd = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function(type, listener, options) {
    if (
      type === 'touchstart' ||
      type === 'touchmove' ||
      type === 'pointerdown' ||
      type === 'pointermove'
    ) {
      hasTouchOrPointer = true;
    }
    return origAdd.call(this, type, listener, options);
  };

  function resolveEl(target) {
    if (!target) return null;
    if (typeof target === 'string') return document.querySelector(target);
    return target;
  }

  function toLocal(target, clientX, clientY) {
    var el = resolveEl(target);
    if (!el || typeof el.getBoundingClientRect !== 'function') {
      return { x: clientX, y: clientY };
    }
    var rect = el.getBoundingClientRect();
    var svg = el.tagName && el.tagName.toLowerCase() === 'svg'
      ? el
      : (typeof el.closest === 'function' ? el.closest('svg') : null);
    if (svg && svg.viewBox && svg.viewBox.baseVal && svg.viewBox.baseVal.width > 0 && svg.viewBox.baseVal.height > 0) {
      var sRect = svg.getBoundingClientRect();
      var vb = svg.viewBox.baseVal;
      var scale = Math.min(sRect.width / vb.width, sRect.height / vb.height);
      if (scale > 0) {
        var ox = (sRect.width - vb.width * scale) / 2;
        var oy = (sRect.height - vb.height * scale) / 2;
        return {
          x: vb.x + (clientX - sRect.left - ox) / scale,
          y: vb.y + (clientY - sRect.top - oy) / scale
        };
      }
    }
    if (el.tagName && el.tagName.toLowerCase() === 'canvas' && el.width > 0 && el.height > 0 && rect.width > 0 && rect.height > 0) {
      return {
        x: (clientX - rect.left) * (el.width / rect.width),
        y: (clientY - rect.top) * (el.height / rect.height)
      };
    }
    return { x: clientX - rect.left, y: clientY - rect.top };
  }

  function bindDrag(target, onPoint) {
    var el = resolveEl(target);
    if (!el || typeof onPoint !== 'function') return function() {};
    hasTouchOrPointer = true;
    try { el.style.touchAction = 'none'; } catch (_) {}

    var activeMode = null;
    var activePointerId = null;

    function emit(phase, clientX, clientY) {
      var pt = toLocal(el, clientX, clientY);
      onPoint(pt.x, pt.y, { phase: phase, clientX: clientX, clientY: clientY });
    }

    function onTouchStart(e) {
      if (activeMode && activeMode !== 'touch') return;
      if (!e.touches || e.touches.length !== 1) return;
      activeMode = 'touch';
      e.preventDefault();
      emit('start', e.touches[0].clientX, e.touches[0].clientY);
    }
    function onTouchMove(e) {
      if (activeMode !== 'touch') return;
      if (!e.touches || e.touches.length !== 1) return;
      e.preventDefault();
      emit('move', e.touches[0].clientX, e.touches[0].clientY);
    }
    function onTouchEnd(e) {
      if (activeMode !== 'touch') return;
      var t = e.changedTouches && e.changedTouches[0];
      activeMode = null;
      if (t) emit('end', t.clientX, t.clientY);
    }

    function onPointerDown(e) {
      if (activeMode === 'touch' || e.pointerType === 'touch') return;
      if (typeof e.button === 'number' && e.button !== 0) return;
      activeMode = 'pointer';
      activePointerId = e.pointerId;
      try { if (el.setPointerCapture) el.setPointerCapture(e.pointerId); } catch (_) {}
      e.preventDefault();
      emit('start', e.clientX, e.clientY);
    }
    function onPointerMove(e) {
      if (activeMode !== 'pointer' || e.pointerId !== activePointerId) return;
      e.preventDefault();
      emit('move', e.clientX, e.clientY);
    }
    function onPointerUp(e) {
      if (activeMode !== 'pointer' || e.pointerId !== activePointerId) return;
      activeMode = null;
      activePointerId = null;
      emit('end', e.clientX, e.clientY);
    }

    function onMouseDown(e) {
      if (activeMode) return;
      if (typeof e.button === 'number' && e.button !== 0) return;
      activeMode = 'mouse';
      e.preventDefault();
      emit('start', e.clientX, e.clientY);
    }
    function onMouseMove(e) {
      if (activeMode !== 'mouse') return;
      emit('move', e.clientX, e.clientY);
    }
    function onMouseUp(e) {
      if (activeMode !== 'mouse') return;
      activeMode = null;
      emit('end', e.clientX, e.clientY);
    }

    var usePointer = typeof window.PointerEvent !== 'undefined';
    origAdd.call(el, 'touchstart', onTouchStart, { passive: false });
    origAdd.call(document, 'touchmove', onTouchMove, { passive: false });
    origAdd.call(document, 'touchend', onTouchEnd, { passive: true });
    origAdd.call(document, 'touchcancel', onTouchEnd, { passive: true });
    if (usePointer) {
      origAdd.call(el, 'pointerdown', onPointerDown);
      origAdd.call(el, 'pointermove', onPointerMove);
      origAdd.call(window, 'pointermove', onPointerMove);
      origAdd.call(el, 'pointerup', onPointerUp);
      origAdd.call(el, 'pointercancel', onPointerUp);
      origAdd.call(window, 'pointerup', onPointerUp);
      origAdd.call(window, 'pointercancel', onPointerUp);
    } else {
      origAdd.call(el, 'mousedown', onMouseDown);
      origAdd.call(window, 'mousemove', onMouseMove);
      origAdd.call(window, 'mouseup', onMouseUp);
    }

    return function unbind() {
      el.removeEventListener('touchstart', onTouchStart);
      document.removeEventListener('touchmove', onTouchMove);
      document.removeEventListener('touchend', onTouchEnd);
      document.removeEventListener('touchcancel', onTouchEnd);
      if (usePointer) {
        el.removeEventListener('pointerdown', onPointerDown);
        el.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointermove', onPointerMove);
        el.removeEventListener('pointerup', onPointerUp);
        el.removeEventListener('pointercancel', onPointerUp);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerUp);
      } else {
        el.removeEventListener('mousedown', onMouseDown);
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
      }
    };
  }

  function syncHeight() {
    window.dispatchEvent(new Event('codesip-widget-sync'));
  }

  window.CodeSipWidget = {
    toLocal: toLocal,
    bindDrag: bindDrag,
    syncHeight: syncHeight
  };

  var activeTarget = null;
  function inInteractive(node) {
    return node && typeof node.closest === 'function' ? node.closest('svg, canvas') : null;
  }
  function dispatchMouse(target, type, touch, buttons) {
    try {
      var evt = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        view: window,
        clientX: touch.clientX,
        clientY: touch.clientY,
        screenX: touch.screenX,
        screenY: touch.screenY,
        button: 0,
        buttons: buttons
      });
      target.dispatchEvent(evt);
    } catch (_) {}
  }

  origAdd.call(document, 'touchstart', function(e) {
    if (e.touches.length !== 1) return;
    var el = inInteractive(e.target);
    if (!el) return;
    activeTarget = e.target;
    if (!hasTouchOrPointer) {
      e.preventDefault();
      dispatchMouse(activeTarget, 'mousedown', e.touches[0], 1);
    }
  }, { passive: false });

  origAdd.call(document, 'touchmove', function(e) {
    if (e.touches.length !== 1) return;
    var el = activeTarget || inInteractive(e.target);
    if (!el) return;
    e.preventDefault();
    if (!hasTouchOrPointer) {
      dispatchMouse(activeTarget || e.target, 'mousemove', e.touches[0], 1);
    }
  }, { passive: false });

  function endTouch(e) {
    if (!activeTarget) return;
    var touch = e.changedTouches && e.changedTouches[0];
    if (!hasTouchOrPointer && touch) {
      dispatchMouse(activeTarget, 'mouseup', touch, 0);
    }
    activeTarget = null;
  }
  origAdd.call(document, 'touchend', endTouch, { passive: true });
  origAdd.call(document, 'touchcancel', endTouch, { passive: true });

  var shownError = false;
  origAdd.call(window, 'error', function(e) {
    if (shownError) return;
    shownError = true;
    var box = document.createElement('div');
    box.className = 'w-error';
    box.textContent = '交互脚本运行出错：' + (e && e.message ? e.message : '未知错误');
    (document.body || document.documentElement).appendChild(box);
  });
})();
</script>
</head>
<body>
${cleanCode}
<script>
(function() {
  var id = ${safeId};
  var last = 0;
  function send() {
    var h = Math.ceil(Math.max(document.documentElement.scrollHeight, document.body.scrollHeight));
    if (h > 0 && Math.abs(h - last) > 1) {
      last = h;
      parent.postMessage({ type: 'codesip-widget-height', id: id, height: h }, '*');
    }
  }
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(send).observe(document.body);
  }
  window.addEventListener('codesip-widget-sync', send);
  window.addEventListener('load', send);
  setTimeout(send, 60);
  setTimeout(send, 260);
})();
</script>
</body>
</html>`;
}
