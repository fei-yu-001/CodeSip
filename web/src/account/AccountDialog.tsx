import { useRef, useState } from 'react';
import { Cloud, HardDrive, UserRound } from 'lucide-react';
import type { User } from '../../../shared/types';
import Modal from '../Modal';
import { useDismissibleLayer } from '../readerNavigation';

export default function AccountDialog({
  user,
  offline,
  close,
  logout,
  notify,
  localOnly = false,
  connectCloud,
}: {
  user: User;
  offline: boolean;
  close: () => void;
  logout: () => Promise<void>;
  notify: (message: string) => void;
  localOnly?: boolean;
  connectCloud?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const dismiss = () => {
    if (!submitting.current) close();
  };
  useDismissibleLayer(true, dismiss);
  const leave = async () => {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    try {
      await logout();
      close();
    } catch (error) {
      notify((error as Error).message || '退出失败，请重试');
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };
  return (
    <Modal title={localOnly ? '同步与连接' : '当前账号'} ariaLabel="当前账号" close={dismiss}>
      <div className="account-dialog-content">
        <div className="account-info-card">
          <div className="avatar-large">
            {localOnly ? <HardDrive size={20} aria-hidden="true" /> : <UserRound size={20} aria-hidden="true" />}
          </div>
          <div className="account-details">
            <div className="account-heading-row">
              <strong className="account-username">{localOnly ? '本机空间' : user.username}</strong>
              {localOnly && (
                <span className="account-badge">
                  <span className="account-badge-dot" aria-hidden="true" />
                  离线可用
                </span>
              )}
            </div>
            <span className="account-status">
              {localOnly ? '资料仅保存在此设备，无需登录' : offline ? '离线模式' : '已连接同步服务器'}
            </span>
          </div>
        </div>
        {localOnly ? (
          <>
            <p className="account-local-note">如需多设备同步，可连接你的自建 CodeSip 服务器。</p>
            <div className="account-local-actions">
              <button
                type="button"
                className="button primary wide account-connect-btn"
                onClick={() => {
                  close();
                  connectCloud?.();
                }}
              >
                <Cloud size={16} aria-hidden="true" />
                <span>连接同步服务器</span>
              </button>
            </div>
          </>
        ) : (
          <>
        <button
          type="button"
          className="button secondary"
          disabled={busy}
          onClick={() => {
            close();
            window.dispatchEvent(new Event('codesip:check-update'));
          }}
        >
          检查应用更新
        </button>
        <p className="form-hint">本机离线副本和未同步草稿会清除，已同步内容保留。</p>
        <div className="modal-buttons">
          <button type="button" className="button secondary" disabled={busy} onClick={close}>
            取消
          </button>
          <button
            type="button"
            className="button danger-fill"
            disabled={busy}
            onClick={() => void leave()}
          >
            {busy ? '正在退出…' : '退出登录'}
          </button>
        </div>
          </>
        )}
      </div>
    </Modal>
  );
}
