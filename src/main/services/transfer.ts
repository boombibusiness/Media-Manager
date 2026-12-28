import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { DuplicateAction } from '../../shared/types';
import { getUniqueFilePath, isSamePath } from './paths';

export interface TransferFileOptions {
  copy: boolean;
  conflictAction?: DuplicateAction;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}

export interface TransferFileResult {
  destPath: string;
  skipped: boolean;
  moved: boolean;
  bytes: number;
}

export function shouldExtractZip(
  filePath: string,
  skipZipExtraction: boolean,
  isZipHint?: boolean
): boolean {
  if (skipZipExtraction) return false;
  return Boolean(isZipHint) || filePath.toLowerCase().endsWith('.zip');
}

/**
 * Checks whether transferring a local file into targetDir collides with an existing file.
 * Returns the existing file path if a collision exists, or null otherwise.
 */
export async function findLocalTransferConflict(
  sourcePath: string,
  targetDir: string,
  options: { copy: boolean; skipZipExtraction: boolean; isZipHint?: boolean }
): Promise<string | null> {
  if (!sourcePath || !targetDir) return null;
  // ZIPs that will be extracted are not a single-file overwrite collision
  if (shouldExtractZip(sourcePath, options.skipZipExtraction, options.isZipHint)) {
    return null;
  }
  // Moving a file into its own folder is handled as an already-there skip, not a duplicate
  if (!options.copy && isSamePath(path.dirname(sourcePath), targetDir)) {
    return null;
  }

  const candidate = path.join(targetDir, path.basename(sourcePath));
  if (isSamePath(sourcePath, candidate)) {
    return null;
  }

  try {
    const st = await fsp.stat(candidate);
    if (st.isFile()) return path.resolve(candidate);
  } catch {
    // does not exist
  }
  return null;
}

export async function transferFileStreaming(
  sourcePath: string,
  targetDir: string,
  options: TransferFileOptions
): Promise<TransferFileResult> {
  const { copy, conflictAction = 'keep', onProgress, signal } = options;

  if (signal?.aborted) {
    throw new Error('Transfer cancelled.');
  }

  const stat = await fsp.stat(sourcePath);
  const totalBytes = stat.size;

  if (!copy && isSamePath(path.dirname(sourcePath), targetDir)) {
    onProgress?.(100);
    return {
      destPath: sourcePath,
      skipped: true,
      moved: false,
      bytes: totalBytes,
    };
  }

  await fsp.mkdir(targetDir, { recursive: true });

  const directDest = path.join(targetDir, path.basename(sourcePath));
  const destPath =
    conflictAction === 'overwrite' && !isSamePath(sourcePath, directDest)
      ? directDest
      : await getUniqueFilePath(targetDir, path.basename(sourcePath));

  if (conflictAction === 'overwrite' && !isSamePath(sourcePath, destPath) && fs.existsSync(destPath)) {
    await fsp.unlink(destPath);
  }

  // Same-volume move fast path (instant rename)
  if (!copy) {
    try {
      await fsp.rename(sourcePath, destPath);
      onProgress?.(100);
      return {
        destPath,
        skipped: false,
        moved: true,
        bytes: totalBytes,
      };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'EXDEV') {
        throw err;
      }
      // Cross-device move: fall through to streaming copy + unlink
    }
  }

  let copiedBytes = 0;
  const readStream = fs.createReadStream(sourcePath);
  const writeStream = fs.createWriteStream(destPath);

  readStream.on('data', (chunk: Buffer | string) => {
    copiedBytes += typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.length;
    if (totalBytes > 0) {
      onProgress?.(Math.min(99, Math.round((copiedBytes / totalBytes) * 100)));
    }
  });

  try {
    await pipeline(readStream, writeStream, { signal });
  } catch (err) {
    await fsp.unlink(destPath).catch(() => {});
    throw err;
  }

  if (!copy) {
    await fsp.unlink(sourcePath);
  }

  onProgress?.(100);
  return {
    destPath,
    skipped: false,
    moved: !copy,
    bytes: totalBytes,
  };
}
