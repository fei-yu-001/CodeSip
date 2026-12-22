import type { ReaderTheme } from './readerState';

export type WallpaperPresetId =
  | 'none'
  | 'dawn-lake'
  | 'sunset-woods'
  | 'snow-moss'
  | 'glacier-ripple'
  | 'bamboo-rain'
  | 'starry-pine'
  | 'custom';

export type WallpaperScope = 'all' | 'home';

export interface WallpaperPreset {
  id: Exclude<WallpaperPresetId, 'none' | 'custom'>;
  name: string;
  nameEn: string;
  detail: string;
  detailEn: string;
  recommendedTheme: ReaderTheme;
  url: string;
  thumb: string;
}

export interface WallpaperSettings {
  id: WallpaperPresetId;
  customLabel?: string;
  blur: number;
  intensity: number;
  scope: WallpaperScope;
}

export interface StoredCustomWallpaper {
  dataUrl: string;
  thumbUrl: string;
  label: string;
  updatedAt: number;
}

export const WALLPAPER_PRESETS: readonly WallpaperPreset[] = [
  {
    id: 'dawn-lake',
    name: '晨曦湖光',
    nameEn: 'Dawn Lake',
    detail: '雪山松林与清晨湖影',
    detailEn: 'Alpine sunrise reflections',
    recommendedTheme: 'paper-light',
    url: '/art/wp-dawn-lake.webp',
    thumb: '/art/wp-dawn-lake-thumb.webp',
  },
  {
    id: 'sunset-woods',
    name: '落日檀林',
    nameEn: 'Sunset Woods',
    detail: '金色斜阳穿透秋日杉林',
    detailEn: 'Golden hour forest light',
    recommendedTheme: 'sepia-parchment',
    url: '/art/wp-sunset-woods.webp',
    thumb: '/art/wp-sunset-woods-thumb.webp',
  },
  {
    id: 'bamboo-rain',
    name: '竹影茶窗',
    nameEn: 'Bamboo Mist',
    detail: '江南雨后青竹与温润雾岚',
    detailEn: 'Misty celadon bamboo courtyard',
    recommendedTheme: 'paper-light',
    url: '/art/wp-bamboo-rain.webp',
    thumb: '/art/wp-bamboo-rain-thumb.webp',
  },
  {
    id: 'snow-moss',
    name: '暮雪青苔',
    nameEn: 'Snow Moss',
    detail: '静谧雾雪与苍翠冷杉',
    detailEn: 'Quiet snow-dusted evergreens',
    recommendedTheme: 'paper-light',
    url: '/art/wp-snow-moss.webp',
    thumb: '/art/wp-snow-moss-thumb.webp',
  },
  {
    id: 'glacier-ripple',
    name: '冰川微澜',
    nameEn: 'Glacier Ripple',
    detail: '澄澈蓝冰与静谧雪湖',
    detailEn: 'Crisp glacier lake calm',
    recommendedTheme: 'paper-light',
    url: '/art/wp-glacier-ripple.webp',
    thumb: '/art/wp-glacier-ripple-thumb.webp',
  },
  {
    id: 'starry-pine',
    name: '星夜松涛',
    nameEn: 'Starry Pine',
    detail: '静谧深蓝星河与暗夜松影',
    detailEn: 'Tranquil night alpine pines',
    recommendedTheme: 'warm-slate',
    url: '/art/wp-starry-pine.webp',
    thumb: '/art/wp-starry-pine-thumb.webp',
  },
];

export const DEFAULT_WALLPAPER: WallpaperSettings = {
  id: 'none',
  blur: 2,
  intensity: 0.78,
  scope: 'all',
};

const STORAGE_KEY = 'codesip:wallpaper';
const CUSTOM_DB = 'codesip-appearance';
const CUSTOM_STORE = 'wallpapers';
const CUSTOM_RECORD_KEY = 'custom-photo';
const ALLOWED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
]);
const ALLOWED_IMAGE_EXT = /\.(jpe?g|png|webp|avif|gif)$/i;
export const MAX_WALLPAPER_UPLOAD_BYTES = 16 * 1024 * 1024;
const MAX_MAIN_EDGE = 1600;
const MAX_THUMB_EDGE = 360;

const VALID_IDS = new Set<string>([
  'none',
  'custom',
  ...WALLPAPER_PRESETS.map((preset) => preset.id),
]);

function clamp(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

export function presetById(id: WallpaperPresetId): WallpaperPreset | undefined {
  return WALLPAPER_PRESETS.find((preset) => preset.id === id);
}

export function readWallpaperSettings(): WallpaperSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_WALLPAPER;
    const parsed = JSON.parse(raw) as Partial<WallpaperSettings>;
    const id = typeof parsed.id === 'string' && VALID_IDS.has(parsed.id)
      ? (parsed.id as WallpaperPresetId)
      : 'none';
    return {
      id,
      customLabel:
        typeof parsed.customLabel === 'string' ? parsed.customLabel.slice(0, 32) : undefined,
      blur: Math.round(clamp(Number(parsed.blur), 0, 24, DEFAULT_WALLPAPER.blur)),
      intensity: Number(
        clamp(Number(parsed.intensity), 0.25, 1, DEFAULT_WALLPAPER.intensity).toFixed(2),
      ),
      scope: parsed.scope === 'home' ? 'home' : 'all',
    };
  } catch {
    return DEFAULT_WALLPAPER;
  }
}

