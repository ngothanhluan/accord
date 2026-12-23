// gate.fix-file-unexplained on a sliced ticket: what slice 2 was built with, after its recorded start, is not the fix of slice 1's last review round. Real git: slice 1 on the claim branch, slice 2 on `slice/T-1/2`, each
// with a file of its own. A file changed before the start, or after a round of slice 2, is still asked for, and so is slice 2's code while no start is recorded or no round of
// slice 2 has read it.
import { afterEach, expect, it } from 'vitest';
import { claimedRepo, codeCommit, REVIEW, reviewText, SLICES } from './helpers/review-budget.js';
import { cleanup, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';

const START = 'accord/tickets/T-1/slices/2.md';
const repos: string[] = [];
afterEach(() => {
  for (const repo of repos.splice(0)) cleanup(repo);
});

interface Box { repo: string; one: string; two: string }
interface Opts { lateFix?: boolean; start?: boolean; fixTwo?: boolean; roundTwo?: boolean }

/** Slice 1 (`src/a.ts`) reviewed clean, slice 2 cut from it and built in `src/b.ts`, reviewed clean unless `roundTwo` is false. */
function sliced(o: Opts = {}): Box {
  const repo = claimedRepo('0.29.0', {}, SLICES);
  repos.push(repo);
  const code = (file: string): string => {
    writeFiles(repo, { [file]: 'export const x = 1;\n' });
    return commitMsg(repo, `code ${file}`);
  };
  const one = codeCommit(repo, 'slice 1');
  writeFiles(repo, { [REVIEW]: reviewText([{ head: one, lines: [] }], '\nverdict: converged\n', true) });
  commitMsg(repo, 'T-1 review of slice 1');
  if (o.lateFix === true) code('src/late.ts');
  const start = gitRun(repo, 'rev-parse', 'HEAD').trim();
  gitRun(repo, 'switch', '-q', '-c', 'slice/T-1/2');
  if (o.start !== false) {
    writeFiles(repo, { [START]: `## Slices\n- slice 2 start ${start}\n` });
    commitMsg(repo, 'T-1 slice 2 start');
  }
  const two = code('src/b.ts');
  if (o.roundTwo !== false) {
    writeFiles(repo, { [REVIEW]: reviewText([{ head: one, lines: [] }, { head: two, lines: [] }], '\nverdict: converged\n', true) });
    commitMsg(repo, 'T-1 review of slice 2');
  }
  if (o.fixTwo === true) code('src/c.ts');
  return { repo, one, two };
}

interface Found { rule: string; level: string; reason: string }
async function found(repo: string, ...flags: string[]): Promise<Found[]> {
  const r = await run(['gate', 'done', 'T-1', ...flags, '--json'], repo);
  expect(r.code === 2, r.err).toBe(false);
  return (JSON.parse(r.out) as { findings: Found[] }).findings;
}
const asked = async (repo: string, ...flags: string[]): Promise<string[]> => (await found(repo, ...flags)).filter((f) => f.rule === 'gate.fix-file-unexplained').map((f) => f.reason.split(' ')[0]).sort();

it.each([['--slice 2', ['--slice', '2']], ['--slice 1', ['--slice', '1']], ['no flag', []]])("risk:regression slice 2's own code asks for no Ruling, with %s", async (_what, flags) => {
  const { repo } = sliced();
  expect(await asked(repo, ...flags)).toEqual([]);
}, 180_000);

it("risk:regression a file changed after slice 1's last round and before slice 2's start is still asked for, and so is one changed after slice 2's round", async () => {
  const { repo } = sliced({ lateFix: true, fixTwo: true });
  expect(await asked(repo, '--slice', '2')).toEqual(['src/c.ts', 'src/late.ts']);
}, 180_000);

it('risk:regression with no recorded start nobody can say which slice the code is of, and it is still asked for', async () => {
  const { repo } = sliced({ start: false });
  expect(await asked(repo, '--slice', '2')).toEqual(['src/b.ts']);
}, 180_000);

it('risk:regression slice 2 with no review round of its own is still refused: no round has read its code', async () => {
  const { repo } = sliced({ roundTwo: false });
  expect(await asked(repo, '--slice', '2')).toEqual(['src/b.ts']);
}, 180_000);

/** Slice 2 opened and built, then slice 1 fixed on its own branch (`src/fix.ts`; a second round of slice 1 read the fix when `reviewed`) and merged into slice 2, a round of slice 2 on the merge, slice 1's branch deleted. */
function fixedAfterStart(reviewed: boolean): string {
  const { repo, one } = sliced({ roundTwo: false });
  gitRun(repo, 'switch', '-q', 't/T-1');
  writeFiles(repo, { 'src/fix.ts': 'export const x = 1;\n' });
  const fix = commitMsg(repo, 'fix slice 1');
  gitRun(repo, 'switch', '-q', 'slice/T-1/2');
  gitRun(repo, 'merge', '-q', '--no-ff', '-m', 'Bring in the slice 1 fix', 't/T-1');
  const merged = gitRun(repo, 'rev-parse', 'HEAD').trim();
  writeFiles(repo, { [REVIEW]: reviewText([one, ...(reviewed ? [fix] : []), merged].map((head) => ({ head, lines: [] })), '\nverdict: converged\n', true) });
  commitMsg(repo, 'T-1 review of slice 2');
  gitRun(repo, 'update-ref', '-d', 'refs/heads/t/T-1');
  return repo;
}

it.each([['no round of slice 1 read', false], ['a round of slice 1 read', true]])("risk:regression a slice 1 fix made after slice 2 began, which %s, is asked for and slice 2's own code is not, with slice 1's branch gone", async (_what, reviewed) => {
  expect(await asked(fixedAfterStart(reviewed), '--slice', '2')).toEqual(['src/fix.ts']);
}, 180_000);

it("risk:regression after a round of a slice in another repository, the code of this repository's first slice, built on the claim branch, asks for no Ruling, and its own later fix does", async () => {
  const repo = claimedRepo('0.29.0', {}, SLICES.replace('## Slice 1: Writer', '## Slice 1: Writer\nrepo: tools'));
  repos.push(repo);
  const planned = gitRun(repo, 'rev-parse', 'HEAD').trim();
  const code = (file: string): string => {
    writeFiles(repo, { [file]: 'export const x = 1;\n' });
    return commitMsg(repo, `code ${file}`);
  };
  const two = code('src/b.ts');
  const fix = code('src/c.ts');
  writeFiles(repo, { [REVIEW]: reviewText([planned, two, fix].map((head) => ({ head, lines: [] })), '\nverdict: converged\n', true) });
  commitMsg(repo, 'T-1 review');
  expect(await asked(repo)).toEqual(['src/c.ts']);
}, 180_000);
