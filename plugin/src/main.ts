import { Notice, Plugin, PluginSettingTab, Setting, requestUrl, TFile, App, type TAbstractFile } from 'obsidian';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { networkInterfaces } from 'os';
import { zipSync } from 'fflate';
import { LanServer, type LanAnnotation } from './lan';
import {
  cleanLocalPath, excludedLocalPath, isPrivateHost, MAX_LOCAL_ARCHIVE,
  MAX_LOCAL_FILE, MAX_LOCAL_FILES, MAX_LOCAL_LIBRARY, PACKAGE_PATH,
} from '../../shared/obsidianSync';
interface Settings {
  server: string;
  libraryId: string;
  token: string;
  folder: string;
  automatic: boolean;
  boundVault: string;
  boundFolder: string;
  bindingId: string;
  lanEnabled: boolean;
  lanToken: string;
  lanPairingId: string;
  lanPort: number;
  lanHost: string;
  annotationFolder: string;
}
const defaults: Settings = {
  server: '',
  libraryId: '',
  token: '',
  folder: '',
  automatic: false,
  boundVault: '',
  boundFolder: '',
  bindingId: '',
  lanEnabled: false,
  lanToken: '',
  lanPairingId: '',
  lanPort: 0,
  lanHost: '',
  annotationFolder: 'CodeSip Annotations',
};
interface RemoteManifest {
  library: { id: string; revision: number };
  files: { path: string; hash: string; size: number }[];
}
interface HashCacheEntry {
  mtime: number;
  size: number;
  hash: string;
}
export default class CodeSipSync extends Plugin {
  settings: Settings = defaults;
  status!: HTMLElement;
  running = false;
  timer: number | undefined;
  pending = false;
  disposed = false;
  lastResult = '尚未同步';
  lan: LanServer | undefined;
  lanError = '';
  lastError = '';
  private hashCache = new Map<string, HashCacheEntry>();
  private hashCacheVersion = 0;
  private persistedCacheVersion = 0;
  async onload() {
    const raw = (await this.loadData()) as (Partial<Settings> & { hashCache?: unknown }) | null | undefined;
    const { hashCache, ...savedSettings } = raw && typeof raw === 'object' ? raw : {};
    this.settings = { ...defaults, ...savedSettings };
    this.loadHashCache(hashCache);
    this.status = this.addStatusBarItem();
    this.updateStatus('待连接');
    this.addSettingTab(new CodeSipSettings(this.app, this));
    this.addCommand({
      id: 'sync-now',
      name: '立即同步笔记到 CodeSip',
      callback: () => void this.sync(true),
    });
    this.addCommand({
      id: 'export-offline-package',
      name: '导出 CodeSip 离线阅读包 (.zip)',
      callback: () => void this.exportPackage(true),
    });
    const schedule = () => {
      if (!this.settings.automatic) return;
      this.pending = true;
      if (this.timer) window.clearTimeout(this.timer);
      this.timer = window.setTimeout(() => void this.sync(false), 2500);
    };
    this.registerEvent(
      this.app.vault.on('create', (file: TAbstractFile) => {
        this.invalidateHashCache(file?.path);
        schedule();
      }),
    );
    this.registerEvent(
      this.app.vault.on('modify', (file: TAbstractFile) => {
        this.invalidateHashCache(file?.path);
        schedule();
      }),
    );
    this.registerEvent(
      this.app.vault.on('delete', (file: TAbstractFile) => {
        this.invalidateHashCache(file?.path, !(file instanceof TFile));
        schedule();
      }),
    );
    this.registerEvent(
      this.app.vault.on('rename', (file: TAbstractFile, oldPath: string) => {
        const includeChildren = !(file instanceof TFile);
        this.invalidateHashCache(oldPath, includeChildren);
        this.invalidateHashCache(file?.path, includeChildren);
        schedule();
      }),
    );
    this.registerInterval(
      window.setInterval(() => {
        if (this.settings.automatic) void this.sync(false);
      }, 60000),
    );
    this.app.workspace.onLayoutReady(() => {
      if (this.settings.automatic) void this.sync(false);
      if (this.settings.lanEnabled) void this.startLan();
    });
  }
  onunload() {
    this.disposed = true;
    if (this.timer) window.clearTimeout(this.timer);
    void this.lan?.stop();
    this.lan = undefined;
  }
  updateStatus(text: string, detail = '') {
    this.lastResult = text;
    this.status?.setText(`CodeSip · ${text}`);
    if (this.status) this.status.title = detail;
  }
  private loadHashCache(raw: unknown): void {
    this.hashCache.clear();
    this.hashCacheVersion = 0;
    this.persistedCacheVersion = 0;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
    for (const [path, value] of Object.entries(raw as Record<string, unknown>)) {
      if (this.hashCache.size >= MAX_LOCAL_FILES) break;
      if (!path || !value || typeof value !== 'object') continue;
      const entry = value as Record<string, unknown>;
      if (
        typeof entry.mtime === 'number' &&
        Number.isFinite(entry.mtime) &&
        typeof entry.size === 'number' &&
        Number.isInteger(entry.size) &&
        entry.size >= 0 &&
        typeof entry.hash === 'string' &&
        /^[a-f0-9]{64}$/.test(entry.hash)
      ) {
        this.hashCache.set(path, {
          mtime: entry.mtime,
          size: entry.size,
          hash: entry.hash,
        });
      }
    }
  }
  private getCachedHash(file: TFile): HashCacheEntry | undefined {
    const entry = this.hashCache.get(file.path);
    if (!entry) return undefined;
    if (entry.mtime !== file.stat.mtime || entry.size !== file.stat.size) return undefined;
    return entry;
  }
  private setCachedHash(path: string, entry: HashCacheEntry): void {
    const current = this.hashCache.get(path);
    if (
      current &&
      current.mtime === entry.mtime &&
      current.size === entry.size &&
      current.hash === entry.hash
    ) {
      return;
    }
    this.hashCache.set(path, entry);
    this.hashCacheVersion++;
  }
  private invalidateHashCache(path: string | undefined, includeChildren = false): void {
    if (!path) return;
    let changed = this.hashCache.delete(path);
    if (includeChildren) {
      const prefix = path + '/';
      for (const key of this.hashCache.keys()) {
        if (key.startsWith(prefix)) {
          this.hashCache.delete(key);
          changed = true;
        }
      }
    }
    if (changed) this.hashCacheVersion++;
  }
  private pruneHashCache(wanted: Map<string, TFile>): void {
    let changed = false;
    for (const key of this.hashCache.keys()) {
      if (!wanted.has(key)) {
        this.hashCache.delete(key);
        changed = true;
      }
    }
    if (changed) this.hashCacheVersion++;
  }
  private isHashCacheDirty(): boolean {
    return this.hashCacheVersion !== this.persistedCacheVersion;
  }
  async persist() {
    const version = this.hashCacheVersion;
    const hashCache: Record<string, HashCacheEntry> = Object.create(null);
    for (const [path, entry] of this.hashCache) hashCache[path] = entry;
    await this.saveData({ ...this.settings, hashCache });
    if (version > this.persistedCacheVersion) this.persistedCacheVersion = version;
  }
  async request<T>(path: string, body?: unknown): Promise<T> {
    const response = await requestUrl({
      url: this.settings.server + path,
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: `Bearer ${this.settings.token}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      throw: false,
    });
    if (response.status < 200 || response.status >= 300)
      throw new Error(response.json?.error || `服务返回 ${response.status}`);
    return response.json as T;
  }
  private folderScope(): string {
    const folder = this.settings.folder.trim().replace(/^\/+|\/+$/g, '');
    if (folder && (cleanLocalPath(folder) !== folder || excludedLocalPath(folder)))
      throw new Error('同步目录请使用笔记库内的相对路径');
    return folder;
  }
  private ensureFolder(folder: string): void {
    const selected = folder ? this.app.vault.getAbstractFileByPath(folder) : undefined;
    if (folder && (!selected || selected instanceof TFile))
      throw new Error('找不到同步目录，请在设置中选择笔记库内已有的文件夹');
  }
  private annotationRoot(): string {
    const folder = this.settings.annotationFolder?.trim().replace(/^\/+|\/+$/g, '') || 'CodeSip Annotations';
    if (excludedLocalPath(folder)) throw new Error('请更换批注保存目录');
    return cleanLocalPath(folder);
  }
  private pathAllowed(path: string): boolean {
    const reserved = this.annotationRoot().toLowerCase();
    const key = path.toLowerCase();
    return key !== reserved && !key.startsWith(reserved + '/') &&
      key !== PACKAGE_PATH && !excludedLocalPath(path);
  }
  private collectWanted(folder: string): { notes: TFile[]; wanted: Map<string, TFile> } {
    const all = this.app.vault.getFiles().filter((file) => this.pathAllowed(file.path));
    const notes = all.filter(
      (file) =>
        file.extension.toLowerCase() === 'md' && (!folder || file.path.startsWith(folder + '/')),
    );
    const wanted = new Map<string, TFile>();
    for (const note of notes) {
      wanted.set(note.path, note);
      const metadata = this.app.metadataCache.getFileCache(note);
      for (const link of [...(metadata?.embeds || []), ...(metadata?.links || [])]) {
        const raw = link.link.split('#')[0].trim();
        if (!raw) continue;
        let target = raw;
        try {
          target = decodeURIComponent(raw);
        } catch {
          // Keep raw link path when percent-encoding is malformed.
        }
        const dest =
          this.app.metadataCache.getFirstLinkpathDest(raw, note.path) ||
          (target !== raw ? this.app.metadataCache.getFirstLinkpathDest(target, note.path) : null);
        if (dest && dest.extension.toLowerCase() !== 'md' && this.pathAllowed(dest.path))
          wanted.set(dest.path, dest);
      }
    }
    return { notes, wanted };
  }
  // Export a self-describing zip for the phone: the manifest is authoritative and
  // the reader verifies every hash before it imports anything.
  async exportPackage(manual: boolean) {
    if (this.running) {
      if (manual) new Notice('正在同步，请稍后再导出');
      return;
    }
    this.running = true;
    try {
      const folder = this.folderScope();
      this.ensureFolder(folder);
      const { notes, wanted } = this.collectWanted(folder);
      if (!notes.length) throw new Error('所选目录没有 Markdown 笔记');
      if (wanted.size > MAX_LOCAL_FILES) throw new Error('笔记库超过 4000 个文件，请选择较小的目录');
      const files: { path: string; hash: string; size: number; bytes: Uint8Array }[] = [];
      let total = 0;
      for (const file of wanted.values()) {
        if (file.stat.size > MAX_LOCAL_FILE) throw new Error(`${file.path} 超过单文件 8 MB 限制`);
        const bytes = new Uint8Array(await this.app.vault.readBinary(file));
        if (bytes.length > MAX_LOCAL_FILE) throw new Error(`${file.path} 超过单文件 8 MB 限制`);
        total += bytes.length;
        if (total > MAX_LOCAL_LIBRARY) throw new Error('离线包超过 64 MB，请缩小同步目录');
        files.push({
          path: cleanLocalPath(file.path),
          hash: createHash('sha256').update(bytes).digest('hex'),
          size: bytes.length,
          bytes,
        });
      }
      const name = (folder ? folder.split('/').at(-1)! : this.app.vault.getName())
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')
        .slice(0, 60);
      const manifest = {
        format: 'codesip.offline-package',
        version: 1,
        name,
        generatedAt: new Date().toISOString(),
        files: files.map(({ path, hash, size }) => ({ path, hash, size })),
      };
      const entries: Record<string, Uint8Array> = Object.create(null);
      entries[PACKAGE_PATH] = new TextEncoder().encode(JSON.stringify(manifest));
      for (const file of files) {
        if (entries[file.path]) throw new Error('存在重复文件路径，请检查笔记库');
        entries[file.path] = file.bytes;
      }
      const archive = zipSync(entries, { level: 6 });
      if (archive.length > MAX_LOCAL_ARCHIVE) throw new Error('ZIP 超过 24 MB，请缩小同步目录');
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
      const base = `CodeSip离线包-${name}-${stamp}`;
      let path = `${base}.zip`;
      for (let index = 2; this.app.vault.getAbstractFileByPath(path); index++)
        path = `${base}-${index}.zip`;
      await this.app.vault.createBinary(path, archive.buffer as ArrayBuffer);
      new Notice(`已导出 ${files.length} 个文件到 ${path}`, 8000);
      return path;
    } catch (error) {
      const message = (error as Error).message;
      if (manual) new Notice(`CodeSip：${message}`, 8000);
      console.warn('CodeSip export failed:', message);
      return undefined;
    } finally {
      this.running = false;
    }
  }
  lanHosts(): string[] {
    const found: string[] = [];
    const groups = networkInterfaces();
    for (const name of Object.keys(groups)) {
      for (const entry of groups[name] || []) {
        if (entry.family !== 'IPv4' || entry.internal || !isPrivateHost(entry.address)) continue;
        found.push(entry.address);
      }
    }
    return found;
  }
  private lanGeneration = 0;
  async startLan(): Promise<boolean> {
    await this.stopLan();
    const generation = ++this.lanGeneration;
    let server: LanServer | undefined;
    try {
      const hosts = this.lanHosts();
      const host = this.settings.lanHost || hosts[0];
      if (!host || !hosts.includes(host)) throw new Error('请选择当前可用的局域网 IPv4 地址');
      const folder = this.folderScope();
      this.ensureFolder(folder);
      this.annotationRoot();
      this.settings.lanToken ||= 'csl_' + randomBytes(24).toString('base64url');
      this.settings.lanPairingId ||= randomUUID();
      const pairingId = this.settings.lanPairingId;
      const name = folder ? folder.split('/').at(-1)! : this.app.vault.getName();
      server = new LanServer(
        { pairingId, token: this.settings.lanToken, name, libraryId: pairingId },
        {
          fileCount: () => {
            this.ensureFolder(folder);
            const { wanted } = this.collectWanted(folder);
            if (wanted.size > MAX_LOCAL_FILES) throw new Error('笔记数量超限');
            return wanted.size;
          },
          manifest: async () => {
            this.ensureFolder(folder);
            const { wanted } = this.collectWanted(folder);
            if (wanted.size > MAX_LOCAL_FILES) throw new Error('笔记数量超限');
            const files: { path: string; hash: string; size: number }[] = [];
            let total = 0;
            for (const file of wanted.values()) {
              if (file.stat.size > MAX_LOCAL_FILE) throw new Error('文件过大');
              const cached = this.getCachedHash(file);
              if (cached) {
                total += cached.size;
                if (cached.size > MAX_LOCAL_FILE || total > MAX_LOCAL_LIBRARY)
                  throw new Error('笔记库超过同步大小限制');
                files.push({
                  path: file.path,
                  hash: cached.hash,
                  size: cached.size,
                });
                continue;
              }
              const before = file.stat.mtime;
              const bytes = new Uint8Array(await this.app.vault.readBinary(file));
              total += bytes.length;
              if (bytes.length > MAX_LOCAL_FILE || total > MAX_LOCAL_LIBRARY)
                throw new Error('笔记库超过同步大小限制');
              const hash = createHash('sha256').update(bytes).digest('hex');
              if (file.stat.mtime === before) {
                this.setCachedHash(file.path, { mtime: before, size: bytes.length, hash });
              }
              files.push({
                path: file.path,
                hash,
                size: bytes.length,
              });
            }
            this.pruneHashCache(wanted);
            if (this.isHashCacheDirty()) await this.persist();
            return files;
          },
          allowsNote: (path) => {
            if ((folder && !path.startsWith(folder + '/')) || !this.pathAllowed(path)) return false;
            const file = this.app.vault.getAbstractFileByPath(path);
            return file instanceof TFile && file.path === path && file.extension.toLowerCase() === 'md';
          },
          readFile: async (path) => {
            const file = this.app.vault.getAbstractFileByPath(path);
            if (!(file instanceof TFile) || file.path !== path || file.stat.size > MAX_LOCAL_FILE) return null;
            return new Uint8Array(await this.app.vault.readBinary(file));
          },
          writeAnnotations: (files) => this.writeCompanionAnnotations(files, name),
          applyEdit: (input) => this.applyRemoteEdit(input),
        },
      );
      await server.start(this.settings.lanPort, host);
      if (generation !== this.lanGeneration || this.disposed || !this.settings.lanEnabled) {
        await server.stop();
        return false;
      }
      this.lan = server;
      this.settings.lanPort = server.info.port;
      await this.persist();
      this.lanError = '';
      return true;
    } catch (error) {
      await server?.stop();
      if (generation === this.lanGeneration) {
        this.lan = undefined;
        this.lanError = (error as Error).message;
      }
      return false;
    }
  }
  async stopLan(): Promise<void> {
    this.lanGeneration++;
    const current = this.lan;
    this.lan = undefined;
    await current?.stop();
  }
  async resetLanToken(): Promise<void> {
    await this.stopLan();
    this.settings.lanToken = 'csl_' + randomBytes(24).toString('base64url');
    this.settings.lanPairingId = randomUUID();
    await this.persist();
    if (this.settings.lanEnabled) await this.startLan();
  }
  lanPairing(): string {
    if (!this.lan) throw new Error('请先开启局域网直连');
    const { host, port, pairingId, name } = this.lan.info;
    return JSON.stringify({
      host, port, token: this.settings.lanToken, pairingId, libraryId: pairingId, name,
    });
  }
  private async ensureFolderChain(path: string): Promise<void> {
    const parts = path.split('/').filter(Boolean);
    let current = '';
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      if (!this.app.vault.getAbstractFileByPath(current)) {
        try {
          await this.app.vault.createFolder(current);
        } catch {
          // A concurrent creation is fine; the next lookup decides.
        }
      }
    }
  }
  private companionPath(library: string, note: string): string {
    const name = library.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-');
    return cleanLocalPath(`${this.annotationRoot()}/${name}/${note}.annotations.md`);
  }
  private companionText(note: string, notes: LanAnnotation[]): string {
    const sorted = [...notes].sort((a, b) => a.line - b.line);
    const lines = [
      '---',
      'codesip_annotations: true',
      `note: ${JSON.stringify('[[' + note + ']]')}`,
      '---',
      '',
      `# 批注 · ${note}`,
      '',
      `> 原文：[[${note}]]`,
      '',
    ];
    for (const item of sorted) {
      lines.push(`## 第 ${item.line} 行`, '');
      if (item.snippet.trim())
        lines.push(`> ${item.snippet.trim().replace(/\r?\n/g, ' ').slice(0, 500)}`, '');
      lines.push(item.note.trim(), '');
    }
    return lines.join('\n');
  }
  private async writeCompanionAnnotations(
    files: { path: string; notes: LanAnnotation[] }[],
    library: string,
  ): Promise<number> {
    let written = 0;
    for (const file of files) {
      const target = this.companionPath(library, file.path);
      const existing = this.app.vault.getAbstractFileByPath(target);
      if (!existing && !file.notes.length) continue;
      const text = this.companionText(file.path, file.notes);
      if (existing instanceof TFile) {
        const current = await this.app.vault.read(existing);
        if (current === text) continue;
        if (!current.startsWith('---\ncodesip_annotations: true\n'))
          throw new Error('批注路径已被其他笔记占用');
        await this.app.vault.process(existing, (latest) => {
          if (latest !== current || existing.path !== target) throw new Error('批注文件已变化');
          return text;
        });
      } else {
        await this.ensureFolderChain(target.slice(0, target.lastIndexOf('/')));
        await this.app.vault.create(target, text);
      }
      written++;
    }
    return written;
  }
  private stamp(): string {
    const now = new Date();
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  }
  private async applyRemoteEdit(input: {
    path: string;
    baseHash: string;
    content: string;
  }): Promise<{ mode: 'fast-forward' | 'branch'; path: string }> {
    const file = this.app.vault.getAbstractFileByPath(input.path);
    if (!(file instanceof TFile)) throw new Error('找不到原文件');
    const conflict = new Error('原文已修改');
    const alreadyMerged = new Error('已合并');
    try {
      await this.app.vault.process(file, (current) => {
        if (file.path !== input.path) throw new Error('原文件已移动');
        if (current === input.content) throw alreadyMerged;
        if (createHash('sha256').update(current, 'utf8').digest('hex') !== input.baseHash)
          throw conflict;
        return input.content;
      });
      this.invalidateHashCache(input.path);
      return { mode: 'fast-forward', path: input.path };
    } catch (error) {
      if (error === alreadyMerged) return { mode: 'fast-forward', path: input.path };
      if (error !== conflict) throw error;
    }
    const at = input.path.lastIndexOf('/');
    const directory = at >= 0 ? input.path.slice(0, at + 1) : '';
    const name = input.path.slice(at + 1).replace(/\.md$/i, '');
    const prefix = `${directory}${name}.codesip-edit-`;
    // A previous response can be lost after Obsidian has already created a branch.
    for (const candidate of this.app.vault.getFiles()) {
      if (candidate.path.startsWith(prefix) &&
        /^\d{8}-\d{4}(-\d+)?\.md$/.test(candidate.path.slice(prefix.length)) &&
        await this.app.vault.read(candidate) === input.content)
        return { mode: 'branch', path: candidate.path };
    }
    const base = prefix + this.stamp();
    let branch = base + '.md';
    for (let index = 2; this.app.vault.getAbstractFileByPath(branch); index++)
      branch = `${base}-${index}.md`;
    await this.app.vault.create(branch, input.content);
    new Notice(`CodeSip：原文已修改，手机编辑版已保存到 ${branch}`, 8000);
    return { mode: 'branch', path: branch };
  }
  async sync(manual: boolean) {
    if (this.running) {
      this.pending = true;
      if (manual) new Notice('同步正在进行，完成后会检查新变化');
      return;
    }
    if (!this.settings.server || !this.settings.libraryId || !this.settings.token) {
      if (manual) new Notice('请先粘贴 CodeSip 连接信息');
      return;
    }
    this.running = true;
    this.pending = false;
    this.updateStatus('同步中…');
    try {
      const folder = this.folderScope();
      const vault = this.app.vault.getName();
      const bindingId = this.settings.server + '|' + this.settings.libraryId;
      if (
        this.settings.bindingId === bindingId &&
        ((this.settings.boundVault && this.settings.boundVault !== vault) ||
          this.settings.boundFolder !== folder)
      )
        throw new Error(
          '这个连接已绑定其他笔记库或目录。请在 CodeSip 新建笔记库并生成连接，避免覆盖已有内容',
        );
      this.ensureFolder(folder);
      const manifest = await this.request<RemoteManifest>(
        `/api/libraries/${this.settings.libraryId}/manifest`,
      );
      const { notes, wanted } = this.collectWanted(folder);
      if (!notes.length && this.settings.bindingId !== bindingId)
        throw new Error('所选目录没有 Markdown 笔记，请检查目录后重新同步');
      if (wanted.size > 4000) throw new Error('笔记库超过 4000 个文件，请选择较小的目录');
      const remote = new Map(manifest.files.map((file) => [file.path, file.hash]));
      const changed: { path: string; content: string }[] = [];
      let bytes = 0;
      for (const file of wanted.values()) {
        const stat = this.app.vault.getAbstractFileByPath(file.path);
        if (!(stat instanceof TFile)) throw new Error('文件正在变动，将在下一次同步重试');
        if (file.stat.size > 8 * 1024 * 1024) throw new Error(`${file.path} 超过单文件 8 MB 限制`);
        const cached = this.getCachedHash(file);
        if (cached && remote.get(file.path) === cached.hash) {
          bytes += cached.size;
          if (bytes > 256 * 1024 * 1024) throw new Error('笔记与附件合计超过 256 MB，请缩小同步范围');
          continue;
        }
        const before = file.stat.mtime;
        const content = Buffer.from(await this.app.vault.readBinary(file));
        if (file.stat.mtime !== before) throw new Error('笔记正在写入，将在下一次同步重试');
        if (content.length > 8 * 1024 * 1024) throw new Error(`${file.path} 超过单文件 8 MB 限制`);
        bytes += content.length;
        if (bytes > 256 * 1024 * 1024) throw new Error('笔记与附件合计超过 256 MB，请缩小同步范围');
        const hash = createHash('sha256').update(content).digest('hex');
        this.setCachedHash(file.path, { mtime: before, size: content.length, hash });
        if (remote.get(file.path) !== hash)
          changed.push({ path: file.path, content: content.toString('base64') });
      }
      this.pruneHashCache(wanted);
      const deleted = manifest.files
        .filter((file) => !wanted.has(file.path))
        .map((file) => file.path);
      const mayDelete = this.settings.bindingId === bindingId;
      changed.sort((a, b) => Number(a.path.endsWith('.md')) - Number(b.path.endsWith('.md')));
      let batch: typeof changed = [];
      let batchBytes = 0;
      const flush = async () => {
        if (!batch.length) return;
        const result = await this.request<{ revision: number }>(
          `/api/libraries/${this.settings.libraryId}/sync`,
          { baseRevision: manifest.library.revision, upserts: batch, deleted: [] },
        );
        manifest.library.revision = result.revision;
        batch = [];
        batchBytes = 0;
      };
      for (const item of changed) {
        if (batch.length >= 60 || batchBytes + item.content.length > 10 * 1024 * 1024)
          await flush();
        batch.push(item);
        batchBytes += item.content.length;
      }
      await flush();
      if (mayDelete && deleted.length)
        await this.request(`/api/libraries/${this.settings.libraryId}/sync`, {
          baseRevision: manifest.library.revision,
          upserts: [],
          deleted,
        });
      const bindingChanged =
        this.settings.boundVault !== vault ||
        this.settings.boundFolder !== folder ||
        this.settings.bindingId !== bindingId;
      this.settings.boundVault = vault;
      this.settings.boundFolder = folder;
      this.settings.bindingId = bindingId;
      if (bindingChanged || this.isHashCacheDirty()) await this.persist();
      const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      this.lastError = '';
      this.updateStatus(`${time} 已同步`);
      if (manual)
        new Notice(
          `CodeSip 同步完成：更新 ${changed.length} 个文件${mayDelete ? `，删除 ${deleted.length} 个旧副本` : ''}`,
        );
    } catch (error) {
      const message = (error as Error).message;
      this.updateStatus('同步失败', message);
      if (manual || message !== this.lastError) {
        this.lastError = message;
        new Notice(`CodeSip：${message}`, 8000);
      }
      console.warn('CodeSip sync failed:', message);
    } finally {
      this.running = false;
      if (this.pending && this.settings.automatic && !this.disposed)
        this.timer = window.setTimeout(() => void this.sync(false), 3000);
    }
  }
}
class CodeSipSettings extends PluginSettingTab {
  constructor(
    app: App,
    private plugin: CodeSipSync,
  ) {
    super(app, plugin);
  }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.addClass('codesip-sync-settings');
    containerEl.createEl('h2', { text: 'CodeSip · 随身阅读' });
    containerEl.createEl('p', {
      text: '从 CodeSip 的「设置云端同步」复制连接信息，将电脑笔记上传到服务端，供手机阅读。',
      cls: 'codesip-warning',
    });
    let connection = '';
    new Setting(containerEl)
      .setName('连接信息')
      .setDesc('仅保存在本地插件设置中，请勿分享。')
      .addTextArea((input) =>
        input
          .setPlaceholder('{"server": "https://…", "libraryId": "…", "token": "…"}')
          .onChange((value) => (connection = value)),
      )
      .setClass('codesip-connection');
    new Setting(containerEl).addButton((button) =>
      button
        .setButtonText('保存连接')
        .setCta()
        .onClick(async () => {
          try {
            if (this.plugin.running) throw new Error('请等待当前同步结束');
            const parsed = JSON.parse(connection);
            const url = new URL(parsed.server);
            if (
              url.username ||
              url.password ||
              url.search ||
              url.hash ||
              url.pathname !== '/' ||
              !(
                url.protocol === 'https:' ||
                (url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname))
              )
            )
              throw new Error('服务器必须使用 HTTPS，或本机开发地址');
            if (
              typeof parsed.token !== 'string' ||
              !parsed.token.startsWith('csp_') ||
              typeof parsed.libraryId !== 'string' ||
              !/^[a-zA-Z0-9-]{36}$/.test(parsed.libraryId)
            )
              throw new Error('连接信息不完整');
            const previous = this.plugin.settings.server + '|' + this.plugin.settings.libraryId;
            const next = url.origin + '|' + parsed.libraryId;
            this.plugin.settings.server = url.origin;
            this.plugin.settings.libraryId = parsed.libraryId;
            this.plugin.settings.token = parsed.token;
            if (previous !== next) {
              this.plugin.settings.bindingId = '';
              this.plugin.settings.boundVault = '';
              this.plugin.settings.boundFolder = '';
            }
            await this.plugin.persist();
            this.plugin.updateStatus('已连接');
            new Notice('连接已保存，请选择目录后立即同步');
            this.display();
          } catch (e) {
            new Notice((e as Error).message);
          }
        }),
    );
    if (this.plugin.settings.server)
      containerEl.createEl('p', {
        text: `服务：${this.plugin.settings.server}`,
        cls: 'codesip-warning',
      });
    new Setting(containerEl)
      .setName('同步目录')
      .setDesc(
        '相对于当前笔记库，留空代表全部笔记。首次同步后固定；更换目录请创建新的 CodeSip 笔记库。',
      )
      .addText((input) =>
        input
          .setValue(this.plugin.settings.folder)
          .setPlaceholder('学习笔记')
          .setDisabled(this.plugin.settings.lanEnabled)
          .onChange(async (value) => {
            if (this.plugin.running || this.plugin.settings.lanEnabled) return;
            this.plugin.settings.lanToken = '';
            this.plugin.settings.lanPairingId = '';
            this.plugin.settings.folder = value;
            await this.plugin.persist();
          }),
      );
    new Setting(containerEl)
      .setName('自动同步')
      .setDesc('修改后合并同步，并每分钟检查一次；Obsidian 关闭后暂停。')
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.automatic).onChange(async (value) => {
          this.plugin.settings.automatic = value;
          await this.plugin.persist();
        }),
      );
    const hosts = this.plugin.lanHosts();
    new Setting(containerEl)
      .setName('局域网地址')
      .setDesc('更换地址或目录前，请先关闭局域网直连。')
      .addDropdown((dropdown) => {
        dropdown.addOption('', '自动选择');
        for (const host of hosts) dropdown.addOption(host, host);
        dropdown.setValue(this.plugin.settings.lanHost || '')
          .setDisabled(this.plugin.settings.lanEnabled)
          .onChange(async (host) => {
            this.plugin.settings.lanHost = host;
            await this.plugin.persist();
          });
      });
    new Setting(containerEl)
      .setName('批注保存目录')
      .addText((input) => input.setValue(this.plugin.settings.annotationFolder)
        .setPlaceholder('CodeSip Annotations')
        .setDisabled(this.plugin.settings.lanEnabled)
        .onChange(async (value) => {
          this.plugin.settings.annotationFolder = value;
          await this.plugin.persist();
        }));
    new Setting(containerEl)
      .setName('局域网直连')
      .setDesc('手机推送编辑版时，原文未改则更新原文，已有改动则另存分支。')
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.lanEnabled).onChange(async (value) => {
          this.plugin.settings.lanEnabled = value;
          await this.plugin.persist();
          if (value) await this.plugin.startLan();
          else await this.plugin.stopLan();
          this.display();
        }),
      );
    if (this.plugin.settings.lanEnabled) {
      const running = this.plugin.lan;
      containerEl.createEl('p', {
        text: running
          ? `运行中 · ${running.info.host}:${running.info.port}`
          : this.plugin.lanError || '未启动，请检查同步目录和网络',
        cls: 'codesip-warning',
      });
      if (running) {
        const pairing = this.plugin.lanPairing();
        const area = containerEl.createEl('textarea', {
          text: pairing,
          cls: 'codesip-pairing',
        });
        area.readOnly = true;
        area.rows = 6;
        new Setting(containerEl)
          .setName('配对信息')
          .setDesc('在 CodeSip 的「局域网同步」里粘贴这段 JSON，手机和电脑需在同一 Wi-Fi。')
          .addButton((button) =>
            button.setButtonText('复制').onClick(async () => {
              try {
                await navigator.clipboard.writeText(pairing);
                new Notice('配对信息已复制');
              } catch {
                new Notice('复制失败，请手动选择文本');
              }
            }),
          )
          .addButton((button) =>
            button.setButtonText('重置令牌').onClick(async () => {
              await this.plugin.resetLanToken();
              this.display();
              new Notice('令牌已重置，请在手机上重新配对');
            }),
          );
      }
    }
    new Setting(containerEl)
      .setName('导出离线阅读包')
      .setDesc('无需服务器：打包成 .zip，传到手机后用「导入」打开，可镜像更新本机笔记库。')
      .addButton((button) =>
        button.setButtonText('导出 .zip').onClick(async () => {
          const path = await this.plugin.exportPackage(true);
          if (path) this.display();
        }),
      );
    new Setting(containerEl)
      .setName('立即同步')
      .setDesc(this.plugin.lastResult)
      .addButton((button) =>
        button
          .setButtonText('同步到 CodeSip')
          .setCta()
          .onClick(async () => {
            await this.plugin.sync(true);
            this.display();
          }),
      );
    containerEl.createEl('p', {
      text: '云端仅同步 Markdown 和引用附件。局域网配对可通过重置令牌撤销。',
      cls: 'codesip-warning',
    });
  }
}
