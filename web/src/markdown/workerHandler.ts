import type { MarkdownChunk, MarkdownDocument, ParseRequest, ParseResponse } from './types';

interface ChunkStream {
  chunks: MarkdownChunk[];
  cursor: number;
}

export interface MarkdownWorkerHandler {
  (request: ParseRequest): void;
  readonly activeStreamCount: number;
}

export function createMarkdownWorkerHandler(
  send: (message: ParseResponse) => void,
  parse: (text: string) => MarkdownDocument,
): MarkdownWorkerHandler {
  const streams = new Map<number, ChunkStream>();

  const handle = (request: ParseRequest) => {
    const { requestId } = request;
    try {
      if (request.type === 'parse') {
        const parsed = parse(request.text);
        if (parsed.chunks.length > 0) {
          streams.set(requestId, { chunks: parsed.chunks, cursor: 0 });
        } else {
          streams.delete(requestId);
        }
        send({
          type: 'document',
          requestId,
          outline: parsed.outline,
          total: parsed.chunks.length,
        });
      } else if (request.type === 'next') {
        const stream = streams.get(requestId);
        if (stream && stream.cursor < stream.chunks.length) {
          const chunk = stream.chunks[stream.cursor++];
          if (stream.cursor >= stream.chunks.length) {
            streams.delete(requestId);
          }
          send({ type: 'chunk', requestId, chunk });
        }
      } else if (request.type === 'cancel') {
        streams.delete(requestId);
      }
    } catch {
      streams.delete(requestId);
      // Never put note text or parser diagnostics containing it into logs or UI.
      send({ type: 'error', requestId });
    }
  };

  Object.defineProperty(handle, 'activeStreamCount', {
    get: () => streams.size,
  });

  return handle as MarkdownWorkerHandler;
}
