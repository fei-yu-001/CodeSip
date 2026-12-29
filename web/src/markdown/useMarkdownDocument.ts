import { useEffect, useRef, useState } from 'react';
import type { MarkdownChunk } from './types';
import type { OutlineItem } from '../readerState';
import markdownWorkerUrl from './markdown.worker.ts?worker&url';
import { MarkdownWorkerClient, type ParseHandle } from './workerClient';

interface Snapshot {
  text: string;
  chunks: MarkdownChunk[];
  outline: OutlineItem[];
  total: number | undefined;
  error: boolean;
}
const empty = (text: string): Snapshot => ({
  text,
  chunks: [],
  outline: [],
  total: text.length ? undefined : 0,
  error: false,
});

let sharedClient: MarkdownWorkerClient | null = null;
function getMarkdownWorkerClient(): MarkdownWorkerClient {
  if (!sharedClient) {
    sharedClient = new MarkdownWorkerClient({
      createWorker: () => new Worker(markdownWorkerUrl, { type: 'module' }),
    });
  }
  return sharedClient;
}

export function useMarkdownDocument(text: string) {
  const [snapshot, setSnapshot] = useState<Snapshot>(() => empty(text));
  const [attempt, setAttempt] = useState(0);
  const handleRef = useRef<ParseHandle | null>(null);
  const current = snapshot.text === text ? snapshot : empty(text);
  useEffect(() => {
    setSnapshot(empty(text));
    // Empty/source-only/local text views need no parser thread or module evaluation.
    if (!text.length) return;
    let active = true;
    const handle = getMarkdownWorkerClient().start(text, {
      onDocument(outline, total) {
        if (!active) return;
        setSnapshot({ text, chunks: [], outline, total, error: false });
      },
      onChunk(chunk) {
        if (!active) return;
        setSnapshot((state) => ({ ...state, chunks: [...state.chunks, chunk] }));
      },
      onError() {
        if (!active) return;
        setSnapshot((state) => ({ ...state, error: true }));
      },
    });
    handleRef.current = handle;
    return () => {
      active = false;
      handleRef.current = null;
      handle.cancel();
    };
  }, [text, attempt]);
  useEffect(() => {
    if (current.total !== undefined && current.chunks.length === current.total) {
      handleRef.current = null;
      return;
    }
    if (current.error || current.total === undefined) return;
    // Pull only after the previous React commit and a paint, so parsing cannot
    // flood the main thread with messages or starve touch/scroll input.
    let timer: ReturnType<typeof setTimeout>;
    const frame = requestAnimationFrame(() => {
      timer = setTimeout(() => handleRef.current?.requestNext(), 0);
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [text, current.error, current.total, current.chunks.length, attempt]);
  return {
    ...current,
    done: current.total !== undefined && current.chunks.length === current.total,
    retry: () => setAttempt((value) => value + 1),
  };
}
