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
  ProjectTemplate,
  UpdateInfo,
  V1MigrationPayload,
  WorkspaceRecord,
} from '../../shared/types';
import {
  BUILTIN_PROJECT_TEMPLATES,
  DEFAULT_FILTERS,
  DEFAULT_LOG_SLOTS,
  DEFAULT_SETTINGS,
  MAX_RECENT_WORKSPACES,
  REMOVEBG_MODELS,
} from '../../shared/constants';
import { normalizePathKey } from './paths';

interface SettingsFile {
  settings: AppSettings;
  filters: FilterSettings;
  updateInfo?: UpdateInfo | null;
}

interface WorkspacesFile {
  workspacePath: string;
  workspaces: WorkspaceRecord[];
  bins: Array<{ name: string; path: string }>;
  templates: ProjectTemplate[];
  defaultTemplateId: string;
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

function cloneBuiltInTemplates(): ProjectTemplate[] {
  return BUILTIN_PROJECT_TEMPLATES.map((t) => ({
    ...t,
    folders: [...t.folders],
  }));
}

export class AppStore {
  private readonly dataDir: string;
  private readonly migrationSentinel: string;
  private settingsFile: SettingsFile = {
    settings: { ...DEFAULT_SETTINGS },
    filters: { ...DEFAULT_FILTERS },
    updateInfo: null,
  };
  private workspacesFile: WorkspacesFile = {
    workspacePath: '',
    workspaces: [],
    bins: [],
    templates: cloneBuiltInTemplates(),
    defaultTemplateId: 'empty',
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
      const mergedSettings = { ...DEFAULT_SETTINGS, ...(settings.settings ?? {}) };
      let migratedSettings = false;
      if (
        mergedSettings.removeBgModelId &&
        !REMOVEBG_MODELS.some((m) => m.id === mergedSettings.removeBgModelId)
      ) {
        mergedSettings.removeBgModelId = DEFAULT_SETTINGS.removeBgModelId;
        migratedSettings = true;
      }
      this.settingsFile = {
        settings: mergedSettings,
        filters: { ...DEFAULT_FILTERS, ...(settings.filters ?? {}) },
        updateInfo: settings.updateInfo ?? null,
      };
      if (migratedSettings) {
        await this.writeJson('settings.json', this.settingsFile);
      }
    }

