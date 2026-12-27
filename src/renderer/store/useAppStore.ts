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

export type MainTab = 'downloader' | 'logs';
export type HelpModalType = 'appNotes' | 'cookie' | 'browser' | 'globalBins' | null;

export interface ConfirmDialogState {
  title: string;
  text: string;
  confirmLabel: string;
  isDanger: boolean;
  onConfirm: () => Promise<void> | void;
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

  // UI state
  activeTab: MainTab;
  isOutputOpen: boolean;
  isInputOpen: boolean;
  isFavsOpen: boolean;
  linksInput: string;
  customNameInput: string;
  stagedFile: { path: string; name: string } | null;
  logLines: LogMessageEvent[];
  progress: number;
  loadingMessage: string | null;
  confirmModal: ConfirmDialogState | null;
  lightboxImage: string | null;
  showSettings: boolean;
  showNotesModal: boolean;
  helpModal: HelpModalType;

  // Actions
  initialize: () => Promise<void>;
  pushLog: (message: string, type?: LogMessageEvent['type']) => void;
  appendLogEvent: (event: LogMessageEvent) => void;
  setProgress: (percent: number) => void;
  setActiveTab: (tab: MainTab) => void;
  toggleOutput: (force?: boolean) => void;
  toggleInput: (force?: boolean) => void;
  toggleFavs: (force?: boolean) => void;
  setLinksInput: (val: string) => void;
  setCustomNameInput: (val: string) => void;
  setStagedFile: (file: { path: string; name: string } | null) => void;
  clearMediaInput: () => void;
  setLoading: (msg: string | null) => void;
  openConfirm: (cfg: ConfirmDialogState) => void;
  closeConfirm: () => void;
  setLightboxImage: (imgPath: string | null) => void;
  setShowSettings: (open: boolean) => void;
  setShowNotesModal: (open: boolean) => void;
  setHelpModal: (modal: HelpModalType) => void;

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
  isOutputOpen: false,
  isInputOpen: false,
  isFavsOpen: false,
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
  progress: 0,
  loadingMessage: null,
  confirmModal: null,
  lightboxImage: null,
  showSettings: false,
  showNotesModal: false,
  helpModal: null,

  initialize: async () => {
    set({ loadingMessage: 'LOADING WORKSPACE...' });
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
    set((state) => ({
      logLines: [...state.logLines.slice(-400), event],
    }));
  },

  setProgress: (percent) => {
    if (progressResetTimer) {
      window.clearTimeout(progressResetTimer);
      progressResetTimer = null;
    }
    set({ progress: Math.max(0, Math.min(100, percent)) });
    if (percent >= 100) {
      progressResetTimer = window.setTimeout(() => {
        set({ progress: 0 });
        progressResetTimer = null;
      }, 1500);
    }
  },

  setActiveTab: (tab) => {
    const hasProject = Boolean(get().activeProject);
    set({
      activeTab: tab,
      isInputOpen: tab === 'downloader' ? hasProject : false,
    });
  },

  toggleOutput: (force) =>
    set((s) => ({ isOutputOpen: force !== undefined ? force : !s.isOutputOpen })),

  toggleInput: (force) =>
    set((s) => ({ isInputOpen: force !== undefined ? force : !s.isInputOpen })),

  toggleFavs: (force) =>
    set((s) => ({ isFavsOpen: force !== undefined ? force : !s.isFavsOpen })),

  setLinksInput: (val) => set({ linksInput: val }),
  setCustomNameInput: (val) => set({ customNameInput: val }),
  setStagedFile: (file) => set({ stagedFile: file }),
  clearMediaInput: () => set({ linksInput: '', customNameInput: '', stagedFile: null }),
  setLoading: (msg) => set({ loadingMessage: msg }),
  openConfirm: (cfg) => set({ confirmModal: cfg }),
  closeConfirm: () => set({ confirmModal: null }),
  setLightboxImage: (imgPath) => set({ lightboxImage: imgPath }),
  setShowSettings: (open) => set({ showSettings: open }),
  setShowNotesModal: (open) => set({ showNotesModal: open }),
  setHelpModal: (modal) => set({ helpModal: modal }),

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
    const folder = await window.api.selectFolder('Select Master Parent Workspace Folder');
    if (!folder) return;
    set({ loadingMessage: 'SCANNING PROJECTS...' });
    try {
      await window.api.setWorkspace(folder);
      const res = await window.api.listProjects(folder, false);
      set({
        workspacePath: folder,
        workspaceReady: true,
        activeProject: null,
        projects: res.projects,
        projectOrder: res.order,
        isInputOpen: false,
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
      isInputOpen: false,
    });
  },

