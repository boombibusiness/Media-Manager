import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type {
  LogMessageEvent,
  RemoveBgBatchDoneEvent,
  RemoveBgBatchRequest,
  RemoveBgJobUpdateEvent,
  RemoveBgModelProgressEvent,
  RemoveBgModelSpec,
  RemoveBgModelStatus,
} from '../../shared/types';
import { LEGACY_REMOVEBG_FILENAMES, REMOVEBG_MODELS } from '../../shared/constants';
import {
  resolveRemoveBgOutputPath,
  validateEditedCutoutSave,
  validateRemoveBgModelSpec,
} from './removebg-math';

interface WorkerMessage {
  jobId: string;
  type: 'progress' | 'done' | 'error';
  progress?: number;
  outputPath?: string;
  provider?: string;
  elapsedMs?: number;
  error?: string;
}

export interface RemoveBgServiceOptions {
  modelsDir: string;
  workerPath: string;
  onModelProgress: (event: RemoveBgModelProgressEvent) => void;
  onJobUpdate: (event: RemoveBgJobUpdateEvent) => void;
  onBatchDone?: (event: RemoveBgBatchDoneEvent) => void;
  onLog: (message: string, type?: LogMessageEvent['type']) => void;
}

export class RemoveBgService {
  private readonly modelsDir: string;
  private readonly workerPath: string;
  private readonly onModelProgress: (event: RemoveBgModelProgressEvent) => void;
  private readonly onJobUpdate: (event: RemoveBgJobUpdateEvent) => void;
  private readonly onBatchDone?: (event: RemoveBgBatchDoneEvent) => void;
  private readonly onLog: (message: string, type?: LogMessageEvent['type']) => void;

  private activeDownloads = new Map<string, AbortController>();
  private knownOutputPaths = new Set<string>();
  private worker: Worker | null = null;
  private batchCancelled = false;
  private batchRunning = false;
  private activeBatchReject: ((err: Error) => void) | null = null;

  constructor(options: RemoveBgServiceOptions) {
    this.modelsDir = options.modelsDir;
    this.workerPath = options.workerPath;
    this.onModelProgress = options.onModelProgress;
    this.onJobUpdate = options.onJobUpdate;
    this.onBatchDone = options.onBatchDone;
    this.onLog = options.onLog;
  }

  registerOutputPath(outputPath: string): void {
    if (outputPath) {
      this.knownOutputPaths.add(path.resolve(outputPath).toLowerCase());
    }
  }

  async saveEditedCutout(
    outputPath: string,
    pngBytes: Uint8Array,
    allowedDirs: readonly string[] = []
  ): Promise<{ outputPath: string; size: number }> {
    const check = validateEditedCutoutSave(
      outputPath,
      pngBytes,
      this.knownOutputPaths,
      allowedDirs
    );
    if (!check.ok) {
      throw new Error(check.error);
    }

    const resolved = check.resolvedPath;
    await fsp.mkdir(path.dirname(resolved), { recursive: true });
    const tmpPath = `${resolved}.mm_edit_${Date.now()}.tmp.png`;
    try {
      await fsp.writeFile(tmpPath, pngBytes);
      const st = await fsp.stat(tmpPath);
      if (st.size <= 0) {
        throw new Error('Saved cutout file is empty.');
      }
      await fsp.rename(tmpPath, resolved);
      this.registerOutputPath(resolved);
      this.onLog(`Saved edited cutout: ${path.basename(resolved)}`, 'success');
      return { outputPath: resolved, size: st.size };
    } catch (err) {
      await fsp.unlink(tmpPath).catch(() => {});
      throw err;
    }
  }

  getModelsDir(): string {
    return this.modelsDir;
  }

  getModelSpec(modelId: string): RemoveBgModelSpec | undefined {
    return REMOVEBG_MODELS.find((m) => m.id === modelId);
  }

  getModelPath(spec: RemoveBgModelSpec): string {
    return path.join(this.modelsDir, spec.fileName);
  }

