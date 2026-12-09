import { promises as fs } from 'fs';
import * as path from 'path';
import { mapFilePath } from '../index/IndexRegistry';
import type { IndexMeta } from '../index/types';

export async function openIndexSourceFolder(
  index: Pick<IndexMeta, 'rootDirs' | 'directoryMappings'>,
  root: string,
  openDirectory: (directory: string) => PromiseLike<boolean>
): Promise<boolean> {
  if (!index.rootDirs.includes(root)) return false;
  const localPath = mapFilePath(root, index.directoryMappings);
  // A POSIX root such as /src is drive-relative on Windows. Require a drive or UNC share there.
  const absolute = process.platform === 'win32'
    ? /^(?:[a-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+)/i.test(localPath)
    : path.isAbsolute(localPath);
  if (!absolute) return false;
  try {
    if (!(await fs.stat(localPath)).isDirectory()) return false;
    return await openDirectory(localPath);
  } catch {
    return false;
  }
}
