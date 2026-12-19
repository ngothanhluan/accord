// `accord record round --lens <name>` writes the `### Lens <name>` heading above the findings of that lens's reply, for a ticket claimed at or after LENS_SECTION_FROM, and writes no heading for a ticket claimed
// before it. Real git in temporary sandboxes; the CLI runs as the cut-off release (0.37.0, mocked below), so a ticket claimed at 0.37.0 reads the heading rule and one claimed at 0.36.1 keeps the old record form.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { LENS_SECTION_FROM } from '@accord-dev/accord-core';
import { cleanup, run } from './helpers/repo.js';
import { claimedRepo, codeCommit, REVIEW } from './helpers/review-budget.js';

vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.37.0' } };
});

const DB = '---\npaths: [src/db/]\non_finding: block\n---\n\n- Every query uses parameters.\n';
const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

it('risk:regression the cut-off of the heading rule is 0.37.0, so a moved cut-off fails here first (RVT-05)', () => {
  expect(LENS_SECTION_FROM).toBe('0.37.0');
});

/** Two replies on one ticket: a plain round for the whole review, then the db lens's findings added to it. Returns review.md. */
async function twoReplies(claimPin: string): Promise<string> {
  const repo = claimedRepo(claimPin, { 'accord/lenses/db.md': DB });
  dirs.push(repo);
  codeCommit(repo, 'one');
  writeFileSync(join(repo, 'reply.md'), '1. Should — intent — the export drops the header — src/a.ts:1\n   rests on: ac-1\n   kind: intent:unmet\n');
  const first = await run(['record', 'round', 'T-1', 'reply.md', '--lens', 'both'], repo);
  expect(first, first.out + first.err).toMatchObject({ code: 0, err: '' });
  writeFileSync(join(repo, 'reply.md'), '1. Should — db — a query is built from a string — src/a.ts:1\n   rests on: ac-1\n');
  const db = await run(['record', 'round', 'T-1', 'reply.md', '--lens', 'db', '--append'], repo);
  expect(db, db.out + db.err).toMatchObject({ code: 0, err: '' });
  return readFileSync(join(repo, REVIEW), 'utf8');
}

it('risk:regression for a ticket claimed at the cut-off the db lens reply is written under ### Lens db, and the whole-review reply under no heading (RVT-05)', async () => {
  const rows = (await twoReplies(LENS_SECTION_FROM)).split('\n');
  const at = rows.indexOf('### Lens db');
  expect(at, rows.join('\n')).toBeGreaterThan(0);
  expect(rows[at - 1]).toMatch(/^Should 1: the export drops the header/);
  expect(rows[at + 1]).toMatch(/^Should 2: a query is built from a string — src\/a\.ts:1 — open — .*lens: db$/);
  expect(rows.filter((l) => l.startsWith('### '))).toEqual(['### Lens db']);
}, 300_000);

it('risk:regression for a ticket claimed at 0.36.1 the same two calls write no ### Lens line and the lens mark as before (RVT-05)', async () => {
  const text = await twoReplies('0.36.1');
  expect(text).not.toContain('### ');
  expect(text).toMatch(/^Should 2: a query is built from a string — src\/a\.ts:1 — open — .*lens: db$/m);
}, 300_000);
