import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { LogMessageEvent } from '../../shared/types';
import {
  getBundledBinDir,
  getUserBinDir,
  resolveBinaryPath,
  type BinaryLocatorOptions,
  type BinaryName,
} from './paths';
import { ProcessRegistry } from './process-registry';

export class BinaryUpdater {
  private readonly options: BinaryLocatorOptions;
  private readonly registry: ProcessRegistry;
  private readonly onLog: (msg: string, type?: LogMessageEvent['type']) => void;
  private activeUpdatePromise: Promise<void> = Promise.resolve();

  constructor(
    options: BinaryLocatorOptions,
    registry: ProcessRegistry,
    onLog: (msg: string, type?: LogMessageEvent['type']) => void
  ) {
    this.options = options;
    this.registry = registry;
    this.onLog = onLog;
  }

  waitForUpdates(): Promise<void> {
    return this.activeUpdatePromise;
  }

  scheduleStartupUpdates(): void {
    setTimeout(() => {
      this.activeUpdatePromise = this.runUpdates().catch(() => {});
    }, 1500);
  }

  private async ensureWritableBinary(name: BinaryName): Promise<string | null> {
    if (this.options.isPackaged && this.options.userDataPath) {
      const ext = (this.options.platform ?? process.platform) === 'win32' ? '.exe' : '';
      const userDir = getUserBinDir(this.options.userDataPath);
      const userTarget = path.join(userDir, `${name}${ext}`);
      if (!fs.existsSync(userTarget)) {
        const bundled = path.join(getBundledBinDir(this.options), `${name}${ext}`);
        if (!fs.existsSync(bundled)) return null;
        await fsp.mkdir(userDir, { recursive: true });
        await fsp.copyFile(bundled, userTarget);
      }
      return userTarget;
    }

    const binPath = resolveBinaryPath(name, this.options);
    return fs.existsSync(binPath) ? binPath : null;
  }

  private async runUpdates(): Promise<void> {
    await this.updateOne('yt-dlp');
    await this.updateOne('gallery-dl');
  }

  private async updateOne(name: 'yt-dlp' | 'gallery-dl'): Promise<void> {
    let binPath: string | null = null;
    try {
      binPath = await this.ensureWritableBinary(name);
    } catch {
      return;
    }
    if (!binPath) return;

    await new Promise<void>((resolve) => {
      const proc = this.registry.track(spawn(binPath!, ['-U'], { windowsHide: true }));
      proc.stdout?.on('data', (d: Buffer) => {
        const text = d.toString().trim();
        if (!text) return;
        if (name === 'yt-dlp') {
          if (text.includes('Updating') || text.includes('Updated')) {
            this.onLog(`yt-dlp: ${text}`, 'success');
          }
        } else {
          this.onLog(`gallery-dl: ${text}`, 'success');
        }
      });
      proc.stderr?.on('data', (d: Buffer) => {
        const text = d.toString().trim();
        if (text) this.onLog(`${name} update check failed: ${text}`, 'warn');
      });
      proc.on('error', (err) => {
        this.onLog(`${name} update check failed to run: ${err.message}`, 'warn');
        resolve();
      });
      proc.on('close', () => resolve());
    });
  }
}
