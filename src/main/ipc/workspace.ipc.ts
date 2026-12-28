import { dialog, ipcMain, shell } from 'electron';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { IPC } from '../../shared/channels';
import type {
  ActionResult,
  FolderStats,
  ProjectEntry,
  ProjectListResponse,
  StagedFileItem,
  SubfolderEntry,
  SubfolderListResponse,
} from '../../shared/types';
import { resolveSafeChildPath, validateWindowsSegment } from '../services/paths';
import {
  listImmediateDirectories,
  listSubfoldersRecursive,
  scanFolderStats,
} from '../services/scanner';
import type { MainContext } from './context';

async function inspectFilePaths(filePaths: string[]): Promise<StagedFileItem[]> {
  const results: StagedFileItem[] = [];
  for (const fp of filePaths) {
    if (!fp) continue;
    try {
      const st = await fsp.stat(fp);
      if (!st.isFile()) continue;
      const name = path.basename(fp);
      results.push({
        path: fp,
        name,
        size: st.size,
        isZip: name.toLowerCase().endsWith('.zip'),
      });
    } catch {
      // skip inaccessible paths
    }
  }
  return results;
}

export function registerWorkspaceIpc(ctx: MainContext): void {
  const getStatsCached = async (
    dirPath: string,
    forceRefresh = false
  ): Promise<FolderStats> => {
    if (!forceRefresh) {
      const cached = ctx.store.getCachedStats(dirPath);
      if (cached) return cached;
    }
    const fresh = await scanFolderStats(dirPath);
    ctx.store.setCachedStats(dirPath, fresh);
    return fresh;
  };

  const listSubfoldersForProject = async (
    projectPath: string,
    forceRefresh = false
  ): Promise<SubfolderListResponse> => {
    if (!projectPath || !fs.existsSync(projectPath)) {
      return { subfolders: [], order: [], openFolders: [] };
    }

    const diskFolders = await listSubfoldersRecursive(projectPath);
    const savedOrder = ctx.store.getFolderOrder(projectPath);

    const statsEntries = await Promise.all(
      diskFolders.map(async (relPath) => {
        const fullPath = path.join(projectPath, relPath);
        const stats = await getStatsCached(fullPath, forceRefresh);
        return { name: relPath, fullPath, stats } satisfies SubfolderEntry;
      })
    );

    const statsMap = new Map(statsEntries.map((e) => [e.name, e.stats]));
    const newFolders = diskFolders
      .filter((f) => !savedOrder.includes(f))
      .sort((a, b) => (statsMap.get(b)?.time ?? 0) - (statsMap.get(a)?.time ?? 0));

    const mergedOrder = [...newFolders, ...savedOrder.filter((f) => diskFolders.includes(f))];
    await ctx.store.saveFolderOrder(projectPath, mergedOrder);

    return {
      subfolders: statsEntries,
      order: mergedOrder,
      openFolders: ctx.store.getOpenFolders(projectPath),
    };
  };

  ipcMain.handle(
    IPC.WORKSPACE_SELECT_FOLDER,
    async (_event, title?: string): Promise<string | null> => {
      const win = ctx.getMainWindow();
      const options: Electron.OpenDialogOptions = {
        properties: ['openDirectory'],
        title: title || 'Select Destination / Project Folder',
      };
      const result = win
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options);
      if (result.canceled || result.filePaths.length === 0) return null;
      return result.filePaths[0];
    }
  );

  ipcMain.handle(IPC.WORKSPACE_SELECT_COOKIE_FILE, async (): Promise<string | null> => {
    const win = ctx.getMainWindow();
    const options: Electron.OpenDialogOptions = {
      properties: ['openFile'],
      title: 'Select Manual Cookie File (.txt)',
      filters: [{ name: 'Cookie Text Files', extensions: ['txt'] }],
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  ipcMain.handle(IPC.WORKSPACE_SELECT_LOCAL_FILES, async (): Promise<StagedFileItem[]> => {
    const win = ctx.getMainWindow();
    const options: Electron.OpenDialogOptions = {
      properties: ['openFile', 'multiSelections'],
      title: 'Select Local Files or ZIP Archives',
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) return [];
    return inspectFilePaths(result.filePaths);
  });

  ipcMain.handle(
    IPC.WORKSPACE_INSPECT_FILES,
    async (_event, filePaths: string[]): Promise<StagedFileItem[]> => inspectFilePaths(filePaths)
  );

  ipcMain.handle(
    IPC.WORKSPACE_LIST_PROJECTS,
    async (_event, workspacePath: string, forceRefresh = false): Promise<ProjectListResponse> => {
      if (!workspacePath || !fs.existsSync(workspacePath)) {
        return { projects: [], order: [] };
      }

      const dirs = await listImmediateDirectories(workspacePath);
      const projects: ProjectEntry[] = await Promise.all(
        dirs.map(async (d) => ({
          name: d.name,
          path: d.fullPath,
          time: d.time,
          stats: await getStatsCached(d.fullPath, forceRefresh),
        }))
      );

      const savedOrder = ctx.store.getProjectOrder(workspacePath);
      const diskNames = projects.map((p) => p.name);
      const statsMap = new Map(projects.map((p) => [p.name, p.stats]));

      const newProjects = diskNames
        .filter((n) => !savedOrder.includes(n))
        .sort((a, b) => (statsMap.get(b)?.time ?? 0) - (statsMap.get(a)?.time ?? 0));

      const mergedOrder = [...newProjects, ...savedOrder.filter((n) => diskNames.includes(n))];
      await ctx.store.saveProjectOrder(workspacePath, mergedOrder);

      return { projects, order: mergedOrder };
    }
  );

  ipcMain.handle(
    IPC.WORKSPACE_CREATE_PROJECT,
    async (
      _event,
      workspacePath: string,
      projectName: string,
      templateId?: string
    ): Promise<ActionResult<{ name: string; path: string }>> => {
      const check = validateWindowsSegment(projectName);
      if (!check.ok) return check;
      if (!workspacePath || !fs.existsSync(workspacePath)) {
        return { ok: false, error: 'Workspace folder does not exist.' };
      }

      const trimmed = projectName.trim();
      const targetPath = path.join(workspacePath, trimmed);
      try {
        await fsp.mkdir(targetPath, { recursive: true });

        // Scaffold selected (or default) project folder template
        const chosenId = templateId ?? ctx.store.getDefaultTemplateId();
        const template = ctx.store.getTemplates().find((t) => t.id === chosenId);
        if (template && template.folders.length > 0) {
          const createdOrder: string[] = [];
          const openRoots = new Set<string>();
          for (const rawFolder of template.folders) {
            const safe = resolveSafeChildPath(targetPath, rawFolder);
            if (!safe.ok) continue;
            await fsp.mkdir(safe.fullPath, { recursive: true });
            const parts = safe.normalizedRelative.split('/');
            let acc = '';
            for (let i = 0; i < parts.length; i++) {
              acc = i === 0 ? parts[i] : `${acc}/${parts[i]}`;
              if (!createdOrder.includes(acc)) createdOrder.push(acc);
              if (i < parts.length - 1) openRoots.add(acc);
            }
          }
          if (createdOrder.length > 0) {
            await ctx.store.saveFolderOrder(targetPath, createdOrder);
          }
          if (openRoots.size > 0) {
            await ctx.store.saveOpenFolders(targetPath, Array.from(openRoots));
          }
        }

        ctx.store.invalidateStatsUnder(workspacePath);
        return { ok: true, data: { name: trimmed, path: targetPath } };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    }
  );

  ipcMain.handle(
    IPC.WORKSPACE_OPEN_PROJECT,
    async (_event, projectPath: string): Promise<ActionResult<SubfolderListResponse>> => {
      try {
        await fsp.mkdir(projectPath, { recursive: true });
        await ctx.watchers.watchProject(projectPath);
        const data = await listSubfoldersForProject(projectPath, false);
        return { ok: true, data };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    }
  );

  ipcMain.handle(IPC.WORKSPACE_CLOSE_PROJECT, async (): Promise<ActionResult> => {
    await ctx.watchers.unwatchProject();
    return { ok: true };
  });

  ipcMain.handle(
    IPC.WORKSPACE_LIST_SUBFOLDERS,
    async (
      _event,
      projectPath: string,
      forceRefresh = false
    ): Promise<SubfolderListResponse> => listSubfoldersForProject(projectPath, forceRefresh)
  );

  ipcMain.handle(
    IPC.WORKSPACE_CREATE_SUBFOLDER,
    async (
      _event,
      projectPath: string,
      relativeFolder: string
    ): Promise<ActionResult<{ normalized: string }>> => {
      const resolved = resolveSafeChildPath(projectPath, relativeFolder);
      if (!resolved.ok) return resolved;

      try {
        await fsp.mkdir(resolved.fullPath, { recursive: true });
        const existingOrder = ctx.store.getFolderOrder(projectPath);
        if (!existingOrder.includes(resolved.normalizedRelative)) {
          await ctx.store.saveFolderOrder(projectPath, [
            resolved.normalizedRelative,
            ...existingOrder,
          ]);
        }
        ctx.store.invalidateStatsUnder(projectPath);
        return { ok: true, data: { normalized: resolved.normalizedRelative } };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    }
  );

  ipcMain.handle(
    IPC.WORKSPACE_DELETE_PATH,
    async (_event, targetPath: string): Promise<ActionResult> => {
      try {
        if (!targetPath || !fs.existsSync(targetPath)) {
          return { ok: false, error: 'Target folder does not exist.' };
        }
        const resolved = path.resolve(targetPath);
        await shell.trashItem(resolved);
        ctx.store.invalidateStatsUnder(resolved);
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error: `Could not move to Recycle Bin (check if a file is open in another app): ${(err as Error).message}`,
        };
      }
    }
  );

  ipcMain.handle(
    IPC.WORKSPACE_OPEN_EXPLORER,
    async (_event, targetPath: string): Promise<ActionResult> => {
      if (!targetPath || !fs.existsSync(targetPath)) {
        return { ok: false, error: `Path does not exist: ${targetPath}` };
      }
      const settings = ctx.store.getSettings();
      const resolved = path.resolve(targetPath);
      try {
        if (settings.focusExp && process.platform === 'win32') {
          const proc = spawn('explorer.exe', [resolved], {
            detached: true,
            stdio: 'ignore',
          });
          proc.unref();
        } else {
          const errStr = await shell.openPath(resolved);
          if (errStr) return { ok: false, error: errStr };
        }
        return { ok: true };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    }
  );

  ipcMain.handle(
    IPC.WORKSPACE_REVEAL_FILE,
    async (_event, filePath: string): Promise<ActionResult> => {
      if (!filePath) return { ok: false, error: 'Missing file path.' };
      const resolved = path.resolve(filePath);
      if (fs.existsSync(resolved)) {
        shell.showItemInFolder(resolved);
        return { ok: true };
      }
      const parent = path.dirname(resolved);
      if (fs.existsSync(parent)) {
        await shell.openPath(parent);
        return { ok: true };
      }
      return { ok: false, error: 'File no longer exists on disk.' };
    }
  );

  ipcMain.handle(IPC.WORKSPACE_PATH_EXISTS, async (_event, targetPath: string): Promise<boolean> =>
    Boolean(targetPath && fs.existsSync(targetPath))
  );
}
