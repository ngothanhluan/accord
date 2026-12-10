// GitHub #523 (item 2), second half: the round-1 package of each slice of a sliced lane M, L or P ticket asks "is this slice safe to merge and switch on alone?", `accord record round` copies the answer line,
// and `accord gate done` refuses the round `accord round` refuses while it has no answer. A ticket with no slices, or claimed before SLICE_CHECKS_FROM (0.34.0, mocked below as the running release), is
// asked nothing. Real git in temporary sandboxes.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, commitMsg, gitRun, run } from './helpers/repo.js';
import { claimedRepo, codeCommit, REVIEW, reviewText, SLICES } from './helpers/review-budget.js';

vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.34.0' } };
});

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});
const claimed = (pin: string, slices: string): string => {
  const repo = claimedRepo(pin, {}, slices);
  dirs.push(repo);
  return repo;
};

const YES = 'Safe alone: yes — slice 1 adds the writer and nothing calls it yet';
const NO = 'Safe alone: no — the flag defaults on';
const HEADING = '## Safe alone';
const RULE = 'gate.safe-alone-missing';

/** The text of `## Safe alone` up to the next `## ` heading; undefined when the package has none. */
const section = (out: string): string | undefined => {
  const at = out.indexOf(HEADING);
  if (at < 0) return undefined;
  const next = out.indexOf('\n## ', at + 1);
  return out.slice(at, next < 0 ? undefined : next).trimEnd();
};

interface Found {
  rule: string;
  level: string;
  file?: string;
  line?: number;
  reason: string;
}
async function doneFindings(repo: string, ...flags: string[]): Promise<Found[]> {
  const r = await run(['gate', 'done', 'T-1', ...flags, '--json'], repo);
  return (JSON.parse(r.out).findings as Found[]).filter((f) => f.rule === RULE);
}

/** Slice 1 on the claim branch with its round 1 recorded (`lines` of the round) and committed; the checkout stays on the claim branch. Returns the repository. */
function sliceOneRecorded(pin: string, lines: string[]): string {
  const repo = claimed(pin, SLICES);
  const head = codeCommit(repo, 'one');
  writeFileSync(join(repo, REVIEW), reviewText([{ lines, head }], '', true));
  commitMsg(repo, 'T-1 review of slice 1');
  return repo;
}

/** The two slices' rounds: slice 1's round 1 (carrying `first`), then `slice/T-1/2` cut from its tip with one code commit, and slice 2's round (carrying `second`) when given. The checkout is on slice/T-1/2. */
function sliceTwo(first: string[], second?: string[]): string {
  const repo = sliceOneRecorded('0.34.0', first);
  const one = readFileSync(join(repo, REVIEW), 'utf8');
  const headOne = /head ([0-9a-f]{7,40})/.exec(one)?.[1] as string;
  gitRun(repo, 'switch', '-q', '-c', 'slice/T-1/2');
  const headTwo = codeCommit(repo, 'two');
  if (second !== undefined) {
    writeFileSync(join(repo, REVIEW), reviewText([{ lines: first, head: headOne }, { lines: second, head: headTwo }], '', true));
    commitMsg(repo, 'T-1 review of slice 2');
  }
  return repo;
}

it('risk:regression the round-1 package of slice 1 on the claim branch, and of slice 2 once slice 1 is recorded, asks Safe alone; the package after a round of slice 2 does not (#523 item 2)', async () => {
  const repo = claimed('0.34.0', SLICES);
  codeCommit(repo, 'one');
  const one = await run(['review-package', 'T-1'], repo);
  expect(one.code, one.out + one.err).toBe(0);
  const first = section(one.out);
  expect(first, one.out).toBeDefined();
  expect(first).toContain('slice 1 of 2');
  expect(first).toContain('Safe alone: yes — <reason>');
  expect(first).toContain('Safe alone: no — <reason>');
  expect(first).toContain('A no is also a Must');
  expect(first).toContain('no feature flag');

  const two = sliceTwo(['No findings', YES]);
  const second = await run(['review-package', 'T-1'], two);
  expect(second.code, second.out + second.err).toBe(0);
  expect(section(second.out), second.out).toContain('slice 2 of 2');
  expect(section(second.out)).toContain('the slices before it');

  const done = sliceTwo(['No findings', YES], ['No findings', YES]);
  codeCommit(done, 'fix');
  const later = await run(['review-package', 'T-1'], done);
  expect(later.code, later.out + later.err).toBe(0);
  expect(section(later.out)).toBeUndefined();
  dirs.push(two, done);
}, 300_000);

