import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';

export interface ExtractZipOptions {
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}

export interface ExtractZipResult {
  entriesExtracted: number;
  bytesExtracted: number;
}

/**
 * Resolves a ZIP entry name strictly inside targetDir, rejecting Zip-Slip attempts
 * (e.g. "../escape", absolute paths, or Windows drive prefixes).
 */
export function resolveSafeZipEntryPath(targetDir: string, entryFileName: string): string {
  const normalized = entryFileName.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error(`Unsafe ZIP entry path (absolute): ${entryFileName}`);
  }

  const segments = normalized.split('/').filter((s) => s.length > 0 && s !== '.');
  for (const seg of segments) {
    if (seg === '..') {
      throw new Error(`Unsafe ZIP entry path (Zip-Slip traversal): ${entryFileName}`);
    }
  }

  const resolvedTarget = path.resolve(targetDir);
  const destPath = path.resolve(resolvedTarget, ...segments);
  const rel = path.relative(resolvedTarget, destPath);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Unsafe ZIP entry path (escapes target): ${entryFileName}`);
  }

  return destPath;
}

export async function extractZipStreaming(
  zipPath: string,
  targetDir: string,
  options: ExtractZipOptions = {}
): Promise<ExtractZipResult> {
  const { onProgress, signal } = options;

  if (signal?.aborted) {
    throw new Error('Extraction cancelled.');
  }

  await fsp.mkdir(targetDir, { recursive: true });

  return new Promise<ExtractZipResult>((resolve, reject) => {
    yauzl.open(
      zipPath,
      { lazyEntries: true, decodeStrings: true, validateEntrySizes: true },
      (openErr, zipfile) => {
        if (openErr || !zipfile) {
          return reject(openErr ?? new Error('Failed to open ZIP archive.'));
        }

        const totalEntries = Math.max(1, zipfile.entryCount);
        let processedEntries = 0;
        let entriesExtracted = 0;
        let bytesExtracted = 0;
        let settled = false;

        const fail = (err: unknown) => {
          if (settled) return;
          settled = true;
          try {
            zipfile.close();
          } catch {
            // ignore
          }
          reject(err instanceof Error ? err : new Error(String(err)));
        };

        const finish = () => {
          if (settled) return;
          settled = true;
          onProgress?.(100);
          resolve({ entriesExtracted, bytesExtracted });
        };

        const onAbort = () => {
          fail(new Error('Extraction cancelled.'));
        };
        signal?.addEventListener('abort', onAbort, { once: true });

        zipfile.on('error', (err) => {
          signal?.removeEventListener('abort', onAbort);
          fail(err);
        });

        zipfile.on('end', () => {
          signal?.removeEventListener('abort', onAbort);
          finish();
        });

        zipfile.on('entry', (entry: yauzl.Entry) => {
          if (settled || signal?.aborted) {
            return;
          }

          let destPath: string;
          try {
            destPath = resolveSafeZipEntryPath(targetDir, entry.fileName);
          } catch (secErr) {
            signal?.removeEventListener('abort', onAbort);
            return fail(secErr);
          }

          const isDir = /[/\\]$/.test(entry.fileName);
          if (isDir) {
            fsp
              .mkdir(destPath, { recursive: true })
              .then(() => {
                processedEntries += 1;
                onProgress?.(Math.min(99, Math.round((processedEntries / totalEntries) * 100)));
                zipfile.readEntry();
              })
              .catch((err) => {
                signal?.removeEventListener('abort', onAbort);
                fail(err);
              });
            return;
          }

          fsp
            .mkdir(path.dirname(destPath), { recursive: true })
            .then(() => {
              zipfile.openReadStream(entry, (streamErr, readStream) => {
                if (streamErr || !readStream) {
                  signal?.removeEventListener('abort', onAbort);
                  return fail(streamErr ?? new Error(`Cannot read ZIP entry: ${entry.fileName}`));
                }

                const writeStream = fs.createWriteStream(destPath);
                let entryBytes = 0;
                const expectedEntryBytes = Math.max(1, entry.uncompressedSize || 1);

                readStream.on('data', (chunk: Buffer) => {
                  entryBytes += chunk.length;
                  bytesExtracted += chunk.length;
                  const entryFraction = Math.min(1, entryBytes / expectedEntryBytes);
                  const overall = ((processedEntries + entryFraction) / totalEntries) * 100;
                  onProgress?.(Math.min(99, Math.round(overall)));
                });

                pipeline(readStream, writeStream, { signal })
                  .then(() => {
                    processedEntries += 1;
                    entriesExtracted += 1;
                    onProgress?.(
                      Math.min(99, Math.round((processedEntries / totalEntries) * 100))
                    );
                    zipfile.readEntry();
                  })
                  .catch((pipeErr) => {
                    fsp.unlink(destPath).catch(() => {});
                    signal?.removeEventListener('abort', onAbort);
                    fail(pipeErr);
                  });
              });
            })
            .catch((err) => {
              signal?.removeEventListener('abort', onAbort);
              fail(err);
            });
        });

        zipfile.readEntry();
      }
    );
  });
}
