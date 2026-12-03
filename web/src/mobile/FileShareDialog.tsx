import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Modal from '../Modal';
import { useDismissibleLayer } from '../readerNavigation';
import { sessionSignal } from '../data/session';
import { shareDocument } from './nativeFiles';

export interface FileShareRequest {
  name: string;
  read: (signal: AbortSignal) => Promise<Blob>;
}
export default function FileShareDialog({
  request,
  close,
}: {
  request: FileShareRequest;
  close: () => void;
}) {
  const [blob, setBlob] = useState<Blob>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const lifetime = useRef(new AbortController());
  const sharing = useRef(false);
  useDismissibleLayer(true, () => {
    if (!busy) close();
  });
  useEffect(() => {
    const life = new AbortController();
    lifetime.current = life;
    setBlob(undefined);
    const signal = AbortSignal.any([life.signal, sessionSignal()]);
    void request
      .read(signal)
      .then((data) => {
        if (!signal.aborted) setBlob(data);
      })
      .catch((cause) => {
        if (!signal.aborted) setError(cause instanceof Error ? cause.message : '无法读取文件');
      });
    return () => life.abort();
  }, [request]);
  async function share(wechat: boolean) {
    if (!blob || sharing.current) return;
    sharing.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    const signal = AbortSignal.any([lifetime.current.signal, sessionSignal()]);
    try {
      const result = await shareDocument(request.name, blob, signal);
      signal.throwIfAborted();
      if (result === 'download')
        setNotice(wechat ? '文件已下载，请在微信中选择该文件发送。' : '文件已下载。');
      else close();
    } catch (cause) {
      if (!signal.aborted && !(cause instanceof DOMException && cause.name === 'AbortError'))
        setError(cause instanceof Error ? cause.message : '无法打开分享面板');
    } finally {
      sharing.current = false;
      if (!lifetime.current.signal.aborted) setBusy(false);
    }
  }
  return createPortal(
    <Modal title="分享原文件" close={() => !busy && close()}>
      <p style={{ overflowWrap: 'anywhere' }}>{request.name}</p>
      <p className="form-hint">
        微信分享：在系统面板中选择微信好友。浏览器不支持文件分享时，先下载再从微信发送。
      </p>
      {!blob && !error && <p role="status">正在准备文件…</p>}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <div className="modal-buttons">
        <button
          type="button"
          className="button primary"
          disabled={!blob || busy}
          onClick={() => void share(true)}
        >
          微信分享
        </button>
        <button
          type="button"
          className="button secondary"
          disabled={!blob || busy}
          onClick={() => void share(false)}
        >
          其他分享方式
        </button>
      </div>
    </Modal>,
    document.body,
  );
}
