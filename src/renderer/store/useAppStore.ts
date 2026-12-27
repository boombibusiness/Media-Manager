import { create } from 'zustand';
import type {
  AppSettings,
  FilterSettings,
  GlobalBin,
  HotlinkItem,
  LogMessageEvent,
  MediaLogsState,
  ProjectEntry,
  SubfolderEntry,
} from '../../shared/types';
import {
  DEFAULT_FILTERS,
  DEFAULT_LOG_SLOTS,
  DEFAULT_SETTINGS,
} from '../../shared/constants';
import { collectV1LocalStorageSnapshot } from '../utils/migration';

export type MainTab = 'downloader' | 'logs' | 'hotlinks';
export type DockTab = 'queue' | 'output';
export type HelpModalType = 'appNotes' | 'cookie' | 'browser' | 'globalBins' | null;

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
  status: 'running' | 'done' | 'error';
  progress: number;
  startedAt: number;
}

export interface ToastItem {
  id: string;
  message: string;
  type: 'info' | 'success' | 'warn' | 'error';
}

interface AppState {
  // Persisted data
  settings: AppSettings;
  filters: FilterSettings;
  workspacePath: string;
  workspaceReady: boolean;
  activeProject: { name: string; path: string } | null;
  projects: ProjectEntry[];
  projectOrder: string[];
  subfolders: SubfolderEntry[];
  folderOrder: string[];
  openNestedFolders: string[];
  bins: GlobalBin[];
  logs: MediaLogsState;
  hotlinks: HotlinkItem[];

  // UI layout state (Phase 2: 3-region desktop shell)
  activeTab: MainTab;
  isDockOpen: boolean;
  dockTab: DockTab;
  dockHeight: number;
  linksInput: string;
  customNameInput: string;
  stagedFile: { path: string; name: string } | null;
  logLines: LogMessageEvent[];
  jobs: ActivityJob[];
  progress: number;
  loadingMessage: string | null;
  confirmModal: ConfirmDialogState | null;
  lightboxImage: string | null;
  showSettings: boolean;
  showNotesModal: boolean;
  helpModal: HelpModalType;
  toasts: ToastItem[];

  // Actions
  initialize: () => Promise<void>;
  pushLog: (message: string, type?: LogMessageEvent['type']) => void;
  appendLogEvent: (event: LogMessageEvent) => void;
  clearLogLines: () => void;
  setProgress: (percent: number) => void;
  setActiveTab: (tab: MainTab) => void;
  setDockOpen: (open: boolean) => void;
  toggleDock: () => void;
  setDockTab: (tab: DockTab) => void;
  setDockHeight: (height: number) => void;
  setLinksInput: (val: string) => void;
  setCustomNameInput: (val: string) => void;
  setStagedFile: (file: { path: string; name: string } | null) => void;
  clearMediaInput: () => void;
  clearCompletedJobs: () => void;
  cancelAllDownloads: () => Promise<void>;
  setLoading: (msg: string | null) => void;
  openConfirm: (cfg: ConfirmDialogState) => void;
  closeConfirm: () => void;
  setLightboxImage: (imgPath: string | null) => void;
  setShowSettings: (open: boolean) => void;
  setShowNotesModal: (open: boolean) => void;
  setHelpModal: (modal: HelpModalType) => void;
  pushToast: (message: string, type?: ToastItem['type']) => void;
  dismissToast: (id: string) => void;

  // Persisted mutations
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  updateFilters: (patch: Partial<FilterSettings>) => Promise<void>;
  selectWorkspace: () => Promise<void>;
  resetToSetup: () => Promise<void>;
  loadProjects: (forceRefresh?: boolean, showSpinner?: boolean) => Promise<void>;
  createAndOpenProject: (name: string) => Promise<void>;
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
}

let progressResetTimer: number | null = null;

