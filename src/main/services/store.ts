import path from 'node:path';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import type {
  AppSettings,
  FilterSettings,
  FolderStats,
  GlobalBin,
  HotlinkItem,
  MediaLogsState,
  ProjectNotesData,
  V1MigrationPayload,
} from '../../shared/types';
import {
  DEFAULT_FILTERS,
  DEFAULT_LOG_SLOTS,
  DEFAULT_SETTINGS,
} from '../../shared/constants';
import { normalizePathKey } from './paths';

interface SettingsFile {
  settings: AppSettings;
  filters: FilterSettings;
}

interface WorkspacesFile {
  workspacePath: string;
  bins: Array<{ name: string; path: string }>;
}

interface ProjectsMetaFile {
  projectOrders: Record<string, string[]>;
  folderOrders: Record<string, string[]>;
  openFolders: Record<string, string[]>;
  projectNotes: Record<string, ProjectNotesData>;
}

interface LogsFile {
  logs: MediaLogsState;
  hotlinks: HotlinkItem[];
}

interface StatsCacheFile {
  entries: Record<string, FolderStats>;
}

const MAX_STATS_CACHE_ENTRIES = 5000;

function defaultNotesData(): ProjectNotesData {
  return {
    text: '',
    activeTabId: 'tab_default',
    tabs: [
      {
        id: 'tab_default',
        name: 'Video 1',
        sourceUrl: '',
        sort: 'chrono',
        timestamps: [],
      },
    ],
  };
}

function normalizeNotesData(
  raw?: Partial<ProjectNotesData> & {
    sourceUrl?: string;
    timestamps?: ProjectNotesData['tabs'][number]['timestamps'];
  }
): ProjectNotesData {
  if (!raw || typeof raw !== 'object') return defaultNotesData();

  let tabs = Array.isArray(raw.tabs) && raw.tabs.length > 0 ? raw.tabs : null;
  if (!tabs) {
    tabs = [
      {
        id: 'tab_default',
        name: 'Video 1',
        sourceUrl: raw.sourceUrl || '',
        sort: 'chrono',
        timestamps: Array.isArray(raw.timestamps) ? raw.timestamps : [],
      },
    ];
  }

  const activeTabId =
    raw.activeTabId && tabs.some((t) => t.id === raw.activeTabId)
      ? raw.activeTabId
      : tabs[0].id;

  return {
    text: typeof raw.text === 'string' ? raw.text : '',
    activeTabId,
    tabs: tabs.map((t, idx) => ({
      id: t.id || `tab_${idx}`,
      name: t.name || `Video ${idx + 1}`,
      sourceUrl: typeof t.sourceUrl === 'string' ? t.sourceUrl : '',
      sort: t.sort === 'custom' ? 'custom' : 'chrono',
      timestamps: Array.isArray(t.timestamps) ? t.timestamps : [],
    })),
  };
}

function parseLegacyDate(dateStr?: string): number {
  if (!dateStr || dateStr === 'Never') return 0;
  const parsed = Date.parse(dateStr);
  return Number.isNaN(parsed) ? 0 : parsed;
}

export class AppStore {
  private readonly dataDir: string;
  private readonly migrationSentinel: string;
  private settingsFile: SettingsFile = {
    settings: { ...DEFAULT_SETTINGS },
    filters: { ...DEFAULT_FILTERS },
  };
  private workspacesFile: WorkspacesFile = {
    workspacePath: '',
    bins: [],
  };
  private projectsMeta: ProjectsMetaFile = {
    projectOrders: {},
    folderOrders: {},
    openFolders: {},
    projectNotes: {},
  };
  private logsFile: LogsFile = {
    logs: {
      slots: [...DEFAULT_LOG_SLOTS],
      data: {},
    },
    hotlinks: [],
  };
  private statsCache: StatsCacheFile = {
    entries: {},
  };
  private writeQueue: Map<string, Promise<void>> = new Map();
  private statsSaveTimer: NodeJS.Timeout | null = null;

  constructor(baseDataDir: string) {
    this.dataDir = baseDataDir;
    this.migrationSentinel = path.join(this.dataDir, '.migrated-v1');
  }

