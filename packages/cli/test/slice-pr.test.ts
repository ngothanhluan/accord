// Whether a pull request holds a slice's commits, answered on real git: the head must descend from the slice's recorded start and not be that start, and must contain the tip of the slice's branch. A fact git cannot
// give is no fact, and a verdict with none is `unknown`, so a link is never written on a guess. Every folder is a temporary one (helpers/slice-merge.ts: a bare origin and a developer clone with two stacked slices).
import { afterEach, expect, it } from 'vitest';
import { loadSnapshot, recordSlicePr } from '@accord-dev/accord-core';
import { loadFromFs } from '../src/load/fs.js';
import { prHoldsSlice, sliceHolds } from '../src/load/slice-pr.js';
import { commitMsg, gitRun, writeFiles } from './helpers/repo.js';
import { CLAIM, cleanSlices, LEDGER, SLICE_2, twoSlices } from './helpers/slice-merge.js';

afterEach(() => {
  cleanSlices();
});

const holds = (dir: string, head: string, options: { fetch?: boolean; pr?: number } = {}) => sliceHolds(dir, loadSnapshot(loadFromFs(dir)), 'ST-9', 2, head, undefined, options);

it('risk:regression the head of slice 2 itself holds the slice, and so does a head further along that contains it', () => {
  const box = twoSlices();
  expect(holds(box.dev, box.tip).verdict).toBe('holds');
  gitRun(box.dev, 'switch', '-q', '-c', 'ahead');
  writeFiles(box.dev, { 'src/c.ts': 'c\n' });
  const further = commitMsg(box.dev, 'a teammate adds a commit');
  gitRun(box.dev, 'switch', '-q', SLICE_2);
  expect(holds(box.dev, further).verdict).toBe('holds');
  expect(prHoldsSlice(box.dev, loadSnapshot(loadFromFs(box.dev)), 'ST-9', 2, further)).toBe('holds');
});

it('risk:regression a head equal to the recorded start holds none of the slice: not', () => {
  const box = twoSlices();
  const read = holds(box.dev, box.s1);
  expect(read.verdict).toBe('not');
  expect(read.why).toContain('starts at');
});

it("risk:fail-open a sibling ticket's same-named branch in another repository has an unrelated history and is never the slice's pull request", () => {
  const box = twoSlices();
  // the sibling repository's slice/ST-9/2 shares nothing with this one's: a commit on a root of its own
  gitRun(box.dev, 'switch', '-q', '--orphan', 'sibling');
  writeFiles(box.dev, { 'other.txt': 'a sibling repository\n' });
  const sibling = commitMsg(box.dev, 'sibling ticket slice 2');
  gitRun(box.dev, 'switch', '-q', SLICE_2);
  const read = holds(box.dev, sibling);
  expect(read.verdict).toBe('not');
  expect(read.why).toContain('does not descend');
});

it('risk:regression a head that descends from the start but leaves out the slice branch\'s own commits is not holding the slice', () => {
  const box = twoSlices();
  gitRun(box.dev, 'switch', '-q', '-c', 'elsewhere', box.s1);
  writeFiles(box.dev, { 'src/else.ts': 'else\n' });
  const elsewhere = commitMsg(box.dev, 'another branch from the same start');
  gitRun(box.dev, 'switch', '-q', SLICE_2);
  const read = holds(box.dev, elsewhere);
  expect(read.verdict).toBe('not');
  expect(read.why).toContain('tip of slice 2');
});

it('risk:regression the further of this clone\'s branch and origin\'s is the tip the head must contain: an unpushed local commit leaves the pull request short', () => {
  const box = twoSlices();
  writeFiles(box.dev, { 'src/unpushed.ts': 'u\n' });
  commitMsg(box.dev, 'local only');
  // origin still holds `box.tip`, which is an ancestor of the local branch: the local branch is the further one
  expect(holds(box.dev, box.tip).verdict).toBe('not');
});

it('risk:regression no recorded start and no slice branch in this clone is unknown, with the reason in words', () => {
  const box = twoSlices({ start: false });
  const head = box.tip;
  gitRun(box.dev, 'switch', '-q', '--detach', head);
  gitRun(box.dev, 'branch', '-D', SLICE_2);
  gitRun(box.dev, 'update-ref', '-d', `refs/remotes/origin/${SLICE_2}`);
  const read = holds(box.dev, head);
  expect(read).toEqual({ verdict: 'unknown', why: 'no recorded start and no slice branch in this clone' });
  // the claim branch is not slice 2's: it changes nothing
  expect(gitRun(box.dev, 'rev-parse', '--verify', `refs/heads/${CLAIM}`).trim()).toMatch(/^[0-9a-f]{40}$/);
});

