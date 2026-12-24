// `accord worktree clean` deletes, in another repository's clone, only the `slice/<id>/<k>` branches that are this ticket's: k is a slice of that repository in the plan and the tip starts at the slice's recorded start. A same-id
// branch of another ticket is kept with a line that says why. A slice with nothing recorded and no plan to read keeps the old judgement (the branch is deleted when the default branch holds it). Real git in two sibling clones.
import { expect, it, vi } from 'vitest';
import { spawnLog } from './helpers/git-spawns.js';
import { commitAll, run, writeFiles } from './helpers/repo.js';
import { doneOnSvc, slice, task } from './helpers/clean-repos.js';
import { reposCopy, useRepoSandboxes, type Repos } from './helpers/repos.js';
import { lines, withAction } from './helpers/worktree.js';
import { recordSlice } from '../src/load/slices.js';

vi.mock('node:child_process', async (orig) => (await import('./helpers/git-spawns.js')).wrapChildProcess(await orig<typeof import('node:child_process')>()));

useRepoSandboxes();

/** The plan of ST-9 with slices 1, 2 and 3, all built in tools. */
const PLAN = ['---', 'baseline: 0000000', '---', '', '# Plan', '', task(1, 'tools:src/Tools.cs'), task(2, 'tools:src/Other.cs'), task(3, 'tools:src/Tools.cs'), slice(1, 'tools'), slice(2, 'tools'), slice(3, 'tools')].join('\n');

/**
 * ST-9 done on svc's default branch (the plan, when `plan` is set, committed there too), tools' default branch one commit past where it was, and three local branches in tools, all held by that default branch:
 * `slice/ST-9/2` at the new commit, `slice/ST-9/3` at the old one and `slice/ST-9/5` at the new one. Returns the two commits.
 */
async function ended(r: Repos, plan: boolean): Promise<{ old: string; fresh: string }> {
  r.git(r.svc, 'switch', '-q', '-c', 't/ST-9');
  doneOnSvc(r);
  expect((await run(['repos', 'set', 'tools', r.tools], r.svc)).code).toBe(0);
  if (plan) {
    writeFiles(r.svc, { 'accord/tickets/ST-9/plan.md': PLAN });
    // read from this checkout, which is where a clean reads a plan; origin's copy of the ticket stays done without it
    commitAll(r.svc, 'plan of ST-9');
  }
  const old = r.git(r.tools, 'rev-parse', 'HEAD').trim();
  writeFiles(r.tools, { 'src/Newer.cs': 'class Newer {}\n' });
  const fresh = commitAll(r.tools, 'tools moves on');
  r.git(r.tools, 'push', '-q', 'origin', 'main');
  r.git(r.tools, 'branch', 'slice/ST-9/2', fresh);
  r.git(r.tools, 'branch', 'slice/ST-9/3', old);
  r.git(r.tools, 'branch', 'slice/ST-9/5', fresh);
  return { old, fresh };
}

const branchesOf = (r: Repos): string[] => r.git(r.tools, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/slice/').split('\n').filter((l) => l !== '');

it('risk:regression a clean deletes this ticket\'s merged slice branch and keeps the two that are not (no slice 5 in the plan; slice 3 starts after that branch\'s tip), saying why', async () => {
  const r = reposCopy();
  const { fresh } = await ended(r, true);
  recordSlice(r.svc, 'ST-9', 2, fresh, 'tools');
  recordSlice(r.svc, 'ST-9', 3, fresh, 'tools');
  spawnLog.calls = [];
  spawnLog.on = true;
  let res;
  try {
    res = await run(['worktree', 'clean'], r.svc);
  } finally {
    spawnLog.on = false;
  }
  expect(res.code, res.out + res.err).toBe(0);
  const out = lines(res.out);
  expect(out).toContain(withAction('deleted branch slice/ST-9/2 in tools'));
  expect(out).toContain(withAction("kept slice/ST-9/5 in tools: slice 5 is not a slice of tools in ST-9's plan"));
  expect(out).toContain(withAction("kept slice/ST-9/3 in tools: it does not start at slice 3's recorded start"));
  expect(branchesOf(r)).toEqual(['slice/ST-9/3', 'slice/ST-9/5']);
  // the delete names the commit it checked, and no branch was removed by `git branch -D`
  expect(spawnLog.calls).toContainEqual(['update-ref', '--no-deref', '-d', 'refs/heads/slice/ST-9/2', fresh]);
  expect(spawnLog.calls.filter((c) => c[0] === 'branch' && c.some((a) => a === '-D' || a === '-d'))).toEqual([]);
  spawnLog.calls = [];
}, 240_000);

it('risk:regression a slice whose start is not recorded in a clone that has it, and a plan that cannot be read, keep the old judgement: the branch the default branch holds is deleted', async () => {
  const r = reposCopy();
  await ended(r, false);
  // the only record is a start this clone does not hold, and ST-9's plan is not on the default branch
  recordSlice(r.svc, 'ST-9', 2, 'a'.repeat(40), 'tools');
  const res = await run(['worktree', 'clean'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  const out = lines(res.out);
  for (const b of ['slice/ST-9/2', 'slice/ST-9/3', 'slice/ST-9/5']) expect(out).toContain(withAction(`deleted branch ${b} in tools`));
  expect(branchesOf(r)).toEqual([]);
}, 240_000);

it('risk:data-loss a slice branch its clone is bisecting from is kept, and a slice alias never takes the branch it points at', async () => {
  const r = reposCopy();
  const { old } = await ended(r, false);
  // the record names the repository, so its slice branches are judged
  recordSlice(r.svc, 'ST-9', 2, 'a'.repeat(40), 'tools');
  r.git(r.tools, 'branch', 'topic', old);
  r.git(r.tools, 'symbolic-ref', 'refs/heads/slice/ST-9/3', 'refs/heads/topic');
  // a person who started a bisect on slice 2 and went to look at main: git still counts the branch as in use
  r.git(r.tools, 'switch', '-q', 'slice/ST-9/2');
  r.git(r.tools, 'bisect', 'start');
  r.git(r.tools, 'switch', '-q', 'main');
  const res = await run(['worktree', 'clean'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(lines(res.out).filter((l) => l.startsWith('kept slice/ST-9/2 in tools: being bisected in '))).toHaveLength(1);
  expect(branchesOf(r)).toEqual(['slice/ST-9/2']);
  expect(r.git(r.tools, 'rev-parse', 'topic').trim()).toBe(old);
}, 240_000);
