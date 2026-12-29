import { useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import { BookOpen, KeyRound, Lock, ShieldCheck, Unlock } from 'lucide-react';
import CodeBlock from '../CodeBlock';
import { DEMO_PASSPHRASE, type DemoVault } from '../demoVault';
import type { NoteBenchmark } from '../demo';
import type { Vault } from '../vault';
import { Tab, TabList, TabPanel, Tabs } from '../../../shared/ui';

export interface DecryptedNote {
  id: string;
  slug: string;
  title: string;
  folder: string;
  breadcrumb: string[];
  tags: string[];
  updated: string;
  benchmark?: NoteBenchmark;
  body: string;
}

interface Props {
  vault: Vault;
  demo: DemoVault | null;
  unlocked: boolean;
  notes: DecryptedNote[];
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
        <h2>解锁 E2EE 内存 Vault</h2>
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

export default function Reader({ vault, demo, unlocked, notes, noteId, onSelectNote }: Props) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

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
      <div className="page reader-unlock-page">
        <header className="page-head">
          <div>
            <span className="eyebrow">
              <span className="eyebrow-dot" />
              数据面 · 加密阅读库
            </span>
            <h1>阅读库</h1>
            <p className="page-sub">自部署模式下的轻量阅读入口，先解锁内存 Vault 再读取密文块。</p>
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

  const active =
    notes.find((note) => note.id === noteId || note.slug === noteId) ?? notes[0];

  const [leadBody, tailBody] = active
    ? (() => {
        const marker = '\n## ';
        const idx = active.body.indexOf(marker);
        if (idx === -1) return [active.body, ''];
        return [active.body.slice(0, idx), active.body.slice(idx + 1)];
      })()
    : ['', ''];

  const heading =
    (Tag: 'h2' | 'h3') =>
    ({ children }: { children?: ReactNode }) => {
      const text = String(children ?? '');
      return <Tag id={slugify(text)}>{children}</Tag>;
    };

  if (!active) {
    return (
      <div className="page">
        <section className="panel unavailable">
          <h2>正在解密密文块…</h2>
          <p>若长时间未显示，请重新锁定后再试。</p>
        </section>
      </div>
    );
  }

  return (
    <div className="reader-document">
      <Tabs
        value={active.id}
        onValueChange={(id) => {
          const target = notes.find((note) => note.id === id);
          if (target) onSelectNote(target.slug);
        }}
      >
        <TabList className="reader-mobile-tabs" aria-label="笔记切换">
          {notes.map((note) => (
            <Tab
              key={note.id}
              value={note.id}
              className={`reader-tab ${note.id === active.id ? 'active' : ''}`}
            >
              {note.title}
            </Tab>
          ))}
        </TabList>

        <TabPanel value={active.id}>
          <header className="article-head">
            <nav className="article-breadcrumb" aria-label="知识库路径">
              {active.breadcrumb.map((part, index) => (
                <span key={`${part}-${index}`} className="article-crumb-seg">
                  {index > 0 && <span className="article-crumb-sep">/</span>}
                  <span>{part}</span>
                </span>
              ))}
            </nav>

            <h1 className="article-title">{active.title}</h1>

            <div className="article-meta-bar">
              <div className="article-tags">
                {active.tags.map((tag) => (
                  <span key={tag} className="tag-pill">
                    {tag}
                  </span>
                ))}
              </div>
              <span className="article-updated">更新时间: {active.updated}</span>
            </div>
          </header>

          <article className="article-prose">
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              rehypePlugins={[rehypeHighlight]}
              components={{ pre: CodeBlock, h2: heading('h2'), h3: heading('h3') }}
            >
              {leadBody}
            </ReactMarkdown>
          </article>

          {active.benchmark && (
            <section className="benchmark-bar" aria-label="量化指标对比">
              <span className="benchmark-left">{active.benchmark.baseline}</span>
              <span className="benchmark-vs">vs</span>
              <span className="benchmark-right">{active.benchmark.optimized}</span>
            </section>
          )}

          {tailBody && (
            <article className="article-prose article-prose-tail">
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                rehypePlugins={[rehypeHighlight]}
                components={{ pre: CodeBlock, h2: heading('h2'), h3: heading('h3') }}
              >
                {tailBody}
              </ReactMarkdown>
            </article>
          )}
        </TabPanel>
      </Tabs>
    </div>
  );
}
