import type { Root, RootContent } from 'mdast';

// Some note exporters omit the blank lines around HTML folds. CommonMark then
// treats their Markdown body as one HTML block. Add parser-only separators at
// standalone fold boundaries; never rewrite the stored document or code samples.
const attributes = String.raw`(?:[^"'<>]|"[^"]*"|'[^']*')*`;
const details = new RegExp(String.raw`^ {0,3}(?:<details\b${attributes}>|</details>)[ \t]*$`, 'i');
const summary = new RegExp(
  String.raw`^ {0,3}(?:<details\b${attributes}>[ \t]*)?<summary\b${attributes}>.*</summary>[ \t]*$`,
  'i',
);
const summaryStart = new RegExp(
  String.raw`^ {0,3}(?:<details\b${attributes}>[ \t]*)?<summary\b${attributes}>`,
  'i',
);

export function parseDetailsMarkdown(
  source: string,
  initial: Root,
  parse: (source: string) => Root,
): Root {
  if (!/<\/?(?:details|summary)\b/i.test(source)) return initial;
  const lines = source.split('\n');
  const boundaries = new Set<number>();
  const htmlLines = new Set<number>();
  const visit = (node: Root | RootContent) => {
    if (
      node.type === 'html' &&
      node.position &&
      /^\s*<\/?(?:details|summary)\b/i.test(node.value)
    ) {
      for (let i = node.position.start.line - 1; i < node.position.end.line; i++) htmlLines.add(i);
    } else if ('children' in node) {
      for (const child of node.children) visit(child as RootContent);
    }
  };
  visit(initial);
  let fence: { character: string; length: number } | undefined;
  let rawTag = '';
  let inSummary = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\r$/, '');
    if (rawTag) {
      if (new RegExp(`</${rawTag}\\s*>`, 'i').test(line)) rawTag = '';
      continue;
    }
    // A fence swallowed by an HTML block can extend beyond that block's first
    // blank line. Carry literal state across the original AST node boundaries.
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (
        marker &&
        marker[1][0] === fence.character &&
        marker[1].length >= fence.length &&
        !marker[2].trim()
      )
        fence = undefined;
      continue;
    }
    if (!htmlLines.has(i) && !inSummary) continue;
    if (marker && !inSummary) {
      fence = { character: marker[1][0], length: marker[1].length };
      continue;
    }
    const literal = /^ {0,3}<(pre|code|script|style|textarea)\b/i.exec(line);
    if (literal) {
      if (!new RegExp(`</${literal[1]}\\s*>`, 'i').test(line)) rawTag = literal[1];
      continue;
    }
    if (inSummary) {
      if (/<\/summary>[ \t]*$/i.test(line)) {
        boundaries.add(i + 1);
        inSummary = false;
      }
    } else if (details.test(line) || summary.test(line)) {
      boundaries.add(i);
      boundaries.add(i + 1);
    } else if (summaryStart.test(line)) {
      boundaries.add(i);
      inSummary = true;
    }
  }
  const normalized: string[] = [];
  const originalLines: number[] = [];
  const offsets: number[] = [];
  let offset = 0;
  let changed = false;
  for (let i = 0; i < lines.length; i++) {
    offsets.push(offset);
    offset += lines[i].length + 1;
    if (i > 0 && boundaries.has(i) && lines[i - 1].trim() && lines[i].trim()) {
      normalized.push('');
      originalLines.push(i + 1);
      changed = true;
    }
    normalized.push(lines[i]);
    originalLines.push(i + 1);
  }
  if (!changed) return initial;
  // Parse the complete note again so references defined elsewhere still resolve.
  const tree = parse(normalized.join('\n'));
  const restorePositions = (node: Root | RootContent) => {
    if (node.position) {
      for (const point of [node.position.start, node.position.end]) {
        point.line = originalLines[point.line - 1];
        point.offset = offsets[point.line - 1] + point.column - 1;
      }
    }
    if ('children' in node)
      for (const child of node.children) restorePositions(child as RootContent);
  };
  restorePositions(tree);
  return tree;
}
