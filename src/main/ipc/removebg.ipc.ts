import { dialog, ipcMain } from 'electron';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { IPC } from '../../shared/channels';
import { REMOVEBG_SUPPORTED_EXTENSIONS } from '../../shared/constants';
import type {
  ActionResult,
  RemoveBgBatchRequest,
  RemoveBgModelStatus,
  StagedFileItem,
} from '../../shared/types';
import type { MainContext } from './context';

export function registerRemoveBgIpc(ctx: MainContext): void {
  ipcMain.handle(IPC.REMOVEBG_GET_MODELS, async (): Promise<RemoveBgModelStatus[]> =>
    ctx.removeBg.listModels()
  );

  ipcMain.handle(
    IPC.REMOVEBG_DOWNLOAD_MODEL,
    async (_event, modelId: string): Promise<ActionResult<RemoveBgModelStatus>> => {
      try {
        const status = await ctx.removeBg.downloadModel(modelId);
        return { ok: true, data: status };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    }
  );

  ipcMain.handle(
    IPC.REMOVEBG_CANCEL_DOWNLOAD,
    async (_event, modelId: string): Promise<ActionResult> => {
      ctx.removeBg.cancelModelDownload(modelId);
      return { ok: true };
    }
  );

  ipcMain.handle(
    IPC.REMOVEBG_DELETE_MODEL,
    async (_event, modelId: string): Promise<ActionResult<RemoveBgModelStatus[]>> => {
      try {
        const models = await ctx.removeBg.deleteModel(modelId);
        return { ok: true, data: models };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    }
  );

  ipcMain.handle(IPC.REMOVEBG_SELECT_IMAGES, async (): Promise<StagedFileItem[]> => {
    const win = ctx.getMainWindow();
    const options: Electron.OpenDialogOptions = {
      properties: ['openFile', 'multiSelections'],
      title: 'Select Images for Background Removal',
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) return [];

    const items: StagedFileItem[] = [];
    for (const fp of result.filePaths) {
      const ext = path.extname(fp).toLowerCase();
      if (!REMOVEBG_SUPPORTED_EXTENSIONS.includes(ext)) continue;
      try {
        const st = await fsp.stat(fp);
        if (!st.isFile()) continue;
        items.push({
          path: fp,
          name: path.basename(fp),
          size: st.size,
          isZip: false,
        });
      } catch {
        // skip
      }
    }
    return items;
  });

  ipcMain.handle(
    IPC.REMOVEBG_RUN_BATCH,
    async (_event, req: RemoveBgBatchRequest): Promise<ActionResult> => {
      try {
        // Run batch asynchronously so IPC returns immediately while progress streams
        ctx.removeBg.runBatch(req).catch((err) => {
          ctx.emitLog(`Remove BG batch error: ${(err as Error).message}`, 'error');
        });
        return { ok: true };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    }
  );

  ipcMain.handle(IPC.REMOVEBG_CANCEL_BATCH, async (): Promise<ActionResult> => {
    await ctx.removeBg.cancelBatch();
    return { ok: true };
  });

  ipcMain.handle(
    IPC.REMOVEBG_SAVE_EDITED,
    async (
      _event,
      outputPath: string,
      pngBuffer: ArrayBuffer
    ): Promise<ActionResult<{ outputPath: string; size: number }>> => {
      try {
        const bytes = new Uint8Array(pngBuffer);
        const allowedDirs = [
          ctx.store.getWorkspacePath(),
          ...ctx.store.getBins().map((b) => b.path),
        ].filter(Boolean);
        const saved = await ctx.removeBg.saveEditedCutout(outputPath, bytes, allowedDirs);
        return { ok: true, data: saved };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    }
  );
}
