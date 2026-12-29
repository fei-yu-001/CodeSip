import { currentQiqiReadingContext, readingContextChanged } from './useQiqiReadingContext';
import QiqiEditPreview from './QiqiEditPreview';
import QiqiCreateNotePreview from './QiqiCreateNotePreview';
import QiqiAnnotationPreview from './QiqiAnnotationPreview';
import QiqiSummaryPreview from './QiqiSummaryPreview';
import QiqiContextPicker from './QiqiContextPicker';
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowUp,
  BatteryCharging,
  BatteryFull,
  BatteryLow,
  ChevronDown,
  Copy,
  FileText,
  Folder,
  FolderSearch,
  History,
  ImagePlus,
  Library,
  Maximize2,
  MessageCircle,
  MessageCirclePlus,
  Minimize2,
  Plus,
  Square,
  Bot,
  Trash2,
  X,
} from 'lucide-react';
import { useDismissibleLayer } from './readerNavigation';
import { useAnnotations, type Annotation } from './readerState';
import { onPrivateDataCleared } from './data/session';
import { type QiqiContext, type QiqiMessage } from './qiqiChat';
import QiqiSettings from './QiqiSettings';
import { useQiqiChat } from './useQiqiChat';
import { useUpdateGuard } from './useUpdateGuard';
import { LOCAL_USER_ID } from './localAccount';
import { assistantAvatar } from './assistantConfig';
import { activeReadingTools, readingTools } from './readingTools';
import { useQiqiViewport } from './useQiqiViewport';
import './qiqi.css';

const QiqiAnswer = lazy(() => import('./QiqiAnswer'));

