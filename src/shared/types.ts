export type SortMode =
  | 'newest'
  | 'oldest'
  | 'az'
  | 'za'
  | 'sizeHigh'
  | 'filesHigh'
  | 'custom';

export type LogSortMode = 'custom' | 'newest' | 'az' | 'za';

export type BrowserOption =
  | 'chrome'
  | 'firefox'
  | 'edge'
  | 'brave'
  | 'opera'
  | 'opera-gx'
  | 'safari';

export type VideoQualityOption =
  | 'best'
  | 'highest'
  | '4k'
  | '2k'
  | '1080p'
  | '720p'
  | '480p'
  | '360p'
  | '240p'
  | '144p'
  | 'worst';

export interface AppSettings {
  alwaysOnTop: boolean;
  isolate: boolean;
  autoOutput: boolean;
  copyFiles: boolean;
  autoDelZip: boolean;
  focusExp: boolean;
  syncLimitFiles: number;
  syncLimitMB: number;
  browser: BrowserOption;
  manualCookiePath: string;
  videoQuality: VideoQualityOption;
  audioOnly: boolean;
  videoOnly: boolean;
  logCardSize: number;
}

export interface FilterSettings {
  project: SortMode;
  folder: SortMode;
  fav: SortMode;
  log: LogSortMode;
}

export interface FolderStats {
  count: number;
  size: number;
  time: number;
  scannedAt?: number;
}

export interface ProjectEntry {
  name: string;
  path: string;
  time: number;
  stats: FolderStats;
}

export interface SubfolderEntry {
  name: string; // normalized POSIX relative path e.g. "Raw/B-Roll"
  fullPath: string;
  stats: FolderStats;
}

export interface GlobalBin {
  name: string;
  path: string;
  stats?: FolderStats;
  syncSkipped?: boolean;
}

export interface TimestampItem {
  id: string;
  time: string;
  note: string;
}

export interface TimestampTab {
  id: string;
  name: string;
  sourceUrl: string;
  sort: 'chrono' | 'custom';
  timestamps: TimestampItem[];
}

export interface ProjectNotesData {
  text: string;
  activeTabId: string;
  tabs: TimestampTab[];
}

export interface LogSlotData {
  img: string;
  date: string;
  updatedAt: number;
}

export interface MediaLogsState {
  slots: string[];
  data: Record<string, LogSlotData>;
}

export interface HotlinkItem {
  id: string;
  label: string;
  url: string;
}

export interface LogMessageEvent {
  id: string;
  message: string;
  type: 'normal' | 'success' | 'warn' | 'error';
  timestamp: number;
}

export interface ProgressEvent {
  percent: number;
}

export interface DownloadRequest {
  targetSubfolder: string;
  isAbsolute: boolean;
  activeProjectFolder: string;
  url: string;
  customName: string;
  stagedFile: string;
}

export interface ActionResult<T = void> {
  ok: boolean;
  data?: T;
  error?: string;
}

export interface InitPayload {
  needsV1Migration: boolean;
  settings: AppSettings;
  filters: FilterSettings;
  workspacePath: string;
  workspaceExists: boolean;
  bins: GlobalBin[];
  logs: MediaLogsState;
  hotlinks: HotlinkItem[];
}

export interface V1MigrationPayload {
  settings?: Partial<AppSettings> | null;
  filters?: Partial<FilterSettings> | null;
  workspace?: string | null;
  favorites?: Array<{ name: string; path: string }> | null;
  hotlinks?: HotlinkItem[] | null;
  logSlots?: string[] | null;
  logsData?: Record<string, { img?: string; date?: string }> | null;
  projectOrders?: Record<string, string[]>;
  folderOrders?: Record<string, string[]>;
  projectNotes?: Record<string, Partial<ProjectNotesData> & { sourceUrl?: string; timestamps?: TimestampItem[] }>;
}

export interface ProjectListResponse {
  projects: ProjectEntry[];
  order: string[];
}