export function writeWallpaperSettings(settings: WallpaperSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /* Appearance changes stay active for the current session even if storage is unavailable. */
  }
}

export function validateWallpaperFile(file: Pick<File, 'name' | 'type' | 'size'>): void {
  const mimeOk = file.type ? ALLOWED_IMAGE_TYPES.has(file.type.toLowerCase()) : false;
  const extOk = ALLOWED_IMAGE_EXT.test(file.name || '');
  if (!mimeOk && !extOk) {
    throw new Error('请选择 JPG、PNG、WebP、AVIF 或 GIF 格式的照片');
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    throw new Error('所选图片为空，请重新选择');
  }
  if (file.size > MAX_WALLPAPER_UPLOAD_BYTES) {
    throw new Error('照片不能超过 16 MB');
  }
}

function openAppearanceDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(CUSTOM_DB, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(CUSTOM_STORE)) {
          db.createObjectStore(CUSTOM_STORE);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function loadCustomWallpaper(): Promise<StoredCustomWallpaper | null> {
  const db = await openAppearanceDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(CUSTOM_STORE, 'readonly');
      const req = tx.objectStore(CUSTOM_STORE).get(CUSTOM_RECORD_KEY);
      req.onsuccess = () => {
        const value = req.result as Partial<StoredCustomWallpaper> | undefined;
        if (
          value &&
          typeof value.dataUrl === 'string' &&
          value.dataUrl.startsWith('data:image/') &&
          typeof value.thumbUrl === 'string' &&
          value.thumbUrl.startsWith('data:image/')
        ) {
          resolve({
            dataUrl: value.dataUrl,
            thumbUrl: value.thumbUrl,
            label: typeof value.label === 'string' ? value.label : '我的照片',
            updatedAt: typeof value.updatedAt === 'number' ? value.updatedAt : Date.now(),
          });
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
      tx.onabort = () => db.close();
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function saveCustomWallpaper(photo: StoredCustomWallpaper): Promise<boolean> {
  const db = await openAppearanceDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(CUSTOM_STORE, 'readwrite');
      tx.objectStore(CUSTOM_STORE).put(photo, CUSTOM_RECORD_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function clearCustomWallpaper(): Promise<void> {
  const db = await openAppearanceDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(CUSTOM_STORE, 'readwrite');
      tx.objectStore(CUSTOM_STORE).delete(CUSTOM_RECORD_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new Error('无法读取所选照片'));
    reader.onerror = () => reject(new Error('无法读取所选照片'));
    reader.readAsDataURL(blob);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('无法解析这张照片，请换一张常见格式图片'));
    img.src = src;
  });
}

function encodeScaled(image: HTMLImageElement, maxEdge: number, quality: number): string {
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  if (!width || !height) throw new Error('图片尺寸无效');
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const targetW = Math.max(1, Math.round(width * scale));
  const targetH = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('浏览器不支持图片处理');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, targetW, targetH);
  const webp = canvas.toDataURL('image/webp', quality);
  if (webp.startsWith('data:image/webp')) return webp;
  return canvas.toDataURL('image/jpeg', quality);
}

export async function prepareCustomWallpaper(file: File): Promise<StoredCustomWallpaper> {
  validateWallpaperFile(file);
  const label = file.name.replace(/\.[^.]+$/, '').trim().slice(0, 20) || '我的照片';
  const rawUrl = await readAsDataUrl(file);
  const image = await loadImage(rawUrl);
  const dataUrl = encodeScaled(image, MAX_MAIN_EDGE, 0.86);
  const thumbUrl = encodeScaled(image, MAX_THUMB_EDGE, 0.78);
  return {
    dataUrl,
    thumbUrl,
    label,
    updatedAt: Date.now(),
  };
}

export function resolveWallpaperUrl(
  settings: WallpaperSettings,
  custom: StoredCustomWallpaper | null,
): string {
  if (settings.id === 'none') return '';
  if (settings.id === 'custom') return custom?.dataUrl || '';
  return presetById(settings.id)?.url || '';
}

export function applyWallpaperToDocument(
  settings: WallpaperSettings,
  custom: StoredCustomWallpaper | null,
  isReading: boolean,
): void {
  const root = document.documentElement;
  const url = resolveWallpaperUrl(settings, custom);
  const visible = Boolean(url) && (settings.scope === 'all' || !isReading);
  if (visible) {
    root.setAttribute('data-wallpaper', 'active');
    root.setAttribute('data-wallpaper-scope', settings.scope);
    root.style.setProperty('--app-wallpaper-url', `url("${url}")`);
    root.style.setProperty('--app-wallpaper-blur', `${settings.blur}px`);
    root.style.setProperty('--app-wallpaper-strength', String(settings.intensity));
  } else {
    root.removeAttribute('data-wallpaper');
    root.removeAttribute('data-wallpaper-scope');
    root.style.removeProperty('--app-wallpaper-url');
    root.style.removeProperty('--app-wallpaper-blur');
    root.style.removeProperty('--app-wallpaper-strength');
  }
}
