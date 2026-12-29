import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { LoaderCircle, UploadCloud } from 'lucide-react';
import type { Library, LibraryKind, Manifest } from '../../shared/types';
import type { LibraryListing } from './data/libraryCatalog';
import { api, HttpError } from './data/http';
import { sessionSignal } from './data/session';
import { nativeFiles } from './mobile/nativeFiles';
import { formatBytes } from './format';
import Modal from './Modal';
import { FormField } from '../../shared/ui/FormField';
import './import-dialog.css';

export interface ImportRequest {
  kind: LibraryKind;
  target?: string;
  directory?: string;
  file?: File;
  native?: boolean;
  nonce: number;
}
export interface ImportResult {
  library: Library;
  imported: number;
  skipped: number;
  firstPath?: string;
}
interface Preview {
  revision: number;
  paths: string[];
  conflicts: string[];
}
const importName = (name: string) => name.replace(/\.(zip|md|mdown|markdown|markdn|txt)$/i, '');

export default function ImportDialog({
  request,
  libraries,
  close,
  working,
  imported,
  refresh,
}: {
  request: ImportRequest;
  libraries: LibraryListing[];
  close: () => void;
  working: (value: boolean) => void;
  imported: (result: ImportResult) => Promise<void>;
  refresh: () => Promise<unknown>;
}) {
  const [file, setFile] = useState<File | null>(request.file || null);
  const [target, setTarget] = useState(request.target || 'auto');
  const [name, setName] = useState('');
  const [directory, setDirectory] = useState(request.directory || '');
  const [folders, setFolders] = useState<string[]>([]);
  const [preview, setPreview] = useState<Preview>();
  const [policy, setPolicy] = useState<'ask' | 'skip' | 'overwrite'>('ask');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const lifetime = useRef(new AbortController());
  const lock = useRef(false);
  const listId = useId();
  const candidates = libraries.filter(
    (library) => !library.localOnly && library.kind === request.kind,
  );
  const displayName = name.trim() || importName(file?.name || '');
  const matching = candidates.filter((library) => library.name === displayName);
  const selected =
    target === 'auto'
      ? matching.length === 1
        ? matching[0]
        : undefined
      : candidates.find((library) => library.id === target);
  const ambiguous = target === 'auto' && matching.length > 1;
  const allowed = !!file && !ambiguous && (!!selected || target === 'new');
  useEffect(() => {
    const life = new AbortController();
    lifetime.current = life;
    return () => life.abort();
  }, []);
  useEffect(() => {
    setPreview(undefined);
    setPolicy('ask');
    setError('');
  }, [file, target, name, directory]);
  useEffect(() => {
    setFolders([]);
    if (!selected) return;
    const life = new AbortController();
    const signal = AbortSignal.any([life.signal, sessionSignal()]);
    void api<Manifest>(`/libraries/${selected.id}/manifest`, { signal })
      .then((manifest) => {
        const paths = new Set<string>();
        for (const file of manifest.files) {
          const parts = file.path.split('/');
          for (let index = 1; index < parts.length; index++)
            paths.add(parts.slice(0, index).join('/'));
        }
        if (!signal.aborted) setFolders([...paths].sort((a, b) => a.localeCompare(b)));
      })
      .catch(() => {});
    return () => life.abort();
  }, [selected?.id]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!allowed || !file || lock.current || done) return;
    if (request.native && nativeFiles()?.pendingImport()) {
      setError('正在读取新选择的文件，请稍后确认');
      return;
    }
    if (!/\.(zip|md|mdown|markdown|markdn|txt)$/i.test(file.name)) {
      setError('请选择 Markdown、文本或 ZIP 文件');
      return;
    }
    if (file.size > (/\.zip$/i.test(file.name) ? 24 : 2) * 1024 * 1024) {
      setError(/\.zip$/i.test(file.name) ? 'ZIP 不得超过 24 MB' : '文本文件不得超过 2 MB');
      return;
    }
    lock.current = true;
    setBusy(true);
    working(true);
    setError('');
    const signal = AbortSignal.any([lifetime.current.signal, sessionSignal()]);
    try {
      const query = new URLSearchParams({
        kind: request.kind,
        name: displayName,
        mode: 'merge',
        directory,
      });
      const body = new FormData();
      body.append('file', file);
      let checked = preview;
      if (selected) {
        query.set('libraryId', selected.id);
        if (!checked) {
          const manifest = await api<Manifest>(`/libraries/${selected.id}/manifest`, { signal });
          query.set('baseRevision', String(manifest.library.revision));
          checked = await api<Preview>(`/import/tree?${query}&preview=1`, {
            method: 'POST',
            body,
            signal,
          });
          setPreview(checked);
          if (checked.conflicts.length) return;
        }
        query.set('baseRevision', String(checked.revision));
        if (checked.conflicts.length && policy === 'ask') return;
      }
      query.set('conflicts', policy);
      const result = await api<ImportResult>(`/import/tree?${query}`, {
        method: 'POST',
        body,
        signal,
      });
      signal.throwIfAborted();
      setDone(true);
      await imported(result);
    } catch (cause) {
      if (signal.aborted) return;
      setError(
        cause instanceof HttpError && cause.status === 404
          ? '服务端尚未支持目录导入，或目标项目已删除。请更新服务端或重新选择项目。'
          : cause instanceof Error
            ? cause.message
            : '导入失败，请重试',
      );
      if (cause instanceof HttpError && cause.status === 409) {
        setPreview(undefined);
        setPolicy('ask');
        await refresh().catch(() => {});
      }
    } finally {
      lock.current = false;
      if (!lifetime.current.signal.aborted) setBusy(false);
      working(false);
    }
  }
  return (
    <Modal
      title={request.kind === 'code' ? '导入代码项目' : '导入笔记库'}
      close={() => !busy && close()}
    >
      <form onSubmit={submit} className="import-dialog">
        <fieldset disabled={busy || done}>
          <FormField
            label="导入到"
            className="field"
            error={ambiguous ? '存在多个同名项目，请选择要更新的项目。' : ''}
          >
            {(controlProps) => (
              <select
                {...controlProps}
                aria-label="导入目标"
                value={target}
                onChange={(event) => {
                  setTarget(event.target.value);
                  setDirectory('');
                }}
              >
                <option value="auto">匹配同名项目</option>
                {candidates.map((library) => (
                  <option key={library.id} value={library.id}>
                    {library.name} · {library.fileCount} 个文件
                  </option>
                ))}
                <option value="new">新建项目</option>
              </select>
            )}
          </FormField>
          {ambiguous ? null : selected ? (
            <p className="modal-intro">
              导入「{selected.name}」。仅新增或更新同名笔记及文件，其他文件、批注和编辑版保留。
            </p>
          ) : target !== 'new' ? (
            <p className="form-hint">选择已有项目；需要独立资料库时，请选择“新建项目”。</p>
          ) : null}
          {(selected || target === 'new') && (
            <FormField
              label="导入文件夹"
              className="field"
              hint="可以选择已有目录或输入新目录；ZIP 内的文件结构会保留。"
            >
              {(controlProps) => (
                <>
                  <input
                    {...controlProps}
                    aria-label="导入文件夹"
                    value={directory}
                    list={listId}
                    maxLength={700}
                    placeholder="根目录（留空），或输入如 学习/英语"
                    onChange={(event) => setDirectory(event.target.value)}
                  />
                  <datalist id={listId}>
                    {folders.map((folder) => (
                      <option key={folder} value={folder} />
                    ))}
                  </datalist>
                </>
              )}
            </FormField>
          )}
          {target === 'new' && (
            <FormField label="名称" className="field">
              {(controlProps) => (
                <input
                  {...controlProps}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="留空则使用文件名"
                  maxLength={100}
                />
              )}
            </FormField>
          )}
          <FormField
            hint="文本最多 2 MB（UTF-8）；ZIP 最多 24 MB、解压后 256 MB / 4000 个文件。自动略过配置和依赖目录。"
            error={error}
          >
            {(controlProps) => (
              <label
                htmlFor={controlProps.id}
                className="dropzone"
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  if (busy) return;
                  if (event.dataTransfer.files.length > 1) {
                    setError('多份文件请先打包为 ZIP，再导入指定目录');
                    return;
                  }
                  if (event.dataTransfer.files[0]) setFile(event.dataTransfer.files[0]);
                }}
              >
                <UploadCloud size={30} />
                <strong>{file ? file.name : '选择或拖入文档 / ZIP 文件'}</strong>
                <span>{file ? formatBytes(file.size) : '支持 Markdown、TXT、ZIP'}</span>
                <input
                  {...controlProps}
                  aria-label="选择 ZIP 文件或 Markdown 文件"
                  type="file"
                  accept=".md,.mdown,.markdown,.markdn,.txt,.zip,text/markdown,text/plain,application/zip,application/x-zip-compressed"
                  onChange={(event) => setFile(event.target.files?.[0] || null)}
                />
              </label>
            )}
          </FormField>
          {preview && preview.conflicts.length > 0 && (
            <section className="import-conflicts" aria-label="同名文件预览">
              <p>
                有 {preview.conflicts.length} 个同名文件。覆盖会更新原文，已有批注和编辑版保留。
              </p>
              <ul>
                {preview.conflicts.map((path) => (
                  <li key={path}>{path}</li>
                ))}
              </ul>
              <FormField label="同名文件" className="field">
                {(controlProps) => (
                  <select
                    {...controlProps}
                    aria-label="同名文件处理"
                    value={policy}
                    onChange={(event) => setPolicy(event.target.value as typeof policy)}
                  >
                    <option value="ask">请选择处理方式</option>
                    <option value="skip">跳过同名文件</option>
                    <option value="overwrite">覆盖同名文件</option>
                  </select>
                )}
              </FormField>
            </section>
          )}
          <button
            className="button primary wide"
            disabled={!allowed || (!!preview?.conflicts.length && policy === 'ask')}
          >
            {busy ? <LoaderCircle className="spin" size={17} /> : <UploadCloud size={17} />}
            {busy
              ? '正在处理…'
              : preview?.conflicts.length
                ? policy === 'overwrite'
                  ? '确认覆盖并导入'
                  : '跳过同名并导入'
                : selected
                  ? '更新项目'
                  : '导入并开始阅读'}
          </button>
        </fieldset>
      </form>
    </Modal>
  );
}
