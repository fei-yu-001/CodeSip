import type { FileEntry } from '../../shared/types';
import {
  javascriptLanguage,
  typescriptLanguage,
  jsxLanguage,
  tsxLanguage,
} from '@codemirror/lang-javascript';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkFrontmatter from 'remark-frontmatter';
import type { Root, RootContent } from 'mdast';

export interface GraphEntry {
  path: string;
  name: string;
  directory: boolean;
  count: number;
}
export interface FileLink {
  from: string;
  to: string;
}
export const GRAPH_BATCH = 24;
export const GRAPH_BATCH_BYTES = 2 * 1024 * 1024;
export const GRAPH_FILE_BYTES = 128 * 1024;
export const GRAPH_LINK_LIMIT = 160;
export const graphFileSupported = (file: FileEntry) =>
  file.isText &&
  file.size <= GRAPH_FILE_BYTES &&
  /\.(md|markdown|mdown|markdn|[cm]?[jt]sx?|java)$/i.test(file.path);

export function directoryEntries(files: readonly FileEntry[], directory = ''): GraphEntry[] {
  const prefix = directory ? directory + '/' : '';
  const children = new Map<string, GraphEntry>();
  for (const file of files) {
    if (!file.path.startsWith(prefix)) continue;
    const tail = file.path.slice(prefix.length);
    const name = tail.split('/')[0];
    const path = prefix + name;
    const existing = children.get(path);
    if (existing) existing.count++;
    else children.set(path, { path, name, directory: tail.includes('/'), count: 1 });
  }
  return [...children.values()].sort(
    (a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name),
  );
}

