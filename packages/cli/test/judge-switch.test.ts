// Phase 10 D-11, 10-ac-15, 10-ac-11: `review.judge: off` in accord/config.yml restores the review of before D-11, end to end on real git. With the switch off, `accord round`, `accord brief --fix`
// and `accord gate done` ask for no judge verdict and read no dropped state; on, or absent, the refusal of plan 10-04 holds; the schema refuses any other value. A ticket claimed under 0.23.1 needs
// no verdict either way.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { cleanup, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';
import { must, reviewed, should } from './helpers/review-budget.js';

const WHY = 'the caller trims the input first';
const VERBS = 'a fresh accord-judge checks each new Must or Should before any fix';
const OFF = CONFIG.replace('  mode: outcome\n', '  mode: outcome\n  judge: off\n');
const ON = CONFIG.replace('  mode: outcome\n', '  mode: outcome\n  judge: on\n');

/** The same review record under the working config `config`: the claim commit still pins the release a fixture names. */
function withConfig(claimPin: string, config: string | undefined, lines: string[], o: { unjudged?: boolean } = { unjudged: true }): string {
  const repo = reviewed(claimPin, [{ lines }], o);
  if (config !== undefined) writeFiles(repo, { 'accord/config.yml': config });
  return repo;
}

/** A findings file outside the repository, as a skill writes it, for `accord brief --fix`. */
function findingsFile(): string {
  const file = join(mkdtempSync(join(tmpdir(), 'accord-findings-')), 'findings.md');
  writeFileSync(file, '1. src/a.ts:1 - the comma is not quoted.\n');
  return file;
}

interface Found { rule: string; reason: string }
const doneFindings = async (repo: string): Promise<{ code: number; found: Found[] }> => {
  const r = await run(['gate', 'done', 'T-1', '--json'], repo);
  return { code: r.code, found: (JSON.parse(r.out) as { findings: Found[] }).findings.filter((f) => f.rule === 'gate.review-rounds') };
};

it('risk:regression review.judge off gives today answers: accord round, accord brief --fix and gate done ask for no verdict (10-ac-15, D-11)', async () => {
  const off = withConfig('0.24.0', OFF, [should(1, 'open')]);
  try {
    const round = await run(['round', 'T-1'], off);
    expect(round.err).toBe('');
    expect(round.code).toBe(0);
    expect(round.out).toContain('Round: 2 of 3\n');
    expect(round.out).not.toContain('needs a verdict');
    const brief = await run(['brief', 'T-1', '--fix', findingsFile()], off);
    expect(brief.err).toBe('');
    expect(brief.code).toBe(0);
    expect(brief.out).toContain('## Findings');
    expect((await doneFindings(off)).found).toEqual([]);
  } finally {
    cleanup(off);
  }
}, 180_000);

it('risk:regression review.judge on, and the key absent, keep the refusal of a finding with no verdict at accord round, accord brief --fix and gate done (10-ac-15, D-11)', async () => {
  const on = withConfig('0.24.0', ON, [should(1, 'open')]);
  const absent = withConfig('0.24.0', undefined, [should(1, 'open')]);
  try {
    for (const repo of [on, absent]) {
      const round = await run(['round', 'T-1'], repo);
      expect(round.code).toBe(1);
      expect(round.out).toBe(`refused: 1.1 needs a verdict: ${VERBS}\n`);
      expect(round.out).not.toContain('(D-');
      const brief = await run(['brief', 'T-1', '--fix', findingsFile()], repo);
      expect(brief.code).toBe(2);
      expect(brief.err).toContain(`1.1 needs a verdict: ${VERBS}`);
      const done = await doneFindings(repo);
      expect(done.code).toBe(1);
      expect(done.found.map((f) => f.reason)).toEqual([`1.1 needs a verdict: ${VERBS}`]);
    }
  } finally {
    cleanup(on);
    cleanup(absent);
  }
}, 240_000);

