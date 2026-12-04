import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, FileText, Folder, GitBranch, List, Network, Search, X } from 'lucide-react';
import type { Manifest, User } from '../../shared/types';
import Modal from './Modal';
import { useDismissibleLayer } from './readerNavigation';
import { fileBlob } from './data/libraryRepository';
import { sessionSignal } from './data/session';
import {
  directoryEntries,
  extractFileLinks,
  graphFileSupported,
  nextGraphBatch,
  GRAPH_FILE_BYTES,
  type FileLink,
  type GraphEntry,
} from './fileGraphModel';
import './file-graph.css';

const PAGE = 32;
export default function FileGraph({
  user,
  manifest,
  current,
  openFile,
  close,
}: {
  user: User;
  manifest: Manifest;
  current?: string;
  openFile: (path: string) => void;
  close: () => void;
}) {
  const [mode, setMode] = useState<'tree' | 'links'>('tree');
  const [directory, setDirectory] = useState('');
  const [focus, setFocus] = useState(current || manifest.files[0]?.path || '');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [list, setList] = useState(false);
  const [links, setLinks] = useState<FileLink[]>([]);
  const [done, setDone] = useState<Set<string>>(new Set());
  const [failed, setFailed] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [width, setWidth] = useState(600);
  const canvas = useRef<HTMLDivElement>(null);
  const scan = useRef<AbortController | null>(null);
  useDismissibleLayer(true, close);
  useEffect(() => () => scan.current?.abort(), []);
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    setWidth(element.clientWidth);
    return () => observer.disconnect();
  }, [list]);
  useEffect(() => {
    setPage(0);
    canvas.current?.scrollTo(0, 0);
  }, [mode, directory, focus, query]);
  const candidates = useMemo(() => manifest.files.filter(graphFileSupported), [manifest]);
  const paths = useMemo(() => manifest.files.map((file) => file.path), [manifest]);
  const connected = useMemo(() => {
    const result = new Map<string, string>();
    for (const link of links) {
      const path = link.from === focus ? link.to : link.to === focus ? link.from : undefined;
      if (path) {
        const relation = link.from === focus ? '引用' : '被引用';
        result.set(path, result.has(path) && result.get(path) !== relation ? '互相引用' : relation);
      }
    }
    return result;
  }, [links, focus]);
  const entries = useMemo<GraphEntry[]>(() => {
    if (query.trim())
      return manifest.files
        .filter((file) => file.path.toLowerCase().includes(query.trim().toLowerCase()))
        .map((file) => ({
          path: file.path,
          name: file.path.split('/').pop()!,
          directory: false,
          count: 1,
        }));
    if (mode === 'tree') return directoryEntries(manifest.files, directory);
    return [...connected.keys()]
      .sort()
      .map((path) => ({ path, name: path.split('/').pop()!, directory: false, count: 1 }));
  }, [manifest, query, mode, directory, connected]);
  const visible = entries.slice(page * PAGE, (page + 1) * PAGE);
  const center = mode === 'tree' ? directory || manifest.library.name : focus;
  const related = (path: string) => {
    setFocus(path);
    setMode('links');
    setQuery('');
  };
  const open = (path: string) => {
    openFile(path);
    close();
  };
  const analyze = async (retry = false) => {
    if (scan.current) return;
    const life = new AbortController();
    scan.current = life;
    const signal = AbortSignal.any([life.signal, sessionSignal()]);
    const visited = new Set(done);
    if (retry) for (const path of failed) visited.delete(path);
    // Start with the focused file. Each click has a bounded network/CPU budget.
    const ordered = [...candidates].sort(
      (a, b) => Number(b.path === focus) - Number(a.path === focus),
    );
    const batch = nextGraphBatch(ordered, visited);
    setBusy(true);
    try {
      for (const file of batch) {
        signal.throwIfAborted();
        try {
          const blob = await fileBlob(user, manifest.library.id, file, navigator.onLine, signal);
          if (blob.size > GRAPH_FILE_BYTES) throw new Error('文件超出本次分析大小限制');
          const text = await blob.text();
          signal.throwIfAborted();
          const found = extractFileLinks(file.path, text, paths);
          setLinks((previous) => [...previous.filter((link) => link.from !== file.path), ...found]);
          setFailed((previous) => {
            const next = new Set(previous);
            next.delete(file.path);
            return next;
          });
        } catch {
          if (signal.aborted) return;
          setFailed((previous) => new Set(previous).add(file.path));
        }
        visited.add(file.path);
        setDone(new Set(visited));
      }
    } finally {
      scan.current = null;
      if (!signal.aborted) setBusy(false);
    }
  };
  const narrow = width < 520;
  const nodeWidth = Math.max(150, Math.min(narrow ? width - 62 : width / 2 - 56, 280));
  const rootX = width / 2;
  const positions = visible.map((entry, i) => ({
    entry,
    x: narrow ? width / 2 + 12 : width * (i % 2 ? 0.75 : 0.25),
    y: 152 + (narrow ? i : Math.floor(i / 2)) * 88,
  }));
  const height = Math.max(
    260,
    224 + (narrow ? visible.length : Math.ceil(visible.length / 2)) * 88,
  );
  const renderNode = (entry: GraphEntry, style?: React.CSSProperties) => (
    <div
      key={entry.path}
      className={`graph-node${entry.path === current ? ' current' : ''}`}
      style={style}
    >
      <button
        className="graph-node-open"
        title={entry.path}
        aria-label={`${entry.directory ? '展开目录' : '打开文件'} ${entry.path}`}
        onClick={() => (entry.directory ? setDirectory(entry.path) : open(entry.path))}
      >
        {entry.directory ? <Folder size={18} /> : <FileText size={18} />}
        <span>
          <strong>{entry.name}</strong>
          <small>
            {query
              ? entry.path
              : entry.directory
                ? `${entry.count} 个文件`
                : mode === 'links'
                  ? `${connected.get(entry.path)} · ${entry.path}`
                  : entry.path === current
                    ? '正在阅读'
                    : '打开阅读'}
          </small>
        </span>
      </button>
      {!entry.directory && (
        <button
          className="graph-node-relations"
          title="查看文件引用"
          aria-label={`查看引用 ${entry.path}`}
          onClick={() => related(entry.path)}
        >
          <GitBranch size={16} />
        </button>
      )}
    </div>
  );
  return (
    <Modal title="文件知识图谱" close={close} scrimClassName="file-graph-scrim">
      <p className="graph-project" title={manifest.library.name}>
        {manifest.library.name}
        <span>{manifest.files.length} 个文件</span>
      </p>
      <div className="graph-toolbar">
        <div className="graph-modes" aria-label="图谱类型">
          <button
            aria-pressed={mode === 'tree'}
            onClick={() => {
              setMode('tree');
              setQuery('');
            }}
          >
            <Folder size={16} />
            目录图
          </button>
          <button
            aria-pressed={mode === 'links'}
            disabled={!focus}
            onClick={() => {
              setMode('links');
              setQuery('');
            }}
          >
            <GitBranch size={16} />
            文件引用
          </button>
        </div>
        <button
          className="icon-button"
          aria-label={list ? '切换为关系图' : '切换为列表'}
          onClick={() => setList(!list)}
        >
          {list ? <Network size={18} /> : <List size={18} />}
        </button>
      </div>
      <label className="graph-search">
        <Search size={16} />
        <input
          aria-label="搜索图谱文件"
          placeholder="在项目中找文件…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {query && (
          <button aria-label="清空图谱搜索" onClick={() => setQuery('')}>
            <X size={15} />
          </button>
        )}
      </label>
      {mode === 'tree' && (
        <nav className="graph-breadcrumbs" aria-label="图谱目录路径">
          <button onClick={() => setDirectory('')}>项目</button>
          {directory
            .split('/')
            .filter(Boolean)
            .map((part, i, parts) => (
              <button key={i} onClick={() => setDirectory(parts.slice(0, i + 1).join('/'))}>
                / {part}
              </button>
            ))}
        </nav>
      )}
      {mode === 'links' && (
        <div className="graph-analysis">
          <div>
            <p role="status">
              {busy
                ? '正在分析引用'
                : `已分析 ${done.size - failed.size} / ${candidates.length} 个文件`}
              {failed.size > 0 && ` · ${failed.size} 个未读取`}
            </p>
            <small>
              识别 Markdown 链接、JS / TS 与 Java 的明确导入。每次最多 24
              个文件，仅在点击后读取；未分析不代表没有引用。
            </small>
            {manifest.files.length > candidates.length && (
              <small>
                有 {manifest.files.length - candidates.length} 个附件、大于 128 KB
                或暂不支持的文件，仅显示目录关系。
              </small>
            )}
          </div>
          {done.size < candidates.length && (
            <button className="button secondary" disabled={busy} onClick={() => void analyze()}>
              {busy ? '分析中…' : done.size ? '继续分析引用' : '分析文件引用'}
            </button>
          )}
          {!busy && failed.size > 0 && (
            <button className="button secondary" onClick={() => void analyze(true)}>
              重试未读取文件
            </button>
          )}
          {busy && (
            <button
              className="button secondary"
              onClick={() => {
                scan.current?.abort();
                setBusy(false);
              }}
            >
              停止分析
            </button>
          )}
        </div>
      )}
      <div className="graph-view" ref={canvas}>
        {list || query ? (
          <div className="graph-list">{visible.map((entry) => renderNode(entry))}</div>
        ) : (
          <div className="graph-canvas" style={{ height }}>
            <svg width={width} height={height} aria-hidden="true">
              {positions.map(({ entry, x, y }) => (
                <path
                  key={entry.path}
                  className={mode === 'links' ? 'reference' : ''}
                  d={
                    narrow
                      ? `M ${rootX} 90 L 24 90 L 24 ${y} L ${x - nodeWidth / 2} ${y}`
                      : `M ${rootX} 90 C ${rootX} ${y - 24}, ${x} ${y - 74}, ${x} ${y - 32}`
                  }
                />
              ))}
            </svg>
            <button
              className="graph-root"
              style={{ left: rootX, width: nodeWidth }}
              title={center}
              aria-label={
                mode === 'links' ? `打开文件 ${focus}` : directory ? '返回上级目录' : '项目根目录'
              }
              onClick={() =>
                mode === 'links'
                  ? open(focus)
                  : setDirectory(directory.split('/').slice(0, -1).join('/'))
              }
            >
              {mode === 'links' ? (
                <FileText size={19} />
              ) : directory ? (
                <ArrowLeft size={19} />
              ) : (
                <Folder size={19} />
              )}
              <span>
                {center.split('/').pop()}
                <small>{mode === 'tree' ? '目录关系' : '当前文件 · 点击阅读'}</small>
              </span>
            </button>
            {positions.map(({ entry, x, y }) =>
              renderNode(entry, { left: x, top: y, width: nodeWidth }),
            )}
          </div>
        )}
        {!entries.length && (
          <p className="graph-empty">
            {query
              ? '没有找到文件'
              : mode === 'links'
                ? done.size
                  ? '已分析的文件中暂未找到相关引用，可继续分析其他文件。'
                  : '点击「分析文件引用」，查看文件之间的联系。'
                : '这个目录还没有文件。'}
          </p>
        )}
      </div>
      <footer className="graph-footer">
        <span>
          {query ? '搜索结果' : mode === 'links' ? '虚线表示明确引用' : '实线表示目录包含'} ·{' '}
          {entries.length} 项
        </span>
        {entries.length > PAGE && (
          <div>
            <button
              disabled={!page}
              onClick={() => {
                setPage(page - 1);
                canvas.current?.scrollTo(0, 0);
              }}
            >
              上一页
            </button>
            <span>
              {page + 1} / {Math.ceil(entries.length / PAGE)}
            </span>
            <button
              disabled={(page + 1) * PAGE >= entries.length}
              onClick={() => {
                setPage(page + 1);
                canvas.current?.scrollTo(0, 0);
              }}
            >
              下一页
            </button>
          </div>
        )}
      </footer>
    </Modal>
  );
}