  async cleanupLegacyModels(): Promise<string[]> {
    const removed: string[] = [];
    if (!fs.existsSync(this.modelsDir)) return removed;
    try {
      const entries = await fsp.readdir(this.modelsDir);
      for (const name of entries) {
        const isLegacy = LEGACY_REMOVEBG_FILENAMES.some(
          (legacy) => name === legacy || (name.startsWith(legacy) && name.endsWith('.tmp'))
        );
        if (!isLegacy) continue;
        await fsp.unlink(path.join(this.modelsDir, name)).catch(() => {});
        removed.push(name);
      }
      if (removed.length > 0) {
        this.onLog(`Cleaned up legacy Remove BG model files: ${removed.join(', ')}`);
      }
    } catch {
      // ignore
    }
    return removed;
  }

  async listModels(): Promise<RemoveBgModelStatus[]> {
    await this.cleanupLegacyModels();
    return Promise.all(
      REMOVEBG_MODELS.map(async (spec) => {
        const localPath = this.getModelPath(spec);
        let installed = false;
        let sizeBytes = 0;
        try {
          const st = await fsp.stat(localPath);
          if (st.isFile() && st.size > 0) {
            installed = true;
            sizeBytes = st.size;
          }
        } catch {
          // not installed
        }
        return {
          ...spec,
          installed,
          sizeBytes,
          localPath,
        };
      })
    );
  }

  async downloadModel(
    modelId: string,
    fetchImpl: typeof fetch = fetch
  ): Promise<RemoveBgModelStatus> {
    const spec = this.getModelSpec(modelId);
    if (!spec) {
      throw new Error(`Unknown Remove BG model: ${modelId}`);
    }
    const validation = validateRemoveBgModelSpec(spec);
    if (!validation.ok) {
      throw new Error(validation.error);
    }

    if (this.activeDownloads.has(modelId)) {
      throw new Error(`${spec.name} is already downloading.`);
    }

    await fsp.mkdir(this.modelsDir, { recursive: true });
    const destPath = this.getModelPath(spec);
    const tmpPath = `${destPath}.${Date.now()}.downloading.tmp`;

    const ac = new AbortController();
    this.activeDownloads.set(modelId, ac);
    this.onLog(`Downloading Remove BG model: ${spec.name} (~${spec.approxSizeMB} MB)...`);

    try {
      const response = await fetchImpl(spec.url, {
        signal: ac.signal,
        headers: {
          'User-Agent': 'Media-Manager/2.0',
        },
      });

      if (!response.ok || !response.body) {
        throw new Error(`Download failed (HTTP ${response.status}).`);
      }

      const totalBytes = Number(response.headers.get('content-length')) || spec.approxSizeMB * 1024 * 1024;
      const hash = crypto.createHash('sha256');
      const writeStream = fs.createWriteStream(tmpPath);
      const reader = response.body.getReader();

      let downloadedBytes = 0;
      let lastEmittedPct = -1;

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;

          hash.update(value);
          downloadedBytes += value.byteLength;

          if (!writeStream.write(value)) {
            await new Promise<void>((resolve, reject) => {
              writeStream.once('drain', resolve);
              writeStream.once('error', reject);
            });
          }

          const pct = Math.min(99, Math.round((downloadedBytes / Math.max(1, totalBytes)) * 100));
          if (pct !== lastEmittedPct) {
            lastEmittedPct = pct;
            this.onModelProgress({
              modelId,
              status: 'downloading',
              percent: pct,
              downloadedBytes,
              totalBytes,
            });
          }
        }
      } finally {
        await new Promise<void>((resolve, reject) => {
          writeStream.end(() => resolve());
          writeStream.once('error', reject);
        });
      }

      this.onModelProgress({
        modelId,
        status: 'verifying',
        percent: 99,
        downloadedBytes,
        totalBytes,
      });

      if (spec.sha256) {
        const actualSha = hash.digest('hex').toLowerCase();
        if (actualSha !== spec.sha256.toLowerCase()) {
          throw new Error(
            `Checksum mismatch for ${spec.name} (expected ${spec.sha256.slice(0, 12)}…, got ${actualSha.slice(0, 12)}…).`
          );
        }
      }