  async init(): Promise<void> {
    await fsp.mkdir(this.dataDir, { recursive: true });

    const [settings, workspaces, projectsMeta, logs, stats] = await Promise.all([
      this.readJson<Partial<SettingsFile>>('settings.json'),
      this.readJson<Partial<WorkspacesFile>>('workspaces.json'),
      this.readJson<Partial<ProjectsMetaFile>>('projects-meta.json'),
      this.readJson<Partial<LogsFile>>('logs.json'),
      this.readJson<Partial<StatsCacheFile>>('stats-cache.json'),
    ]);

    if (settings) {
      this.settingsFile = {
        settings: { ...DEFAULT_SETTINGS, ...(settings.settings ?? {}) },
        filters: { ...DEFAULT_FILTERS, ...(settings.filters ?? {}) },
      };
    }

    if (workspaces) {
      this.workspacesFile = {
        workspacePath: workspaces.workspacePath ?? '',
        bins: Array.isArray(workspaces.bins) ? workspaces.bins : [],
      };
    }

    if (projectsMeta) {
      this.projectsMeta = {
        projectOrders: projectsMeta.projectOrders ?? {},
        folderOrders: projectsMeta.folderOrders ?? {},
        openFolders: projectsMeta.openFolders ?? {},
        projectNotes: projectsMeta.projectNotes ?? {},
      };
    }

    if (logs) {
      const slots =
        Array.isArray(logs.logs?.slots) && logs.logs.slots.length > 0
          ? logs.logs.slots.filter(Boolean)
          : [...DEFAULT_LOG_SLOTS];
      this.logsFile = {
        logs: {
          slots,
          data: logs.logs?.data ?? {},
        },
        hotlinks: Array.isArray(logs.hotlinks) ? logs.hotlinks : [],
      };
    }

    if (stats?.entries && typeof stats.entries === 'object') {
      this.statsCache = { entries: stats.entries };
    }
  }

  needsV1Migration(): boolean {
    return !fs.existsSync(this.migrationSentinel);
  }

