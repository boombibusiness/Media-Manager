import { create } from 'zustand';
import type {
  AppSettings,
  ClipboardUrlEvent,
  ClipperBatchDoneEvent,
  ClipperExportJobUpdateEvent,
  ClipperExportMode,
  ClipperLoadProgressEvent,
  ClipperOutputMode,
  ClipperVideoInfo,
  DuplicateAction,
  DuplicateMatch,
  FilterSettings,
  GlobalBin,
  HotlinkItem,
  JobUpdateEvent,
  LogMessageEvent,
  MediaLogsState,
  ProjectEntry,
  ProjectTemplate,
  RemoveBgBatchDoneEvent,
  RemoveBgJobUpdateEvent,
  RemoveBgModelProgressEvent,
  RemoveBgModelStatus,
  RemoveBgOutputMode,
  StagedFileItem,
  SubfolderEntry,
  UpdateInfo,
  WorkspaceRecord,
} from '../../shared/types';
import {
  BUILTIN_PROJECT_TEMPLATES,
  DEFAULT_FILTERS,
  DEFAULT_LOG_SLOTS,
  DEFAULT_SETTINGS,
} from '../../shared/constants';
import {
  extractTimestampSecondsFromUrl,
  formatSecondsCanonical,
  parseClipRange,
} from '../../shared/clip-range';
import type { CropRect } from '../../shared/cutout-math';
import { collectV1LocalStorageSnapshot } from '../utils/migration';

export type MainTab = 'downloader' | 'logs' | 'hotlinks' | 'clipper' | 'removebg';
export type DockTab = 'queue' | 'output';
export type SettingsSection = 'general' | 'downloads' | 'auth' | 'templates' | 'about';
export type HelpModalType = 'appNotes' | 'cookie' | 'browser' | 'globalBins' | 'aeCompat' | null;

export interface ClipperClipItem {
  id: string;
  label: string;
  startSec: number;
  endSec: number;
  status: 'staged' | 'queued' | 'exporting' | 'done' | 'error' | 'cancelled';
  progress: number;
  outputPath?: string;
  sizeBytes?: number;
  error?: string;
}

export interface RemoveBgJobItem {
  id: string;
  inputPath: string;
  fileName: string;
  size: number;
  status: 'staged' | 'queued' | 'processing' | 'done' | 'error' | 'cancelled';
  progress: number;
  outputPath?: string;
  provider?: string;
  elapsedMs?: number;
  error?: string;
  completedAt?: number;
  cropRect?: CropRect | null;
}

export interface ConfirmDialogState {
  title: string;
  text: string;
  confirmLabel: string;
  isDanger: boolean;
  onConfirm: () => Promise<void> | void;
}

export interface ActivityJob {
  id: string;
  label: string;
  targetName: string;
  kind: 'url' | 'file' | 'zip';
  status: 'queued' | 'running' | 'transcoding' | 'done' | 'error';
  progress: number;
  detail?: string;
  startedAt: number;
}

export interface PendingDuplicateState {
  kind: 'url' | 'local-file';
  match: DuplicateMatch;
  targetSubfolder: string;
  isAbsolute: boolean;
  activeProjectFolder: string;
  url: string;
  customName: string;
  clipStart?: string;
  clipEnd?: string;
  // For local-file / bulk transfer conflict resolution
  currentFile?: StagedFileItem;
  remainingConflicts?: Array<{ file: StagedFileItem; match: DuplicateMatch }>;
  resolvedFiles?: Array<{ file: StagedFileItem; conflictAction: DuplicateAction }>;
}

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastItem {
  id: string;
  message: string;
  type: 'info' | 'success' | 'warn' | 'error';
  durationMs: number;
  action?: ToastAction;
}

interface AppState {
  // Persisted data
  appVersion: string;
  settings: AppSettings;
  filters: FilterSettings;
  workspacePath: string;
  workspaceReady: boolean;
  workspaces: WorkspaceRecord[];
  templates: ProjectTemplate[];
  defaultTemplateId: string;
  activeProject: { name: string; path: string } | null;
  activeProjectNotesMeta: { hasText: boolean; timestampCount: number };
  projects: ProjectEntry[];
  projectOrder: string[];
  subfolders: SubfolderEntry[];
  folderOrder: string[];
  openNestedFolders: string[];
  bins: GlobalBin[];
  logs: MediaLogsState;
  hotlinks: HotlinkItem[];
  updateInfo: UpdateInfo | null;

  // Remove BG state (lazy-loaded on tab visit)
  removeBgModels: RemoveBgModelStatus[];
  removeBgModelsLoaded: boolean;
  removeBgModelProgress: Record<string, RemoveBgModelProgressEvent>;
  removeBgJobs: RemoveBgJobItem[];
  removeBgOutputMode: RemoveBgOutputMode;
  removeBgOutputDir: string;
  removeBgBatchRunning: boolean;

  // Clipper state
  clipperSource: ClipperVideoInfo | null;
  clipperSourceSaved: boolean;
  clipperLoading: boolean;
  clipperLoadProgress: ClipperLoadProgressEvent | null;
  clipperClips: ClipperClipItem[];
  clipperOutputMode: ClipperOutputMode;
  clipperOutputDir: string;
  clipperExportMode: ClipperExportMode;
  clipperExporting: boolean;
  clipperInSec: number;
  clipperOutSec: number;
  clipperPlayheadSec: number;
  clipperClipLabel: string;
  clipperCustomPlayerHeight: number | null;
  showCloseGuard: boolean;

  // UI layout state
  activeTab: MainTab;
  isDockOpen: boolean;
  dockTab: DockTab;
  dockHeight: number;
  linksInput: string;
  customNameInput: string;
  clipStartInput: string;
  clipEndInput: string;
  stagedFiles: StagedFileItem[];
  clipboardCandidate: ClipboardUrlEvent | null;
  pendingDuplicate: PendingDuplicateState | null;
  logLines: LogMessageEvent[];
  jobs: ActivityJob[];
  progress: number;
  loadingMessage: string | null;
  confirmModal: ConfirmDialogState | null;
  lightboxImage: string | null;
  showSettings: boolean;
  settingsSection: SettingsSection;
  showNotesModal: boolean;
  showUpdateModal: boolean;
  checkingUpdates: boolean;
  helpModal: HelpModalType;
  toasts: ToastItem[];

  // Actions
  initialize: () => Promise<void>;
  pushLog: (message: string, type?: LogMessageEvent['type']) => void;
  appendLogEvent: (event: LogMessageEvent) => void;
  clearLogLines: () => void;
  setProgress: (percent: number, jobId?: string) => void;
  applyJobUpdate: (event: JobUpdateEvent) => void;
  setActiveTab: (tab: MainTab) => void;
  setDockOpen: (open: boolean) => void;
  toggleDock: () => void;
  setDockTab: (tab: DockTab) => void;
  setDockHeight: (height: number) => void;
  setLinksInput: (val: string) => void;
  setCustomNameInput: (val: string) => void;
  setClipStartInput: (val: string) => void;
  setClipEndInput: (val: string) => void;
  clearClipRange: () => void;
  setActiveProjectNotesMeta: (meta: { hasText: boolean; timestampCount: number }) => void;
  addStagedFiles: (files: StagedFileItem[]) => void;
  removeStagedFile: (filePath: string) => void;
  clearMediaInput: () => void;
  clearCompletedJobs: () => void;
  cancelAllDownloads: () => Promise<void>;
  setLoading: (msg: string | null) => void;
  openConfirm: (cfg: ConfirmDialogState) => void;
  closeConfirm: () => void;
  setLightboxImage: (imgPath: string | null) => void;
  setShowSettings: (open: boolean, section?: SettingsSection) => void;
  setSettingsSection: (section: SettingsSection) => void;
  setShowNotesModal: (open: boolean) => void;
  setShowUpdateModal: (open: boolean) => void;
  setHelpModal: (modal: HelpModalType) => void;
  pushToast: (
    message: string,
    type?: ToastItem['type'],
    options?: { action?: ToastAction; durationMs?: number }
  ) => void;
  dismissToast: (id: string) => void;

