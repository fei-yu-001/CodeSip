import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { digest, MAX_ACCOUNT_STORAGE, userStorageBytes } from './store';
import { ApiError, cleanPath, MAX_FILE, MAX_FILES, MAX_TEXT } from './paths';

export const MAX_SYNC_BATCH = 100;
export const MAX_NOTE_BYTES = MAX_TEXT;
export const MAX_USER_ASSETS = MAX_FILES;
export const MAX_USER_NOTES = 10_000;
export const MAX_USER_CHANGELOG = 20_000;

export interface ServerChangeItem {
  server_seq: number;
  note_id: string;
  file_path: string;
  content_hash: string;
  device_id: string;
  device_name: string;
  is_deleted: number;
  updated_at: number;
  content?: string;
  asset_hashes?: string[];
}

const accountTables = {
  user_devices: `
    device_id TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    device_name TEXT NOT NULL,
    platform TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY(user_id, device_id)`,
  server_notes: `
    note_id TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    file_path TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    content TEXT NOT NULL,
    is_deleted INTEGER NOT NULL DEFAULT 0,
    server_seq INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY(user_id, note_id)`,
  server_assets: `
    asset_hash TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    byte_size INTEGER NOT NULL,
    content BLOB NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY(user_id, asset_hash)`,
} as const;

