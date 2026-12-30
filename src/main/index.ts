import { app, BrowserWindow, clipboard, nativeImage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { IPC } from '../shared/channels';
import { GITHUB_RELEASE_REPO, UPDATE_CHECK_INTERVAL_MS } from '../shared/constants';
import type {
  ClipperUnsavedState,
  GlobalBin,
  JobUpdateEvent,
  LogMessageEvent,
  UpdateInfo,
} from '../shared/types';
import { hasClipperUnsavedWork } from '../shared/clipper-utils';
import {
  registerMediaProtocolHandler,
  registerMediaProtocolScheme,
} from './protocols';
import { AppStore } from './services/store';
import { FileWatcherManager } from './services/watcher';
import { ProcessRegistry } from './services/process-registry';
import { DownloaderService } from './services/downloader';
import { BinaryUpdater } from './services/updater-bins';
import { ClipboardWatcher } from './services/clipboard';
import { checkGitHubRelease } from './services/updater';
import { DownloadArchiveStore } from './services/duplicates';
import { RemoveBgService } from './services/removebg';
import { ClipperService } from './services/clipper';
import { scanFolderStats } from './services/scanner';
import { normalizePathKey, type BinaryLocatorOptions } from './services/paths';
import { registerStorageIpc } from './ipc/storage.ipc';
import { registerWorkspaceIpc } from './ipc/workspace.ipc';
import { registerDownloadIpc } from './ipc/download.ipc';
import { registerSystemIpc } from './ipc/system.ipc';
import { registerRemoveBgIpc } from './ipc/removebg.ipc';
import { registerClipperIpc } from './ipc/clipper.ipc';
import type { MainContext } from './ipc/context';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

registerMediaProtocolScheme();

if (process.platform === 'win32') {
  app.setAppUserModelId('com.boombi.mediamanager');
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

let mainWindow: BrowserWindow | null = null;
const registry = new ProcessRegistry();

function sendToRenderer<T>(channel: string, payload: T): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function createLogEvent(
  message: string,
  type: LogMessageEvent['type'] = 'normal'
): LogMessageEvent {
  return {
    id: `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    message,
    type,
    timestamp: Date.now(),
  };
}

async function bootstrap(): Promise<void> {
  registerMediaProtocolHandler();

  const appVersion = app.getVersion();
  const userDataPath = app.getPath('userData');
  const dataDir = path.join(userDataPath, 'data');
  const logsImagesDir = path.join(userDataPath, 'MediaManagerLogs');

  const store = new AppStore(dataDir);
  await store.init();
  const archive = new DownloadArchiveStore(dataDir);
  await archive.init();

  const emitLog = (message: string, type: LogMessageEvent['type'] = 'normal') => {
    if (
      message.includes('No supported JavaScript runtime') ||
      message.includes('No video formats found') ||
      message.includes('No video could be found in this tweet')
    ) {
      return;
    }
    sendToRenderer(IPC.EVENT_LOG, createLogEvent(message, type));
  };

  const emitProgress = (percent: number, jobId?: string) => {
    sendToRenderer(IPC.EVENT_PROGRESS, { percent, jobId });
  };

  const emitJobUpdate = (event: JobUpdateEvent) => {
    sendToRenderer(IPC.EVENT_JOB_UPDATE, event);
  };

  const getBinSyncLimits = () => {
    const s = store.getSettings();
    return {
      maxFiles: s.syncLimitFiles || 2000,
      maxBytes: (s.syncLimitMB || 5000) * 1024 * 1024,
    };
  };

  const getBinsWithStats = async (
    forceRefresh: boolean | string = false
  ): Promise<GlobalBin[]> => {
    const bins = store.getBins();
    const limits = getBinSyncLimits();

    return Promise.all(
      bins.map(async (bin) => {
        const shouldForce =
          forceRefresh === true ||
          (typeof forceRefresh === 'string' &&
            normalizePathKey(forceRefresh) === normalizePathKey(bin.path));

        let stats = shouldForce ? undefined : store.getCachedStats(bin.path);
        if (!stats) {
          stats = await scanFolderStats(bin.path);
          store.setCachedStats(bin.path, stats);
        }

        const syncSkipped = stats.count > limits.maxFiles || stats.size > limits.maxBytes;
        return { ...bin, stats, syncSkipped };
      })
    );
  };

  const watchers = new FileWatcherManager({
    onWorkspaceChanged: (wsPath) => {
      store.invalidateStatsUnder(wsPath);
      sendToRenderer(IPC.EVENT_WORKSPACE_CHANGED, undefined);
    },
    onProjectChanged: (projPath) => {
      store.invalidateStatsUnder(projPath);
      sendToRenderer(IPC.EVENT_PROJECT_CHANGED, projPath);
    },
    onBinChanged: async (binPath) => {
      store.invalidateStatsUnder(binPath);
      const updatedBins = await getBinsWithStats(binPath);
      sendToRenderer(IPC.EVENT_BINS_CHANGED, updatedBins);
      await syncWatchersForBins();
    },
  });

  const syncWatchersForBins = async () => {
    const bins = store.getBins();
    const limits = getBinSyncLimits();
    await watchers.syncBinWatchers(
      bins,
      (p) => store.getCachedStats(p),
      limits
    );
  };

  const binaryOptions: BinaryLocatorOptions = {
    isPackaged: app.isPackaged,
    appPath: app.getAppPath(),
    resourcesPath: process.resourcesPath,
    userDataPath,
  };

  const binaryUpdater = new BinaryUpdater(binaryOptions, registry, emitLog);

  const downloader = new DownloaderService(
    binaryOptions,
    registry,
    {
      onLog: emitLog,
      onProgress: emitProgress,
      onJobUpdate: emitJobUpdate,
      onTargetUpdated: async (targetDir, isAbsolute) => {
        store.invalidateStatsUnder(targetDir);
        if (isAbsolute) {
          const updatedBins = await getBinsWithStats(targetDir);
          sendToRenderer(IPC.EVENT_BINS_CHANGED, updatedBins);
        } else {
          sendToRenderer(IPC.EVENT_PROJECT_CHANGED, targetDir);
        }
      },
    },
    () => binaryUpdater.waitForUpdates(),
    archive
  );

  const clipboardWatcher = new ClipboardWatcher(
    async () => {
      try {
        return await clipboard.readText();
      } catch {
        return '';
      }
    },
    (event) => {
      sendToRenderer(IPC.EVENT_CLIPBOARD_URL, event);
    },
    750
  );

  const checkForUpdates = async (force = false): Promise<UpdateInfo> => {
    const cached = store.getUpdateInfo();
    if (
      !force &&
      cached &&
      !cached.error &&
      cached.currentVersion === appVersion &&
      Date.now() - cached.checkedAt < UPDATE_CHECK_INTERVAL_MS
    ) {
      return cached;
    }

    const fresh = await checkGitHubRelease(appVersion, GITHUB_RELEASE_REPO);
    if (!fresh.error) {
      await store.saveUpdateInfo(fresh);
    }
    if (fresh.hasUpdate) {
      sendToRenderer(IPC.EVENT_UPDATE_AVAILABLE, fresh);
    }
    return fresh;
  };

  const modelsDir = path.join(userDataPath, 'models', 'removebg');
  const rawWorkerPath = path.resolve(__dirname, '../workers/removebg.worker.mjs');
  const workerPath = app.isPackaged
    ? rawWorkerPath.replace('app.asar', 'app.asar.unpacked')
    : rawWorkerPath;

  const removeBg = new RemoveBgService({
    modelsDir,
    workerPath,
    onModelProgress: (ev) => sendToRenderer(IPC.EVENT_REMOVEBG_MODEL_PROGRESS, ev),
    onJobUpdate: (ev) => sendToRenderer(IPC.EVENT_REMOVEBG_JOB_UPDATE, ev),
    onBatchDone: (ev) => {
      sendToRenderer(IPC.EVENT_REMOVEBG_BATCH_DONE, ev);
    },
    onLog: emitLog,
  });

  const clipperTempDir = path.join(userDataPath, 'temp', 'clipper');
  const clipper = new ClipperService({
    tempDir: clipperTempDir,
    getCustomTempDir: () => store.getSettings().clipperTempDir,
    binaryOptions,
    registry,
    waitForBinaryUpdates: () => binaryUpdater.waitForUpdates(),
    onLoadProgress: (ev) => sendToRenderer(IPC.EVENT_CLIPPER_LOAD_PROGRESS, ev),
    onExportUpdate: (ev) => sendToRenderer(IPC.EVENT_CLIPPER_EXPORT_UPDATE, ev),
    onBatchDone: (ev) => sendToRenderer(IPC.EVENT_CLIPPER_BATCH_DONE, ev),
    onLog: emitLog,
  });
  // Sweep any leftover temp Clipper files from crashed sessions on startup
  clipper.sweepTempDir().catch(() => {});

  let clipperUnsavedState: ClipperUnsavedState = {
    hasUnsavedTempSource: false,
    tempSourceName: '',
    unexportedClipCount: 0,
  };
  let forceQuitConfirmed = false;

  const ctx: MainContext = {
    appVersion,
    getMainWindow: () => mainWindow,
    store,
    archive,
    watchers,
    downloader,
    registry,
    clipboardWatcher,
    removeBg,
    clipper,
    logsImagesDir,
    emitLog,
    emitProgress,
    emitJobUpdate,
    getBinSyncLimits,
    getBinsWithStats,
    syncWatchersForBins,
    checkForUpdates,
    getEngineVersions: () => binaryUpdater.getEngineVersions(),
    updateEngines: () => binaryUpdater.updateEnginesManual(),
    setClipperUnsavedState: (state) => {
      clipperUnsavedState = state;
    },
    confirmQuit: () => {
      forceQuitConfirmed = true;
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.close();
      } else {
        app.quit();
      }
    },
  };

  registerStorageIpc(ctx);
  registerWorkspaceIpc(ctx);
  registerDownloadIpc(ctx);
  registerSystemIpc(ctx);
  registerRemoveBgIpc(ctx);
  registerClipperIpc(ctx);

  const createWindow = () => {
    const rawIcoCandidate = path.join(app.getAppPath(), 'icon.ico');
    const unpackedIcoCandidate = app.isPackaged
      ? rawIcoCandidate.replace('app.asar', 'app.asar.unpacked')
      : rawIcoCandidate;
    const pngCandidate = path.join(app.getAppPath(), 'icon.png');
    const iconCandidate = fs.existsSync(unpackedIcoCandidate)
      ? unpackedIcoCandidate
      : fs.existsSync(rawIcoCandidate)
        ? rawIcoCandidate
        : pngCandidate;

    let appIcon: Electron.NativeImage | undefined;
    if (fs.existsSync(iconCandidate)) {
      const loaded = nativeImage.createFromPath(iconCandidate);
      if (!loaded.isEmpty()) {
        const size = loaded.getSize();
        appIcon =
          size.width > 256 || size.height > 256
            ? loaded.resize({ width: 256, height: 256, quality: 'best' })
            : loaded;
      }
    }

    const preloadPath = path.resolve(__dirname, '../preload/index.cjs');
    const isSmokeTest = process.env.MEDIA_MANAGER_SMOKE_TEST === '1';

    mainWindow = new BrowserWindow({
      width: 1280,
      height: 880,
      minWidth: 950,
      minHeight: 650,
      show: !isSmokeTest,
      backgroundColor: '#0d0e10',
      title: 'Media Manager',
      icon: appIcon,
      autoHideMenuBar: true,
      webPreferences: {
        preload: preloadPath,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
      },
    });

    if (appIcon && process.platform === 'win32') {
      mainWindow.setIcon(appIcon);
    }

    const settings = store.getSettings();
    if (settings.alwaysOnTop && !isSmokeTest) {
      mainWindow.setAlwaysOnTop(true);
    }

    if (isSmokeTest) {
      mainWindow.webContents.on('did-fail-load', (_e, code, desc) => {
        console.error(`SMOKE_TEST_FAIL: did-fail-load ${code} ${desc}`);
        app.exit(1);
      });
      mainWindow.webContents.on('render-process-gone', (_e, details) => {
        console.error(`SMOKE_TEST_FAIL: render-process-gone ${details.reason}`);
        app.exit(1);
      });
      mainWindow.webContents.on('did-finish-load', async () => {
        try {
          const check = await mainWindow!.webContents.executeJavaScript(`
            (async () => {
              const hasApi = typeof window.api === 'object' && typeof window.api.init === 'function';
              const hasNode = typeof window.require !== 'undefined';
              const title = document.title;
              await new Promise(r => setTimeout(r, 350));
              const heading = document.querySelector('h1')?.textContent || '';
              return { hasApi, hasNode, title, heading };
            })()
          `);
          if (!check.hasApi || check.hasNode || check.heading.trim().toLowerCase() !== 'media manager') {
            console.error('SMOKE_TEST_FAIL:', JSON.stringify(check));
            app.exit(1);
            return;
          }
          console.log('SMOKE_TEST_OK:', JSON.stringify(check));
          app.quit();
        } catch (err) {
          console.error('SMOKE_TEST_FAIL:', err);
          app.exit(1);
        }
      });
    }

    const devServerUrl = process.env.VITE_DEV_SERVER_URL;
    if (devServerUrl) {
      mainWindow.loadURL(devServerUrl);
    } else {
      mainWindow.loadFile(path.resolve(app.getAppPath(), 'dist-renderer/index.html'));
    }

    mainWindow.on('close', (e) => {
      if (forceQuitConfirmed || isSmokeTest) return;
      if (!hasClipperUnsavedWork(clipperUnsavedState)) return;
      e.preventDefault();
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
        sendToRenderer(IPC.EVENT_CLOSE_REQUESTED, clipperUnsavedState);
      }
    });

    mainWindow.on('closed', () => {
      mainWindow = null;
    });
  };

  createWindow();

  if (process.env.MEDIA_MANAGER_SMOKE_TEST !== '1') {
    binaryUpdater.scheduleStartupUpdates();
    if (store.getSettings().clipboardListener) {
      clipboardWatcher.start().catch(() => {});
    }
    setTimeout(() => {
      checkForUpdates(false).catch(() => {});
    }, 3500);
  }

  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });

  let quitCleanupDone = false;
  let quitCleanupRunning = false;

  app.on('before-quit', (event) => {
    if (quitCleanupDone) return;
    event.preventDefault();
    if (quitCleanupRunning) return;
    quitCleanupRunning = true;

    clipboardWatcher.stop();
    downloader.cancelActiveTransfers();
    registry.killAll();

    // Wait for Clipper media server shutdown & temp file cleanup before exiting
    Promise.race([
      Promise.allSettled([
        clipper.dispose(),
        removeBg.dispose(),
        watchers.closeAll(),
        store.flushStatsCache(),
      ]),
      new Promise<void>((resolve) => setTimeout(resolve, 2500)),
    ]).finally(() => {
      quitCleanupDone = true;
      app.quit();
    });
  });
}

app.whenReady().then(bootstrap);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
