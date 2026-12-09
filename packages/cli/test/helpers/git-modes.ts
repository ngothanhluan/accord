// A tracked path given a mode its working-tree file cannot carry on every host, an executable (100755) or a symlink (120000), set in the index and committed alone, so a test reads the same
// git objects on Windows and on POSIX.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gitRun } from './repo.js';

/**
 * Commits each path of `modes` with the mode given and nothing else staged, as `message`, and returns the commit. An executable keeps the content of the file the work tree holds at that path;
 * a symlink points at `target`. The work tree is left as it was, so a later `git add -A` in the test would undo the mode: call this after the last such commit.
 */
export function commitModes(repo: string, modes: Record<string, '100755' | '120000'>, message: string, target = '../src/export.ts'): string {
  for (const [path, mode] of Object.entries(modes)) {
    if (mode === '100755') {
      gitRun(repo, 'add', '--', path);
      gitRun(repo, 'update-index', '--chmod=+x', '--', path);
    } else {
      const file = join(repo, '.git', 'accord-link-target');
      writeFileSync(file, target);
      const blob = gitRun(repo, 'hash-object', '-w', '--', file).trim();
      gitRun(repo, 'update-index', '--add', '--cacheinfo', `120000,${blob},${path}`);
    }
  }
  gitRun(repo, '-c', 'commit.gpgsign=false', 'commit', '-q', '--no-verify', '-m', message);
  return gitRun(repo, 'rev-parse', 'HEAD').trim();
}
