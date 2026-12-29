import type { MarkdownChunk, ParseRequest, ParseResponse } from './types';
import type { OutlineItem } from '../readerState';

export const DEFAULT_IDLE_TIMEOUT_MS = 60_000;

export interface MarkdownWorkerLike {
  onmessage: ((event: MessageEvent<ParseResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror?: ((event: MessageEvent) => void) | null;
  postMessage(message: ParseRequest): void;
  terminate(): void;
}

export interface ParseCallbacks {
  onDocument(outline: OutlineItem[], total: number): void;
  onChunk(chunk: MarkdownChunk): void;
  onError(): void;
}

export interface ParseHandle {
  readonly requestId: number;
  requestNext(): void;
  cancel(): void;
}

export interface MarkdownWorkerClientOptions {
  createWorker: () => MarkdownWorkerLike;
  idleTimeoutMs?: number;
  setTimeoutFn?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeoutFn?: (timer: ReturnType<typeof setTimeout>) => void;
}

interface ActiveRequest {
  callbacks: ParseCallbacks;
  total: number | undefined;
  received: number;
}

const NOOP_HANDLE: ParseHandle = {
  requestId: 0,
  requestNext() {},
  cancel() {},
};

export class MarkdownWorkerClient {
  private readonly createWorker: () => MarkdownWorkerLike;
  private readonly idleTimeoutMs: number;
  private readonly setTimeoutFn: (
    callback: () => void,
    ms: number,
  ) => ReturnType<typeof setTimeout>;
  private readonly clearTimeoutFn: (timer: ReturnType<typeof setTimeout>) => void;

  private worker: MarkdownWorkerLike | null = null;
  private nextRequestId = 0;
  private readonly activeRequests = new Map<number, ActiveRequest>();
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: MarkdownWorkerClientOptions) {
    this.createWorker = options.createWorker;
    this.idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
    this.setTimeoutFn = options.setTimeoutFn ?? ((cb, ms) => globalThis.setTimeout(cb, ms));
    this.clearTimeoutFn = options.clearTimeoutFn ?? ((timer) => globalThis.clearTimeout(timer));
  }

  get hasWorker(): boolean {
    return this.worker !== null;
  }

  get activeCount(): number {
    return this.activeRequests.size;
  }

  start(text: string, callbacks: ParseCallbacks): ParseHandle {
    this.clearIdleTimer();

    if (!this.worker) {
      let created: MarkdownWorkerLike;
      try {
        created = this.createWorker();
      } catch {
        callbacks.onError();
        return NOOP_HANDLE;
      }
      this.worker = created;
      this.attachWorker(created);
    }

    const requestId = ++this.nextRequestId;
    this.activeRequests.set(requestId, {
      callbacks,
      total: undefined,
      received: 0,
    });

    try {
      this.worker.postMessage({ type: 'parse', requestId, text });
    } catch {
      this.handleWorkerFailure();
      return NOOP_HANDLE;
    }

    return {
      requestId,
      requestNext: () => {
        if (!this.activeRequests.has(requestId) || !this.worker) return;
        try {
          this.worker.postMessage({ type: 'next', requestId });
        } catch {
          this.handleWorkerFailure();
        }
      },
      cancel: () => {
        if (!this.activeRequests.delete(requestId)) return;
        if (this.worker) {
          try {
            this.worker.postMessage({ type: 'cancel', requestId });
          } catch {
            this.handleWorkerFailure();
            return;
          }
        }
        this.maybeScheduleIdle();
      },
    };
  }

  dispose(): void {
    this.activeRequests.clear();
    this.terminateWorker();
  }

  private attachWorker(worker: MarkdownWorkerLike): void {
    worker.onmessage = (event: MessageEvent<ParseResponse>) => {
      if (worker !== this.worker) return;
      const data = event.data;
      const entry = this.activeRequests.get(data.requestId);
      if (!entry) return;

      if (data.type === 'document') {
        entry.total = data.total;
        if (data.total === 0) {
          this.activeRequests.delete(data.requestId);
        }
        entry.callbacks.onDocument(data.outline, data.total);
        if (data.total === 0) {
          this.maybeScheduleIdle();
        }
      } else if (data.type === 'chunk') {
        entry.received += 1;
        const done = entry.total !== undefined && entry.received >= entry.total;
        if (done) {
          this.activeRequests.delete(data.requestId);
        }
        entry.callbacks.onChunk(data.chunk);
        if (done) {
          this.maybeScheduleIdle();
        }
      } else {
        this.activeRequests.delete(data.requestId);
        entry.callbacks.onError();
        this.maybeScheduleIdle();
      }
    };

    worker.onerror = (event: Event) => {
      event.preventDefault?.();
      if (worker !== this.worker) return;
      this.handleWorkerFailure();
    };

    worker.onmessageerror = () => {
      if (worker !== this.worker) return;
      this.handleWorkerFailure();
    };
  }

  private handleWorkerFailure(): void {
    const failed = Array.from(this.activeRequests.values());
    this.activeRequests.clear();
    this.terminateWorker();
    for (const entry of failed) {
      entry.callbacks.onError();
    }
  }

  private maybeScheduleIdle(): void {
    if (!this.worker || this.activeRequests.size > 0 || this.idleTimer !== null) return;
    this.idleTimer = this.setTimeoutFn(() => {
      this.idleTimer = null;
      if (this.activeRequests.size === 0) {
        this.terminateWorker();
      }
    }, this.idleTimeoutMs);
  }

  private clearIdleTimer(): void {
    if (this.idleTimer !== null) {
      this.clearTimeoutFn(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private terminateWorker(): void {
    this.clearIdleTimer();
    const worker = this.worker;
    this.worker = null;
    if (!worker) return;
    worker.onmessage = null;
    worker.onerror = null;
    worker.onmessageerror = null;
    worker.terminate();
  }
}
