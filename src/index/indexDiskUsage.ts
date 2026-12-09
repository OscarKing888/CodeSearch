import { promises as fs } from 'fs';

/** SQLite data files belonging to one index, including optional journals. */
export function indexDataPaths(dbPath: string): string[] {
  return [dbPath, `${dbPath}-wal`, `${dbPath}-shm`, `${dbPath}-journal`];
}

export async function readIndexDiskUsage(dbPath: string): Promise<number | null> {
  let bytes = 0;
  let found = false;
  for (const file of indexDataPaths(dbPath)) {
    try {
      const stat = await fs.stat(file);
      if (!stat.isFile()) return null;
      bytes += stat.size;
      found = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return null;
    }
  }
  return found ? bytes : null;
}

export function withIndexDiskUsage<T extends { dbPath: string }>(indexes: readonly T[]) {
  return Promise.all(indexes.map(async (item) => ({
    ...item,
    diskUsageBytes: await readIndexDiskUsage(item.dbPath),
  })));
}