function normalize(path: string): string | undefined {
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!parts.length) return;
      parts.pop();
    } else parts.push(part);
  }
  return parts.join('/');
}
function onlyMatch(values: string[]) {
  return values.length === 1 ? values[0] : undefined;
}
function resolveLink(
  from: string,
  raw: string,
  paths: Set<string>,
  mode: 'markdown' | 'wiki' | 'module',
): string | undefined {
  if (!raw || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#|\\)/i.test(raw)) return;
  let target: string;
  try {
    target = decodeURIComponent(raw.split(/[?#]/)[0]);
  } catch {
    return;
  }
  if (!target || /[\\\x00-\x1f]/.test(target) || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(target))
    return;
  if (mode === 'module' && !target.startsWith('.')) return; // No guesses about package aliases.
  const parent = from.includes('/') ? from.slice(0, from.lastIndexOf('/') + 1) : '';
  const relative = normalize(target.startsWith('/') ? target : parent + target);
  if (relative === undefined) return;
  if (paths.has(relative)) return relative;
  if (mode === 'module') {
    const stems = /\.[cm]?jsx?$/.test(relative)
      ? [relative.replace(/\.[cm]?jsx?$/, '')]
      : [relative];
    const candidates = stems.flatMap((stem) =>
      [
        '.ts',
        '.tsx',
        '.js',
        '.jsx',
        '.mts',
        '.cts',
        '.mjs',
        '.cjs',
        '/index.ts',
        '/index.tsx',
        '/index.js',
        '/index.jsx',
      ].map((ext) => stem + ext),
    );
    return onlyMatch([...new Set(candidates.filter((path) => paths.has(path)))]);
  }
  if (mode === 'wiki') {
    const root = normalize(target);
    const candidates = [relative, root]
      .filter((p): p is string => p !== undefined)
      .flatMap((p) => (/\.md$/i.test(p) ? [p] : [p + '.md', p]));
    const direct = [...new Set(candidates.filter((p) => paths.has(p)))];
    if (direct.length) return onlyMatch(direct);
    if (!target.includes('/'))
      return onlyMatch(
        [...paths].filter(
          (p) => p.split('/').pop() === target || p.split('/').pop() === target + '.md',
        ),
      );
  }
}

const markdownParser = unified().use(remarkParse).use(remarkFrontmatter, ['yaml', 'toml']);
export function extractFileLinks(
  from: string,
  source: string,
  allPaths: readonly string[],
): FileLink[] {
  const paths = new Set(allPaths);
  const found = new Set<string>();
  const add = (to?: string) => {
    if (to && to !== from && found.size < GRAPH_LINK_LIMIT) found.add(to);
  };
  const resolve = (raw: string, mode: 'markdown' | 'wiki' | 'module') =>
    add(resolveLink(from, raw, paths, mode));
  if (/\.(md|markdown|mdown|markdn)$/i.test(from)) {
    const root = markdownParser.parse(source) as Root;
    const definitions = new Map<string, string>();
    const key = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
    const walk = (node: Root | RootContent, visit: (node: Root | RootContent) => void) => {
      visit(node);
      if ('children' in node) for (const child of node.children) walk(child as RootContent, visit);
    };
    walk(root, (node) => {
      if (node.type === 'definition') definitions.set(key(node.identifier), node.url);
    });
    walk(root, (node) => {
      if (node.type === 'link' || node.type === 'image') resolve(node.url, 'markdown');
      if (node.type === 'linkReference' || node.type === 'imageReference')
        resolve(definitions.get(key(node.identifier)) || '', 'markdown');
      if (node.type === 'text')
        for (const match of node.value.matchAll(/!?\[\[([^\[\]\n]{1,2048})\]\]/g))
          resolve(match[1].split('|')[0], 'wiki');
    });
  } else if (/\.[cm]?[jt]sx?$/i.test(from)) {
    const language = /\.tsx$/i.test(from)
      ? tsxLanguage
      : /\.[cm]?ts$/i.test(from)
        ? typescriptLanguage
        : /\.jsx$/i.test(from)
          ? jsxLanguage
          : javascriptLanguage;
    language.parser.parse(source).iterate({
      enter(ref) {
        const node = ref.node;
        if (['ImportDeclaration', 'ExportDeclaration', 'DynamicImport'].includes(node.name)) {
          for (const value of node.getChildren('String'))
            resolve(source.slice(value.from + 1, value.to - 1), 'module');
        } else if (
          node.name === 'CallExpression' &&
          node.firstChild?.name === 'VariableName' &&
          source.slice(node.firstChild.from, node.firstChild.to) === 'require'
        ) {
          const args = node.getChild('ArgList');
          const value = args?.getChild('String');
          // A literal argument only; never evaluate expressions or imported code.
          if (
            value &&
            args &&
            /^\(\s*(['"])[\s\S]*\1\s*\)$/.test(source.slice(args.from, args.to)) &&
            args.getChildren('String').length === 1
          )
            resolve(source.slice(value.from + 1, value.to - 1), 'module');
        }
      },
    });
  } else if (/\.java$/i.test(from)) {
    const clean = source.replace(
      /\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\r\n]*|"""[\s\S]*?(?:"""|$)|"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*'/g,
      (match) => match.replace(/[^\r\n]/g, ' '),
    );
    for (const match of clean.matchAll(/^\s*import\s+(static\s+)?([\w$]+(?:\.[\w$]+)+)\s*;/gm)) {
      const parts = match[2].split('.');
      if (match[1]) parts.pop();
      const suffix = parts.join('/') + '.java';
      add(onlyMatch(allPaths.filter((path) => path === suffix || path.endsWith('/' + suffix))));
    }
  }
  return [...found].map((to) => ({ from, to }));
}

export function nextGraphBatch(
  files: readonly FileEntry[],
  done: ReadonlySet<string>,
): FileEntry[] {
  const batch: FileEntry[] = [];
  let bytes = 0;
  for (const file of files) {
    if (!graphFileSupported(file) || done.has(file.path)) continue;
    if (batch.length >= GRAPH_BATCH || bytes + file.size > GRAPH_BATCH_BYTES) break;
    batch.push(file);
    bytes += file.size;
  }
  return batch;
}
