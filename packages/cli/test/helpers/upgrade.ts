// What the first run of `accord upgrade` leaves behind: one commit held under refs/accord-upgrade/<version> in the clone, on no branch and not pushed.
import { gitRun } from './repo.js';
import type { Clone } from './worktree.js';

/** The commit the first run made for `version`; throws when the clone holds none. */
export function heldCommit(c: Clone, version: string): string {
  return c.git('rev-parse', '--verify', `refs/accord-upgrade/${version}^{commit}`).trim();
}

/** The second step as the first run prints it, naming the commit this clone holds. */
export function pushArgs(c: Clone, version: string): string[] {
  // read in `c.root`, which a test may point at another clone than the one `c.git` runs in
  return ['upgrade', '--push', '--expect', version, '--commit', gitRun(c.root, 'rev-parse', '--verify', `refs/accord-upgrade/${version}^{commit}`).trim()];
}

/** Put the held commit on the bare origin's upgrade/<version> with plain git, for a test that reads the branch there. */
export function publishHeld(c: Clone, version: string): string {
  const sha = heldCommit(c, version);
  c.git('push', '-q', 'origin', `${sha}:refs/heads/upgrade/${version}`);
  return sha;
}
