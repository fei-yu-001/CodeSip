import { useRef, useState, type FormEvent } from 'react';
import { ArrowRight, LoaderCircle } from 'lucide-react';
import Brand from '../Brand';
import HomeUpdate from '../HomeUpdate';
import type { Credentials } from './useAccountSession';

export default function AuthScreen({
  setup,
  login,
  notify,
  warning,
}: {
  setup: boolean;
  warning?: string;
  login: (credentials: Credentials) => Promise<void>;
  notify: (s: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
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
    <div className="auth-page">
      <section className="auth-story">
        <img className="auth-image" src="/art/code-study.webp" alt="" fetchPriority="high" />
        <Brand />
      </section>
      <section className="auth-form-area">
        <div className="auth-card">
          <h2>{setup ? '创建账号' : '欢迎回来'}</h2>
          {warning && (
            <p role="alert" className="form-hint">
              {warning}
            </p>
          )}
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
            <button className="button primary wide" disabled={busy}>
              {busy ? <LoaderCircle className="spin" size={18} /> : null}
              {setup ? '创建账号' : '进入 CodeSip'}
              <ArrowRight size={17} />
            </button>
          </form>
          <HomeUpdate />
        </div>
      </section>
    </div>
  );
}
