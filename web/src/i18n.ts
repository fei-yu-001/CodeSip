import type { LibraryKind } from '../../shared/types';
import type { ReaderTheme } from './readerState';
import { storeEdition } from './edition';

export type AppLang = 'zh' | 'en';

export function readLang(): AppLang {
  try {
    return localStorage.getItem('codesip:lang') === 'en' ? 'en' : 'zh';
  } catch {
    return 'zh';
  }
}

export function applyLang(lang: AppLang): void {
  try {
    localStorage.setItem('codesip:lang', lang);
  } catch {
    /* Keep language switching functional even when storage is restricted. */
  }
  document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
}

export interface UiCopy {
  notesTitle: string;
  codeTitle: string;
  notesShort: string;
  codeShort: string;
  assistant: string;
  connect: string;
  sync: string;
  syncing: string;
  syncTitle: string;
  accountLabel: string;
  logoutLabel: string;
  lanFull: string;
  lanShort: string;
  importNotes: string;
  importCode: string;
  importShort: string;
  searchPlaceholder: string;
  recentUpdated: string;
  loadingLibraries: string;
  libraryCount: (n: number, kind: LibraryKind) => string;
  settingsTitle: string;
  groupGeneral: string;
  groupStorage: string;
  groupAbout: string;
  themeLabel: string;
  themes: Record<ReaderTheme, string>;
  languageLabel: string;
  localLibrariesLabel: string;
  localSummary: (notesCount: number, codeCount: number) => string;
  storageModeLabel: string;
  storageLocal: string;
  storageSynced: string;
  privacyLabel: string;
  privacyCollapsed: string;
  privacyExpanded: string;
  privacyBody: string;
  versionLicenseLabel: string;
  checkUpdateLabel: string;
}

export const UI_COPY: Record<AppLang, UiCopy> = {
  zh: {
    notesTitle: '学习笔记',
    codeTitle: '代码项目',
    notesShort: '学习笔记',
    codeShort: '代码项目',
    assistant: storeEdition ? '' : '阅读助手',
    connect: storeEdition ? '' : '连接',
    sync: storeEdition ? '' : '同步',
    syncing: storeEdition ? '' : '同步中',
    syncTitle: storeEdition ? '' : '同步云端更新和本机修改',
    accountLabel: storeEdition ? '' : '账号与退出',
    logoutLabel: storeEdition ? '' : '退出登录',
    lanFull: storeEdition ? '' : '局域网同步',
    lanShort: storeEdition ? '' : '局域网',
    importNotes: '导入笔记',
    importCode: '导入项目',
    importShort: '导入',
    searchPlaceholder: '搜索…',
    recentUpdated: '最近更新',
    loadingLibraries: '正在整理你的资料…',
    libraryCount: (n, kind) => `${n} ${kind === 'code' ? '个项目' : '个笔记库'}`,
    settingsTitle: '系统设置',
    groupGeneral: '通用',
    groupStorage: '本机存储',
    groupAbout: '关于 CodeSip',
    themeLabel: '外观主题',
    themes: {
      'paper-light': '纸白',
      'sepia-parchment': '羊皮纸',
      'warm-slate': '深色',
    },
    languageLabel: '界面语言',
    localLibrariesLabel: '本机资料库',
    localSummary: (notesCount, codeCount) => `${notesCount} 个笔记库 · ${codeCount} 个项目`,
    storageModeLabel: '存储模式',
    storageLocal: '仅本机存储',
    storageSynced: '已连同步服务器',
    privacyLabel: '隐私说明',
    privacyCollapsed: '纯本机存储',
    privacyExpanded: '收起',
    privacyBody:
      'CodeSip 采用本地优先架构，你的笔记、代码、批注与编辑版仅保存在当前设备中，不收集或上传任何个人隐私数据。',
    versionLicenseLabel: '版本与协议',
    checkUpdateLabel: '检查应用更新',
  },
  en: {
    notesTitle: 'Notes',
    codeTitle: 'Code',
    notesShort: 'Notes',
    codeShort: 'Code',
    assistant: storeEdition ? '' : 'Assistant',
    connect: storeEdition ? '' : 'Connect',
    sync: storeEdition ? '' : 'Sync',
    syncing: storeEdition ? '' : 'Syncing',
    syncTitle: storeEdition ? '' : 'Sync cloud updates and local changes',
    accountLabel: storeEdition ? '' : 'Account & Sign Out',
    logoutLabel: storeEdition ? '' : 'Sign out',
    lanFull: storeEdition ? '' : 'LAN Sync',
    lanShort: storeEdition ? '' : 'LAN',
    importNotes: 'Import Notes',
    importCode: 'Import Project',
    importShort: 'Import',
    searchPlaceholder: 'Search…',
    recentUpdated: 'Recent',
    loadingLibraries: 'Organizing libraries…',
    libraryCount: (n, kind) =>
      `${n} ${kind === 'code' ? (n === 1 ? 'project' : 'projects') : n === 1 ? 'library' : 'libraries'}`,
    settingsTitle: 'Settings',
    groupGeneral: 'General',
    groupStorage: 'Storage',
    groupAbout: 'About CodeSip',
    themeLabel: 'Theme',
    themes: {
      'paper-light': 'Paper',
      'sepia-parchment': 'Sepia',
      'warm-slate': 'Dark',
    },
    languageLabel: 'Language',
    localLibrariesLabel: 'Local Libraries',
    localSummary: (notesCount, codeCount) => `${notesCount} notes · ${codeCount} code`,
    storageModeLabel: 'Storage Mode',
    storageLocal: 'On-device only',
    storageSynced: 'Cloud synced',
    privacyLabel: 'Privacy',
    privacyCollapsed: 'Local-first',
    privacyExpanded: 'Hide',
    privacyBody:
      'CodeSip is local-first. Your notes, code, annotations, and personal edits stay on your device without collecting or uploading personal data.',
    versionLicenseLabel: 'Version & License',
    checkUpdateLabel: 'Check for Updates',
  },
};
