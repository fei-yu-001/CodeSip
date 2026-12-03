export interface QiqiEdit {
  oldText: string;
  newText: string;
  summary: string;
}
export function planQiqiEdit(source: string, edit: QiqiEdit) {
  if (
    typeof edit.oldText !== 'string' ||
    !edit.oldText ||
    edit.oldText.length > 20000 ||
    typeof edit.newText !== 'string' ||
    edit.newText.length > 100000 ||
    typeof edit.summary !== 'string' ||
    !edit.summary.trim() ||
    edit.summary.length > 500
  )
    throw new Error('修改范围不正确，请提供具体的原文片段和替换内容');
  if (edit.oldText === edit.newText) throw new Error('修改前后相同');
  const offset = source.indexOf(edit.oldText);
  if (offset < 0) throw new Error('未找到完全匹配的原文，请先读取编辑版并重试');
  if (source.indexOf(edit.oldText, offset + 1) >= 0)
    throw new Error('这段文字出现多次，请包含更多上下文后重试');
  const content =
    source.slice(0, offset) + edit.newText + source.slice(offset + edit.oldText.length);
  if (content.length > 500000) throw new Error('修改后的文档过长');
  return { ...edit, content, line: source.slice(0, offset).split(/\r\n|\r|\n/).length };
}
