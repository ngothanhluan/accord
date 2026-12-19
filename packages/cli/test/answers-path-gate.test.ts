// `accord gate done` refuses an owner-check block whose `Answers: <path>` lies inside the repository, for a ticket claimed at or after the cut-off release (0.37.0, mocked below); a path in the operating
// system's temporary folder passes, and so does a ticket claimed before the cut-off. The answers file is never opened: only its path is judged. Real git in a temporary sandbox.
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { LANE_BODY, laneTicket, pinned } from '../../../test/helpers/lane.js';
import { answersPathInside } from '../src/load/answers-facts.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.37.0' } };
});

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const BODY = LANE_BODY.replace('@ac-1 @test:export#writes-csv', '@ac-1 @ui');
const slashed = (p: string): string => p.replace(/\\/g, '/');

/** A ui: true ticket T-1 on its branch, with an owner-check pass block that records `answers`. `claimPin` adds a `claim: T-1` commit made under that pin (the working tree then holds the running version's pin). */
function sandbox(answers: (repo: string) => string, claimPin?: string): string {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  gitRun(repo, 'config', 'user.name', 'an');
  gitRun(repo, 'config', 'commit.gpgsign', 'false');
  writeFiles(repo, {
    'accord/config.yml': pinned(claimPin ?? '0.37.0') + 'ui:\n  screenshots: "npm run shots -- {dir}"\n',
    'accord/tickets/T-1.md': laneTicket('T-1', { body: BODY }).replace('ui: false', 'ui: true'),
    'src/export.ts': 'export const write = 1;\n',
  });
  const sha = commitMsg(repo, 'base').slice(0, 12);
  gitRun(repo, 'branch', '-M', 'main');
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  if (claimPin !== undefined) {
    commitMsg(repo, 'claim: T-1', undefined, true);
    writeFiles(repo, { 'accord/config.yml': pinned('0.37.0') + 'ui:\n  screenshots: "npm run shots -- {dir}"\n' });
  }
  const block = [
    '---', 'ticket: "T-1"', `commit: "${sha}"`, 'reviewed_on: "2026-11-28"', '---', '',
    '## @ac-1 export writes a csv', '', 'Result: pass', 'Tier: owner check', 'Owner: "looks right"', 'Evidence: src/export.ts', `Answers: ${answers(repo)}`, '',
  ];
  writeFiles(repo, { 'accord/tickets/T-1/verification.md': block.join('\n'), 'answers.txt': 'the owner said SECRET-WORDS\n' });
  return repo;
}

interface Found { rule: string; level: string; file?: string; line?: number; reason: string }
async function answersFindings(repo: string): Promise<{ code: number; out: string; found: Found[] }> {
  const r = await run(['gate', 'done', 'T-1', '--json'], repo);
  return { code: r.code, out: r.out, found: (JSON.parse(r.out).findings as Found[]).filter((f) => f.rule === 'gate.owner-answers-inside') };
}

it('risk:data-loss gate done refuses an answers path inside the repository, naming the scenario, the path and the temporary folder, without printing the file (D-13)', async () => {
  const repo = sandbox((r) => slashed(join(r, 'answers.txt')));
  const refused = await answersFindings(repo);
  expect(refused.code).toBe(1);
  expect(refused.found).toHaveLength(1);
  expect(refused.found[0]).toMatchObject({ level: 'error', file: 'accord/tickets/T-1/verification.md', line: 13 });
  expect(refused.found[0].reason).toContain('"@ac-1"');
  expect(refused.found[0].reason).toContain('answers.txt');
  expect(refused.found[0].reason).toContain(slashed(tmpdir()));
  expect(refused.out).not.toContain('SECRET-WORDS');
}, 180_000);

it('risk:data-loss a relative answers path is inside the repository too, and the file need not exist (D-13)', async () => {
  const refused = await answersFindings(sandbox(() => 'notes/answers-T-1.txt'));
  expect(refused.code).toBe(1);
  expect(refused.found).toHaveLength(1);
  expect(refused.found[0].reason).toContain('notes/answers-T-1.txt');
}, 180_000);

it('risk:regression an answers path in the temporary folder passes, and so does an inside path on a ticket claimed before the cut-off (D-13)', async () => {
  const outside = await answersFindings(sandbox(() => slashed(join(tmpdir(), 'accord-answers-T-1.txt'))));
  expect(outside.found).toEqual([]);
  const older = await answersFindings(sandbox(() => 'answers.txt', '0.36.0'));
  expect(older.found).toEqual([]);
}, 180_000);

it('risk:regression a path that only another place can resolve, or that climbs out of the repository, is never judged inside (D-13)', () => {
  const repo = sandbox(() => 'answers.txt');
  for (const outside of ['../answers.txt', '~/answers.txt', '$TMPDIR/answers.txt', '%TEMP%/answers.txt', join(tmpdir(), 'accord-answers-T-1.txt')]) expect(answersPathInside(repo, outside), outside).toBe(false);
  for (const inside of ['answers.txt', './notes/../answers.txt', join(repo, 'a', 'b.txt')]) expect(answersPathInside(repo, inside), inside).toBe(true);
});
