import { storeEdition } from './edition';
import { isLocalUser } from './localAccount';
import { useQiqiReadingContext } from './useQiqiReadingContext';
import ReaderMedia from './ReaderMedia';
import { readerMediaType, resolveReaderMedia, mediaSource } from './mediaFiles';
import { readerTableComponents } from './markdown/ReaderTable';
import 'katex/dist/katex.min.css';
import './markdown/formatting.css';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import type { Components } from 'hast-util-to-jsx-runtime';
import { MarkdownChunkView } from './markdown/MarkdownChunkView';
import type { MarkdownChunk } from './markdown/types';
import { useMarkdownDocument } from './markdown/useMarkdownDocument';
import { VaultImage } from './VaultImage';
import {
  Code,
  Eye,
  EyeOff,
  MessageCircle,
  MessageSquarePlus,
  List,
  Pencil,
  SlidersHorizontal,
} from 'lucide-react';
import { AnnotationPanel, type AnnotationTarget } from './AnnotationPanel';
import { useAnnotationWorkspace } from './useAnnotationWorkspace';
import { AnnotationStrip, stripItems, type StripActions, type StripItem } from './AnnotationStrip';
import { readerKey, trackReadingPosition, type ReaderTheme, type OutlineItem } from './readerState';
import type { Manifest, User } from '../../shared/types';
import { CodeBlockView } from './CodeBlockView';
import InteractiveWidget from './InteractiveWidget';
import Modal from './Modal';
import { useDismissibleLayer } from './readerNavigation';
import { useDocumentCopy } from './documentCopies';
import { DocumentEditor } from './DocumentEditor';
import { askQiqi, QIQI_CONTEXT_LIMIT } from './qiqiChat';
import SelectionActions from './SelectionActions';
import { readReadingSelection, type ReadingSelectionTarget } from './readerSelection';
function getNodeText(node: any): string {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string') return node;
  if (typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(getNodeText).join('');
  if (typeof node === 'object' && node.props && node.props.children) {
    return getNodeText(node.props.children);
  }
  return '';
}

export function resolveFile(source: string, target: string, paths: string[]): string | undefined {
  let decoded: string;
  try {
    decoded = decodeURIComponent(target.split('#')[0].split('?')[0]);
  } catch {
    return;
  }
  if (!decoded) return source;
  const normalize = (p: string) => {
    const out: string[] = [];
    for (const part of p.split('/')) {
      if (part === '..') out.pop();
      else if (part && part !== '.') out.push(part);
    }
    return out.join('/');
  };
  const parent = source.includes('/') ? source.slice(0, source.lastIndexOf('/') + 1) : '';
  const candidates = [normalize(parent + decoded), normalize(decoded)];
  for (const c of candidates)
    for (const value of [c, c + '.md']) if (paths.includes(value)) return value;
  const matches = paths.filter(
    (p) => p.split('/').pop() === decoded || p.split('/').pop() === decoded + '.md',
  );
  return matches.length === 1 ? matches[0] : undefined;
}
export default function MarkdownReader({
  active = true,
  sourceAvailable = true,
  text,
  path,
  user,
  manifest,
  offline,
  navigate,
  notify,
  theme,
  setTheme,
  line,
  heading,
  jump,
  onOutline,
}: {
  active?: boolean;
  sourceAvailable?: boolean;
  text: string;
  path: string;
  user: User;
  manifest: Manifest;
  offline: boolean;
  navigate: (path: string, line?: number, heading?: string) => void;
  notify: (message: string) => void;
  theme: ReaderTheme;
  setTheme: (theme: ReaderTheme) => void;
  line?: number;
  heading?: string;
  jump: number;
  onOutline: (items: OutlineItem[]) => void;
}) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [original, setOriginal] = useState(false);
  const [fontSize, setFontSize] = useState(() => {
    try {
      return Math.min(22, Math.max(14, Number(localStorage.getItem('codesip:font-size')) || 17));
    } catch {
      return 17;
    }
  });
  const [wide, setWide] = useState(() => {
    try {
      return localStorage.getItem('codesip:reading-width') === 'wide';
    } catch {
      return false;
    }
  });
  const [spacing, setSpacing] = useState(() => {
    try {
      return localStorage.getItem('codesip:line-spacing') === 'compact' ? 'compact' : 'relaxed';
    } catch {
      return 'relaxed';
    }
  });
  const [codeTheme, setCodeTheme] = useState<'obsidian' | 'paper'>(() => {
    try {
      return localStorage.getItem('codesip:code-block-theme') === 'paper' ? 'paper' : 'obsidian';
    } catch {
      return 'obsidian';
    }
  });
  useEffect(() => {
    document.documentElement.dataset.codeTheme = codeTheme;
  }, [codeTheme]);
  useDismissibleLayer(settingsOpen, () => setSettingsOpen(false));
  const [codeOnly, setCodeOnly] = useState(false);
  const articleRef = useRef<HTMLElement>(null);
  const identity = { userId: user.id, libraryId: manifest.library.id, path };
  const canEdit = manifest.library.kind === 'notes';
  const sourceHash = manifest.files.find((file) => file.path === path)?.hash || '';
  const workspace = useAnnotationWorkspace({
    identity,
    sourceHash,
    notify,
    active,
  });
  const target = workspace.target;
  const documentCopy = useDocumentCopy(identity, text, sourceHash, canEdit);
  // Keep the hidden reading surface stable while typing in the editor.
  const readingText = useRef(documentCopy.content);
  if (!editorOpen) readingText.current = documentCopy.content;
  const displayText = original && sourceAvailable ? text : readingText.current;
  const parsed = useMarkdownDocument(displayText);
  const positionKey = readerKey('position', identity);
  const selectionRef = useRef<(AnnotationTarget & { truncated?: boolean }) | null>(null);
  const [hasSelection, setHasSelection] = useState(false);
  const resolveSelection = (range: Range): ReadingSelectionTarget => {
    const node = range.startContainer;
    const element = node instanceof Element ? node : node.parentElement;
    let snippet = range.toString().trim();
    if (range.commonAncestorContainer instanceof Element &&
        range.commonAncestorContainer.querySelector('.annotation-strips')) {
      const selected = range.cloneContents();
      selected.querySelectorAll('.annotation-strips').forEach((strip) => strip.remove());
      snippet = selected.textContent?.trim() || '';
    }
    return {
      line: Number(element?.closest<HTMLElement>('[data-source-line]')?.dataset.sourceLine) || 1,
      snippet: snippet.slice(0, QIQI_CONTEXT_LIMIT),
      truncated: snippet.length > QIQI_CONTEXT_LIMIT,
    };
  };
  useEffect(() => {
    const selection = () => {
      const content = articleRef.current?.querySelector<HTMLElement>('.markdown-content');
      const selected = readReadingSelection(content ?? null, resolveSelection);
      if (!selected) return;
      selectionRef.current = selected.target;
      setHasSelection(true);
    };
    document.addEventListener('selectionchange', selection);
    return () => document.removeEventListener('selectionchange', selection);
  }, []);
  useEffect(() => {
    const content = articleRef.current?.querySelector('.markdown-content');
    if (!content) return;
    const blocks = [...content.querySelectorAll<HTMLElement>('[data-source-line]')];
    const marked: HTMLElement[] = [];
    for (const line of workspace.referenceLines) {
      const block = blocks.filter((node) => Number(node.dataset.sourceLine) <= line).at(-1);
      if (block && !marked.includes(block)) {
        block.dataset.readingReference = 'true';
        marked.push(block);
      }
    }
    return () => {
      for (const block of marked) delete block.dataset.readingReference;
    };
  }, [workspace.referenceLines, parsed.chunks]);
  const selectedTarget = () => {
    const article = articleRef.current;
    const top = article?.getBoundingClientRect().top || 0;
    const block = Array.from(
      article?.querySelectorAll<HTMLElement>('.markdown-content [data-source-line]') || [],
    ).find(
      (element) =>
        element.getBoundingClientRect().bottom > top + 8 &&
        element.getBoundingClientRect().height > 0,
    );
    return (
      selectionRef.current || {
        line: Number(block?.dataset.sourceLine) || 1,
        snippet: (block?.textContent || path).slice(0, QIQI_CONTEXT_LIMIT),
        truncated: (block?.textContent?.length || 0) > QIQI_CONTEXT_LIMIT,
      }
    );
  };
  useQiqiReadingContext(active, identity, sourceHash, () => ({
    identity,
    sourceHash,
    editable: canEdit,
    ...selectedTarget(),
  }));
  const annotate = () => {
    const value = selectedTarget();
    workspace.openCreate({ ...value, snippet: value.snippet.slice(0, 2000) });
    selectionRef.current = null;
    setHasSelection(false);
  };
  const preference = (key: string, value: string) => {
    try {
      localStorage.setItem(key, value);
    } catch {
      notify('阅读设置已应用，本机暂时无法记住设置');
    }
  };
  useEffect(() => {
    onOutline(parsed.outline);
  }, [parsed.outline, onOutline]);
  useEffect(() => {
    const article = articleRef.current;
    if (article) return trackReadingPosition(article, positionKey, line === undefined);
  }, [displayText, positionKey, line === undefined]);
  const headingLine = heading
    ? parsed.outline.find(
        (item) => item.name.trim().toLocaleLowerCase() === heading.trim().toLocaleLowerCase(),
      )?.line
    : undefined;
  const targetLine = line ?? headingLine;
  const lastJump = useRef<{ text: string; line: number; jump: number } | null>(null);
  useEffect(() => {
    const article = articleRef.current;
    if (!active || !article || targetLine === undefined || !parsed.chunks.length) return;
    if (
      lastJump.current?.text === displayText &&
      lastJump.current.line === targetLine &&
      lastJump.current.jump === jump
    )
      return;
    // A search or outline click can arrive before its block has streamed in.
    if (!parsed.done && parsed.chunks.at(-1)!.endLine < targetLine) return;
    setCodeOnly(false);
    const frame = requestAnimationFrame(() => {
      const blocks = Array.from(article.querySelectorAll<HTMLElement>('[data-source-line]'));
      const block =
        blocks.filter((element) => Number(element.dataset.sourceLine) <= targetLine).at(-1) ||
        blocks[0];
      if (block) {
        // Outline/search targets may be inside nested collapsed sections.
        for (
          let parent = block.parentElement;
          parent && parent !== article;
          parent = parent.parentElement
        ) {
          if (parent instanceof HTMLDetailsElement) parent.open = true;
        }
        article.scrollTop +=
          block.getBoundingClientRect().top - article.getBoundingClientRect().top - 16;
        lastJump.current = { text: displayText, line: targetLine, jump };
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [active, targetLine, jump, displayText, parsed.chunks.length, parsed.done]);

  // Selection and toolbar state must not recreate the selected DOM nodes.
  const components = useMemo<Partial<Components>>(
    () => ({
      pre: ({ children, node }) => (
        <div className="code-block-source" data-source-line={node?.position?.start.line}>
          {children}
        </div>
      ),
      a: ({ href, children }) => storeEdition && /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href || '')
        ? <span>{children}</span> : (
        <a
          href={href}
          onClick={(event) => {
            if (/^https?:\/\/|^mailto:/.test(href || '')) return;
            event.preventDefault();
            const target = resolveFile(
              path,
              href || '',
              manifest.files.map((f) => f.path),
            );
            if (target) {
              let heading: string | undefined;
              try {
                heading = href?.includes('#')
                  ? decodeURIComponent(href.slice(href.indexOf('#') + 1))
                  : undefined;
              } catch {
                /* Open the file even if the fragment is malformed. */
              }
              navigate(target, undefined, heading);
            } else notify(storeEdition ? '未找到本机笔记，请检查文件名' : '未找到链接目标，请确认该笔记已同步且名称唯一');
          }}
          target={/^https?:\/\//.test(href || '') ? '_blank' : undefined}
          rel="noopener noreferrer"
        >
          {children}
        </a>
      ),
      img: ({ src, alt, width, height }) =>
        typeof src === 'string' && readerMediaType(src.split(/[?#]/)[0]) ? (
          <ReaderMedia
            user={user}
            libraryId={manifest.library.id}
            file={resolveReaderMedia(path, src, manifest.files)}
            active={active}
            offline={offline}
          />
        ) : (
          <VaultImage
            src={typeof src === 'string' ? src : undefined}
            alt={alt}
            width={width ? Number(width) : undefined}
            height={height ? Number(height) : undefined}
            user={user}
            manifest={manifest}
            path={path}
            offline={offline}
          />
        ),
      video: ({ src, node }) => (
        <ReaderMedia
          user={user}
          libraryId={manifest.library.id}
          active={active}
          offline={offline}
          file={resolveReaderMedia(path, mediaSource(src, node), manifest.files)}
        />
      ),
      audio: ({ src, node }) => (
        <ReaderMedia
          user={user}
          libraryId={manifest.library.id}
          active={active}
          offline={offline}
          file={resolveReaderMedia(path, mediaSource(src, node), manifest.files)}
        />
      ),
      ...readerTableComponents,
      code: ({ children, className }) => {
        const match = /language-([\w-]+)/.exec(className || '');
        const rawCode = getNodeText(children).replace(/\n$/, '');
        if (
          !storeEdition &&
          manifest.library.kind === 'notes' &&
          match &&
          /^(?:codesip-widget|interactive-html|widget-html)$/i.test(match[1])
        ) {
          return <InteractiveWidget code={rawCode} autoRun={false} />;
        }
        if (match || rawCode.includes('\n')) {
          return (
            <CodeBlockView
              language={match ? match[1] : 'text'}
              code={rawCode}
              childrenContent={children}
            />
          );
        }
        return <code className={className}>{children}</code>;
      },
      p: ({ children, node }) => <p data-source-line={node?.position?.start.line}>{children}</p>,
    }),
    [path, user, manifest, offline, navigate, notify, active],
  );
  const actions: StripActions = {
    workspace,
    userId: user.id,
    ask: (value) => askQiqi({ identity, sourceHash, editable: canEdit, ...value }),
    jumpTo: (line) => navigate(path, line),
    remove: (item) => {
      workspace.closeExpanded();
      workspace.persist(workspace.annotations, {
        type: 'delete',
        item: { ...item, syncStatus: 'deleting', pendingDelete: true },
      });
    },
    retry: () => {
      void workspace.sync?.();
    },
  };
  // Cache by parsed chunk so streaming more text doesn't disturb an active selection.
  const stripAfter = useMemo(() => {
    const strips = workspace.stripsHidden ? [] : stripItems(workspace);
    const cache = new WeakMap<MarkdownChunk, (node: unknown, index: number) => ReactElement | null>();
    return (chunk: MarkdownChunk) => {
      if (!strips.length) return;
      const existing = cache.get(chunk);
      if (existing) return existing;
      const groups = new Map<number, StripItem[]>();
      let owner = -1;
      let next = 0;
      for (const item of strips) {
        if (item.line < chunk.startLine) continue;
        if (item.line > chunk.endLine) break;
        while (next < chunk.tree.children.length) {
          const child = chunk.tree.children[next];
          if (child.type === 'element') {
            const line = Number(child.properties['data-source-line']);
            if (line > item.line) break;
            if (Number.isFinite(line)) owner = next;
          }
          next++;
        }
        if (owner < 0) continue;
        const group = groups.get(owner) || [];
        group.push(item);
        groups.set(owner, group);
      }
      const after = (_node: unknown, index: number) => {
        const items = groups.get(index);
        if (!items) return null;
        return (
          <>
            {items.map((item) => (
              <AnnotationStrip key={item.key} item={item} actions={actions} />
            ))}
          </>
        );
      };
      cache.set(chunk, after);
      return after;
    };
  }, [workspace.annotations, workspace.explanations, workspace.expanded, workspace.stripsHidden,
    sourceHash, canEdit, user.id, manifest.library.id, path, navigate, notify]);
  return (
    <div className="markdown-reader">
      {(documentCopy.copy || documentCopy.draft) && (
        <div className="reading-copy-status">
          <span>
            {original ? '电脑原文' : documentCopy.draft ? '我的编辑版 · 本机草稿' : '我的编辑版'}
            {(documentCopy.draft?.baseHash || documentCopy.copy?.baseHash) !== sourceHash &&
              ' · 原文有更新'}
          </span>
          {sourceAvailable && (
            <button type="button" onClick={() => setOriginal(!original)}>
              {original ? '查看我的编辑版' : '查看原文'}
            </button>
          )}
        </div>
      )}
      <article
        ref={articleRef}
        className={`markdown theme-${theme} ${codeOnly ? 'code-only-mode' : ''} ${wide ? 'reading-wide' : ''}`}
        style={
          {
            '--reader-font-size': `${fontSize}px`,
            '--reader-line-height': spacing === 'relaxed' ? '1.95' : '1.65',
          } as CSSProperties
        }
        onPointerDown={() => {
          selectionRef.current = null;
          setHasSelection(false);
        }}
        onClick={(event) => {
          if (!workspace.stripsHidden) return;
          if (window.getSelection()?.isCollapsed === false) return;
          const target = event.target as Element | null;
          if (
            !target ||
            target.closest(
              'a, button, summary, input, textarea, .annotation-strips, .interactive-widget-card, .code-block-card',
            )
          )
            return;
          const block = target.closest<HTMLElement>(
            '.markdown-content [data-reading-reference="true"][data-source-line]',
          );
          if (!block) return;
          const startLine = Number(block.dataset.sourceLine);
          if (!Number.isFinite(startLine)) return;
          const allBlocks = Array.from(
            articleRef.current?.querySelectorAll<HTMLElement>(
              '.markdown-content [data-source-line]',
            ) || [],
          );
          const idx = allBlocks.indexOf(block);
          const nextLine =
            idx >= 0 && allBlocks[idx + 1]
              ? Number(allBlocks[idx + 1].dataset.sourceLine)
              : Infinity;
          const endLine = Number.isFinite(nextLine) && nextLine > startLine ? nextLine - 1 : Infinity;
          const matchedLine = workspace.referenceLines.find(
            (refLine) => refLine >= startLine && refLine <= endLine,
          );
          if (matchedLine !== undefined) workspace.openLine(matchedLine);
        }}
        contentEditable={false}
      >
        <div
          className="markdown-content"
          data-render-complete={parsed.done}
          hidden={!parsed.chunks.length && !parsed.done}
        >
          {parsed.chunks.map((chunk, index) => (
            <MarkdownChunkView
              key={index}
              chunk={chunk}
              components={components}
              after={stripAfter(chunk)}
            />
          ))}
        </div>
        {parsed.error ? (
          <p role="alert">
            正文排版失败。
            <button type="button" onClick={parsed.retry}>
              重试
            </button>
          </p>
        ) : (
          !parsed.done && (
            <p className="markdown-loading" role="status">
              {parsed.chunks.length ? '正在加载后续内容…' : '正在排版…'}
            </p>
          )
        )}
      </article>
      <SelectionActions
        active={active && !target && !editorOpen && !settingsOpen && !workspace.listOpen}
        source={displayText}
        container={articleRef}
        contentSelector=".markdown-content"
        resolve={resolveSelection}
        annotate={(value) => {
          workspace.openCreate({ ...value, snippet: value.snippet.slice(0, 2000) });
          selectionRef.current = null;
          setHasSelection(false);
        }}
        ask={(value) => askQiqi({ identity, sourceHash, editable: canEdit, ...value })}
      />
      <AnnotationPanel
        workspace={workspace}
        surface={articleRef}
        identity={identity}
        sourceHash={sourceHash}
        editable={canEdit}
        notify={notify}
        jumpTo={(line) => navigate(path, line)}
      />
      <nav className="reading-actions" aria-label="阅读操作">
        <button
          type="button"
          title="添加笔记批注"
          disabled={!parsed.chunks.length}
          onPointerDown={(e) => e.preventDefault()}
          onClick={annotate}
        >
          <MessageSquarePlus size={19} aria-hidden="true" />
          <span>{hasSelection ? '选段批注' : '批注'}</span>
        </button>
        {!storeEdition && (
          <button
            type="button"
            title="选段问阅读助手"
            disabled={!parsed.chunks.length}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => askQiqi({ identity, sourceHash, editable: canEdit, ...selectedTarget() })}
          >
            <MessageCircle size={19} aria-hidden="true" />
            <span>阅读助手</span>
            <span className="sr-only">选段提问</span>
          </button>
        )}
        <button type="button" title="查看批注列表" onClick={() => workspace.openList()}>
          <List size={19} aria-hidden="true" />
          <span>批注列表</span>
          {workspace.annotations.length > 0 && (
            <span className="annotation-count" aria-hidden="true">
              {workspace.annotations.length}
            </span>
          )}
        </button>
        <button
          type="button"
          aria-pressed={!workspace.stripsHidden}
          title={workspace.stripsHidden ? '显示行内批注' : '折叠行内批注'}
          onClick={workspace.toggleStrips}
        >
          {workspace.stripsHidden ? (
            <EyeOff size={19} aria-hidden="true" />
          ) : (
            <Eye size={19} aria-hidden="true" />
          )}
          <span>{workspace.stripsHidden ? '显示批注' : '折叠批注'}</span>
        </button>
        {workspace.legacy.length > 0 && (
          <button type="button" onClick={() => workspace.openList(true)}>
            查看旧版批注（{workspace.legacy.length}）
          </button>
        )}
        {canEdit && (
          <button
            type="button"
            aria-label={documentCopy.draft ? '继续编辑文档' : '编辑文档'}
            title="编辑文档"
            disabled={!documentCopy.loaded}
            onClick={() => {
              setOriginal(false);
              setEditorOpen(true);
            }}
          >
            <Pencil size={19} aria-hidden="true" />
            <span>{documentCopy.draft ? '继续编辑' : '编辑'}</span>
          </button>
        )}
        <button type="button" onClick={() => setSettingsOpen(true)}>
          <SlidersHorizontal size={19} aria-hidden="true" />
          <span>阅读设置</span>
        </button>
      </nav>
      {active &&
        settingsOpen &&
        createPortal(
          <Modal
            title="阅读设置"
            close={() => setSettingsOpen(false)}
            scrimClassName="reader-sheet-scrim"
          >
            <div className="reader-settings">
              <p className="reader-setting-label">纸张与配色</p>
              <div className="reader-theme-options">
                {(
                  [
                    ['paper-light', '素笺暖白'],
                    ['warm-slate', '松烟暖灰'],
                    ['sepia-parchment', '羊皮纸棕'],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    className={`reader-theme-option sample-${value}`}
                    aria-pressed={theme === value}
                    onClick={() => setTheme(value)}
                  >
                    <span>文</span>
                    {label}
                  </button>
                ))}
              </div>
              <div className="reader-setting-row">
                <span>正文字号</span>
                <div className="reader-stepper">
                  <button
                    type="button"
                    aria-label="减小字号"
                    disabled={fontSize <= 14}
                    onClick={() => {
                      setFontSize(fontSize - 1);
                      preference('codesip:font-size', String(fontSize - 1));
                    }}
                  >
                    <span aria-hidden="true">A−</span>
                  </button>
                  <output aria-label="当前字号">{fontSize}</output>
                  <button
                    type="button"
                    aria-label="增大字号"
                    disabled={fontSize >= 22}
                    onClick={() => {
                      setFontSize(fontSize + 1);
                      preference('codesip:font-size', String(fontSize + 1));
                    }}
                  >
                    <span aria-hidden="true">A+</span>
                  </button>
                </div>
              </div>
              <div className="reader-setting-row">
                <span>阅读宽度</span>
                <div className="reader-segment">
                  <button
                    type="button"
                    aria-pressed={!wide}
                    onClick={() => {
                      setWide(false);
                      preference('codesip:reading-width', 'comfortable');
                    }}
                  >
                    舒适
                  </button>
                  <button
                    type="button"
                    aria-pressed={wide}
                    onClick={() => {
                      setWide(true);
                      preference('codesip:reading-width', 'wide');
                    }}
                  >
                    铺满
                  </button>
                </div>
              </div>
              <div className="reader-setting-row">
                <span>段落行距</span>
                <div className="reader-segment">
                  {[
                    ['compact', '紧凑'],
                    ['relaxed', '舒展'],
                  ].map(([value, label]) => (
                    <button
                      type="button"
                      key={value}
                      aria-pressed={spacing === value}
                      onClick={() => {
                        setSpacing(value);
                        preference('codesip:line-spacing', value);
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="reader-setting-row">
                <span>代码块皮肤</span>
                <div className="reader-segment">
                  {(
                    [
                      ['obsidian', '黑曜石'],
                      ['paper', '浅纸'],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      type="button"
                      key={value}
                      aria-pressed={codeTheme === value}
                      onClick={() => {
                        setCodeTheme(value);
                        preference('codesip:code-block-theme', value);
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <button
                type="button"
                className="reader-code-filter"
                aria-pressed={codeOnly}
                onClick={() => {
                  setCodeOnly(!codeOnly);
                  setSettingsOpen(false);
                }}
              >
                <Code size={18} />
                <span>仅看代码</span>
                <span>{codeOnly ? '已开启' : '已关闭'}</span>
              </button>
            </div>
          </Modal>,
          document.body,
        )}
      <DocumentEditor
        open={active && editorOpen}
        close={() => setEditorOpen(false)}
        document={documentCopy}
        path={path}
        notify={notify}
        localOnly={isLocalUser(user)}
      />
    </div>
  );
}
