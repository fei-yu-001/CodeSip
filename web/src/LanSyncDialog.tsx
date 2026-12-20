import { useMemo, useState } from 'react';
import { ArrowDownToLine, ArrowUpToLine, Link2, LoaderCircle, Unlink } from 'lucide-react';
import type { User } from '../../shared/types';
import type { LibraryListing } from './data/libraryCatalog';
import Modal from './Modal';
import './import-dialog.css';
import {
  LanClient,
  clearLanPairing,
  loadLanPairing,
  parseLanPairing,
  pullLanLibrary,
  pushLanChanges,
  saveLanPairing,
  type LanPairing,
} from './lanSync';

// Pair once over the same Wi-Fi, then pull the computer's folder or push notes
// back. Nothing leaves the local network and no server account is involved.
export default function LanSyncDialog({
  user,
  libraries,
  close,
  notify,
  onSynced,
}: {
  user: User;
  libraries: LibraryListing[];
  close: () => void;
  notify: (message: string) => void;
  onSynced?: () => void;
}) {
  const [text, setText] = useState('');
  const [pairing, setPairing] = useState<LanPairing | undefined>(loadLanPairing);
  const [status, setStatus] = useState('');
  const [progress, setProgress] = useState('');
  const [action, setAction] = useState<'connect' | 'pull' | 'push'>();
  const busy = !!action;
  const [error, setError] = useState('');
  const [libraryId, setLibraryId] = useState('');
  const candidates = useMemo(
    () => libraries.filter((library) => library.kind === 'notes' && library.localOnly),
    [libraries],
  );
  const target = candidates.find((library) => library.id === libraryId);

  const connect = async () => {
    setError('');
    setStatus('');
    setAction('connect');
    try {
      const parsed = pairing || parseLanPairing(text);
      if (!pairing) {
        saveLanPairing(parsed);
        setPairing(parsed);
        setText('');
      }
      const client = new LanClient(parsed);
      const info = await client.status();
      if (info.app !== 'codesip-lan' || info.version !== 1 ||
        (parsed.libraryId && parsed.libraryId !== info.libraryId)) {
        clearLanPairing();
        setPairing(undefined);
        throw new Error('配对的笔记库与电脑不一致，请重新配对');
      }
      setStatus(`已连接：${info.name || '电脑笔记库'} · ${info.files} 个文件`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法连接电脑');
    } finally {
      setAction(undefined);
    }
  };

  const run = async (task: 'pull' | 'push') => {
    if (!pairing || !target) return;
    setError('');
    setProgress('');
    setStatus('');
    setAction(task);
    try {
      const client = new LanClient(pairing);
      if (task === 'pull') {
        const result = await pullLanLibrary(user, target.id, client, (done, total) =>
          setProgress(`${done} / ${total}`),
        );
        notify(
          `已从电脑更新：新增 ${result.added}，修改 ${result.updated}，移除 ${result.removed}`,
        );
      } else {
        const result = await pushLanChanges(user, target.id, client);
        notify(
          `已推送更新：${result.annotations} 份批注、${result.edits} 份编辑版` +
            (result.branches.length ? `，${result.branches.length} 份生成分支文件` : ''),
        );
        if (result.branches.length)
          setStatus(`电脑上生成了分支：${result.branches.slice(0, 3).join('、')}`);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '局域网同步失败');
    } finally {
      onSynced?.();
      setAction(undefined);
      setProgress('');
    }
  };

  return (
    <Modal title="局域网同步" close={() => !busy && close()}>
      <div className="lan-sync">
        {pairing ? (
          <p className="form-hint">{pairing.name || '已配对电脑'} · {pairing.host}:{pairing.port}</p>
        ) : <label className="field">
          配对信息
          <textarea
            aria-label="配对信息"
            value={text}
            disabled={busy}
            rows={5}
            spellCheck={false}
            onChange={(event) => setText(event.target.value)}
            placeholder="粘贴同一 Wi-Fi 下 Obsidian 的局域网配对信息"
          />
        </label>}
        <div className="lan-sync-actions">
          <button
            type="button"
            className="button secondary"
            disabled={busy || (!pairing && !text.trim())}
            onClick={() => void connect()}
          >
            {action === 'connect' ? <LoaderCircle className="spin" size={16} /> : <Link2 size={16} />}
            {pairing ? '连接电脑' : '保存配对并连接电脑'}
          </button>
          {pairing && (
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              onClick={() => {
                clearLanPairing();
                setPairing(undefined);
                setLibraryId('');
                setError('');
                setText('');
                setStatus('');
                notify('已清除本机配对信息');
              }}
            >
              <Unlink size={16} />
              清除配对
            </button>
          )}
        </div>
        {status && <p className="form-hint">{status}</p>}
        {pairing && !candidates.length && (
          <p className="form-hint">还没有本机笔记库。请先导入离线包。</p>
        )}
        {pairing && candidates.length > 0 && (
          <>
            <label className="field">
              本机笔记库
              <select
                aria-label="本机笔记库"
                value={libraryId}
                disabled={busy}
                onChange={(event) => setLibraryId(event.target.value)}
              >
                <option value="">请选择本机笔记库</option>
                {candidates.map((library) => (
                  <option key={library.id} value={library.id}>
                    {library.name} · {library.fileCount} 个文件
                  </option>
                ))}
              </select>
            </label>
            <div className="lan-sync-actions lan-transfer">
              <button
                type="button"
                className="button primary"
                disabled={busy || !target}
                onClick={() => void run('pull')}
              >
                {action === 'pull' ? <LoaderCircle className="spin" size={16} /> : <ArrowDownToLine size={16} />}
                从电脑拉取
              </button>
              <button
                type="button"
                className="button secondary"
                disabled={busy || !target}
                onClick={() => void run('push')}
              >
                {action === 'push' ? <LoaderCircle className="spin" size={16} /> : <ArrowUpToLine size={16} />}
                推回批注与编辑版
              </button>
            </div>
            {progress && <p className="form-hint">已下载 {progress}</p>}
            <p className="form-hint">
              拉取会移除电脑目录中没有的本机文件，保留批注和编辑版。推送会更新电脑原文，双端都改过时另存分支。
            </p>
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </Modal>
  );
}