    if (workspaces) {
      const wsPath = workspaces.workspacePath ?? '';
      let wsList: WorkspaceRecord[] = Array.isArray(workspaces.workspaces)
        ? workspaces.workspaces.filter((w) => w && typeof w.path === 'string' && w.path.trim())
        : [];

      // Ensure active workspace is included in recent workspaces list
      if (
        wsPath &&
        !wsList.some((w) => normalizePathKey(w.path) === normalizePathKey(wsPath))
      ) {
        wsList = [
          {
            path: wsPath,
            name: path.basename(wsPath) || wsPath,
            pinned: false,
            lastOpenedAt: Date.now(),
          },
          ...wsList,
        ];
      }

      let templatesChanged = false;
      let loadedTemplates =
        Array.isArray(workspaces.templates) && workspaces.templates.length > 0
          ? workspaces.templates.filter((t) => {
              // Remove legacy unmodified K-Pop edit preset if present
              const isLegacyKpop =
                t.id === 'kpop-edit' &&
                t.builtIn &&
                t.name === 'K-Pop edit';
              if (isLegacyKpop) {
                templatesChanged = true;
                return false;
              }
              return true;
            }).map((t) => {
              if (t.id === 'standard-edit') {
                const needsRename = t.name === 'Standard edit';
                const needsUnlock = Boolean(t.builtIn);
                if (needsRename || needsUnlock) {
                  templatesChanged = true;
                  return {
                    ...t,
                    name: needsRename ? 'Standard Edit' : t.name,
                    builtIn: false,
                  };
                }
              }
              return t;
            })
          : cloneBuiltInTemplates();

      if (loadedTemplates.length === 0) {
        loadedTemplates = cloneBuiltInTemplates();
        templatesChanged = true;
      }

      const defaultTemplateId =
        workspaces.defaultTemplateId &&
        loadedTemplates.some((t) => t.id === workspaces.defaultTemplateId)
          ? workspaces.defaultTemplateId
          : loadedTemplates[0].id;
      if (defaultTemplateId !== workspaces.defaultTemplateId) {
        templatesChanged = true;
      }

      this.workspacesFile = {
        workspacePath: wsPath,
        workspaces: this.trimWorkspaces(wsList),
        bins: Array.isArray(workspaces.bins) ? workspaces.bins : [],
        templates: loadedTemplates,
        defaultTemplateId,
      };

      if (templatesChanged) {
        await this.writeJson('workspaces.json', this.workspacesFile);
      }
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
      this.upsertWorkspaceRecord(payload.workspace);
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

  getUpdateInfo(): UpdateInfo | null {
    return this.settingsFile.updateInfo ? { ...this.settingsFile.updateInfo } : null;
  }

  async saveUpdateInfo(info: UpdateInfo | null): Promise<void> {
    this.settingsFile.updateInfo = info;
    await this.writeJson('settings.json', this.settingsFile);
  }

  getWorkspacePath(): string {
    return this.workspacesFile.workspacePath;
  }

  getWorkspaces(): WorkspaceRecord[] {
    return this.workspacesFile.workspaces.map((w) => ({
      ...w,
      exists: fs.existsSync(w.path),
    }));
  }

  async setWorkspacePath(workspacePath: string): Promise<WorkspaceRecord[]> {
    this.workspacesFile.workspacePath = workspacePath;
    if (workspacePath && workspacePath.trim()) {
      this.upsertWorkspaceRecord(workspacePath);
    }
    await this.writeJson('workspaces.json', this.workspacesFile);
    return this.getWorkspaces();
  }

  async setWorkspacePinned(workspacePath: string, pinned: boolean): Promise<WorkspaceRecord[]> {
    const key = normalizePathKey(workspacePath);
    const target = this.workspacesFile.workspaces.find((w) => normalizePathKey(w.path) === key);
    if (target) {
      target.pinned = pinned;
      this.workspacesFile.workspaces = this.trimWorkspaces(this.workspacesFile.workspaces);
      await this.writeJson('workspaces.json', this.workspacesFile);
    }
    return this.getWorkspaces();
  }

  async removeWorkspace(workspacePath: string): Promise<WorkspaceRecord[]> {
    const key = normalizePathKey(workspacePath);
    this.workspacesFile.workspaces = this.workspacesFile.workspaces.filter(
      (w) => normalizePathKey(w.path) !== key
    );
    await this.writeJson('workspaces.json', this.workspacesFile);
    return this.getWorkspaces();
  }

  getTemplates(): ProjectTemplate[] {
    return this.workspacesFile.templates.map((t) => ({ ...t, folders: [...t.folders] }));
  }

  getDefaultTemplateId(): string {
    return this.workspacesFile.defaultTemplateId;
  }

  async saveTemplates(templates: ProjectTemplate[], defaultTemplateId: string): Promise<void> {
    const cleaned = templates
      .filter((t) => t && t.id && t.name.trim())
      .map((t) => ({
        id: t.id,
        name: t.name.trim(),
        folders: Array.isArray(t.folders)
          ? t.folders.map((f) => f.trim()).filter(Boolean)
          : [],
        builtIn: Boolean(t.builtIn),
      }));

    const finalTemplates = cleaned.length > 0 ? cleaned : cloneBuiltInTemplates();
    const validDefault = finalTemplates.some((t) => t.id === defaultTemplateId)
      ? defaultTemplateId
      : finalTemplates[0].id;

    this.workspacesFile.templates = finalTemplates;
    this.workspacesFile.defaultTemplateId = validDefault;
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

  private upsertWorkspaceRecord(workspacePath: string): void {
    const key = normalizePathKey(workspacePath);
    const existing = this.workspacesFile.workspaces.find((w) => normalizePathKey(w.path) === key);
    const name = path.basename(workspacePath) || workspacePath;
    if (existing) {
      existing.path = workspacePath;
      existing.name = name;
      existing.lastOpenedAt = Date.now();
    } else {
      this.workspacesFile.workspaces.unshift({
        path: workspacePath,
        name,
        pinned: false,
        lastOpenedAt: Date.now(),
      });
    }
    this.workspacesFile.workspaces = this.trimWorkspaces(this.workspacesFile.workspaces);
  }

  private trimWorkspaces(list: WorkspaceRecord[]): WorkspaceRecord[] {
    const pinned = list
      .filter((w) => w.pinned)
      .sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
    const recent = list
      .filter((w) => !w.pinned)
      .sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)
      .slice(0, MAX_RECENT_WORKSPACES);
    return [...pinned, ...recent];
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
          await fsp.writeFile(filePath, serialized, 'utf8');
          await fsp.unlink(tmpPath).catch(() => {});
        }
      });

    this.writeQueue.set(fileName, next);
    return next;
  }
}
