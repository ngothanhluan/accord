// A slice branch is adopted only when it starts at the slice's start, so a same-id ticket of a sibling repository is never taken for this one's: `accord worktree slice` refuses a `slice/<id>/<n>` that does not
// descend from the slice's recorded start (the committed ledger line or the local index) or, with no record, from the base the open would cut from, creates nothing, and prints the git line that frees the name.
// Real git in two sibling clones (helpers/repos.ts); the same-id branch of "another ticket" is a commit with no history in common with the slice.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { REPOS_FROM } from '@accord-dev/accord-core';
import { claimedUnder, commitAll, run, writeFiles } from './helpers/repo.js';
import { posix, slice, task, toolsWt } from './helpers/clean-repos.js';
import { reposCopy, useRepoSandboxes, type Repos } from './helpers/repos.js';

useRepoSandboxes();

const CLAIM = 't/ST-9';
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

/** One slice of the plan: its number and the repository it is built in (absent: this repository). */
interface Part {
  n: number;
  repo?: string;
}
const TOOLS_TOOLS: Part[] = [{ n: 1, repo: 'tools' }, { n: 2, repo: 'tools' }];
const TOOLS_SVC_SVC: Part[] = [{ n: 1, repo: 'tools' }, { n: 2 }, { n: 3 }];

/** ST-9 claimed on t/ST-9 of the svc clone, approved, and planned with `parts` (task n is slice n's); the plan is committed. */
async function planned(r: Repos, parts: Part[]): Promise<void> {
  r.git(r.svc, 'switch', '-q', '-c', CLAIM);
  claimedUnder(r.svc, REPOS_FROM, 'ST-9');
  expect((await run(['approve', 'ST-9'], r.svc)).code).toBe(0);
  writeFiles(r.svc, { 'src/svc.ts': 'export const svc = 1;\n', 'src/svc3.ts': 'export const svc3 = 1;\n' });
  const base = commitAll(r.svc);
  const toolsSha = r.git(r.tools, 'rev-parse', 'refs/remotes/origin/main').trim();
  const where = (p: Part): string => (p.repo === undefined ? (p.n === 2 ? 'src/svc.ts' : 'src/svc3.ts') : p.n === 1 ? 'tools:src/Tools.cs' : 'tools:src/Other.cs');
  const text = ['---', `baseline: ${base}`, `baseline_tools: ${toolsSha}`, '---', '', '# Plan', '', ...parts.map((p) => task(p.n, where(p))), ...parts.map((p) => slice(p.n, p.repo))].join('\n');
  writeFiles(r.svc, { 'accord/tickets/ST-9/plan.md': text });
  commitAll(r.svc);
}

/** `branch` of `dir` made to point at a commit that has no history in common with anything else: another ticket's branch of the same id. Returns that commit. */
function foreign(r: Repos, dir: string, branch: string): string {
  const sha = r.git(dir, 'commit-tree', EMPTY_TREE, '-m', 'another ticket').trim();
  r.git(dir, 'branch', branch, sha);
  return sha;
}

/** A commit on top of `ref` (no checkout), moving `branch` to it: work made on a slice branch from another folder. */
function advance(r: Repos, dir: string, ref: string, branch: string): string {
  const sha = r.git(dir, 'commit-tree', '-p', ref, '-m', 'more work', `${ref}^{tree}`).trim();
  r.git(dir, 'update-ref', 'refs/heads/' + branch, sha);
  return sha;
}