  loadProjects: async (forceRefresh = false, showSpinner = false) => {
    const ws = get().workspacePath;
    if (!ws) return;
    if (showSpinner) set({ loadingMessage: 'SCANNING PROJECTS...' });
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
    set({ loadingMessage: 'LOADING PROJECT...' });
    try {
      const created = await window.api.createProject(ws, trimmed);
      if (!created.ok || !created.data) {
        get().pushLog(created.error || 'Could not create project.', 'error');
        return;
      }
      const opened = await window.api.openProject(created.data.path);
      if (!opened.ok || !opened.data) {
        get().pushLog(opened.error || 'Could not open project.', 'error');
        return;
      }
      set({
        activeProject: created.data,
        subfolders: opened.data.subfolders,
        folderOrder: opened.data.order,
        openNestedFolders: opened.data.openFolders,
        isInputOpen: true,
      });
      get().pushLog(`Workspace: ${created.data.name}`, 'success');
    } finally {
      set({ loadingMessage: null });
    }
  },

  openProject: async (name, projectPath) => {
    set({ loadingMessage: 'LOADING PROJECT...' });
    try {
      const opened = await window.api.openProject(projectPath);
      if (!opened.ok || !opened.data) {
        get().pushLog(opened.error || 'Could not open project.', 'error');
        return;
      }
      set({
        activeProject: { name, path: projectPath },
        subfolders: opened.data.subfolders,
        folderOrder: opened.data.order,
        openNestedFolders: opened.data.openFolders,
        isInputOpen: true,
      });
      get().pushLog(`Workspace: ${name}`, 'success');
    } finally {
      set({ loadingMessage: null });
    }
  },

  backToProjects: async () => {
    set({ loadingMessage: 'SCANNING PROJECTS...' });
    try {
      await window.api.closeProject();
      set({ activeProject: null, isInputOpen: false });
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
    if (showSpinner) set({ loadingMessage: 'SYNCING FILES...' });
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
      get().pushLog(res.error || 'Could not create subfolder.', 'error');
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
    get().pushLog(`Created Target: ${res.data.normalized}`);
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
      get().pushLog(res.error || 'Delete failed.', 'error');
      return;
    }
    get().pushLog(`Moved '${itemName}' to Recycle Bin.`, 'warn');
    if (isProject) {
      await get().loadProjects(true, true);
    } else {
      await get().refreshSubfolders(true, false);
    }
  },

  refreshBins: async (forceRefresh = false, showSpinner = false) => {
    if (showSpinner) set({ loadingMessage: 'SYNCING BINS...' });
    try {
      const bins = await window.api.getBins(forceRefresh);
      set({ bins });
    } finally {
      if (showSpinner) set({ loadingMessage: null });
    }
  },

  setBinsDirect: (bins) => set({ bins }),

  addBin: async () => {
    const folder = await window.api.selectFolder('Select Folder for Global Bins');
    if (!folder) return;
    set({ loadingMessage: 'SCANNING BIN...' });
    try {
      const res = await window.api.addBin(folder);
      if (!res.ok) {
        get().pushLog(res.error || 'Could not add Global Bin.', 'warn');
        return;
      }
      const bins = await window.api.getBins(false);
      set({ bins });
      get().pushLog(`Added Global Bin: ${res.data?.name ?? folder}`, 'success');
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
    if (!state.isOutputOpen && state.settings.autoOutput) {
      set({ isOutputOpen: true });
    }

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
      return;
    }

    set({ linksInput: '', customNameInput: '', stagedFile: null });
    await window.api.runDownload(req);
  },
}));
