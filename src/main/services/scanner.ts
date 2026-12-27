import path from 'node:path';
import fsp from 'node:fs/promises';
import type { FolderStats } from '../../shared/types';

export interface DirectoryWithTime {
  name: string;
  fullPath: string;
  time: number;
}

const DEFAULT_CONCURRENCY = 8;

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function run(): Promise<void> {
    while (nextIndex < items.length) {
      const current = nextIndex++;
      results[current] = await worker(items[current]);
    }
  }

  const workers: Promise<void>[] = [];
  for (let i = 0; i < Math.min(limit, items.length); i++) {
    workers.push(run());
  }
  await Promise.all(workers);
  return results;
}

export async function scanFolderStats(
  dirPath: string,
  signal?: AbortSignal
): Promise<FolderStats> {
  if (signal?.aborted) {
    return { count: 0, size: 0, time: 0 };
  }

  let rootStat;
  try {
    rootStat = await fsp.stat(dirPath);
    if (!rootStat.isDirectory()) {
      return { count: 0, size: 0, time: 0 };
    }
  } catch {
    return { count: 0, size: 0, time: 0 };
  }

  let totalCount = 0;
  let totalSize = 0;
  const pendingDirs: string[] = [dirPath];

  while (pendingDirs.length > 0) {
    if (signal?.aborted) break;

    const batch = pendingDirs.splice(0, DEFAULT_CONCURRENCY);
    await Promise.all(
      batch.map(async (currentDir) => {
        if (signal?.aborted) return;
        let entries;
        try {
          entries = await fsp.readdir(currentDir, { withFileTypes: true });
        } catch {
          return;
        }

        const filePaths: string[] = [];
        for (const entry of entries) {
          const full = path.join(currentDir, entry.name);
          if (entry.isDirectory()) {
            pendingDirs.push(full);
          } else if (entry.isFile()) {
            filePaths.push(full);
          }
        }

        if (filePaths.length > 0) {
          const sizes = await runWithConcurrency(filePaths, DEFAULT_CONCURRENCY, async (fp) => {
            if (signal?.aborted) return 0;
            try {
              const st = await fsp.stat(fp);
              return st.size;
            } catch {
              return 0;
            }
          });
          totalCount += filePaths.length;
          for (const s of sizes) totalSize += s;
        }
      })
    );
  }

  return {
    count: totalCount,
    size: totalSize,
    time: rootStat.mtimeMs,
    scannedAt: Date.now(),
  };
}

export async function listImmediateDirectories(sourcePath: string): Promise<DirectoryWithTime[]> {
  let entries;
  try {
    entries = await fsp.readdir(sourcePath, { withFileTypes: true });
  } catch {
    return [];
  }

  const dirs = entries.filter((d) => d.isDirectory());
  const results = await runWithConcurrency(dirs, DEFAULT_CONCURRENCY, async (d) => {
    const fullPath = path.join(sourcePath, d.name);
    try {
      const st = await fsp.stat(fullPath);
      return {
        name: d.name,
        fullPath,
        time: st.birthtimeMs || st.mtimeMs,
      };
    } catch {
      return {
        name: d.name,
        fullPath,
        time: 0,
      };
    }
  });

  return results;
}

export async function listSubfoldersRecursive(rootDir: string): Promise<string[]> {
  const results: string[] = [];

  async function walk(currentDir: string, relativeBase: string): Promise<void> {
    let entries;
    try {
      entries = await fsp.readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    const subdirs = entries.filter((e) => e.isDirectory());
    for (const dir of subdirs) {
      const relPosix = relativeBase ? `${relativeBase}/${dir.name}` : dir.name;
      results.push(relPosix);
      await walk(path.join(currentDir, dir.name), relPosix);
    }
  }

  await walk(rootDir, '');
  return results;
}