it('risk:regression accord record round --append writes the Safe alone line of the reply into the round, verbatim, on a sliced ticket (#523 item 2)', async () => {
  const repo = claimed('0.34.0', SLICES);
  codeCommit(repo, 'one');
  writeFileSync(join(repo, 'reply.md'), 'No findings\n');
  const made = await run(['record', 'round', 'T-1', 'reply.md'], repo);
  expect(made.code, made.out + made.err).toBe(0);
  writeFileSync(join(repo, 'reply.md'), `No findings\n${YES}\n`);
  const appended = await run(['record', 'round', 'T-1', 'reply.md', '--append'], repo);
  expect(appended, appended.out + appended.err).toMatchObject({ code: 0, err: '' });
  const text = readFileSync(join(repo, REVIEW), 'utf8');
  expect(text.split('\n')).toContain(YES);
  expect(text.split('Safe alone:').length - 1).toBe(1);
}, 300_000);

it('risk:regression accord gate done refuses round 1 of slice 1 with no Safe alone line as gate.safe-alone-missing, naming both line forms, and passes it with the line (#523 item 2)', async () => {
  const bare = sliceOneRecorded('0.34.0', ['No findings']);
  const found = await doneFindings(bare, '--slice', '1');
  expect(found).toHaveLength(1);
  expect(found[0].level).toBe('error');
  expect(found[0].file).toBe(REVIEW);
  expect(found[0].reason).toContain('Safe alone: yes — <reason>');
  expect(found[0].reason).toContain('Safe alone: no — <reason>');
  // accord round refuses the same round
  const round = await run(['round', 'T-1'], bare);
  expect(round.out).toContain('Safe alone: yes — <reason>');

  const answered = sliceOneRecorded('0.34.0', ['No findings', YES]);
  expect(await doneFindings(answered, '--slice', '1')).toEqual([]);

  const no = sliceOneRecorded('0.34.0', ['No findings', NO]);
  const noFound = await doneFindings(no, '--slice', '1');
  expect(noFound).toHaveLength(1);
  expect(noFound[0].reason).toContain('a no is a Must');
}, 300_000);

it('risk:regression accord gate done reads slice 2 on round 1 of slice 2, not on slice 1\'s round (#523 item 2)', async () => {
  // slice 1's round carries no line (nothing asks a round of an earlier slice), slice 2's round 1 carries none either: that one is refused
  const bare = sliceTwo(['No findings', YES], ['No findings']);
  const found = await doneFindings(bare, '--slice', '2');
  expect(found).toHaveLength(1);
  expect(found[0].reason).toContain('round 2 of cycle 1');
  const answered = sliceTwo(['No findings'], ['No findings', YES]);
  expect(await doneFindings(answered, '--slice', '2')).toEqual([]);
  dirs.push(bare, answered);
}, 300_000);

it('risk:compat an unsliced lane M ticket and a ticket claimed at 0.33.1 print no Safe alone section and gate done has no such finding (#523 item 2)', async () => {
  const unsliced = claimed('0.34.0', '');
  const head = codeCommit(unsliced, 'one');
  const pkg = await run(['review-package', 'T-1'], unsliced);
  expect(pkg.code, pkg.out + pkg.err).toBe(0);
  expect(section(pkg.out)).toBeUndefined();
  writeFileSync(join(unsliced, REVIEW), reviewText([{ lines: ['No findings'], head }], '', true));
  commitMsg(unsliced, 'T-1 review');
  expect(await doneFindings(unsliced)).toEqual([]);

  const older = sliceOneRecorded('0.33.1', ['No findings']);
  const olderPkg = await run(['review-package', 'T-1'], claimed('0.33.1', SLICES));
  expect(olderPkg.code, olderPkg.out + olderPkg.err).toBe(0);
  expect(section(olderPkg.out)).toBeUndefined();
  expect(await doneFindings(older, '--slice', '1')).toEqual([]);
}, 300_000);