/** Everything a refused open must leave as it was: svc's HEAD and ledger, both records, the branches and worktrees of the tools clone, and the files of the tools worktree. */
function stateOf(r: Repos): string {
  const rec = (name: string): string => {
    try {
      return readFileSync(join(r.svc, '.git', 'accord', name), 'utf8');
    } catch {
      return '';
    }
  };
  return [
    r.git(r.svc, 'rev-parse', 'HEAD'),
    r.git(r.svc, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads'),
    rec('slices'),
    rec('worktrees'),
    r.git(r.tools, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads', 'refs/remotes'),
    r.git(r.tools, 'worktree', 'list', '--porcelain'),
  ].join('\n--\n');
}

/** The argument list of the first `git -C <clone> branch -m <from> <to>` in `text`, split as a shell would split a quoted path. */
function printedStep(text: string): string[] | undefined {
  const m = /git -C ("[^"]+"|\S+) branch -m (\S+) (\S+)/.exec(text);
  return m === null ? undefined : ['-C', m[1].replace(/^"|"$/g, ''), 'branch', '-m', m[2], m[3]];
}

it('risk:regression a same-id slice branch of another ticket in the tools clone is refused with the git line that frees the name, and nothing is created', async () => {
  const r = reposCopy();
  await planned(r, TOOLS_TOOLS);
  expect((await run(['worktree', 'slice', 'ST-9', '1'], r.svc)).code).toBe(0);
  foreign(r, r.tools, 'slice/ST-9/2');
  const before = stateOf(r);
  const res = await run(['worktree', 'slice', 'ST-9', '2'], r.svc);
  expect(res.code, res.out + res.err).toBe(2);
  expect(res.out).toBe('');
  const step = printedStep(res.err);
  expect(step, res.err).toBeDefined();
  expect(step).toEqual(['-C', posix(r.tools), 'branch', '-m', 'slice/ST-9/2', 'slice/ST-9/2-other']);
  expect(res.err).toContain('nothing was created');
  expect(stateOf(r)).toBe(before);
  // the person's slice-1 worktree was not switched
  expect(r.git(toolsWt(r), 'branch', '--show-current').trim()).toBe('slice/ST-9/1');
}, 240_000);

it('risk:regression the printed line, run as printed, frees the name: the next open cuts slice 2 from slice 1 and the other ticket\'s branch keeps its commit', async () => {
  const r = reposCopy();
  await planned(r, TOOLS_TOOLS);
  expect((await run(['worktree', 'slice', 'ST-9', '1'], r.svc)).code).toBe(0);
  const other = foreign(r, r.tools, 'slice/ST-9/2');
  const refused = await run(['worktree', 'slice', 'ST-9', '2'], r.svc);
  expect(refused.code, refused.out + refused.err).toBe(2);
  const step = printedStep(refused.err);
  expect(step, refused.err).toBeDefined();
  execFileSync('git', step!, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const res = await run(['worktree', 'slice', 'ST-9', '2'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(res.out).toBe(`branch: slice/ST-9/2\nbase: slice/ST-9/1\nrepository: tools\nworktree: ${toolsWt(r)}\n`);
  expect(r.git(r.tools, 'rev-parse', 'slice/ST-9/2').trim()).toBe(r.git(r.tools, 'rev-parse', 'slice/ST-9/1').trim());
  expect(r.git(r.tools, 'rev-parse', 'slice/ST-9/2-other').trim()).toBe(other);
  expect(r.git(toolsWt(r), 'branch', '--show-current').trim()).toBe('slice/ST-9/2');
}, 240_000);

it('risk:regression this ticket\'s own slice branch is adopted after its worktree was lost, though slice 1 has moved on since slice 2 was cut (the recorded start counts, not the previous branch\'s tip)', async () => {
  const r = reposCopy();
  await planned(r, TOOLS_TOOLS);
  expect((await run(['worktree', 'slice', 'ST-9', '1'], r.svc)).code).toBe(0);
  writeFiles(toolsWt(r), { 'src/Tools.cs': 'class Tools { int one; }\n' });
  commitAll(toolsWt(r), 'tools slice one');
  expect((await run(['worktree', 'slice', 'ST-9', '2'], r.svc)).code).toBe(0);
  const cut = r.git(r.tools, 'rev-parse', 'slice/ST-9/2').trim();
  advance(r, r.tools, 'refs/heads/slice/ST-9/1', 'slice/ST-9/1');
  r.git(r.tools, 'worktree', 'remove', '--force', toolsWt(r));
  const res = await run(['worktree', 'slice', 'ST-9', '2'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(r.git(r.tools, 'rev-parse', 'slice/ST-9/2').trim()).toBe(cut);
  expect(r.git(toolsWt(r), 'branch', '--show-current').trim()).toBe('slice/ST-9/2');
}, 240_000);

it('risk:regression with no recorded start for slice 2, an existing branch that descends from the base the open would cut from is adopted and one that does not is refused', async () => {
  const adopted = reposCopy();
  await planned(adopted, TOOLS_TOOLS);
  expect((await run(['worktree', 'slice', 'ST-9', '1'], adopted.svc)).code).toBe(0);
  const mine = advance(adopted, adopted.tools, 'refs/heads/slice/ST-9/1', 'slice/ST-9/2');
  const res = await run(['worktree', 'slice', 'ST-9', '2'], adopted.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(adopted.git(adopted.tools, 'rev-parse', 'slice/ST-9/2').trim()).toBe(mine);

  const refused = reposCopy();
  await planned(refused, TOOLS_TOOLS);
  expect((await run(['worktree', 'slice', 'ST-9', '1'], refused.svc)).code).toBe(0);
  // a branch cut before slice 1 had any commit of its own is an ancestor of the base, not a descendant of it
  writeFiles(toolsWt(refused), { 'src/Tools.cs': 'class Tools { int one; }\n' });
  commitAll(toolsWt(refused), 'tools slice one');
  refused.git(refused.tools, 'branch', 'slice/ST-9/2', 'slice/ST-9/1~1');
  const before = stateOf(refused);
  const no = await run(['worktree', 'slice', 'ST-9', '2'], refused.svc);
  expect(no.code, no.out + no.err).toBe(2);
  expect(printedStep(no.err), no.err).toBeDefined();
  expect(stateOf(refused)).toBe(before);
}, 360_000);

it('risk:regression a same-id branch that exists only on the origin of the tools clone is refused too, and no step that would move another ticket\'s branch on origin is printed', async () => {
  const r = reposCopy();
  await planned(r, TOOLS_TOOLS);
  expect((await run(['worktree', 'slice', 'ST-9', '1'], r.svc)).code).toBe(0);
  const sha = r.git(r.tools, 'commit-tree', EMPTY_TREE, '-m', 'another ticket').trim();
  r.git(r.tools, 'push', '-q', 'origin', `${sha}:refs/heads/slice/ST-9/2`);
  r.git(r.tools, 'update-ref', '-d', 'refs/remotes/origin/slice/ST-9/2');
  expect(r.git(r.tools, 'branch', '--list', 'slice/ST-9/2').trim()).toBe('');
  const before = stateOf(r);
  const res = await run(['worktree', 'slice', 'ST-9', '2'], r.svc);
  expect(res.code, res.out + res.err).toBe(2);
  expect(res.err).toContain('origin');
  expect(printedStep(res.err)).toBeUndefined();
  expect(res.err).toContain('nothing was created');
  expect(r.git(r.tools, 'branch', '--list', 'slice/ST-9/2').trim()).toBe('');
  expect(r.git(toolsWt(r), 'branch', '--show-current').trim()).toBe('slice/ST-9/1');
  // only the remote-tracking ref the check read may be new
  expect(stateOf(r).replace(/^.*refs\/remotes\/origin\/slice\/ST-9\/2.*\n/m, '')).toBe(before);
}, 240_000);

it('risk:regression a later slice of this repository: a same-id branch of another ticket in this clone is refused with its own rename line', async () => {
  const r = reposCopy();
  await planned(r, TOOLS_SVC_SVC);
  foreign(r, r.svc, 'slice/ST-9/3');
  const before = stateOf(r);
  const res = await run(['worktree', 'slice', 'ST-9', '3'], r.svc);
  expect(res.code, res.out + res.err).toBe(2);
  expect(printedStep(res.err), res.err).toEqual(['-C', posix(r.svc), 'branch', '-m', 'slice/ST-9/3', 'slice/ST-9/3-other']);
  expect(r.git(r.svc, 'branch', '--show-current').trim()).toBe(CLAIM);
  expect(stateOf(r)).toBe(before);
}, 240_000);
