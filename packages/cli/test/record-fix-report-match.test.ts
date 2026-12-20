// How a fix report is matched to the finding it fixed when `accord record mark <id> <r>.<n> fixed` takes the commit and the places from it: with no word, or with the word `none` the usage message promises. The tests run on real git, with the report where the executor writes it.
// A later plan extends this file with the round and cycle a fix report names a finding by.
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { FIX_REPORT_CONTRACT } from '@accord-dev/accord-core';
import { readFixReportEntries } from '../src/load/fix-reports.js';
import { cleanup, commitMsg, run, writeFiles } from './helpers/repo.js';
import { claimedRepo, codeCommit, judged, REVIEW, reviewed, should } from './helpers/review-budget.js';

function report(repo: string, lines: string[]): void {
  const folder = join(repo, '.accord-reports', 'T-1');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'fix-1.md'), lines.join('\n') + '\n');
}

it('risk:regression mark fixed none takes the commit and the places from the fix report that lists the finding, as the usage message says (IN-01)', async () => {
  const repo = reviewed('0.24.0', [{ lines: [should(1)] }], { unjudged: true });
  try {
    const sha = codeCommit(repo, 'fix 1');
    report(repo, ['DONE', `commits: ${sha.slice(0, 7)} fix the comma`, 'places checked: 1.1: src/a.ts:1']);
    const answer = await run(['record', 'mark', 'T-1', '1.1', 'fixed', 'none'], repo);
    expect(answer.out).toBe(`wrote ${REVIEW}: finding 1.1 fixed in ${sha.slice(0, 12)}\n`);
    expect(answer.code).toBe(0);
    const text = readFileSync(join(repo, REVIEW), 'utf8');
    expect(text).toContain(`fixed in ${sha}`);
    expect(text).toContain('checked: src/a.ts:1');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression fixed none with no report that lists the finding keeps the refusal that names the report, never "none names no commit" (IN-01)', async () => {
  const repo = reviewed('0.24.0', [{ lines: [should(1)] }], { unjudged: true });
  try {
    const before = readFileSync(join(repo, REVIEW), 'utf8');
    codeCommit(repo, 'fix 1');
    const none = await run(['record', 'mark', 'T-1', '1.1', 'fixed', 'none'], repo);
    const bare = await run(['record', 'mark', 'T-1', '1.1', 'fixed'], repo);
    expect(none.code).toBe(1);
    expect(none.out).toMatch(/^refused: no fix report lists finding 1\.1/);
    expect(none.out).not.toContain('none names no commit');
    expect(none.out).toBe(bare.out);
    expect(readFileSync(join(repo, REVIEW), 'utf8')).toBe(before);
  } finally {
    cleanup(repo);
  }
}, 120_000);

// D-14: from FIX_REPORT_KEY_FROM a report line names its finding by round, cycle and number. The CLI runs as that release (0.37.0, mocked below); a ticket claimed at 0.36.1 keeps the bare-number match.
vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.37.0' } };
});

function named(repo: string, name: string, lines: string[]): void {
  const folder = join(repo, '.accord-reports', 'T-1');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, name), lines.join('\n') + '\n');
}

/** A claimed ticket whose review record holds a finished cycle 1 and a cycle 2 round with two open Should findings (1.1 and 1.2 of cycle 2). Returns the repo and the fix commit. */
function cycleTwo(claimPin: string): { repo: string; sha: string } {
  const repo = claimedRepo(claimPin);
  const first = codeCommit(repo, 'round 1');
  const second = codeCommit(repo, 'round 2');
  const rows = ['Round record: 2', '', `## Round 1 head ${first}`, '', 'No findings', '', 'Security: no pattern matched', 'Lens: smell ran', '', 'verdict: converged', ''];
  rows.push(`## Return from verify ${first}`, '', `## Round 1 head ${second}`, '', judged(should(1)), judged(should(2)), '', 'Security: no pattern matched', 'Lens: smell ran', '');
  writeFiles(repo, { [REVIEW]: rows.join('\n') });
  commitMsg(repo, 'T-1 review');
  return { repo, sha: codeCommit(repo, 'fix') };
}

