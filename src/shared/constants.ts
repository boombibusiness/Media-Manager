import type { AppSettings, FilterSettings, ProjectTemplate } from './types';

export const DEFAULT_SETTINGS: AppSettings = {
  alwaysOnTop: false,
  isolate: false,
  autoOutput: true,
  copyFiles: false,
  skipZipExtraction: false,
  autoDelZip: true,
  focusExp: true,
  syncLimitFiles: 2000,
  syncLimitMB: 5000,
  browser: 'chrome',
  manualCookiePath: '',
  videoQuality: 'best',
  audioOnly: false,
  videoOnly: false,
  logCardSize: 220,
  clipboardListener: false,
  clipboardMode: 'notify',
  duplicateMode: 'ask',
  duplicateScope: 'project',
  tiktokSlideshowAudio: false,
  aeTranscodeEnabled: false,
  aeTranscodeScope: '4k',
  aeTranscodeCodec: 'h264_high',
  aeTranscodeNvenc: false,
  aeTranscodeOriginal: 'replace',
};

export const DEFAULT_FILTERS: FilterSettings = {
  project: 'newest',
  folder: 'newest',
  fav: 'newest',
  log: 'custom',
  hotlink: 'custom',
};

export const DEFAULT_LOG_SLOTS: string[] = [
  'YouTube',
  'X / Twitter',
  'Instagram',
  'Weverse',
  'Pinterest',
  'TikTok',
];

export const BUILTIN_PROJECT_TEMPLATES: ProjectTemplate[] = [
  {
    id: 'empty',
    name: 'Empty',
    folders: [],
    builtIn: true,
  },
  {
    id: 'standard-edit',
    name: 'Standard Edit',
    folders: ['Footage', 'Audio', 'SFX', 'Graphics', 'Exports'],
    builtIn: false,
  },
];

export const GITHUB_RELEASE_REPO = 'boombibusiness/Media-Manager';
export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const MAX_RECENT_WORKSPACES = 10;

export const MEDIA_PROTOCOL = 'mm-file';