  // Clipboard & Updates
  handleClipboardUrl: (event: ClipboardUrlEvent) => void;
  acceptClipboardCandidate: () => void;
  dismissClipboardCandidate: () => void;
  setUpdateInfo: (info: UpdateInfo) => void;
  checkForUpdates: (force?: boolean) => Promise<UpdateInfo>;

  // Persisted mutations
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  updateFilters: (patch: Partial<FilterSettings>) => Promise<void>;
  selectWorkspace: () => Promise<void>;
  switchWorkspace: (workspacePath: string) => Promise<void>;
  pinWorkspace: (workspacePath: string, pinned: boolean) => Promise<void>;
  removeWorkspace: (workspacePath: string) => Promise<void>;
  resetToSetup: () => Promise<void>;
  saveTemplates: (templates: ProjectTemplate[], defaultTemplateId: string) => Promise<void>;
  loadProjects: (forceRefresh?: boolean, showSpinner?: boolean) => Promise<void>;
  createAndOpenProject: (name: string, templateId?: string) => Promise<void>;
  openProject: (name: string, projectPath: string) => Promise<void>;
  backToProjects: () => Promise<void>;
  refreshSubfolders: (forceRefresh?: boolean, showSpinner?: boolean) => Promise<void>;
  createSubfolder: (relativePath: string) => Promise<boolean>;
  toggleNestedFolder: (folderName: string) => Promise<void>;
  saveProjectOrder: (order: string[]) => Promise<void>;
  saveFolderOrder: (order: string[]) => Promise<void>;
  deletePath: (targetPath: string, itemName: string, isProject: boolean) => Promise<void>;

  // Global Bins
  refreshBins: (forceRefresh?: boolean | string, showSpinner?: boolean) => Promise<void>;
  setBinsDirect: (bins: GlobalBin[]) => void;
  addBin: () => Promise<void>;
  removeBin: (binPath: string) => Promise<void>;
  reorderBins: (bins: GlobalBin[]) => Promise<void>;

  // Media Logs & Hotlinks
  setLogsState: (logs: MediaLogsState) => void;
  saveLogsState: (logs: MediaLogsState) => Promise<void>;
  saveHotlinks: (hotlinks: HotlinkItem[]) => Promise<void>;

  // Downloads
  runDownload: (targetSubfolder: string, isAbsolute?: boolean) => Promise<void>;
  resolveDuplicate: (action: 'skip' | DuplicateAction) => Promise<void>;

  // Remove BG
  loadRemoveBgModels: () => Promise<void>;
  downloadRemoveBgModel: (modelId: string) => Promise<void>;
  cancelRemoveBgModelDownload: (modelId: string) => Promise<void>;
  deleteRemoveBgModel: (modelId: string) => Promise<void>;
  applyRemoveBgModelProgress: (event: RemoveBgModelProgressEvent) => void;
  addRemoveBgImages: (files: StagedFileItem[]) => void;
  removeRemoveBgJob: (jobId: string) => void;
  clearRemoveBgJobs: (onlyCompleted?: boolean) => void;
  setRemoveBgOutputMode: (mode: RemoveBgOutputMode) => void;
  setRemoveBgOutputDir: (dir: string) => void;
  runRemoveBgBatch: () => Promise<void>;
  cancelRemoveBgBatch: () => Promise<void>;
  applyRemoveBgJobUpdate: (event: RemoveBgJobUpdateEvent) => void;
  applyRemoveBgBatchDone: (event: RemoveBgBatchDoneEvent) => void;
  markRemoveBgJobEdited: (jobId: string, size?: number, cropRect?: CropRect | null) => void;

  // Clipper
  loadClipperLocalFile: (filePath: string) => Promise<void>;
  loadClipperUrl: (url: string) => Promise<void>;
  cancelClipperLoad: () => Promise<void>;
  generateClipperProxy: () => Promise<void>;
  saveClipperFullSource: (destDir: string) => Promise<boolean>;
  clearClipperSource: () => Promise<void>;
  addClipperClip: (clip: { label: string; startSec: number; endSec: number }) => void;
  updateClipperClip: (
    clipId: string,
    patch: Partial<Pick<ClipperClipItem, 'label' | 'startSec' | 'endSec'>>
  ) => void;
  removeClipperClip: (clipId: string) => void;
  clearClipperClips: (onlyCompleted?: boolean) => void;
  setClipperOutputMode: (mode: ClipperOutputMode) => void;
  setClipperOutputDir: (dir: string) => void;
  setClipperExportMode: (mode: ClipperExportMode) => void;
  setClipperInSec: (sec: number) => void;
  setClipperOutSec: (sec: number) => void;
  setClipperPlayheadSec: (sec: number) => void;
  setClipperClipLabel: (label: string) => void;
  setClipperCustomPlayerHeight: (height: number | null) => void;
  setShowCloseGuard: (open: boolean) => void;
  runClipperExport: (options?: { clipIds?: string[]; includeDone?: boolean }) => Promise<void>;
  cancelClipperExport: () => Promise<void>;
  applyClipperLoadProgress: (event: ClipperLoadProgressEvent) => void;
  applyClipperExportUpdate: (event: ClipperExportJobUpdateEvent) => void;
  applyClipperBatchDone: (event: ClipperBatchDoneEvent) => void;
}

let progressResetTimer: number | null = null;

