import { webview } from '@kit.ArkWeb';
import { window } from '@kit.ArkUI';
import { trustedApp } from '../files/FilePolicy';

export const UI_BRIDGE_PERMISSION = '{"javascriptProxyPermission":{"urlPermissionList":' +
  '[{"scheme":"https","host":"codesip-local.invalid","port":"","path":""}]}}';

interface ThemeColors {
  background: string;
  content: string;
}

const PAPER_LIGHT: ThemeColors = { background: '#F8F6F0', content: '#1C1B18' };
const SEPIA_PARCHMENT: ThemeColors = { background: '#EFE6D5', content: '#2A241B' };
const WARM_SLATE: ThemeColors = { background: '#141518', content: '#E5FFFFFF' };

export function resolveThemeColors(theme: string): ThemeColors {
  if (theme === 'warm-slate') return WARM_SLATE;
  if (theme === 'sepia-parchment') return SEPIA_PARCHMENT;
  return PAPER_LIGHT;
}

class WindowThemeController {
  private mainWindow?: window.Window;
  private currentTheme: string = 'paper-light';

  bind(win: window.Window): void {
    this.mainWindow = win;
    this.apply(this.currentTheme);
  }

  theme(): string {
    return this.currentTheme;
  }

  apply(theme: string): void {
    const normalized = theme === 'warm-slate' || theme === 'sepia-parchment' ? theme : 'paper-light';
    this.currentTheme = normalized;
    this.applyColors(resolveThemeColors(normalized));
  }

  applyPreview(): void {
    this.applyColors(PAPER_LIGHT);
  }

  restoreAppTheme(): void {
    this.applyColors(resolveThemeColors(this.currentTheme));
  }

  private applyColors(colors: ThemeColors): void {
    AppStorage.setOrCreate('codesipBarColor', colors.background);
    const win = this.mainWindow;
    if (!win) return;
    try {
      win.setWindowBackgroundColor(colors.background);
    } catch (_) {}
    try {
      win.setWindowSystemBarProperties({
        statusBarColor: colors.background,
        statusBarContentColor: colors.content,
        navigationBarColor: colors.background,
        navigationBarContentColor: colors.content,
      }).catch(() => {});
    } catch (_) {}
  }
}

export const windowTheme = new WindowThemeController();

export class UiBridge {
  private controller: webview.WebviewController;

  constructor(controller: webview.WebviewController) {
    this.controller = controller;
  }

  private allowed(): boolean {
    try {
      return trustedApp(this.controller.getUrl()) &&
        trustedApp(this.controller.getLastJavascriptProxyCallingFrameUrl());
    } catch (_) {
      return false;
    }
  }

  version(): number {
    return this.allowed() ? 1 : 0;
  }

  setTheme(theme: string): boolean {
    if (!this.allowed() || typeof theme !== 'string') return false;
    windowTheme.apply(theme);
    return true;
  }
}
