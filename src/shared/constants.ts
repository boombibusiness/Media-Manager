import type {
  AppSettings,
  FilterSettings,
  ProjectTemplate,
  RemoveBgModelSpec,
} from './types';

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
  autoFillClipStartFromUrl: false,
  duplicateMode: 'ask',
  duplicateScope: 'project',
  tiktokSlideshowAudio: false,
  aeTranscodeEnabled: false,
  aeTranscodeScope: '4k',
  aeTranscodeCodec: 'h264_high',
  aeTranscodeNvenc: false,
  aeTranscodeOriginal: 'replace',
  showMediaLogsTab: true,
  showHotlinksTab: true,
  showRemoveBgTab: true,
  removeBgModelId: 'inspyrenet-ultra',
  showClipperTab: true,
  clipperTempDir: '',
  clipperSaveSourceDir: '',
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

export const REMOVEBG_MODELS: RemoveBgModelSpec[] = [
  {
    id: 'inspyrenet-ultra',
    name: 'InSPyReNet Ultra',
    badge: 'Recommended',
    subtitle: 'For fast, general usage: clean edges on portraits & subjects.',
    approxSizeMB: 395,
    fileName: 'inspyrenet-swinb-plus-ultra.onnx',
    url: 'https://huggingface.co/OS-Software/InSPyReNet-SwinB-Plus-Ultra-ONNX/resolve/main/onnx/model.onnx',
    inputSize: 1024,
    preprocess: 'imagenet',
    postprocess: 'auto',
  },
  {
    id: 'birefnet-general',
    name: 'BiRefNet General',
    badge: 'Max Detail',
    subtitle: 'For more detailed usage: gives the best results; use when the other model misses fine details.',
    approxSizeMB: 928,
    fileName: 'BiRefNet-general-epoch_244.onnx',
    url: 'https://github.com/danielgatis/rembg/releases/download/v0.0.0/BiRefNet-general-epoch_244.onnx',
    inputSize: 1024,
    preprocess: 'imagenet',
    postprocess: 'auto',
  },
];

export const LEGACY_REMOVEBG_FILENAMES = [
  'isnet-general-use.onnx',
  'birefnet-lite-web.onnx',
];

export const REMOVEBG_SUPPORTED_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp'];
export const CLIPPER_SUPPORTED_EXTENSIONS = ['.mp4', '.mov', '.mkv', '.webm', '.m4v', '.avi'];

export const MEDIA_PROTOCOL = 'mm-file';
