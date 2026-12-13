// Phase 18 D-04: the cross-repository clean cases of worktree-clean-repos.test.ts and worktree-clean-repos-entry.test.ts build the same states, so the builders and the state readers they share
// live here. The `vi.mock` lines and `useRepoSandboxes` stay in each test file: mocks are per file.
import { existsSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'vitest';
import { approvedHash, loadSnapshot, REPOS_FROM } from '@accord-dev/accord-core';
import { laneTicket } from '../../../../test/helpers/lane.js';
import { writeKey } from '../../src/write/key.js';
import { claimedUnder, cleanup, commitAll, commitMsg, gitRun, mergeMsg, run, writeFiles } from './repo.js';
import { REPOS_CONFIG, type Repos } from './repos.js';
import { doneTicket, verifyStage } from './worktree.js';

export const CLAIM = 't/ST-9';
export const posix = (p: string): string => p.replace(/\\/g, '/');
export const task = (n: number, files: string): string => `## Task ${n}: Step ${n}\ncovers: @ac-${n}\nfiles: ${files}\nverify: export#step-${n} (@ac-${n})\nafter: none\nDo step ${n}.\n`;
export const slice = (n: number, repo?: string): string => `## Slice ${n}: Part ${n}\n${repo === undefined ? '' : `repo: ${repo}\n`}tasks: ${n}\ncovers: @ac-${n}\n`;

export const toolsWt = (r: Repos): string => posix(join(r.parent, 'tools-st-9'));
export const recordOf = (r: Repos, name: string): string => {
  const file = join(r.svc, '.git', 'accord', name);
  return existsSync(file) ? readFileSync(file, 'utf8') : '';
};

/** ST-9 claimed on t/ST-9 of the svc clone, planned with slice 1 in tools and slice 2 here, the tools worktree of slice 1 opened, one commit made on it and pushed to the tools origin. Returns that commit. */
export async function pushedTools(r: Repos): Promise<string> {
  r.git(r.svc, 'switch', '-q', '-c', CLAIM);
  claimedUnder(r.svc, REPOS_FROM, 'ST-9');
  // what `accord approve ST-9` writes (one approved_hash key, by the command's own writeKey and hash), without the command's loads: this file is about clean, not approve
  expect(writeKey(r.svc, 'accord/tickets/ST-9.md', 'approved_hash', approvedHash(loadSnapshot({ files: { 'accord/config.yml': REPOS_CONFIG, 'accord/tickets/ST-9.md': laneTicket('ST-9') }, tree: [] }).tickets['ST-9'])), 'the approval is written once').toBe(true);
  writeFiles(r.svc, { 'src/svc.ts': 'export const svc = 1;\n' });
  const base = commitAll(r.svc);
  const toolsSha = r.git(r.tools, 'rev-parse', 'refs/remotes/origin/main').trim();
  const plan = ['---', `baseline: ${base}`, `baseline_tools: ${toolsSha}`, '---', '', '# Plan', '', task(1, 'tools:src/Tools.cs'), task(2, 'src/svc.ts'), slice(1, 'tools'), slice(2)].join('\n');
  writeFiles(r.svc, { 'accord/tickets/ST-9/plan.md': plan });
  commitAll(r.svc);
  const opened = await run(['worktree', 'slice', 'ST-9', '1'], r.svc);
  expect(opened.code, opened.out + opened.err).toBe(0);
  writeFiles(toolsWt(r), { 'src/Tools.cs': 'class Tools { int one; }\n' });
  const tip = commitAll(toolsWt(r), 'tools slice one');
  const pushed = await run(['worktree', 'push', 'ST-9', '--repo', 'tools'], r.svc);
  expect(pushed.code, pushed.out + pushed.err).toBe(0);
  return tip;
}

/** The slice branch merged into the tools remote's main from a teammate's clone: a merge commit, or one squash commit with the same content. */
export function mergedOnTools(r: Repos, how: 'merge' | 'squash' = 'merge'): void {
  const other = realpathSync.native(mkdtempSync(join(tmpdir(), 'accord-repos-other-')));
  try {
    gitRun(other, 'clone', '-q', r.toolsRemote, '.');
    if (how === 'merge') mergeMsg(other, 'origin/slice/ST-9/1', 'merge slice 1');
    else {
      gitRun(other, 'merge', '--squash', '-q', 'origin/slice/ST-9/1');
      commitMsg(other, 'squash slice 1');
    }
    gitRun(other, 'push', '-q', 'origin', 'main');
  } finally {
    cleanup(other);
  }
}

/** ST-9 done on svc's default branch: verified and merged, as a teammate's clone leaves it. */
export function doneOnSvc(r: Repos): void {
  r.git(r.svc, 'switch', '-q', 'main');
  verifyStage(r.svc, 'ST-9');
  const verified = r.git(r.svc, 'rev-parse', 'HEAD').trim();
  writeFiles(r.svc, { 'accord/tickets/ST-9.md': doneTicket('ST-9', verified) });
  commitAll(r.svc, 'verify: ST-9');
  r.git(r.svc, 'push', '-q', 'origin', 'main');
}

/** What a person sees of their own checkout of tools that clean must not change: HEAD, the branch, every local branch but the slice ones, the index, the status with untracked files and the tracked files' content. */
export function personsTools(r: Repos): string {
  return [
    r.git(r.tools, 'rev-parse', 'HEAD'),
    r.git(r.tools, 'branch', '--show-current'),
    r.git(r.tools, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads').split('\n').filter((l) => !l.includes('/slice/')).join('\n'),
    r.git(r.tools, 'ls-files', '--stage'),
    r.git(r.tools, 'status', '--porcelain', '--untracked-files=all'),
    r.git(r.tools, 'ls-files').split('\n').filter((f) => f !== '').map((f) => `${f}=${readFileSync(join(r.tools, f), 'utf8')}`).join('|'),
  ].join('\n--\n');
}

/** Everything a clean of this file may change, as text: both records, every local branch of tools with its sha, the tools remote's branches, the worktree folder with its branch and files, and tools' own worktree list. */
export function stateOf(r: Repos): string {
  const wt = toolsWt(r);
  return [
    recordOf(r, 'worktrees'),
    recordOf(r, 'slices'),
    r.git(r.tools, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads'),
    r.git(r.toolsRemote, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads'),
    r.git(r.tools, 'worktree', 'list', '--porcelain'),
    existsSync(wt) ? [r.git(wt, 'rev-parse', 'HEAD'), r.git(wt, 'branch', '--show-current'), r.git(wt, 'status', '--porcelain'), readFileSync(join(wt, 'src/Tools.cs'), 'utf8')].join('|') : 'no folder',
  ].join('\n--\n');
}
