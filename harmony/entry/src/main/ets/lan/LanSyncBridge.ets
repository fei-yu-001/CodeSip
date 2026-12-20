import { webview } from '@kit.ArkWeb';
import { rcp } from '@kit.RemoteCommunicationKit';
import { util } from '@kit.ArkTS';
import { trustedApp } from '../files/FilePolicy';

// ArkWeb cannot fetch plain HTTP from the packaged HTTPS page. This bridge is the
// only path to the paired computer and validates the target on every pairing.
const RESPONSE_LIMIT = 8 * 1024 * 1024;
const BODY_LIMIT = 8 * 1024 * 1024;
export const LAN_BRIDGE_PERMISSION = '{"javascriptProxyPermission":{"urlPermissionList":' +
  '[{"scheme":"https","host":"codesip-local.invalid","port":"","path":""}]}}';
interface PairInput {
  protocol?: string;
  host: string;
  port: number;
  token: string;
  pairingId: string;
}
interface BridgeEvent {
  id: string;
  type: string;
  status?: number;
  data?: string;
  code?: string;
}
interface RequestInput {
  id: string;
  method: string;
  path: string;
  body: string;
}
class Pending {
  id: string;
  session: rcp.Session;
  callback: (event: string) => void;
  status: number = 0;
  bytes: number = 0;
  sent: boolean = false;
  chunks: string[] = [];
  timer: number = -1;
  closed: boolean = false;
  constructor(id: string, session: rcp.Session, callback: (event: string) => void) {
    this.id = id;
    this.session = session;
    this.callback = callback;
  }
}

function privateHost(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4) return false;
  const values: number[] = [];
  for (const part of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) return false;
    const value = Number(part);
    if (value > 255) return false;
    values.push(value);
  }
  const a = values[0];
  const b = values[1];
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