export interface SubfolderListResponse {
  subfolders: SubfolderEntry[];
  order: string[];
  openFolders: string[];
}

export interface WindowApi {
  // Lifecycle & Persistence
  init(): Promise<InitPayload>;
  migrateV1(payload: V1MigrationPayload): Promise<InitPayload>;
  saveSettings(settings: AppSettings): Promise<ActionResult>;
  saveFilters(filters: FilterSettings): Promise<ActionResult>;
  setWorkspace(workspacePath: string): Promise<ActionResult>;

  // Global Bins
  getBins(forceRefresh?: boolean | string): Promise<GlobalBin[]>;
  addBin(folderPath?: string): Promise<ActionResult<GlobalBin>>;
  removeBin(binPath: string): Promise<ActionResult<GlobalBin[]>>;
  reorderBins(bins: Array<{ name: string; path: string }>): Promise<ActionResult>;

  // Media Logs & Hotlinks
  getLogs(): Promise<MediaLogsState>;
  saveLogs(logs: MediaLogsState): Promise<ActionResult>;
  saveLogImageFromBuffer(platform: string, fileName: string, buffer: ArrayBuffer): Promise<ActionResult<MediaLogsState>>;
  saveLogImageFromClipboard(platform: string): Promise<ActionResult<MediaLogsState>>;
  clearLog(platform: string): Promise<ActionResult<MediaLogsState>>;
  clearAllLogs(): Promise<ActionResult<MediaLogsState>>;
  removeLogSlot(platform: string): Promise<ActionResult<MediaLogsState>>;
  getHotlinks(): Promise<HotlinkItem[]>;
  saveHotlinks(hotlinks: HotlinkItem[]): Promise<ActionResult>;

  // Notes
  getProjectNotes(projectPath: string): Promise<ProjectNotesData>;
  saveProjectNotes(projectPath: string, data: ProjectNotesData): Promise<ActionResult>;

  // Orders
  saveProjectOrder(workspacePath: string, order: string[]): Promise<ActionResult>;
  saveFolderOrder(projectPath: string, order: string[]): Promise<ActionResult>;
  saveOpenFolders(projectPath: string, openFolders: string[]): Promise<ActionResult>;

  // Workspace & Filesystem
  selectFolder(title?: string): Promise<string | null>;
  selectCookieFile(): Promise<string | null>;
  selectLocalFile(): Promise<{ path: string; name: string } | null>;
  listProjects(workspacePath: string, forceRefresh?: boolean): Promise<ProjectListResponse>;
  createProject(workspacePath: string, projectName: string): Promise<ActionResult<{ name: string; path: string }>>;
  openProject(projectPath: string): Promise<ActionResult<SubfolderListResponse>>;
  closeProject(): Promise<ActionResult>;
  listSubfolders(projectPath: string, forceRefresh?: boolean): Promise<SubfolderListResponse>;
  createSubfolder(projectPath: string, relativeFolder: string): Promise<ActionResult<{ normalized: string }>>;
  deletePath(targetPath: string): Promise<ActionResult>;
  openExplorer(targetPath: string): Promise<ActionResult>;
  pathExists(targetPath: string): Promise<boolean>;

  // Downloads & Transfers
  runDownload(req: DownloadRequest): Promise<ActionResult>;
  cancelAllDownloads(): Promise<ActionResult>;

  // System & Utilities
  setAlwaysOnTop(isPinned: boolean): Promise<void>;
  openExternal(url: string): Promise<ActionResult>;
  readClipboardText(): Promise<string>;
  getPathForFile(file: File): string;
  toMediaUrl(filePath: string, cacheBust?: number): string;

  // Subscriptions (return unsubscribe function)
  onLog(cb: (event: LogMessageEvent) => void): () => void;
  onProgress(cb: (event: ProgressEvent) => void): () => void;
  onWorkspaceChanged(cb: () => void): () => void;
  onProjectChanged(cb: (projectPath: string) => void): () => void;
  onBinsChanged(cb: (bins: GlobalBin[]) => void): () => void;
}
