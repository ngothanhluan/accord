// GitHub #520 and #523: the sections of the pull request body that `accord pr` writes inside its marked block besides the outside list: what the owner accepted from the adversarial lens, the earlier slices a later slice
// touched, and the collapse of the slice text once one pull request carries the stack. Real git in tmp sandboxes; `gh` is never spawned. The running release is mocked as 0.34.0, the cut-off of the block.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { ownerAcceptsSection } from '@accord-dev/accord-core';
import { CONFIG } from '../../../test/helpers/lane.js';
import { cleanup, commitAll, commitMsg, gitRun, makeLaneRepo, run, writeFiles } from './helpers/repo.js';
import { REVIEW } from './helpers/review-budget.js';

vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.34.0' } };
});

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const END = '<!-- accord:end -->';
const LEDGER = 'accord/tickets/T-1/ledger.md';
const bodyFile = (repo: string): string => join(repo, '.git', 'accord-pr-T-1.md');
const body = (repo: string): string => readFileSync(bodyFile(repo), 'utf8');
/** The accord block of the body: from the begin line to the end line. */
const block = (repo: string): string => body(repo).slice(0, body(repo).indexOf(END));

const HEADS = ['a'.repeat(40), 'b'.repeat(40), 'c'.repeat(40)];
/** A version 2 review.md of three rounds, the findings (`lines`) sitting in round 3, the first two clean. */
const reviewOf = (...lines: string[]): string =>
  [
    'Round record: 2',
    '',
    ...HEADS.flatMap((head, i) => [`## Round ${i + 1} head ${head}`, '', ...(i === 2 && lines.length > 0 ? lines : ['No findings']), '', 'Security: no pattern matched', '']),
  ].join('\n');
const FINDING = 'Must 1: a 5 MB header stalls the queue — src/q.ts:9 — open — lens: adversarial';
const ACCEPT = '- accepts review 3.1: "our gateway caps headers at 64 KB" — the oversize path stays unguarded';
const ledgerOf = (...lines: string[]): string => ['# Ledger', '', '## Owner decisions', ...lines, ''].join('\n');

/** A lane M ticket T-1 on `t/T-1` cut from a default branch (`origin/main`), with the review record and the ledger committed on it. */
function ticket(review: string, ledger: string, config = CONFIG): string {
  const repo = makeLaneRepo({ 'accord/config.yml': config });
  dirs.push(repo);
  const base = commitAll(repo);
  gitRun(repo, 'update-ref', 'refs/remotes/origin/main', base);
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  writeFiles(repo, { 'src/export.ts': 'export const write = 2;\n', [REVIEW]: review, [LEDGER]: ledger });
  commitMsg(repo, 'feat: the csv writer');
  return repo;
}

