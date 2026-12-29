import { dialog, ipcMain } from 'electron';
import fsp from 'node:fs/promises';
import { IPC } from '../../shared/channels';
import type {
  ActionResult,
  ClipperExportRequest,
  ClipperUnsavedState,
  ClipperVideoInfo,
} from '../../shared/types';
import type { MainContext } from './context';

export function registerClipperIpc(ctx: MainContext): void {
  ipcMain.handle(IPC.CLIPPER_SELECT_VIDEO, async (): Promise<string | null> => {
    const win = ctx.getMainWindow();
    const options: Electron.OpenDialogOptions = {
      properties: ['openFile'],
      title: 'Select Video to Clip',
      filters: [
        { name: 'Videos', extensions: ['mp4', 'mov', 'mkv', 'webm', 'm4v', 'avi'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  ipcMain.handle(
    IPC.CLIPPER_PROBE_VIDEO,
    async (_event, filePath: string): Promise<ActionResult<ClipperVideoInfo>> => {
      try {
        const info = await ctx.clipper.probeVideo(filePath);
        return { ok: true, data: info };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    }
  );

  ipcMain.handle(
    IPC.CLIPPER_LOAD_URL,
    async (_event, url: string): Promise<ActionResult<ClipperVideoInfo>> => {
      try {
        const settings = ctx.store.getSettings();
        const info = await ctx.clipper.loadFromUrl(url, settings);
        return { ok: true, data: info };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    }
  );

  ipcMain.handle(IPC.CLIPPER_CANCEL_LOAD, async (): Promise<ActionResult> => {
    ctx.clipper.cancelLoad();
    return { ok: true };
  });

  ipcMain.handle(
    IPC.CLIPPER_GENERATE_PROXY,
    async (
      _event,
      sourcePath: string
    ): Promise<ActionResult<{ proxyPath: string; proxyStreamUrl: string }>> => {
      try {
        const res = await ctx.clipper.generatePreviewProxy(sourcePath);
        return { ok: true, data: res };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    }
  );

  ipcMain.handle(
    IPC.CLIPPER_SAVE_FULL_SOURCE,
    async (
      _event,
      sourcePath: string,
      destDir: string
    ): Promise<ActionResult<{ savedPath: string }>> => {
      try {
        const res = await ctx.clipper.saveFullSource(sourcePath, destDir);
        return { ok: true, data: res };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    }
  );

  ipcMain.handle(
    IPC.CLIPPER_CLEANUP_TEMP,
    async (_event, paths: string[]): Promise<ActionResult> => {
      await ctx.clipper.cleanupTempPaths(Array.isArray(paths) ? paths : []);
      return { ok: true };
    }
  );

  ipcMain.handle(
    IPC.CLIPPER_GET_TEMP_DIR,
    async (): Promise<{ activeDir: string; defaultDir: string }> => {
      const activeDir = ctx.clipper.getTempDir();
      await fsp.mkdir(activeDir, { recursive: true }).catch(() => {});
      return {
        activeDir,
        defaultDir: ctx.clipper.getDefaultTempDir(),
      };
    }
  );

  ipcMain.handle(
    IPC.CLIPPER_EXPORT_BATCH,
    async (_event, req: ClipperExportRequest): Promise<ActionResult> => {
      try {
        const settings = ctx.store.getSettings();
        ctx.clipper.runExportBatch(req, settings).catch((err) => {
          ctx.emitLog(`Clipper export error: ${(err as Error).message}`, 'error');
        });
        return { ok: true };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    }
  );

  ipcMain.handle(IPC.CLIPPER_CANCEL_EXPORT, async (): Promise<ActionResult> => {
    ctx.clipper.cancelExport();
    return { ok: true };
  });

  ipcMain.handle(
    IPC.CLIPPER_SET_UNSAVED_STATE,
    async (_event, state: ClipperUnsavedState): Promise<void> => {
      ctx.setClipperUnsavedState({
        hasUnsavedTempSource: Boolean(state?.hasUnsavedTempSource),
        tempSourceName: typeof state?.tempSourceName === 'string' ? state.tempSourceName : '',
        unexportedClipCount: Math.max(0, Number(state?.unexportedClipCount) || 0),
      });
    }
  );

  ipcMain.handle(IPC.SYSTEM_CONFIRM_QUIT, async (): Promise<void> => {
    ctx.confirmQuit();
  });
}
