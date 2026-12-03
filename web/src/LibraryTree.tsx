import { useEffect, useState } from 'react';
import {
  ChevronRight,
  FileCode2,
  FileText,
  Folder,
  Image as ImageIcon,
  Trash2,
  UploadCloud,
} from 'lucide-react';
export interface TreeNode {
  name: string;
  path: string;
  children: TreeNode[];
  file: boolean;
}
export function makeTree(paths: string[]): TreeNode[] {
  const root: TreeNode[] = [];
  const byPath = new Map<string, TreeNode>();
  for (const path of paths) {
    let level = root;
    const parts = path.split('/');
    parts.forEach((name, i) => {
      const nodePath = parts.slice(0, i + 1).join('/');
      let node = byPath.get(nodePath);
      if (!node) {
        node = {
          name,
          path: nodePath,
          children: [],
          file: i === parts.length - 1,
        };
        level.push(node);
        byPath.set(nodePath, node);
      }
      level = node.children;
    });
  }
  const sort = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => Number(a.file) - Number(b.file) || a.name.localeCompare(b.name));
    nodes.forEach((n) => sort(n.children));
  };
  sort(root);
  return root;
}
export function Tree({
  nodes,
  active,
  onOpen,
  onDelete,
  onImport,
  importDisabled,
  deleteDisabled,
  depth = 0,
  reveal = false,
}: {
  nodes: TreeNode[];
  active?: string;
  onOpen: (s: string) => void;
  onDelete: (path: string) => void;
  onImport?: (directory: string) => void;
  importDisabled?: boolean;
  deleteDisabled: boolean;
  depth?: number;
  reveal?: boolean;
}) {
  return (
    <>
      {nodes.map((node) =>
        node.file ? (
          <div key={node.path} className="tree-file-row">
            <button
              className={`tree-file ${node.path === active ? 'active' : ''}`}
              style={{ paddingLeft: 14 + depth * 16 }}
              onClick={() => onOpen(node.path)}
              title={node.path}
            >
              {/\.(md|mdown|markdown|markdn)$/i.test(node.name) ? (
                <FileText size={15} />
              ) : /\.(png|jpe?g|webp|gif|svg|avif|bmp|ico)$/i.test(node.name) ? (
                <ImageIcon size={15} />
              ) : (
                <FileCode2 size={15} />
              )}
              <span>{node.name}</span>
            </button>
            <button
              className="icon-button tree-file-delete"
              aria-label={`删除文件 ${node.path}`}
              title="删除文件"
              disabled={deleteDisabled}
              onClick={() => onDelete(node.path)}
            >
              <Trash2 size={15} />
            </button>
          </div>
        ) : (
          <TreeFolder
            key={node.path}
            node={node}
            active={active}
            onOpen={onOpen}
            onDelete={onDelete}
            onImport={onImport}
            importDisabled={importDisabled}
            deleteDisabled={deleteDisabled}
            depth={depth}
            reveal={reveal}
          />
        ),
      )}
    </>
  );
}

function TreeFolder({
  node,
  active,
  onOpen,
  onDelete,
  onImport,
  importDisabled,
  deleteDisabled,
  depth = 0,
  reveal = false,
}: Omit<Parameters<typeof Tree>[0], 'nodes'> & { node: TreeNode }) {
  const containsActive = !!active?.startsWith(node.path + '/');
  const [open, setOpen] = useState(containsActive);
  useEffect(() => {
    if (containsActive) setOpen(true);
  }, [active, containsActive]);
  return (
    <details
      open={open || reveal}
      onToggle={(event) => {
        if (!reveal) setOpen(event.currentTarget.open);
      }}
    >
      <summary style={{ paddingLeft: 12 + depth * 16 }}>
        <ChevronRight size={13} />
        <Folder size={15} />
        <span>{node.name}</span>
        {onImport && (
          <button
            type="button"
            className="icon-button tree-folder-import"
            aria-label={`导入文件到 ${node.path}`}
            title="导入到此文件夹"
            disabled={importDisabled}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onImport(node.path);
            }}
          >
            <UploadCloud size={15} />
          </button>
        )}
      </summary>
      {(open || reveal) && (
        <Tree
          nodes={node.children}
          active={active}
          onOpen={onOpen}
          onDelete={onDelete}
          onImport={onImport}
          importDisabled={importDisabled}
          deleteDisabled={deleteDisabled}
          depth={depth + 1}
          reveal={reveal}
        />
      )}
    </details>
  );
}
