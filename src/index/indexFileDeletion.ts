import * as fs from 'fs';
import * as path from 'path';
import { IndexRegistry, registryLockKey } from './IndexRegistry';
import { acquireIndexWriterLease, IndexWriterLease } from './IndexWriterLease';
import { indexDataPaths } from './indexDiskUsage';
import { samePath } from './sharedIndexStorage';
import { IndexMeta } from './types';
import { openDatabase, SqliteDatabase } from '../native/betterSqlite3';

export type DeletionLease =
  | { acquired: true; lease?: IndexWriterLease }
  | { acquired: false; owner?: string };

export interface ForceDeleteOptions {
  source?: 'local' | 'peer';
  peerRegistryPaths?: readonly string[];
}

export class UnexpectedIndexFileError extends Error {
  constructor(readonly file: string) {
    super(`Expected a regular file: ${file}`);
  }
}

export async function acquireDeletionLease(dbPath: string, label: string): Promise<DeletionLease> {
  const guard = `${dbPath}.writer.lock.reclaim`;
  if (fs.existsSync(guard)) return { acquired: false };
  try {
    const result = await acquireIndexWriterLease(dbPath, { label });
    if (!result.acquired) return { acquired: false, owner: result.owner?.label };
    if (fs.existsSync(guard)) {
      await result.lease.release();
      return { acquired: false };
    }
    return { acquired: true, lease: result.lease };
  } catch (error) {
    const artifacts = [...indexDataPaths(dbPath), `${dbPath}.writer.lock`, guard];
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' && artifacts.every(file => !fs.existsSync(file))) {
      return { acquired: true }; // A stale catalog row can outlive its entire directory.
    }
    throw error;
  }
}

export async function deleteIndexData(
  dbPath: string,
  lease: IndexWriterLease | undefined,
  assertActive: () => void
): Promise<void> {
  if (!lease) {
    // No parent existed at acquisition. Never unlink a concurrent recreation
    // without first obtaining its writer lease on a fresh attempt.
    if (fs.existsSync(path.dirname(dbPath))) {
      throw Object.assign(new Error('Index directory reappeared'), { code: 'EBUSY' });
    }
    return;
  }
  const db = await lockIndexForDeletion(dbPath);
  try {
    assertActive();
    // Windows refuses to unlink an open SQLite file, including our own handle.
    // POSIX allows unlink, so hold the exclusive SQLite lock throughout removal.
    if (process.platform === 'win32') db?.close();
    for (const file of indexDataPaths(dbPath)) {
      try {
        await fs.promises.unlink(file);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
  } finally {
    if (db?.open) db.close();
  }
}

async function lockIndexForDeletion(dbPath: string): Promise<SqliteDatabase | undefined> {
  let databaseExists = false;
  for (const file of indexDataPaths(dbPath)) {
    try {
      const stat = await fs.promises.lstat(file);
      if (!stat.isFile()) throw new UnexpectedIndexFileError(file);
      if (file === dbPath) databaseExists = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  if (!databaseExists) return;

  const db = openDatabase(dbPath, { fileMustExist: true, timeout: 0 });
  try {
    db.pragma('locking_mode = EXCLUSIVE');
    db.exec('BEGIN EXCLUSIVE');
    db.exec('ROLLBACK');
    return db; // Exclusive locking mode retains the lock until close.
  } catch (error) {
    db.close();
    // Force deletion also supports damaged, explicitly selected index files.
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'SQLITE_NOTADB' && code !== 'SQLITE_CORRUPT') throw error;
  }
}

/**
 * Revalidate the confirmed id/path against the latest originating catalog, then
 * remove every alias for that path under the participating registries' leases.
 * A fixed lock order also works when two IDEs delete different shared indexes.
 */
export async function removeRegisteredIndex(
  local: IndexRegistry,
  peerRegistryPaths: readonly string[],
  target: Pick<IndexMeta, 'id' | 'dbPath'>,
  source: 'local' | 'peer',
  attachedTarget: boolean,
  deleteFiles: () => Promise<void>
): Promise<boolean> {
  // A new IDE profile can delete a peer index before its own catalog exists.
  await fs.promises.mkdir(path.dirname(local.getPath()), { recursive: true });
  const byLock = new Map([[await registryLockKey(local.getPath()), local]]);
  for (const registryPath of new Set(peerRegistryPaths)) {
    try {
      await fs.promises.access(registryPath);
      const key = await registryLockKey(registryPath);
      if (!byLock.has(key)) byLock.set(key, new IndexRegistry(path.dirname(registryPath)));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  const registries = [...byLock.keys()].sort().map(key => byLock.get(key)!);
  let found = source === 'local' && attachedTarget;
  const visit = async (index: number): Promise<boolean> => {
    if (index === registries.length) {
      if (!found) return false;
      await deleteFiles();
      return true;
    }
    const registry = registries[index];
    return registry.saveWithExclusiveHooks(async (draft) => {
      const isOrigin = source === 'local' ? registry === local : registry !== local;
      if (isOrigin && draft.some(row => row.id === target.id && samePath(row.dbPath, target.dbPath))) {
        found = true;
      }
      const deleted = await visit(index + 1);
      if (deleted) {
        for (let i = draft.length - 1; i >= 0; i--) {
          if (samePath(draft[i].dbPath, target.dbPath)) draft.splice(i, 1);
        }
      }
      return deleted;
    });
  };
  return visit(0);
}
