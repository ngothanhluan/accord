// D-103 root resolution: `git rev-parse --show-toplevel`, so every command reads the whole repository
// no matter which subdirectory it was typed in. Walking up looking for `accord/` was rejected — a root
// that is not the git top-level makes `git ls-files` list one subtree and D-82 evidence resolution
// fails silently. Impure by design; `git` is spawned by name with a literal argument array and no
// shell, never a package manager and never a `.cmd` shim (CLI-07).
import { statSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { UsageError } from './load/fs.js';
import { gitStartFailure, runGitSync } from './load/git-spawn.js';

/** The git top-level containing `cwd`, forward slashes, no trailing separator (D-103). */
export function repoRoot(cwd: string): string {
  let out: string;
  try {
    out = runGitSync(['rev-parse', '--show-toplevel'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    // Phase 08.8 D-15: the sentences come from `gitStartFailure`, the function `gitTree` uses too, so the two git spawn sites cannot drift apart.
    if (err instanceof UsageError) throw err;
    throw gitStartFailure(err, cwd);
  }
  return out.trim().split(sep).join('/');
}

/**
 * The repository a hook acts on: the first git top-level around `cwd` that holds an `accord/` folder, so a session standing in a nested repository (a planning folder with its own
 * `.git`) keeps the rules of the repository around it. Only hooks use it; a typed command keeps `repoRoot`. Git is asked again from the parent of each top-level without the folder,
 * so the result is always a git top-level and the reason against walking up does not apply. An `accord/` folder in the session's own repository always wins. undefined when no
 * enclosing repository holds one or git cannot answer: a hook fails open.
 */
export function hookRoot(cwd: string): string | undefined {
  let at = cwd;
  let last: string | undefined;
  try {
    for (;;) {
      const top = repoRoot(at);
      // with GIT_DIR and GIT_WORK_TREE both set, git names that work tree from every folder, so a step that got no higher ends the walk
      if (top === last) return undefined;
      last = top;
      if (statSync(join(top, 'accord'), { throwIfNoEntry: false })?.isDirectory()) return top;
      at = dirname(top);
      if (at === top) return undefined;
    }
  } catch {
    return undefined;
  }
}
