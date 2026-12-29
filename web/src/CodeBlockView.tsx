import { useState, useMemo, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useDismissibleLayer } from './readerNavigation';
import { IconButton, ToggleButton } from './AccessibleButtons';
import {
  Copy,
  Check,
  Maximize2,
  Minimize2,
  WrapText,
  AlignLeft,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';

export interface CodeBlockProps {
  language?: string;
  code: string;
  childrenContent?: React.ReactNode;
  adjacentImage?: string;
}

export function CodeBlockView({
  language = 'text',
  code,
  childrenContent,
  adjacentImage,
}: CodeBlockProps) {
  const [wrap, setWrap] = useState(true);
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [fontSize, setFontSize] = useState(13);
  const cardRef = useRef<HTMLDivElement>(null);
  const fullscreenButtonRef = useRef<HTMLButtonElement>(null);
  const wasFullscreenRef = useRef(false);
  const placeholderHeight = useRef(200);
  const [copyError, setCopyError] = useState(false);
  const [compareMode, setCompareMode] = useState(false);

  const lines = useMemo(() => code.replace(/\r\n/g, '\n').split('\n'), [code]);
  const isLongCode = lines.length > 18;

  useDismissibleLayer(fullscreen, () => setFullscreen(false));
  useEffect(() => {
    if (fullscreen) {
      wasFullscreenRef.current = true;
      fullscreenButtonRef.current?.focus();
      return;
    }
    if (wasFullscreenRef.current) {
      wasFullscreenRef.current = false;
      fullscreenButtonRef.current?.focus();
    }
  }, [fullscreen]);

  const handleCopy = async () => {
    setCopyError(false);
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopyError(true);
    }
  };

  const card = (
    <div
      ref={cardRef}
      className={`code-block-card ${fullscreen ? 'is-fullscreen' : ''}`}
      role={fullscreen ? 'dialog' : undefined}
      aria-modal={fullscreen || undefined}
      aria-label={fullscreen ? '代码全屏阅读' : undefined}
    >
      <div className="code-block-header">
        <div className="code-block-meta">
          <span className="code-lang-badge">{language.toUpperCase()}</span>
          <span className="code-line-counter">{lines.length} 行</span>
        </div>

        <div className="code-block-actions">
          {adjacentImage && (
            <ToggleButton
              pressed={compareMode}
              className={`code-tool-btn ${compareMode ? 'active' : ''}`}
              onClick={() => setCompareMode(!compareMode)}
              title="网课原图对照模式"
            >
              对照
            </ToggleButton>
          )}

          <ToggleButton
            pressed={wrap}
            className="code-tool-btn"
            onClick={() => setWrap(!wrap)}
            title={wrap ? '切换为横向滚动' : '切换为自动换行'}
          >
            {wrap ? (
              <AlignLeft size={14} aria-hidden="true" />
            ) : (
              <WrapText size={14} aria-hidden="true" />
            )}
            <span className="tool-btn-label">{wrap ? '换行' : '滚动'}</span>
          </ToggleButton>

          <button
            type="button"
            className={`code-tool-btn ${copied ? 'is-copied' : ''}`}
            onClick={handleCopy}
            title="复制代码"
          >
            {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
            <span className="tool-btn-label">{copied ? '已复制' : '复制'}</span>
          </button>

          <IconButton
            ref={fullscreenButtonRef}
            pressed={fullscreen}
            className="code-tool-btn"
            aria-label={fullscreen ? '退出全屏' : '全屏沉浸查看'}
            title={fullscreen ? '退出全屏' : '全屏沉浸查看'}
            onClick={() => {
              placeholderHeight.current = cardRef.current?.getBoundingClientRect().height || 200;
              setFullscreen(!fullscreen);
            }}
          >
            {fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </IconButton>
        </div>
      </div>

      {copyError && (
        <p className="code-copy-error" role="status">
          复制失败，请长按选择代码后复制。
        </p>
      )}
      {compareMode && adjacentImage && (
        <div className="code-compare-image-pane">
          <img src={adjacentImage} alt="板书原图" loading="lazy" />
        </div>
      )}

      <div
        className={`code-content-wrapper ${
          isLongCode && !expanded && !fullscreen ? 'is-collapsed' : ''
        }`}
        style={{ fontSize: `${fontSize}px` }}
      >
        <pre className={`code-pre ${wrap ? 'wrap-mode' : 'scroll-mode'}`}>
          <code>{childrenContent || code}</code>
        </pre>

        {isLongCode && !expanded && !fullscreen && (
          <div className="code-fade-overlay">
            <button type="button" className="code-expand-btn" onClick={() => setExpanded(true)}>
              <ChevronDown size={14} />
              <span>展开全部（共 {lines.length} 行）</span>
            </button>
          </div>
        )}
      </div>

      {isLongCode && expanded && !fullscreen && (
        <div className="code-collapse-footer">
          <button type="button" className="code-collapse-btn" onClick={() => setExpanded(false)}>
            <ChevronUp size={14} />
            <span>收起超长代码</span>
          </button>
        </div>
      )}

      {fullscreen && (
        <div className="code-fullscreen-bar">
          <span className="font-adjust-label">字号:</span>
          <IconButton
            className="font-adjust-btn"
            aria-label="减小代码字号"
            title="减小代码字号"
            onClick={() => setFontSize((s) => Math.max(11, s - 1))}
          >
            <span>A-</span>
          </IconButton>
          <span className="font-size-indicator">{fontSize}px</span>
          <IconButton
            className="font-adjust-btn"
            aria-label="增大代码字号"
            title="增大代码字号"
            onClick={() => setFontSize((s) => Math.min(20, s + 1))}
          >
            <span>A+</span>
          </IconButton>
          <button
            type="button"
            className="fullscreen-exit-btn"
            onClick={() => setFullscreen(false)}
          >
            退出
          </button>
        </div>
      )}
    </div>
  );
  return fullscreen ? (
    <>
      <div className="code-block-placeholder" style={{ height: placeholderHeight.current }} />
      {createPortal(
        <>
          <div className="code-fullscreen-backdrop" onClick={() => setFullscreen(false)} />
          {card}
        </>,
        document.body,
      )}
    </>
  ) : (
    card
  );
}
