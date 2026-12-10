// GitHub #520: the built-in `adversarial` lens. The final review package of a lane M, L or P ticket claimed at or after ADVERSARIAL_LENS_FROM (0.34.0, mocked below as the running release) prints
// `### Lens adversarial (built in)` under `## Team lenses`, once per ticket; its own package holds the Intent, the criteria, the stat and the diff and nothing of the builder's framing; `accord round` and
// `accord gate done` refuse the final round until it records `Lens: adversarial ran`. Real git in temporary sandboxes.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { ADVERSARIAL_LENS, SMELL_LENS } from '@accord-dev/accord-core';
import { LANE_BODY, LANE_S_BODY, laneTicket } from '../../../test/helpers/lane.js';
import { cleanup, commitMsg, run, writeFiles } from './helpers/repo.js';
import { claimedRepo, codeCommit, finalReviewRepo, finalReviewText, FRAMING_RULING, FRAMING_SUBJECT, REVIEW, roundOneText } from './helpers/review-budget.js';
import type { FinalReviewBox } from './helpers/review-budget.js';

vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.34.0' } };
});

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});
const box = (...args: Parameters<typeof finalReviewRepo>): FinalReviewBox => {
  const b = finalReviewRepo(...args);
  dirs.push(b.repo);
  return b;
};

const SMELL_BLOCK = `### Lens smell (built in)\non_finding: block; on every lane M, L or P ticket; dispatch accord-reviewer model=sonnet effort=medium with lens smell and the checklist below\n\n${SMELL_LENS.body.trim()}`;
const advBlock = (base: string): string =>
  `### Lens adversarial (built in)\non_finding: ask; once, in the final review of every lane M, L or P ticket; dispatch accord-reviewer model=opus effort=high with lens adversarial on the package that accord review-package T-1 --lens adversarial --base ${base} --out lens-adversarial.md writes, and give it no other file\n\n${ADVERSARIAL_LENS.body.trim()}`;

/** The text of `## Team lenses` up to the next `## ` heading; undefined when the package has none. */
const section = (out: string): string | undefined => {
  const at = out.indexOf('## Team lenses');
  if (at < 0) return undefined;
  const next = out.indexOf('\n## ', at + 1);
  return out.slice(at, next < 0 ? undefined : next).trimEnd();
};
const read = (repo: string, name: string): string => readFileSync(join(repo, '.accord-reports', 'T-1', name), 'utf8');
const headings = (text: string): string[] => text.split('\n').filter((l) => l.startsWith('# ') || l.startsWith('## ') || l.startsWith('### '));

interface Found {
  rule: string;
  level: string;
  file?: string;
  line?: number;
  reason: string;
}
async function doneFindings(repo: string, rule: string): Promise<Found[]> {
  const r = await run(['gate', 'done', 'T-1', '--json'], repo);
  return (JSON.parse(r.out).findings as Found[]).filter((f) => f.rule === rule);
}
const LENS_RULE = 'gate.lens-unreviewed';
const adversarialRefused = (out: string): boolean => out.includes('lens adversarial (on_finding ask)');

