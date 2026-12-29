import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Check, Plus, RefreshCw, RotateCcw, X } from 'lucide-react';
import { defaultTheme, wallpapers, type ThemeSettings } from './theme';
import { FormField } from '../../shared/ui/FormField';
import { useLiveAnnouncer } from '../../shared/ui/LiveAnnouncer';

const ALLOWED_WALLPAPER_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif']);
const MAX_WALLPAPER_BYTES = 8 * 1024 * 1024;

interface Props {
  theme: ThemeSettings;
  previewTitle: string;
  docked: boolean;
  onChange: (theme: ThemeSettings) => void;
  onClose?: () => void;
}

export default function ThemeWorkshop({ theme, previewTitle, docked, onChange, onClose }: Props) {
  const { announce } = useLiveAnnouncer();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const customUrlRef = useRef<string | null>(null);
  const [uploadError, setUploadError] = useState('');
  const [syncState, setSyncState] = useState<'idle' | 'syncing' | 'synced'>('idle');
  const syncTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (customUrlRef.current) URL.revokeObjectURL(customUrlRef.current);
      if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
    };
  }, []);

  const handleUpload = (file: File | undefined) => {
    if (!file) return;
    setUploadError('');
    if (!ALLOWED_WALLPAPER_TYPES.has(file.type)) {
      setUploadError('仅支持 JPG / PNG / WebP / AVIF 壁纸');
      return;
    }
    if (file.size > MAX_WALLPAPER_BYTES) {
      setUploadError('壁纸文件不能超过 8 MB');
      return;
    }
    const nextUrl = URL.createObjectURL(file);
    if (customUrlRef.current) URL.revokeObjectURL(customUrlRef.current);
    customUrlRef.current = nextUrl;
    const baseName = file.name.replace(/\.[^.]+$/, '').slice(0, 16) || '自定义壁纸';
    onChange({ ...theme, wallpaper: nextUrl, wallpaperLabel: baseName });
  };

  const triggerSync = () => {
    if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
    setSyncState('syncing');
    announce('正在推送至手机与桌面端…', 'polite');
    syncTimerRef.current = window.setTimeout(() => {
      setSyncState('synced');
      announce('已推送至 鸿蒙移动端 (ArkUI) 与桌面端', 'polite');
      syncTimerRef.current = window.setTimeout(() => setSyncState('idle'), 2600);
    }, 520);
  };

  const isCustom = !wallpapers.some((item) => item.url === theme.wallpaper);
  const blurPct = Math.round((theme.blur / 48) * 100);
  const grainPct = Math.round((theme.grain / 0.3) * 100);

  return (
    <aside
      className={`workshop ${docked ? 'workshop-docked' : 'workshop-drawer'} glass`}
      aria-label="壁纸与多端主题"
    >
      <header className="workshop-head">
        <div>
          <h2>壁纸与多端主题</h2>
          <p className="workshop-sub">自定义视觉风格 · 云端多端同步</p>
        </div>
        {onClose && (
          <button className="icon-button" onClick={onClose} aria-label="收起主题面板">
            <X size={15} />
          </button>
        )}
      </header>

      <section className="workshop-section">
        <div className="wallpaper-grid">
          {wallpapers.map((item) => {
            const selected = theme.wallpaper === item.url;
            return (
              <button
                key={item.id}
                type="button"
                className={`wallpaper-tile ${selected ? 'selected' : ''}`}
                onClick={() => onChange({ ...theme, wallpaper: item.url, wallpaperLabel: item.label })}
                aria-label={item.label}
                aria-pressed={selected}
              >
                <span
                  className="wallpaper-thumb"
                  style={{ backgroundImage: `url("${item.thumb}")` }}
                />
                <span className="wallpaper-name">{item.label}</span>
                {selected && (
                  <span className="wallpaper-check" aria-hidden="true">
                    <Check size={10} />
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <FormField
          label="上传自定义壁纸"
          className="form-field"
          labelClassName="sr-only"
          error={uploadError}
          errorClassName="form-error"
        >
          {(controlProps) => (
            <>
              <input
                {...controlProps}
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/avif"
                className="sr-only"
                onChange={(event) => {
                  handleUpload(event.target.files?.[0]);
                  event.target.value = '';
                }}
              />
              <button
                type="button"
                className={`upload-wallpaper-btn ${isCustom ? 'active' : ''}`}
                onClick={() => fileInputRef.current?.click()}
                aria-invalid={controlProps['aria-invalid']}
                aria-describedby={controlProps['aria-describedby']}
              >
                <Plus size={14} />
                <span>{isCustom ? `已选：${theme.wallpaperLabel ?? '自定义壁纸'}` : '上传自定义壁纸'}</span>
              </button>
            </>
          )}
        </FormField>
      </section>

      <section className="workshop-section slider-section">
        <div className="slider-row">
          <label htmlFor="wb-blur">
            外框氛围模糊 (Blur): <strong>{theme.blur}px</strong>
          </label>
          <input
            id="wb-blur"
            type="range"
            min={0}
            max={48}
            step={1}
            value={theme.blur}
            style={{ '--range-pct': `${blurPct}%` } as CSSProperties}
            onChange={(event) => onChange({ ...theme, blur: Number(event.target.value) })}
            aria-label="外框氛围模糊"
          />
        </div>

        <div className="slider-row">
          <label htmlFor="wb-grain">
            纸面肌理颗粒 (Paper Texture): <strong>{Math.round(theme.grain * 100)}%</strong>
          </label>
          <input
            id="wb-grain"
            type="range"
            min={0}
            max={0.3}
            step={0.01}
            value={theme.grain}
            style={{ '--range-pct': `${grainPct}%` } as CSSProperties}
            onChange={(event) => onChange({ ...theme, grain: Number(event.target.value) })}
            aria-label="纸面肌理颗粒"
          />
        </div>
      </section>

      <section className="workshop-section">
        <div className="device-preview-stage" style={{ backgroundImage: `url("${theme.wallpaper}")` }}>
          <div className="device-preview-glow" aria-hidden="true" />
          <div className="phone-mockup" aria-label="手机端阅读预览">
            <span className="phone-island" aria-hidden="true" />
            <div className="phone-screen">
              <div className="phone-screen-top">
                <span className="phone-dot" />
                <span className="phone-chip" />
              </div>
              <strong className="phone-title">{previewTitle}</strong>
              <span className="phone-line" />
              <span className="phone-line short" />
              <span className="phone-code" />
            </div>
          </div>
        </div>
        <p className="sync-status-line">
          {syncState === 'syncing'
            ? '正在推送至手机与桌面端…'
            : syncState === 'synced'
              ? '已推送至 鸿蒙移动端 (ArkUI) 与桌面端'
              : '已同步至 鸿蒙移动端 (ArkUI)'}
        </p>
      </section>

      <section className="workshop-section skin-row">
        <span className="skin-label">代码切片</span>
        <div className="segmented compact">
          <button
            type="button"
            className={theme.codeSkin === 'obsidian' ? 'active' : ''}
            onClick={() => onChange({ ...theme, codeSkin: 'obsidian' })}
          >
            黑曜石
          </button>
          <button
            type="button"
            className={theme.codeSkin === 'paper' ? 'active' : ''}
            onClick={() => onChange({ ...theme, codeSkin: 'paper' })}
          >
            素笺浅纸
          </button>
        </div>
      </section>

      <div className="workshop-foot">
        <button
          type="button"
          className="primary-button wide sync-cta"
          onClick={triggerSync}
          disabled={syncState === 'syncing'}
        >
          <RefreshCw size={14} className={syncState === 'syncing' ? 'spin' : ''} />
          <span>{syncState === 'synced' ? '已同步至多端' : '同步至手机与桌面端'}</span>
        </button>
        <button
          type="button"
          className="text-button reset-link"
          onClick={() => onChange(defaultTheme)}
        >
          <RotateCcw size={12} />
          <span>恢复默认壁纸与参数</span>
        </button>
      </div>
    </aside>
  );
}
