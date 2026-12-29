import { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import { KeyRound, Lock, LockOpen, ShieldCheck } from 'lucide-react';
import CodeBlock from '../CodeBlock';
import { createShareSnapshot, decryptShareSnapshot, parseShareKey } from '../crypto';
import { navigate } from '../router';
import { useLiveAnnouncer } from '../../../shared/ui/LiveAnnouncer';

const SHARE_SNAPSHOT = `# 局域网同步协议笔记

这是一份**零知识只读快照**：正文在浏览器里用一次性密钥加密，密钥只存在于地址栏 \`#fragment\`，不会随请求发往服务器。

## 约束

- 只接受私有 IPv4（10/8、172.16/12、192.168/16）
- 配对令牌前缀 \`csl_\`，仅存本机
- 单次响应不超过 8 MB，超时 30 秒

\`\`\`ts
const allowed = (host: string) =>
  /^10\\./.test(host) || /^192\\.168\\./.test(host) || /^172\\.(1[6-9]|2\\d|3[01])\\./.test(host);
\`\`\`

> 批注回流为伴生双链，天然零冲突；编辑版按 \`baseHash\` 快进或另存分支。
`;

interface Props {
  token: string;
}

type State =
  | { status: 'loading' }
  | { status: 'locked'; demoKey: string }
  | { status: 'invalid'; demoKey: string }
  | { status: 'open'; text: string };

// Read-only snapshot page: the decryption key travels in the URL fragment and
// is never sent to the server. The prototype encrypts the snapshot in memory.
export default function Share({ token }: Props) {
  const { announce } = useLiveAnnouncer();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [hash, setHash] = useState(window.location.hash);
  const [snapshot, setSnapshot] = useState<{ blob: Uint8Array; key: string } | null>(null);

  useEffect(() => {
    const update = () => setHash(window.location.hash);
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void createShareSnapshot(SHARE_SNAPSHOT).then((created) => {
      if (!cancelled) setSnapshot(created);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!snapshot) return;
    let cancelled = false;
    const fragmentKey = parseShareKey(hash);
    if (!fragmentKey) {
      setState({ status: 'locked', demoKey: snapshot.key });
      return;
    }
    void (async () => {
      try {
        const text = await decryptShareSnapshot(fragmentKey, snapshot.blob);
        if (!cancelled) setState({ status: 'open', text });
      } catch {
        if (!cancelled) setState({ status: 'invalid', demoKey: snapshot.key });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [snapshot, hash]);

  useEffect(() => {
    if (state.status === 'loading') {
      announce('正在读取加密快照…', 'polite');
    } else if (state.status === 'open') {
      announce('已在浏览器内存中解密', 'polite');
    } else if (state.status === 'invalid') {
      announce('密钥无法解开快照', 'assertive');
    }
  }, [state.status, announce]);

  return (
    <main className="share-page paper">
      <header className="share-head">
        <span className="brand-mark">
          <img src="/icon.svg" width={22} height={22} alt="" />
        </span>
        <div className="share-head-copy">
          <strong>CodeSip · 零知识只读分享</strong>
          <span>
            <ShieldCheck size={12} /> 快照 {token} · 密钥仅存于 #fragment
          </span>
        </div>
      </header>

      {state.status === 'loading' && <p className="metric-hint">正在读取加密快照…</p>}

      {state.status === 'locked' && (
        <section className="share-locked">
          <span className="unlock-icon">
            <Lock size={20} />
          </span>
          <h2>缺少解密密钥</h2>
          <p className="page-sub">
            分享密钥在链接的 <code>#fragment</code> 里（形如 <code>#k=…</code>），不会发送到服务器。当前地址栏没有密钥，快照保持密文状态。
          </p>
          <button
            className="primary-button"
            onClick={() => {
              window.location.hash = `k=${state.demoKey}`;
            }}
          >
            <KeyRound size={15} />
            <span>填入演示密钥并解密</span>
          </button>
        </section>
      )}

      {state.status === 'invalid' && (
        <section className="share-locked">
          <span className="unlock-icon">
            <LockOpen size={20} />
          </span>
          <h2>密钥无法解开快照</h2>
          <p className="page-sub">地址栏的密钥片段与快照不匹配，密文保持不可读。</p>
          <button
            className="ghost-button"
            onClick={() => {
              window.location.hash = `k=${state.demoKey}`;
            }}
          >
            换用演示密钥
          </button>
        </section>
      )}

      {state.status === 'open' && (
        <>
          <p className="pill ok share-status">已在浏览器内存中解密</p>
          <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeHighlight]} components={{ pre: CodeBlock }}>
            {state.text}
          </ReactMarkdown>
        </>
      )}

      <p className="share-actions">
        <button className="ghost-button" onClick={() => navigate('/overview')}>
          打开工作台
        </button>
      </p>
    </main>
  );
}
