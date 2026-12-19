// How a fix report is matched to the finding it fixed when `accord record mark <id> <r>.<n> fixed` takes the commit and the places from it: with no word, or with the word `none` the usage message promises. The tests run on real git, with the report where the executor writes it.
// A later plan extends this file with the round and cycle a fix report names a finding by.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { cleanup, run } from './helpers/repo.js';
import { codeCommit, REVIEW, reviewed, should } from './helpers/review-budget.js';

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