  async migrateFromV1(payload: V1MigrationPayload): Promise<void> {
    if (!this.needsV1Migration()) return;

    if (payload.settings) {
      this.settingsFile.settings = {
        ...DEFAULT_SETTINGS,
        ...payload.settings,
        syncLimitFiles: Number(payload.settings.syncLimitFiles) || DEFAULT_SETTINGS.syncLimitFiles,
        syncLimitMB: Number(payload.settings.syncLimitMB) || DEFAULT_SETTINGS.syncLimitMB,
      };
    }

    if (payload.filters) {
      this.settingsFile.filters = {
        ...DEFAULT_FILTERS,
        ...payload.filters,
      };
    }

    if (typeof payload.workspace === 'string' && payload.workspace.trim()) {
      this.workspacesFile.workspacePath = payload.workspace;
    }

    if (Array.isArray(payload.favorites) && payload.favorites.length > 0) {
      const seen = new Set<string>();
      this.workspacesFile.bins = payload.favorites
        .filter((b) => b && typeof b.path === 'string' && b.path.trim())
        .filter((b) => {
          const key = normalizePathKey(b.path);
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .map((b) => ({
          name: b.name || path.basename(b.path).toUpperCase(),
          path: b.path,
        }));
    }

    if (Array.isArray(payload.hotlinks)) {
      this.logsFile.hotlinks = payload.hotlinks.filter((h) => h && h.url);
    }

    if (Array.isArray(payload.logSlots) && payload.logSlots.length > 0) {
      this.logsFile.logs.slots = payload.logSlots.filter(Boolean);
    }

    if (payload.logsData && typeof payload.logsData === 'object') {
      const normalizedData: MediaLogsState['data'] = {};
      for (const [slot, val] of Object.entries(payload.logsData)) {
        if (!val) continue;
        normalizedData[slot] = {
          img: val.img || '',
          date: val.date || 'Never',
          updatedAt: parseLegacyDate(val.date),
        };
      }
      this.logsFile.logs.data = normalizedData;
    }

    if (payload.projectOrders) {
      for (const [wsPath, order] of Object.entries(payload.projectOrders)) {
        if (Array.isArray(order)) {
          this.projectsMeta.projectOrders[normalizePathKey(wsPath)] = order;
        }
      }
    }

    if (payload.folderOrders) {
      for (const [projPath, order] of Object.entries(payload.folderOrders)) {
        if (Array.isArray(order)) {
          this.projectsMeta.folderOrders[normalizePathKey(projPath)] = order;
        }
      }
    }

    if (payload.projectNotes) {
      for (const [projPath, rawNotes] of Object.entries(payload.projectNotes)) {
        this.projectsMeta.projectNotes[normalizePathKey(projPath)] = normalizeNotesData(rawNotes);
      }
    }

    await Promise.all([
      this.writeJson('settings.json', this.settingsFile),
      this.writeJson('workspaces.json', this.workspacesFile),
      this.writeJson('projects-meta.json', this.projectsMeta),
      this.writeJson('logs.json', this.logsFile),
      fsp.writeFile(this.migrationSentinel, new Date().toISOString(), 'utf8'),
    ]);
  }

  getSettings(): AppSettings {
    return { ...this.settingsFile.settings };
  }

  async saveSettings(settings: AppSettings): Promise<void> {
    this.settingsFile.settings = {
      ...DEFAULT_SETTINGS,
      ...settings,
      syncLimitFiles: Math.max(1, Number(settings.syncLimitFiles) || DEFAULT_SETTINGS.syncLimitFiles),
      syncLimitMB: Math.max(1, Number(settings.syncLimitMB) || DEFAULT_SETTINGS.syncLimitMB),
    };
    await this.writeJson('settings.json', this.settingsFile);
  }

  getFilters(): FilterSettings {
    return { ...this.settingsFile.filters };
  }

  async saveFilters(filters: FilterSettings): Promise<void> {
    this.settingsFile.filters = { ...DEFAULT_FILTERS, ...filters };
    await this.writeJson('settings.json', this.settingsFile);
  }

  getWorkspacePath(): string {
    return this.workspacesFile.workspacePath;
  }

  async setWorkspacePath(workspacePath: string): Promise<void> {
    this.workspacesFile.workspacePath = workspacePath;
    await this.writeJson('workspaces.json', this.workspacesFile);
  }

  getBins(): GlobalBin[] {
    return this.workspacesFile.bins.map((b) => ({ ...b }));
  }

  async addBin(bin: { name: string; path: string }): Promise<boolean> {
    const key = normalizePathKey(bin.path);
    if (this.workspacesFile.bins.some((b) => normalizePathKey(b.path) === key)) {
      return false;
    }
    this.workspacesFile.bins.unshift({ name: bin.name, path: bin.path });
    await this.writeJson('workspaces.json', this.workspacesFile);
    return true;
  }

  async removeBin(binPath: string): Promise<GlobalBin[]> {
    const key = normalizePathKey(binPath);
    this.workspacesFile.bins = this.workspacesFile.bins.filter(
      (b) => normalizePathKey(b.path) !== key
    );
    await this.writeJson('workspaces.json', this.workspacesFile);
    return this.getBins();
  }

  async reorderBins(bins: Array<{ name: string; path: string }>): Promise<void> {
    this.workspacesFile.bins = bins.map((b) => ({ name: b.name, path: b.path }));
    await this.writeJson('workspaces.json', this.workspacesFile);
  }

  getLogs(): MediaLogsState {
    return {
      slots: [...this.logsFile.logs.slots],
      data: { ...this.logsFile.logs.data },
    };
  }

  async saveLogs(logs: MediaLogsState): Promise<void> {
    this.logsFile.logs = {
      slots: logs.slots.filter(Boolean),
      data: { ...logs.data },
    };
    await this.writeJson('logs.json', this.logsFile);
  }

  getHotlinks(): HotlinkItem[] {
    return [...this.logsFile.hotlinks];
  }

  async saveHotlinks(hotlinks: HotlinkItem[]): Promise<void> {
    this.logsFile.hotlinks = [...hotlinks];
    await this.writeJson('logs.json', this.logsFile);
  }

  getProjectOrder(workspacePath: string): string[] {
    return [...(this.projectsMeta.projectOrders[normalizePathKey(workspacePath)] ?? [])];
  }

  async saveProjectOrder(workspacePath: string, order: string[]): Promise<void> {
    this.projectsMeta.projectOrders[normalizePathKey(workspacePath)] = [...order];
    await this.writeJson('projects-meta.json', this.projectsMeta);
  }

  getFolderOrder(projectPath: string): string[] {
    return [...(this.projectsMeta.folderOrders[normalizePathKey(projectPath)] ?? [])];
  }

  async saveFolderOrder(projectPath: string, order: string[]): Promise<void> {
    this.projectsMeta.folderOrders[normalizePathKey(projectPath)] = [...order];
    await this.writeJson('projects-meta.json', this.projectsMeta);
  }

  getOpenFolders(projectPath: string): string[] {
    return [...(this.projectsMeta.openFolders[normalizePathKey(projectPath)] ?? [])];
  }

  async saveOpenFolders(projectPath: string, openFolders: string[]): Promise<void> {
    this.projectsMeta.openFolders[normalizePathKey(projectPath)] = [...openFolders];
    await this.writeJson('projects-meta.json', this.projectsMeta);
  }

  getProjectNotes(projectPath: string): ProjectNotesData {
    const existing = this.projectsMeta.projectNotes[normalizePathKey(projectPath)];
    return normalizeNotesData(existing);
  }

  async saveProjectNotes(projectPath: string, data: ProjectNotesData): Promise<void> {
    this.projectsMeta.projectNotes[normalizePathKey(projectPath)] = normalizeNotesData(data);
    await this.writeJson('projects-meta.json', this.projectsMeta);
  }

  getCachedStats(dirPath: string): FolderStats | undefined {
    return this.statsCache.entries[normalizePathKey(dirPath)];
  }

  setCachedStats(dirPath: string, stats: FolderStats): void {
    const key = normalizePathKey(dirPath);
    this.statsCache.entries[key] = { ...stats, scannedAt: Date.now() };
    this.pruneStatsCache();
    this.scheduleStatsSave();
  }

  invalidateStatsUnder(dirPath: string): void {
    const prefix = normalizePathKey(dirPath);
    let changed = false;
    for (const key of Object.keys(this.statsCache.entries)) {
      if (key === prefix || key.startsWith(prefix + path.sep) || prefix.startsWith(key + path.sep)) {
        delete this.statsCache.entries[key];
        changed = true;
      }
    }
    if (changed) this.scheduleStatsSave();
  }

  async flushStatsCache(): Promise<void> {
    if (this.statsSaveTimer) {
      clearTimeout(this.statsSaveTimer);
      this.statsSaveTimer = null;
    }
    await this.writeJson('stats-cache.json', this.statsCache);
  }

  private pruneStatsCache(): void {
    const keys = Object.keys(this.statsCache.entries);
    if (keys.length <= MAX_STATS_CACHE_ENTRIES) return;
    keys.sort(
      (a, b) =>
        (this.statsCache.entries[a].scannedAt ?? 0) -
        (this.statsCache.entries[b].scannedAt ?? 0)
    );
    const excess = keys.length - MAX_STATS_CACHE_ENTRIES;
    for (let i = 0; i < excess; i++) {
      delete this.statsCache.entries[keys[i]];
    }
  }

  private scheduleStatsSave(): void {
    if (this.statsSaveTimer) return;
    this.statsSaveTimer = setTimeout(() => {
      this.statsSaveTimer = null;
      this.writeJson('stats-cache.json', this.statsCache).catch(() => {});
    }, 500);
  }

  private async readJson<T>(fileName: string): Promise<T | null> {
    const filePath = path.join(this.dataDir, fileName);
    try {
      const raw = await fsp.readFile(filePath, 'utf8');
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  private writeJson(fileName: string, data: unknown): Promise<void> {
    const filePath = path.join(this.dataDir, fileName);
    const previous = this.writeQueue.get(fileName) ?? Promise.resolve();

    const next = previous
      .catch(() => {})
      .then(async () => {
        await fsp.mkdir(this.dataDir, { recursive: true });
        const serialized = JSON.stringify(data, null, 2);
        const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
        await fsp.writeFile(tmpPath, serialized, 'utf8');
        try {
          await fsp.rename(tmpPath, filePath);
        } catch {
          // Windows antivirus / transient EPERM fallback
          await fsp.writeFile(filePath, serialized, 'utf8');
          await fsp.unlink(tmpPath).catch(() => {});
        }
      });

    this.writeQueue.set(fileName, next);
    return next;
  }
}
