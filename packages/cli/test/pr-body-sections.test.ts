// GitHub #520 and #523: the sections of the pull request body that `accord pr` writes inside its marked block besides the outside list: what the owner accepted from the adversarial lens, the earlier slices a later slice
// touched, and the collapse of the slice text once one pull request carries the stack. Real git in tmp sandboxes; `gh` is never spawned. The running release is mocked as 0.34.0, the cut-off of the block.
import { execSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { earlierSlicesSection, earlierSlicesWarning, ownerAcceptsSection } from '@accord-dev/accord-core';
import { CONFIG } from '../../../test/helpers/lane.js';
import { runNamed } from './helpers/one-branch.js';
import { cleanup, commitAll, commitMsg, gitRun, makeLaneRepo, run, writeFiles } from './helpers/repo.js';
import { claimedRepo, codeCommit, REVIEW, SLICES } from './helpers/review-budget.js';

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

const SLICES3 = [SLICES, '## Slice 3: Polish', 'tasks: 3', 'covers: @ac-1', ''].join('\n');
const DEFAULT = 'refs/remotes/origin/main';
const RULINGS = ['# Ledger', '', '## Rulings', '- Ruling: `src/two.ts` holds slice two — the plan did not foresee it — a second copy', '- Ruling: `src/a.ts` fixed on slice two — the plan did not foresee it — a second copy', ''].join('\n');

/**
 * Two slices of T-1 (a third in the plan): slice 1 on `t/T-1` changes `src/a.ts`, `slice/T-1/2` is cut at its tip and changes `src/two.ts` and, when `touch`, `src/a.ts` again. The ledger holds the Rulings for both
 * files, plus `ledger` lines. The checkout is left on slice 2; the default branch `origin/main` is the base commit.
 */
function stacked(o: { touch: boolean; ledger?: string; slices?: string }): string {
  const repo = claimedRepo('0.34.0', {}, o.slices ?? SLICES3);
  dirs.push(repo);
  gitRun(repo, 'update-ref', DEFAULT, gitRun(repo, 'rev-parse', 'main').trim());
  codeCommit(repo, 'one');
  gitRun(repo, 'switch', '-q', '-c', 'slice/T-1/2');
  writeFiles(repo, { 'src/two.ts': 'export const two = 2;\n', ...(o.touch ? { 'src/a.ts': 'export const a = "fixed in slice two";\n' } : {}), [LEDGER]: RULINGS + (o.ledger ?? '') });
  commitMsg(repo, 'feat: slice two');
  return repo;
}

it('risk:regression a slice that changes a file slice 1 delivered gets Earlier slices touched with the file in a code span and the warning that the change belongs on slice 1 (#523 item 3)', async () => {
  const repo = stacked({ touch: true });
  const r = await run(['pr', 'T-1', '--slice', '2'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  const text = block(repo);
  expect(text).toContain('Earlier slices touched\n\nslice 1 (not seen on the default branch): `src/a.ts`\n');
  expect(text).toContain("A change to a file an earlier slice delivered is a warning only. While slice 1's pull request is open, the change belongs on that slice's branch, merged forward; once it was merged by a squash or a rebase, the change belongs here.");
  // the earlier slices section follows the slice block
  expect(text.indexOf('Slice 2 of 3')).toBeLessThan(text.indexOf('Earlier slices touched'));
}, 300_000);

it('risk:regression an earlier slice already on the default branch is named merged and carries no warning sentence', async () => {
  const repo = stacked({ touch: true });
  gitRun(repo, 'update-ref', DEFAULT, gitRun(repo, 'rev-parse', 't/T-1').trim());
  const r = await run(['pr', 'T-1', '--slice', '2'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  const text = block(repo);
  expect(text).toContain('slice 1 (merged): `src/a.ts`');
  expect(text).not.toContain('is a warning only');
}, 300_000);

it('risk:regression a slice that touches no file of an earlier slice has no Earlier slices touched section', async () => {
  const repo = stacked({ touch: false });
  const r = await run(['pr', 'T-1', '--slice', '2'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(body(repo)).not.toContain('Earlier slices touched');
}, 300_000);

it('risk:regression a ticket claimed before 0.34.0 gets no Earlier slices touched section and no block', async () => {
  const repo = claimedRepo('0.33.1', {}, SLICES3);
  dirs.push(repo);
  gitRun(repo, 'update-ref', DEFAULT, gitRun(repo, 'rev-parse', 'main').trim());
  codeCommit(repo, 'one');
  gitRun(repo, 'switch', '-q', '-c', 'slice/T-1/2');
  writeFiles(repo, { 'src/a.ts': 'export const a = "fixed in slice two";\n' });
  commitMsg(repo, 'feat: slice two');
  const r = await run(['pr', 'T-1', '--slice', '2'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(body(repo)).not.toContain('Earlier slices touched');
  expect(body(repo)).not.toContain('accord:');
}, 300_000);

it('risk:regression earlierSlicesSection says cannot tell for a fact with an error, prints nothing for none, and escapes a file name that holds backticks or markup', () => {
  expect(earlierSlicesSection([])).toEqual([]);
  expect(earlierSlicesSection({ error: 'git has no branch for slice 1 <x> @someone' })).toEqual(['Earlier slices touched', '', '(cannot tell: git has no branch for slice 1 \\<x> `@someone`)']);
  expect(earlierSlicesSection([{ slice: 1, files: ['src/we`ird.ts', 'b.ts'], merged: false }])[2]).toBe('slice 1 (not seen on the default branch): ``src/we`ird.ts``, `b.ts`');
});

const FIRST = 'A change to a file an earlier slice delivered is a warning only.';
const TWO = `${FIRST} While the pull requests of slices 1 and 2 are open, the change belongs on those slices' branches, merged forward; for a slice that was merged by a squash or a rebase, the change belongs here.`;

it('risk:regression the sentence on unseen earlier slices reads for none, one, two and three of them, and the section of two unseen slices ends with it', () => {
  expect(earlierSlicesWarning([])).toBe(FIRST);
  expect(earlierSlicesWarning([1])).toBe(`${FIRST} While slice 1's pull request is open, the change belongs on that slice's branch, merged forward; once it was merged by a squash or a rebase, the change belongs here.`);
  expect(earlierSlicesWarning([1, 2])).toBe(TWO);
  expect(earlierSlicesWarning([1, 2, 3])).toBe(TWO.replace('slices 1 and 2', 'slices 1, 2 and 3'));
  const two = earlierSlicesSection([{ slice: 1, files: ['a.ts'], merged: false }, { slice: 2, files: ['b.ts'], merged: false }]);
  expect(two.slice(2)).toEqual(['slice 1 (not seen on the default branch): `a.ts`', 'slice 2 (not seen on the default branch): `b.ts`', '', TWO]);
});

it('risk:regression slice 1 squash merged on origin with its branch deleted reads not seen on the default branch in the review package and in the pull request body, with the sentence of earlierSlicesWarning in both', async () => {
  const repo = stacked({ touch: true });
  // the squash: one new commit on the default branch with slice 1's content and no tie to its tip; the branch of slice 1 is gone, its pull request head is what origin keeps
  const tip = gitRun(repo, 'rev-parse', 't/T-1').trim();
  const squash = gitRun(repo, '-c', 'user.email=fixture@example.invalid', '-c', 'user.name=fixture', 'commit-tree', `${tip}^{tree}`, '-p', DEFAULT, '-m', 'slice one (#7)').trim();
  gitRun(repo, 'update-ref', DEFAULT, squash);
  gitRun(repo, 'update-ref', 'refs/accord/pull/7', tip);
  gitRun(repo, 'update-ref', '-d', 'refs/heads/t/T-1');
  writeFiles(repo, { [LEDGER]: RULINGS + '\n## Slices\n- slice 1 pr #7\n' });
  commitMsg(repo, 'the pull request of slice 1');
  const pr = await run(['pr', 'T-1', '--slice', '2'], repo);
  expect(pr.code, pr.out + pr.err).toBe(0);
  expect(block(repo)).toContain('slice 1 (not seen on the default branch): `src/a.ts`\n');
  const review = await run(['review-package', 'T-1'], repo);
  expect(review.code, review.out + review.err).toBe(0);
  expect(review.out).toContain('slice 1 (not seen on the default branch): src/a.ts');
  const sentence = earlierSlicesWarning([1]);
  expect(block(repo)).toContain(sentence);
  expect(review.out).toContain(sentence);
  // the tip came from the pull request head, so the list holds what slice 1 delivered and no file counted for want of it
  expect(review.out).not.toContain('cannot be read');
  expect(review.out).not.toContain('src/two.ts — criteria');
}, 300_000);

it('risk:regression the slice pull request of a stack one branch carries drops the Slice n of m block and the title suffix, and the same ticket without the later task keeps both', async () => {
  const repo = stacked({ touch: false, ledger: '\n## Tasks\n- task 3 done abc1234\n' });
  const widened = await run(['pr', 'T-1', '--slice', '2'], repo);
  expect(widened.code, widened.out + widened.err).toBe(0);
  expect(widened.out).toContain('title: T-1: Export\n');
  expect(widened.out).not.toContain('(slice 2 of 3)');
  expect(body(repo)).not.toContain('Slice 2 of 3');
  expect(body(repo).split('\n')[0]).toMatch(/^<!-- accord:begin head=[0-9a-f]{40} -->$/);

  writeFiles(repo, { [LEDGER]: RULINGS });
  commitMsg(repo, 'the later task is not built here');
  const alone = await run(['pr', 'T-1', '--slice', '2'], repo);
  expect(alone.code, alone.out + alone.err).toBe(0);
  expect(alone.out).toContain('title: T-1: Export (slice 2 of 3)\n');
  expect(body(repo)).toContain('Slice 2 of 3');
}, 300_000);

it('risk:regression a slice pull request that carries the stack holds the Accepted by the owner section, and a slice below the last that does not carry it holds none', async () => {
  const repo = stacked({ touch: false, ledger: '\n## Owner decisions\n' + ACCEPT + '\n' });
  writeFiles(repo, { [REVIEW]: reviewOf(FINDING) });
  commitMsg(repo, 'review record');
  const alone = await run(['pr', 'T-1', '--slice', '2'], repo);
  expect(alone.code, alone.out + alone.err).toBe(0);
  expect(body(repo)).not.toContain('Accepted by the owner');
  writeFiles(repo, { [LEDGER]: RULINGS + '\n## Tasks\n- task 3 done abc1234\n\n## Owner decisions\n' + ACCEPT + '\n' });
  commitMsg(repo, 'the later task is built here');
  const stackedRun = await run(['pr', 'T-1', '--slice', '2'], repo);
  expect(stackedRun.code, stackedRun.out + stackedRun.err).toBe(0);
  expect(block(repo)).toContain('- review 3.1 (adversarial): a 5 MB header stalls the queue');
}, 300_000);

// `--depth` is ignored for a path, so the origin is named by a file URL.
it('risk:regression in a shallow clone of one branch the refusal comes to name git fetch --unshallow origin, and that command as printed gets accord pr past it', async () => {
  const repo = claimedRepo('0.34.0');
  const root = mkdtempSync(join(tmpdir(), 'accord-shallow-'));
  dirs.push(repo, root);
  const origin = join(root, 'origin.git');
  gitRun(repo, 'init', '-q', '--bare', '-b', 'main', origin);
  gitRun(repo, 'push', '-q', origin, 'main', 't/T-1');
  const clone = join(root, 'clone');
  gitRun(repo, 'clone', '-q', '--depth', '1', '--branch', 't/T-1', pathToFileURL(origin).href, clone);
  const first = await run(['pr', 'T-1'], clone);
  expect(first.code, first.out + first.err).toBe(2);
  runNamed(first.err, clone);
  const second = await run(['pr', 'T-1'], clone);
  expect(second.code, second.out + second.err).toBe(1);
  const named = second.out.match(/git fetch --unshallow origin/)?.[0];
  expect(named, second.out).toBeDefined();
  expect(second.out).not.toContain('set-branches');
  execSync(named!, { cwd: clone, stdio: 'pipe' });
  const third = await run(['pr', 'T-1'], clone);
  expect(third.code, third.out + third.err).toBe(0);
}, 300_000);
