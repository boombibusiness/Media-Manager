import { ipcMain } from 'electron';
import { IPC } from '../../shared/channels';
import type { ActionResult, DownloadRequest } from '../../shared/types';
import type { MainContext } from './context';

export function registerDownloadIpc(ctx: MainContext): void {
  ipcMain.handle(
    IPC.DOWNLOAD_RUN,
    async (_event, req: DownloadRequest): Promise<ActionResult> => {
      try {
        const settings = ctx.store.getSettings();
        await ctx.downloader.run(req, settings);
        return { ok: true };
      } catch (err) {
        const msg = (err as Error).message;
        ctx.emitLog(`CRITICAL FAILURE: ${msg}`, 'error');
        return { ok: false, error: msg };
      }
    }
  );

  ipcMain.handle(IPC.DOWNLOAD_CANCEL_ALL, async (): Promise<ActionResult> => {
    ctx.registry.killAll();
    ctx.downloader.cancelActiveTransfers();
    ctx.emitLog('Cancelled all active downloads and file transfers.', 'warn');
    ctx.emitProgress(0);
    return { ok: true };
  });
}
