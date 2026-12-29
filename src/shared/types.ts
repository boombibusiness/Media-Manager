export type SortMode =
  | 'newest'
  | 'oldest'
  | 'az'
  | 'za'
  | 'sizeHigh'
  | 'filesHigh'
  | 'custom';

export type LogSortMode = 'custom' | 'newest' | 'az' | 'za';
export type HotlinkSortMode = 'custom' | 'newest' | 'az' | 'za';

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

export type ClipboardListenerMode = 'notify' | 'autofill';
export type DuplicateMode = 'off' | 'ask' | 'autoskip';
export type DuplicateScope = 'folder' | 'project' | 'global';
export type AETranscodeScope = '4k' | '2k_4k' | 'all';
export type AETranscodeCodec = 'prores_422_lt' | 'h264_high';
export type AETranscodeOriginalMode = 'replace' | 'keep';
export type DuplicateAction = 'keep' | 'overwrite';

export interface AppSettings {
  alwaysOnTop: boolean;
  isolate: boolean;
  autoOutput: boolean;
  copyFiles: boolean;
  skipZipExtraction: boolean;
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
  clipboardListener: boolean;
  clipboardMode: ClipboardListenerMode;
  autoFillClipStartFromUrl: boolean;
  // Phase 4: Duplicate detector, TikTok slideshow, AE Transcoder
  duplicateMode: DuplicateMode;
  duplicateScope: DuplicateScope;
  tiktokSlideshowAudio: boolean;
  aeTranscodeEnabled: boolean;
  aeTranscodeScope: AETranscodeScope;
  aeTranscodeCodec: AETranscodeCodec;
  aeTranscodeNvenc: boolean;
  aeTranscodeOriginal: AETranscodeOriginalMode;
  // Sidebar tab visibility
  showMediaLogsTab: boolean;
  showHotlinksTab: boolean;
  // Phase 5: Optional Remove BG
  showRemoveBgTab: boolean;
  removeBgModelId: string;
  // Phase 6: Dedicated Clipper
  showClipperTab: boolean;
  clipperTempDir: string;
  clipperSaveSourceDir: string;
}

export interface FilterSettings {
  project: SortMode;
  folder: SortMode;
  fav: SortMode;
  log: LogSortMode;
  hotlink: HotlinkSortMode;
}

export interface WorkspaceRecord {
  path: string;
  name: string;
  pinned: boolean;
  lastOpenedAt: number;
  exists?: boolean;
}

export interface ProjectTemplate {
  id: string;
  name: string;
  folders: string[];
  builtIn?: boolean;
}

export interface StagedFileItem {
  path: string;
  name: string;
  size: number;
  isZip: boolean;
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
  createdAt?: number;
}

export interface LogMessageEvent {
  id: string;
  message: string;
  type: 'normal' | 'success' | 'warn' | 'error';
  timestamp: number;
}

export interface ProgressEvent {
  percent: number;
  jobId?: string;
}

export interface JobUpdateEvent {
  jobId: string;
  status: 'queued' | 'running' | 'transcoding' | 'done' | 'error';
  progress: number;
  detail?: string;
}

export interface DuplicateMatch {
  source: 'archive' | 'local';
  kind?: 'url' | 'local-file';
  filePath: string;
  fileName: string;
  targetDir: string;
  sourceFilePath?: string;
  downloadedAt?: number;
  url?: string;
}

export interface DuplicateCheckRequest {
  url: string;
  customName: string;
  targetSubfolder: string;
  isAbsolute: boolean;
  activeProjectFolder: string;
  clipStart?: string;
  clipEnd?: string;
  localFile?: { path: string; name: string; isZip: boolean };
}

export interface DuplicateCheckResult {
  isDuplicate: boolean;
  match?: DuplicateMatch;
}

export interface ClipboardUrlEvent {
  url: string;
  platform: string;
  platformLabel: string;
}

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseName: string;
  releaseNotes: string;
  htmlUrl: string;
  publishedAt: string;
  checkedAt: number;
  error?: string;
}

export interface EngineStatus {
  name: 'yt-dlp' | 'gallery-dl';
  version: string | null;
  path: string;
  status: 'idle' | 'up-to-date' | 'updated' | 'error';
  message?: string;
}

export interface EngineVersionsPayload {
  ytdlp: EngineStatus;
  gallerydl: EngineStatus;
}

export type RemoveBgPreprocessKind = 'isnet' | 'imagenet';
export type RemoveBgPostprocessKind = 'auto' | 'minmax' | 'sigmoid';

export interface RemoveBgModelSpec {
  id: string;
  name: string;
  badge?: string;
  subtitle: string;
  approxSizeMB: number;
  fileName: string;
  url: string;
  sha256?: string;
  inputSize: number;
  preprocess: RemoveBgPreprocessKind;
  postprocess: RemoveBgPostprocessKind;
}

export interface RemoveBgModelStatus extends RemoveBgModelSpec {
  installed: boolean;
  sizeBytes: number;
  localPath: string;
}

