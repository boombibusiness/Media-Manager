import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { getUniqueFilePath, isSamePath } from './paths';

export interface TransferFileOptions {
  copy: boolean;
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

export async function transferFileStreaming(
  sourcePath: string,
  targetDir: string,
  options: TransferFileOptions
): Promise<TransferFileResult> {
  const { copy, onProgress, signal } = options;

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
  const destPath = await getUniqueFilePath(targetDir, path.basename(sourcePath));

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
