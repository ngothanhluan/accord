// GitHub #520: the built-in `adversarial` lens. The final review package of a lane M, L or P ticket claimed at or after ADVERSARIAL_LENS_FROM (0.34.0, mocked below as the running release) prints
// `### Lens adversarial (built in)` under `## Team lenses`, once per ticket; its own package holds the Intent, the criteria, the stat and the diff and nothing of the builder's framing; `accord round` and
// `accord gate done` refuse the final round until it records `Lens: adversarial ran`. Real git in temporary sandboxes.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { ADVERSARIAL_LENS, SMELL_LENS } from '@accord-dev/accord-core';
import { LANE_BODY, laneTicket } from '../../../test/helpers/lane.js';
import { cleanup, run } from './helpers/repo.js';
import { finalReviewRepo, FRAMING_RULING, FRAMING_SUBJECT } from './helpers/review-budget.js';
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

const SMELL_BLOCK = `### Lens smell (built in)\non_finding: block; on every lane M, L or P ticket; dispatch accord-reviewer with lens smell and the checklist below\n\n${SMELL_LENS.body.trim()}`;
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
