import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'http';
import { timingSafeEqual, createHash } from 'crypto';
import { cleanLocalPath, excludedLocalPath, isPrivateHost, MAX_LOCAL_FILES } from '../../shared/obsidianSync';

// Plain Node HTTP so the same code runs inside Obsidian and in tests. Every
// route requires the paired bearer token; the caller supplies vault access.
export interface LanFile {
  path: string;
  hash: string;
  size: number;
}
export interface LanAnnotation {
  line: number;
  snippet: string;
  note: string;
  updatedAt?: number;
}
export interface LanHandlers {
  fileCount(): Promise<number> | number;
  manifest(): Promise<LanFile[]>;
  allowsNote(path: string): boolean;
  readFile(path: string): Promise<Uint8Array | null>;
  writeAnnotations(files: { path: string; notes: LanAnnotation[] }[]): Promise<number>;
  applyEdit(input: {
    path: string;
    baseHash: string;
    content: string;
  }): Promise<{ mode: 'fast-forward' | 'branch'; path: string }>;
}
export interface LanIdentity {
  pairingId: string;
  token: string;
  name: string;
  libraryId: string;
}
const MAX_BODY = 8 * 1024 * 1024;
const MAX_NOTES = 4000;
function safePath(path: string): boolean {
  try {
    return typeof path === 'string' && cleanLocalPath(path) === path && !excludedLocalPath(path);
  } catch {
    return false;
  }
}

