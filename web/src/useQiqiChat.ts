import { annotationQuote, qiqiProjectTools } from './qiqiProject';
import { qiqiWorkspaceTools } from './qiqiWorkspace';
import { detectReadingEnvironment } from './qiqiViewport';
import type { QiqiEditProposal } from './qiqiDocumentEdits';
import type { QiqiCreateNoteProposal } from './qiqiNoteCreation';
import type { QiqiAnnotationProposal } from './qiqiChat';
import { readerKey } from './readerIdentity';
import { annotationStore, type Annotation } from './annotationSync';
import { LOCAL_USER_ID } from './localAccount';
import { useEffect, useRef, useState } from 'react';
import { onPrivateDataCleared } from './data/session';
import {
  emptyQiqiConfig,
  loadQiqiConfig,
  loadQiqiConversations,
  saveQiqiConfig,
  saveQiqiConversations,
  streamQiqi,
  validateQiqiConfig,
  type QiqiConfig,
  type QiqiConversation,
  type QiqiMessage,
} from './qiqiChat';

const conversation = (): QiqiConversation => ({
  id: crypto.randomUUID(),
  title: '新对话',
  messages: [],
  updatedAt: Date.now(),
});
// Owns chat lifetime, persistence and transport. Panel drafts and navigation stay in the UI.
export function useQiqiChat(userId: string) {
  const [config, setConfig] = useState(() => {
    try {
      return loadQiqiConfig(localStorage, userId);
    } catch {
      return emptyQiqiConfig();
    }
  });
  const [conversations, setConversations] = useState(() => {
    try {
      const values = loadQiqiConversations(localStorage, userId);
      return values.length ? values : [conversation()];
    } catch {
      return [conversation()];
    }
  });
  const [proposal, setProposal] = useState<{ conversationId: string; value: QiqiEditProposal }>();
  const [createNoteProposal, setCreateNoteProposal] = useState<{
    conversationId: string;
    value: QiqiCreateNoteProposal;
  }>();
  const [annotationProposal, setAnnotationProposal] = useState<{
    conversationId: string;
    value: QiqiAnnotationProposal;
  }>();
  const [savedAnnotation, setSavedAnnotation] = useState<{
    identity: QiqiAnnotationProposal['context']['identity'];
    item: Annotation;
    preview: QiqiAnnotationProposal;
  }>();
  const [summaryConversation, setSummaryConversation] = useState<string>();
  const [activeId, setActiveId] = useState(conversations[0].id);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [activity, setActivity] = useState('');
  const [storageError, setStorageError] = useState('');
  const controller = useRef<AbortController | null>(null);
  const validSession = useRef(true);
  const current = conversations.find((item) => item.id === activeId) || conversations[0];
  const stop = () => controller.current?.abort();
  useEffect(() => {
    validSession.current = true;
    const cleanup = onPrivateDataCleared(() => {
      validSession.current = false;
      controller.current?.abort();
      setProposal(undefined);
      setAnnotationProposal(undefined);
      setSavedAnnotation(undefined);
      setConfig(emptyQiqiConfig());
      setConversations([conversation()]);
    });
    return () => {
      validSession.current = false;
      controller.current?.abort();
      cleanup();
    };
  }, [userId]);
  useEffect(() => {
    const save = () => {
      if (!validSession.current) return;
      try {
        saveQiqiConversations(localStorage, userId, conversations);
        setStorageError('');
      } catch {
        setStorageError('本机历史未能保存；当前对话仍可使用，请先复制重要内容。');
      }
    };
    const timer = setTimeout(save, 400);
    window.addEventListener('pagehide', save);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pagehide', save);
    };
  }, [conversations, userId]);
  useEffect(() => {
    const removed = (event: Event) => {
      const detail = (event as CustomEvent<{ userId: string; libraryId: string }>).detail;
      if (detail?.userId !== userId) return;
      controller.current?.abort();
      setConversations((values) => {
        const kept = values.filter(
          (value) =>
            !value.messages.some(
              (message) => message.context?.identity.libraryId === detail.libraryId,
            ),
        );
        return kept.length ? kept : [conversation()];
      });
    };
    window.addEventListener('codesip:library-removed', removed);
    return () => window.removeEventListener('codesip:library-removed', removed);
  }, [userId]);
  const generate = (history: QiqiMessage[]) => {
    if (controller.current || !validSession.current) return false;
    validateQiqiConfig(config);
    const attached = history.at(-1)?.context;
    if (attached && attached.identity.userId !== userId)
      throw new Error('当前账号无法读取这份文件');
    const previousProject = [...current.messages].reverse().find((message) => message.context)
      ?.context?.identity.libraryId;
    const switchingProject =
      !!attached && !!previousProject && previousProject !== attached.identity.libraryId;
    if (switchingProject && conversations.length >= 20) {
      setError('已保留 20 段对话，请先删除不再需要的对话');
      return false;
    }
    if (switchingProject) history = history.slice(-1);
    const abort = new AbortController();
    controller.current = abort;
    const deadline = AbortSignal.timeout(180000);
    const signal = AbortSignal.any([abort.signal, deadline]);
    const id = switchingProject ? crypto.randomUUID() : current.id,
      answerId = crypto.randomUUID();
    let streamTimer: ReturnType<typeof setTimeout> | undefined;
    let pendingStream:
      | {
          content: string;
          status: QiqiMessage['status'];
          reasoning?: string;
          steps?: string[];
        }
      | undefined;
    const clearStreamTimer = () => {
      if (streamTimer !== undefined) {
        clearTimeout(streamTimer);
        streamTimer = undefined;
      }
      pendingStream = undefined;
    };
    const update = (
      content: string,
      status: QiqiMessage['status'],
      reasoning?: string,
      steps?: string[],
    ) => {
      clearStreamTimer();
      if (!validSession.current || controller.current !== abort) return;
      setConversations((values) =>
        values.map((value) =>
          value.id !== id
            ? value
            : {
                ...value,
                updatedAt: Date.now(),
                messages: value.messages.map((message) =>
                  message.id === answerId
                    ? {
                        ...message,
                        content,
                        status,
                        ...(reasoning ? { reasoning } : {}),
                        ...(steps?.length ? { steps } : {}),
                      }
                    : message,
                ),
              },
        ),
      );
    };
    const scheduleStreamUpdate = (
      content: string,
      status: QiqiMessage['status'],
      reasoning?: string,
      steps?: string[],
    ) => {
      pendingStream = { content, status, reasoning, steps };
      if (streamTimer !== undefined) return;
      streamTimer = setTimeout(() => {
        const next = pendingStream;
        streamTimer = undefined;
        pendingStream = undefined;
        if (next) update(next.content, next.status, next.reasoning, next.steps);
      }, 50);
    };
    const next: QiqiConversation = {
      id,
      title: history[0]?.content.slice(0, 24) || '新对话',
      updatedAt: Date.now(),
      messages: [
        ...history,
        { id: answerId, role: 'assistant', content: '', context: attached, status: 'stopped' },
      ],
    };
    setConversations((values) =>
      switchingProject
        ? [next, ...values]
        : values.map((value) => (value.id === id ? next : value)),
    );
    if (switchingProject) setActiveId(id);
    setProposal(undefined);
    setCreateNoteProposal(undefined);
    setAnnotationProposal(undefined);
    setSavedAnnotation(undefined);
    setSummaryConversation(undefined);
    setRunning(true);
    setActivity('正在回答…');
    setError('');
    void (async () => {
      let partial = '',
        partialReasoning = '';
      const steps: string[] = [];
      try {
        let edits: ReturnType<typeof import('./qiqiDocumentEdits').prepareDocumentEdit> | undefined;
        const ensureCurrent = (context = attached) => {
          signal.throwIfAborted();
          if (
            !validSession.current ||
            controller.current !== abort ||
            context?.identity.userId !== userId
          )
            throw new Error('当前会话已结束');
        };
        const editing = async () => {
          ensureCurrent();
          if (!edits)
            edits = import('./qiqiDocumentEdits').then(({ prepareDocumentEdit }) =>
              prepareDocumentEdit(attached!, signal),
            );
          return edits;
        };
        const isCollectionScope =
          attached?.scope === 'folder' || attached?.scope === 'library';
        const hasProject = Boolean(attached && (attached.sourceHash || isCollectionScope));
        const project = hasProject ? qiqiProjectTools(attached!) : undefined;
        const workspace = !project ? qiqiWorkspaceTools(userId) : undefined;
        const loadAnnotations = async (
          scope: 'current' | 'project',
          folder: string,
          readSignal: AbortSignal,
        ) => {
          ensureCurrent(attached);
          const normalizedFolder = folder.trim().replace(/^\/+|\/+$/g, '');
          if (
            normalizedFolder.split('/').some((part) => part === '.' || part === '..') ||
            normalizedFolder.includes('\\')
          )
            throw new Error('批注目录无效');
          const identities = new Map<string, import('./readerIdentity').ReaderIdentity>();
          if (scope === 'current') identities.set(attached!.identity.path, attached!.identity);
          else {
            const { readerIdentities } = await import('./readerIdentity');
            for (const identity of readerIdentities(
              'annotations',
              userId,
              attached!.identity.libraryId,
            ))
              identities.set(identity.path, identity);
            identities.set(attached!.identity.path, attached!.identity);
          }
          const output: {
            path: string;
            annotations: { line: number; snippet: string; note: string }[];
          }[] = [];
          let total = 0;
          for (const identity of identities.values()) {
            readSignal.throwIfAborted();
            ensureCurrent(attached);
            if (
              normalizedFolder &&
              identity.path !== normalizedFolder &&
              !identity.path.startsWith(normalizedFolder + '/')
            )
              continue;
            const store = annotationStore(readerKey('annotations', identity), identity, () => {});
            await store.loadOnce();
            readSignal.throwIfAborted();
            const annotations = store
              .getSnapshot()
              .annotations.filter((item) => !item.pendingDelete && item.syncStatus !== 'deleting')
              .slice(0, 100)
              .map((item) => ({ line: item.line, snippet: item.snippet, note: item.note }));
            if (!annotations.length) continue;
            total += annotations.length;
            output.push({ path: identity.path, annotations });
            if (output.length >= 80 || total >= 400) break;
          }
          ensureCurrent(attached);
          return JSON.stringify({ files: output, truncated: output.length >= 80 || total >= 400 });
        };
        const answer = await streamQiqi({
          config,
          messages: history,
          signal,
          environment: detectReadingEnvironment(),
          onActivity: (text) => {
            if (validSession.current && controller.current === abort) setActivity(text);
          },
          onReasoning: (reasoningText) => {
            partialReasoning = reasoningText;
            scheduleStreamUpdate(partial, 'stopped', partialReasoning, steps);
          },
          onStep: (step) => {
            if (steps.length < 40) steps.push(step);
            update(partial, 'stopped', partialReasoning, [...steps]);
          },
          project,
          workspace,
          listAnnotations: attached ? loadAnnotations : undefined,
          compileSummary: attached
            ? async (folder, readSignal) => {
                if (!validSession.current || controller.current !== abort)
                  throw new Error('当前会话已结束');
                const result = await loadAnnotations('project', folder, readSignal);
                setSummaryConversation(id);
                return result;
              }
            : undefined,
          proposeAnnotation:
            attached && (attached.sourceHash || isCollectionScope)
              ? async (context, value, annotationSignal) => {
                ensureCurrent(context);
                if (!project) throw new Error('当前文件不可读取');
                const targetPath = (value.path?.trim() || context.identity.path).trim();
                if (!targetPath) throw new Error('请指定要批注的文件路径');
                const targetContext =
                  targetPath === context.identity.path &&
                  context.scope !== 'folder' &&
                  context.scope !== 'library'
                    ? context
                    : {
                        ...context,
                        scope: 'file' as const,
                        identity: { ...context.identity, path: targetPath },
                      };
                const snippet = await annotationQuote(
                  project, targetPath, value.line, value.snippet, annotationSignal,
                );
                ensureCurrent(context);
                const proposal: QiqiAnnotationProposal = {
                  context: targetContext,
                  line: value.line,
                  snippet,
                  note: value.note.trim(),
                };
                if (!proposal.note) throw new Error('批注内容不能为空');
                setAnnotationProposal({ conversationId: id, value: proposal });
                return JSON.stringify({
                  status: 'awaiting_user_confirmation',
                  path: targetPath,
                  line: proposal.line,
                });
              }
            : undefined,
          proposeCreateNote: async (note, noteSignal) => {
            noteSignal.throwIfAborted();
            if (
              !validSession.current ||
              controller.current !== abort ||
              (attached && attached.identity.userId !== userId)
            )
              throw new Error('当前会话已结束');
            const { prepareCreateNote } = await import('./qiqiNoteCreation');
            const created = await prepareCreateNote(userId, note, attached?.identity.libraryId);
            noteSignal.throwIfAborted();
            if (!validSession.current || controller.current !== abort)
              throw new Error('当前会话已结束');
            setCreateNoteProposal({ conversationId: id, value: created });
            return JSON.stringify({
              status: 'awaiting_user_confirmation',
              libraryId: created.libraryId,
              libraryName: created.libraryName,
              path: created.path,
              overwrites: created.overwrites,
            });
          },
          proposeEdit:
            attached?.editable
              ? async (context, edit, editSignal) => {
                if (
                  !validSession.current ||
                  controller.current !== abort ||
                  context.identity.userId !== userId
                )
                  throw new Error('当前会话已结束');
                const targetPath = edit.path?.trim();
                let value: QiqiEditProposal;
                if (isCollectionScope || (targetPath && targetPath !== context.identity.path)) {
                  if (!targetPath) throw new Error('请指定要修改的笔记路径');
                  const [{ cached }, { manifestKey }, { prepareDocumentEdit }] = await Promise.all([
                    import('./data/localCache'),
                    import('./data/libraryRepository'),
                    import('./qiqiDocumentEdits'),
                  ]);
                  const manifest = await cached<import('../../shared/types').Manifest>(
                    manifestKey({ id: userId, username: '' }, context.identity.libraryId),
                  );
                  const entry = manifest?.files.find((file) => file.path === targetPath);
                  if (!manifest || manifest.library.kind !== 'notes' || !entry)
                    throw new Error('未在当前笔记库找到要修改的文档');
                  if (!/\.(md|mdown|markdown|markdn)$/i.test(entry.path))
                    throw new Error('仅支持修改 Markdown 笔记文件');
                  const session = await prepareDocumentEdit(
                    {
                      ...context,
                      scope: 'file',
                      identity: { ...context.identity, path: entry.path },
                      sourceHash: entry.hash,
                      editable: true,
                    },
                    editSignal,
                  );
                  value = await session.propose({
                    oldText: edit.oldText,
                    newText: edit.newText,
                    summary: edit.summary,
                  });
                } else {
                  value = await (await editing()).propose({
                    oldText: edit.oldText,
                    newText: edit.newText,
                    summary: edit.summary,
                  });
                }
                editSignal.throwIfAborted();
                if (!validSession.current || controller.current !== abort)
                  throw new Error('当前会话已结束');
                setProposal({ conversationId: id, value });
                return JSON.stringify({
                  status: 'awaiting_user_confirmation',
                  path: value.path,
                  line: value.line,
                });
              }
            : undefined,
          readReference: async (context, startLine, lineCount, readSignal) => {
            if (!validSession.current || context.identity.userId !== userId)
              throw new Error('当前账号无法读取这份引用');
            if (project)
              return project.readFile(context.identity.path, startLine, lineCount, readSignal);
            throw new Error('请先打开要阅读的文件');
          },
          onText: (text) => {
            partial = text;
            scheduleStreamUpdate(partial, 'stopped', partialReasoning, steps);
          },
        });
        update(answer, 'complete', partialReasoning, steps);
      } catch (cause) {
        clearStreamTimer();
        setProposal(undefined);
        setCreateNoteProposal(undefined);
        setAnnotationProposal(undefined);
        setSummaryConversation(undefined);
        update(partial, abort.signal.aborted ? 'stopped' : 'error', partialReasoning, steps);
        if (!abort.signal.aborted && validSession.current)
          setError(
            deadline.aborted
              ? '等待回答超时，请重试或更换模型'
              : cause instanceof Error
                ? cause.message
                : '未能完成回答，请重试',
          );
      } finally {
        clearStreamTimer();
        if (controller.current === abort) {
          controller.current = null;
          setRunning(false);
        }
      }
    })();
    return true;
  };
  return {
    proposal: proposal?.conversationId === current.id ? proposal.value : undefined,
    createNoteProposal:
      createNoteProposal?.conversationId === current.id ? createNoteProposal.value : undefined,
    annotationProposal:
      annotationProposal?.conversationId === current.id ? annotationProposal.value : undefined,
    dismissAnnotationProposal: () => setAnnotationProposal(undefined),
    async saveAnnotationProposal() {
      const pending = annotationProposal;
      if (!pending || pending.conversationId !== current.id || !validSession.current) return false;
      const { context, line, snippet } = pending.value;
      const identity = context.identity;
      await annotationQuote(qiqiProjectTools(context), identity.path, line, snippet, new AbortController().signal);
      if (!validSession.current || identity.userId !== userId) return false;
      try {
        const store = annotationStore(readerKey('annotations', identity), identity, () => {});
        const existing = store.getSnapshot().annotations;
        const item: Annotation = {
          id: crypto.randomUUID(),
          line: pending.value.line,
          snippet: pending.value.snippet,
          note: pending.value.note,
          createdAt: Date.now(),
          localRev: 1,
          syncStatus: identity.userId === LOCAL_USER_ID ? 'synced' : 'pending',
        };
        const saved = store.persist(
          [...existing, item].sort((a, b) => a.line - b.line),
          {
            type: 'save',
            item,
          },
        );
        if (saved) {
          setAnnotationProposal(undefined);
          setSavedAnnotation({ identity, item, preview: pending.value });
        }
        return saved;
      } catch {
        return false;
      }
    },
    savedAnnotation: savedAnnotation?.item,
    async undoSavedAnnotation() {
      const saved = savedAnnotation;
      if (!saved || !validSession.current || saved.identity.userId !== userId) return false;
      const store = annotationStore(
        readerKey('annotations', saved.identity),
        saved.identity,
        () => {},
      );
      const currentItem = store.getSnapshot().annotations.find((item) => item.id === saved.item.id);
      if (!currentItem) {
        setSavedAnnotation(undefined);
        return true;
      }
      if (currentItem.note !== saved.item.note || currentItem.snippet !== saved.item.snippet ||
        currentItem.line !== saved.item.line) return false;
      const removed = store.persist(store.getSnapshot().annotations, {
        type: 'delete',
        item: { ...currentItem, pendingDelete: true, syncStatus: 'deleting' },
      });
      if (removed) setSavedAnnotation(undefined);
      return removed;
    },
    savedAnnotationProposal: savedAnnotation?.preview,
    summaryReady:
      summaryConversation === current.id &&
      current.messages.at(-1)?.role === 'assistant' &&
      current.messages.at(-1)?.status === 'complete',
    dismissSummary: () => setSummaryConversation(undefined),
    dismissProposal: () => setProposal(undefined),
    dismissCreateNoteProposal: () => setCreateNoteProposal(undefined),
    config,
    conversations,
    current,
    running,
    activity,
    error,
    storageError,
    setError,
    stop,
    generate,
    configure(value: QiqiConfig) {
      validateQiqiConfig(value);
      setConfig(value);
      try {
        saveQiqiConfig(localStorage, userId, value);
        return true;
      } catch {
        return false;
      }
    },
    newChat() {
      if (controller.current) return false;
      if (current.messages.length === 0) {
        setProposal(undefined);
        setCreateNoteProposal(undefined);
        setError('');
        return true;
      }
      if (conversations.length >= 20) {
        setError('已保留 20 段对话，请先删除不再需要的对话');
        return false;
      }
      const value = conversation();
      setConversations((values) => [value, ...values]);
      setProposal(undefined);
      setCreateNoteProposal(undefined);
      setActiveId(value.id);
      setError('');
      return true;
    },
    selectChat(id: string) {
      if (controller.current || !conversations.some((value) => value.id === id)) return false;
      setActiveId(id);
      setError('');
      return true;
    },
    deleteChat(id: string) {
      if (controller.current) return;
      setProposal(undefined);
      setCreateNoteProposal(undefined);
      setConversations((values) => {
        const kept = values.filter((value) => value.id !== id);
        return kept.length ? kept : [conversation()];
      });
    },
    deleteChats(ids: string[]) {
      if (controller.current || !ids.length) return;
      const targets = new Set(ids);
      setProposal(undefined);
      setConversations((values) => {
        const kept = values.filter((value) => !targets.has(value.id));
        return kept.length ? kept : [conversation()];
      });
    },
  };
}