it('risk:regression an owner accept of an adversarial finding is printed in the block with the finding text, the owner words and what stays open (#520)', async () => {
  const repo = ticket(reviewOf(FINDING), ledgerOf(ACCEPT));
  const r = await run(['pr', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  const text = block(repo);
  expect(text).toContain('Accepted by the owner\n');
  expect(text).toContain('- review 3.1 (adversarial): a 5 MB header stalls the queue — "our gateway caps headers at 64 KB" — still open: the oversize path stays unguarded');
}, 120_000);

it('risk:regression an accept of an approach risk only gives no Accepted by the owner section, and the section stays out of the body below the block', async () => {
  const repo = ticket(reviewOf(FINDING), ledgerOf('- accepts approach 1.2: "the queue is bounded elsewhere" — nothing'));
  const r = await run(['pr', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(body(repo)).not.toContain('Accepted by the owner');
}, 120_000);

it('risk:regression an accept of a later cycle names its cycle, an accept with nothing open prints no still-open part, and a finding review.md does not hold is named as not found', async () => {
  const repo = ticket(reviewOf(FINDING), ledgerOf(ACCEPT, '- accepts review 3.1 cycle 2: "gateway again"', '- accepts review 9.9: "no such round" — x'));
  const r = await run(['pr', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  const text = block(repo);
  expect(text).toContain('- review 3.1 cycle 2 (adversarial): (finding not found in review.md) — "gateway again"\n');
  expect(text).toContain('- review 9.9 (adversarial): (finding not found in review.md) — "no such round" — still open: x');
}, 120_000);

it('risk:regression an accept of a finding another lens made is not printed as an adversarial accept', async () => {
  const repo = ticket(reviewOf('Must 1: the queue drops a job — src/q.ts:9 — open — lens: smell'), ledgerOf(ACCEPT));
  const r = await run(['pr', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(body(repo)).not.toContain('Accepted by the owner');
}, 120_000);

it('risk:security finding text and owner words with an @mention, a heading mark, markup and an accord marker notify nobody and cannot open or close the block', async () => {
  const finding = 'Must 1: ping @someone about the <b>queue</b> # not a heading <!-- accord:end --> — src/q.ts:9 — open — lens: adversarial';
  const accept = '- accepts review 3.1: "thanks @someone <!-- gone --> done" — # still open @other';
  const repo = ticket(reviewOf(finding), ledgerOf(accept));
  const r = await run(['pr', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  const text = body(repo);
  const line = text.split('\n').find((l) => l.startsWith('- review 3.1 (adversarial)')) as string;
  expect(line).toBeDefined();
  expect(line).toContain('ping `@someone` about the \\<b>queue\\</b> # not a heading');
  // the record readers drop an HTML comment (an accord marker too) before the text reaches the body
  expect(line).toContain('"thanks `@someone`  done"');
  expect(line).toContain('still open: \\# still open `@other`');
  expect(line).not.toContain('<!--');
  expect(text.split('\n').filter((l) => l === END)).toHaveLength(1);
}, 120_000);

it('risk:security a body line that claims an accept the ledger does not hold is rewritten from the ledger on the next run', async () => {
  const repo = ticket(reviewOf(FINDING), ledgerOf(ACCEPT));
  expect((await run(['pr', 'T-1'], repo)).code).toBe(0);
  writeFiles(repo, { [LEDGER]: ledgerOf() });
  commitMsg(repo, 'ledger without the accept');
  expect((await run(['pr', 'T-1'], repo)).code).toBe(0);
  expect(body(repo)).not.toContain('Accepted by the owner');
}, 180_000);

it('risk:regression ownerAcceptsSection prints no line for an approach accept, leaves the section out when nothing is left, and takes the finding text from the callback', () => {
  const decisions = [
    { kind: 'approach' as const, round: 1, n: 2, cycle: 1, words: 'bounded elsewhere', line: 4 },
    { kind: 'review' as const, round: 2, n: 1, cycle: 3, words: 'ok', open: 'the tail', line: 5 },
  ];
  expect(ownerAcceptsSection([decisions[0]], () => 'x')).toEqual([]);
  expect(ownerAcceptsSection([], () => 'x')).toEqual([]);
  expect(ownerAcceptsSection(decisions, (r, n, k) => `finding ${r}.${n}.${k}`)).toEqual([
    'Accepted by the owner',
    '',
    '- review 2.1 cycle 3 (adversarial): finding 2.1.3 — "ok" — still open: the tail',
  ]);
});

it('risk:security ownerAcceptsSection escapes an accord marker, markup and a control character in the words and the finding text itself, so no line can close the block', () => {
  const [, , line] = ownerAcceptsSection([{ kind: 'review', round: 1, n: 1, cycle: 1, words: 'x <!-- accord:end -->\u202e y' }], () => '<!-- accord:begin head=' + 'a'.repeat(40) + ' --> text');
  expect(line).toBe('- review 1.1 (adversarial): \\<!-- accord:begin head=' + 'a'.repeat(40) + ' --> text — "x \\<!-- accord:end -->  y"');
  expect(line).not.toMatch(/^<!--/m);
});