export const useAppStore = create<AppState>((set, get) => ({
  appVersion: '2.0.0',
  settings: { ...DEFAULT_SETTINGS },
  filters: { ...DEFAULT_FILTERS },
  workspacePath: '',
  workspaceReady: false,
  workspaces: [],
  templates: BUILTIN_PROJECT_TEMPLATES.map((t) => ({ ...t, folders: [...t.folders] })),
  defaultTemplateId: 'empty',
  activeProject: null,
  activeProjectNotesMeta: { hasText: false, timestampCount: 0 },
  projects: [],
  projectOrder: [],
  subfolders: [],
  folderOrder: [],
  openNestedFolders: [],
  bins: [],
  logs: { slots: [...DEFAULT_LOG_SLOTS], data: {} },
  hotlinks: [],
  updateInfo: null,

  removeBgModels: [],
  removeBgModelsLoaded: false,
  removeBgModelProgress: {},
  removeBgJobs: [],
  removeBgOutputMode: 'alongside',
  removeBgOutputDir: '',
  removeBgBatchRunning: false,

  clipperSource: null,
  clipperSourceSaved: false,
  clipperLoading: false,
  clipperLoadProgress: null,
  clipperClips: [],
  clipperOutputMode: 'alongside',
  clipperOutputDir: '',
  clipperExportMode: 'clean_h264',
  clipperExporting: false,
  clipperInSec: 0,
  clipperOutSec: 0,
  clipperPlayheadSec: 0,
  clipperClipLabel: '',
  clipperCustomPlayerHeight: null,
  showCloseGuard: false,

  activeTab: 'downloader',
  isDockOpen: false,
  dockTab: 'queue',
  dockHeight: 212,
  linksInput: '',
  customNameInput: '',
  clipStartInput: '',
  clipEndInput: '',
  stagedFiles: [],
  clipboardCandidate: null,
  pendingDuplicate: null,
  logLines: [
    {
      id: 'init',
      message: 'System ready. Awaiting inputs...',
      type: 'normal',
      timestamp: Date.now(),
    },
  ],
  jobs: [],
  progress: 0,
  loadingMessage: null,
  confirmModal: null,
  lightboxImage: null,
  showSettings: false,
  settingsSection: 'general',
  showNotesModal: false,
  showUpdateModal: false,
  checkingUpdates: false,
  helpModal: null,
  toasts: [],

  initialize: async () => {
    set({ loadingMessage: 'Loading workspace...' });
    try {
      let initData = await window.api.init();
      if (initData.needsV1Migration) {
        const snapshot = collectV1LocalStorageSnapshot();
        initData = await window.api.migrateV1(snapshot);
      }

      set({
        appVersion: initData.appVersion || '2.0.0',
        settings: initData.settings,
        filters: initData.filters,
        workspacePath: initData.workspacePath,
        workspaceReady: initData.workspaceExists,
        workspaces: initData.workspaces || [],
        templates: initData.templates || [],
        defaultTemplateId: initData.defaultTemplateId || 'empty',
        bins: initData.bins,
        logs: initData.logs,
        hotlinks: initData.hotlinks,
        updateInfo: initData.updateInfo ?? null,
      });

      if (initData.workspaceExists && initData.workspacePath) {
        const res = await window.api.listProjects(initData.workspacePath, false);
        set({ projects: res.projects, projectOrder: res.order });
      }
    } finally {
      set({ loadingMessage: null });
    }
  },

  pushLog: (message, type = 'normal') => {
    if (
      message.includes('No supported JavaScript runtime') ||
      message.includes('No video formats found') ||
      message.includes('No video could be found in this tweet')
    ) {
      return;
    }
    const event: LogMessageEvent = {
      id: `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      message,
      type,
      timestamp: Date.now(),
    };
    set((state) => ({
      logLines: [...state.logLines.slice(-400), event],
    }));
  },

  appendLogEvent: (event) => {
    set((state) => ({
      logLines: [...state.logLines.slice(-400), event],
    }));
  },

  clearLogLines: () =>
    set({
      logLines: [
        {
          id: `cleared_${Date.now()}`,
          message: 'Output log cleared.',
          type: 'normal',
          timestamp: Date.now(),
        },
      ],
    }),

  setProgress: (percent, jobId) => {
    const clamped = Math.max(0, Math.min(100, percent));
    if (progressResetTimer) {
      window.clearTimeout(progressResetTimer);
      progressResetTimer = null;
    }
    set((state) => {
      let nextJobs = state.jobs;
      if (jobId) {
        const idx = state.jobs.findIndex((j) => j.id === jobId);
        if (idx !== -1) {
          nextJobs = [...state.jobs];
          const prevStatus = nextJobs[idx].status;
          if (prevStatus !== 'error') {
            nextJobs[idx] = {
              ...nextJobs[idx],
              progress: clamped,
              status:
                clamped >= 100
                  ? 'done'
                  : prevStatus === 'transcoding'
                    ? 'transcoding'
                    : 'running',
            };
          }
        }
      }
      return { progress: clamped, jobs: nextJobs };
    });
    if (clamped >= 100) {
      progressResetTimer = window.setTimeout(() => {
        set({ progress: 0 });
        progressResetTimer = null;
      }, 1500);
    }
  },

  applyJobUpdate: (event) => {
    set((state) => {
      const idx = state.jobs.findIndex((j) => j.id === event.jobId);
      if (idx === -1) return state;
      const nextJobs = [...state.jobs];
      nextJobs[idx] = {
        ...nextJobs[idx],
        status: event.status,
        progress: event.progress,
        detail: event.detail ?? nextJobs[idx].detail,
      };
      return { jobs: nextJobs };
    });
  },

  setActiveTab: (tab) =>
    set((s) => ({
      activeTab: tab,
      isDockOpen: tab === 'downloader' && Boolean(s.activeProject),
    })),
  setDockOpen: (open) => set({ isDockOpen: open }),
  toggleDock: () => set((s) => ({ isDockOpen: !s.isDockOpen })),
  setDockTab: (tab) => set({ dockTab: tab }),
  setDockHeight: (height) => set({ dockHeight: Math.max(180, Math.min(400, height)) }),

  setLinksInput: (val) => {
    const autoFill = get().settings.autoFillClipStartFromUrl;
    if (autoFill && val.trim()) {
      const sec = extractTimestampSecondsFromUrl(val);
      if (sec !== null) {
        set({ linksInput: val, clipStartInput: formatSecondsCanonical(sec) });
        return;
      }
    }
    set({ linksInput: val });
  },
  setCustomNameInput: (val) => set({ customNameInput: val }),
  setClipStartInput: (val) => set({ clipStartInput: val }),
  setClipEndInput: (val) => set({ clipEndInput: val }),
  clearClipRange: () => set({ clipStartInput: '', clipEndInput: '' }),
  setActiveProjectNotesMeta: (meta) => set({ activeProjectNotesMeta: meta }),

  addStagedFiles: (files) => {
    if (!files || files.length === 0) return;
    set((state) => {
      const seen = new Set(state.stagedFiles.map((f) => f.path.toLowerCase()));
      const additions = files.filter((f) => {
        const key = f.path.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      return {
        stagedFiles: [...state.stagedFiles, ...additions],
        isDockOpen: true,
      };
    });
  },

  removeStagedFile: (filePath) =>
    set((state) => ({
      stagedFiles: state.stagedFiles.filter((f) => f.path !== filePath),
    })),

  clearMediaInput: () =>
    set({
      linksInput: '',
      customNameInput: '',
      clipStartInput: '',
      clipEndInput: '',
      stagedFiles: [],
    }),

  clearCompletedJobs: () =>
    set((s) => ({
      jobs: s.jobs.filter(
        (j) => j.status === 'running' || j.status === 'queued' || j.status === 'transcoding'
      ),
    })),

  cancelAllDownloads: async () => {
    await window.api.cancelAllDownloads();
    set((s) => ({
      progress: 0,
      jobs: s.jobs.map((j) =>
        j.status === 'running' || j.status === 'queued' || j.status === 'transcoding'
          ? { ...j, status: 'error', detail: 'Cancelled' }
          : j
      ),
    }));
    get().pushToast('Cancelled active transfers', 'warn');
  },

  setLoading: (msg) => set({ loadingMessage: msg }),
  openConfirm: (cfg) => set({ confirmModal: cfg }),
  closeConfirm: () => set({ confirmModal: null }),
  setLightboxImage: (imgPath) => set({ lightboxImage: imgPath }),
  setShowSettings: (open, section) =>
    set((s) => ({
      showSettings: open,
      settingsSection: section ?? (open ? s.settingsSection : s.settingsSection),
    })),
  setSettingsSection: (section) => set({ settingsSection: section }),
  setShowNotesModal: (open) => set({ showNotesModal: open }),
  setShowUpdateModal: (open) => set({ showUpdateModal: open }),
  setHelpModal: (modal) => set({ helpModal: modal }),

  pushToast: (message, type = 'info', options) => {
    const id = `toast_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const defaultDuration =
      type === 'error'
        ? 9000
        : type === 'warn'
          ? 7000
          : options?.action
            ? 6000
            : 3500;
    const durationMs = options?.durationMs ?? defaultDuration;
    set((s) => ({
      toasts: [...s.toasts.slice(-3), { id, message, type, durationMs, action: options?.action }],
    }));
  },

  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  handleClipboardUrl: (event) => {
    const { clipboardMode, autoFillClipStartFromUrl } = get().settings;
    const mode = clipboardMode || 'notify';
    if (mode === 'autofill') {
      const extractedSec = autoFillClipStartFromUrl
        ? extractTimestampSecondsFromUrl(event.url)
        : null;
      set({
        linksInput: event.url,
        ...(extractedSec !== null
          ? { clipStartInput: formatSecondsCanonical(extractedSec) }
          : {}),
        isDockOpen: true,
        clipboardCandidate: null,
      });
      get().pushToast(`Staged ${event.platformLabel} link from clipboard`, 'info');
      get().pushLog(`Clipboard auto-filled (${event.platformLabel}): ${event.url}`);
    } else {
      set({ clipboardCandidate: event });
    }
  },

  acceptClipboardCandidate: () => {
    const cand = get().clipboardCandidate;
    if (!cand) return;
    const extractedSec = get().settings.autoFillClipStartFromUrl
      ? extractTimestampSecondsFromUrl(cand.url)
      : null;
    set({
      linksInput: cand.url,
      ...(extractedSec !== null
        ? { clipStartInput: formatSecondsCanonical(extractedSec) }
        : {}),
      isDockOpen: true,
      clipboardCandidate: null,
    });
    get().pushLog(`Staged ${cand.platformLabel} link from clipboard.`);
  },

  dismissClipboardCandidate: () => set({ clipboardCandidate: null }),

  setUpdateInfo: (info) => set({ updateInfo: info }),

  checkForUpdates: async (force = true) => {
    set({ checkingUpdates: true });
    try {
      const info = await window.api.checkForUpdates(force);
      set({ updateInfo: info });
      if (force) {
        if (info.error) {
          get().pushToast(`Update check failed: ${info.error}`, 'warn');
        } else if (info.hasUpdate) {
          get().pushToast(`Update v${info.latestVersion} is available`, 'success');
        } else {
          get().pushToast(`You're up to date (v${info.currentVersion})`, 'info');
        }
      }
      return info;
    } finally {
      set({ checkingUpdates: false });
    }
  },

  updateSettings: async (patch) => {
    const state = get();
    const next = { ...state.settings, ...patch };
    const shouldFallBackToProjects =
      (patch.showMediaLogsTab === false && state.activeTab === 'logs') ||
      (patch.showHotlinksTab === false && state.activeTab === 'hotlinks') ||
      (patch.showClipperTab === false && state.activeTab === 'clipper') ||
      (patch.showRemoveBgTab === false && state.activeTab === 'removebg');
    set({
      settings: next,
      ...(shouldFallBackToProjects
        ? {
            activeTab: 'downloader' as MainTab,
            isDockOpen: Boolean(state.activeProject),
          }
        : {}),
    });
    await window.api.saveSettings(next);
  },

  updateFilters: async (patch) => {
    const next = { ...get().filters, ...patch };
    set({ filters: next });
    await window.api.saveFilters(next);
  },

  selectWorkspace: async () => {
    const folder = await window.api.selectFolder('Select master parent workspace folder');
    if (!folder) return;
    await get().switchWorkspace(folder);
  },

  switchWorkspace: async (folder) => {
    const exists = await window.api.pathExists(folder);
    if (!exists) {
      get().pushToast('That workspace folder is missing or disconnected', 'error');
      return;
    }
    set({ loadingMessage: 'Scanning projects...' });
    try {
      await window.api.closeProject();
      const wsRes = await window.api.setWorkspace(folder);
      const res = await window.api.listProjects(folder, false);
      set({
        workspacePath: folder,
        workspaceReady: true,
        workspaces: wsRes.data ?? get().workspaces,
        activeProject: null,
        activeTab: 'downloader',
        isDockOpen: false,
        projects: res.projects,
        projectOrder: res.order,
      });
    } finally {
      set({ loadingMessage: null });
    }
  },

  pinWorkspace: async (workspacePath, pinned) => {
    const res = await window.api.pinWorkspace(workspacePath, pinned);
    if (res.ok && res.data) {
      set({ workspaces: res.data });
    }
  },

  removeWorkspace: async (workspacePath) => {
    const res = await window.api.removeWorkspace(workspacePath);
    if (res.ok && res.data) {
      set({ workspaces: res.data });
    }
  },

  resetToSetup: async () => {
    await window.api.closeProject();
    set({
      workspaceReady: false,
      activeProject: null,
      activeTab: 'downloader',
      isDockOpen: false,
    });
  },

  saveTemplates: async (templates, defaultTemplateId) => {
    set({ templates, defaultTemplateId });
    await window.api.saveTemplates(templates, defaultTemplateId);
  },

  loadProjects: async (forceRefresh = false, showSpinner = false) => {
    const ws = get().workspacePath;
    if (!ws) return;
    if (showSpinner) set({ loadingMessage: 'Scanning projects...' });
    try {
      const res = await window.api.listProjects(ws, forceRefresh);
      set({ projects: res.projects, projectOrder: res.order });
    } finally {
      if (showSpinner) set({ loadingMessage: null });
    }
  },

  createAndOpenProject: async (name, templateId) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const ws = get().workspacePath;
    const chosenTemplateId = templateId ?? get().defaultTemplateId;
    set({ loadingMessage: 'Loading project...' });
    try {
      const created = await window.api.createProject(ws, trimmed, chosenTemplateId);
      if (!created.ok || !created.data) {
        const err = created.error || 'Could not create project.';
        get().pushLog(err, 'error');
        get().pushToast(err, 'error');
        return;
      }
      const opened = await window.api.openProject(created.data.path);
      if (!opened.ok || !opened.data) {
        const err = opened.error || 'Could not open project.';
        get().pushLog(err, 'error');
        get().pushToast(err, 'error');
        return;
      }
      set({
        activeProject: created.data,
        activeProjectNotesMeta: { hasText: false, timestampCount: 0 },
        subfolders: opened.data.subfolders,
        folderOrder: opened.data.order,
        openNestedFolders: opened.data.openFolders,
        isDockOpen: true,
      });
      get().pushLog(`Workspace: ${created.data.name}`, 'success');
    } finally {
      set({ loadingMessage: null });
    }
  },

  openProject: async (name, projectPath) => {
    set({ loadingMessage: 'Loading project...' });
    try {
      const opened = await window.api.openProject(projectPath);
      if (!opened.ok || !opened.data) {
        const err = opened.error || 'Could not open project.';
        get().pushLog(err, 'error');
        get().pushToast(err, 'error');
        return;
      }
      const notes = await window.api.getProjectNotes(projectPath).catch(() => null);
      const notesMeta = notes
        ? {
            hasText: Boolean(notes.text?.trim()),
            timestampCount: notes.tabs.reduce((sum, t) => sum + (t.timestamps?.length ?? 0), 0),
          }
        : { hasText: false, timestampCount: 0 };
      set({
        activeProject: { name, path: projectPath },
        activeProjectNotesMeta: notesMeta,
        subfolders: opened.data.subfolders,
        folderOrder: opened.data.order,
        openNestedFolders: opened.data.openFolders,
        isDockOpen: true,
      });
      get().pushLog(`Workspace: ${name}`, 'success');
    } finally {
      set({ loadingMessage: null });
    }
  },

  backToProjects: async () => {
    set({ loadingMessage: 'Scanning projects...' });
    try {
      await window.api.closeProject();
      set({
        activeProject: null,
        activeProjectNotesMeta: { hasText: false, timestampCount: 0 },
        isDockOpen: false,
      });
      const ws = get().workspacePath;
      if (ws) {
        const res = await window.api.listProjects(ws, false);
        set({ projects: res.projects, projectOrder: res.order });
      }
    } finally {
      set({ loadingMessage: null });
    }
  },

  refreshSubfolders: async (forceRefresh = false, showSpinner = false) => {
    const active = get().activeProject;
    if (!active) return;
    if (showSpinner) set({ loadingMessage: 'Syncing folders...' });
    try {
      const data = await window.api.listSubfolders(active.path, forceRefresh);
      set({
        subfolders: data.subfolders,
        folderOrder: data.order,
      });
    } finally {
      if (showSpinner) set({ loadingMessage: null });
    }
  },

  createSubfolder: async (relativePath) => {
    const active = get().activeProject;
    if (!active) return false;
    const res = await window.api.createSubfolder(active.path, relativePath);
    if (!res.ok || !res.data) {
      const err = res.error || 'Could not create subfolder.';
      get().pushLog(err, 'error');
      get().pushToast(err, 'error');
      return false;
    }

    const parts = res.data.normalized.split('/');
    const nextOpen = new Set(get().openNestedFolders);
    let current = '';
    for (let i = 0; i < parts.length; i++) {
      current = i === 0 ? parts[i] : `${current}/${parts[i]}`;
      nextOpen.add(current);
    }
    const openArr = Array.from(nextOpen);
    set({ openNestedFolders: openArr });
    await window.api.saveOpenFolders(active.path, openArr);
    await get().refreshSubfolders(true, false);
    get().pushLog(`Created folder: ${res.data.normalized}`);
    return true;
  },

  toggleNestedFolder: async (folderName) => {
    const active = get().activeProject;
    if (!active) return;
    const current = new Set(get().openNestedFolders);
    if (current.has(folderName)) current.delete(folderName);
    else current.add(folderName);
    const next = Array.from(current);
    set({ openNestedFolders: next });
    await window.api.saveOpenFolders(active.path, next);
  },

  saveProjectOrder: async (order) => {
    set({ projectOrder: order });
    const ws = get().workspacePath;
    if (ws) await window.api.saveProjectOrder(ws, order);
  },

  saveFolderOrder: async (order) => {
    set({ folderOrder: order });
    const active = get().activeProject;
    if (active) await window.api.saveFolderOrder(active.path, order);
  },

  deletePath: async (targetPath, itemName, isProject) => {
    const res = await window.api.deletePath(targetPath);
    if (!res.ok) {
      const err = res.error || 'Delete failed.';
      get().pushLog(err, 'error');
      get().pushToast(err, 'error');
      return;
    }
    get().pushLog(`Moved '${itemName}' to Recycle Bin.`, 'warn');
    get().pushToast(`Moved "${itemName}" to Recycle Bin`, 'info');
    if (isProject) {
      await get().loadProjects(true, true);
    } else {
      await get().refreshSubfolders(true, false);
    }
  },

  refreshBins: async (forceRefresh = false, showSpinner = false) => {
    if (showSpinner) set({ loadingMessage: 'Syncing Global bins...' });
    try {
      const bins = await window.api.getBins(forceRefresh);
      set({ bins });
    } finally {
      if (showSpinner) set({ loadingMessage: null });
    }
  },

  setBinsDirect: (bins) => set({ bins }),

  addBin: async () => {
    const folder = await window.api.selectFolder('Select folder for Global bins');
    if (!folder) return;
    set({ loadingMessage: 'Scanning bin...' });
    try {
      const res = await window.api.addBin(folder);
      if (!res.ok) {
        const err = res.error || 'Could not add Global bin.';
        get().pushLog(err, 'warn');
        get().pushToast(err, 'warn');
        return;
      }
      const bins = await window.api.getBins(false);
      set({ bins });
      get().pushLog(`Added Global bin: ${res.data?.name ?? folder}`, 'success');
      get().pushToast(`Added "${res.data?.name ?? 'folder'}" to Global bins`, 'success');
    } finally {
      set({ loadingMessage: null });
    }
  },

  removeBin: async (binPath) => {
    const res = await window.api.removeBin(binPath);
    if (res.ok && res.data) {
      set({ bins: res.data });
    }
  },

  reorderBins: async (bins) => {
    set({ bins });
    await window.api.reorderBins(bins.map((b) => ({ name: b.name, path: b.path })));
  },

  setLogsState: (logs) => set({ logs }),

  saveLogsState: async (logs) => {
    set({ logs });
    await window.api.saveLogs(logs);
  },

  saveHotlinks: async (hotlinks) => {
    set({ hotlinks });
    await window.api.saveHotlinks(hotlinks);
  },

  runDownload: async (targetSubfolder, isAbsolute = false) => {
    const state = get();
    const url = state.linksInput.trim();
    const stagedFiles = state.stagedFiles;

    if (stagedFiles.length === 0 && !url) {
      state.pushLog('No valid link or file provided.', 'warn');
      state.pushToast('Paste a link or stage a file first', 'warn');
      set({ isDockOpen: true });
      return;
    }

    const targetName = isAbsolute
      ? targetSubfolder.split(/[\\/]/).filter(Boolean).pop() || targetSubfolder
      : targetSubfolder;

    // Multi-file bulk local / ZIP transfer queue
    if (stagedFiles.length > 0) {
      const activeProjectFolder = state.activeProject?.path ?? '';

      const dispatchLocalBatch = async (
        filesToSend: Array<{ file: StagedFileItem; conflictAction: DuplicateAction }>
      ) => {
        if (filesToSend.length === 0) {
          set({ stagedFiles: [] });
          return;
        }
        const now = Date.now();
        const batch = filesToSend.map(({ file, conflictAction }, idx) => ({
          jobId: `job_${now.toString(36)}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
          path: file.path,
          name: file.name,
          isZip: file.isZip,
          conflictAction,
        }));

        const newJobs: ActivityJob[] = batch.map((b) => ({
          id: b.jobId,
          label: b.name,
          targetName,
          kind: b.isZip ? 'zip' : 'file',
          status: 'queued',
          progress: 0,
          startedAt: now,
        }));

        set((s) => ({
          linksInput: '',
          customNameInput: '',
          stagedFiles: [],
          isDockOpen: true,
          dockTab: 'queue',
          jobs: [...newJobs, ...s.jobs].slice(0, 50),
        }));

        await window.api.runDownload({
          targetSubfolder,
          isAbsolute,
          activeProjectFolder,
          url: '',
          customName: '',
          stagedFiles: batch,
        });
      };

      if (state.settings.duplicateMode === 'off') {
        await dispatchLocalBatch(
          stagedFiles.map((file) => ({ file, conflictAction: 'keep' as DuplicateAction }))
        );
        return;
      }

      const ready: Array<{ file: StagedFileItem; conflictAction: DuplicateAction }> = [];
      const conflicts: Array<{ file: StagedFileItem; match: DuplicateMatch }> = [];

      for (const file of stagedFiles) {
        const dup = await window.api.checkDuplicate({
          url: '',
          customName: '',
          targetSubfolder,
          isAbsolute,
          activeProjectFolder,
          localFile: { path: file.path, name: file.name, isZip: file.isZip },
        });
        if (dup.isDuplicate && dup.match) {
          conflicts.push({ file, match: dup.match });
        } else {
          ready.push({ file, conflictAction: 'keep' });
        }
      }

      if (conflicts.length === 0) {
        await dispatchLocalBatch(ready);
        return;
      }

      if (state.settings.duplicateMode === 'autoskip') {
        for (const c of conflicts) {
          state.pushLog(`Skipped duplicate local file: ${c.file.name}`, 'warn');
        }
        state.pushToast(
          conflicts.length === 1
            ? `Skipped duplicate (${conflicts[0].file.name})`
            : `Skipped ${conflicts.length} duplicate files`,
          'warn'
        );
        await dispatchLocalBatch(ready);
        return;
      }

      // Ask before transferring for the first conflict (and chain any remaining)
      const [first, ...rest] = conflicts;
      set({
        pendingDuplicate: {
          kind: 'local-file',
          match: first.match,
          targetSubfolder,
          isAbsolute,
          activeProjectFolder,
          url: '',
          customName: '',
          currentFile: first.file,
          remainingConflicts: rest,
          resolvedFiles: ready,
        },
      });
      return;
    }

    // URL Download — validate optional clip range first
    const activeProjectFolder = state.activeProject?.path ?? '';
    const customName = state.customNameInput.trim();
    const clipStart = state.clipStartInput.trim();
    const clipEnd = state.clipEndInput.trim();
    const clipCheck = parseClipRange(clipStart, clipEnd);
    if (!clipCheck.ok) {
      state.pushLog(clipCheck.error, 'warn');
      state.pushToast(clipCheck.error, 'warn');
      return;
    }

    if (state.settings.duplicateMode !== 'off') {
      const dupCheck = await window.api.checkDuplicate({
        url,
        customName,
        targetSubfolder,
        isAbsolute,
        activeProjectFolder,
        clipStart,
        clipEnd,
      });

      if (dupCheck.isDuplicate && dupCheck.match) {
        if (state.settings.duplicateMode === 'autoskip') {
          state.pushLog(`Skipped duplicate: ${dupCheck.match.fileName}`, 'warn');
          state.pushToast(`Skipped duplicate (${dupCheck.match.fileName})`, 'warn');
          set({ linksInput: '', customNameInput: '', clipStartInput: '', clipEndInput: '' });
          return;
        }
        set({
          pendingDuplicate: {
            kind: 'url',
            match: dupCheck.match,
            targetSubfolder,
            isAbsolute,
            activeProjectFolder,
            url,
            customName,
            clipStart,
            clipEnd,
          },
        });
        return;
      }
    }

    const jobId = `job_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const clipBadge = clipCheck.range ? ` [${clipCheck.range.label}]` : '';
    const job: ActivityJob = {
      id: jobId,
      label: `${customName || url}${clipBadge}`,
      targetName,
      kind: 'url',
      status: 'running',
      progress: 0,
      startedAt: Date.now(),
    };

    set((s) => ({
      linksInput: '',
      customNameInput: '',
      clipStartInput: '',
      clipEndInput: '',
      isDockOpen: true,
      dockTab: s.settings.autoOutput ? 'output' : 'queue',
      jobs: [job, ...s.jobs].slice(0, 50),
    }));

    const res = await window.api.runDownload({
      jobId,
      targetSubfolder,
      isAbsolute,
      activeProjectFolder,
      url,
      customName,
      clipStart,
      clipEnd,
    });
    if (!res.ok) {
      set((s) => ({
        jobs: s.jobs.map((j) =>
          j.id === jobId ? { ...j, status: 'error', detail: res.error } : j
        ),
      }));
    }
  },

  resolveDuplicate: async (action) => {
    const pending = get().pendingDuplicate;
    set({ pendingDuplicate: null });
    if (!pending) return;

    if (pending.kind === 'local-file') {
      const nextResolved = [...(pending.resolvedFiles ?? [])];
      if (action === 'skip') {
        get().pushLog(`Skipped duplicate local file: ${pending.match.fileName}`, 'warn');
      } else if (pending.currentFile) {
        nextResolved.push({ file: pending.currentFile, conflictAction: action });
      }

      const rest = pending.remainingConflicts ?? [];
      if (rest.length > 0) {
        const [nextConflict, ...tail] = rest;
        set({
          pendingDuplicate: {
            ...pending,
            match: nextConflict.match,
            currentFile: nextConflict.file,
            remainingConflicts: tail,
            resolvedFiles: nextResolved,
          },
        });
        return;
      }

      if (nextResolved.length === 0) {
        set({ stagedFiles: [] });
        return;
      }

      const targetName = pending.isAbsolute
        ? pending.targetSubfolder.split(/[\\/]/).filter(Boolean).pop() || pending.targetSubfolder
        : pending.targetSubfolder;

      const now = Date.now();
      const batch = nextResolved.map(({ file, conflictAction }, idx) => ({
        jobId: `job_${now.toString(36)}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
        path: file.path,
        name: file.name,
        isZip: file.isZip,
        conflictAction,
      }));

      const newJobs: ActivityJob[] = batch.map((b) => ({
        id: b.jobId,
        label: b.name,
        targetName,
        kind: b.isZip ? 'zip' : 'file',
        status: 'queued',
        progress: 0,
        startedAt: now,
      }));

      set((s) => ({
        linksInput: '',
        customNameInput: '',
        stagedFiles: [],
        isDockOpen: true,
        dockTab: 'queue',
        jobs: [...newJobs, ...s.jobs].slice(0, 50),
      }));

      await window.api.runDownload({
        targetSubfolder: pending.targetSubfolder,
        isAbsolute: pending.isAbsolute,
        activeProjectFolder: pending.activeProjectFolder,
        url: '',
        customName: '',
        stagedFiles: batch,
      });
      return;
    }

    if (action === 'skip') {
      get().pushLog(`Skipped duplicate: ${pending.match.fileName}`, 'warn');
      return;
    }

    const targetName = pending.isAbsolute
      ? pending.targetSubfolder.split(/[\\/]/).filter(Boolean).pop() || pending.targetSubfolder
      : pending.targetSubfolder;

    const clipCheck = parseClipRange(pending.clipStart, pending.clipEnd);
    const clipBadge = clipCheck.ok && clipCheck.range ? ` [${clipCheck.range.label}]` : '';
    const jobId = `job_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const job: ActivityJob = {
      id: jobId,
      label: `${pending.customName || pending.url}${clipBadge}`,
      targetName,
      kind: 'url',
      status: 'running',
      progress: 0,
      startedAt: Date.now(),
    };

    set((s) => ({
      linksInput: '',
      customNameInput: '',
      clipStartInput: '',
      clipEndInput: '',
      isDockOpen: true,
      dockTab: s.settings.autoOutput ? 'output' : 'queue',
      jobs: [job, ...s.jobs].slice(0, 50),
    }));

    const res = await window.api.runDownload({
      jobId,
      targetSubfolder: pending.targetSubfolder,
      isAbsolute: pending.isAbsolute,
      activeProjectFolder: pending.activeProjectFolder,
      url: pending.url,
      customName: pending.customName,
      clipStart: pending.clipStart,
      clipEnd: pending.clipEnd,
      duplicateAction: action,
      overwriteFilePath: action === 'overwrite' ? pending.match.filePath : undefined,
    });
    if (!res.ok) {
      set((s) => ({
        jobs: s.jobs.map((j) =>
          j.id === jobId ? { ...j, status: 'error', detail: res.error } : j
        ),
      }));
    }
  },

  loadRemoveBgModels: async () => {
    const models = await window.api.getRemoveBgModels();
    set({ removeBgModels: models, removeBgModelsLoaded: true });
  },

  downloadRemoveBgModel: async (modelId) => {
    set((s) => ({
      removeBgModelProgress: {
        ...s.removeBgModelProgress,
        [modelId]: {
          modelId,
          status: 'downloading',
          percent: 0,
          downloadedBytes: 0,
          totalBytes: 0,
        },
      },
    }));
    const res = await window.api.downloadRemoveBgModel(modelId);
    const models = await window.api.getRemoveBgModels();
    set((s) => {
      const nextProgress = { ...s.removeBgModelProgress };
      delete nextProgress[modelId];
      return { removeBgModels: models, removeBgModelProgress: nextProgress };
    });
    if (res.ok) {
      await get().updateSettings({ removeBgModelId: modelId });
      get().pushToast('Background removal model ready', 'success');
    } else if (res.error && !res.error.toLowerCase().includes('cancel')) {
      get().pushToast(res.error, 'error');
    }
  },

  cancelRemoveBgModelDownload: async (modelId) => {
    await window.api.cancelRemoveBgModelDownload(modelId);
    set((s) => {
      const nextProgress = { ...s.removeBgModelProgress };
      delete nextProgress[modelId];
      return { removeBgModelProgress: nextProgress };
    });
  },

  deleteRemoveBgModel: async (modelId) => {
    const res = await window.api.deleteRemoveBgModel(modelId);
    const models = await window.api.getRemoveBgModels();
    set({ removeBgModels: models });
    if (res.ok) {
      if (get().settings.removeBgModelId === modelId) {
        const remainingInstalled = models.find((m) => m.installed);
        if (remainingInstalled) {
          await get().updateSettings({ removeBgModelId: remainingInstalled.id });
        }
      }
      get().pushToast('Deleted model files', 'info');
    } else if (res.error) {
      get().pushToast(res.error, 'error');
    }
  },

  applyRemoveBgModelProgress: (event) => {
    set((s) => ({
      removeBgModelProgress: {
        ...s.removeBgModelProgress,
        [event.modelId]: event,
      },
    }));
  },

  addRemoveBgImages: (files) => {
    if (!files || files.length === 0) return;
    set((s) => {
      const existing = new Set(
        s.removeBgJobs
          .filter((j) => j.status === 'staged' || j.status === 'queued' || j.status === 'processing')
          .map((j) => j.inputPath.toLowerCase())
      );
      const now = Date.now();
      const additions: RemoveBgJobItem[] = [];
      files.forEach((f, idx) => {
        const key = f.path.toLowerCase();
        if (existing.has(key)) return;
        existing.add(key);
        additions.push({
          id: `rbg_${now.toString(36)}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
          inputPath: f.path,
          fileName: f.name,
          size: f.size,
          status: 'staged',
          progress: 0,
        });
      });
      return { removeBgJobs: [...additions, ...s.removeBgJobs] };
    });
  },

  removeRemoveBgJob: (jobId) =>
    set((s) => ({
      removeBgJobs: s.removeBgJobs.filter((j) => j.id !== jobId),
    })),

  clearRemoveBgJobs: (onlyCompleted = false) =>
    set((s) => ({
      removeBgJobs: onlyCompleted
        ? s.removeBgJobs.filter(
            (j) => j.status === 'staged' || j.status === 'queued' || j.status === 'processing'
          )
        : s.removeBgJobs.filter((j) => j.status === 'processing'),
    })),

  setRemoveBgOutputMode: (mode) => set({ removeBgOutputMode: mode }),
  setRemoveBgOutputDir: (dir) => set({ removeBgOutputDir: dir }),

  runRemoveBgBatch: async () => {
    const state = get();
    if (state.removeBgBatchRunning) return;

    const runnable = state.removeBgJobs.filter(
      (j) => j.status === 'staged' || j.status === 'error' || j.status === 'cancelled'
    );
    if (runnable.length === 0) {
      state.pushToast('Add images to process first', 'warn');
      return;
    }

    const activeModel = state.removeBgModels.find((m) => m.id === state.settings.removeBgModelId);
    if (!activeModel || !activeModel.installed) {
      state.pushToast('Download and select a model first', 'warn');
      return;
    }

    if (state.removeBgOutputMode === 'folder' && !state.removeBgOutputDir.trim()) {
      state.pushToast('Choose an output folder first', 'warn');
      return;
    }

    // Process oldest-added first so batch order feels natural
    const ordered = [...runnable].reverse();
    const runnableIds = new Set(ordered.map((j) => j.id));

    set((s) => ({
      removeBgBatchRunning: true,
      removeBgJobs: s.removeBgJobs.map((j) =>
        runnableIds.has(j.id)
          ? { ...j, status: 'queued', progress: 0, error: undefined }
          : j
      ),
    }));

    try {
      const res = await window.api.runRemoveBgBatch({
        modelId: activeModel.id,
        outputMode: state.removeBgOutputMode,
        outputDir: state.removeBgOutputDir,
        items: ordered.map((j) => ({
          jobId: j.id,
          inputPath: j.inputPath,
          fileName: j.fileName,
        })),
      });

      if (!res.ok) {
        set({ removeBgBatchRunning: false });
        if (res.error) state.pushToast(res.error, 'error');
      }
    } catch (err) {
      set({ removeBgBatchRunning: false });
      state.pushToast((err as Error).message || 'Failed to start Remove BG batch', 'error');
    }
  },

  cancelRemoveBgBatch: async () => {
    await window.api.cancelRemoveBgBatch();
    set((s) => ({
      removeBgBatchRunning: false,
      removeBgJobs: s.removeBgJobs.map((j) =>
        j.status === 'queued' || j.status === 'processing'
          ? { ...j, status: 'cancelled', error: 'Cancelled' }
          : j
      ),
    }));
    get().pushToast('Cancelled background removal batch', 'warn');
  },

  applyRemoveBgJobUpdate: (event) => {
    set((s) => ({
      removeBgJobs: s.removeBgJobs.map((j) =>
        j.id === event.jobId
          ? {
              ...j,
              status: event.status,
              progress: event.progress,
              outputPath: event.outputPath ?? j.outputPath,
              provider: event.provider ?? j.provider,
              elapsedMs: event.elapsedMs ?? j.elapsedMs,
              error: event.error,
              completedAt: event.status === 'done' ? Date.now() : j.completedAt,
            }
          : j
      ),
    }));
  },

  applyRemoveBgBatchDone: (event) => {
    set({ removeBgBatchRunning: false });
    if (event.cancelled || (event.saved === 0 && event.failed === 0)) {
      return;
    }

    const message =
      event.failed > 0
        ? `Remove BG finished — ${event.saved} saved, ${event.failed} failed`
        : `Remove BG complete — ${event.saved} ${event.saved === 1 ? 'image' : 'images'} saved`;

    const onRemoveBgTab = get().activeTab === 'removebg';
    let action: ToastAction | undefined;
    if (!onRemoveBgTab) {
      action = {
        label: 'View',
        onClick: () => {
          if (!get().settings.showRemoveBgTab) {
            get().updateSettings({ showRemoveBgTab: true });
          }
          set({ activeTab: 'removebg' });
        },
      };
    } else if (event.outputDir) {
      action = {
        label: 'Open folder',
        onClick: () => {
          window.api.openExplorer(event.outputDir);
        },
      };
    }

    get().pushToast(message, event.failed > 0 ? 'warn' : 'success', {
      action,
      durationMs: 6500,
    });
  },

  markRemoveBgJobEdited: (jobId, size, cropRect) => {
    set((s) => ({
      removeBgJobs: s.removeBgJobs.map((j) =>
        j.id === jobId
          ? {
              ...j,
              size: typeof size === 'number' && size > 0 ? size : j.size,
              completedAt: Date.now(),
              cropRect: cropRect === undefined ? j.cropRect : cropRect,
            }
          : j
      ),
    }));
  },

  loadClipperLocalFile: async (filePath) => {
    if (!filePath || get().clipperExporting) return;
    const prevSource = get().clipperSource;
    const pathsToClean: string[] = [];
    if (prevSource?.isTempSource && prevSource.tempDir) pathsToClean.push(prevSource.tempDir);
    if (prevSource?.proxyPath) pathsToClean.push(prevSource.proxyPath);

    // Unmount old <video> first so Windows releases file handles before temp cleanup
    set({
      clipperSource: null,
      clipperSourceSaved: false,
      clipperClips: [],
      clipperInSec: 0,
      clipperOutSec: 0,
      clipperPlayheadSec: 0,
      clipperClipLabel: '',
      clipperCustomPlayerHeight: null,
      clipperLoading: true,
      clipperLoadProgress: { phase: 'probing', percent: 50, message: 'Inspecting video...' },
    });

    if (pathsToClean.length > 0) {
      await new Promise((r) => window.setTimeout(r, 150));
      await window.api.cleanupClipperTemp(pathsToClean).catch(() => {});
    }

    try {
      const res = await window.api.probeClipperVideo(filePath);
      if (!res.ok || !res.data) {
        get().pushToast(res.error || 'Could not load video file', 'error');
        return;
      }
      const dur = Math.max(0, res.data.durationSec || 0);
      set({
        clipperSource: res.data,
        clipperSourceSaved: false,
        clipperOutputMode: 'alongside',
        clipperInSec: 0,
        clipperOutSec: dur,
        clipperPlayheadSec: 0,
        clipperClipLabel: '',
      });
    } finally {
      set({ clipperLoading: false, clipperLoadProgress: null });
    }
  },

  loadClipperUrl: async (url) => {
    const trimmed = url.trim();
    if (!trimmed || get().clipperExporting) return;

    const prevSource = get().clipperSource;
    const pathsToClean: string[] = [];
    if (prevSource?.isTempSource && prevSource.tempDir) pathsToClean.push(prevSource.tempDir);
    if (prevSource?.proxyPath) pathsToClean.push(prevSource.proxyPath);

    set({
      clipperSource: null,
      clipperSourceSaved: false,
      clipperClips: [],
      clipperInSec: 0,
      clipperOutSec: 0,
      clipperPlayheadSec: 0,
      clipperClipLabel: '',
      clipperCustomPlayerHeight: null,
      clipperLoading: true,
      clipperLoadProgress: { phase: 'downloading', percent: 0, message: 'Starting download...' },
    });

    if (pathsToClean.length > 0) {
      await new Promise((r) => window.setTimeout(r, 150));
      await window.api.cleanupClipperTemp(pathsToClean).catch(() => {});
    }

    try {
      const res = await window.api.loadClipperUrl(trimmed);
      if (!res.ok || !res.data) {
        if (res.error && !res.error.toLowerCase().includes('cancel')) {
          get().pushToast(res.error, 'error');
        }
        return;
      }
      // Temp URL source cannot use 'alongside' (which would save into temp cache) -> switch to folder mode
      const activeProject = get().activeProject;
      const defaultDir =
        get().clipperOutputDir || activeProject?.path || get().bins[0]?.path || '';
      const dur = Math.max(0, res.data.durationSec || 0);
      set({
        clipperSource: res.data,
        clipperSourceSaved: false,
        clipperOutputMode: 'folder',
        clipperOutputDir: defaultDir,
        clipperInSec: 0,
        clipperOutSec: dur,
        clipperPlayheadSec: 0,
        clipperClipLabel: '',
      });
      get().pushToast(`Loaded "${res.data.fileName}" into Clipper`, 'success');
    } finally {
      set({ clipperLoading: false, clipperLoadProgress: null });
    }
  },

  cancelClipperLoad: async () => {
    await window.api.cancelClipperLoad();
    set({ clipperLoading: false, clipperLoadProgress: null });
    get().pushToast('Cancelled video load', 'warn');
  },

  generateClipperProxy: async () => {
    const src = get().clipperSource;
    if (!src || get().clipperLoading) return;
    set({
      clipperLoading: true,
      clipperLoadProgress: {
        phase: 'proxy',
        percent: 0,
        message: 'Generating preview proxy...',
      },
    });
    try {
      const res = await window.api.generateClipperProxy(src.filePath);
      if (!res.ok || !res.data) {
        if (res.error && !res.error.toLowerCase().includes('cancel')) {
          get().pushToast(res.error, 'error');
        }
        return;
      }
      set((s) => ({
        clipperSource: s.clipperSource
          ? {
              ...s.clipperSource,
              proxyPath: res.data!.proxyPath,
              proxyStreamUrl: res.data!.proxyStreamUrl,
            }
          : null,
      }));
      get().pushToast('Preview proxy ready for scrubbing', 'success');
    } finally {
      set({ clipperLoading: false, clipperLoadProgress: null });
    }
  },

  saveClipperFullSource: async (destDir) => {
    const src = get().clipperSource;
    if (!src || !destDir.trim()) return false;
    const res = await window.api.saveClipperFullSource(src.filePath, destDir);
    if (!res.ok || !res.data) {
      get().pushToast(res.error || 'Could not save full source video', 'error');
      return false;
    }
    const savedPath = res.data.savedPath;
    set({ clipperSourceSaved: true });
    get().pushToast('Saved full source video', 'success', {
      action: {
        label: 'Reveal',
        onClick: () => window.api.revealFile(savedPath),
      },
    });
    return true;
  },

  clearClipperSource: async () => {
    if (get().clipperExporting) return;
    const prevSource = get().clipperSource;
    const pathsToClean: string[] = [];
    if (prevSource?.isTempSource && prevSource.tempDir) pathsToClean.push(prevSource.tempDir);
    if (prevSource?.proxyPath) pathsToClean.push(prevSource.proxyPath);

    // Clear React state first so <video> unmounts & releases Windows file locks
    set({
      clipperSource: null,
      clipperSourceSaved: false,
      clipperClips: [],
      clipperInSec: 0,
      clipperOutSec: 0,
      clipperPlayheadSec: 0,
      clipperClipLabel: '',
      clipperCustomPlayerHeight: null,
      clipperLoadProgress: null,
    });

    if (pathsToClean.length > 0) {
      await new Promise((r) => window.setTimeout(r, 150));
      await window.api.cleanupClipperTemp(pathsToClean).catch(() => {});
    }
  },

  addClipperClip: ({ label, startSec, endSec }) => {
    if (endSec <= startSec) {
      get().pushToast('Out time must be greater than In time', 'warn');
      return;
    }
    const item: ClipperClipItem = {
      id: `clip_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      label: label.trim(),
      startSec,
      endSec,
      status: 'staged',
      progress: 0,
    };
    set((s) => ({ clipperClips: [...s.clipperClips, item] }));
  },

  updateClipperClip: (clipId, patch) =>
    set((s) => ({
      clipperClips: s.clipperClips.map((c) => (c.id === clipId ? { ...c, ...patch } : c)),
    })),

  removeClipperClip: (clipId) =>
    set((s) => ({
      clipperClips: s.clipperClips.filter((c) => c.id !== clipId),
    })),

  clearClipperClips: (onlyCompleted = false) =>
    set((s) => ({
      clipperClips: onlyCompleted
        ? s.clipperClips.filter(
            (c) => c.status === 'staged' || c.status === 'queued' || c.status === 'exporting'
          )
        : s.clipperClips.filter((c) => c.status === 'exporting'),
    })),

  setClipperOutputMode: (mode) => set({ clipperOutputMode: mode }),
  setClipperOutputDir: (dir) => set({ clipperOutputDir: dir }),
  setClipperExportMode: (mode) => set({ clipperExportMode: mode }),
  setClipperInSec: (sec) => set({ clipperInSec: sec }),
  setClipperOutSec: (sec) => set({ clipperOutSec: sec }),
  setClipperPlayheadSec: (sec) => set({ clipperPlayheadSec: sec }),
  setClipperClipLabel: (label) => set({ clipperClipLabel: label }),
  setClipperCustomPlayerHeight: (height) => set({ clipperCustomPlayerHeight: height }),
  setShowCloseGuard: (open) => set({ showCloseGuard: open }),

  runClipperExport: async (options) => {
    const state = get();
    if (state.clipperExporting || !state.clipperSource) return;

    const targetIdSet = options?.clipIds ? new Set(options.clipIds) : null;
    const runnable = state.clipperClips.filter((c) => {
      if (targetIdSet) return targetIdSet.has(c.id);
      if (options?.includeDone) return true;
      return c.status === 'staged' || c.status === 'error' || c.status === 'cancelled';
    });

    if (runnable.length === 0) {
      state.pushToast('Add at least one clip to export', 'warn');
      return;
    }

    const effectiveOutputMode: ClipperOutputMode = state.clipperSource.isTempSource
      ? 'folder'
      : state.clipperOutputMode;

    if (effectiveOutputMode === 'folder' && !state.clipperOutputDir.trim()) {
      state.pushToast('Choose an output folder first', 'warn');
      return;
    }

    const runnableIds = new Set(runnable.map((c) => c.id));
    set((s) => ({
      clipperExporting: true,
      clipperClips: s.clipperClips.map((c) =>
        runnableIds.has(c.id) ? { ...c, status: 'queued', progress: 0, error: undefined } : c
      ),
    }));

    try {
      const res = await window.api.runClipperExportBatch({
        sourcePath: state.clipperSource.filePath,
        outputMode: effectiveOutputMode,
        outputDir: state.clipperOutputDir,
        exportMode: state.clipperExportMode,
        clips: runnable.map((c) => ({
          clipId: c.id,
          label: c.label,
          startSec: c.startSec,
          endSec: c.endSec,
        })),
      });
      if (!res.ok) {
        set({ clipperExporting: false });
        if (res.error) state.pushToast(res.error, 'error');
      }
    } catch (err) {
      set({ clipperExporting: false });
      state.pushToast((err as Error).message || 'Failed to start Clipper export', 'error');
    }
  },

  cancelClipperExport: async () => {
    await window.api.cancelClipperExport();
    set((s) => ({
      clipperExporting: false,
      clipperClips: s.clipperClips.map((c) =>
        c.status === 'queued' || c.status === 'exporting'
          ? { ...c, status: 'cancelled', error: 'Cancelled' }
          : c
      ),
    }));
    get().pushToast('Cancelled Clipper export', 'warn');
  },

  applyClipperLoadProgress: (event) => {
    set({ clipperLoadProgress: event });
  },

  applyClipperExportUpdate: (event) => {
    set((s) => ({
      clipperClips: s.clipperClips.map((c) =>
        c.id === event.clipId
          ? {
              ...c,
              status: event.status,
              progress: event.progress,
              outputPath: event.outputPath ?? c.outputPath,
              sizeBytes: event.sizeBytes ?? c.sizeBytes,
              error: event.error,
            }
          : c
      ),
    }));
  },

  applyClipperBatchDone: (event) => {
    set({ clipperExporting: false });
    if (event.cancelled || (event.saved === 0 && event.failed === 0)) {
      return;
    }

    const message =
      event.failed > 0
        ? `Clipper finished — ${event.saved} saved, ${event.failed} failed`
        : `Clipper complete — ${event.saved} ${event.saved === 1 ? 'clip' : 'clips'} saved`;

    const onClipperTab = get().activeTab === 'clipper';
    let action: ToastAction | undefined;
    if (!onClipperTab) {
      action = {
        label: 'View',
        onClick: () => {
          if (!get().settings.showClipperTab) {
            get().updateSettings({ showClipperTab: true });
          }
          get().setActiveTab('clipper');
        },
      };
    } else if (event.outputDir) {
      action = {
        label: 'Open folder',
        onClick: () => {
          window.api.openExplorer(event.outputDir);
        },
      };
    }

    get().pushToast(message, event.failed > 0 ? 'warn' : 'success', {
      action,
      durationMs: 6500,
    });
  },
}));
