import { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Database,
  Globe,
  HardDrive,
  Info,
  Palette,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import Modal from './Modal';
import { UI_COPY, type AppLang } from './i18n';
import type { ReaderTheme } from './readerState';
import WallpaperPicker, { wallpaperSummary } from './WallpaperPicker';
import type {
  StoredCustomWallpaper,
  WallpaperPreset,
  WallpaperSettings,
} from './wallpaperTheme';
import './settings.css';

const THEME_SWATCHES: Array<{ value: ReaderTheme; swatchClass: string }> = [
  { value: 'paper-light', swatchClass: 'swatch-paper' },
  { value: 'sepia-parchment', swatchClass: 'swatch-sepia' },
  { value: 'warm-slate', swatchClass: 'swatch-slate' },
];

export default function SystemSettingsDialog({
  close,
  theme,
  setTheme,
  wallpaper,
  customPhoto,
  onSelectPreset,
  onSelectNone,
  onSelectCustom,
  onUploadCustom,
  onRemoveCustom,
  onUpdateWallpaper,
  lang,
  setLang,
  notesCount,
  codeCount,
  localMode,
  storeEdition,
}: {
  close: () => void;
  theme: ReaderTheme;
  setTheme: (theme: ReaderTheme) => void;
  wallpaper: WallpaperSettings;
  customPhoto: StoredCustomWallpaper | null;
  onSelectPreset: (preset: WallpaperPreset) => void;
  onSelectNone: () => void;
  onSelectCustom: () => void;
  onUploadCustom: (photo: StoredCustomWallpaper) => Promise<void> | void;
  onRemoveCustom: () => Promise<void> | void;
  onUpdateWallpaper: (patch: Partial<WallpaperSettings>) => void;
  lang: AppLang;
  setLang: (lang: AppLang) => void;
  notesCount: number;
  codeCount: number;
  localMode: boolean;
  storeEdition: boolean;
}) {
  const [showThemes, setShowThemes] = useState(false);
  const [showPrivacy, setShowPrivacy] = useState(false);
  const t = UI_COPY[lang];
  const currentSwatch =
    THEME_SWATCHES.find((item) => item.value === theme)?.swatchClass || 'swatch-paper';
  const themeSummary = wallpaperSummary(wallpaper, customPhoto, t.themes[theme], lang);

  return (
    <Modal title={t.settingsTitle} ariaLabel="系统设置" close={close} scrimClassName="settings-scrim">
      <div className="settings-sections">
        <div className="settings-group">
          <p className="settings-group-title">{t.groupGeneral}</p>
          <div className="settings-card">
            <button
              type="button"
              className="settings-row settings-row-interactive"
              aria-expanded={showThemes}
              onClick={() => setShowThemes((prev) => !prev)}
            >
              <span className="settings-row-left">
                <Palette size={17} aria-hidden="true" />
                <span>{t.themeLabel}</span>
              </span>
              <span className="settings-row-right">
                <span className={`settings-swatch ${currentSwatch}`} aria-hidden="true" />
                <span>{themeSummary}</span>
                <ChevronDown
                  size={15}
                  className={showThemes ? 'settings-chevron open' : 'settings-chevron'}
                  aria-hidden="true"
                />
              </span>
            </button>
            {showThemes && (
              <div className="settings-theme-drawer">
                <div className="settings-theme-grid" role="group" aria-label={t.themeLabel}>
                  {THEME_SWATCHES.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      className={`settings-theme-chip${theme === item.value ? ' active' : ''}`}
                      aria-pressed={theme === item.value}
                      onClick={() => setTheme(item.value)}
                    >
                      <span className={`settings-swatch ${item.swatchClass}`} aria-hidden="true" />
                      <span>{t.themes[item.value]}</span>
                    </button>
                  ))}
                </div>
                <WallpaperPicker
                  lang={lang}
                  wallpaper={wallpaper}
                  customPhoto={customPhoto}
                  onSelectPreset={onSelectPreset}
                  onSelectNone={onSelectNone}
                  onSelectCustom={onSelectCustom}
                  onUploadCustom={onUploadCustom}
                  onRemoveCustom={onRemoveCustom}
                  onUpdateSettings={onUpdateWallpaper}
                />
              </div>
            )}

            <div className="settings-row">
              <span className="settings-row-left">
                <Globe size={17} aria-hidden="true" />
                <span>{t.languageLabel}</span>
              </span>
              <div className="settings-segmented" role="group" aria-label={t.languageLabel}>
                <button
                  type="button"
                  className={`settings-seg-btn${lang === 'zh' ? ' active' : ''}`}
                  aria-pressed={lang === 'zh'}
                  onClick={() => setLang('zh')}
                >
                  简体中文
                </button>
                <button
                  type="button"
                  className={`settings-seg-btn${lang === 'en' ? ' active' : ''}`}
                  aria-pressed={lang === 'en'}
                  onClick={() => setLang('en')}
                >
                  English
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="settings-group">
          <p className="settings-group-title">{t.groupStorage}</p>
          <div className="settings-card">
            <div className="settings-row">
              <span className="settings-row-left">
                <HardDrive size={17} aria-hidden="true" />
                <span>{t.localLibrariesLabel}</span>
              </span>
              <span className="settings-row-right">
                <span>{t.localSummary(notesCount, codeCount)}</span>
              </span>
            </div>
            <div className="settings-row">
              <span className="settings-row-left">
                <Database size={17} aria-hidden="true" />
                <span>{t.storageModeLabel}</span>
              </span>
              <span className="settings-row-right">
                <span>{localMode ? t.storageLocal : t.storageSynced}</span>
              </span>
            </div>
          </div>
        </div>

        <div className="settings-group">
          <p className="settings-group-title">{t.groupAbout}</p>
          <div className="settings-card">
            <button
              type="button"
              className="settings-row settings-row-interactive"
              aria-expanded={showPrivacy}
              onClick={() => setShowPrivacy((prev) => !prev)}
            >
              <span className="settings-row-left">
                <ShieldCheck size={17} aria-hidden="true" />
                <span>{t.privacyLabel}</span>
              </span>
              <span className="settings-row-right">
                <span>{showPrivacy ? t.privacyExpanded : t.privacyCollapsed}</span>
                <ChevronDown
                  size={15}
                  className={showPrivacy ? 'settings-chevron open' : 'settings-chevron'}
                  aria-hidden="true"
                />
              </span>
            </button>
            {showPrivacy && <div className="settings-privacy-box">{t.privacyBody}</div>}
            <div className="settings-row">
              <span className="settings-row-left">
                <Info size={17} aria-hidden="true" />
                <span>{t.versionLicenseLabel}</span>
              </span>
              <span className="settings-row-right">
                <span>v0.1.0 · GPL-3.0</span>
              </span>
            </div>
            {!storeEdition && (
              <button
                type="button"
                className="settings-row settings-row-interactive"
                onClick={() => {
                  close();
                  window.dispatchEvent(new Event('codesip:check-update'));
                }}
              >
                <span className="settings-row-left">
                  <RefreshCw size={17} aria-hidden="true" />
                  <span>{t.checkUpdateLabel}</span>
                </span>
                <span className="settings-row-right">
                  <ChevronRight size={15} aria-hidden="true" />
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
