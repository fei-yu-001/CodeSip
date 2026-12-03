import { useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { User } from '../../../shared/types';
import Modal from '../Modal';
import { useDismissibleLayer } from '../readerNavigation';

export default function AccountDialog({
  user,
  offline,
  close,
  logout,
  notify,
}: {
  user: User;
  offline: boolean;
  close: () => void;
  logout: () => Promise<void>;
  notify: (message: string) => void;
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
    <Modal title="当前账号" close={dismiss}>
      <div className="account-dialog-content">
        <div className="account-info-card">
          <div className="avatar-large">
            <img src="/qiqi-avatar.jpg" alt="七七头像" />
          </div>
          <div className="account-details">
            <strong className="account-username">{user.username}</strong>
            <span className="account-status">{offline ? '离线模式' : '已连接 CodeSip 服务'}</span>
          </div>
        </div>
        <button
          type="button"
          className="button secondary"
          disabled={busy}
          onClick={() => {
            close();
            window.dispatchEvent(new Event('codesip:check-update'));
          }}
        >
          <RefreshCw size={16} /> 检查应用更新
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
      </div>
    </Modal>
  );
}