async function compressChatImage(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('请选择图片文件');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('无法读取该图片'));
      element.src = url;
    });
    const maxEdge = 1024;
    const scale = Math.min(1, maxEdge / Math.max(img.width || 1, img.height || 1));
    const width = Math.max(1, Math.round((img.width || 1) * scale));
    const height = Math.max(1, Math.round((img.height || 1) * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('图片处理不可用');
    ctx.drawImage(img, 0, 0, width, height);
    let dataUrl = canvas.toDataURL('image/jpeg', 0.78);
    if (dataUrl.length > 240 * 1024) dataUrl = canvas.toDataURL('image/jpeg', 0.6);
    if (dataUrl.length > 280 * 1024) throw new Error('图片压缩后仍过大，请换一张较小的图片');
    return dataUrl;
  } finally {
    URL.revokeObjectURL(url);
  }
}
function contextLabel(context: QiqiContext) {
  if (context.scope === 'library') {
    return `${context.libraryName || context.identity.libraryId}（整个库）`;
  }
  if (context.scope === 'folder') {
    return `${context.identity.path}/`;
  }
  return `${context.identity.path}${context.snippet ? ` · L${context.line}` : ''}${context.note ? ' · 含批注' : ''}`;
}
function ContextPreview({ context, remove }: { context: QiqiContext; remove?: () => void }) {
  const label = contextLabel(context);
  const hasDetail = !!(context.snippet || context.note);
  if (!hasDetail) {
    return (
      <div className="qiqi-context qiqi-context-chip">
        {context.scope === 'folder' ? (
          <Folder size={13} aria-hidden="true" />
        ) : context.scope === 'library' ? (
          <Library size={13} aria-hidden="true" />
        ) : (
          <FileText size={13} aria-hidden="true" />
        )}
        <span>{label}</span>
      </div>
    );
  }
  return (
    <details className="qiqi-context">
      <summary>
        <span>{label}</span>
      </summary>
      {context.snippet && <pre>{context.snippet}</pre>}
      {context.note && (
        <p>
          <strong>我的批注</strong>
          <br />
          {context.note}
        </p>
      )}
      {context.truncated && <p>片段过长，已截取前面的内容。</p>}
      {remove && (
        <button type="button" onClick={remove}>
          移除引用
        </button>
      )}
    </details>
  );
}
function SaveReply({
  context,
  content,
  notify,
  close,
}: {
  context: QiqiContext;
  content: string;
  notify: (message: string) => void;
  close: () => void;
}) {
  const { annotations, persist, error } = useAnnotations(context.identity, notify);
  const [draft, setDraft] = useState(content);
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!draft.trim() || draft.length > 10000) return;
    // Always create a new annotation. A reply from an older conversation cannot
    // overwrite an annotation edited or deleted in another reader or device.
    const item: Annotation = {
      id: crypto.randomUUID(),
      line: context.line,
      snippet: context.snippet.slice(0, 2000),
      note: draft.trim(),
      createdAt: Date.now(),
      localRev: 1,
      syncStatus: 'pending',
    };
    if (
      persist(
        [...annotations, item].sort((a, b) => a.line - b.line),
        { type: 'save', item },
      )
    ) {
      notify(
        context.identity.userId === LOCAL_USER_ID
          ? '已另存为本机批注；原批注保留'
          : '已另存为本机批注，等待同步；原批注保留',
      );
      close();
    }
  };
  return (
    <form className="qiqi-save" onSubmit={save}>
      <h3>另存为批注</h3>
      <ContextPreview context={context} />
      <p>
        {context.identity.userId === LOCAL_USER_ID
          ? '确认后保存在本机批注。原文和原批注保留。'
          : '确认后保存到本机批注，点击「同步」后上传。原文和原批注保留。'}
      </p>
      {context.snippet.length > 2000 && <p>批注引用保存这段内容的前 2000 字。</p>}
      <label>
        批注草稿
        <textarea
          aria-label="阅读助手批注草稿"
          value={draft}
          rows={12}
          onChange={(event) => setDraft(event.target.value)}
        />
      </label>
      <p>{draft.length} / 10000 字</p>
      {error && <p role="alert">{error}</p>}
      <div className="qiqi-actions">
        <button type="button" className="button secondary" onClick={close}>
          返回对话
        </button>
        <button
          className="button primary"
          disabled={!draft.trim() || draft.length > 10000 || !!error}
        >
          确认保存批注
        </button>
      </div>
    </form>
  );
}
export default function QiqiPanel({
  userId,
  notify,
  launch,
  bottomControls,
}: {
  userId: string;
  launch: { context?: QiqiContext; conversationId?: string; reading: boolean; nonce: number };
  bottomControls?: 'document' | 'focus' | 'navigation';
  notify: (message: string) => void;
}) {
  const chat = useQiqiChat(userId);
  const { config, conversations, current, running, activity, error, storageError, setError } = chat;
  const assistantName = config.name?.trim() || '阅读助手';
  const avatar = assistantAvatar(config);
  const [open, setOpen] = useState(false);
  const [reading, setReading] = useState(launch.reading);
  const [expanded, setExpanded] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const visible = open && !minimized;
  const modal = !reading || expanded;
  const viewport = useQiqiViewport(open);
  const [settings, setSettings] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [input, setInput] = useState('');
  const [pendingImages, setPendingImages] = useState<string[]>([]);
  const [context, setContext] = useState<QiqiContext>();
  const activeTools = activeReadingTools(context);
  const [reply, setReply] = useState<{ context: QiqiContext; content: string }>();
  const [summaryDraft, setSummaryDraft] = useState<QiqiMessage>();
  const [notice, setNotice] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<string>();
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const closeDelete = () => {
    setConfirmDelete(undefined);
    setBatchMode(false);
    setSelectedIds([]);
  };
  const inform = (message: string) => {
    setNotice(message);
    notify(message);
  };
  const validSession = useRef(true);
  const dialogRef = useRef<HTMLElement>(null);
  const attachShellRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [input, open, pickerOpen]);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  const close = () => {
    chat.stop();
    setOpen(false);
    setMinimized(false);
    setSettings(false);
    setPickerOpen(false);
    setAttachMenuOpen(false);
    setShowHistory(false);
    setPendingImages([]);
    setReply(undefined);
    closeDelete();
  };
  useDismissibleLayer(visible, close);
  useEffect(() => {
    if (open) return;
    setSettings(false);
    setPickerOpen(false);
    setAttachMenuOpen(false);
    setShowHistory(false);
  }, [open]);
  useEffect(() => {
    if (!attachMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!attachShellRef.current?.contains(event.target as Node)) setAttachMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setAttachMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [attachMenuOpen]);
  useEffect(() => {
    const closeHandler = () => {
      setOpen(false);
      setMinimized(false);
    };
    window.addEventListener('codesip:close-qiqi', closeHandler);
    return () => window.removeEventListener('codesip:close-qiqi', closeHandler);
  }, []);
  useEffect(() => {
    const homeTabActive = visible && !reading && bottomControls === 'navigation';
    window.dispatchEvent(new CustomEvent('codesip:qiqi-home-state', { detail: { open: homeTabActive } }));
    return () => {
      if (homeTabActive) {
        window.dispatchEvent(new CustomEvent('codesip:qiqi-home-state', { detail: { open: false } }));
      }
    };
  }, [visible, reading, bottomControls]);
  useEffect(() => {
    validSession.current = true;
    const cleanup = onPrivateDataCleared(() => {
      validSession.current = false;
      chat.stop();
      setOpen(false);
      setInput('');
      setPendingImages([]);
      setContext(undefined);
      setReply(undefined);
    });
    return () => {
      validSession.current = false;
      chat.stop();
      cleanup();
    };
  }, [userId]);
  // Replace the source card in the same commit. Deferring this to a passive
  // effect can let its queued history.back() close the newly opened chat.
  useLayoutEffect(() => {
    if (!validSession.current) return;
    if (launch.conversationId) {
      if (input.trim() || running || settings || reply) {
        setError('请先处理当前对话中的草稿或回答，再打开这条解释');
        setOpen(true);
        setMinimized(false);
        return;
      }
      if (launch.conversationId !== current.id && !chat.selectChat(launch.conversationId)) {
        setError('这段对话已删除，请重新引用原文提问');
        setOpen(true);
        setMinimized(false);
        return;
      }
      nearBottom.current = true;
    }
    setPickerOpen(false);
    setAttachMenuOpen(false);
    if (launch.context) {
      setContext(launch.context);
      setSettings(false);
      setReply(undefined);
      setError('');
    }
    if (!launch.context) setContext(currentQiqiReadingContext(userId));
    setReading(launch.reading);
    setExpanded(false);
    setMinimized(false);
    setOpen(true);
  }, [launch]);
  useEffect(() => {
    if (!visible) return;
    const previous = document.activeElement as HTMLElement | null;
    // Do not auto-focus the textarea on open so mobile users are not forced into the soft keyboard.
    const frame = requestAnimationFrame(() => dialogRef.current?.focus({ preventScroll: true }));
    const key = (event: KeyboardEvent) => {
      if (!modal || event.key !== 'Tab') return;
      const focusable = Array.from(
        dialogRef.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),summary,a[href]',
        ) || [],
      ).filter((element) => element.getClientRects().length);
      const first = focusable[0],
        last = focusable.at(-1);
      if (
        event.shiftKey &&
        (document.activeElement === first || !dialogRef.current?.contains(document.activeElement))
      ) {
        event.preventDefault();
        last?.focus();
      } else if (
        !event.shiftKey &&
        (document.activeElement === last || !dialogRef.current?.contains(document.activeElement))
      ) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener('keydown', key);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('keydown', key);
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [visible, modal]);
  useEffect(() => {
    if (visible && nearBottom.current && logRef.current)
      logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [current.messages, visible, current.id, settings, reply]);
  useUpdateGuard(
    running
      ? '阅读助手正在回答，请先停止生成'
      : input.trim()
        ? '阅读助手的消息需发送或清空'
        : open && reply
          ? '请先保存或关闭阅读助手批注草稿'
          : open && summaryDraft !== undefined
            ? '请先保存或放弃阅读总结草稿'
            : undefined,
  );
  useEffect(() => {
    const removed = (event: Event) => {
      const detail = (event as CustomEvent<{ userId: string; libraryId: string }>).detail;
      if (detail?.userId !== userId) return;
      chat.stop();
      setContext((value) => (value?.identity.libraryId === detail.libraryId ? undefined : value));
      setReply(undefined);
      chat.dismissProposal();
    };
    window.addEventListener('codesip:library-removed', removed);
    return () => window.removeEventListener('codesip:library-removed', removed);
  }, [userId]);
  useEffect(() => {
    const changed = () => {
      setContext(currentQiqiReadingContext(userId));
    };
    window.addEventListener(readingContextChanged, changed);
    return () => window.removeEventListener(readingContextChanged, changed);
  }, [userId]);
  const newChat = () => {
    const alreadyFresh = current.messages.length === 0 && !settings && !reply && !pickerOpen;
    if (!chat.newChat()) return;
    setSettings(false);
    setPickerOpen(false);
    setAttachMenuOpen(false);
    setInput('');
    setPendingImages([]);
    setContext(currentQiqiReadingContext(userId));
    setError('');
    setReply(undefined);
    setNotice(alreadyFresh ? '当前已是新对话' : '');
    closeDelete();
    nearBottom.current = true;
  };
  const generate = (history: QiqiMessage[]) => {
    try {
      if (!chat.generate(history)) return;
      setInput('');
      setPendingImages([]);
      setAttachMenuOpen(false);
      setNotice('');
      closeDelete();
      nearBottom.current = true;
    } catch {
      setSettings(true);
      setError('请先完成 API 设置');
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if ((!input.trim() && !pendingImages.length) || running) return;
    if (current.messages.length >= 80) {
      setError('这段对话已较长，请新建对话后继续');
      return;
    }
    const text = input.trim() || '请查看附带的图片';
    const images = pendingImages.length ? pendingImages.slice(0, 3) : undefined;
    void generate([
      ...current.messages,
      { id: crypto.randomUUID(), role: 'user', content: text, context, images },
    ]);
  };
  const retry = () => {
    const messages = current.messages.slice();
    if (messages.at(-1)?.role === 'assistant') messages.pop();
    if (messages.at(-1)?.role === 'user') void generate(messages);
  };
  const last = current.messages.at(-1);
  return (
    <>
      {open &&
        createPortal(
          <div
            className={`qiqi-scrim ${reading ? 'qiqi-reading' : ''} ${!reading && bottomControls === 'navigation' ? 'qiqi-home-tab' : ''} ${expanded ? 'qiqi-expanded' : ''} ${viewport.keyboardOpen ? 'qiqi-keyboard' : ''}`}
            style={viewport.style}
            hidden={minimized}
            onClick={modal ? close : undefined}
          >
            <section
              ref={dialogRef}
              className="qiqi-panel"
              role="dialog"
              aria-modal={modal}
              aria-label="阅读助手"
              tabIndex={-1}
              onClick={(event) => event.stopPropagation()}
            >
              <header className="qiqi-header">
                <button
                  type="button"
                  className="qiqi-assistant-identity"
                  title={config.model ? `配置阅读助手 · ${config.model}` : '配置阅读助手'}
                  disabled={running}
                  onClick={() => {
                    setReply(undefined);
                    setPickerOpen(false);
                    setAttachMenuOpen(false);
                    setShowHistory(false);
                    setSettings(!settings);
                  }}
                >
                  {avatar ? <img src={avatar} alt="" /> : <Bot size={24} aria-hidden="true" />}
                  <strong>{assistantName}</strong>
                  {running ? (
                    <span className="qiqi-assistant-status">
                      <BatteryCharging size={14} className="qiqi-battery charging" aria-hidden="true" />
                      <span>{activity || '思考中…'}</span>
                    </span>
                  ) : config.model ? (
                    <BatteryFull size={16} className="qiqi-battery full qiqi-battery-only" aria-hidden="true" />
                  ) : (
                    <span className="qiqi-assistant-status">
                      <BatteryLow size={14} className="qiqi-battery low" aria-hidden="true" />
                      <span>待配置</span>
                    </span>
                  )}
                  <span className="sr-only"> 阅读助手 API 设置</span>
                </button>
                {modal && (
                  <button
                    type="button"
                    className={showHistory ? 'icon-button toggled' : 'icon-button'}
                    aria-label="历史对话"
                    aria-expanded={showHistory}
                    title="历史对话"
                    disabled={running}
                    onClick={() => {
                      setSettings(false);
                      setReply(undefined);
                      setShowHistory((prev) => !prev);
                    }}
                  >
                    <History size={18} aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  className="icon-button"
                  aria-label="新建阅读助手对话"
                  title="新对话"
                  disabled={running}
                  onClick={newChat}
                >
                  <MessageCirclePlus size={19} aria-hidden="true" />
                </button>
                {reading && (
                  <>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={expanded ? '返回半屏对话' : '展开完整对话'}
                      onClick={() => {
                        setExpanded(!expanded);
                        closeDelete();
                      }}
                    >
                      {expanded ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label="收起阅读助手"
                      onClick={() => setMinimized(true)}
                    >
                      <ChevronDown size={19} />
                    </button>
                  </>
                )}
                <button type="button" className="icon-button qiqi-close-btn" aria-label="关闭阅读助手" onClick={close}>
                  <X size={19} />
                </button>
              </header>
              {settings ? (
                <QiqiSettings
                  initial={config}
                  back={() => {
                    setSettings(false);
                    setError('');
                  }}
                  save={(value) => {
                    if (!chat.configure(value))
                      inform('当前页面已应用配置，但本机设置更新失败，之前保存的设置可能仍保留');
                    setSettings(false);
                    setError('');
                  }}
                />
              ) : reply ? (
                <SaveReply
                  context={reply.context}
                  content={reply.content}
                  notify={inform}
                  close={() => setReply(undefined)}
                />
              ) : pickerOpen ? (
                <QiqiContextPicker
                  userId={userId}
                  preferredLibraryId={context?.identity.libraryId || currentQiqiReadingContext(userId)?.identity.libraryId}
                  currentContext={context}
                  onSelect={(picked) => {
                    setContext(picked);
                    setPickerOpen(false);
                    setAttachMenuOpen(false);
                    setError('');
                  }}
                  close={() => setPickerOpen(false)}
                />
              ) : (
                <>
                  <div className="qiqi-history" hidden={!modal || !showHistory}>
                    <label>
                      对话
                      <select
                        aria-label="阅读助手对话记录"
                        value={current.id}
                        disabled={running}
                        onChange={(event) => {
                          chat.selectChat(event.target.value);
                          closeDelete();
                          setNotice('');
                          setInput('');
                          setContext(currentQiqiReadingContext(userId));
                          setError('');
                          nearBottom.current = true;
                        }}
                      >
                        {conversations.map((value) => (
                          <option key={value.id} value={value.id}>
                            {value.title}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label="删除当前阅读助手对话"
                      disabled={running}
                      onClick={() => {
                        setBatchMode(false);
                        setSelectedIds([]);
                        setConfirmDelete(current.id);
                      }}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                  <div className="qiqi-body">
                    {confirmDelete === current.id && (
                      <div className="qiqi-delete-popover" onClick={closeDelete}>
                        <div
                          className="qiqi-delete-card"
                          role="dialog"
                          aria-label={batchMode ? '批量删除对话' : '删除对话'}
                          onClick={(event) => event.stopPropagation()}
                        >
                          <div className="qiqi-delete-head">
                            <strong>
                              <Trash2 size={15} aria-hidden="true" />
                              {batchMode ? '批量删除对话' : '删除对话'}
                            </strong>
                            {!batchMode && conversations.length > 1 && (
                              <button
                                type="button"
                                className="qiqi-delete-switch"
                                onClick={() => {
                                  setBatchMode(true);
                                  setSelectedIds([current.id]);
                                }}
                              >
                                批量删除
                              </button>
                            )}
                            {batchMode && (
                              <button
                                type="button"
                                className="qiqi-delete-switch"
                                onClick={() =>
                                  setSelectedIds((prev) =>
                                    prev.length === conversations.length
                                      ? []
                                      : conversations.map((item) => item.id),
                                  )
                                }
                              >
                                {selectedIds.length === conversations.length ? '取消全选' : '全选'}
                              </button>
                            )}
                          </div>
                          {!batchMode ? (
                            <>
                              <p className="qiqi-delete-desc">
                                将删除「{current.title}」，本机记录删除后不可恢复。
                              </p>
                              <div className="qiqi-delete-actions">
                                <button
                                  type="button"
                                  className="qiqi-delete-cancel"
                                  onClick={closeDelete}
                                >
                                  取消
                                </button>
                                <button
                                  type="button"
                                  className="qiqi-delete-confirm"
                                  onClick={() => {
                                    if (confirmDelete) chat.deleteChat(confirmDelete);
                                    setInput('');
                                    setContext(currentQiqiReadingContext(userId));
                                    setError('');
                                    closeDelete();
                                  }}
                                >
                                  确认删除对话
                                </button>
                              </div>
                            </>
                          ) : (
                            <>
                              <div className="qiqi-batch-list">
                                {conversations.map((item) => {
                                  const checked = selectedIds.includes(item.id);
                                  return (
                                    <label key={item.id} className="qiqi-batch-item">
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={() =>
                                          setSelectedIds((prev) =>
                                            checked
                                              ? prev.filter((id) => id !== item.id)
                                              : [...prev, item.id],
                                          )
                                        }
                                      />
                                      <span className="qiqi-batch-title">{item.title}</span>
                                      <span className="qiqi-batch-count">
                                        {item.messages.length} 条消息
                                      </span>
                                    </label>
                                  );
                                })}
                              </div>
                              <div className="qiqi-delete-actions">
                                <button
                                  type="button"
                                  className="qiqi-delete-cancel"
                                  onClick={closeDelete}
                                >
                                  取消
                                </button>
                                <button
                                  type="button"
                                  className="qiqi-delete-confirm"
                                  disabled={!selectedIds.length}
                                  onClick={() => {
                                    chat.deleteChats(selectedIds);
                                    setInput('');
                                    setContext(currentQiqiReadingContext(userId));
                                    setError('');
                                    closeDelete();
                                  }}
                                >
                                  删除所选 ({selectedIds.length})
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    )}
                    <div
                      ref={logRef}
                      className="qiqi-log"
                      role="log"
                    aria-label="阅读助手对话"
                    aria-live="polite"
                    aria-relevant="additions"
                    onScroll={() => {
                      const log = logRef.current!;
                      nearBottom.current = log.scrollHeight - log.clientHeight - log.scrollTop < 80;
                    }}
                  >
                    {activeTools.length > 0 && (
                      <details className="qiqi-context qiqi-toolbox">
                        <summary>阅读工具 · {activeTools.length}</summary>
                        <ul>
                          {activeTools.map((name) => (
                            <li key={name}>
                              {readingTools[name]}
                              {name.startsWith('propose_') ? ' · 确认后保存' : ''}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                    {!current.messages.length && (
                      <div className="qiqi-empty">
                        {avatar ? (
                          <img className="qiqi-empty-avatar" src={avatar} alt="" />
                        ) : (
                          <div className="qiqi-empty-icon">
                            <MessageCircle size={22} aria-hidden="true" />
                          </div>
                        )}
                        <h3>一起读懂这一段</h3>
                        <p>
                          {reading
                            ? '边看原文边问，收起后也能继续回答。'
                            : '直接提问；打开文件后，会自动关联阅读内容。'}
                        </p>
                      </div>
                    )}
                    {current.messages.map((message) => (
                      <article key={message.id} className={`qiqi-message qiqi-${message.role}`}>
                        <strong>{message.role === 'user' ? '你' : assistantName}</strong>
                        {message.context && <ContextPreview context={message.context} />}
                        {message.role === 'user' ? (
                          <>
                            {!!message.images?.length && (
                              <div className="qiqi-message-images">
                                {message.images.map((src, index) => (
                                  <img key={index} src={src} alt={`附件图片 ${index + 1}`} />
                                ))}
                              </div>
                            )}
                            <p className="qiqi-user-text">{message.content}</p>
                          </>
                        ) : (
                          <div className="qiqi-answer">
                            {!!message.steps?.length && (
                              <details className="qiqi-trace qiqi-steps">
                                <summary>已查阅 · {message.steps.length} 步</summary>
                                <ol>
                                  {message.steps.map((step, index) => (
                                    <li key={index}>{step}</li>
                                  ))}
                                </ol>
                              </details>
                            )}
                            {!!message.reasoning && (
                              <details className="qiqi-trace qiqi-reasoning">
                                <summary>
                                  {running && message === last && !message.content
                                    ? '思考中…'
                                    : '思考过程'}
                                </summary>
                                <pre>{message.reasoning}</pre>
                              </details>
                            )}
                            <Suspense fallback={<p>{message.content || '正在思考…'}</p>}>
                              <QiqiAnswer
                                content={
                                  message.content ||
                                  (running && message === last ? '正在思考…' : '没有接收到文字')
                                }
                                streaming={running && message === last}
                              />
                            </Suspense>
                          </div>
                        )}
                        {message.role === 'assistant' && (
                          <>
                            {message.status !== 'complete' && !(running && message === last) && (
                              <p className="qiqi-message-status">
                                {message.status === 'error' ? '回答未完成' : '已停止'}
                              </p>
                            )}
                            {!!message.content && (
                              <div className="qiqi-message-actions">
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      await navigator.clipboard.writeText(message.content);
                                      inform('已复制回答');
                                    } catch {
                                      inform('复制失败，可选择文字后复制');
                                    }
                                  }}
                                >
                                  <Copy size={13} />
                                  复制
                                </button>
                                {message.context &&
                                  message.context.scope !== 'folder' &&
                                  message.context.scope !== 'library' &&
                                  message.context.identity.path && (
                                  <button
                                    type="button"
                                    disabled={running}
                                    onClick={() =>
                                      setReply({
                                        context: message.context!,
                                        content: message.content,
                                      })
                                    }
                                  >
                                    另存为批注
                                  </button>
                                )}
                                {chat.summaryReady && message.id === last?.id && (
                                  <button
                                    type="button"
                                    onClick={() => setSummaryDraft(message)}
                                  >
                                    预览阅读总结
                                  </button>
                                )}
                              </div>
                            )}
                          </>
                        )}
                      </article>
                    ))}
                  </div>
                  </div>
                  {chat.createNoteProposal && !running && (
                    <QiqiCreateNotePreview
                      proposal={chat.createNoteProposal}
                      close={chat.dismissCreateNoteProposal}
                      openNote={(libraryId, notePath) => {
                        close();
                        location.hash = `#notes/${libraryId}?file=${encodeURIComponent(notePath)}`;
                      }}
                      notify={inform}
                    />
                  )}
                  {chat.proposal && !running && (
                    <QiqiEditPreview
                      proposal={chat.proposal}
                      close={chat.dismissProposal}
                      notify={inform}
                    />
                  )}
                  {(chat.annotationProposal || chat.savedAnnotationProposal) && !running && (
                    <QiqiAnnotationPreview
                      proposal={chat.annotationProposal || chat.savedAnnotationProposal}
                      saved={!chat.annotationProposal && !!chat.savedAnnotationProposal}
                      confirm={chat.saveAnnotationProposal}
                      discard={chat.dismissAnnotationProposal}
                      undo={chat.undoSavedAnnotation}
                    />
                  )}
                  {summaryDraft !== undefined && (
                    <QiqiSummaryPreview
                      context={summaryDraft.context}
                      content={summaryDraft.content}
                      close={() => {
                        setSummaryDraft(undefined);
                        chat.dismissSummary();
                      }}
                      notify={inform}
                    />
                  )}
                  <div className="qiqi-composer-shell" ref={attachShellRef}>
                    {attachMenuOpen && (
                      <div className="qiqi-attach-menu" role="menu" aria-label="附加内容或阅读范围">
                        <button
                          type="button"
                          role="menuitem"
                          disabled={running || pendingImages.length >= 3}
                          onClick={() => {
                            setAttachMenuOpen(false);
                            imageInputRef.current?.click();
                          }}
                        >
                          <ImagePlus size={16} aria-hidden="true" />
                          <span>添加图片</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          disabled={running}
                          onClick={() => {
                            setAttachMenuOpen(false);
                            setPickerOpen(true);
                          }}
                        >
                          <FolderSearch size={16} aria-hidden="true" />
                          <span>选择文件 / 文件夹</span>
                        </button>
                        {reading && !context && (
                          <button
                            type="button"
                            role="menuitem"
                            disabled={running}
                            onClick={() => {
                              setAttachMenuOpen(false);
                              const live = currentQiqiReadingContext(userId);
                              if (live) setContext(live);
                            }}
                          >
                            <FileText size={16} aria-hidden="true" />
                            <span>关联当前文件</span>
                          </button>
                        )}
                      </div>
                    )}
                    <form className="qiqi-composer" onSubmit={submit}>
                      {notice && <p role="status">{notice}</p>}
                      {storageError && <p role="status">{storageError}</p>}
                      {error && <p role="alert">{error}</p>}
                      {!running && last?.role === 'assistant' && last.status !== 'complete' && (
                        <button type="button" className="qiqi-retry" onClick={retry}>
                          重试回答
                        </button>
                      )}
                      {context && (
                        <div className="qiqi-pending-context">
                          <ContextPreview context={context} />
                          <button
                            type="button"
                            aria-label="移除阅读助手引用"
                            onClick={() => setContext(undefined)}
                          >
                            <X size={15} />
                          </button>
                        </div>
                      )}
                      {pendingImages.length > 0 && (
                        <div className="qiqi-pending-images" aria-label="待发送图片">
                          {pendingImages.map((src, index) => (
                            <div key={index} className="qiqi-pending-thumb">
                              <img src={src} alt={`待发送图片 ${index + 1}`} />
                              <button
                                type="button"
                                aria-label={`移除图片 ${index + 1}`}
                                onClick={() =>
                                  setPendingImages((prev) => prev.filter((_, i) => i !== index))
                                }
                              >
                                <X size={12} aria-hidden="true" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                      <input
                        ref={imageInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        hidden
                        onChange={async (event) => {
                          const files = Array.from(event.target.files || []);
                          event.target.value = '';
                          if (!files.length) return;
                          const remain = 3 - pendingImages.length;
                          if (remain <= 0) {
                            setError('每次最多附带 3 张图片');
                            return;
                          }
                          try {
                            const next: string[] = [];
                            for (const file of files.slice(0, remain))
                              next.push(await compressChatImage(file));
                            setPendingImages((prev) => [...prev, ...next].slice(0, 3));
                            setError('');
                          } catch (cause) {
                            setError(cause instanceof Error ? cause.message : '图片添加失败');
                          }
                        }}
                      />
                      <div className="qiqi-input-box">
                        <button
                          type="button"
                          className={`qiqi-image-btn${attachMenuOpen ? ' open' : ''}`}
                          aria-label="添加附件或范围"
                          aria-haspopup="menu"
                          aria-expanded={attachMenuOpen}
                          title="添加图片或选择范围"
                          disabled={running}
                          onClick={() => setAttachMenuOpen((prev) => !prev)}
                        >
                          <Plus size={20} strokeWidth={2} aria-hidden="true" />
                        </button>
                        <textarea
                          ref={inputRef}
                          aria-label="给阅读助手的消息"
                          placeholder={`问问 ${assistantName}…`}
                          rows={1}
                          maxLength={20000}
                          value={input}
                          onChange={(event) => setInput(event.target.value)}
                          onKeyDown={(event) => {
                            if (
                              (event.ctrlKey || event.metaKey) &&
                              event.key === 'Enter' &&
                              !event.nativeEvent.isComposing
                            ) {
                              event.preventDefault();
                              submit(event);
                            }
                          }}
                        />
                        {running ? (
                          <button
                            type="button"
                            className="qiqi-send-btn qiqi-stop-btn"
                            aria-label="停止生成"
                            title="停止生成"
                            onClick={() => chat.stop()}
                          >
                            <Square size={14} aria-hidden="true" />
                          </button>
                        ) : (
                          <button
                            className="qiqi-send-btn"
                            aria-label="发送"
                            title="发送"
                            disabled={!input.trim() && !pendingImages.length}
                          >
                            <ArrowUp size={17} strokeWidth={2.2} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </form>
                  </div>
                </>
              )}
            </section>
          </div>,
          document.body,
        )}
      {open &&
        minimized &&
        createPortal(
          <div
            className={`qiqi-island${bottomControls ? ` qiqi-above-${bottomControls}` : ''}`}
            role="region"
            aria-label="阅读助手浮窗"
            style={viewport.style}
          >
            <div className="qiqi-island-actions">
              <button type="button" onClick={() => setMinimized(false)}>
                <MessageCircle size={17} aria-hidden="true" />
                <span>{assistantName}</span>
                <small>
                  {running
                    ? '正在回答…'
                    : error
                      ? '回答未完成'
                      : last?.role === 'assistant'
                        ? '查看回答'
                        : '继续对话'}
                </small>
                <span className="sr-only"> 展开阅读助手</span>
              </button>
              <button type="button" aria-label="关闭阅读助手" onClick={close}>
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
