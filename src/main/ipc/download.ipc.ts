import { ipcMain } from 'electron';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { IPC } from '../../shared/channels';
import { parseClipRange } from '../../shared/clip-range';
import type {
  ActionResult,
  DownloadRequest,
  DuplicateCheckRequest,
  DuplicateCheckResult,
} from '../../shared/types';
import { isTikTokShortlink, resolveTikTokRedirectUrl } from '../services/downloader';
import { findLocalTransferConflict } from '../services/transfer';
import type { MainContext } from './context';

export function registerDownloadIpc(ctx: MainContext): void {
  ipcMain.handle(
    IPC.DOWNLOAD_CHECK_DUPLICATE,
    async (_event, req: DuplicateCheckRequest): Promise<DuplicateCheckResult> => {
      const settings = ctx.store.getSettings();
      if (settings.duplicateMode === 'off') {
        return { isDuplicate: false };
      }

      const targetDir = req.isAbsolute
        ? req.targetSubfolder
        : path.join(req.activeProjectFolder, req.targetSubfolder);

      // Local file drag-and-drop duplicate check
      if (req.localFile) {
        const existingPath = await findLocalTransferConflict(req.localFile.path, targetDir, {
          copy: settings.copyFiles,
          skipZipExtraction: settings.skipZipExtraction,
          isZipHint: req.localFile.isZip,
        });
        if (!existingPath) return { isDuplicate: false };

        let mtimeMs: number | undefined;
        try {
          mtimeMs = (await fsp.stat(existingPath)).mtimeMs;
        } catch {
          // ignore
        }

        return {
          isDuplicate: true,
          match: {
            source: 'local',
            kind: 'local-file',
            filePath: existingPath,
            fileName: path.basename(existingPath),
            targetDir: path.resolve(targetDir),
            sourceFilePath: req.localFile.path,
            downloadedAt: mtimeMs,
          },
        };
      }

      const rawUrl = (req.url || '').trim();
      if (!rawUrl) return { isDuplicate: false };

      const urlToCheck = isTikTokShortlink(rawUrl)
        ? await resolveTikTokRedirectUrl(rawUrl)
        : rawUrl;

      const parsedClip = parseClipRange(req.clipStart, req.clipEnd);
      const clipRange = parsedClip.ok ? parsedClip.range : null;

      return ctx.archive.checkDuplicate({
        url: urlToCheck,
        customName: req.customName,
        targetDir,
        projectPath: req.isAbsolute ? '' : req.activeProjectFolder,
        scope: settings.duplicateScope || 'project',
        isolate: settings.isolate,
        clipKeySuffix: clipRange?.keySuffix ?? null,
        clipFileTag: clipRange?.fileTag ?? null,
      });
    }
  );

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
