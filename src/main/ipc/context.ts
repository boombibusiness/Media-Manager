import type { BrowserWindow } from 'electron';
import type { GlobalBin, LogMessageEvent } from '../../shared/types';
import type { AppStore } from '../services/store';
import type { FileWatcherManager, SyncLimits } from '../services/watcher';
import type { DownloaderService } from '../services/downloader';
import type { ProcessRegistry } from '../services/process-registry';

export interface MainContext {
  getMainWindow: () => BrowserWindow | null;
  store: AppStore;
  watchers: FileWatcherManager;
  downloader: DownloaderService;
  registry: ProcessRegistry;
  logsImagesDir: string;
  emitLog: (message: string, type?: LogMessageEvent['type']) => void;
  emitProgress: (percent: number) => void;
  getBinSyncLimits: () => SyncLimits;
  getBinsWithStats: (forceRefresh?: boolean | string) => Promise<GlobalBin[]>;
  syncWatchersForBins: () => Promise<void>;
}
