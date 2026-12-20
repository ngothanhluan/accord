// A branch named `slice/<id>/<n>` is this ticket's only when the ticket's plan has a slice n of this repository (the branch-to-ticket fallback) and, in a sibling clone, only when its tip starts at the slice's recorded start
// (the heads `gate done` holds against the record). Another ticket with the same id in another repository names its branches the same way and is never read as this one. The first two cases are pure; the third runs real git in two sibling clones.
import { expect, it } from 'vitest';
import { loadSnapshot } from '@accord-dev/accord-core';
import { laneTicket } from '../../../test/helpers/lane.js';
import { gitRepoHeads, loadFromFs, sliceKnownIn, ticketOfBranch } from '../src/load/fs.js';
import { recordSlice } from '../src/load/slices.js';
import { doneOnSvc, slice, task } from './helpers/clean-repos.js';
import { commitAll, run, writeFiles } from './helpers/repo.js';
import { reposCopy, useRepoSandboxes } from './helpers/repos.js';

useRepoSandboxes();

const TEMPLATES = ['t/{id}'];
const known = (id: string): boolean => id === 'T-1';

it('risk:regression ticketOfBranch reads slice/T-1/4 as T-1 only when the predicate says T-1 has a slice 4 of this repository, and as before when none is given', () => {
  expect(ticketOfBranch('slice/T-1/4', TEMPLATES, known, undefined, () => false)).toBeUndefined();
  expect(ticketOfBranch('slice/T-1/4', TEMPLATES, known, undefined, (id, n) => id === 'T-1' && n === 4)).toBe('T-1');
  expect(ticketOfBranch('slice/T-1/4', TEMPLATES, known)).toBe('T-1');
  // a claim branch is never asked
  expect(ticketOfBranch('t/T-1', TEMPLATES, known, undefined, () => false)).toBe('T-1');
});

/** A snapshot of ticket ST-9 whose plan.md is `plan` (none: the ticket has no plan). */
const snapshotOf = (plan: string | undefined) => loadSnapshot({ files: { 'accord/tickets/ST-9.md': laneTicket('ST-9'), ...(plan === undefined ? {} : { 'accord/tickets/ST-9/plan.md': plan }) }, tree: [] });
const planOf = (...slices: string[]): string => ['---', 'baseline: 0000000', '---', '', '# Plan', '', task(1, 'src/a.ts'), task(2, 'src/b.ts'), ...slices].join('\n');

it('risk:regression the predicate built from a snapshot says a slice of this repository is known, one of another repository is not, and a missing plan or one with no slices says nothing against any number', () => {
  const sliced = sliceKnownIn(snapshotOf(planOf(slice(1, 'tools'), slice(2))));
  expect(sliced('ST-9', 2)).toBe(true);
  expect(sliced('ST-9', 1)).toBe(false);
  expect(sliced('ST-9', 3)).toBe(false);
  expect(sliceKnownIn(snapshotOf(planOf()))('ST-9', 7)).toBe(true);
  expect(sliceKnownIn(snapshotOf(undefined))('ST-9', 7)).toBe(true);
  expect(sliceKnownIn(snapshotOf(planOf(slice(1))))('OTHER', 7)).toBe(true);
});

it('risk:regression gitRepoHeads leaves out the tools branch that does not start at its slice\'s recorded start and keeps the one that does', async () => {
  const r = reposCopy();
  r.git(r.svc, 'switch', '-q', '-c', 't/ST-9');
  doneOnSvc(r);
  expect((await run(['repos', 'set', 'tools', r.tools], r.svc)).code).toBe(0);
  const plan = ['---', 'baseline: 0000000', '---', '', '# Plan', '', task(1, 'tools:src/Tools.cs'), task(2, 'tools:src/Other.cs'), task(3, 'tools:src/Tools.cs'), slice(1, 'tools'), slice(2, 'tools'), slice(3, 'tools')].join('\n');
  writeFiles(r.svc, { 'accord/tickets/ST-9/plan.md': plan });
  commitAll(r.svc, 'plan of ST-9');
  const old = r.git(r.tools, 'rev-parse', 'HEAD').trim();
  writeFiles(r.tools, { 'src/Newer.cs': 'class Newer {}\n' });
  const fresh = commitAll(r.tools, 'tools moves on');
  // slice 2 was cut at the new commit and has work of its own; slice 3 is a branch of the same name that was cut before it
  const mine = r.git(r.tools, 'commit-tree', '-p', fresh, '-m', 'slice two work', `${fresh}^{tree}`).trim();
  r.git(r.tools, 'branch', 'slice/ST-9/2', mine);
  r.git(r.tools, 'branch', 'slice/ST-9/3', old);
  recordSlice(r.svc, 'ST-9', 2, fresh, 'tools');
  recordSlice(r.svc, 'ST-9', 3, fresh, 'tools');
  const snapshot = loadSnapshot(loadFromFs(r.svc));
  expect(gitRepoHeads(r.svc, snapshot, 'ST-9')).toEqual({ repoHeads: { tools: { '2': mine } } });
}, 240_000);
