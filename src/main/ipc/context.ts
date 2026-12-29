import type { BrowserWindow } from 'electron';
import type {
  ClipperUnsavedState,
  EngineVersionsPayload,
  GlobalBin,
  JobUpdateEvent,
  LogMessageEvent,
  UpdateInfo,
} from '../../shared/types';
import type { AppStore } from '../services/store';
import type { FileWatcherManager, SyncLimits } from '../services/watcher';
import type { DownloaderService } from '../services/downloader';
import type { ProcessRegistry } from '../services/process-registry';
import type { ClipboardWatcher } from '../services/clipboard';
import type { DownloadArchiveStore } from '../services/duplicates';
import type { RemoveBgService } from '../services/removebg';
import type { ClipperService } from '../services/clipper';

export interface MainContext {
  appVersion: string;
  getMainWindow: () => BrowserWindow | null;
  store: AppStore;
  archive: DownloadArchiveStore;
  watchers: FileWatcherManager;
  downloader: DownloaderService;
  registry: ProcessRegistry;
  clipboardWatcher: ClipboardWatcher;
  removeBg: RemoveBgService;
  clipper: ClipperService;
  logsImagesDir: string;
  emitLog: (message: string, type?: LogMessageEvent['type']) => void;
  emitProgress: (percent: number, jobId?: string) => void;
  emitJobUpdate: (event: JobUpdateEvent) => void;
  getBinSyncLimits: () => SyncLimits;
  getBinsWithStats: (forceRefresh?: boolean | string) => Promise<GlobalBin[]>;
  syncWatchersForBins: () => Promise<void>;
  checkForUpdates: (force?: boolean) => Promise<UpdateInfo>;
  getEngineVersions: () => Promise<EngineVersionsPayload>;
  updateEngines: () => Promise<EngineVersionsPayload>;
  setClipperUnsavedState: (state: ClipperUnsavedState) => void;
  confirmQuit: () => void;
}
