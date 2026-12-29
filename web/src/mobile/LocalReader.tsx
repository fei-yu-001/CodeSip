import { readerTableComponents } from '../markdown/ReaderTable';
import { ArrowLeft, BookOpen, CodeXml, FolderPlus, Minus, Plus, Share2, WrapText } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Components } from 'hast-util-to-jsx-runtime';
import { useMarkdownDocument } from '../markdown/useMarkdownDocument';
import { MarkdownChunkView } from '../markdown/MarkdownChunkView';
import { decodeLocalText, markdownName, validateFileName, validateFileSize } from './filePolicy';
import {
  nativeFiles,
  parseFileInfo,
  readNativeFile,
  shareDocument,
  waitForNativeShare,
  type NativeFileInfo,
} from './nativeFiles';
import { observeNativeFiles } from './nativeFileEvents';
import { PageMain } from '../../../shared/a11y/PageMain';
import { SkipLink } from '../../../shared/a11y/SkipLink';
import { formatDocumentTitle, useDocumentTitle } from '../../../shared/a11y/useDocumentTitle';

export default function LocalReader() {
  const [file, setFile] = useState<File>();
  const [info, setInfo] = useState<NativeFileInfo>();
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sharing, setSharing] = useState(false);
  const shareController = useRef<AbortController | null>(null);
  useEffect(() => () => shareController.current?.abort(), []);
  const [fontSize, setFontSize] = useState(17);
  const [wrap, setWrap] = useState(true);
  const [source, setSource] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const loadGeneration = useRef(0);
  const anchor = useRef<
    { element: Element; top: number } | { range: Range; top: number } | undefined
  >(undefined);
  useLayoutEffect(() => {
    const saved = anchor.current;
    if (!saved || !scrollRef.current) return;
    const top =
      'element' in saved
        ? saved.element.getBoundingClientRect().top
        : saved.range.getBoundingClientRect().top;
    scrollRef.current.scrollTop += top - saved.top;
    anchor.current = undefined;
  }, [fontSize, wrap]);
  const bridge = nativeFiles();
  useDocumentTitle(
    formatDocumentTitle([file?.name, '本地阅读', 'CodeSip'], '本地阅读 · CodeSip'),
    '本地阅读 · CodeSip',
  );
  const isZip = /\.zip$/i.test(file?.name || '');
  const isMarkdown = markdownName(file?.name || '');
  const parsed = useMarkdownDocument(isMarkdown && !source ? text : '');
  const components = useMemo<Partial<Components>>(
    () => ({
      ...readerTableComponents,
      // Local files never fetch external images, follow links or execute document HTML.
      img: ({ alt }) => <span className="local-attachment">[图片：{alt || '未加载'}]</span>,
      a: ({ children }) => <span className="local-link">{children}</span>,
      input: ({ checked }) => <input type="checkbox" checked={!!checked} disabled readOnly />,
    }),
    [],
  );
  async function load(next: File, nativeInfo?: NativeFileInfo) {
    const generation = ++loadGeneration.current;
    setBusy(true);
    setError('');
    // Never leave the previous file's action buttons enabled while loading a new source.
    setFile(undefined);
    setInfo(undefined);
    setText('');
    try {
      validateFileName(next.name);
      validateFileSize(next.name, next.size);
      const content = /\.zip$/i.test(next.name)
        ? ''
        : decodeLocalText(new Uint8Array(await next.arrayBuffer()));
      if (loadGeneration.current !== generation) return;
      setFile(next);
      setInfo(nativeInfo);
      setText(content);
      setSource(false);
      scrollRef.current?.scrollTo(0, 0);
    } catch (cause) {
      if (loadGeneration.current === generation)
        setError(cause instanceof Error ? cause.message : '无法读取文件');
    } finally {
      if (loadGeneration.current === generation) setBusy(false);
    }
  }
  useEffect(() => {
    if (!bridge) return;
    let last = '';
    let controller = new AbortController();
    let stopped = false;
    async function receive() {
      try {
        const snapshot = JSON.parse(bridge!.snapshot());
        if (snapshot.error) {
          controller.abort();
          loadGeneration.current++;
          setError('无法读取这份文件，请确认文件类型和访问权限');
          setBusy(false);
          setFile(undefined);
          setInfo(undefined);
          setText('');
          return;
        }
        if (snapshot.loading) {
          controller.abort();
          loadGeneration.current++;
          setBusy(true);
          setFile(undefined);
          setInfo(undefined);
          setText('');
          return;
        }
        if (!snapshot.file) return;
        const next = parseFileInfo(snapshot.file);
        if (next.id === last) return;
        last = next.id;
        controller.abort();
        controller = new AbortController();
        const signal = controller.signal;
        setBusy(true);
        setFile(undefined);
        setInfo(undefined);
        setText('');
        setError('');
        const incoming = await readNativeFile(next, signal);
        if (!stopped && !signal.aborted) await load(incoming, next);
      } catch (cause) {
        if (!stopped && !(cause instanceof DOMException && cause.name === 'AbortError')) {
          setError('无法读取这份文件，请重新打开');
          setBusy(false);
        }
      }
    }
    const stop = observeNativeFiles(bridge, receive);
    return () => {
      stopped = true;
      stop();
      controller.abort();
      loadGeneration.current++;
    };
  }, []);
  const rememberPosition = () => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const bounds = scroller.getBoundingClientRect();
    const blocks = [...scroller.querySelectorAll('[data-source-line]')];
    const block = blocks.find((node) => node.getBoundingClientRect().bottom > bounds.top + 8);
    if (block) anchor.current = { element: block, top: block.getBoundingClientRect().top };
    else {
      const caret = document.caretRangeFromPoint?.(bounds.left + 24, bounds.top + 12);
      if (caret && scroller.contains(caret.startContainer)) {
        if (
          caret.startContainer.nodeType === Node.TEXT_NODE &&
          caret.startOffset < (caret.startContainer.textContent?.length || 0)
        )
          caret.setEnd(caret.startContainer, caret.startOffset + 1);
        anchor.current = { range: caret, top: caret.getBoundingClientRect().top };
      }
    }
  };
  const resize = (step: number) => {
    rememberPosition();
    setFontSize((value) => Math.min(26, Math.max(13, value + step)));
  };
  useEffect(() => {
    if (!isMarkdown || source) return;
    if (parsed.error) {
      setSource(true);
      setError('排版暂不可用，已打开只读原文');
      return;
    }
    if (parsed.done) return;
    const timer = setTimeout(() => {
      setSource(true);
      setError('文档排版耗时过长，已切换为只读原文');
    }, 12000);
    return () => clearTimeout(timer);
  }, [isMarkdown, source, parsed.done, parsed.error, text]);
  return (
    <>
      <SkipLink />
      <PageMain className="local-reader" data-reader-theme="paper-light">
      <header className="local-header">
        {bridge && (
          <button aria-label="返回资料库" title="返回资料库" onClick={() => bridge.close()}>
            <ArrowLeft size={20} />
          </button>
        )}
        <div className="local-file-bar">
          <h1 title={file?.name}>{file?.name || 'CodeSip 本地阅读'}</h1>
          <span>原文件只读 · 未上传</span>
        </div>
      </header>
      {!bridge && (
        <label className="local-picker">
          选择本地文件
          <input
            aria-label="选择本地文件"
            type="file"
            accept=".md,.mdown,.markdown,.markdn,.txt,.zip,.js,.ts,.tsx,.py,.rs,.json,.html,.css,.java,.ets"
            onChange={(e) => {
              const next = e.target.files?.[0];
              if (next) void load(next);
              e.target.value = '';
            }}
          />
        </label>
      )}
      {error && (
        <p role="alert" className="local-error">
          {error}
        </p>
      )}
      {busy && <p role="status">正在读取文件…</p>}
      {file && (
        <nav className="local-actions" aria-label="文件操作">
          <button
            aria-label="分享文件"
            onClick={async () => {
              setError('');
              setSharing(true);
              const controller = new AbortController();
              shareController.current = controller;
              try {
                if (bridge && info) {
                  if (!bridge.share(info.id)) throw new Error('无法打开分享面板');
                  await waitForNativeShare(bridge, controller.signal);
                } else await shareDocument(file.name, file, controller.signal);
              } catch (cause) {
                if (
                  !controller.signal.aborted &&
                  !(cause instanceof DOMException && cause.name === 'AbortError')
                )
                  setError(cause instanceof Error ? cause.message : '分享失败');
              } finally {
                if (!controller.signal.aborted) setSharing(false);
                if (shareController.current === controller) shareController.current = null;
              }
            }}
            disabled={sharing}
            title="在系统分享面板中可选择微信"
          >
            <Share2 size={18} />
          </button>
          {bridge && info && (
            <button
              aria-label="加入资料库"
              title="加入资料库"
              onClick={() => {
                if (!bridge.openLibrary(info.id)) setError('文件已失效，请重新打开');
              }}
            >
              <FolderPlus size={19} />
              <span>加入资料库</span>
            </button>
          )}
          {!isZip && (
            <>
              <div role="group" aria-label="阅读字号" className="local-zoom">
                <button aria-label="减小字号" title="减小字号" disabled={fontSize <= 13} onClick={() => resize(-1)}>
                  <Minus size={17} />
                </button>
                <span aria-label="当前字号">{fontSize}</span>
                <button aria-label="增大字号" title="增大字号" disabled={fontSize >= 26} onClick={() => resize(1)}>
                  <Plus size={17} />
                </button>
              </div>
              {isMarkdown ? (
                <button aria-pressed={source} onClick={() => setSource(!source)}
                  aria-label={source ? '阅读视图' : '查看原文'} title={source ? '阅读视图' : '查看原文'}>
                  {source ? <BookOpen size={19} /> : <CodeXml size={19} />}
                </button>
              ) : null}
              {(!isMarkdown || source) && (
                <button
                  title="自动换行"
                  aria-label="自动换行"
                  aria-pressed={wrap}
                  onClick={() => {
                    rememberPosition();
                    setWrap(!wrap);
                  }}
                >
                  <WrapText size={18} />
                </button>
              )}
            </>
          )}
        </nav>
      )}
      <div className="local-content" ref={scrollRef} style={{ fontSize }}>
        {isZip ? (
          <p>ZIP 保留原文件。点击“加入资料库”，确认导入后即可阅读其中的文件。</p>
        ) : (
          file && (
            <>
              {isMarkdown && !source ? (
                <article className="markdown-body markdown-content">
                  {parsed.error ? (
                    <>
                      <p role="alert">排版失败，可以查看原文。</p>
                      <button onClick={() => setSource(true)}>查看原文</button>
                    </>
                  ) : (
                    parsed.chunks.map((chunk, index) => (
                      <MarkdownChunkView key={index} chunk={chunk} components={components} />
                    ))
                  )}
                </article>
              ) : (
                <pre className={wrap ? 'local-source wrap' : 'local-source'}>{text}</pre>
              )}
            </>
          )
        )}
        {!file && !busy && !error && <p>支持 Markdown、文本、源码和 ZIP。打开文件不会自动上传。</p>}
      </div>
      </PageMain>
    </>
  );
}
