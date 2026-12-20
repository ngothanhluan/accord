// `accord gate done` and the CI gate check, with git alone, that the pull request a slice is linked to holds the slice's recorded start, and never refuse on a head they cannot read. The head is the one the link
// names, read from the cached `refs/accord/pull/<N>` or fetched from origin's `refs/pull/<N>/head` by the one bounded reader; a head that descends from the recorded start and differs from it holds the slice. Real git in a
// bare origin and clones; `gh` is intercepted only to count its calls, and gate done must make none.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { recordSlicePr } from '@accord-dev/accord-core';
import { commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';
import { cleanSlices, deleteBranch, freshClone, LEDGER, pullRef, SLICE_2, twoSlices, type TwoSlices } from './helpers/slice-merge.js';

/** Every `gh` call any code under test makes; the fake answers each with a failure, so a call shows twice. */
const gh = vi.hoisted(() => ({ calls: [] as string[][] }));
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFileSync: (file: string, args: string[], opts: unknown) => {
      if (file !== 'gh') return (actual.execFileSync as unknown as (...a: unknown[]) => unknown)(file, args, opts);
      gh.calls.push(args);
      throw new Error('gh must not run: ' + args.join(' '));
    },
  };
});

afterEach(() => {
  cleanSlices();
  gh.calls.length = 0;
});

const PR = 14;
const RENAMED = 'renamed-2';
const CI = { CI: 'true', GITHUB_REF: `refs/pull/${PR}/merge` };

interface Linked extends TwoSlices {
  /** The commit of the pull request line: slice 2's branch tip, which a pull request that holds the slice contains. */
  linkTip: string;
}

/** Slice 2 of ST-9 with `- slice 2 pr #14` committed and pushed, and origin's `refs/pull/14/head` at that commit (`holds`), at a commit sharing no history with the ticket (`unrelated`) or absent (`none`). */
function linkedSlice(pulls: 'holds' | 'unrelated' | 'none'): Linked {
  const box = twoSlices();
  writeFiles(box.dev, { [LEDGER]: recordSlicePr(readFileSync(join(box.dev, LEDGER), 'utf8'), 2, PR) as string });
  const linkTip = commitMsg(box.dev, `accord: ST-9 slice 2 pr #${PR}`);
  gitRun(box.dev, 'push', '-q', 'origin', SLICE_2);
  if (pulls === 'holds') pullRef(box.origin, PR, linkTip);
  if (pulls === 'unrelated') {
    const other = gitRun(box.dev, 'commit-tree', 'HEAD^{tree}', '-m', 'a pull request of another history').trim();
    gitRun(box.dev, 'push', '-q', 'origin', `${other}:refs/pull/${PR}/head`);
  }
  return { ...box, linkTip };
}

/** What CI has: a fresh clone of the pull request's branch, detached, with no local slice branch, no local index and no cached pull request head. */
function ciOf(box: Linked): string {
  gitRun(box.dev, 'push', '-q', 'origin', `${SLICE_2}:${RENAMED}`);
  deleteBranch(box.origin, SLICE_2);
  const ci = freshClone(box.origin, RENAMED);
  gitRun(ci, 'checkout', '-q', '--detach');
  gitRun(ci, 'branch', '-q', '-D', RENAMED);
  expect(gitRun(ci, 'for-each-ref', 'refs/accord').trim(), 'no cached pull request head in CI').toBe('');
  return ci;
}

interface Finding {
  rule: string;
  reason: string;
  level: string;
}
interface Done {
  code: number;
  findings: Finding[];
  unheld: Finding[];
  err: string;
}

/** `gate done ST-9 <flags> --json`: the exit code, the findings (the unheld ones apart) and stderr. */
async function done(dir: string, env: NodeJS.ProcessEnv, ...flags: string[]): Promise<Done> {
  const r = await run(['gate', 'done', 'ST-9', ...flags, '--json'], dir, env);
  expect(r.code, r.err).not.toBe(2);
  const findings = (JSON.parse(r.out) as { findings: Finding[] }).findings;
  return { code: r.code, findings, unheld: findings.filter((f) => f.rule === 'gate.slice-link-unheld'), err: r.err };
}

describe('gate done checks with git that a linked pull request holds its slice', () => {
  it('risk:regression CI with no cache: a linked pull request whose head descends from the recorded start passes the link check, and the head is cached from origin', async () => {
    const box = linkedSlice('holds');
    const ci = ciOf(box);
    const res = await done(ci, CI, '--slice', 'auto');
    expect(res.unheld, JSON.stringify(res.findings)).toEqual([]);
    expect(res.err).not.toContain('not checked');
    expect(gitRun(ci, 'rev-parse', `refs/accord/pull/${PR}`).trim()).toBe(box.linkTip);
    expect(gh.calls).toEqual([]);
  }, 120_000);

  it('risk:regression CI with no cache: a linked pull request whose head does not hold the recorded start is refused with the head, the start and a next step', async () => {
    const box = linkedSlice('unrelated');
    const ci = ciOf(box);
    const res = await done(ci, CI, '--slice', 'auto');
    expect(res.code, JSON.stringify(res.findings)).toBe(1);
    expect(res.unheld).toHaveLength(1);
    const head = gitRun(ci, 'rev-parse', `refs/accord/pull/${PR}`).trim();
    expect(res.unheld[0].level).toBe('error');
    expect(res.unheld[0].reason).toContain('slice 2');
    expect(res.unheld[0].reason).toContain(`#${PR}`);
    expect(res.unheld[0].reason).toContain(head.slice(0, 12));
    expect(res.unheld[0].reason).toContain(box.s1.slice(0, 12));
    expect(res.unheld[0].reason).toContain('next: accord repos status ST-9');
    expect(gh.calls).toEqual([]);
  }, 120_000);

  it('risk:regression gate done makes no gh call in either run', async () => {
    const holding = linkedSlice('holds');
    await done(ciOf(holding), CI, '--slice', 'auto');
    const refusing = linkedSlice('unrelated');
    await done(ciOf(refusing), CI, '--slice', 'auto');
    expect(gh.calls).toEqual([]);
  }, 120_000);
});