export class SyncServerStore {
  db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    this.initTables();
  }

  initTables() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS user_secrets (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        device_secret TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS server_changelog (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        note_id TEXT NOT NULL,
        file_path TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        device_id TEXT NOT NULL,
        device_name TEXT NOT NULL,
        is_deleted INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_changelog_user_seq ON server_changelog(user_id, seq);
    `);
    // Table names and definitions are internal constants, never request input.
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const [table, definition] of Object.entries(accountTables)) {
        this.db.exec(`CREATE TABLE IF NOT EXISTS ${table} (${definition})`);
        const columns = this.db.prepare(`PRAGMA table_info(${table})`).all() as {
          name: string;
          pk: number;
        }[];
        if (columns.some((column) => column.name === 'user_id' && column.pk > 0)) continue;
        // Older releases used a global primary key. Preserve every owned row;
        // change all three tables atomically and safely on subsequent restarts.
        const names = columns.map((column) => `"${column.name}"`).join(',');
        this.db.exec(`CREATE TABLE ${table}_account_migration (${definition})`);
        this.db.exec(
          `INSERT INTO ${table}_account_migration (${names}) SELECT ${names} FROM ${table}`,
        );
        this.db.exec(`DROP TABLE ${table}`);
        this.db.exec(`ALTER TABLE ${table}_account_migration RENAME TO ${table}`);
      }
      this.db.exec('CREATE INDEX IF NOT EXISTS idx_server_notes_user ON server_notes(user_id)');
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  getOrCreateDeviceSecret(userId: string): string {
    const row = this.db
      .prepare('SELECT device_secret FROM user_secrets WHERE user_id = ?')
      .get(userId) as any;
    if (row?.device_secret) return row.device_secret;

    const secret = randomBytes(32).toString('hex');
    this.db
      .prepare('INSERT INTO user_secrets (user_id, device_secret) VALUES (?, ?)')
      .run(userId, secret);
    return secret;
  }

  registerDevice(
    userId: string,
    deviceId: string,
    deviceName: string,
    platform: string,
  ): { device_secret: string } {
    if (!deviceId || !deviceName) throw new ApiError(400, '设备标识与名称不能为空');
    const secret = this.getOrCreateDeviceSecret(userId);
    this.db
      .prepare(
        `INSERT INTO user_devices (device_id, user_id, device_name, platform, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id, device_id) DO UPDATE SET
           device_name = excluded.device_name,
           platform = excluded.platform,
           updated_at = excluded.updated_at`,
      )
      .run(deviceId, userId, deviceName, platform, Date.now());
    return { device_secret: secret };
  }

  getDeviceName(userId: string, deviceId: string): string {
    const row = this.db
      .prepare('SELECT device_name FROM user_devices WHERE user_id = ? AND device_id = ?')
      .get(userId, deviceId) as any;
    return row?.device_name || deviceId;
  }

  getChanges(
    userId: string,
    sinceSeq: number = 0,
    limit: number = 200,
  ): { items: ServerChangeItem[]; latest_seq: number; has_more: boolean } {
    const maxSeqRow = this.db
      .prepare('SELECT coalesce(max(seq), 0) as max_seq FROM server_changelog WHERE user_id = ?')
      .get(userId) as any;
    const latestSeq = Number(maxSeqRow?.max_seq || 0);

    const safeLimit = Math.min(Math.max(1, limit), 500);
    const rows = this.db
      .prepare(
        `SELECT seq, note_id, file_path, content_hash, device_id, device_name, is_deleted, updated_at
         FROM server_changelog
         WHERE user_id = ? AND seq > ?
         ORDER BY seq ASC
         LIMIT ?`,
      )
      .all(userId, sinceSeq, safeLimit + 1) as any[];

    const hasMore = rows.length > safeLimit;
    const slice = hasMore ? rows.slice(0, safeLimit) : rows;

    const items: ServerChangeItem[] = slice.map((r) => {
      let content: string | undefined;
      if (!r.is_deleted) {
        const noteRow = this.db
          .prepare('SELECT content FROM server_notes WHERE user_id = ? AND note_id = ?')
          .get(userId, r.note_id) as any;
        content = noteRow?.content;
      }
      return {
        server_seq: Number(r.seq),
        note_id: r.note_id,
        file_path: r.file_path,
        content_hash: r.content_hash,
        device_id: r.device_id,
        device_name: r.device_name,
        is_deleted: Number(r.is_deleted),
        updated_at: Number(r.updated_at),
        content,
      };
    });

    return { items, latest_seq: latestSeq, has_more: hasMore };
  }

  checkMissingAssets(userId: string, hashes: string[]): string[] {
    if (!hashes.length) return [];
    const missing: string[] = [];
    const stmt = this.db.prepare(
      'SELECT 1 FROM server_assets WHERE user_id = ? AND asset_hash = ?',
    );
    for (const h of hashes) {
      const exists = stmt.get(userId, h);
      if (!exists) missing.push(h);
    }
    return missing;
  }

  saveAsset(userId: string, hash: string, content: Buffer): void {
    if (content.length > MAX_FILE) throw new ApiError(413, '单个资产不得超过 8 MB');
    const calculated = digest(content);
    if (calculated !== hash) throw new ApiError(400, '资产内容校验失败');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const existing = this.db
        .prepare('SELECT 1 FROM server_assets WHERE user_id = ? AND asset_hash = ?')
        .get(userId, hash);
      if (existing) {
        this.db.exec('COMMIT');
        return;
      }
      const assetCount = (
        this.db
          .prepare('SELECT count(*) AS n FROM server_assets WHERE user_id = ?')
          .get(userId) as { n: number }
      ).n;
      if (assetCount >= MAX_USER_ASSETS) throw new ApiError(413, '账号同步资产数量已达上限');
      const usedBytes = userStorageBytes(this.db, userId);
      if (usedBytes + content.length > MAX_ACCOUNT_STORAGE)
        throw new ApiError(413, '账号存储已达 512 MB，请删除不再需要的副本');
      this.db
        .prepare(
          `INSERT INTO server_assets (asset_hash, user_id, byte_size, content, created_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(hash, userId, content.length, content, Date.now());
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  getAsset(userId: string, hash: string): Buffer | undefined {
    const row = this.db
      .prepare('SELECT content FROM server_assets WHERE user_id = ? AND asset_hash = ?')
      .get(userId, hash) as any;
    return row?.content;
  }

  pushNotes(
    userId: string,
    deviceId: string,
    notes: Array<{
      note_id: string;
      file_path: string;
      content: string;
      content_hash: string;
      is_deleted?: number;
      updated_at?: number;
    }>,
  ): Array<{ note_id: string; server_seq: number }> {
    if (typeof deviceId !== 'string' || !deviceId) throw new ApiError(400, '请求数据格式不正确');
    if (notes.length > MAX_SYNC_BATCH) throw new ApiError(413, '单次同步最多 100 篇笔记');
    if (!notes.length) return [];

    const normalized = notes.map((n) => {
      if (typeof n?.note_id !== 'string' || !n.note_id || n.note_id.length > 255) {
        throw new ApiError(400, '请求数据格式不正确');
      }
      const filePath = cleanPath(n.file_path);
      const isDeleted = n.is_deleted ? 1 : 0;
      let content = '';
      let byteLength = 0;
      if (!isDeleted) {
        if (typeof n.content !== 'string') throw new ApiError(400, '请求数据格式不正确');
        content = n.content;
        byteLength = Buffer.byteLength(content, 'utf8');
        if (byteLength > MAX_NOTE_BYTES) throw new ApiError(413, '单篇笔记不得超过 2 MB');
      }
      const now = n.updated_at || Date.now();
      const contentHash = isDeleted ? '' : digest(content);
      return {
        noteId: n.note_id,
        filePath,
        isDeleted,
        content,
        byteLength,
        contentHash,
        now,
      };
    });

    const results: Array<{ note_id: string; server_seq: number }> = [];

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const deviceName = this.getDeviceName(userId, deviceId);
      let usedBytes = userStorageBytes(this.db, userId);
      let noteCount = (
        this.db.prepare('SELECT count(*) AS n FROM server_notes WHERE user_id = ?').get(userId) as {
          n: number;
        }
      ).n;
      const existingNoteStmt = this.db.prepare(
        'SELECT length(CAST(content AS BLOB)) AS bytes FROM server_notes WHERE user_id = ? AND note_id = ?',
      );
      const logStmt = this.db.prepare(`
        INSERT INTO server_changelog (user_id, note_id, file_path, content_hash, device_id, device_name, is_deleted, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const noteUpsert = this.db.prepare(`
        INSERT INTO server_notes (note_id, user_id, file_path, content_hash, content, is_deleted, server_seq, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id, note_id) DO UPDATE SET
          file_path = excluded.file_path,
          content_hash = excluded.content_hash,
          content = excluded.content,
          is_deleted = excluded.is_deleted,
          server_seq = excluded.server_seq,
          updated_at = excluded.updated_at
      `);

      for (const n of normalized) {
        const existing = existingNoteStmt.get(userId, n.noteId) as { bytes: number } | undefined;
        const isNew = existing === undefined;
        const oldBytes = existing ? Number(existing.bytes || 0) : 0;
        if (isNew && noteCount + 1 > MAX_USER_NOTES) {
          throw new ApiError(413, '账号同步笔记数量已达上限');
        }
        const nextUsed = usedBytes - oldBytes + n.byteLength;
        if (n.byteLength > oldBytes && nextUsed > MAX_ACCOUNT_STORAGE) {
          throw new ApiError(413, '账号存储已达 512 MB，请删除不再需要的副本');
        }

        const logResult = logStmt.run(
          userId,
          n.noteId,
          n.filePath,
          n.contentHash,
          deviceId,
          deviceName,
          n.isDeleted,
          n.now,
        );
        const serverSeq = Number(logResult.lastInsertRowid);

        noteUpsert.run(
          n.noteId,
          userId,
          n.filePath,
          n.contentHash,
          n.content,
          n.isDeleted,
          serverSeq,
          n.now,
        );
        usedBytes = nextUsed;
        if (isNew) noteCount += 1;
        results.push({ note_id: n.noteId, server_seq: serverSeq });
      }

      const cutoff = this.db
        .prepare(
          'SELECT seq FROM server_changelog WHERE user_id = ? ORDER BY seq DESC LIMIT 1 OFFSET ?',
        )
        .get(userId, MAX_USER_CHANGELOG) as { seq: number } | undefined;
      if (cutoff) {
        this.db
          .prepare('DELETE FROM server_changelog WHERE user_id = ? AND seq <= ?')
          .run(userId, cutoff.seq);
      }

      this.db.exec('COMMIT');
      return results;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }
}
