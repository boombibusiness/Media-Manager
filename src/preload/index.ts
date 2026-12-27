import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { IPC } from '../shared/channels';
import { MEDIA_PROTOCOL } from '../shared/constants';
import type {
  AppSettings,
  DownloadRequest,
  FilterSettings,
  GlobalBin,
  HotlinkItem,
  LogMessageEvent,
  MediaLogsState,
  ProgressEvent,
  ProjectNotesData,
  V1MigrationPayload,
  WindowApi,
} from '../shared/types';

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const api: WindowApi = {
  // Lifecycle & Persistence
  init: () => ipcRenderer.invoke(IPC.STORAGE_INIT),
  migrateV1: (payload: V1MigrationPayload) =>
    ipcRenderer.invoke(IPC.STORAGE_MIGRATE_V1, payload),
  saveSettings: (settings: AppSettings) =>
    ipcRenderer.invoke(IPC.STORAGE_SAVE_SETTINGS, settings),
  saveFilters: (filters: FilterSettings) =>
    ipcRenderer.invoke(IPC.STORAGE_SAVE_FILTERS, filters),
  setWorkspace: (workspacePath: string) =>
    ipcRenderer.invoke(IPC.STORAGE_SET_WORKSPACE, workspacePath),

  // Global Bins
  getBins: (forceRefresh?: boolean | string) =>
    ipcRenderer.invoke(IPC.STORAGE_GET_BINS, forceRefresh),
  addBin: (folderPath?: string) => ipcRenderer.invoke(IPC.STORAGE_ADD_BIN, folderPath),
  removeBin: (binPath: string) => ipcRenderer.invoke(IPC.STORAGE_REMOVE_BIN, binPath),
  reorderBins: (bins: Array<{ name: string; path: string }>) =>
    ipcRenderer.invoke(IPC.STORAGE_REORDER_BINS, bins),

  // Media Logs & Hotlinks
  getLogs: () => ipcRenderer.invoke(IPC.STORAGE_GET_LOGS),
  saveLogs: (logs: MediaLogsState) => ipcRenderer.invoke(IPC.STORAGE_SAVE_LOGS, logs),
  saveLogImageFromBuffer: (platform: string, fileName: string, buffer: ArrayBuffer) =>
    ipcRenderer.invoke(IPC.STORAGE_SAVE_LOG_IMAGE_BUFFER, platform, fileName, buffer),
  saveLogImageFromClipboard: (platform: string) =>
    ipcRenderer.invoke(IPC.STORAGE_SAVE_LOG_IMAGE_CLIPBOARD, platform),
  clearLog: (platform: string) => ipcRenderer.invoke(IPC.STORAGE_CLEAR_LOG, platform),
  clearAllLogs: () => ipcRenderer.invoke(IPC.STORAGE_CLEAR_ALL_LOGS),
  removeLogSlot: (platform: string) => ipcRenderer.invoke(IPC.STORAGE_REMOVE_LOG_SLOT, platform),
  getHotlinks: () => ipcRenderer.invoke(IPC.STORAGE_GET_HOTLINKS),
  saveHotlinks: (hotlinks: HotlinkItem[]) =>
    ipcRenderer.invoke(IPC.STORAGE_SAVE_HOTLINKS, hotlinks),

  // Notes
  getProjectNotes: (projectPath: string) =>
    ipcRenderer.invoke(IPC.STORAGE_GET_NOTES, projectPath),
  saveProjectNotes: (projectPath: string, data: ProjectNotesData) =>
    ipcRenderer.invoke(IPC.STORAGE_SAVE_NOTES, projectPath, data),

  // Orders
  saveProjectOrder: (workspacePath: string, order: string[]) =>
    ipcRenderer.invoke(IPC.STORAGE_SAVE_PROJECT_ORDER, workspacePath, order),
  saveFolderOrder: (projectPath: string, order: string[]) =>
    ipcRenderer.invoke(IPC.STORAGE_SAVE_FOLDER_ORDER, projectPath, order),
  saveOpenFolders: (projectPath: string, openFolders: string[]) =>
    ipcRenderer.invoke(IPC.STORAGE_SAVE_OPEN_FOLDERS, projectPath, openFolders),

  // Workspace & Filesystem
  selectFolder: (title?: string) => ipcRenderer.invoke(IPC.WORKSPACE_SELECT_FOLDER, title),
  selectCookieFile: () => ipcRenderer.invoke(IPC.WORKSPACE_SELECT_COOKIE_FILE),
  selectLocalFile: () => ipcRenderer.invoke(IPC.WORKSPACE_SELECT_LOCAL_FILE),
  listProjects: (workspacePath: string, forceRefresh?: boolean) =>
    ipcRenderer.invoke(IPC.WORKSPACE_LIST_PROJECTS, workspacePath, forceRefresh),
  createProject: (workspacePath: string, projectName: string) =>
    ipcRenderer.invoke(IPC.WORKSPACE_CREATE_PROJECT, workspacePath, projectName),
  openProject: (projectPath: string) =>
    ipcRenderer.invoke(IPC.WORKSPACE_OPEN_PROJECT, projectPath),
  closeProject: () => ipcRenderer.invoke(IPC.WORKSPACE_CLOSE_PROJECT),
  listSubfolders: (projectPath: string, forceRefresh?: boolean) =>
    ipcRenderer.invoke(IPC.WORKSPACE_LIST_SUBFOLDERS, projectPath, forceRefresh),
  createSubfolder: (projectPath: string, relativeFolder: string) =>
    ipcRenderer.invoke(IPC.WORKSPACE_CREATE_SUBFOLDER, projectPath, relativeFolder),
  deletePath: (targetPath: string) => ipcRenderer.invoke(IPC.WORKSPACE_DELETE_PATH, targetPath),
  openExplorer: (targetPath: string) => ipcRenderer.invoke(IPC.WORKSPACE_OPEN_EXPLORER, targetPath),
  pathExists: (targetPath: string) => ipcRenderer.invoke(IPC.WORKSPACE_PATH_EXISTS, targetPath),

  // Downloads & Transfers
  runDownload: (req: DownloadRequest) => ipcRenderer.invoke(IPC.DOWNLOAD_RUN, req),
  cancelAllDownloads: () => ipcRenderer.invoke(IPC.DOWNLOAD_CANCEL_ALL),

  // System & Utilities
  setAlwaysOnTop: (isPinned: boolean) =>
    ipcRenderer.invoke(IPC.SYSTEM_SET_ALWAYS_ON_TOP, isPinned),
  openExternal: (url: string) => ipcRenderer.invoke(IPC.SYSTEM_OPEN_EXTERNAL, url),
  readClipboardText: () => ipcRenderer.invoke(IPC.SYSTEM_READ_CLIPBOARD_TEXT),
  getPathForFile: (file: File) => {
    try {
      return webUtils.getPathForFile(file) || '';
    } catch {
      return '';
    }
  },
  toMediaUrl: (filePath: string, cacheBust?: number) => {
    const params = new URLSearchParams({ path: filePath });
    if (cacheBust) params.set('t', String(cacheBust));
    return `${MEDIA_PROTOCOL}://local?${params.toString()}`;
  },

  // Event Subscriptions
  onLog: (cb: (event: LogMessageEvent) => void) => subscribe(IPC.EVENT_LOG, cb),
  onProgress: (cb: (event: ProgressEvent) => void) => subscribe(IPC.EVENT_PROGRESS, cb),
  onWorkspaceChanged: (cb: () => void) => subscribe<void>(IPC.EVENT_WORKSPACE_CHANGED, () => cb()),
  onProjectChanged: (cb: (projectPath: string) => void) => subscribe(IPC.EVENT_PROJECT_CHANGED, cb),
  onBinsChanged: (cb: (bins: GlobalBin[]) => void) => subscribe(IPC.EVENT_BINS_CHANGED, cb),
};

contextBridge.exposeInMainWorld('api', api);