export interface RemoveBgModelProgressEvent {
  modelId: string;
  status: 'downloading' | 'verifying' | 'done' | 'error' | 'cancelled';
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  error?: string;
}

export type RemoveBgOutputMode = 'alongside' | 'folder';

export interface RemoveBgBatchRequest {
  modelId: string;
  outputMode: RemoveBgOutputMode;
  outputDir: string;
  items: Array<{
    jobId: string;
    inputPath: string;
    fileName: string;
  }>;
}

export interface RemoveBgJobUpdateEvent {
  jobId: string;
  status: 'queued' | 'processing' | 'done' | 'error' | 'cancelled';
  progress: number;
  outputPath?: string;
  provider?: string;
  elapsedMs?: number;
  error?: string;
}

export interface RemoveBgBatchDoneEvent {
  total: number;
  saved: number;
  failed: number;
  cancelled: boolean;
  outputDir: string;
}

export type ClipperExportMode = 'clean_h264' | 'prores_422_lt' | 'stream_copy' | 'audio_mp3';
export type ClipperOutputMode = 'alongside' | 'folder';

export interface ClipperVideoInfo {
  filePath: string;
  fileName: string;
  sizeBytes: number;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  videoCodec: string;
  audioCodec: string;
  isTempSource: boolean;
  sourceUrl?: string;
  tempDir?: string;
  streamUrl?: string;
  proxyPath?: string;
  proxyStreamUrl?: string;
}

export interface ClipperLoadProgressEvent {
  phase: 'downloading' | 'probing' | 'proxy' | 'done' | 'error' | 'cancelled';
  percent: number;
  message?: string;
}

export interface ClipperExportItem {
  clipId: string;
  label: string;
  startSec: number;
  endSec: number;
}

export interface ClipperExportRequest {
  sourcePath: string;
  outputMode: ClipperOutputMode;
  outputDir: string;
  exportMode: ClipperExportMode;
  clips: ClipperExportItem[];
}

export interface ClipperExportJobUpdateEvent {
  clipId: string;
  status: 'queued' | 'exporting' | 'done' | 'error' | 'cancelled';
  progress: number;
  outputPath?: string;
  sizeBytes?: number;
  error?: string;
}

export interface ClipperBatchDoneEvent {
  total: number;
  saved: number;
  failed: number;
  cancelled: boolean;
  outputDir: string;
}

export interface DownloadRequest {
  jobId?: string;
  targetSubfolder: string;
  isAbsolute: boolean;
  activeProjectFolder: string;
  url: string;
  customName: string;
  clipStart?: string;
  clipEnd?: string;
  duplicateAction?: DuplicateAction;
  overwriteFilePath?: string;
  stagedFile?: string;
  stagedFiles?: Array<{
    jobId: string;
    path: string;
    name: string;
    isZip: boolean;
    conflictAction?: DuplicateAction;
  }>;
}

export interface ActionResult<T = void> {
  ok: boolean;
  data?: T;
  error?: string;
}

export interface InitPayload {
  needsV1Migration: boolean;
  appVersion: string;
  settings: AppSettings;
  filters: FilterSettings;
  workspacePath: string;
  workspaceExists: boolean;
  workspaces: WorkspaceRecord[];
  templates: ProjectTemplate[];
  defaultTemplateId: string;
  bins: GlobalBin[];
  logs: MediaLogsState;
  hotlinks: HotlinkItem[];
  updateInfo: UpdateInfo | null;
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
  projectNotes?: Record<
    string,
    Partial<ProjectNotesData> & { sourceUrl?: string; timestamps?: TimestampItem[] }
  >;
}

export interface ClipperUnsavedState {
  hasUnsavedTempSource: boolean;
  tempSourceName: string;
  unexportedClipCount: number;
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
  setWorkspace(workspacePath: string): Promise<ActionResult<WorkspaceRecord[]>>;
  pinWorkspace(workspacePath: string, pinned: boolean): Promise<ActionResult<WorkspaceRecord[]>>;
  removeWorkspace(workspacePath: string): Promise<ActionResult<WorkspaceRecord[]>>;
  saveTemplates(
    templates: ProjectTemplate[],
    defaultTemplateId: string
  ): Promise<ActionResult>;

  // Global Bins
  getBins(forceRefresh?: boolean | string): Promise<GlobalBin[]>;
  addBin(folderPath?: string): Promise<ActionResult<GlobalBin>>;
  removeBin(binPath: string): Promise<ActionResult<GlobalBin[]>>;
  reorderBins(bins: Array<{ name: string; path: string }>): Promise<ActionResult>;

