// Phase 10.1.1 plan 13 (D-01 to D-21; GitHub #463, #465): the design record states how the pull request review converges, how a ticket's approach is
// held to the design lines, and where an architecture test suite goes; the README rows name the new commands; the release notes name what changes for a
// ticket in flight. The helpers follow design-lenses.test.ts (copied, not imported).
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const design = read('../../../docs/design.md');
const flat = (text: string): string => text.replace(/\s+/g, ' ');
/** The phrases a text lacks, so a failing case names each one. */
const lacks = (text: string, parts: readonly string[]): string[] => parts.filter((p) => !text.includes(p));
/** The paragraph that opens with the bold name, up to the next blank line; empty when there is none. */
const paragraph = (name: string): string => {
  const start = design.indexOf(`**${name}.**`);
  if (start < 0) return '';
  const end = design.indexOf('\n\n', start);
  return design.slice(start, end < 0 ? undefined : end);
};

it('risk:regression the design record describes the converging pull request review (D-01 to D-14)', () => {
  const review = flat(paragraph('Pull request review'));
  expect(review, 'docs/design.md has no **Pull request review.** paragraph').not.toBe('');
  expect(
    lacks(review, [
      'Phase 10.1.1',
      '#463',
      '`intent`',
      '`failure-paths`',
      '`tests`',
      '`docs`',
      '`design`',
      '`Coverage:`',
      '`accord coverage check`',
      '`accord coverage areas`',
      '.accord-reports/_diff/',
      '`## Not exported`',
      '`review.post_floor`',
      '`not judged`',
      'needs a manual check',
      '`headRefOid`',
      '`gh api`',
      '`commit_id`',
      'accord-review: round=',
      '`accord review-rounds`',
      'ADDRESSED',
      'NOT ADDRESSED',
      "the owner's yes",
      'force-push',
      'base: missing',
    ]),
  ).toEqual([]);
  // The one new parity exception of the phase: the proof for the export's `.ignore` covers Claude Code's Grep tool only.
  expect(design.match(/Parity exception \(Phase 10\.1\.1\)/g) ?? []).toHaveLength(1);
  const sentence = flat(design.slice(design.indexOf('Parity exception (Phase 10.1.1)')));
  expect(sentence.slice(0, sentence.indexOf('. ', 40) + 1)).toContain('`.ignore`');
  expect(sentence.slice(0, sentence.indexOf('. ', 40) + 1)).toContain("Claude Code's Grep tool");
  // The agents table row says the foreign reviewer reads the exported head.
  const row = flat(design.split('\n').find((l) => l.startsWith('| accord-foreign-reviewer')) ?? '');
  expect(lacks(row, ['exported head'])).toEqual([]);
});

it('risk:regression the design record describes design first, the smell lens and the lens listing (D-15 to D-18, D-20)', () => {
  const first = flat(paragraph('Design first'));
  expect(first, 'docs/design.md has no **Design first.** paragraph').not.toBe('');
  expect(
    lacks(first, [
      '#465',
      '`- Layers and ports:`',
      '`- Follows:`',
      '`- New pattern:`',
      '`gate.approach-design-missing`',
      '`strictness.levels`',
      'lanes M and P',
      '0.29.0',
      'named principle',
    ]),
  ).toEqual([]);
  const lenses = flat(paragraph('Lenses'));
  expect(lacks(lenses, ['`smell`', '`SMELL_LENS_FROM`', '`accord config areas`', '`Lens: smell ran`'])).toEqual([]);
  expect(lenses.match(/Parity exception/g) ?? []).toHaveLength(1);
});

it('risk:regression the design record names tests.architecture and repos.<name>.architecture as the place for layer rules (D-19)', () => {
  const arch = flat(paragraph('Architecture tests'));
  expect(arch, 'docs/design.md has no **Architecture tests.** paragraph').not.toBe('');
  expect(
    lacks(arch, [
      '`tests.architecture`',
      '`repos.<name>.architecture`',
      '`Architecture command:`',
      '`accord brief`',
      '`tests.full`',
      'after `tests.full`',
      'every repository that has one',
      'fails verify',
      "never read from the other repository's accord folder",
    ]),
  ).toEqual([]);
});
