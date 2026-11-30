import { mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import writeFileAtomic from 'write-file-atomic';

/** Windows readers/antivirus may temporarily deny rename; preserve atomic replacement and the final error. */
export async function withPublicationRetry(
  operation,
  { platform = process.platform, wait = setTimeout, random = Math.random } = {},
) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await operation();
    } catch (error) {
      if (
        platform !== 'win32' ||
        !['EPERM', 'EACCES', 'EBUSY'].includes(error.code) ||
        attempt >= 63
      )
        throw error;
      const delay = Math.min(25 * 2 ** attempt, 100);
      // 并行进程不能反复在同一时刻争用目标文件。
      await wait(delay + Math.floor((delay * random()) / 4));
    }
  }
}

/** Unchanged modules keep their inode/mtime, so a reconcile does not invalidate Next or tsc. */
export async function publishArtifacts(artifacts) {
  for (const { path, content } of artifacts) {
    let actual;
    try {
      actual = await readFile(path, 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (actual === content) continue;
    await mkdir(dirname(path), { recursive: true });
    // Readers see a complete old or new module, never a missing/truncated module.
    // This is per-file publication, not a transaction across the artifact graph.
    await withPublicationRetry(() => writeFileAtomic(path, content, { encoding: 'utf8' }));
  }
}

/** write-file-atomic@7 reserves `<module>.ts[x].<uint32>` beside a module. */
export function isPublicationTemporaryFile(path) {
  return /\.tsx?\.\d+$/.test(path);
}