it('risk:regression a head the clone does not hold is unknown when fetching is off, and for a head that is no full sha', () => {
  const box = twoSlices();
  const absent = 'e'.repeat(40);
  expect(holds(box.dev, absent, { fetch: false }).verdict).toBe('unknown');
  expect(holds(box.dev, absent, { pr: 5 }).verdict).toBe('unknown');
  expect(holds(box.dev, 'abc1234').verdict).toBe('unknown');
});

it('risk:regression the commits accord made only to record a slice in the ledger are not asked of the pull request: they are made here and pushed later', () => {
  const box = twoSlices({ pr: 5 });
  // accord's own record commits sit on the branch, unpushed: a link line, then a start line for the next slice
  const text = recordSlicePr(undefined, 2, 6) as string;
  writeFiles(box.dev, { [LEDGER]: text });
  commitMsg(box.dev, 'accord: ST-9 slice 2 pr #6');
  writeFiles(box.dev, { [LEDGER]: text + '- slice 3 start ' + box.s1 + '\n' });
  commitMsg(box.dev, 'accord: ST-9 slice 3 start');
  expect(gitRun(box.dev, 'rev-parse', 'HEAD').trim()).not.toBe(box.tip);
  expect(holds(box.dev, box.tip).verdict).toBe('holds');
});

it('risk:regression only accord\'s own ledger-only commits are set aside: the same file under a person\'s subject, or accord\'s subject with another file, is the slice\'s work', () => {
  const personal = twoSlices();
  writeFiles(personal.dev, { [LEDGER]: '# Ledger\n\n## Tasks\n- task 2 done abc1234\n' });
  commitMsg(personal.dev, 'tick task 2 by hand');
  expect(holds(personal.dev, personal.tip).verdict).toBe('not');
  const mixed = twoSlices();
  writeFiles(mixed.dev, { [LEDGER]: '# Ledger\n\n## Tasks\n', 'src/extra.ts': 'x\n' });
  commitMsg(mixed.dev, 'accord: ST-9 slice 2 pr #6');
  expect(holds(mixed.dev, mixed.tip).verdict).toBe('not');
});

const RECORD_2 = 'accord/tickets/ST-9/slices/2.md';

it('risk:regression the commits accord made only to record a slice in a record file are set aside as well: slices/2.md and slices/claim.md, with ledger.md records an earlier build wrote still read', () => {
  const box = twoSlices({ pr: 5 });
  // accord's own record commits sit on the branch, unpushed: a link line in slice 2's record file, a start line in the claim record file, and an older build's line in the ledger
  writeFiles(box.dev, { [RECORD_2]: recordSlicePr(undefined, 2, 6) as string });
  commitMsg(box.dev, 'accord: ST-9 slice 2 pr #6');
  writeFiles(box.dev, { 'accord/tickets/ST-9/slices/claim.md': '## Slices\n- slice 3 start ' + box.s1 + '\n' });
  commitMsg(box.dev, 'accord: ST-9 slice 3 start');
  writeFiles(box.dev, { [LEDGER]: recordSlicePr(undefined, 2, 7) as string });
  commitMsg(box.dev, 'accord: ST-9 slice 2 pr #7');
  expect(gitRun(box.dev, 'rev-parse', 'HEAD').trim()).not.toBe(box.tip);
  expect(holds(box.dev, box.tip).verdict).toBe('holds');
});

it("risk:fail-open a commit under accord's subject is the slice's work when its one file is another ticket's record file, or when it changes this ticket's record file and one more file", () => {
  const other = twoSlices();
  writeFiles(other.dev, { 'accord/tickets/ST-8/slices/2.md': recordSlicePr(undefined, 2, 6) as string });
  commitMsg(other.dev, 'accord: ST-9 slice 2 pr #6');
  expect(holds(other.dev, other.tip).verdict).toBe('not');
  const mixed = twoSlices();
  writeFiles(mixed.dev, { [RECORD_2]: recordSlicePr(undefined, 2, 6) as string, 'src/extra.ts': 'x\n' });
  commitMsg(mixed.dev, 'accord: ST-9 slice 2 pr #6');
  expect(holds(mixed.dev, mixed.tip).verdict).toBe('not');
  // the record file under a person's subject is a person's commit too
  const personal = twoSlices();
  writeFiles(personal.dev, { [RECORD_2]: recordSlicePr(undefined, 2, 6) as string });
  commitMsg(personal.dev, 'tick slice 2 by hand');
  expect(holds(personal.dev, personal.tip).verdict).toBe('not');
});
