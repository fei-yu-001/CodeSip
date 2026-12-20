import { useEffect, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import {
  BookOpen,
  Clock,
  FileText,
  Folder,
  KeyRound,
  ListTree,
  Lock,
  ShieldCheck,
  Unlock,
} from 'lucide-react';
import CodeBlock from '../CodeBlock';
import { DEMO_PASSPHRASE, loadDemoVault, type DemoVault } from '../demoVault';
import type { Vault } from '../vault';

interface Note {
  id: string;
  title: string;
  folder: string;
  updated: string;
  body: string;
}

interface Props {
  vault: Vault;
  unlocked: boolean;
  noteId: string | undefined;
  onSelectNote: (id: string) => void;
}

interface UnlockProps {
  disabled: boolean;
  busy: boolean;
  error: string;
  onUnlock: (passphrase: string) => void;
}

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
}

function UnlockScreen({ disabled, busy, error, onUnlock }: UnlockProps) {
  const [passphrase, setPassphrase] = useState('');
  return (
    <div className="unlock-layout">
      <section className="panel unlock-card">
        <span className="unlock-icon">
          <Lock size={22} />
        </span>
        <h2>解锁 Vault</h2>
        <p className="page-sub">
          主口令经 Argon2id 派生密钥，仅在内存中解封数据密钥；不写入 localStorage / IndexedDB，刷新或锁定即销毁。
        </p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            onUnlock(passphrase);
          }}
        >
          <label className="field-label" htmlFor="vault-passphrase">
            主口令
          </label>
          <div className="input-shell">
            <KeyRound size={15} />
            <input
              id="vault-passphrase"
              type="password"
              value={passphrase}
              onChange={(event) => setPassphrase(event.target.value)}
              placeholder={`输入主口令（演示口令：${DEMO_PASSPHRASE}）`}
              aria-label="主口令"
              disabled={disabled || busy}
            />
          </div>
          <button className="primary-button wide" type="submit" disabled={disabled || busy}>
            {busy ? '正在解封…' : '解锁并阅读'}
          </button>
        </form>
        {error && <p className="form-error">{error}</p>}
        <span className="metric-hint">15 分钟无操作自动锁定 · 锁定立即清零内存密钥</span>
      </section>
      <section className="panel unlock-aside">
        <span className="eyebrow">
          <span className="eyebrow-dot" />
          零知识阅读
        </span>
        <h3>密文块在浏览器里解封</h3>
        <ul className="feature-list">
          <li>
            <span className="feature-icon">
              <ShieldCheck size={15} />
            </span>
            <div>
              <strong>信封加密</strong>
              <span>主口令只封装 DEK，换口令无需重加密历史块。</span>
            </div>
          </li>
          <li>
            <span className="feature-icon">
              <Unlock size={15} />
            </span>
            <div>
              <strong>内存 Vault</strong>
              <span>明文与数据密钥只存在当前标签页内存。</span>
            </div>
          </li>
          <li>
            <span className="feature-icon">
              <BookOpen size={15} />
            </span>
            <div>
              <strong>素笺阅读</strong>
              <span>740px 黄金行宽，黑曜石代码块与防断字表格。</span>
            </div>
          </li>
        </ul>
      </section>
    </div>
  );
}

