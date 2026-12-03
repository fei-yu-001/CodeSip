import QiqiEditPreview from './QiqiEditPreview';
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
  ChevronDown,
  Copy,
  Maximize2,
  MessageCircle,
  Minimize2,
  Plus,
  Send,
  Settings2,
  Square,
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
import { useQiqiViewport } from './useQiqiViewport';
import './qiqi.css';

const QiqiAnswer = lazy(() => import('./QiqiAnswer'));
function ContextPreview({ context, remove }: { context: QiqiContext; remove?: () => void }) {
  return (
    <details className="qiqi-context">
      <summary>
        <span>
          {context.identity.path} · L{context.line}
          {context.note ? ' · 含批注' : ''}
        </span>
      </summary>
      <pre>{context.snippet}</pre>
      {context.note && (
        <p>
          <strong>我的批注</strong>
          <br />
          {context.note}
        </p>
      )}
      {context.truncated && <p>片段过长，已截取前面的内容。</p>}
      {context.allowDocumentEdit && <p>本条消息允许生成编辑版修改，须确认后保存。</p>}
      {context.allowSourceRead && <p>本条消息允许按需读取同一版本的原文。</p>}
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
      notify('已另存为本机批注，等待同步；原批注保留');
      close();
    }
  };
  return (
    <form className="qiqi-save" onSubmit={save}>
      <h3>另存为批注</h3>
      <ContextPreview context={context} />
      <p>确认后保存到本机批注，点击「同步」后上传。原文和原批注保留。</p>
      {context.snippet.length > 2000 && <p>批注引用保存这段内容的前 2000 字。</p>}
      <label>
        批注草稿
        <textarea
          aria-label="七七批注草稿"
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
  const [open, setOpen] = useState(false);
  const [reading, setReading] = useState(launch.reading);
  const [expanded, setExpanded] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const visible = open && !minimized;
  const modal = !reading || expanded;
  const viewport = useQiqiViewport(open);
  const [settings, setSettings] = useState(false);
  const [input, setInput] = useState('');
  const [context, setContext] = useState<QiqiContext>();
  const [reply, setReply] = useState<{ context: QiqiContext; content: string }>();
  const [notice, setNotice] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<string>();
  const inform = (message: string) => {
    setNotice(message);
    notify(message);
  };
  const validSession = useRef(true);
  const dialogRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  const close = () => {
    chat.stop();
    setOpen(false);
    setMinimized(false);
    setSettings(false);
    setReply(undefined);
    setConfirmDelete(undefined);
  };
  useDismissibleLayer(visible, close);
  useEffect(() => {
    validSession.current = true;
    const cleanup = onPrivateDataCleared(() => {
      validSession.current = false;
      chat.stop();
      setOpen(false);
      setInput('');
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
    if (launch.context) {
      setContext({ ...launch.context, allowSourceRead: false, allowDocumentEdit: false });
      setSettings(false);
      setReply(undefined);
      setError('');
    }
    setReading(launch.reading);
    setExpanded(false);
    setMinimized(false);
    setOpen(true);
  }, [launch]);
  useEffect(() => {
    if (!visible) return;
    const previous = document.activeElement as HTMLElement | null;
    // A reading question must not summon the mobile keyboard or scroll the source.
    const frame = requestAnimationFrame(() =>
      (modal ? inputRef.current || dialogRef.current : dialogRef.current)?.focus({
        preventScroll: true,
      }),
    );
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
      ? '七七正在回答，请先停止生成'
      : input.trim()
        ? '七七的消息需发送或清空'
        : open && reply
          ? '请先保存或关闭七七批注草稿'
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
  const newChat = () => {
    if (!chat.newChat()) return;
    setSettings(false);
    setInput('');
    setContext(undefined);
    setError('');
    setReply(undefined);
    setNotice('');
    setConfirmDelete(undefined);
    nearBottom.current = true;
  };
  const generate = (history: QiqiMessage[]) => {
    try {
      if (!chat.generate(history)) return;
      setInput('');
      setContext(undefined);
      setNotice('');
      setConfirmDelete(undefined);
      nearBottom.current = true;
    } catch {
      setSettings(true);
      setError('请先完成 API 设置');
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!input.trim() || running) return;
    if (current.messages.length >= 80) {
      setError('这段对话已较长，请新建对话后继续');
      return;
    }
    void generate([
      ...current.messages,
      { id: crypto.randomUUID(), role: 'user', content: input.trim(), context },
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
            className={`qiqi-scrim ${reading ? 'qiqi-reading' : ''} ${expanded ? 'qiqi-expanded' : ''} ${viewport.keyboardOpen ? 'qiqi-keyboard' : ''}`}
            style={viewport.style}
            hidden={minimized}
            onClick={modal ? close : undefined}
          >
            <section
              ref={dialogRef}
              className="qiqi-panel"
              role="dialog"
              aria-modal={modal}
              aria-label="七七"
              tabIndex={-1}
              onClick={(event) => event.stopPropagation()}
            >
              <header className="qiqi-header">
                <div>
                  <strong>七七</strong>
                  <span>{running ? activity || '正在回答…' : config.model || '阅读助手'}</span>
                </div>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="新建七七对话"
                  disabled={running}
                  onClick={newChat}
                >
                  <Plus size={18} />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="七七 API 设置"
                  disabled={running}
                  onClick={() => {
                    setReply(undefined);
                    setSettings(!settings);
                  }}
                >
                  <Settings2 size={18} />
                </button>
                {reading && (
                  <>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={expanded ? '返回半屏对话' : '展开完整对话'}
                      onClick={() => {
                        setExpanded(!expanded);
                        setConfirmDelete(undefined);
                      }}
                    >
                      {expanded ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label="收起七七"
                      onClick={() => setMinimized(true)}
                    >
                      <ChevronDown size={19} />
                    </button>
                  </>
                )}
                <button type="button" className="icon-button" aria-label="关闭七七" onClick={close}>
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
              ) : (
                <>
                  <div className="qiqi-history" hidden={!modal}>
                    <label>
                      对话
                      <select
                        aria-label="七七对话记录"
                        value={current.id}
                        disabled={running}
                        onChange={(event) => {
                          chat.selectChat(event.target.value);
                          setConfirmDelete(undefined);
                          setNotice('');
                          setInput('');
                          setContext(undefined);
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
                      aria-label="删除当前七七对话"
                      disabled={running}
                      onClick={() => setConfirmDelete(current.id)}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                  {confirmDelete === current.id && (
                    <div className="qiqi-delete">
                      <span>删除这段本机对话？</span>
                      <button type="button" onClick={() => setConfirmDelete(undefined)}>
                        取消
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (confirmDelete) chat.deleteChat(confirmDelete);
                          setInput('');
                          setContext(undefined);
                          setError('');
                          setConfirmDelete(undefined);
                        }}
                      >
                        确认删除对话
                      </button>
                    </div>
                  )}
                  <div
                    ref={logRef}
                    className="qiqi-log"
                    role="log"
                    aria-label="七七对话"
                    aria-live="polite"
                    aria-relevant="additions"
                    onScroll={() => {
                      const log = logRef.current!;
                      nearBottom.current = log.scrollHeight - log.clientHeight - log.scrollTop < 80;
                    }}
                  >
                    {!current.messages.length && (
                      <div className="qiqi-empty">
                        <MessageCircle size={30} />
                        <h3>一起读懂这一段</h3>
                        <p>
                          {reading
                            ? '边看原文边问，收起后也能继续回答。'
                            : '从选区或批注里点击「问七七」，一起读懂相关内容。'}
                        </p>
                      </div>
                    )}
                    {current.messages.map((message) => (
                      <article key={message.id} className={`qiqi-message qiqi-${message.role}`}>
                        <strong>{message.role === 'user' ? '你' : '七七'}</strong>
                        {message.context && <ContextPreview context={message.context} />}
                        {message.role === 'user' ? (
                          <p className="qiqi-user-text">{message.content}</p>
                        ) : (
                          <div className="qiqi-answer">
                            <Suspense fallback={<p>{message.content || '正在思考…'}</p>}>
                              <QiqiAnswer
                                content={
                                  message.content ||
                                  (running && message === last ? '正在思考…' : '没有接收到文字')
                                }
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
                                {message.context && (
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
                              </div>
                            )}
                          </>
                        )}
                      </article>
                    ))}
                  </div>
                  {chat.proposal && !running && (
                    <QiqiEditPreview
                      proposal={chat.proposal}
                      close={chat.dismissProposal}
                      notify={inform}
                    />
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
                        <ContextPreview context={context} remove={() => setContext(undefined)} />
                        <button
                          type="button"
                          aria-label="移除七七引用"
                          onClick={() => setContext(undefined)}
                        >
                          <X size={15} />
                        </button>
                      </div>
                    )}
                    {context?.sourceHash && (
                      <label className="qiqi-source-permission">
                        <input
                          type="checkbox"
                          checked={context.allowSourceRead === true}
                          disabled={running}
                          onChange={(event) =>
                            setContext({ ...context, allowSourceRead: event.target.checked })
                          }
                        />
                        <span>
                          本次允许读取这份原文<small>按需发送更多行给当前 API</small>
                        </span>
                      </label>
                    )}
                    {context?.editable && context.sourceHash && (
                      <label className="qiqi-source-permission">
                        <input
                          type="checkbox"
                          disabled={running}
                          checked={context.allowDocumentEdit === true}
                          onChange={(event) =>
                            setContext({ ...context, allowDocumentEdit: event.target.checked })
                          }
                        />
                        <span>
                          允许七七修改编辑版<small>按需读取这份文档，确认修改后保存</small>
                        </span>
                      </label>
                    )}
                    {context && (
                      <div className="qiqi-prompts">
                        {['解释这段内容', '帮我改写并说明理由', '检查我的理解'].map((prompt) => (
                          <button
                            key={prompt}
                            type="button"
                            disabled={running}
                            onClick={() => {
                              setInput(prompt);
                              inputRef.current?.focus();
                            }}
                          >
                            {prompt}
                          </button>
                        ))}
                      </div>
                    )}
                    <textarea
                      ref={inputRef}
                      aria-label="给七七的消息"
                      placeholder="问问七七…"
                      rows={reading && !expanded ? 2 : 3}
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
                    <div className="qiqi-send">
                      <span>{context ? '发送时包含上面的引用' : 'Ctrl / ⌘ + Enter 发送'}</span>
                      {running ? (
                        <button
                          type="button"
                          className="button secondary"
                          onClick={() => chat.stop()}
                        >
                          <Square size={14} />
                          停止生成
                        </button>
                      ) : (
                        <button className="button primary" disabled={!input.trim()}>
                          <Send size={14} />
                          发送
                        </button>
                      )}
                    </div>
                  </form>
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
            aria-label="七七阅读助手"
            style={viewport.style}
          >
            <div className="qiqi-island-actions">
              <button type="button" aria-label="展开七七" onClick={() => setMinimized(false)}>
                <MessageCircle size={17} />
                <span>七七</span>
                <small>
                  {running
                    ? '正在回答…'
                    : error
                      ? '回答未完成'
                      : last?.role === 'assistant'
                        ? '查看回答'
                        : '继续对话'}
                </small>
              </button>
              <button type="button" aria-label="关闭七七" onClick={close}>
                <X size={16} />
              </button>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
