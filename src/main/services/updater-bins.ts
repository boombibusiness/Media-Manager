import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { EngineStatus, EngineVersionsPayload, LogMessageEvent } from '../../shared/types';
import {
  getBundledBinDir,
  getUserBinDir,
  resolveBinaryPath,
  type BinaryLocatorOptions,
  type BinaryName,
} from './paths';
import { ProcessRegistry } from './process-registry';

export function isUpToDateOutput(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes('already up to date') ||
    lower.includes('already up-to-date') ||
    lower.includes('is up to date') ||
    lower.includes('is up-to-date') ||
    lower.includes('no newer version')
  );
}

export function isActualUpdateOutput(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes('updating to') ||
    lower.includes('updated yt-dlp') ||
    lower.includes('updated gallery-dl') ||
    lower.includes('downloading ') ||
    lower.includes('installing ') ||
    lower.includes('successfully updated')
  );
}

export function classifyEngineUpdateResult(params: {
  stdout: string;
  stderr: string;
  exitCode: number;
  beforeVersion: string | null;
  afterVersion: string | null;
}): { status: 'up-to-date' | 'updated' | 'error'; message: string } {
  const combined = `${params.stdout}\n${params.stderr}`;
  const upToDate = isUpToDateOutput(combined);
  const versionChanged = Boolean(
    params.beforeVersion && params.afterVersion && params.beforeVersion !== params.afterVersion
  );
  const actualUpdate =
    versionChanged || (isActualUpdateOutput(combined) && !upToDate);

  if (actualUpdate) {
    return {
      status: 'updated',
      message:
        params.beforeVersion && params.afterVersion
          ? `Updated ${params.beforeVersion} → ${params.afterVersion}`
          : 'Updated',
    };
  }

  if (upToDate || params.exitCode === 0) {
    return {
      status: 'up-to-date',
      message: 'Up to date',
    };
  }

  const errMsg =
    params.stderr
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !isUpToDateOutput(l) && !l.toLowerCase().startsWith('[update][info]'))
      .find(Boolean) || `Exited with code ${params.exitCode}`;

  return {
    status: 'error',
    message: errMsg,
  };
}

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
      this.activeUpdatePromise = this.runStartupUpdates().catch(() => {});
    }, 1500);
  }

  /**
   * Ensures a writable, non-empty, readable binary exists for updates.
   * When packaged (e.g., under C:\Program Files), copies from resources/bin into userData/bin,
   * automatically recovering if the userData copy is missing, 0 bytes, or unreadable.
   */
  async ensureWritableBinary(name: BinaryName): Promise<string | null> {
    if (this.options.isPackaged && this.options.userDataPath) {
      const ext = (this.options.platform ?? process.platform) === 'win32' ? '.exe' : '';
      const userDir = getUserBinDir(this.options.userDataPath);
      const userTarget = path.join(userDir, `${name}${ext}`);

      let needsCopy = false;
      try {
        const st = await fsp.stat(userTarget);
        if (!st.isFile() || st.size <= 0) {
          needsCopy = true;
        } else {
          await fsp.access(userTarget, fs.constants.R_OK);
        }
      } catch {
        needsCopy = true;
      }

      if (needsCopy) {
        const bundled = path.join(getBundledBinDir(this.options), `${name}${ext}`);
        try {
          const bundledStat = await fsp.stat(bundled);
          if (!bundledStat.isFile() || bundledStat.size <= 0) return null;
        } catch {
          return null;
        }

        await fsp.mkdir(userDir, { recursive: true });
        const tmpTarget = `${userTarget}.copy_${Date.now()}.tmp`;
        try {
          await fsp.copyFile(bundled, tmpTarget);
          if (fs.existsSync(userTarget)) {
            await fsp.unlink(userTarget).catch(() => {});
          }
          await fsp.rename(tmpTarget, userTarget);
        } catch (err) {
          await fsp.unlink(tmpTarget).catch(() => {});
          throw err;
        }
      }
      return userTarget;
    }

    const binPath = resolveBinaryPath(name, this.options);
    try {
      const st = await fsp.stat(binPath);
      if (!st.isFile() || st.size <= 0) return null;
      await fsp.access(binPath, fs.constants.R_OK);
      return binPath;
    } catch {
      return null;
    }
  }

  async getInstalledVersion(name: 'yt-dlp' | 'gallery-dl'): Promise<EngineStatus> {
    let binPath: string | null = null;
    try {
      binPath = await this.ensureWritableBinary(name);
    } catch {
      binPath = resolveBinaryPath(name, this.options);
    }

    if (!binPath || !fs.existsSync(binPath)) {
      return {
        name,
        version: null,
        path: binPath || '',
        status: 'error',
        message: 'Binary not found',
      };
    }

    const version = await this.readBinaryVersion(binPath);
    return {
      name,
      version,
      path: binPath,
      status: version ? 'idle' : 'error',
      message: version ? undefined : 'Could not read version',
    };
  }

  async getEngineVersions(): Promise<EngineVersionsPayload> {
    const [ytdlp, gallerydl] = await Promise.all([
      this.getInstalledVersion('yt-dlp'),
      this.getInstalledVersion('gallery-dl'),
    ]);
    return { ytdlp, gallerydl };
  }

  async updateEnginesManual(): Promise<EngineVersionsPayload> {
    await this.activeUpdatePromise.catch(() => {});
    const ytdlp = await this.updateOne('yt-dlp', true);
    const gallerydl = await this.updateOne('gallery-dl', true);
    return { ytdlp, gallerydl };
  }

  private async runStartupUpdates(): Promise<void> {
    await this.updateOne('yt-dlp', false);
    await this.updateOne('gallery-dl', false);
  }

  private readBinaryVersion(binPath: string): Promise<string | null> {
    return new Promise((resolve) => {
      let stdout = '';
      let settled = false;
      const done = (val: string | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(val);
      };

      const proc = spawn(binPath, ['--version'], { windowsHide: true });
      const timer = setTimeout(() => {
        proc.kill();
        done(null);
      }, 6000);

      proc.stdout?.on('data', (d: Buffer) => {
        stdout += d.toString('utf8');
      });
      proc.on('error', () => done(null));
      proc.on('close', () => {
        const firstLine = stdout
          .split(/\r?\n/)
          .map((l) => l.trim())
          .find(Boolean);
        done(firstLine || null);
      });
    });
  }

  private async updateOne(
    name: 'yt-dlp' | 'gallery-dl',
    manual: boolean
  ): Promise<EngineStatus> {
    let binPath: string | null = null;
    try {
      binPath = await this.ensureWritableBinary(name);
    } catch (err) {
      const msg = (err as Error).message || 'Could not prepare binary';
      if (manual) this.onLog(`${name} update failed: ${msg}`, 'warn');
      return { name, version: null, path: '', status: 'error', message: msg };
    }
    if (!binPath) {
      return { name, version: null, path: '', status: 'error', message: 'Binary not found' };
    }

    const beforeVersion = manual ? await this.readBinaryVersion(binPath) : null;
    let stdoutAll = '';
    let stderrAll = '';

    const exitCode = await new Promise<number>((resolve) => {
      const proc = this.registry.track(spawn(binPath!, ['-U'], { windowsHide: true }));
      proc.stdout?.on('data', (d: Buffer) => {
        const text = d.toString('utf8').trim();
        if (!text) return;
        stdoutAll += `${text}\n`;

        // Quiet startup logging: only emit success when an actual update occurred
        if (isActualUpdateOutput(text) && !isUpToDateOutput(text)) {
          this.onLog(`${name}: ${text}`, 'success');
        }
      });
      proc.stderr?.on('data', (d: Buffer) => {
        const text = d.toString('utf8').trim();
        if (!text) return;
        stderrAll += `${text}\n`;

        // gallery-dl writes `[update][info] gallery-dl is up to date (...)` to stderr
        if (isUpToDateOutput(text)) {
          return;
        }
        if (isActualUpdateOutput(text)) {
          this.onLog(`${name}: ${text}`, 'success');
          return;
        }
        if (text.toLowerCase().startsWith('[update][info]')) {
          return;
        }
        this.onLog(`${name} update check failed: ${text}`, 'warn');
      });
      proc.on('error', (err) => {
        stderrAll += `${err.message}\n`;
        this.onLog(`${name} update check failed to run: ${err.message}`, 'warn');
        resolve(-1);
      });
      proc.on('close', (code) => resolve(code ?? 0));
    });

    const afterVersion = await this.readBinaryVersion(binPath);
    const classified = classifyEngineUpdateResult({
      stdout: stdoutAll,
      stderr: stderrAll,
      exitCode,
      beforeVersion,
      afterVersion,
    });

    if (manual) {
      if (classified.status === 'updated') {
        this.onLog(
          `${name} updated${afterVersion ? ` to ${afterVersion}` : ''}.`,
          'success'
        );
      } else if (classified.status === 'up-to-date') {
        this.onLog(
          `${name} is up to date${afterVersion ? ` (${afterVersion})` : ''}.`
        );
      }
    }

    return {
      name,
      version: afterVersion ?? beforeVersion,
      path: binPath,
      status: classified.status,
      message: classified.message,
    };
  }
}