export default function Reader({ vault, unlocked, noteId, onSelectNote }: Props) {
  const [demo, setDemo] = useState<DemoVault | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void loadDemoVault().then((data) => {
      if (!cancelled) setDemo(data);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!unlocked || !demo) {
      setNotes([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const decoder = new TextDecoder();
        const opened: Note[] = [];
        for (const sealed of demo.notes) {
          const plain = await vault.decrypt(sealed.blob);
          const meta = JSON.parse(decoder.decode(plain)) as Omit<Note, 'id'>;
          opened.push({ id: sealed.id, ...meta });
        }
        if (!cancelled) setNotes(opened);
      } catch {
        if (!cancelled) setNotes([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [unlocked, demo, vault]);

  const unlock = async (passphrase: string) => {
    if (!demo) return;
    setBusy(true);
    setError('');
    const ok = await vault.unlock(demo.wrapped, passphrase);
    setBusy(false);
    if (!ok) setError('口令无法解开数据密钥');
  };

  if (!unlocked) {
    return (
      <div className="page">
        <header className="page-head">
          <div>
            <span className="eyebrow">
              <span className="eyebrow-dot" />
              数据面 · 加密阅读
            </span>
            <h1>阅读器</h1>
            <p className="page-sub">自部署模式下的轻量阅读入口，先解锁再读取密文块。</p>
          </div>
        </header>
        <UnlockScreen
          disabled={!demo}
          busy={busy}
          error={error}
          onUnlock={(passphrase) => void unlock(passphrase)}
        />
      </div>
    );
  }

  const active = notes.find((note) => note.id === noteId) ?? notes[0];
  const folders = notes.reduce<Record<string, Note[]>>((groups, note) => {
    (groups[note.folder] ??= []).push(note);
    return groups;
  }, {});
  const headings = active
    ? active.body
        .split('\n')
        .map((line) => /^(#{2,3})\s+(.+)$/.exec(line))
        .filter((match): match is RegExpExecArray => Boolean(match))
        .map((match) => ({
          level: match[1].length,
          text: match[2].replace(/[`*_]/g, ''),
          id: slugify(match[2]),
        }))
    : [];

  const heading =
    (Tag: 'h2' | 'h3') =>
    ({ children }: { children?: ReactNode }) => {
      const text = String(children ?? '');
      return <Tag id={slugify(text)}>{children}</Tag>;
    };

  return (
    <div className="page reader-layout">
      <aside className="panel tree">
        <header className="panel-head">
          <h2>
            <ListTree size={16} />
            目录
          </h2>
          <span className="metric-hint">{notes.length} 篇</span>
        </header>
        {notes.length === 0 && <p className="metric-hint">正在解密密文块…</p>}
        <div className="tree-groups">
          {Object.entries(folders).map(([folder, items]) => (
            <div key={folder} className="tree-group">
              <span className="tree-group-label">
                <Folder size={13} />
                {folder}
              </span>
              <ul className="tree-list">
                {items.map((note) => (
                  <li key={note.id}>
                    <button
                      className={`tree-item ${active && note.id === active.id ? 'active' : ''}`}
                      onClick={() => onSelectNote(note.id)}
                    >
                      <FileText size={15} />
                      <span className="tree-title">{note.title}</span>
                      <span className="tree-folder">{note.updated}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <p className="tree-note">
          原型：演示笔记在内存中加密为密文块，解锁后解密；块 ID 为单用户域 HMAC。
        </p>
      </aside>

      <section className="reader-main">
        {active ? (
          <>
            <header className="panel reader-head">
              <div>
                <span className="eyebrow">
                  <span className="eyebrow-dot" />
                  {active.folder}
                </span>
                <h1>{active.title}</h1>
                <p className="reader-meta">
                  <span>
                    <Clock size={13} />
                    更新于 {active.updated}
                  </span>
                  <span>
                    <ShieldCheck size={13} />
                    已在本机内存解密
                  </span>
                </p>
              </div>
              <button className="ghost-button" onClick={() => vault.lock()}>
                <Lock size={14} />
                <span>锁定</span>
              </button>
            </header>
            <article className="paper">
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                rehypePlugins={[rehypeHighlight]}
                components={{ pre: CodeBlock, h2: heading('h2'), h3: heading('h3') }}
              >
                {active.body}
              </ReactMarkdown>
            </article>
          </>
        ) : (
          <section className="panel unavailable">
            <h2>没有可显示的笔记</h2>
            <p>解锁后未能解密示例密文块，请重新锁定后再试。</p>
          </section>
        )}
      </section>

      {active && headings.length > 0 && (
        <aside className="toc">
          <span className="toc-label">大纲</span>
          <ul>
            {headings.map((item, index) => (
              <li key={`${item.id}-${index}`} className={`toc-level-${item.level}`}>
                <a href={`#${item.id}`}>{item.text}</a>
              </li>
            ))}
          </ul>
        </aside>
      )}
    </div>
  );
}
