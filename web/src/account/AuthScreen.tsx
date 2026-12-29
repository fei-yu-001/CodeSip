import { useRef, useState, type FormEvent } from 'react';
import { ArrowRight, LoaderCircle } from 'lucide-react';
import { PageMain } from '../../../shared/a11y/PageMain';
import { SkipLink } from '../../../shared/a11y/SkipLink';
import { useDocumentTitle } from '../../../shared/a11y/useDocumentTitle';
import Brand from '../Brand';
import type { Credentials } from './useAccountSession';

export default function AuthScreen({
  setup,
  login,
  notify,
  warning,
  cancel,
  serverUrl,
  serverReady,
  updateServerUrl,
  checkServer,
}: {
  setup: boolean;
  warning?: string;
  login: (credentials: Credentials) => Promise<void>;
  notify: (s: string) => void;
  cancel: () => void;
  serverUrl: string;
  serverReady: boolean;
  updateServerUrl: (value: string) => void;
  checkServer: (value: string) => Promise<boolean>;
}) {
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const submitting = useRef(false);
  useDocumentTitle(setup ? '创建账号 · CodeSip' : '登录 · CodeSip', 'CodeSip · 饭后溜溜码');
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    const data = new FormData(event.currentTarget);
    setBusy(true);
    try {
      await login({
        username: String(data.get('username') || ''),
        password: String(data.get('password') || ''),
        ...(setup ? { setupToken: String(data.get('setupToken') || '') } : {}),
      });
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) notify((e as Error).message);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };
  return (
    <>
      <SkipLink />
      <PageMain className="auth-page">
        <section className="auth-story">
          <img className="auth-image" src="/art/code-study.webp" alt="" fetchPriority="high" />
          <Brand />
        </section>
        <section className="auth-form-area">
          <div className="auth-card">
            <h1>{setup ? '创建账号' : '欢迎回来'}</h1>
          {warning && (
            <p role="alert" className="form-hint">
              {warning}
            </p>
          )}
          <label>
            同步服务器
            <input
              type="url"
              inputMode="url"
              autoComplete="url"
              value={serverUrl}
              onChange={(event) => updateServerUrl(event.target.value)}
              placeholder="https://your-server.example"
              required
            />
            <small>支持自建 CodeSip 服务。地址只保存在本机，需使用 HTTPS。</small>
          </label>
          <button
            type="button"
            className="button secondary wide"
            disabled={checking || busy || !serverUrl.trim()}
            onClick={async () => {
              setChecking(true);
              await checkServer(serverUrl);
              setChecking(false);
            }}
          >
            {checking ? '正在检查…' : serverReady ? '服务器已连接' : '检查服务器地址'}
          </button>
          {serverReady && <p className="form-hint" role="status">服务器已连接。</p>}
          <form onSubmit={submit}>
            <label>
              账号
              <input
                name="username"
                autoComplete="username"
                placeholder="你的账号或邮箱"
                required
                minLength={3}
                maxLength={64}
              />
            </label>
            <label>
              密码
              <input
                name="password"
                type="password"
                autoComplete={setup ? 'new-password' : 'current-password'}
                placeholder={setup ? '至少 10 位字符' : '输入密码'}
                required
                minLength={setup ? 10 : 1}
              />
            </label>
            {setup && (
              <label>
                首次设置密钥
                <input
                  name="setupToken"
                  type="password"
                  placeholder="部署时生成的设置密钥"
                  required
                  autoComplete="off"
                />
                <small>仅首次建立账号需要，由服务器管理员提供。</small>
              </label>
            )}
            <button className="button primary wide" disabled={busy || !serverReady}>
              {busy ? <LoaderCircle className="spin" size={18} /> : null}
              {serverReady ? (setup ? '创建账号' : '登录并同步') : '请先检查服务器'}
              <ArrowRight size={17} />
            </button>
          </form>
          <button type="button" className="button text" disabled={busy} onClick={cancel}>
            返回本机空间
          </button>
        </div>
      </section>
      </PageMain>
    </>
  );
}
