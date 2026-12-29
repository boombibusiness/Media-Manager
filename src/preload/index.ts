import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { IPC } from '../shared/channels';
import { MEDIA_PROTOCOL } from '../shared/constants';
import type {
  AppSettings,
  ClipboardUrlEvent,
  ClipperBatchDoneEvent,
  ClipperExportJobUpdateEvent,
  ClipperExportRequest,
  ClipperLoadProgressEvent,
  ClipperUnsavedState,
  DownloadRequest,
  DuplicateCheckRequest,
  FilterSettings,
  GlobalBin,
  HotlinkItem,
  JobUpdateEvent,
  LogMessageEvent,
  MediaLogsState,
  ProgressEvent,
  ProjectNotesData,
  ProjectTemplate,
  RemoveBgBatchDoneEvent,
  RemoveBgBatchRequest,
  RemoveBgJobUpdateEvent,
  RemoveBgModelProgressEvent,
  UpdateInfo,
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
  pinWorkspace: (workspacePath: string, pinned: boolean) =>
    ipcRenderer.invoke(IPC.STORAGE_PIN_WORKSPACE, workspacePath, pinned),
  removeWorkspace: (workspacePath: string) =>
    ipcRenderer.invoke(IPC.STORAGE_REMOVE_WORKSPACE, workspacePath),
  saveTemplates: (templates: ProjectTemplate[], defaultTemplateId: string) =>
    ipcRenderer.invoke(IPC.STORAGE_SAVE_TEMPLATES, templates, defaultTemplateId),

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
  selectLocalFiles: () => ipcRenderer.invoke(IPC.WORKSPACE_SELECT_LOCAL_FILES),
  inspectFiles: (filePaths: string[]) => ipcRenderer.invoke(IPC.WORKSPACE_INSPECT_FILES, filePaths),
  listProjects: (workspacePath: string, forceRefresh?: boolean) =>
    ipcRenderer.invoke(IPC.WORKSPACE_LIST_PROJECTS, workspacePath, forceRefresh),
  createProject: (workspacePath: string, projectName: string, templateId?: string) =>
    ipcRenderer.invoke(IPC.WORKSPACE_CREATE_PROJECT, workspacePath, projectName, templateId),
  openProject: (projectPath: string) =>
    ipcRenderer.invoke(IPC.WORKSPACE_OPEN_PROJECT, projectPath),
  closeProject: () => ipcRenderer.invoke(IPC.WORKSPACE_CLOSE_PROJECT),
  listSubfolders: (projectPath: string, forceRefresh?: boolean) =>
    ipcRenderer.invoke(IPC.WORKSPACE_LIST_SUBFOLDERS, projectPath, forceRefresh),
  createSubfolder: (projectPath: string, relativeFolder: string) =>
    ipcRenderer.invoke(IPC.WORKSPACE_CREATE_SUBFOLDER, projectPath, relativeFolder),
  deletePath: (targetPath: string) => ipcRenderer.invoke(IPC.WORKSPACE_DELETE_PATH, targetPath),
  openExplorer: (targetPath: string) => ipcRenderer.invoke(IPC.WORKSPACE_OPEN_EXPLORER, targetPath),
  revealFile: (filePath: string) => ipcRenderer.invoke(IPC.WORKSPACE_REVEAL_FILE, filePath),
  pathExists: (targetPath: string) => ipcRenderer.invoke(IPC.WORKSPACE_PATH_EXISTS, targetPath),

  // Downloads & Bulk Transfers
  checkDuplicate: (req: DuplicateCheckRequest) =>
    ipcRenderer.invoke(IPC.DOWNLOAD_CHECK_DUPLICATE, req),
  runDownload: (req: DownloadRequest) => ipcRenderer.invoke(IPC.DOWNLOAD_RUN, req),
  cancelAllDownloads: () => ipcRenderer.invoke(IPC.DOWNLOAD_CANCEL_ALL),

  // System & Utilities
  setAlwaysOnTop: (isPinned: boolean) =>
    ipcRenderer.invoke(IPC.SYSTEM_SET_ALWAYS_ON_TOP, isPinned),
  openExternal: (url: string) => ipcRenderer.invoke(IPC.SYSTEM_OPEN_EXTERNAL, url),
  readClipboardText: () => ipcRenderer.invoke(IPC.SYSTEM_READ_CLIPBOARD_TEXT),
  checkForUpdates: (force?: boolean) => ipcRenderer.invoke(IPC.SYSTEM_CHECK_UPDATES, force),
  getAppVersion: () => ipcRenderer.invoke(IPC.SYSTEM_GET_APP_VERSION),
  getEngineVersions: () => ipcRenderer.invoke(IPC.SYSTEM_GET_ENGINE_VERSIONS),
  updateEngines: () => ipcRenderer.invoke(IPC.SYSTEM_UPDATE_ENGINES),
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

  // Phase 5: Optional Remove BG
  getRemoveBgModels: () => ipcRenderer.invoke(IPC.REMOVEBG_GET_MODELS),
  downloadRemoveBgModel: (modelId: string) =>
    ipcRenderer.invoke(IPC.REMOVEBG_DOWNLOAD_MODEL, modelId),
  cancelRemoveBgModelDownload: (modelId: string) =>
    ipcRenderer.invoke(IPC.REMOVEBG_CANCEL_DOWNLOAD, modelId),
  deleteRemoveBgModel: (modelId: string) =>
    ipcRenderer.invoke(IPC.REMOVEBG_DELETE_MODEL, modelId),
  selectRemoveBgImages: () => ipcRenderer.invoke(IPC.REMOVEBG_SELECT_IMAGES),
  runRemoveBgBatch: (req: RemoveBgBatchRequest) =>
    ipcRenderer.invoke(IPC.REMOVEBG_RUN_BATCH, req),
  cancelRemoveBgBatch: () => ipcRenderer.invoke(IPC.REMOVEBG_CANCEL_BATCH),
  saveEditedCutout: (outputPath: string, pngBuffer: ArrayBuffer) =>
    ipcRenderer.invoke(IPC.REMOVEBG_SAVE_EDITED, outputPath, pngBuffer),

  // Phase 6: Dedicated Clipper
  selectClipperVideo: () => ipcRenderer.invoke(IPC.CLIPPER_SELECT_VIDEO),
  probeClipperVideo: (filePath: string) =>
    ipcRenderer.invoke(IPC.CLIPPER_PROBE_VIDEO, filePath),
  loadClipperUrl: (url: string) => ipcRenderer.invoke(IPC.CLIPPER_LOAD_URL, url),
  cancelClipperLoad: () => ipcRenderer.invoke(IPC.CLIPPER_CANCEL_LOAD),
  generateClipperProxy: (sourcePath: string) =>
    ipcRenderer.invoke(IPC.CLIPPER_GENERATE_PROXY, sourcePath),
  saveClipperFullSource: (sourcePath: string, destDir: string) =>
    ipcRenderer.invoke(IPC.CLIPPER_SAVE_FULL_SOURCE, sourcePath, destDir),
  cleanupClipperTemp: (paths: string[]) =>
    ipcRenderer.invoke(IPC.CLIPPER_CLEANUP_TEMP, paths),
  getClipperTempDir: () => ipcRenderer.invoke(IPC.CLIPPER_GET_TEMP_DIR),
  runClipperExportBatch: (req: ClipperExportRequest) =>
    ipcRenderer.invoke(IPC.CLIPPER_EXPORT_BATCH, req),
  cancelClipperExport: () => ipcRenderer.invoke(IPC.CLIPPER_CANCEL_EXPORT),
  setClipperUnsavedState: (state: ClipperUnsavedState) =>
    ipcRenderer.invoke(IPC.CLIPPER_SET_UNSAVED_STATE, state),
  confirmQuit: () => ipcRenderer.invoke(IPC.SYSTEM_CONFIRM_QUIT),

  // Event Subscriptions
  onLog: (cb: (event: LogMessageEvent) => void) => subscribe(IPC.EVENT_LOG, cb),
  onProgress: (cb: (event: ProgressEvent) => void) => subscribe(IPC.EVENT_PROGRESS, cb),
  onJobUpdate: (cb: (event: JobUpdateEvent) => void) => subscribe(IPC.EVENT_JOB_UPDATE, cb),
  onWorkspaceChanged: (cb: () => void) => subscribe<void>(IPC.EVENT_WORKSPACE_CHANGED, () => cb()),
  onProjectChanged: (cb: (projectPath: string) => void) => subscribe(IPC.EVENT_PROJECT_CHANGED, cb),
  onBinsChanged: (cb: (bins: GlobalBin[]) => void) => subscribe(IPC.EVENT_BINS_CHANGED, cb),
  onClipboardUrl: (cb: (event: ClipboardUrlEvent) => void) => subscribe(IPC.EVENT_CLIPBOARD_URL, cb),
  onUpdateAvailable: (cb: (info: UpdateInfo) => void) => subscribe(IPC.EVENT_UPDATE_AVAILABLE, cb),
  onRemoveBgModelProgress: (cb: (event: RemoveBgModelProgressEvent) => void) =>
    subscribe(IPC.EVENT_REMOVEBG_MODEL_PROGRESS, cb),
  onRemoveBgJobUpdate: (cb: (event: RemoveBgJobUpdateEvent) => void) =>
    subscribe(IPC.EVENT_REMOVEBG_JOB_UPDATE, cb),
  onRemoveBgBatchDone: (cb: (event: RemoveBgBatchDoneEvent) => void) =>
    subscribe(IPC.EVENT_REMOVEBG_BATCH_DONE, cb),
  onClipperLoadProgress: (cb: (event: ClipperLoadProgressEvent) => void) =>
    subscribe(IPC.EVENT_CLIPPER_LOAD_PROGRESS, cb),
  onClipperExportUpdate: (cb: (event: ClipperExportJobUpdateEvent) => void) =>
    subscribe(IPC.EVENT_CLIPPER_EXPORT_UPDATE, cb),
  onClipperBatchDone: (cb: (event: ClipperBatchDoneEvent) => void) =>
    subscribe(IPC.EVENT_CLIPPER_BATCH_DONE, cb),
  onCloseRequested: (cb: (state: ClipperUnsavedState) => void) =>
    subscribe(IPC.EVENT_CLOSE_REQUESTED, cb),
};

contextBridge.exposeInMainWorld('api', api);
