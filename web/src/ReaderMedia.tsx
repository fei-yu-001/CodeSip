import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { FileEntry, User } from '../../shared/types';
import { fileBlob } from './data/libraryRepository';
import { isAppActive, onAppActivity } from './appActivity';
import { readerMediaType } from './mediaFiles';
import './reader-media.css';

export const ReaderActiveContext = createContext<boolean>(true);

export default function ReaderMedia({
  user,
  libraryId,
  file,
  active,
  offline = false,
}: {
  user: User;
  libraryId: string;
  file?: FileEntry;
  active?: boolean;
  offline?: boolean;
}) {
  const contextActive = useContext(ReaderActiveContext);
  const isActive = active ?? contextActive;
  const media = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const request = useRef<AbortController | null>(null);
  const objectUrl = useRef('');
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [speed, setSpeed] = useState('1');
  const type = file && readerMediaType(file.path);
  const video = type?.startsWith('video/');
  useEffect(() => {
    setUrl('');
    setLoading(false);
    setError('');
    setSpeed('1');
    return () => {
      request.current?.abort();
      media.current?.pause();
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
      objectUrl.current = '';
    };
  }, [user.id, libraryId, file?.path, file?.hash]);
  useEffect(() => {
    const pause = () => {
      if (!isActive || !isAppActive()) media.current?.pause();
    };
    pause();
    const off = onAppActivity(pause);
    const leave = () => media.current?.pause();
    window.addEventListener('pagehide', leave);
    return () => {
      off();
      window.removeEventListener('pagehide', leave);
    };
  }, [isActive, url]);
  const load = async () => {
    if (!file || !type || loading) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError('');
    try {
      const blob = await fileBlob(user, libraryId, file, !offline, controller.signal);
      if (controller.signal.aborted) return;
      const next = URL.createObjectURL(new Blob([blob], { type }));
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
      objectUrl.current = next;
      setUrl(next);
    } catch (cause) {
      if (!controller.signal.aborted)
        setError(cause instanceof Error ? cause.message : '媒体加载失败，请重试');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  };
  if (!file || !type)
    return (
      <span className="reader-media-unavailable">媒体不可用，请把视频或音频一并导入当前项目</span>
    );
  const label = video ? '视频' : '音频';
  const name = file.path.split('/').at(-1)!;
  const attributes = {
    src: url,
    controls: true,
    preload: 'metadata',
    'aria-label': name,
    onPlay: () => {
      if (!isActive || !isAppActive()) {
        media.current?.pause();
        return;
      }
      // Play only one lesson at a time, including media in other documents.
      document
        .querySelectorAll<HTMLMediaElement>('.reader-media video, .reader-media audio')
        .forEach((other) => {
          if (other !== media.current) other.pause();
        });
    },
    onError: () => setError('这个媒体无法播放，请使用 MP4（H.264 / AAC）或 MP3 文件'),
  };
  return (
    <span
      className={`reader-media ${video ? 'reader-media-video' : 'reader-media-audio'}`}
      role="group"
      aria-label={`${label}：${name}`}
    >
      <span className="reader-media-title">{name}</span>
      {!url ? (
        <button className="button reader-media-load" disabled={loading} onClick={() => void load()}>
          {loading ? `正在加载${label}…` : `加载${label}`}{' '}
          <small>{(file.size / 1024 / 1024).toFixed(1)} MB</small>
        </button>
      ) : (
        <>
          {video ? (
            <video
              {...attributes}
              playsInline
              ref={(node) => {
                media.current = node;
              }}
            />
          ) : (
            <audio
              {...attributes}
              ref={(node) => {
                media.current = node;
              }}
            />
          )}
          <label className="reader-media-speed">
            播放速度{' '}
            <select
              aria-label={`${name}播放速度`}
              value={speed}
              onChange={(event) => {
                setSpeed(event.target.value);
                if (media.current) media.current.playbackRate = Number(event.target.value);
              }}
            >
              {['0.75', '1', '1.25', '1.5', '2'].map((value) => (
                <option key={value} value={value}>
                  {value}×
                </option>
              ))}
            </select>
          </label>
        </>
      )}
      {error && (
        <span role="alert" className="reader-media-error">
          {error}
          {!url && <button onClick={() => void load()}>重试</button>}
        </span>
      )}
    </span>
  );
}