it('risk:regression review.judge off reads no dropped state: a dropped finding is counted open, and its missing place is no refusal (10-ac-15, D-11)', async () => {
  // round 2 repeats the one Should as a dropped finding: closed, the loop goes on; counted, the count did not fall and the loop stops
  const build = (config: string): string => {
    const repo = reviewed('0.24.0', [{ lines: [should(1, 'open', 'judge: holds')] }, { lines: [should(1, `dropped by judge: src/a.ts:99 "${WHY}"`)] }], { unjudged: true });
    writeFiles(repo, { 'accord/config.yml': config });
    return repo;
  };
  const on = build(ON);
  const off = build(OFF);
  try {
    const refused = await run(['round', 'T-1'], on);
    expect(refused.code).toBe(1);
    expect(refused.out.startsWith('refused: 2.1 is dropped by judge: src/a.ts:99, and that place does not exist')).toBe(true);
    const stop = await run(['round', 'T-1'], off);
    expect(stop.err).toBe('');
    expect(stop.code).toBe(1);
    expect(stop.out).not.toContain('does not exist in the working tree');
    expect(stop.out).toContain('the count did not fall');
    expect((await doneFindings(off)).found.map((f) => f.reason).join('\n')).not.toContain('does not exist in the working tree');
  } finally {
    cleanup(on);
    cleanup(off);
  }
}, 240_000);

it('risk:security review.judge off never closes a data-loss finding on a verdict: the dropped one goes to a fix, where on it waits for the owner (10-ac-15, D-11, T-10-53)', async () => {
  const line = must(1, `dropped by judge: src/a.ts:1 "${WHY}"`, 'risk: data-loss');
  const off = withConfig('0.24.0', OFF, [line]);
  const on = withConfig('0.24.0', ON, [line]);
  try {
    const fix = await run(['round', 'T-1'], off);
    expect(fix.err).toBe('');
    expect(fix.code).toBe(0);
    expect(fix.out).toContain('Round: 2 of 3\n');
    const stop = await run(['round', 'T-1'], on);
    expect(stop.code).toBe(1);
    expect(stop.out.startsWith('stop: report to owner\n')).toBe(true);
  } finally {
    cleanup(off);
    cleanup(on);
  }
}, 240_000);

it('risk:regression accord config set review.judge writes on and off and refuses any other value, leaving the file as it was (10-ac-15, D-11)', async () => {
  const repo = makeEmptyRepo();
  try {
    writeFiles(repo, { 'accord/config.yml': CONFIG });
    const file = join(repo, 'accord', 'config.yml');
    const refused = await run(['config', 'set', 'review.judge', 'maybe'], repo);
    expect(refused.code).not.toBe(0);
    expect(readFileSync(file, 'utf8')).toBe(CONFIG);
    const written = await run(['config', 'set', 'review.judge', 'off'], repo);
    expect(written.err).toBe('');
    expect(written.code).toBe(0);
    expect(readFileSync(file, 'utf8')).toMatch(/^ {2}judge: "?off"?$/m);
    expect((await run(['config', 'set', 'review.judge', 'on'], repo)).code).toBe(0);
    expect(readFileSync(file, 'utf8')).toMatch(/^ {2}judge: "?on"?$/m);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a ticket claimed under 0.23.1 answers the same with review.judge on, off or absent: no verdict is asked either way (10-ac-11, D-11)', async () => {
  const repos = [OFF, ON, undefined].map((config) => withConfig('0.23.1', config, [should(1, 'open')]));
  try {
    const answers: string[] = [];
    for (const repo of repos) {
      const round = await run(['round', 'T-1'], repo);
      expect(round.err).toBe('');
      expect(round.code).toBe(0);
      answers.push(round.out);
      const brief = await run(['brief', 'T-1', '--fix', findingsFile()], repo);
      expect(brief.code).toBe(0);
      expect((await doneFindings(repo)).found).toEqual([]);
    }
    expect(answers).toEqual(Array(3).fill('Round: 2 of 5\nCycle: 1\nFix executor model: sonnet\n'));
  } finally {
    for (const repo of repos) cleanup(repo);
  }
}, 360_000);
