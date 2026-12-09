import { promises as fs } from 'fs';
import { latestIndexAccessTime } from './indexAccessTime';

/** SQLite data files belonging to one index, including optional journals. */
export function indexDataPaths(dbPath: string): string[] {
  return [dbPath, `${dbPath}-wal`, `${dbPath}-shm`, `${dbPath}-journal`];
}

export async function readIndexFileInfo(dbPath: string, lastOpenedAt?: number) {
  let bytes = 0;
  let found = false;
  let lastAccessedAt = latestIndexAccessTime(lastOpenedAt) ?? null;
  for (const file of indexDataPaths(dbPath)) {
    try {
      const stat = await fs.stat(file);
      if (!stat.isFile()) return { diskUsageBytes: null, lastAccessedAt };
      if (file === dbPath) lastAccessedAt = latestIndexAccessTime(lastAccessedAt, stat.atimeMs) ?? null;
      bytes += stat.size;
      found = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return { diskUsageBytes: null, lastAccessedAt };
    }
  }
  return { diskUsageBytes: found ? bytes : null, lastAccessedAt };
}

export async function readIndexDiskUsage(dbPath: string): Promise<number | null> {
  return (await readIndexFileInfo(dbPath)).diskUsageBytes;
}

export function withIndexFileInfo<T extends { dbPath: string; lastAccessedAt?: number }>(indexes: readonly T[]) {
  return Promise.all(indexes.map(async (item) => ({
    ...item,
    ...await readIndexFileInfo(item.dbPath, item.lastAccessedAt),
  })));
}
