import { spawn } from 'child_process';
import { promises as fs } from 'fs';
import * as path from 'path';
import { mapFilePath } from '../index/IndexRegistry';
import type { IndexMeta } from '../index/types';

export function fileManagerCommand(directory: string, platform = process.platform): [string, string[]] {
  if (platform === 'win32') {
    const explorer = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe');
    return [explorer, [path.win32.normalize(directory)]];
  }
  if (platform === 'darwin') return ['/usr/bin/open', ['-b', 'com.apple.finder', directory]];
  return ['xdg-open', [directory]];
}

export function openDirectoryInFileManager(directory: string): Promise<boolean> {
  const [command, args] = fileManagerCommand(directory);
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: 'ignore', shell: false });
    child.once('error', () => resolve(false));
    if (process.platform === 'win32') {
      // Explorer can exit with code 1 after handing the folder to the running shell.
      child.once('spawn', () => resolve(true));
    } else {
      child.once('exit', (code) => resolve(code === 0));
    }
    child.unref();
  });
}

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
