export interface QiqiUsageEntry {
  id: string;
  timestamp: number;
  model: string;
  promptTokens: number;
  completionTokens: number;
  estimated: boolean;
  ttftMs: number;
  durationMs: number;
}

const STORAGE_KEY = 'codesip:qiqi:usage:v1';
const MAX_ENTRIES = 200;

function readStorage(): Storage | undefined {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : undefined;
  } catch {
    return undefined;
  }
}

export function loadQiqiUsage(): QiqiUsageEntry[] {
  const storage = readStorage();
  if (!storage) return [];
  try {
    const raw = JSON.parse(storage.getItem(STORAGE_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw
      .filter(
        (item): item is QiqiUsageEntry =>
          !!item &&
          typeof item.id === 'string' &&
          typeof item.timestamp === 'number' &&
          Number.isFinite(item.timestamp) &&
          typeof item.model === 'string' &&
          typeof item.promptTokens === 'number' &&
          typeof item.completionTokens === 'number' &&
          typeof item.ttftMs === 'number' &&
          typeof item.durationMs === 'number',
      )
      .slice(0, MAX_ENTRIES);
  } catch {
    return [];
  }
}

export function recordQiqiUsage(entry: Omit<QiqiUsageEntry, 'id'>): void {
  const storage = readStorage();
  if (!storage) return;
  try {
    const id =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const next: QiqiUsageEntry[] = [{ id, ...entry }, ...loadQiqiUsage()].slice(0, MAX_ENTRIES);
    storage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* Best-effort local usage telemetry. */
  }
}

export function clearQiqiUsage(): void {
  const storage = readStorage();
  if (!storage) return;
  try {
    storage.removeItem(STORAGE_KEY);
  } catch {
    /* Ignore restricted storage failures. */
  }
}

export function formatTokenCount(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '0';
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}K`;
  return String(Math.round(count));
}

function localDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function buildDailyUsageBars(
  entries: QiqiUsageEntry[],
  days = 7,
): Array<{ date: string; label: string; count: number; tokens: number; percent: number }> {
  const buckets = new Map<string, { count: number; tokens: number }>();
  for (const item of entries) {
    const key = localDayKey(new Date(item.timestamp));
    const prev = buckets.get(key) || { count: 0, tokens: 0 };
    prev.count += 1;
    prev.tokens += Math.max(0, item.promptTokens + item.completionTokens);
    buckets.set(key, prev);
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const rows: Array<{ date: string; label: string; count: number; tokens: number }> = [];
  let maxTokens = 0;
  for (let offset = days - 1; offset >= 0; offset--) {
    const d = new Date(today);
    d.setDate(today.getDate() - offset);
    const key = localDayKey(d);
    const label = offset === 0 ? '今天' : `${d.getMonth() + 1}/${d.getDate()}`;
    const bucket = buckets.get(key) || { count: 0, tokens: 0 };
    if (bucket.tokens > maxTokens) maxTokens = bucket.tokens;
    rows.push({ date: key, label, count: bucket.count, tokens: bucket.tokens });
  }

  return rows.map((row) => ({
    ...row,
    percent:
      row.count === 0
        ? 0
        : maxTokens <= 0
          ? 100
          : Math.max(14, Math.round((row.tokens / maxTokens) * 100)),
  }));
}