  // Media Logs & Hotlinks
  getLogs(): Promise<MediaLogsState>;
  saveLogs(logs: MediaLogsState): Promise<ActionResult>;
  saveLogImageFromBuffer(
    platform: string,
    fileName: string,
    buffer: ArrayBuffer
  ): Promise<ActionResult<MediaLogsState>>;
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
  selectLocalFiles(): Promise<StagedFileItem[]>;
  inspectFiles(filePaths: string[]): Promise<StagedFileItem[]>;
  listProjects(workspacePath: string, forceRefresh?: boolean): Promise<ProjectListResponse>;
  createProject(
    workspacePath: string,
    projectName: string,
    templateId?: string
  ): Promise<ActionResult<{ name: string; path: string }>>;
  openProject(projectPath: string): Promise<ActionResult<SubfolderListResponse>>;
  closeProject(): Promise<ActionResult>;
  listSubfolders(projectPath: string, forceRefresh?: boolean): Promise<SubfolderListResponse>;
  createSubfolder(
    projectPath: string,
    relativeFolder: string
  ): Promise<ActionResult<{ normalized: string }>>;
  deletePath(targetPath: string): Promise<ActionResult>;
  openExplorer(targetPath: string): Promise<ActionResult>;
  revealFile(filePath: string): Promise<ActionResult>;
  pathExists(targetPath: string): Promise<boolean>;

  // Downloads & Bulk Transfers
  checkDuplicate(req: DuplicateCheckRequest): Promise<DuplicateCheckResult>;
  runDownload(req: DownloadRequest): Promise<ActionResult>;
  cancelAllDownloads(): Promise<ActionResult>;

  // System & Utilities
  setAlwaysOnTop(isPinned: boolean): Promise<void>;
  openExternal(url: string): Promise<ActionResult>;
  readClipboardText(): Promise<string>;
  checkForUpdates(force?: boolean): Promise<UpdateInfo>;
  getAppVersion(): Promise<string>;
  getEngineVersions(): Promise<EngineVersionsPayload>;
  updateEngines(): Promise<EngineVersionsPayload>;
  getPathForFile(file: File): string;
  toMediaUrl(filePath: string, cacheBust?: number): string;

  // Phase 5: Optional Remove BG
  getRemoveBgModels(): Promise<RemoveBgModelStatus[]>;
  downloadRemoveBgModel(modelId: string): Promise<ActionResult<RemoveBgModelStatus>>;
  cancelRemoveBgModelDownload(modelId: string): Promise<ActionResult>;
  deleteRemoveBgModel(modelId: string): Promise<ActionResult<RemoveBgModelStatus[]>>;
  selectRemoveBgImages(): Promise<StagedFileItem[]>;
  runRemoveBgBatch(req: RemoveBgBatchRequest): Promise<ActionResult>;
  cancelRemoveBgBatch(): Promise<ActionResult>;
  saveEditedCutout(
    outputPath: string,
    pngBuffer: ArrayBuffer
  ): Promise<ActionResult<{ outputPath: string; size: number }>>;

  // Phase 6: Dedicated Clipper
  selectClipperVideo(): Promise<string | null>;
  probeClipperVideo(filePath: string): Promise<ActionResult<ClipperVideoInfo>>;
  loadClipperUrl(url: string): Promise<ActionResult<ClipperVideoInfo>>;
  cancelClipperLoad(): Promise<ActionResult>;
  generateClipperProxy(
    sourcePath: string
  ): Promise<ActionResult<{ proxyPath: string; proxyStreamUrl: string }>>;
  saveClipperFullSource(
    sourcePath: string,
    destDir: string
  ): Promise<ActionResult<{ savedPath: string }>>;
  cleanupClipperTemp(paths: string[]): Promise<ActionResult>;
  getClipperTempDir(): Promise<{ activeDir: string; defaultDir: string }>;
  runClipperExportBatch(req: ClipperExportRequest): Promise<ActionResult>;
  cancelClipperExport(): Promise<ActionResult>;
  setClipperUnsavedState(state: ClipperUnsavedState): Promise<void>;
  confirmQuit(): Promise<void>;

  // Subscriptions
  onLog(cb: (event: LogMessageEvent) => void): () => void;
  onProgress(cb: (event: ProgressEvent) => void): () => void;
  onJobUpdate(cb: (event: JobUpdateEvent) => void): () => void;
  onWorkspaceChanged(cb: () => void): () => void;
  onProjectChanged(cb: (projectPath: string) => void): () => void;
  onBinsChanged(cb: (bins: GlobalBin[]) => void): () => void;
  onClipboardUrl(cb: (event: ClipboardUrlEvent) => void): () => void;
  onUpdateAvailable(cb: (info: UpdateInfo) => void): () => void;
  onRemoveBgModelProgress(cb: (event: RemoveBgModelProgressEvent) => void): () => void;
  onRemoveBgJobUpdate(cb: (event: RemoveBgJobUpdateEvent) => void): () => void;
  onRemoveBgBatchDone(cb: (event: RemoveBgBatchDoneEvent) => void): () => void;
  onClipperLoadProgress(cb: (event: ClipperLoadProgressEvent) => void): () => void;
  onClipperExportUpdate(cb: (event: ClipperExportJobUpdateEvent) => void): () => void;
  onClipperBatchDone(cb: (event: ClipperBatchDoneEvent) => void): () => void;
  onCloseRequested(cb: (state: ClipperUnsavedState) => void): () => void;
}