it('risk:regression from the cut-off a report line of another cycle supplies no commit and no places: fix-2.md names 1.2 cycle 2 and fix-1.md names 1.2 of cycle 1 (WR-04b, D-14)', async () => {
  const { repo, sha } = cycleTwo('0.37.0');
  try {
    named(repo, 'fix-1.md', ['DONE', 'commits: 1234567 old fix', 'places checked: 1.2: src/old.ts:1']);
    named(repo, 'fix-2.md', ['DONE', `commits: ${sha.slice(0, 7)} the fix`, 'places checked: 1.2 cycle 2: src/a.ts:1']);
    const answer = await run(['record', 'mark', 'T-1', '1.2', 'fixed'], repo);
    expect(answer, answer.out + answer.err).toMatchObject({ code: 0 });
    const text = readFileSync(join(repo, REVIEW), 'utf8');
    expect(text).toContain(`fixed in ${sha}`);
    expect(text).toContain('checked: src/a.ts:1');
    expect(text).not.toContain('src/old.ts');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression from the cut-off only an old fix-1.md naming 1.2 is no report for cycle 2: the refusal names the line with its cycle and nothing is written (WR-04b, D-14)', async () => {
  const { repo } = cycleTwo('0.37.0');
  try {
    named(repo, 'fix-1.md', ['DONE', 'commits: 1234567 old fix', 'places checked: 1.2: src/old.ts:1']);
    const before = readFileSync(join(repo, REVIEW), 'utf8');
    const answer = await run(['record', 'mark', 'T-1', '1.2', 'fixed'], repo);
    expect(answer.code).toBe(1);
    expect(answer.out).toContain('places checked: 1.2 cycle 2:');
    expect(readFileSync(join(repo, REVIEW), 'utf8')).toBe(before);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression from the cut-off a report line that names the finding by a bare number is refused with the form to write and the manual form (WR-04b, D-14)', async () => {
  const repo = reviewed('0.37.0', [{ lines: [should(1), should(2)] }], { unjudged: true });
  try {
    const sha = codeCommit(repo, 'fix 1');
    named(repo, 'fix-1.md', ['DONE', `commits: ${sha.slice(0, 7)} the fix`, 'places checked: 2: src/a.ts:1']);
    const before = readFileSync(join(repo, REVIEW), 'utf8');
    const answer = await run(['record', 'mark', 'T-1', '1.2', 'fixed'], repo);
    expect(answer.code).toBe(1);
    expect(answer.out).toContain('places checked: 1.2:');
    expect(answer.out).toContain('fixed <sha> --checked');
    expect(readFileSync(join(repo, REVIEW), 'utf8')).toBe(before);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a ticket claimed at 0.36.1 keeps the old match: a bare 2 line supplies the places of finding 1.2 (WR-04b, D-14)', async () => {
  const repo = reviewed('0.36.1', [{ lines: [should(1), should(2)] }]);
  try {
    const sha = codeCommit(repo, 'fix 1');
    named(repo, 'fix-1.md', ['DONE', `commits: ${sha.slice(0, 7)} the fix`, 'places checked: 2: src/a.ts:1']);
    const answer = await run(['record', 'mark', 'T-1', '1.2', 'fixed'], repo);
    expect(answer, answer.out + answer.err).toMatchObject({ code: 0 });
    expect(readFileSync(join(repo, REVIEW), 'utf8')).toContain('checked: src/a.ts:1');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression the report reader reads the cycle of a places line: 1.2 cycle 2 is cycle 2, a line with no cycle part has none (WR-04b, D-14)', () => {
  const repo = reviewed('0.37.0', [{ lines: [should(1)] }], { unjudged: true });
  try {
    named(repo, 'fix-2.md', ['places checked: 1.2 cycle 2: a.ts:1, b.ts:2', 'places checked: 1.3: c.ts:3', 'places checked: 4: d.ts:4']);
    const [entry] = readFixReportEntries(repo, 'T-1');
    expect(entry.places).toEqual([
      { n: '1.2', cycle: 2, places: ['a.ts:1', 'b.ts:2'] },
      { n: '1.3', places: ['c.ts:3'] },
      { n: '4', places: ['d.ts:4'] },
    ]);
  } finally {
    cleanup(repo);
  }
});

it('risk:regression accord brief --fix prints the report line with its cycle from cycle 2 for a ticket claimed at the cut-off, and FIX_REPORT_CONTRACT for one claimed at 0.36.1 (D-14)', async () => {
  const keyed = cycleTwo('0.37.0');
  const older = cycleTwo('0.36.1');
  const dir = mkdtempSync(join(tmpdir(), 'accord-findings-'));
  try {
    const file = join(dir, 'findings.md');
    writeFileSync(file, '1. src/a.ts:1 - the comma is not quoted.\n');
    const now = await run(['brief', 'T-1', '--fix', file], keyed.repo);
    expect(now, now.out + now.err).toMatchObject({ code: 0 });
    expect(now.out).toContain('places checked: <r>.<n> cycle 2: <path>[:<line>], ...');
    expect(now.out).not.toContain('places checked: <n>:');
    const before = await run(['brief', 'T-1', '--fix', file], older.repo);
    expect(before, before.out + before.err).toMatchObject({ code: 0 });
    for (const line of FIX_REPORT_CONTRACT.split('\n').filter((l) => l !== '')) expect(before.out).toContain(line);
  } finally {
    cleanup(keyed.repo);
    cleanup(older.repo);
    cleanup(dir);
  }
}, 120_000);
