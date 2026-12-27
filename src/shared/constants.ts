import type { AppSettings, FilterSettings } from './types';

export const DEFAULT_SETTINGS: AppSettings = {
  alwaysOnTop: false,
  isolate: false,
  autoOutput: true,
  copyFiles: false,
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
};

export const DEFAULT_FILTERS: FilterSettings = {
  project: 'newest',
  folder: 'newest',
  fav: 'newest',
  log: 'custom',
};

export const DEFAULT_LOG_SLOTS: string[] = [
  'YouTube',
  'X / Twitter',
  'Instagram',
  'Weverse',
  'Pinterest',
  'TikTok',
];

export const MEDIA_PROTOCOL = 'mm-file';
