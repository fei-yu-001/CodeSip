import type { Manifest } from '../../shared/types';
import { cleanLocalPath } from '../../shared/obsidianSync';
import { cached } from './data/localCache';
import { cachedLibraries, manifestKey } from './data/libraryRepository';
import { commitLocalImport, describeLocalFile } from './localImport';
import { repairNoteMarkdown } from './qiqiNoteQuality';

const NOTE_EXT_RE = /\.(md|markdown|mdown|markdn)$/i;
const MAX_NOTE_CONTENT = 200000;

export interface QiqiCreateNoteProposal {
  libraryId?: string;
  libraryName: string;
  path: string;
  content: string;
  summary: string;
  overwrites: boolean;
  applied: boolean;
  apply: () => Promise<{ libraryId: string; path: string }>;
}

export function normalizeNotePath(raw: string): string {
  const trimmed = raw.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!trimmed) throw new Error('请提供笔记文件名');
  const candidate = trimmed.includes('.') ? trimmed : `${trimmed}.md`;
  const cleaned = cleanLocalPath(candidate);
  if (!NOTE_EXT_RE.test(cleaned)) {
    throw new Error('仅支持新建 Markdown（.md）学习笔记');
  }
  return cleaned;
}

export async function prepareCreateNote(
  userId: string,
  args: { libraryId?: string; path: string; content: string; summary: string },
  preferredLibraryId?: string,
): Promise<QiqiCreateNoteProposal> {
  const path = normalizeNotePath(args.path);
  if (typeof args.content !== 'string' || !args.content.trim()) {
    throw new Error('笔记内容不能为空');
  }
  const content = repairNoteMarkdown(args.content);
  if (content.length > MAX_NOTE_CONTENT) {
    throw new Error('笔记内容过长，请精简后再保存');
  }
  const summary = (args.summary || '').trim().slice(0, 300) || `新建笔记 ${path}`;
  const user = { id: userId, username: '' };
  const libraries = (await cachedLibraries(user)) || [];

  const requestedId = args.libraryId?.trim() || '';
  let targetLib = requestedId ? libraries.find((item) => item.id === requestedId) : undefined;
  if (requestedId) {
    if (!targetLib) throw new Error('未找到指定的目标笔记库');
    if (targetLib.kind !== 'notes') {
      throw new Error('代码项目只读，不能新建或修改文件；请保存到学习笔记库');
    }
  } else {
    const preferred = preferredLibraryId
      ? libraries.find((item) => item.id === preferredLibraryId)
      : undefined;
    targetLib =
      (preferred?.kind === 'notes' ? preferred : undefined) ||
      libraries.find((item) => item.kind === 'notes');
  }

  const targetName = targetLib?.name || '我的笔记';
  const manifest = targetLib
    ? await cached<Manifest>(manifestKey(user, targetLib.id))
    : undefined;
  const overwrites = !!manifest?.files.some((file) => file.path === path);

  const proposal: QiqiCreateNoteProposal = {
    libraryId: targetLib?.id,
    libraryName: targetName,
    path,
    content,
    summary,
    overwrites,
    applied: false,
    async apply() {
      const file = await describeLocalFile(path, new TextEncoder().encode(content));
      const result = await commitLocalImport(
        user,
        { kind: 'notes', name: targetName, files: [file] },
        {
          libraryId: targetLib?.id,
          expectedRevision: manifest?.library.revision ?? targetLib?.revision,
          conflicts: 'overwrite',
        },
      );
      proposal.applied = true;
      proposal.libraryId = result.library.id;
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('codesip:local-library-changed'));
      }
      return { libraryId: result.library.id, path };
    },
  };
  return proposal;
}