export const useAppStore = create<AppState>((set, get) => ({
  settings: { ...DEFAULT_SETTINGS },
  filters: { ...DEFAULT_FILTERS },
  workspacePath: '',
  workspaceReady: false,
  activeProject: null,
  projects: [],
  projectOrder: [],
  subfolders: [],
  folderOrder: [],
  openNestedFolders: [],
  bins: [],
  logs: { slots: [...DEFAULT_LOG_SLOTS], data: {} },
  hotlinks: [],

  activeTab: 'downloader',
  isDockOpen: true,
  dockTab: 'queue',
  dockHeight: 204,
  linksInput: '',
  customNameInput: '',
  stagedFile: null,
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
  showNotesModal: false,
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
        settings: initData.settings,
        filters: initData.filters,
        workspacePath: initData.workspacePath,
        workspaceReady: initData.workspaceExists,
        bins: initData.bins,
        logs: initData.logs,
        hotlinks: initData.hotlinks,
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
    set((state) => {
      const nextLogLines = [...state.logLines.slice(-400), event];
      if (event.type === 'error') {
        const runningIdx = state.jobs.findIndex((j) => j.status === 'running');
        if (runningIdx !== -1) {
          const nextJobs = [...state.jobs];
          nextJobs[runningIdx] = { ...nextJobs[runningIdx], status: 'error' };
          return { logLines: nextLogLines, jobs: nextJobs };
        }
      }
      return { logLines: nextLogLines };
    });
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

  setProgress: (percent) => {
    const clamped = Math.max(0, Math.min(100, percent));
    if (progressResetTimer) {
      window.clearTimeout(progressResetTimer);
      progressResetTimer = null;
    }
    set((state) => {
      const runningIdx = state.jobs.findIndex((j) => j.status === 'running');
      let nextJobs = state.jobs;
      if (runningIdx !== -1) {
        nextJobs = [...state.jobs];
        nextJobs[runningIdx] = {
          ...nextJobs[runningIdx],
          progress: clamped,
          status: clamped >= 100 ? 'done' : 'running',
        };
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

  setActiveTab: (tab) => set({ activeTab: tab }),
  setDockOpen: (open) => set({ isDockOpen: open }),
  toggleDock: () => set((s) => ({ isDockOpen: !s.isDockOpen })),
  setDockTab: (tab) => set({ dockTab: tab }),
  setDockHeight: (height) => set({ dockHeight: Math.max(176, Math.min(380, height)) }),

  setLinksInput: (val) => set({ linksInput: val }),
  setCustomNameInput: (val) => set({ customNameInput: val }),
  setStagedFile: (file) => set({ stagedFile: file }),
  clearMediaInput: () => set({ linksInput: '', customNameInput: '', stagedFile: null }),

  clearCompletedJobs: () =>
    set((s) => ({ jobs: s.jobs.filter((j) => j.status === 'running') })),

  cancelAllDownloads: async () => {
    await window.api.cancelAllDownloads();
    set((s) => ({
      progress: 0,
      jobs: s.jobs.map((j) => (j.status === 'running' ? { ...j, status: 'error' } : j)),
    }));
    get().pushToast('Cancelled active transfers', 'warn');
  },

  setLoading: (msg) => set({ loadingMessage: msg }),
  openConfirm: (cfg) => set({ confirmModal: cfg }),
  closeConfirm: () => set({ confirmModal: null }),
  setLightboxImage: (imgPath) => set({ lightboxImage: imgPath }),
  setShowSettings: (open) => set({ showSettings: open }),
  setShowNotesModal: (open) => set({ showNotesModal: open }),
  setHelpModal: (modal) => set({ helpModal: modal }),

  pushToast: (message, type = 'info') => {
    const id = `toast_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, message, type }] }));
    window.setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    }, 3200);
  },

  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  updateSettings: async (patch) => {
    const next = { ...get().settings, ...patch };
    set({ settings: next });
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
    set({ loadingMessage: 'Scanning projects...' });
    try {
      await window.api.setWorkspace(folder);
      const res = await window.api.listProjects(folder, false);
      set({
        workspacePath: folder,
        workspaceReady: true,
        activeProject: null,
        activeTab: 'downloader',
        projects: res.projects,
        projectOrder: res.order,
      });
    } finally {
      set({ loadingMessage: null });
    }
  },

  resetToSetup: async () => {
    await window.api.closeProject();
    set({
      workspaceReady: false,
      activeProject: null,
      activeTab: 'downloader',
    });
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

  createAndOpenProject: async (name) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const ws = get().workspacePath;
    set({ loadingMessage: 'Loading project...' });
    try {
      const created = await window.api.createProject(ws, trimmed);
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
      set({
        activeProject: { name, path: projectPath },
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
      set({ activeProject: null });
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

    const req = {
      targetSubfolder,
      isAbsolute,
      activeProjectFolder: state.activeProject?.path ?? '',
      url: state.linksInput.trim(),
      customName: state.customNameInput.trim(),
      stagedFile: state.stagedFile?.path ?? '',
    };

    if (!req.stagedFile && !req.url) {
      state.pushLog('No valid link or file provided.', 'warn');
      state.pushToast('Paste a link or stage a file first', 'warn');
      set({ isDockOpen: true });
      return;
    }

    const targetName = isAbsolute
      ? targetSubfolder.split(/[\\/]/).filter(Boolean).pop() || targetSubfolder
      : targetSubfolder;

    const kind: ActivityJob['kind'] = req.stagedFile
      ? req.stagedFile.toLowerCase().endsWith('.zip')
        ? 'zip'
        : 'file'
      : 'url';

    const label = req.stagedFile
      ? state.stagedFile?.name || req.stagedFile.split(/[\\/]/).pop() || 'Local file'
      : req.customName || req.url;

    const job: ActivityJob = {
      id: `job_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      label,
      targetName,
      kind,
      status: 'running',
      progress: 0,
      startedAt: Date.now(),
    };

    set((s) => ({
      linksInput: '',
      customNameInput: '',
      stagedFile: null,
      isDockOpen: true,
      dockTab: s.settings.autoOutput ? 'output' : 'queue',
      jobs: [job, ...s.jobs].slice(0, 30),
    }));

    const res = await window.api.runDownload(req);
    if (!res.ok) {
      set((s) => ({
        jobs: s.jobs.map((j) => (j.id === job.id ? { ...j, status: 'error' } : j)),
      }));
    }
  },
}));
