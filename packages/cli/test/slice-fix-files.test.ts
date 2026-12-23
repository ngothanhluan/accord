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