function hashOf(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export class LanServer {
  private server: Server | undefined;
  private port = 0;
  private host = '';
  private snapshot = new Map<string, LanFile>();
  private writes: Promise<void> = Promise.resolve();
  constructor(
    private readonly identity: LanIdentity,
    private readonly handlers: LanHandlers,
  ) {}
  get info() {
    return { host: this.host, port: this.port, pairingId: this.identity.pairingId, name: this.identity.name };
  }
  async start(port: number, host: string): Promise<number> {
    await this.stop();
    if (!isPrivateHost(host)) throw new Error('请选择局域网 IPv4 地址');
    if (!Number.isInteger(port) || (port !== 0 && (port < 1024 || port > 65535)))
      throw new Error('端口应为 1024 至 65535');
    const server = createServer((request, response) => {
      void this.route(request, response).catch(() => this.send(response, 500, { error: '服务异常' }));
    });
    server.requestTimeout = 30000;
    server.headersTimeout = 10000;
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => resolve());
    });
    this.server = server;
    this.host = host;
    const address = server.address();
    this.port = typeof address === 'object' && address ? address.port : port;
    return this.port;
  }
  async stop(): Promise<void> {
    const server = this.server;
    this.server = undefined;
    this.snapshot.clear();
    if (!server) return;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  private allowed(request: IncomingMessage): boolean {
    const header = String(request.headers.authorization || '');
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    const expected = this.identity.token;
    if (!token || Buffer.byteLength(token) !== Buffer.byteLength(expected)) return false;
    return timingSafeEqual(Buffer.from(token), Buffer.from(expected));
  }
  // A retry can arrive while the first request is still creating its branch.
  private enqueueWrite<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.writes.then(operation);
    this.writes = result.then(() => {}, () => {});
    return result;
  }
  private send(response: ServerResponse, status: number, body: unknown): void {
    const text = JSON.stringify(body);
    response.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(text),
      'cache-control': 'no-store',
      'access-control-allow-origin': 'https://codesip-local.invalid',
      'access-control-allow-headers': 'authorization, content-type',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
    });
    response.end(text);
  }
  private binary(
    response: ServerResponse,
    bytes: Uint8Array,
    hash: string,
    contentType: string,
  ): void {
    response.writeHead(200, {
      'content-type': contentType,
      'content-length': bytes.byteLength,
      'x-codesip-hash': hash,
      'cache-control': 'no-store',
      'access-control-allow-origin': 'https://codesip-local.invalid',
      'access-control-expose-headers': 'x-codesip-hash',
    });
    response.end(Buffer.from(bytes));
  }
  private async body(request: IncomingMessage): Promise<unknown> {
    const declared = Number(request.headers['content-length'] || 0);
    if (declared > MAX_BODY) throw new Error('too-large');
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of request) {
      total += (chunk as Buffer).length;
      if (total > MAX_BODY) throw new Error('too-large');
      chunks.push(chunk as Buffer);
    }
    if (!total) throw new Error('empty');
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }
  private async route(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url || '/', 'http://lan.invalid');
    if (request.method === 'OPTIONS') {
      response.writeHead(204, {
        'access-control-allow-origin': 'https://codesip-local.invalid',
        'access-control-allow-headers': 'authorization, content-type',
        'access-control-allow-methods': 'GET, POST, OPTIONS',
        'access-control-max-age': '600',
      });
      response.end();
      return;
    }
    if (!this.allowed(request)) {
      this.send(response, 401, { error: '配对信息无效' });
      return;
    }
    if (request.method === 'GET' && url.pathname === '/status') {
      const files = await this.handlers.fileCount();
      this.send(response, 200, {
        app: 'codesip-lan',
        version: 1,
        name: this.identity.name,
        libraryId: this.identity.libraryId,
        files,
      });
      return;
    }
    if (request.method === 'GET' && url.pathname === '/manifest') {
      const files = await this.handlers.manifest();
      if (files.length > MAX_LOCAL_FILES) return this.send(response, 500, { error: '文件数量超限' });
      this.snapshot = new Map(files.map((file) => [file.path, file]));
      this.send(response, 200, { files });
      return;
    }
    if (request.method === 'GET' && url.pathname === '/file') {
      const path = url.searchParams.get('path') || '';
      if (!safePath(path)) return this.send(response, 400, { error: '路径无效' });
      const known = this.snapshot.get(path);
      if (!known) return this.send(response, 404, { error: '找不到文件' });
      const bytes = await this.handlers.readFile(path);
      if (!bytes || hashOf(bytes) !== known.hash)
        return this.send(response, 409, { error: '文件已改变，请重试' });
      this.binary(
        response,
        bytes,
        known.hash,
        /\.md$/i.test(path) ? 'text/markdown; charset=utf-8' : 'application/octet-stream',
      );
      return;
    }
    if (request.method === 'POST' && url.pathname === '/annotations') {
      let payload: any;
      try {
        payload = await this.body(request);
      } catch (error) {
        return this.send(response, (error as Error).message === 'too-large' ? 413 : 400, {
          error: '请求无效',
        });
      }
      const files = payload?.files;
      if (!Array.isArray(files) || files.length > MAX_LOCAL_FILES)
        return this.send(response, 400, { error: '请求无效' });
      let notes = 0;
      for (const file of files) {
        if (!file || !safePath(file.path) || !this.handlers.allowsNote(file.path) || !Array.isArray(file.notes))
          return this.send(response, 400, { error: '路径无效' });
        notes += file.notes.length;
        if (notes > MAX_NOTES) return this.send(response, 400, { error: '批注数量超限' });
        for (const note of file.notes) {
          if (
            !note ||
            !Number.isSafeInteger(note.line) ||
            note.line < 1 ||
            typeof note.snippet !== 'string' ||
            note.snippet.length > 2000 ||
            typeof note.note !== 'string' ||
            !note.note.trim() ||
            note.note.length > 10000
          )
            return this.send(response, 400, { error: '批注内容无效' });
        }
      }
      const written = await this.enqueueWrite(() => this.handlers.writeAnnotations(files));
      this.send(response, 200, { written });
      return;
    }
    if (request.method === 'POST' && url.pathname === '/edits') {
      let payload: any;
      try {
        payload = await this.body(request);
      } catch (error) {
        return this.send(response, (error as Error).message === 'too-large' ? 413 : 400, {
          error: '请求无效',
        });
      }
      if (
        !payload ||
        !safePath(payload.path) ||
        !this.handlers.allowsNote(payload.path) ||
        typeof payload.baseHash !== 'string' ||
        !/^[a-f0-9]{64}$/.test(payload.baseHash) ||
        typeof payload.content !== 'string' ||
        Buffer.byteLength(payload.content) > 2 * 1024 * 1024
      )
        return this.send(response, 400, { error: '编辑版内容无效' });
      const result = await this.enqueueWrite(() => this.handlers.applyEdit({
        path: payload.path,
        baseHash: payload.baseHash,
        content: payload.content,
      }));
      this.send(response, 200, result);
      return;
    }
    this.send(response, 404, { error: '不支持的请求' });
  }
}
