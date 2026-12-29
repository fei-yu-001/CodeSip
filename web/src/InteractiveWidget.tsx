import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Code2, Eye, Maximize2, Minimize2, Play, RotateCcw, Sparkles } from 'lucide-react';
import { useDismissibleLayer } from './readerNavigation';
import { useFocusLayer } from '../../shared/ui/focusLayer';
import {
  extractWidgetTitle,
  unwrapWidgetCode,
  type WidgetPalette,
} from './interactiveWidgetDoc';
import './interactive-widget.css';

function readThemePalette(): WidgetPalette {
  const theme =
    typeof document !== 'undefined' ? document.documentElement.dataset.theme : 'paper-light';
  if (theme === 'warm-slate') {
    return {
      bg: '#141518',
      surface: '#1C1E22',
      surfaceMuted: '#25282E',
      border: '#2E323A',
      text: '#E8E6E1',
      textMuted: '#A19E97',
      accent: '#6BAAD0',
      accentGreen: '#52B788',
      accentPink: '#D88298',
    };
  }
  if (theme === 'sepia-parchment') {
    return {
      bg: '#EFE6D5',
      surface: '#F7F0E2',
      surfaceMuted: '#E5DAC5',
      border: '#DCD0BC',
      text: '#362E25',
      textMuted: '#685B4C',
      accent: '#3D7EA6',
      accentGreen: '#3B9A6D',
      accentPink: '#B55D74',
    };
  }
  return {
    bg: '#F8F6F0',
    surface: '#FFFEFA',
    surfaceMuted: '#F1EEE7',
    border: '#E3DDD2',
    text: '#242321',
    textMuted: '#63605B',
    accent: '#3D7EA6',
    accentGreen: '#3B9A6D',
    accentPink: '#C96B84',
  };
}

export default function InteractiveWidget({
  code,
  autoRun = false,
  streaming = false,
}: {
  code: string;
  autoRun?: boolean;
  streaming?: boolean;
}) {
  const widgetId = useId();
  const cardRef = useRef<HTMLDivElement>(null);
  const fullscreenBtnRef = useRef<HTMLButtonElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const title = useMemo(() => extractWidgetTitle(code), [code]);
  const unwrappedCode = useMemo(() => unwrapWidgetCode(code), [code]);
  const [running, setRunning] = useState(autoRun && !streaming);
  const [showSource, setShowSource] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [runKey, setRunKey] = useState(0);
  const [height, setHeight] = useState(320);

  useEffect(() => {
    if (autoRun && !streaming) setRunning(true);
  }, [autoRun, streaming]);

  useDismissibleLayer(fullscreen, () => setFullscreen(false));
  useFocusLayer({
    active: fullscreen,
    containerRef: cardRef,
    initialFocusRef: fullscreenBtnRef,
    fallbackFocusRef: fullscreenBtnRef,
    onEscape: () => setFullscreen(false),
  });

  const postRender = useCallback(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win || !running || streaming) return;
    win.postMessage(
      {
        type: 'codesip-widget-render',
        id: widgetId,
        code: unwrappedCode,
        palette: readThemePalette(),
      },
      '*',
    );
  }, [running, streaming, widgetId, unwrappedCode]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      const data = event.data as { type?: string; id?: string; height?: number } | null;
      if (!data) return;
      if (data.type === 'codesip-widget-ready') {
        postRender();
        return;
      }
      if (
        data.type !== 'codesip-widget-height' ||
        data.id !== widgetId ||
        typeof data.height !== 'number' ||
        !Number.isFinite(data.height)
      )
        return;
      const clamped = Math.min(820, Math.max(180, Math.ceil(data.height)));
      setHeight((prev) => (Math.abs(clamped - prev) > 1 ? clamped : prev));
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [widgetId, postRender]);

  const card = (
    <div
      ref={cardRef}
      className={`interactive-widget-card${fullscreen ? ' is-fullscreen' : ''}`}
      role={fullscreen ? 'dialog' : undefined}
      aria-modal={fullscreen || undefined}
      aria-label={fullscreen ? title : undefined}
      tabIndex={fullscreen ? -1 : undefined}
    >
      <div className="interactive-widget-header">
        <div className="interactive-widget-title">
          <Sparkles size={14} aria-hidden="true" />
          <span>{title}</span>
        </div>
        <div className="interactive-widget-actions">
          {!streaming && (
            <>
              <button
                type="button"
                className="interactive-widget-btn"
                aria-label={showSource ? '查看图解' : '查看源码'}
                onClick={() => setShowSource((prev) => !prev)}
              >
                {showSource ? <Eye size={13} /> : <Code2 size={13} />}
                <span>{showSource ? '预览' : '源码'}</span>
              </button>
              {running && !showSource && (
                <button
                  type="button"
                  className="interactive-widget-btn"
                  aria-label="重置图解"
                  title="重置"
                  onClick={() => setRunKey((prev) => prev + 1)}
                >
                  <RotateCcw size={13} />
                </button>
              )}
              {running && (
                <button
                  ref={fullscreenBtnRef}
                  type="button"
                  className="interactive-widget-btn"
                  aria-label={fullscreen ? '退出全屏' : '全屏查看'}
                  title={fullscreen ? '退出全屏' : '全屏'}
                  onClick={() => setFullscreen((prev) => !prev)}
                >
                  {fullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {streaming ? (
        <div className="interactive-widget-gate">
          <span>正在生成交互图解…</span>
        </div>
      ) : showSource ? (
        <pre className="interactive-widget-source">{code}</pre>
      ) : !running ? (
        <div className="interactive-widget-gate">
          <span>包含可操控的离线交互图解</span>
          <button
            type="button"
            className="button primary"
            onClick={() => setRunning(true)}
          >
            <Play size={14} aria-hidden="true" />
            <span>运行交互图解</span>
          </button>
        </div>
      ) : (
        <iframe
          key={runKey}
          ref={iframeRef}
          className="interactive-widget-frame"
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          title={title}
          src="/widget-sandbox.html"
          onLoad={postRender}
          style={fullscreen ? undefined : { height: `${height}px` }}
        />
      )}
    </div>
  );

  if (fullscreen) {
    return createPortal(
      <div className="interactive-widget-backdrop" onClick={() => setFullscreen(false)}>
        <div
          style={{ display: 'flex', flex: 1, justifyContent: 'center', minWidth: 0 }}
          onClick={(event) => event.stopPropagation()}
        >
          {card}
        </div>
      </div>,
      document.body,
    );
  }
  return card;
}
