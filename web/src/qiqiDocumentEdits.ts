import type { Manifest } from '../../shared/types';
import type { QiqiContext } from './qiqiChat';
import { cached } from './data/localCache';
import { fileBlob, manifestKey } from './data/libraryRepository';
import { cacheGeneration } from './data/session';
import { documentStore, sameCopyState } from './documentStore';
import { planQiqiEdit, type QiqiEdit } from './qiqiEditPlan';
import { referenceLines } from './qiqiReferences';
import { LOCAL_USER_ID } from './localAccount';

export interface QiqiEditProposal {
  oldText: string;
  newText: string;
  summary: string;
  path: string;
  line: number;
  readonly applied: boolean;
  localOnly: boolean;
  apply: (signal: AbortSignal) => Promise<void>;
  undo: (signal: AbortSignal) => Promise<void>;
}
export async function prepareDocumentEdit(context: QiqiContext, signal: AbortSignal) {
  signal.throwIfAborted();
  if (!context.editable || !/^[a-f0-9]{64}$/.test(context.sourceHash || ''))
    throw new Error('请打开需要修改的笔记');
  const generation = cacheGeneration();
  const identity = context.identity;
  const user = { id: identity.userId, username: '' };
  const key = manifestKey(user, identity.libraryId);
  async function verifyManifest(checkSignal = signal) {
    const manifest = await cached<Manifest>(key);
    checkSignal.throwIfAborted();
    if (generation !== cacheGeneration()) throw new Error('当前会话已结束');
    const entry = manifest?.files.find((entry) => entry.path === identity.path);
    if (
      !entry ||
      manifest?.library.id !== identity.libraryId ||
      manifest.library.kind !== 'notes' ||
      !/\.(md|markdown|mdown|markdn)$/i.test(entry.path) ||
      !entry.isText ||
      entry.hash !== context.sourceHash ||
      entry.size > 1024 * 1024
    )
      throw new Error('文档版本已变化或不可编辑，请重新打开并引用');
    return entry;
  }
  const entry = await verifyManifest();
  // Editing never fetches another document or blocks on the sync service.
  const original = await (await fileBlob(user, identity.libraryId, entry, true, signal)).text();
  signal.throwIfAborted();
  const store = documentStore(identity);
  const expected = store.getSnapshot();
  if (expected.busy || expected.conflict || expected.storageError)
    throw new Error('请先处理文档同步或存储问题');
  const source = expected.draft?.content ?? expected.copy?.content ?? original;
  if (source.length > 500000) throw new Error('文档过长，请先缩小编辑范围');
  async function current(checkSignal = signal) {
    await verifyManifest(checkSignal);
    if (!sameCopyState(expected, store.getSnapshot()))
      throw new Error('编辑版已变化，请重新引用后生成修改');
  }
  return {
    async read(startLine: number, lineCount: number) {
      await current();
      return JSON.stringify({
        path: identity.path,
        edition: '我的编辑版',
        ...referenceLines(source, startLine, lineCount),
      });
    },
    async propose(edit: QiqiEdit): Promise<QiqiEditProposal> {
      await current();
      return proposal(planQiqiEdit(source, edit));
    },
    async appendSummary(summary: string): Promise<QiqiEditProposal> {
      await current();
      const content = source + '\n\n' + summary.trim();
      if (content.length > 500000) throw new Error('追加后文档过长，请另存为本机笔记');
      return proposal({
        content,
        oldText: '',
        newText: summary,
        summary: '追加阅读总结',
        line: source.split(/\r\n|\r|\n/).length + 2,
      });
    },
  };
  function proposal(plan: ReturnType<typeof planQiqiEdit>): QiqiEditProposal {
    let applied = false;
    let saved: ReturnType<typeof store.getSnapshot> | undefined;
    return {
      get applied() {
        return applied;
      },
      oldText: plan.oldText,
      newText: plan.newText,
      summary: plan.summary,
      path: identity.path,
      line: plan.line,
      localOnly: identity.userId === LOCAL_USER_ID,
      async apply(applySignal) {
        applySignal.throwIfAborted();
        if (applied) throw new Error('这份修改已经应用');
        await current(applySignal);
        applySignal.throwIfAborted();
        store.applyConfirmedEdit(expected, plan.content, entry.hash);
        saved = store.getSnapshot();
        applied = true;
      },
      async undo(undoSignal) {
        undoSignal.throwIfAborted();
        if (!applied || !saved) throw new Error('这份修改尚未保存');
        await verifyManifest(undoSignal);
        store.restoreConfirmedEdit(saved, expected);
        applied = false;
      },
    };
  }
}
