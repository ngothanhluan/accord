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

const WHOLE = '1. Should — intent — the export drops the header — src/a.ts:1\n   rests on: ac-1\n   kind: intent:unmet\n';
const OF_DB = '1. Should — db — a query is built from a string — src/a.ts:1\n   rests on: ac-1\n';

/** A reply of `accord record round`: its text and the flags after the file. */
type Call = [string, ...string[]];

/** The replies on one ticket, recorded in order on one code commit. Returns the sandbox, its review.md written. */
async function recorded(claimPin: string, lens: string, ...calls: Call[]): Promise<string> {
  const repo = claimedRepo(claimPin, { 'accord/lenses/db.md': lens });
  dirs.push(repo);
  codeCommit(repo, 'one');
  for (const [reply, ...flags] of calls) {
    writeFileSync(join(repo, 'reply.md'), reply);
    const r = await run(['record', 'round', 'T-1', 'reply.md', ...flags], repo);
    expect(r, r.out + r.err).toMatchObject({ code: 0, err: '' });
  }
  return repo;
}

/** By default a plain round for the whole review, then the db lens's findings added to it. Returns review.md. */
async function twoReplies(claimPin: string): Promise<string> {
  const repo = await recorded(claimPin, DB, [WHOLE, '--lens', 'both'], [OF_DB, '--lens', 'db', '--append']);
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

it('risk:security a doubled dash in a reply added after a warn lens reply adds no lens mark, so its Must is not listed as a warn finding', async () => {
  const lensReply = '1. Should — db — the write has no transaction — src/a.ts:1\n   rests on: ac-1\n';
  const builtIn = '1. Must — intent — the second write is lost on error — src/a.ts:1\n   test: no test covers it — — lens: db\n   kind: quality:data-loss\n';
  // the lens covers the changed src/a.ts, so round 1's package prints it beside the built-in smell lens, which answers last
  const warn = DB.replace('src/db/', 'src/').replace('on_finding: block', 'on_finding: warn');
  const repo = await recorded(LENS_SECTION_FROM, warn, [lensReply, '--lens', 'db'], [builtIn, '--append'], ['No findings\n', '--lens', 'smell', '--append']);
  for (const ref of ['1.1', '1.2']) {
    const judged = await run(['record', 'mark', 'T-1', ref, 'judge', 'holds'], repo);
    expect(judged, judged.out + judged.err).toMatchObject({ code: 0, err: '' });
  }
  const line = readFileSync(join(repo, REVIEW), 'utf8').split('\n').find((l) => l.startsWith('Must 2:'));
  const next = await run(['round', 'T-1'], repo);
  expect(next.out, `${line}\n${next.out}${next.err}`).toMatch(/^warn: 1\.1 lens db/m);
  expect(next.out, `${line}\n${next.out}`).not.toMatch(/^warn: 1\.2/m);
}, 300_000);
