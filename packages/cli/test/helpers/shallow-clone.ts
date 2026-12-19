// A depth-1 clone whose history is cut: the shape GitHub Actions checks out by default (`fetch-depth: 1`). The source holds commits C1, C2, C3 on `main`
// and a branch `old` at C1; the clone, made with `--depth 1 --no-single-branch`, holds both tips (C3 and C1) but not the link from C3 back to C1, so
// `git merge-base --is-ancestor C1 C3` answers "no" there although C1 is a real ancestor of C3.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CONFIG } from '../../../../test/helpers/lane.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, writeFiles } from './repo.js';

export interface ShallowClone {
  /** The full repository the clone was made from. */
  source: string;
  /** The depth-1 clone; its HEAD is C3. */
  clone: string;
  c1: string;
  c3: string;
  /** Removes both folders. */
  dispose: () => void;
}

export function shallowClone(): ShallowClone {
  const source = makeEmptyRepo();
  writeFiles(source, { 'accord/config.yml': CONFIG, 'src/a.txt': '1\n' });
  const c1 = commitMsg(source, 'c1');
  gitRun(source, 'branch', 'old', c1);
  writeFiles(source, { 'src/a.txt': '2\n' });
  commitMsg(source, 'c2');
  writeFiles(source, { 'src/a.txt': '3\n' });
  const c3 = commitMsg(source, 'c3');
  const clone = mkdtempSync(join(tmpdir(), 'accord-cli-shallow-'));
  gitRun(clone, 'clone', '-q', '--depth', '1', '--no-single-branch', pathToFileURL(source).href, '.');
  return {
    source,
    clone,
    c1,
    c3,
    dispose: () => {
      cleanup(source);
      cleanup(clone);
    },
  };
}
