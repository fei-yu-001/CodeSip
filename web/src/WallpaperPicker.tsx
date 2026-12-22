import { useRef, useState, type ChangeEvent, type CSSProperties } from 'react';
import { Check, ImagePlus, Sparkles, Trash2, Upload } from 'lucide-react';
import type { AppLang } from './i18n';
import type { ReaderTheme } from './readerState';
import {
  WALLPAPER_PRESETS,
  prepareCustomWallpaper,
  type StoredCustomWallpaper,
  type WallpaperPreset,
  type WallpaperSettings,
} from './wallpaperTheme';

export interface WallpaperPickerProps {
  lang?: AppLang;
  compact?: boolean;
  wallpaper: WallpaperSettings;
  customPhoto: StoredCustomWallpaper | null;
  onSelectPreset: (preset: WallpaperPreset) => void;
  onSelectNone: () => void;
  onSelectCustom: () => void;
  onUploadCustom: (photo: StoredCustomWallpaper) => Promise<void> | void;
  onRemoveCustom: () => Promise<void> | void;
  onUpdateSettings: (patch: Partial<WallpaperSettings>) => void;
}

export default function WallpaperPicker({
  lang = 'zh',
  compact = false,
  wallpaper,
  customPhoto,
  onSelectPreset,
  onSelectNone,
  onSelectCustom,
  onUploadCustom,
  onRemoveCustom,
  onUpdateSettings,
}: WallpaperPickerProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const en = lang === 'en';
  const hasWallpaper = wallpaper.id !== 'none' && (wallpaper.id !== 'custom' || !!customPhoto);
  const blurPct = Math.round((wallpaper.blur / 24) * 100);
  const strengthPct = Math.round(((wallpaper.intensity - 0.25) / 0.75) * 100);

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || uploading) return;
    setError('');
    setUploading(true);
    try {
      const prepared = await prepareCustomWallpaper(file);
      await onUploadCustom(prepared);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : en ? 'Failed to load photo' : '无法读取照片');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className={`wp-picker${compact ? ' wp-picker-compact' : ''}`}>
      <div className="wp-section-head">
        <span className="wp-section-title">{en ? 'Wallpaper Themes' : '壁纸主题'}</span>
        <span className="wp-section-hint">
          {en ? 'Stored locally · works offline' : '仅存本机 · 离线可用'}
        </span>
      </div>

      <div className="wp-grid" role="group" aria-label={en ? 'Wallpaper presets' : '壁纸主题选择'}>
        <button
          type="button"
          className={`wp-tile wp-tile-none${wallpaper.id === 'none' ? ' active' : ''}`}
          aria-pressed={wallpaper.id === 'none'}
          onClick={onSelectNone}
        >
          <span className="wp-thumb wp-thumb-none" aria-hidden="true">
            <Sparkles size={16} />
          </span>
          <span className="wp-tile-label">{en ? 'Pure Paper' : '纯净素笺'}</span>
          {wallpaper.id === 'none' && (
            <span className="wp-check" aria-hidden="true">
              <Check size={10} />
            </span>
          )}
        </button>

        {WALLPAPER_PRESETS.map((preset) => {
          const selected = wallpaper.id === preset.id;
          const label = en ? preset.nameEn : preset.name;
          return (
            <button
              key={preset.id}
              type="button"
              className={`wp-tile${selected ? ' active' : ''}`}
              aria-pressed={selected}
              title={en ? preset.detailEn : preset.detail}
              onClick={() => onSelectPreset(preset)}
            >
              <span
                className="wp-thumb"
                style={{ backgroundImage: `url("${preset.thumb}")` }}
                aria-hidden="true"
              />
              <span className="wp-tile-label">{label}</span>
              {selected && (
                <span className="wp-check" aria-hidden="true">
                  <Check size={10} />
                </span>
              )}
            </button>
          );
        })}

        {customPhoto ? (
          <button
            type="button"
            className={`wp-tile wp-tile-custom${wallpaper.id === 'custom' ? ' active' : ''}`}
            aria-pressed={wallpaper.id === 'custom'}
            title={customPhoto.label}
            onClick={onSelectCustom}
          >
            <span
              className="wp-thumb"
              style={{ backgroundImage: `url("${customPhoto.thumbUrl}")` }}
              aria-hidden="true"
            />
            <span className="wp-tile-label">{customPhoto.label || (en ? 'My Photo' : '我的照片')}</span>
            {wallpaper.id === 'custom' && (
              <span className="wp-check" aria-hidden="true">
                <Check size={10} />
              </span>
            )}
          </button>
        ) : (
          <button
            type="button"
            className="wp-tile wp-tile-upload"
            disabled={uploading}
            onClick={() => inputRef.current?.click()}
          >
            <span className="wp-thumb wp-thumb-upload" aria-hidden="true">
              <ImagePlus size={18} />
            </span>
            <span className="wp-tile-label">
              {uploading ? (en ? 'Loading…' : '处理中…') : en ? 'My Photo' : '上传照片'}
            </span>
          </button>
        )}
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/avif,image/gif"
        aria-label={en ? 'Upload custom wallpaper photo' : '选择自定义壁纸照片'}
        hidden
        onChange={(event) => void handleFile(event)}
      />

      {customPhoto && (
        <div className="wp-photo-actions">
          <button
            type="button"
            className="wp-action-btn"
            disabled={uploading}
            onClick={() => inputRef.current?.click()}
          >
            <Upload size={13} aria-hidden="true" />
            <span>
              {uploading
                ? en
                  ? 'Processing photo…'
                  : '正在压缩处理…'
                : en
                  ? 'Change Photo'
                  : '更换自定义照片'}
            </span>
          </button>
          <button
            type="button"
            className="wp-action-btn wp-action-danger"
            aria-label={en ? 'Remove custom photo' : '移除自定义照片'}
            onClick={() => void onRemoveCustom()}
          >
            <Trash2 size={13} aria-hidden="true" />
            <span>{en ? 'Remove' : '移除'}</span>
          </button>
        </div>
      )}

      {error && (
        <p className="wp-error" role="alert">
          {error}
        </p>
      )}

      {hasWallpaper && !compact && (
        <div className="wp-controls">
          <label className="wp-slider-row">
            <span className="wp-slider-head">
              <span>{en ? 'Soft Blur' : '背景柔焦'}</span>
              <strong>{wallpaper.blur}px</strong>
            </span>
            <input
              type="range"
              min={0}
              max={24}
              step={1}
              value={wallpaper.blur}
              aria-label={en ? 'Wallpaper blur' : '背景柔焦'}
              style={{ '--wp-pct': `${blurPct}%` } as CSSProperties}
              onChange={(event) => onUpdateSettings({ blur: Number(event.target.value) })}
            />
          </label>

          <label className="wp-slider-row">
            <span className="wp-slider-head">
              <span>{en ? 'Atmosphere' : '画面浓度'}</span>
              <strong>{Math.round(wallpaper.intensity * 100)}%</strong>
            </span>
            <input
              type="range"
              min={0.25}
              max={1}
              step={0.05}
              value={wallpaper.intensity}
              aria-label={en ? 'Wallpaper atmosphere' : '画面浓度'}
              style={{ '--wp-pct': `${strengthPct}%` } as CSSProperties}
              onChange={(event) => onUpdateSettings({ intensity: Number(event.target.value) })}
            />
          </label>

          <div className="wp-scope-row">
            <span>{en ? 'Display on' : '壁纸范围'}</span>
            <div className="settings-segmented" role="group" aria-label={en ? 'Wallpaper scope' : '壁纸范围'}>
              <button
                type="button"
                className={`settings-seg-btn${wallpaper.scope === 'all' ? ' active' : ''}`}
                aria-pressed={wallpaper.scope === 'all'}
                onClick={() => onUpdateSettings({ scope: 'all' })}
              >
                {en ? 'All Pages' : '首页与阅读'}
              </button>
              <button
                type="button"
                className={`settings-seg-btn${wallpaper.scope === 'home' ? ' active' : ''}`}
                aria-pressed={wallpaper.scope === 'home'}
                onClick={() => onUpdateSettings({ scope: 'home' })}
              >
                {en ? 'Home Only' : '仅首页'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function wallpaperSummary(
  wallpaper: WallpaperSettings,
  customPhoto: StoredCustomWallpaper | null,
  themeName: string,
  lang: AppLang,
): string {
  if (wallpaper.id === 'none') return themeName;
  if (wallpaper.id === 'custom') {
    const label = customPhoto?.label || wallpaper.customLabel || (lang === 'en' ? 'My Photo' : '我的照片');
    return `${themeName} · ${label}`;
  }
  const preset = WALLPAPER_PRESETS.find((item) => item.id === wallpaper.id);
  if (!preset) return themeName;
  return `${themeName} · ${lang === 'en' ? preset.nameEn : preset.name}`;
}

export type ThemePresetSelection = {
  theme: ReaderTheme;
  wallpaper: WallpaperSettings;
};
