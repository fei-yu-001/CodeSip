import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, LoaderCircle } from 'lucide-react';
import Brand from '../Brand';
import type { Credentials } from './useAccountSession';
import { FormField } from '../../../shared/ui/FormField';
import { useLiveAnnouncer } from '../../../shared/ui/LiveAnnouncer';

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
  const { announce } = useLiveAnnouncer();
  const passwordFieldId = useId();
  const authErrorId = `${passwordFieldId}-error`;
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [authError, setAuthError] = useState('');
  const submitting = useRef(false);
  const announcedServerReady = useRef(false);

  useEffect(() => {
    if (serverReady && !announcedServerReady.current) {
      announce('服务器已连接。', 'polite');
    }
    announcedServerReady.current = serverReady;
  }, [serverReady, announce]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setAuthError('');
    try {
      await login({
        username: String(data.get('username') || ''),
        password: String(data.get('password') || ''),
        ...(setup ? { setupToken: String(data.get('setupToken') || '') } : {}),
      });
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) {
        const message = (e as Error).message || '登录失败，请重试';
        setAuthError(`登录失败：${message}`);
        notify(message);
      }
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
          <FormField
            label="同步服务器"
            className="field"
            hint="支持自建 CodeSip 服务。地址只保存在本机，需使用 HTTPS。"
            error={warning}
          >
            {(controlProps) => (
              <input
                {...controlProps}
                type="url"
                inputMode="url"
                autoComplete="url"
                value={serverUrl}
                onChange={(event) => updateServerUrl(event.target.value)}
                placeholder="https://your-server.example"
                required
              />
            )}
          </FormField>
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
          {serverReady && <p className="form-hint">服务器已连接。</p>}
          <form onSubmit={submit}>
            <FormField label="账号" className="field">
              {(controlProps) => (
                <input
                  {...controlProps}
                  name="username"
                  autoComplete="username"
                  placeholder="你的账号或邮箱"
                  required
                  minLength={3}
                  maxLength={64}
                  aria-invalid={authError ? true : undefined}
                  aria-describedby={authError ? authErrorId : controlProps['aria-describedby']}
                  onChange={() => {
                    if (authError) setAuthError('');
                  }}
                />
              )}
            </FormField>
            <FormField id={passwordFieldId} label="密码" className="field" error={authError}>
              {(controlProps) => (
                <input
                  {...controlProps}
                  name="password"
                  type="password"
                  autoComplete={setup ? 'new-password' : 'current-password'}
                  placeholder={setup ? '至少 10 位字符' : '输入密码'}
                  required
                  minLength={setup ? 10 : 1}
                  onChange={() => {
                    if (authError) setAuthError('');
                  }}
                />
              )}
            </FormField>
            {setup && (
              <FormField
                label="首次设置密钥"
                className="field"
                hint="仅首次建立账号需要，由服务器管理员提供。"
              >
                {(controlProps) => (
                  <input
                    {...controlProps}
                    name="setupToken"
                    type="password"
                    placeholder="部署时生成的设置密钥"
                    required
                    autoComplete="off"
                    onChange={() => {
                      if (authError) setAuthError('');
                    }}
                  />
                )}
              </FormField>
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
    </div>
  );
}
