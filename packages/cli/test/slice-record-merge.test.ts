// Phase 22 WR-01: slice records live in one file per writing branch, so `accord worktree sync` merges two branches' records without a conflict; real git in temporary sandboxes.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { REPOS_FROM } from '@accord-dev/accord-core';
import { claimedUnder, commitAll, run, writeFiles } from './helpers/repo.js';
import { reposCopy, useRepoSandboxes, type Repos } from './helpers/repos.js';

useRepoSandboxes();

const CLAIM = 't/ST-9';
const aTask = (n: number, files: string): string => `## Task ${n}: Step ${n}\ncovers: @ac-${n}\nfiles: ${files}\nverify: export#step-${n} (@ac-${n})\nafter: none\nDo step ${n}.\n`;
const aSlice = (n: number, repo?: string): string => `## Slice ${n}: Part ${n}\n${repo === undefined ? '' : `repo: ${repo}\n`}tasks: ${n}\ncovers: @ac-${n}\n`;

/** ST-9 claimed on t/ST-9 of the svc clone, planned as slice 1 in tools, slices 2 and 3 here, the plan committed. Returns the tools baseline. */
async function planned(r: Repos): Promise<string> {
  r.git(r.svc, 'switch', '-q', '-c', CLAIM);
  claimedUnder(r.svc, REPOS_FROM, 'ST-9');
  expect((await run(['approve', 'ST-9'], r.svc)).code).toBe(0);
  writeFiles(r.svc, { 'src/svc.ts': 'export const svc = 1;\n', 'src/more.ts': 'export const more = 1;\n' });
  const base = commitAll(r.svc);
  const toolsSha = r.git(r.tools, 'rev-parse', 'refs/remotes/origin/main').trim();
  const text = ['---', `baseline: ${base}`, `baseline_tools: ${toolsSha}`, '---', '', '# Plan', '', aTask(1, 'tools:src/Tools.cs'), aTask(2, 'src/svc.ts'), aTask(3, 'src/more.ts'), aSlice(1, 'tools'), aSlice(2), aSlice(3)].join('\n');
  writeFiles(r.svc, { 'accord/tickets/ST-9/plan.md': text });
  commitAll(r.svc);
  return toolsSha;
}

const read = (dir: string, file: string): string => readFileSync(join(dir, ...file.split('/')), 'utf8').replace(/\r\n/g, '\n');

it('risk:regression two branches each record a slice start and the sync of the later slice merges them without a conflict (WR-01)', async () => {
  const r = reposCopy();
  const toolsSha = await planned(r);
  // slice 2 is the claim branch of this repository; its work is committed before slice 3 is cut from it
  writeFiles(r.svc, { 'src/svc.ts': 'export const svc = 2;\n' });
  commitAll(r.svc, 'slice 2 work');
  const open3 = await run(['worktree', 'slice', 'ST-9', '3'], r.svc);
  expect(open3.code, open3.out + open3.err).toBe(0);
  expect(r.git(r.svc, 'branch', '--show-current').trim()).toBe('slice/ST-9/3');
  const start3 = r.git(r.svc, 'merge-base', CLAIM, 'slice/ST-9/3').trim();
  // back on the claim branch, slice 1 of the tools repository is opened: its start is recorded on t/ST-9
  r.git(r.svc, 'switch', '-q', CLAIM);
  const open1 = await run(['worktree', 'slice', 'ST-9', '1'], r.svc);
  expect(open1.code, open1.out + open1.err).toBe(0);
  // the sync runs on slice 3 and takes the claim branch's new commit
  r.git(r.svc, 'switch', '-q', 'slice/ST-9/3');
  const sync = await run(['worktree', 'sync', 'ST-9'], r.svc);
  expect(sync.code, sync.out + sync.err).toBe(0);
  expect(sync.out).toContain(`merged: 1 commit of ${CLAIM} into slice/ST-9/3`);
  expect(r.git(r.svc, 'ls-files', '-u').trim()).toBe('');
  expect(r.git(r.svc, 'status', '--porcelain', '--untracked-files=no').trim()).toBe('');
  expect(read(r.svc, 'accord/tickets/ST-9/slices/3.md')).toContain(`- slice 3 start ${start3}\n`);
  expect(read(r.svc, 'accord/tickets/ST-9/slices/claim.md')).toContain(`- slice 1 start ${toolsSha} tools\n`);
}, 180_000);