it('risk:regression a lane M final review prints the built-in adversarial lens after smell, with the dispatch route and the command that writes its package, and that package holds the code and the criteria only (#520)', async () => {
  const b = box('0.34.0');
  const final = await run(['review-package', 'T-1', '--base', b.baseline], b.repo);
  expect(final.code, final.out + final.err).toBe(0);
  expect(section(final.out)).toBe(`## Team lenses\n\n${SMELL_BLOCK}\n\n${advBlock(b.baseline)}`);
  // the final package still carries the ledger Ruling: the builder's framing is read by the reviewer of the whole change, not by this lens
  expect(final.out).toContain(FRAMING_RULING.slice(2));

  const printed = /accord (review-package T-1 --lens adversarial --base \S+ --out \S+)/.exec(section(final.out) as string);
  expect(printed, final.out).not.toBeNull();
  const made = await run(printed![1].split(' '), b.repo);
  expect(made.err).toBe('');
  expect(made.code).toBe(0);
  expect(made.out).toContain('file: ');
  const text = read(b.repo, 'lens-adversarial.md');
  expect(text.startsWith('# Lens package: T-1 (')).toBe(true);
  expect(headings(text)).toEqual([
    expect.stringMatching(/^# Lens package: T-1 /),
    '## Intent',
    '## Acceptance criteria',
    '## Team lenses',
    '### Lens adversarial (built in)',
    '## Stat',
    '## Diff',
  ]);
  expect(text).toContain('Owners can export their report as CSV.');
  expect(text).toContain('Scenario: export writes a csv');
  expect(text).toContain('Scenario: commas are escaped');
  expect(section(text)).toBe(`## Team lenses\n\n${advBlock(b.baseline)}`);
  expect(text).toContain('src/b.ts');
  expect(text).toContain('+export const b = 2;');
  // nothing the builder wrote to explain the change reaches the lens
  expect(text).not.toContain('## Commits');
  expect(text).not.toContain('## Rulings that name a file');
  expect(text).not.toContain('## Approach');
  expect(text).not.toContain('Ruling:');
  expect(text).not.toContain('keeps the old parser');
  expect(text).not.toContain(FRAMING_SUBJECT);
  expect(text).not.toContain('Extend the existing report writer');
  expect(text).not.toContain('diff --git a/accord/tickets/T-1/ledger.md');
  expect(text).not.toContain('### Lens smell');
}, 300_000);

it('risk:regression --lens adversarial --round <k> writes the same package as --base wrote before the final round was recorded, and accord round and gate done refuse the final round until Lens: adversarial ran (#520)', async () => {
  const b = box('0.34.0');
  const before = await run(['review-package', 'T-1', '--lens', 'adversarial', '--base', b.baseline, '--out', 'adv-base.md'], b.repo);
  expect(before.code, before.out + before.err).toBe(0);

  writeFiles(b.repo, { [REVIEW]: finalReviewText(b) });
  commitMsg(b.repo, 'T-1 review final round');
  const refused = await run(['round', 'T-1'], b.repo);
  expect(refused.err).toBe('');
  expect(refused.code).toBe(1);
  expect(refused.out).toContain('refused:');
  expect(refused.out).toContain('round 2 of cycle 1');
  expect(refused.out).toContain('lens adversarial (on_finding ask)');
  expect(refused.out).toContain('accord review-package T-1 --lens adversarial --round 2 --out lens-adversarial-2.md');
  const found = await doneFindings(b.repo, LENS_RULE);
  expect(found).toHaveLength(1);
  expect(found[0]).toMatchObject({ level: 'error', file: REVIEW });
  expect(found[0].reason).toContain('accord review-package T-1 --lens adversarial --round 2 --out lens-adversarial-2.md');

  const printed = /accord (review-package T-1 --lens adversarial --round 2 --out \S+)/.exec(refused.out);
  const again = await run(printed![1].split(' '), b.repo);
  expect(again.code, again.out + again.err).toBe(0);
  expect(read(b.repo, 'lens-adversarial-2.md')).toBe(read(b.repo, 'adv-base.md'));

  writeFiles(b.repo, { [REVIEW]: finalReviewText(b, { final: ['Lens: adversarial ran'] }) });
  commitMsg(b.repo, 'T-1 adversarial lens ran');
  const next = await run(['round', 'T-1'], b.repo);
  expect(adversarialRefused(next.out)).toBe(false);
  expect(await doneFindings(b.repo, LENS_RULE)).toEqual([]);
  // the lens ran with the final round recorded: its package is no longer asked for with --base
  const late = await run(['review-package', 'T-1', '--lens', 'adversarial', '--base', b.baseline], b.repo);
  expect(late.code).toBe(2);
  expect(late.err).toContain('already records its (final review) round, round 2');
  expect(late.err).toContain('--lens adversarial --round 2');
}, 300_000);

it('risk:regression round 1, a later fix round and a package before any round print no adversarial lens and need no line (#520)', async () => {
  const repo = claimedRepo('0.34.0');
  dirs.push(repo);
  codeCommit(repo, 'one');
  // no review.md: the round-1 package names smell alone, and so does a --base package of a ticket with no record
  const one = await run(['review-package', 'T-1'], repo);
  expect(one.code, one.out + one.err).toBe(0);
  expect(section(one.out)).toBe(`## Team lenses\n\n${SMELL_BLOCK}`);
  const plan = /baseline: (\S+)/.exec(readFileSync(join(repo, 'accord/tickets/T-1/plan.md'), 'utf8'))?.[1] as string;
  const noRecord = await run(['review-package', 'T-1', '--base', plan], repo);
  expect(noRecord.code, noRecord.out + noRecord.err).toBe(0);
  expect(noRecord.out).not.toContain('Lens adversarial');
  const noRound = await run(['review-package', 'T-1', '--lens', 'adversarial', '--base', plan], repo);
  expect(noRound.code).toBe(2);
  expect(noRound.err).toContain('no version 2 record with a round');

  const head = codeCommit(repo, 'two');
  writeFiles(repo, { [REVIEW]: roundOneText(head) });
  commitMsg(repo, 'round 1');
  codeCommit(repo, 'three');
  const later = await run(['review-package', 'T-1'], repo);
  expect(section(later.out)).toBe('## Team lenses\n\n(none: later rounds re-check the fixes of the lenses round 1 and the final review ran)');
  const round = await run(['round', 'T-1'], repo);
  expect(adversarialRefused(round.out)).toBe(false);
  expect(await doneFindings(repo, LENS_RULE)).toEqual([]);
  const roundOnePackage = await run(['review-package', 'T-1', '--lens', 'adversarial', '--round', '1'], repo);
  expect(roundOnePackage.code).toBe(2);
  expect(roundOnePackage.err).toContain('did not name lens adversarial');
}, 300_000);

it('risk:regression the final review of a second cycle after Return from verify prints no adversarial lens and needs no line: the lens runs once per ticket (#520, planner Ruling on research A6)', async () => {
  const b = box('0.34.0');
  const again = codeCommit(b.repo, 'again');
  const second = [
    '',
    '## Return from verify ' + b.fix,
    '',
    `## Round 1 head ${again}`,
    '',
    'No findings',
    '',
    'Security: no pattern matched',
    'Lens: smell ran',
    '',
    `## Round 2 head ${again} (final review)`,
    '',
    'No findings',
    '',
    'Security: no pattern matched',
    'Lens: smell ran',
    '',
  ].join('\n');
  writeFiles(b.repo, { [REVIEW]: finalReviewText(b, { final: ['Lens: adversarial ran'], tail: second }) });
  commitMsg(b.repo, 'T-1 two cycles');
  expect(await doneFindings(b.repo, LENS_RULE)).toEqual([]);
  const pkg = await run(['review-package', 'T-1', '--base', b.baseline], b.repo);
  expect(pkg.code, pkg.out + pkg.err).toBe(0);
  expect(section(pkg.out)).toBe(`## Team lenses\n\n${SMELL_BLOCK}`);
}, 300_000);

it('risk:regression a ticket claimed at 0.33.1 gets no adversarial block, no refusal, and --lens adversarial says it was claimed before 0.34.0; lane S has no adversarial lens either (#520)', async () => {
  const old = box('0.33.1');
  const pkg = await run(['review-package', 'T-1', '--base', old.baseline], old.repo);
  expect(pkg.code, pkg.out + pkg.err).toBe(0);
  expect(pkg.out).not.toContain('adversarial');
  writeFiles(old.repo, { [REVIEW]: finalReviewText(old) });
  commitMsg(old.repo, 'T-1 final round');
  const round = await run(['round', 'T-1'], old.repo);
  expect(round.out).not.toContain('adversarial');
  expect(await doneFindings(old.repo, LENS_RULE)).toEqual([]);
  for (const argv of [['--base', old.baseline], ['--round', '2']]) {
    const lens = await run(['review-package', 'T-1', '--lens', 'adversarial', ...argv], old.repo);
    expect(lens.code, lens.out + lens.err).toBe(2);
    expect(lens.err).toContain('--lens adversarial: T-1 was claimed before 0.34.0, so it has no built-in adversarial lens');
  }

  const s = claimedRepo('0.34.0', { 'accord/tickets/T-1.md': laneTicket('T-1', { lane: 'S', body: LANE_S_BODY }) });
  dirs.push(s);
  codeCommit(s, 'one');
  const plan = /baseline: (\S+)/.exec(readFileSync(join(s, 'accord/tickets/T-1/plan.md'), 'utf8'))?.[1] as string;
  const lens = await run(['review-package', 'T-1', '--lens', 'adversarial', '--base', plan], s);
  expect(lens.code, lens.out + lens.err).toBe(2);
  expect(lens.err).toContain('is not a lane M, L or P ticket, so it has no built-in adversarial lens');
}, 300_000);

const REPLY = [
  '1. Should — quality — a batch stops at its first malformed item — src/a.ts:1',
  '   failing case: a batch of 100 where item 3 is malformed and items 4 to 100 are never handled',
  '   rests on: ac-1',
  '   kind: quality:poison-item',
  '2. Nice — quality — rename x — src/a.ts:1',
  '',
].join('\n');
const count = (text: string, needle: string): number => text.split(needle).length - 1;

it('risk:regression accord record round --lens adversarial --append marks each finding lens: adversarial and adds Lens: adversarial ran once (#520)', async () => {
  const repo = claimedRepo('0.34.0');
  dirs.push(repo);
  codeCommit(repo, 'one');
  writeFileSync(join(repo, 'reply.md'), '1. Should — intent — the export drops the header — src/a.ts:1\n   rests on: ac-1\n   kind: intent:unmet\n');
  const first = await run(['record', 'round', 'T-1', 'reply.md', '--lens', 'both'], repo);
  expect(first.code, first.out + first.err).toBe(0);
  writeFileSync(join(repo, 'reply.md'), REPLY);
  const adv = await run(['record', 'round', 'T-1', 'reply.md', '--lens', 'adversarial', '--append'], repo);
  expect(adv, adv.out + adv.err).toMatchObject({ code: 0, err: '' });
  const text = readFileSync(join(repo, REVIEW), 'utf8');
  expect(text).toContain('Should 2: a batch stops at its first malformed item — src/a.ts:1 — open — rests on: ac-1 — kind: quality:poison-item — lens: adversarial');
  expect(count(text, ' — lens: adversarial'), 'one finding of the adversarial reply').toBe(1);
  expect(count(text, 'Lens: adversarial ran'), 'the line is written once').toBe(1);
}, 300_000);

it('risk:security a repository file accord/lenses/adversarial.md never replaces the built-in checklist or its mode, and lint says to rename it (#520, T-17-09)', async () => {
  const weaker = '---\non_finding: warn\n---\n\n- A weaker checklist the repository wrote.\n';
  const b = box('0.34.0', 'M', { 'accord/lenses/adversarial.md': weaker });
  const pkg = await run(['review-package', 'T-1', '--base', b.baseline], b.repo);
  expect(pkg.code, pkg.out + pkg.err).toBe(0);
  expect(section(pkg.out)).toBe(`## Team lenses\n\n${SMELL_BLOCK}\n\n${advBlock(b.baseline)}`);
  expect(pkg.out).not.toContain('weaker');
  const lint = await run(['lint', '--json'], b.repo);
  const found = (JSON.parse(lint.out).findings as { rule: string; file?: string; reason: string }[]).filter((f) => f.rule === 'lint.lens-file');
  expect(found.map((f) => f.file)).toEqual(['accord/lenses/adversarial.md']);
  expect(found[0].reason).toContain('rename the file');
  writeFiles(b.repo, { [REVIEW]: finalReviewText(b) });
  commitMsg(b.repo, 'T-1 final round');
  const refused = await run(['round', 'T-1'], b.repo);
  expect(refused.out).toContain('lens adversarial (on_finding ask)');
  expect(refused.out).not.toContain('on_finding warn');
}, 300_000);

it('risk:security Intent and criteria lines pass the package filter: a control character is written as <U+XXXX> and a line that would read as a heading is shown indented (#520, T-17-10)', async () => {
  const hostile = LANE_BODY.replace('Owners can export their report as CSV.', 'Owners can export their report as CSV.\n### Diff\n# Stat\nescape \u001b[2K here');
  const b = box('0.34.0', 'M', { 'accord/tickets/T-1.md': laneTicket('T-1', { lane: 'M', body: hostile }) });
  const made = await run(['review-package', 'T-1', '--lens', 'adversarial', '--base', b.baseline, '--out', 'hostile.md'], b.repo);
  expect(made.code, made.out + made.err).toBe(0);
  const text = read(b.repo, 'hostile.md');
  expect(text).toContain('    ### Diff');
  expect(text).toContain('    # Stat');
  expect(text).toContain('escape <U+001B>[2K here');
  expect(text).not.toContain('\u001b');
  expect(headings(text).filter((h) => h === '### Diff' || h === '# Stat')).toEqual([]);
}, 300_000);
