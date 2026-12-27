import { clipboard, ipcMain, shell } from 'electron';
import { IPC } from '../../shared/channels';
import type { ActionResult } from '../../shared/types';
import { validateExternalUrl } from '../services/paths';
import type { MainContext } from './context';

export function registerSystemIpc(ctx: MainContext): void {
  ipcMain.handle(
    IPC.SYSTEM_SET_ALWAYS_ON_TOP,
    async (_event, isPinned: boolean): Promise<void> => {
      const win = ctx.getMainWindow();
      if (win && !win.isDestroyed()) {
        win.setAlwaysOnTop(Boolean(isPinned));
      }
    }
  );

  ipcMain.handle(
    IPC.SYSTEM_OPEN_EXTERNAL,
    async (_event, rawUrl: string): Promise<ActionResult> => {
      const check = validateExternalUrl(rawUrl);
      if (!check.ok) return check;
      await shell.openExternal(check.url);
      return { ok: true };
    }
  );

  ipcMain.handle(IPC.SYSTEM_READ_CLIPBOARD_TEXT, async (): Promise<string> => {
    try {
      return await clipboard.readText();
    } catch {
      return '';
    }
  });
}
