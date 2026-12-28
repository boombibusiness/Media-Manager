import { clipboard, ipcMain } from 'electron';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { IPC } from '../../shared/channels';
import type {
  ActionResult,
  AppSettings,
  FilterSettings,
  GlobalBin,
  HotlinkItem,
  InitPayload,
  MediaLogsState,
  ProjectNotesData,
  ProjectTemplate,
  V1MigrationPayload,
  WorkspaceRecord,
} from '../../shared/types';
import type { MainContext } from './context';

async function safeUnlink(filePath?: string): Promise<void> {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) {
      await fsp.unlink(filePath);
    }
  } catch {
    // ignore missing or locked file
  }
}

export function registerStorageIpc(ctx: MainContext): void {
  const buildInitPayload = async (): Promise<InitPayload> => {
    const workspacePath = ctx.store.getWorkspacePath();
    const workspaceExists = Boolean(workspacePath && fs.existsSync(workspacePath));
    if (workspaceExists) {
      await ctx.watchers.watchWorkspace(workspacePath);
    }
    const bins = await ctx.getBinsWithStats(false);
    await ctx.syncWatchersForBins();

    return {
      needsV1Migration: ctx.store.needsV1Migration(),
      appVersion: ctx.appVersion,
      settings: ctx.store.getSettings(),
      filters: ctx.store.getFilters(),
      workspacePath,
      workspaceExists,
      workspaces: ctx.store.getWorkspaces(),
      templates: ctx.store.getTemplates(),
      defaultTemplateId: ctx.store.getDefaultTemplateId(),
      bins,
      logs: ctx.store.getLogs(),
      hotlinks: ctx.store.getHotlinks(),
      updateInfo: ctx.store.getUpdateInfo(),
    };
  };

  ipcMain.handle(IPC.STORAGE_INIT, async () => buildInitPayload());

  ipcMain.handle(IPC.STORAGE_MIGRATE_V1, async (_event, payload: V1MigrationPayload) => {
    await ctx.store.migrateFromV1(payload);
    return buildInitPayload();
  });

  ipcMain.handle(
    IPC.STORAGE_SAVE_SETTINGS,
    async (_event, settings: AppSettings): Promise<ActionResult> => {
      await ctx.store.saveSettings(settings);
      const win = ctx.getMainWindow();
      if (win && !win.isDestroyed()) {
        win.setAlwaysOnTop(Boolean(settings.alwaysOnTop));
      }
      if (settings.clipboardListener) {
        await ctx.clipboardWatcher.start();
      } else {
        ctx.clipboardWatcher.stop();
      }
      await ctx.syncWatchersForBins();
      return { ok: true };
    }
  );

  ipcMain.handle(
    IPC.STORAGE_SAVE_FILTERS,
    async (_event, filters: FilterSettings): Promise<ActionResult> => {
      await ctx.store.saveFilters(filters);
      return { ok: true };
    }
  );

  ipcMain.handle(
    IPC.STORAGE_SET_WORKSPACE,
    async (_event, workspacePath: string): Promise<ActionResult<WorkspaceRecord[]>> => {
      const workspaces = await ctx.store.setWorkspacePath(workspacePath);
      if (workspacePath && fs.existsSync(workspacePath)) {
        await ctx.watchers.watchWorkspace(workspacePath);
      } else {
        await ctx.watchers.unwatchWorkspace();
      }
      return { ok: true, data: workspaces };
    }
  );

  ipcMain.handle(
    IPC.STORAGE_PIN_WORKSPACE,
    async (
      _event,
      workspacePath: string,
      pinned: boolean
    ): Promise<ActionResult<WorkspaceRecord[]>> => {
      const workspaces = await ctx.store.setWorkspacePinned(workspacePath, pinned);
      return { ok: true, data: workspaces };
    }
  );

  ipcMain.handle(
    IPC.STORAGE_REMOVE_WORKSPACE,
    async (_event, workspacePath: string): Promise<ActionResult<WorkspaceRecord[]>> => {
      const workspaces = await ctx.store.removeWorkspace(workspacePath);
      return { ok: true, data: workspaces };
    }
  );

  ipcMain.handle(
    IPC.STORAGE_SAVE_TEMPLATES,
    async (
      _event,
      templates: ProjectTemplate[],
      defaultTemplateId: string
    ): Promise<ActionResult> => {
      await ctx.store.saveTemplates(templates, defaultTemplateId);
      return { ok: true };
    }
  );

  ipcMain.handle(
    IPC.STORAGE_GET_BINS,
    async (_event, forceRefresh: boolean | string = false): Promise<GlobalBin[]> => {
      const bins = await ctx.getBinsWithStats(forceRefresh);
      await ctx.syncWatchersForBins();
      return bins;
    }
  );

  ipcMain.handle(
    IPC.STORAGE_ADD_BIN,
    async (_event, folderPath: string): Promise<ActionResult<GlobalBin>> => {
      if (!folderPath || !fs.existsSync(folderPath)) {
        return { ok: false, error: 'Selected folder does not exist.' };
      }
      const nickname = path.basename(folderPath).toUpperCase() || folderPath;
      const added = await ctx.store.addBin({ name: nickname, path: folderPath });
      if (!added) {
        return { ok: false, error: 'Folder is already a Global Bin.' };
      }
      const bins = await ctx.getBinsWithStats(folderPath);
      await ctx.syncWatchersForBins();
      const created = bins.find((b) => b.path === folderPath) ?? {
        name: nickname,
        path: folderPath,
      };
      return { ok: true, data: created };
    }
  );

  ipcMain.handle(
    IPC.STORAGE_REMOVE_BIN,
    async (_event, binPath: string): Promise<ActionResult<GlobalBin[]>> => {
      await ctx.store.removeBin(binPath);
      const bins = await ctx.getBinsWithStats(false);
      await ctx.syncWatchersForBins();
      return { ok: true, data: bins };
    }
  );

  ipcMain.handle(
    IPC.STORAGE_REORDER_BINS,
    async (_event, bins: Array<{ name: string; path: string }>): Promise<ActionResult> => {
      await ctx.store.reorderBins(bins);
      return { ok: true };
    }
  );

  ipcMain.handle(IPC.STORAGE_GET_LOGS, async (): Promise<MediaLogsState> => ctx.store.getLogs());

  ipcMain.handle(
    IPC.STORAGE_SAVE_LOGS,
    async (_event, logs: MediaLogsState): Promise<ActionResult> => {
      await ctx.store.saveLogs(logs);
      return { ok: true };
    }
  );

  ipcMain.handle(
    IPC.STORAGE_SAVE_LOG_IMAGE_BUFFER,
    async (
      _event,
      platform: string,
      fileName: string,
      arrayBuffer: ArrayBuffer
    ): Promise<ActionResult<MediaLogsState>> => {
      try {
        await fsp.mkdir(ctx.logsImagesDir, { recursive: true });
        const logs = ctx.store.getLogs();
        const prevImg = logs.data[platform]?.img;
        await safeUnlink(prevImg);

        const rawExt = path.extname(fileName || '').toLowerCase();
        const ext = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.avif'].includes(rawExt)
          ? rawExt
          : '.png';
        const safePlatform = platform.replace(/[^a-zA-Z0-9]/g, '_') || 'slot';
        const destPath = path.join(ctx.logsImagesDir, `${safePlatform}_log_${Date.now()}${ext}`);

        await fsp.writeFile(destPath, Buffer.from(arrayBuffer));
        const now = Date.now();
        logs.data[platform] = {
          img: destPath,
          date: new Date(now).toLocaleString(),
          updatedAt: now,
        };
        await ctx.store.saveLogs(logs);
        return { ok: true, data: logs };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    }
  );

  ipcMain.handle(
    IPC.STORAGE_SAVE_LOG_IMAGE_CLIPBOARD,
    async (_event, platform: string): Promise<ActionResult<MediaLogsState>> => {
      try {
        const items = await clipboard.read();
        let imageBuffer: Buffer | null = null;
        let ext = '.png';

        for (const item of items) {
          const imageType =
            item.types.find((t) => t === 'image/png') ??
            item.types.find((t) => t.startsWith('image/'));
          if (!imageType) continue;
          const payload = await item.getType(imageType);
          if (payload instanceof Blob) {
            const arrBuf = await payload.arrayBuffer();
            if (arrBuf.byteLength > 0) {
              imageBuffer = Buffer.from(arrBuf);
              if (imageType === 'image/jpeg') ext = '.jpg';
              else if (imageType === 'image/webp') ext = '.webp';
              else if (imageType === 'image/gif') ext = '.gif';
              else ext = '.png';
              break;
            }
          }
        }

        if (!imageBuffer) {
          return { ok: false, error: 'No image found in clipboard.' };
        }
        await fsp.mkdir(ctx.logsImagesDir, { recursive: true });
        const logs = ctx.store.getLogs();
        await safeUnlink(logs.data[platform]?.img);

        const safePlatform = platform.replace(/[^a-zA-Z0-9]/g, '_') || 'slot';
        const destPath = path.join(ctx.logsImagesDir, `${safePlatform}_log_${Date.now()}${ext}`);
        await fsp.writeFile(destPath, imageBuffer);

        const now = Date.now();
        logs.data[platform] = {
          img: destPath,
          date: new Date(now).toLocaleString(),
          updatedAt: now,
        };
        await ctx.store.saveLogs(logs);
        return { ok: true, data: logs };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    }
  );

  ipcMain.handle(
    IPC.STORAGE_CLEAR_LOG,
    async (_event, platform: string): Promise<ActionResult<MediaLogsState>> => {
      const logs = ctx.store.getLogs();
      await safeUnlink(logs.data[platform]?.img);
      logs.data[platform] = { img: '', date: 'Never', updatedAt: 0 };
      await ctx.store.saveLogs(logs);
      return { ok: true, data: logs };
    }
  );

  ipcMain.handle(IPC.STORAGE_CLEAR_ALL_LOGS, async (): Promise<ActionResult<MediaLogsState>> => {
    const logs = ctx.store.getLogs();
    for (const platform of logs.slots) {
      await safeUnlink(logs.data[platform]?.img);
      logs.data[platform] = { img: '', date: 'Never', updatedAt: 0 };
    }
    await ctx.store.saveLogs(logs);
    return { ok: true, data: logs };
  });

  ipcMain.handle(
    IPC.STORAGE_REMOVE_LOG_SLOT,
    async (_event, platform: string): Promise<ActionResult<MediaLogsState>> => {
      const logs = ctx.store.getLogs();
      await safeUnlink(logs.data[platform]?.img);
      logs.slots = logs.slots.filter((s) => s !== platform);
      delete logs.data[platform];
      await ctx.store.saveLogs(logs);
      return { ok: true, data: logs };
    }
  );

  ipcMain.handle(IPC.STORAGE_GET_HOTLINKS, async (): Promise<HotlinkItem[]> =>
    ctx.store.getHotlinks()
  );

  ipcMain.handle(
    IPC.STORAGE_SAVE_HOTLINKS,
    async (_event, hotlinks: HotlinkItem[]): Promise<ActionResult> => {
      await ctx.store.saveHotlinks(hotlinks);
      return { ok: true };
    }
  );

  ipcMain.handle(
    IPC.STORAGE_GET_NOTES,
    async (_event, projectPath: string): Promise<ProjectNotesData> =>
      ctx.store.getProjectNotes(projectPath)
  );

  ipcMain.handle(
    IPC.STORAGE_SAVE_NOTES,
    async (_event, projectPath: string, data: ProjectNotesData): Promise<ActionResult> => {
      await ctx.store.saveProjectNotes(projectPath, data);
      return { ok: true };
    }
  );

  ipcMain.handle(
    IPC.STORAGE_SAVE_PROJECT_ORDER,
    async (_event, workspacePath: string, order: string[]): Promise<ActionResult> => {
      await ctx.store.saveProjectOrder(workspacePath, order);
      return { ok: true };
    }
  );

  ipcMain.handle(
    IPC.STORAGE_SAVE_FOLDER_ORDER,
    async (_event, projectPath: string, order: string[]): Promise<ActionResult> => {
      await ctx.store.saveFolderOrder(projectPath, order);
      return { ok: true };
    }
  );

  ipcMain.handle(
    IPC.STORAGE_SAVE_OPEN_FOLDERS,
    async (_event, projectPath: string, openFolders: string[]): Promise<ActionResult> => {
      await ctx.store.saveOpenFolders(projectPath, openFolders);
      return { ok: true };
    }
  );
}