export class LanSyncBridge {
  private controller: webview.WebviewController;
  private pending: Map<string, Pending> = new Map();
  private base64: util.Base64Helper = new util.Base64Helper();
  private host: string = '';
  private protocol: string = 'http';
  private port: number = 0;
  private token: string = '';
  constructor(controller: webview.WebviewController) { this.controller = controller; }
  private allowed(): boolean {
    try {
      return trustedApp(this.controller.getUrl()) &&
        trustedApp(this.controller.getLastJavascriptProxyCallingFrameUrl());
    } catch (_) { return false; }
  }
  version(): number { return this.allowed() ? 1 : 0; }
  unpair(): void {
    if (!this.allowed()) return;
    this.cancelAll();
    this.host = '';
    this.port = 0;
    this.token = '';
  }
  pair(raw: string): boolean {
    if (!this.allowed() || typeof raw !== 'string' || raw.length > 4096) return false;
    try {
      const input = JSON.parse(raw) as PairInput;
      if (!input || typeof input.host !== 'string' || !privateHost(input.host) ||
        (input.protocol !== undefined && input.protocol !== 'http' && input.protocol !== 'https') ||
        !Number.isInteger(input.port) || input.port < 1024 || input.port > 65535 ||
        typeof input.token !== 'string' || !/^csl_[a-zA-Z0-9_-]{16,196}$/.test(input.token) ||
        typeof input.pairingId !== 'string' || !/^[a-zA-Z0-9_-]{1,200}$/.test(input.pairingId)) return false;
      this.protocol = input.protocol || 'http';
      this.host = input.host;
      this.port = input.port;
      this.token = input.token;
      return true;
    } catch (_) { return false; }
  }
  request(raw: string, callback: (event: string) => void): string {
    if (!this.allowed()) return 'unavailable';
    if (!this.host || !this.port || !this.token) return 'unpaired';
    if (typeof raw !== 'string' || raw.length > BODY_LIMIT * 2 + 8192 || typeof callback !== 'function')
      return 'invalid';
    let input: RequestInput;
    try {
      input = JSON.parse(raw) as RequestInput;
      if (!input || typeof input.id !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(input.id) ||
        (input.method !== 'GET' && input.method !== 'POST') ||
        typeof input.path !== 'string' || input.path.length > 6400 ||
        typeof input.body !== 'string' || input.body.length > BODY_LIMIT) return 'invalid';
      if (input.method === 'GET') {
        if (input.body || (input.path !== '/status' && input.path !== '/manifest' &&
          !/^\/file\?path=[a-zA-Z0-9_.!~*'()%\-]+$/.test(input.path))) return 'invalid';
      } else {
        if (input.path !== '/annotations' && input.path !== '/edits') return 'invalid';
        JSON.parse(input.body);
      }
    } catch (_) { return 'invalid'; }
    if (this.pending.size >= 2 || this.pending.has(input.id)) return 'busy';
    let session: rcp.Session;
    try {
      session = rcp.createSession();
    } catch (_) { return 'unavailable'; }
    const current = new Pending(input.id, session, callback);
    this.pending.set(input.id, current);
    current.timer = setTimeout(() => { this.fail(current, 'timeout'); }, 30000);
    const events: rcp.HttpEventsHandler = {
      onHeaderReceive: (_headers: rcp.ResponseHeaders) => {},
      onDataReceive: (data: ArrayBuffer): number => {
        if (current.closed) return 0;
        current.bytes += data.byteLength;
        if (current.bytes > RESPONSE_LIMIT) { this.fail(current, 'too_large'); return 0; }
        const bytes = new Uint8Array(data);
        current.chunks.push(this.base64.encodeToStringSync(bytes));
        this.flush(current);
        return data.byteLength;
      },
    };
    const headers: rcp.RequestHeaders = {
      'accept': 'application/json, application/octet-stream',
      'authorization': `Bearer ${this.token}`,
      'cache-control': 'no-store',
    };
    let request: rcp.Request;
    try {
      const url = `${this.protocol}://${this.host}:${this.port}${input.path}`;
      if (input.method === 'POST') {
        headers['content-type'] = 'application/json';
        request = new rcp.Request(url, 'POST', headers, input.body);
      } else {
        request = new rcp.Request(url, 'GET', headers);
      }
      request.configuration = {
        transfer: { autoRedirect: false, timeout: { connectMs: 8000, transferMs: 30000, inactivityMs: 15000 } },
        tracing: { verbose: false, httpEventsHandler: events },
      };
    } catch (_) { this.dispose(current); return 'invalid'; }
    Promise.resolve().then(async () => {
      if (current.closed) return;
      try {
        const response = await session.fetch(request);
        if (current.closed) return;
        current.status = response.statusCode;
        this.flush(current);
        if (!current.closed) {
          this.dispose(current);
          const end: BridgeEvent = { id: current.id, type: 'end' };
          this.emit(current, end);
        }
      } catch (_) {
        this.fail(current, 'network');
      }
    });
    return 'ok';
  }
  private flush(current: Pending): void {
    if (current.closed) return;
    if (current.status <= 0) return;
    if (!current.sent) {
      current.sent = true;
      const headers: BridgeEvent = {
        id: current.id, type: 'headers', status: current.status,
      };
      this.emit(current, headers);
    }
    const chunks = current.chunks;
    current.chunks = [];
    for (const data of chunks) {
      if (current.closed) break;
      const chunk: BridgeEvent = { id: current.id, type: 'data', data };
      this.emit(current, chunk);
    }
  }
  private emit(current: Pending, event: BridgeEvent): void {
    try {
      current.callback(JSON.stringify(event));
    } catch (_) { this.dispose(current); }
  }
  private fail(current: Pending, code: string): void {
    if (current.closed) return;
    this.dispose(current);
    const error: BridgeEvent = { id: current.id, type: 'error', code };
    this.emit(current, error);
  }
  private dispose(current: Pending): void {
    if (current.closed) return;
    current.closed = true;
    clearTimeout(current.timer);
    current.chunks = [];
    this.pending.delete(current.id);
    try { current.session.close(); } catch (_) {}
  }
  cancelAll(): void {
    this.pending.forEach((current: Pending) => { this.fail(current, 'cancelled'); });
  }
}