      const st = await fsp.stat(tmpPath);
      if (st.size <= 0) {
        throw new Error('Downloaded model file is empty.');
      }

      if (fs.existsSync(destPath)) {
        await fsp.unlink(destPath).catch(() => {});
      }
      await fsp.rename(tmpPath, destPath);

      this.onModelProgress({
        modelId,
        status: 'done',
        percent: 100,
        downloadedBytes: st.size,
        totalBytes: st.size,
      });
      this.onLog(`Model ready: ${spec.name}`, 'success');

      return {
        ...spec,
        installed: true,
        sizeBytes: st.size,
        localPath: destPath,
      };
    } catch (err) {
      await fsp.unlink(tmpPath).catch(() => {});
      const isCancelled = ac.signal.aborted;
      const msg = isCancelled ? 'Download cancelled.' : (err as Error).message;
      this.onModelProgress({
        modelId,
        status: isCancelled ? 'cancelled' : 'error',
        percent: 0,
        downloadedBytes: 0,
        totalBytes: 0,
        error: msg,
      });
      if (isCancelled) {
        this.onLog(`Cancelled model download: ${spec.name}`, 'warn');
      } else {
        this.onLog(`Model download failed (${spec.name}): ${msg}`, 'error');
      }
      throw new Error(msg);
    } finally {
      this.activeDownloads.delete(modelId);
    }
  }

  cancelModelDownload(modelId: string): boolean {
    const ac = this.activeDownloads.get(modelId);
    if (!ac) return false;
    ac.abort();
    return true;
  }

  async deleteModel(modelId: string): Promise<RemoveBgModelStatus[]> {
    const spec = this.getModelSpec(modelId);
    if (!spec) {
      throw new Error(`Unknown Remove BG model: ${modelId}`);
    }

    this.cancelModelDownload(modelId);
    await this.terminateWorker();

    const target = this.getModelPath(spec);
    if (fs.existsSync(target)) {
      await fsp.unlink(target);
      this.onLog(`Deleted Remove BG model: ${spec.name}`, 'warn');
    }

    // Also clean any leftover .tmp files for this model
    try {
      const entries = await fsp.readdir(this.modelsDir);
      for (const name of entries) {
        if (name.startsWith(spec.fileName) && name.endsWith('.tmp')) {
          await fsp.unlink(path.join(this.modelsDir, name)).catch(() => {});
        }
      }
    } catch {
      // ignore
    }

    return this.listModels();
  }

  async runBatch(req: RemoveBgBatchRequest): Promise<void> {
    if (this.batchRunning) {
      throw new Error('A Remove BG batch is already running.');
    }

    const spec = this.getModelSpec(req.modelId);
    if (!spec) {
      throw new Error(`Unknown model: ${req.modelId}`);
    }
    const modelPath = this.getModelPath(spec);
    if (!fs.existsSync(modelPath)) {
      throw new Error(`${spec.name} is not downloaded yet. Download the model first.`);
    }

    this.batchRunning = true;
    this.batchCancelled = false;

    for (const item of req.items) {
      this.onJobUpdate({ jobId: item.jobId, status: 'queued', progress: 0 });
    }

    let saved = 0;
    let failed = 0;
    let lastOutputDir = req.outputMode === 'folder' && req.outputDir ? req.outputDir : '';

    try {
      for (const item of req.items) {
        if (this.batchCancelled) {
          this.onJobUpdate({ jobId: item.jobId, status: 'cancelled', progress: 0 });
          continue;
        }

        if (!fs.existsSync(item.inputPath)) {
          failed += 1;
          this.onJobUpdate({
            jobId: item.jobId,
            status: 'error',
            progress: 0,
            error: 'Source image no longer exists.',
          });
          continue;
        }

        const outputPath = await resolveRemoveBgOutputPath(
          item.inputPath,
          req.outputMode,
          req.outputDir
        );

        this.onJobUpdate({ jobId: item.jobId, status: 'processing', progress: 5 });

        try {
          const result = await this.runSingleInWorker({
            jobId: item.jobId,
            modelPath,
            inputSize: spec.inputSize,
            preprocess: spec.preprocess,
            postprocess: spec.postprocess,
            inputPath: item.inputPath,
            outputPath,
          });
          saved += 1;
          this.registerOutputPath(result.outputPath);
          if (!lastOutputDir) {
            lastOutputDir = path.dirname(result.outputPath);
          }
          this.onJobUpdate({
            jobId: item.jobId,
            status: 'done',
            progress: 100,
            outputPath: result.outputPath,
            provider: result.provider,
            elapsedMs: result.elapsedMs,
          });
          this.onLog(
            `Remove BG complete: ${path.basename(result.outputPath)} (${(
              result.elapsedMs / 1000
            ).toFixed(1)}s, ${result.provider})`,
            'success'
          );
        } catch (err) {
          if (this.batchCancelled) {
            this.onJobUpdate({ jobId: item.jobId, status: 'cancelled', progress: 0 });
          } else {
            failed += 1;
            const msg = (err as Error).message;
            this.onJobUpdate({
              jobId: item.jobId,
              status: 'error',
              progress: 0,
              error: msg,
            });
            this.onLog(`Remove BG failed for "${item.fileName}": ${msg}`, 'error');
          }
        }
      }
    } finally {
      const wasCancelled = this.batchCancelled;
      this.batchRunning = false;
      this.activeBatchReject = null;
      this.onBatchDone?.({
        total: req.items.length,
        saved,
        failed,
        cancelled: wasCancelled,
        outputDir: lastOutputDir,
      });
    }
  }

  async cancelBatch(): Promise<void> {
    this.batchCancelled = true;
    if (this.activeBatchReject) {
      this.activeBatchReject(new Error('Batch cancelled.'));
      this.activeBatchReject = null;
    }
    await this.terminateWorker();
    this.onLog('Cancelled Remove BG batch.', 'warn');
  }

  async dispose(): Promise<void> {
    for (const ac of this.activeDownloads.values()) {
      ac.abort();
    }
    this.activeDownloads.clear();
    this.batchCancelled = true;
    await this.terminateWorker();
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(this.workerPath);
    worker.on('exit', () => {
      if (this.worker === worker) this.worker = null;
    });
    this.worker = worker;
    return worker;
  }

  private async terminateWorker(): Promise<void> {
    if (!this.worker) return;
    const w = this.worker;
    this.worker = null;
    await w.terminate().catch(() => {});
  }

  private runSingleInWorker(payload: {
    jobId: string;
    modelPath: string;
    inputSize: number;
    preprocess: RemoveBgModelSpec['preprocess'];
    postprocess: RemoveBgModelSpec['postprocess'];
    inputPath: string;
    outputPath: string;
  }): Promise<{ outputPath: string; provider: string; elapsedMs: number }> {
    const worker = this.ensureWorker();

    return new Promise((resolve, reject) => {
      const cleanup = () => {
        worker.off('message', onMessage);
        worker.off('error', onError);
        this.activeBatchReject = null;
      };

      const onMessage = (msg: WorkerMessage) => {
        if (!msg || msg.jobId !== payload.jobId) return;
        if (msg.type === 'progress') {
          this.onJobUpdate({
            jobId: payload.jobId,
            status: 'processing',
            progress: msg.progress ?? 0,
          });
        } else if (msg.type === 'done') {
          cleanup();
          resolve({
            outputPath: msg.outputPath || payload.outputPath,
            provider: msg.provider || 'cpu',
            elapsedMs: msg.elapsedMs || 0,
          });
        } else if (msg.type === 'error') {
          cleanup();
          reject(new Error(msg.error || 'Worker inference error'));
        }
      };

      const onError = (err: Error) => {
        cleanup();
        reject(err);
      };

      this.activeBatchReject = (err: Error) => {
        cleanup();
        reject(err);
      };

      worker.on('message', onMessage);
      worker.on('error', onError);
      worker.postMessage({ type: 'infer', ...payload });
    });
  }
}
