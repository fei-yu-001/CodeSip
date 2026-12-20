import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import { LoaderCircle, UploadCloud } from 'lucide-react';
import type { Manifest, User } from '../../shared/types';
import type { LibraryListing } from './data/libraryCatalog';
import { cached } from './data/localCache';
import { manifestKey } from './data/libraryRepository';
import { commitLocalImport, localImportConflicts, mirrorRemovals, prepareLocalImport, type LocalImportPlan } from './localImport';
import { formatBytes } from './format';
import Modal from './Modal';
import './import-dialog.css';

export default function LocalImportDialog({
  user,
  kind,
  libraries,
  target: initialTarget,
  directory: initialDirectory,
  file: initialFile,
  close,
  imported,
}: {
  user: User;
  kind: 'code' | 'notes';
  libraries: LibraryListing[];
  target?: string;
  directory?: string;
  file?: File;
  close: () => void;
  imported: (result: { library: Manifest['library']; imported: number; skipped: number; firstPath?: string }) => void;
}) {
  const [file, setFile] = useState<File | undefined>(initialFile);
  const [target, setTarget] = useState(initialTarget || 'new');
  const [name, setName] = useState('');
  const [directory, setDirectory] = useState(initialDirectory || '');
  const [plan, setPlan] = useState<LocalImportPlan>();
  const [manifest, setManifest] = useState<Manifest>();
  const [conflicts, setConflicts] = useState<string[]>([]);
  const [policy, setPolicy] = useState<'ask' | 'skip' | 'overwrite'>('ask');
  const [mirror, setMirror] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const candidates = useMemo(() => libraries.filter((item) => item.kind === kind), [libraries, kind]);
  const displayName = name.trim() || plan?.name || file?.name.replace(/\.(zip|md|mdown|markdown|markdn|txt)$/i, '') || '';
  const selected = target === 'auto'
    ? candidates.find((item) => item.name === displayName)
    : candidates.find((item) => item.id === target);

  useEffect(() => {
    let active = true;
    setManifest(undefined);
    setConflicts([]);
    if (!selected) return () => { active = false; };
    void cached<Manifest>(manifestKey(user, selected.id)).then((value) => {
      if (!active) return;
      if (!value || value.library.id !== selected.id) setError('无法读取本机项目目录');
      else setManifest(value);
    }).catch(() => active && setError('无法读取本机项目目录'));
    return () => { active = false; };
  }, [selected?.id, user]);

  useEffect(() => {
    let active = true;
    if (!file) return;
    setBusy(true);
    setPlan(undefined);
    setConflicts([]);
    setPolicy('ask');
    setError('');
    const limit = /\.zip$/i.test(file.name) ? 24 : 2;
    if (file.size > limit * 1024 * 1024) {
      setError(/\.zip$/i.test(file.name) ? 'ZIP 不得超过 24 MB' : '文本文件不得超过 2 MB');
      setBusy(false);
      return () => { active = false; };
    }
    void (async () => {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const prepared = await prepareLocalImport(file.name, bytes, kind, directory, !!selected);
        if (!active) return;
        if (selected && !manifest) return;
        const mirrorPackage = !!prepared.package && !!selected;
        setConflicts(localImportConflicts(prepared, selected ? manifest : undefined, mirrorPackage));
        setMirror(mirrorPackage);
        setPlan(prepared);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : '无法读取这份文件');
      } finally {
        if (active) setBusy(false);
      }
    })();
    return () => { active = false; };
  }, [file, directory, kind, selected?.id, manifest?.library.revision]);

  function choose(event: ChangeEvent<HTMLInputElement>) {
    setFile(event.target.files?.[0]);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!plan || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await commitLocalImport(user, { ...plan, name: displayName || plan.name }, {
        libraryId: selected?.id,
        expectedRevision: selected ? manifest?.library.revision : undefined,
        conflicts: mirror ? 'overwrite' : policy,
        mirror,
      });
      imported(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '本机导入失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={kind === 'code' ? '导入本机代码项目' : '导入本机笔记'} close={() => !busy && close()} scrimClassName="local-import-scrim">
      <form onSubmit={submit} className="import-dialog">
        <fieldset disabled={busy}>
          <label className="field">
            导入到
            <select aria-label="导入目标" value={target} onChange={(event) => { setTarget(event.target.value); setManifest(undefined); }}>
              <option value="new">新建本机资料库</option>
              {candidates.map((library) => <option key={library.id} value={library.id}>{library.name} · {library.fileCount} 个文件</option>)}
            </select>
          </label>
          <label className="field">
            名称
            <input value={name} onChange={(event) => setName(event.target.value)} placeholder={plan?.name || '从文件名读取'} maxLength={100} />
          </label>
          <label className="field">
            导入文件夹
            <input aria-label="导入文件夹" value={directory} onChange={(event) => setDirectory(event.target.value)} maxLength={700} placeholder="根目录，或输入如 学习/英语" />
            <span className="form-hint">ZIP 内目录结构会保留；文件只保存在本机。</span>
          </label>
          <label className="dropzone">
            <UploadCloud size={30} />
            <strong>{file ? file.name : '选择文档 / 源码 / ZIP 文件'}</strong>
            <span>{file ? formatBytes(file.size) : 'ZIP 最大 24 MB；文本最大 2 MB'}</span>
            <input aria-label="选择 ZIP 文件或文档" type="file" accept=".md,.mdown,.markdown,.markdn,.txt,.log,.csv,.json,.jsonc,.yaml,.yml,.toml,.xml,.html,.css,.scss,.js,.jsx,.ts,.tsx,.mjs,.cjs,.py,.rs,.go,.java,.kt,.c,.h,.cpp,.hpp,.cs,.swift,.sql,.sh,.ets,.zip,text/plain,application/zip" onChange={choose} />
          </label>
          {plan && <p className="form-hint">已验证 {plan.files.length} 个文件 · 解压后 {formatBytes(plan.files.reduce((sum, item) => sum + item.entry.size, 0))}</p>}
          {plan?.package && (
            <p className="form-hint">
              CodeSip 离线包 · 笔记库「{plan.package.name}」
            </p>
          )}
          {plan?.package && selected && (
            <label className="field">
              更新方式
              <select aria-label="更新方式" value={mirror ? 'mirror' : 'merge'} onChange={(event) => setMirror(event.target.value === 'mirror')}>
                <option value="mirror">镜像同步（删除包中已不存在的文件）</option>
                <option value="merge">仅更新包内文件</option>
              </select>
              {mirror && manifest && (
                <span className="form-hint">
                  将从{plan.directory ? '「' + plan.directory + '」' : '全库'}移除 {mirrorRemovals(plan, manifest).length} 个文件。保留批注和我的编辑版。
                </span>
              )}
            </label>
          )}
          {conflicts.length > 0 && !mirror && <section className="import-conflicts" aria-label="同名文件预览">
            <p>有 {conflicts.length} 个同名文件。覆盖只修改本机副本。</p>
            <ul>{conflicts.slice(0, 80).map((path) => <li key={path}>{path}</li>)}</ul>
            <label className="field">同名文件<select aria-label="同名文件处理" value={policy} onChange={(event) => setPolicy(event.target.value as typeof policy)}><option value="ask">请选择处理方式</option><option value="skip">跳过同名文件</option><option value="overwrite">覆盖本机副本</option></select></label>
          </section>}
          <p className="form-hint">ZIP 内单文件最大 8 MB，资料库最多 64 MB、4000 个文件。跳过配置、依赖和 .git 目录。</p>
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <button className="button primary wide" disabled={!plan || busy || (!mirror && conflicts.length > 0 && policy === 'ask')}>
          {busy ? <LoaderCircle className="spin" size={17} /> : <UploadCloud size={17} />}
          {busy ? '正在保存到本机…' : mirror ? '镜像更新本机库' : selected ? '更新本机项目' : '导入并开始阅读'}
        </button>
      </form>
    </Modal>
  );
}
