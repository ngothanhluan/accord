// Phase 9 D-10, 9-ac-6 and Rulings R9 to R11: a done ticket's scout recall and the kinds of files it missed are computed from git, from its saved `scout.md` and the diff of its own pull requests; nothing is written.
import { afterEach, expect, it } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { ticketScore } from '../src/load/scout-truth.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, mergeMsg, writeFiles } from './helpers/repo.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

/** main holds the config, src/a.ts and test/a.test.ts; the repository is on main. */
function base(): string {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  gitRun(repo, 'config', 'user.name', 'an');
  gitRun(repo, 'config', 'commit.gpgsign', 'false');
  writeFiles(repo, { 'accord/config.yml': CONFIG, 'src/a.ts': 'export const a = 1;\n', 'test/a.test.ts': 'a\n' });
  commitMsg(repo, 'base');
  gitRun(repo, 'branch', '-M', 'main');
  return repo;
}

/** The ticket's own branch: the saved scout.md first, then the work (a changed source, a changed test, a created file) and the verification record. */
function ticketBranch(repo: string, branch: string, id: string, scout: string): void {
  gitRun(repo, 'switch', '-q', '-c', branch);
  writeFiles(repo, { [`accord/tickets/${id}/scout.md`]: scout });
  commitMsg(repo, `scout: ${id}`);
  writeFiles(repo, { 'src/a.ts': 'export const a = 2;\n', 'test/a.test.ts': 'b\n', 'src/new.ts': 'export const n = 1;\n', [`accord/tickets/${id}/verification.md`]: 'ok\n' });
  commitMsg(repo, `work: ${id}`);
  gitRun(repo, 'switch', '-q', 'main');
}

const SCOUT = '## Files\n- `src/a.ts`\n\n## Facts\n- the export sits at src/a.ts:1\n';

it('risk:calculation a merged ticket that missed its test scores recall 0.5 and the missed kind test, and a created file does not count (9-ac-6, D-10)', () => {
  const repo = base();
  ticketBranch(repo, 't/T-1', 'T-1', SCOUT);
  mergeMsg(repo, 't/T-1', "Merge pull request #1 from t/T-1");

  const score = ticketScore(repo, { ref: 'main', id: 'T-1', rendered: [] });
  expect(score).toBeDefined();
  expect(score?.truth).toEqual(['src/a.ts', 'test/a.test.ts']);
  expect(score?.recall).toBe(0.5);
  expect(score?.missed).toEqual([{ path: 'test/a.test.ts', kind: 'test' }]);
  expect(score?.named).toEqual(['src/a.ts']);
  // src/new.ts was created by the diff: it is in neither list
  expect(score?.truth).not.toContain('src/new.ts');
  expect(score?.missed.map((m) => m.path)).not.toContain('src/new.ts');
});
