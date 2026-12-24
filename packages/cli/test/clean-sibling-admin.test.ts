// Cleaning a sibling clone's worktree whose folder is missing removes that worktree's own record in the clone and nothing else: another session's worktree of the same clone, whose
// folder is also missing (an unmounted drive, a folder moved by hand), keeps its record, as a whole-clone `git worktree prune` would have dropped it. Real git in two sibling clones (helpers/repos.ts).
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { cleanup, commitAll, run, writeFiles } from './helpers/repo.js';
import { doneOnSvc, mergedOnTools, posix, pushedTools, recordOf, toolsWt } from './helpers/clean-repos.js';
import { reposCopy, useRepoSandboxes } from './helpers/repos.js';
import { lines, withAction } from './helpers/worktree.js';

useRepoSandboxes();

const adminOf = (tools: string, name: string): string => join(tools, '.git', 'worktrees', name);

it("risk:data-loss cleaning T's missing tools worktree removes only its own record in the tools clone and leaves another session's missing worktree listed as prunable", async () => {
  const r = reposCopy();
  await pushedTools(r);
  doneOnSvc(r);
  const other = posix(join(r.parent, 'tools-other'));
  r.git(r.tools, 'worktree', 'add', '-q', '-b', 'other-work', other, 'main');
  cleanup(toolsWt(r));
  cleanup(other);
  const listed = r.git(r.tools, 'worktree', 'list', '--porcelain');
  expect(listed.match(/^prunable /gm)).toHaveLength(2);
  expect(existsSync(adminOf(r.tools, 'tools-st-9'))).toBe(true);
  expect(existsSync(adminOf(r.tools, 'tools-other'))).toBe(true);
  const res = await run(['worktree', 'clean'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(lines(res.out).some((l) => l.startsWith(`pruned ${toolsWt(r)}: `))).toBe(true);
  expect(existsSync(adminOf(r.tools, 'tools-st-9'))).toBe(false);
  expect(existsSync(adminOf(r.tools, 'tools-other'))).toBe(true);
  const after = r.git(r.tools, 'worktree', 'list', '--porcelain').replace(/\\/g, '/');
  expect(after).not.toContain('tools-st-9');
  const block = after.split('\n\n').find((b) => b.includes('tools-other'));
  expect(block, after).toBeDefined();
  expect(block).toContain('prunable');
  expect(lines(res.out).some((l) => l.includes(`pruned ${other}`))).toBe(false);
  expect(recordOf(r, 'worktrees')).toBe('');
}, 240_000);

it("risk:data-loss T's missing tools worktree on a detached HEAD that no branch holds keeps its record, its admin folder and today's line, and another missing worktree is not pruned either", async () => {
  const r = reposCopy();
  await pushedTools(r);
  doneOnSvc(r);
  const other = posix(join(r.parent, 'tools-other'));
  r.git(r.tools, 'worktree', 'add', '-q', '-b', 'other-work', other, 'main');
  r.git(toolsWt(r), 'switch', '-q', '--detach');
  const head = commitAll(toolsWt(r), 'work on no branch');
  cleanup(toolsWt(r));
  cleanup(other);
  const res = await run(['worktree', 'clean'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(lines(res.out).some((l) => l.startsWith(`kept ${toolsWt(r)}: its folder is missing and its detached HEAD ${r.git(r.tools, 'rev-parse', head).trim()} is on no branch`))).toBe(true);
  expect(existsSync(adminOf(r.tools, 'tools-st-9'))).toBe(true);
  expect(existsSync(adminOf(r.tools, 'tools-other'))).toBe(true);
  expect(recordOf(r, 'worktrees')).toBe(`ST-9\t${toolsWt(r)}\ttools\n`);
}, 240_000);

it("risk:data-loss T's missing tools worktree in the middle of a bisect keeps its record and its branch", async () => {
  const r = reposCopy();
  await pushedTools(r);
  writeFiles(toolsWt(r), { 'src/More.cs': 'class More {}\n' });
  commitAll(toolsWt(r), 'tools slice two');
  const pushed = await run(['worktree', 'push', 'ST-9', '--repo', 'tools'], r.svc);
  expect(pushed.code, pushed.out + pushed.err).toBe(0);
  mergedOnTools(r);
  doneOnSvc(r);
  r.git(toolsWt(r), 'bisect', 'start');
  r.git(toolsWt(r), 'bisect', 'bad');
  r.git(toolsWt(r), 'bisect', 'good', 'HEAD~2');
  cleanup(toolsWt(r));
  const res = await run(['worktree', 'clean'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(lines(res.out)).toContain(withAction(`kept ${toolsWt(r)}: its folder is missing and a bisect is in progress there`));
  expect(existsSync(adminOf(r.tools, 'tools-st-9'))).toBe(true);
  expect(r.git(r.tools, 'for-each-ref', '--format=%(refname)', 'refs/heads/slice')).toContain('refs/heads/slice/ST-9/1');
  expect(recordOf(r, 'worktrees')).not.toBe('');
}, 240_000);
