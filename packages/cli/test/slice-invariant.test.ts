// The link record and the recorded start are the primary identity of a slice: one fixture, a slice whose pull request comes from a branch with no slice name, resolves to the same slice, the same pull request
// and the same start in the clone that opened it, in a fresh clone of the remote, and in CI (a detached checkout, no local index, no local slice branch, `GITHUB_REF` set). A link can also never narrow what CI
// judges: a record that points CI's pull request at an earlier slice, while the ledger holds a task of a later one, still judges the whole ticket.
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadSnapshot, prOf, recordSlicePr, recordTaskDone, workOf } from '@accord-dev/accord-core';
import { loadFromFs } from '../src/load/fs.js';
import { sliceStartOf } from '../src/load/slice-size.js';
import { readSlices } from '../src/load/slices.js';
import { commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';
import { cleanSlices, deleteBranch, freshClone, LEDGER, pullRef, SLICE_2, twoSlices, type TwoSlices } from './helpers/slice-merge.js';

afterEach(() => {
  cleanSlices();
  vi.unstubAllEnvs();
});

const PR = 14;
const RENAMED = 'renamed-2';
const REF = `refs/pull/${PR}/merge`;
const snapshotOf = (dir: string) => loadSnapshot(loadFromFs(dir));

/** Slice 2 of ST-9 pushed from a branch called `renamed-2`, its pull request #14 holding that tip, the ledger on it saying `- slice 2 start <s1>` and `- slice 2 pr #14`, and origin's `slice/ST-9/2` gone. */
function renamedSlice(): TwoSlices {
  const box = twoSlices();
  writeFiles(box.dev, { [LEDGER]: recordSlicePr(readFileSync(join(box.dev, LEDGER), 'utf8'), 2, PR) as string });
  const tip = commitMsg(box.dev, `accord: ST-9 slice 2 pr #${PR}`);
  gitRun(box.dev, 'push', '-q', 'origin', `${SLICE_2}:${RENAMED}`);
  pullRef(box.origin, PR, tip);
  deleteBranch(box.origin, SLICE_2);
  return box;
}

/** The "slice n of m" line and the rest of the verdict text `gate done --slice auto` prints for CI's pull request. */
async function judged(dir: string, env: NodeJS.ProcessEnv): Promise<{ line: string; out: string }> {
  const r = await run(['gate', 'done', 'ST-9', '--slice', 'auto'], dir, { GITHUB_REF: REF, ...env });
  expect(r.code, r.err).not.toBe(2);
  return { line: /^slice [0-9]+ of [0-9]+[^\n]*/m.exec(r.out)?.[0] ?? `no slice line: ${r.out.slice(0, 200)}`, out: r.out };
}

/** What the three environments must agree on. */
async function expectSliceTwo(dir: string, env: NodeJS.ProcessEnv, s1: string): Promise<void> {
  expect((await judged(dir, env)).line).toMatch(/^slice 2 of 2: /);
  const snapshot = snapshotOf(dir);
  expect(sliceStartOf(dir, snapshot, 'ST-9', 2)).toEqual({ sha: s1, source: 'record' });
  const slices = workOf(snapshot, 'ST-9')?.ledger?.slices;
  expect(slices === undefined ? undefined : prOf(slices, 2)).toBe(PR);
}

describe('a slice resolves to one pull request and one start, wherever the gate runs', () => {
  it('risk:regression original: the clone that opened slice 2 judges it from the pull request of a renamed branch', async () => {
    const box = renamedSlice();
    await expectSliceTwo(box.dev, {}, box.s1);
  }, 120_000);

  it('risk:regression fresh: a new clone of the remote on the renamed branch has no local slice branch and no index, and reads the same', async () => {
    const box = renamedSlice();
    const fresh = freshClone(box.origin, RENAMED);
    expect(gitRun(fresh, 'branch', '--list', SLICE_2).trim()).toBe('');
    expect(readSlices(fresh)).toEqual([]);
    await expectSliceTwo(fresh, {}, box.s1);
  }, 120_000);

  it('risk:regression ci: a detached checkout with CI set, the local index removed and no slice branch, reads the same', async () => {
    vi.stubEnv('CI', 'true');
    const box = renamedSlice();
    const ci = freshClone(box.origin, RENAMED);
    gitRun(ci, 'checkout', '-q', '--detach');
    gitRun(ci, 'branch', '-q', '-D', RENAMED);
    rmSync(join(gitRun(ci, 'rev-parse', '--path-format=absolute', '--git-common-dir').trim(), 'accord', 'slices'), { recursive: true, force: true });
    expect(gitRun(ci, 'branch', '--list', SLICE_2).trim()).toBe('');
    expect(readSlices(ci)).toEqual([]);
    await expectSliceTwo(ci, { CI: 'true' }, box.s1);
  }, 120_000);

  it('risk:regression a forged link that points CI at slice 1 while the ledger holds a task of slice 2 still judges the whole ticket', async () => {
    const box = twoSlices();
    const done = recordTaskDone(readFileSync(join(box.dev, LEDGER), 'utf8'), 2, box.s1.slice(0, 12)) as string;
    writeFiles(box.dev, { [LEDGER]: recordSlicePr(done, 1, PR) as string });
    const forged = await judged(box.dev, {});
    expect(forged.line).toContain('slice 1 of 2');
    expect(forged.line).toContain('the ledger records a task of a later slice, so the whole ticket is judged');
    // the same link with no task of slice 2 recorded does narrow to slice 1's own criteria, so the widening above is what keeps it wide
    writeFiles(box.dev, { [LEDGER]: recordSlicePr(gitRun(box.dev, 'show', `HEAD:${LEDGER}`), 1, PR) as string });
    expect((await judged(box.dev, {})).line).not.toContain('the whole ticket is judged');
  }, 120_000);
});
