import type { QiqiContext } from './qiqiChat';

export const readingTools = {
  read_reference: '读取引用原文',
  list_project_files: '查阅项目目录',
  search_project: '搜索项目内容',
  read_project_file: '读取关联文件',
  resolve_note_links: '解析笔记双链',
  list_annotations: '读取已有批注',
  compile_reading_summary: '整理阅读总结素材',
  propose_annotation: '生成批注预览',
  propose_document_edit: '生成编辑版修改',
  propose_create_note: '新建笔记预览',
  list_libraries: '查看本地资料库',
  search_libraries: '跨库搜索内容',
  read_library_file: '读取资料库文件',
} as const;

export type ReadingTool = keyof typeof readingTools;

const workspaceOnlyTools = new Set<ReadingTool>([
  'list_libraries',
  'search_libraries',
  'read_library_file',
]);

export function activeReadingTools(context?: QiqiContext): ReadingTool[] {
  if (!context) {
    return ['list_libraries', 'search_libraries', 'read_library_file', 'propose_create_note'];
  }
  const collection = context.scope === 'folder' || context.scope === 'library';
  const readable = !collection && /^[a-f0-9]{64}$/.test(context.sourceHash || '');
  return (Object.keys(readingTools) as ReadingTool[]).filter((name) => {
    if (workspaceOnlyTools.has(name)) return false;
    if (
      name === 'list_annotations' ||
      name === 'compile_reading_summary' ||
      name === 'propose_create_note'
    )
      return true;
    if (name === 'propose_document_edit') return (readable || collection) && context.editable === true;
    if (name === 'read_reference') return readable;
    if (name === 'propose_annotation') return readable || collection;
    return readable || collection;
  });
}
