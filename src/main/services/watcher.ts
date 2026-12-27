import chokidar, { type FSWatcher } from 'chokidar';
import fs from 'node:fs';
import type { FolderStats, GlobalBin } from '../../shared/types';
import { normalizePathKey } from './paths';

export interface WatcherCallbacks {
  onWorkspaceChanged: (workspacePath: string) => void;
  onProjectChanged: (projectPath: string) => void;
  onBinChanged: (binPath: string) => void;
}

export interface SyncLimits {
  maxFiles: number;
  maxBytes: number;
}

const DEBOUNCE_MS = 350;

export class FileWatcherManager {
  private workspaceWatcher: FSWatcher | null = null;
  private workspacePath = '';
  private workspaceTimer: NodeJS.Timeout | null = null;

  private projectWatcher: FSWatcher | null = null;
  private projectPath = '';
  private projectTimer: NodeJS.Timeout | null = null;

  private binWatchers: Map<string, { watcher: FSWatcher; rawPath: string }> = new Map();
  private binTimers: Map<string, NodeJS.Timeout> = new Map();

  private readonly callbacks: WatcherCallbacks;

  constructor(callbacks: WatcherCallbacks) {
    this.callbacks = callbacks;
  }

  async watchWorkspace(targetPath: string): Promise<void> {
    const key = normalizePathKey(targetPath);
    if (key === normalizePathKey(this.workspacePath) && this.workspaceWatcher) {
      return;
    }

    await this.unwatchWorkspace();
    if (!targetPath || !fs.existsSync(targetPath)) return;

    this.workspacePath = targetPath;
    const watcher = chokidar.watch(targetPath, {
      ignoreInitial: true,
      depth: 1,
      persistent: true,
      ignorePermissionErrors: true,
    });

    const trigger = () => {
      if (this.workspaceTimer) clearTimeout(this.workspaceTimer);
      this.workspaceTimer = setTimeout(() => {
        this.workspaceTimer = null;
        this.callbacks.onWorkspaceChanged(targetPath);
      }, DEBOUNCE_MS);
    };

    watcher.on('addDir', trigger);
    watcher.on('unlinkDir', trigger);
    watcher.on('error', () => {});
    this.workspaceWatcher = watcher;
  }

  async unwatchWorkspace(): Promise<void> {
    if (this.workspaceTimer) {
      clearTimeout(this.workspaceTimer);
      this.workspaceTimer = null;
    }
    if (this.workspaceWatcher) {
      await this.workspaceWatcher.close().catch(() => {});
      this.workspaceWatcher = null;
    }
    this.workspacePath = '';
  }

  async watchProject(targetPath: string): Promise<void> {
    const key = normalizePathKey(targetPath);
    if (key === normalizePathKey(this.projectPath) && this.projectWatcher) {
      return;
    }

    await this.unwatchProject();
    if (!targetPath || !fs.existsSync(targetPath)) return;

    this.projectPath = targetPath;
    const watcher = chokidar.watch(targetPath, {
      ignoreInitial: true,
      persistent: true,
      ignorePermissionErrors: true,
      awaitWriteFinish: {
        stabilityThreshold: 250,
        pollInterval: 100,
      },
    });

    const trigger = () => {
      if (this.projectTimer) clearTimeout(this.projectTimer);
      this.projectTimer = setTimeout(() => {
        this.projectTimer = null;
        this.callbacks.onProjectChanged(targetPath);
      }, DEBOUNCE_MS);
    };

    watcher.on('add', trigger);
    watcher.on('unlink', trigger);
    watcher.on('addDir', trigger);
    watcher.on('unlinkDir', trigger);
    watcher.on('error', () => {});
    this.projectWatcher = watcher;
  }

  async unwatchProject(): Promise<void> {
    if (this.projectTimer) {
      clearTimeout(this.projectTimer);
      this.projectTimer = null;
    }
    if (this.projectWatcher) {
      await this.projectWatcher.close().catch(() => {});
      this.projectWatcher = null;
    }
    this.projectPath = '';
  }

  async syncBinWatchers(
    bins: GlobalBin[],
    getStats: (binPath: string) => FolderStats | undefined,
    limits: SyncLimits
  ): Promise<void> {
    const desiredKeys = new Set<string>();

    for (const bin of bins) {
      if (!bin.path || !fs.existsSync(bin.path)) continue;
      const stats = getStats(bin.path);
      const withinLimits =
        !stats || (stats.count <= limits.maxFiles && stats.size <= limits.maxBytes);
      if (!withinLimits) continue;

      const key = normalizePathKey(bin.path);
      desiredKeys.add(key);

      if (!this.binWatchers.has(key)) {
        const watcher = chokidar.watch(bin.path, {
          ignoreInitial: true,
          persistent: true,
          ignorePermissionErrors: true,
          awaitWriteFinish: {
            stabilityThreshold: 250,
            pollInterval: 100,
          },
        });

        const trigger = () => {
          const existingTimer = this.binTimers.get(key);
          if (existingTimer) clearTimeout(existingTimer);
          const timer = setTimeout(() => {
            this.binTimers.delete(key);
            this.callbacks.onBinChanged(bin.path);
          }, DEBOUNCE_MS);
          this.binTimers.set(key, timer);
        };

        watcher.on('add', trigger);
        watcher.on('unlink', trigger);
        watcher.on('addDir', trigger);
        watcher.on('unlinkDir', trigger);
        watcher.on('error', () => {});
        this.binWatchers.set(key, { watcher, rawPath: bin.path });
      }
    }

    for (const [key, entry] of this.binWatchers.entries()) {
      if (!desiredKeys.has(key)) {
        const timer = this.binTimers.get(key);
        if (timer) {
          clearTimeout(timer);
          this.binTimers.delete(key);
        }
        await entry.watcher.close().catch(() => {});
        this.binWatchers.delete(key);
      }
    }
  }

  async closeAll(): Promise<void> {
    await this.unwatchWorkspace();
    await this.unwatchProject();
    for (const timer of this.binTimers.values()) {
      clearTimeout(timer);
    }
    this.binTimers.clear();
    await Promise.all(
      Array.from(this.binWatchers.values()).map((entry) =>
        entry.watcher.close().catch(() => {})
      )
    );
    this.binWatchers.clear();
  }
}
