// Phase 10.1.1 plan 13 (D-01 to D-21; GitHub #463, #465): the design record states how the pull request review converges, how a ticket's approach is
// held to the design lines, and where an architecture test suite goes; the README rows name the new commands; the release notes name what changes for a
// ticket in flight. The helpers follow design-lenses.test.ts (copied, not imported).
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const design = read('../../../docs/design.md');
const readme = read('../../../README.md');
const cliReadme = read('../../cli/README.md');
const releases = read('../../../CHANGELOG.md');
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
/** The table row of a README that opens with the given command text; empty when there is none. */
const row = (command: string, text: string = readme): string => text.split('\n').find((l) => l.startsWith(`| \`${command}`)) ?? '';
/** The section of CHANGELOG.md that holds this phase: `## 0.29.0 — <date>` once released, `## Unreleased` before; up to the next `## ` heading; empty when there is none. */
const unreleased = (): string => {
  let start = releases.indexOf('\n## 0.29.0 — ');
  if (start < 0) start = releases.indexOf('\n## Unreleased');
  if (start < 0) return '';
  const end = releases.indexOf('\n## ', start + 1);
  return releases.slice(start, end < 0 ? undefined : end);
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
      '`accord pr review`',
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
  const agentRow = flat(design.split('\n').find((l) => l.startsWith('| accord-foreign-reviewer')) ?? '');
  expect(lacks(agentRow, ['exported head'])).toEqual([]);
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
      'after `tests.full`',
      'every repository that has one',
      'fails verify',
      "never read from the other repository's accord folder",
    ]),
  ).toEqual([]);
});

it('risk:regression the README rows name the review commands, their options and their exit codes (D-03, D-05, D-12)', () => {
  const check = flat(row('accord coverage check '));
  expect(check, 'README.md has no accord coverage check row').not.toBe('');
  expect(lacks(check, ['--package <file>', '--area <prefix>', 'exit 1', '`Coverage:`'])).toEqual([]);
  const areas = flat(row('accord coverage areas '));
  expect(areas, 'README.md has no accord coverage areas row').not.toBe('');
  expect(lacks(areas, ['--package <file>', 'exit 1', 'about 1500'])).toEqual([]);
  const rounds = flat(row('accord review-rounds '));
  expect(rounds, 'README.md has no accord review-rounds row').not.toBe('');
  expect(lacks(rounds, ['--head <ref>', '--out <file>', '`round:`', '`base:', '`nothing new:`', '`ask:`', '`marker:`', 'exit 2'])).toEqual([]);
  const pkg = flat(row('accord diff-package '));
  expect(
    lacks(pkg, ['`## Lenses`', '`## Coverage`', '`## Exempt from coverage`', '`## Not exported`', 'head-<12 hex>', '--out <file>']),
  ).toEqual([]);
  const skill = flat(row('/accord-review-pr '));
  expect(lacks(skill, ['five lenses', '`review.post_floor`', 'closing round', '`accord pr review`', '`review.post`'])).toEqual([]);
  // The package page is generated from the root README, so it holds the same rows.
  for (const command of ['accord coverage check ', 'accord coverage areas ', 'accord review-rounds ']) {
    expect(row(command, cliReadme), command).not.toBe('');
  }
});

it('risk:regression the unreleased notes say what changes for a ticket in flight and a repository pinned to 0.28.1 (D-01 to D-21, T-10.1.1-34)', () => {
  const notes = flat(unreleased());
  expect(notes, 'CHANGELOG.md has no ## 0.29.0 or ## Unreleased section').not.toBe('');
  expect(
    lacks(notes, [
      // plan 01's line, kept
      '`gate.approach-design-missing`',
      // the converging review, at once after the upgrade
      '`/accord-review-pr`',
      '`accord upgrade`',
      '`skills sync`',
      // the diff-package sections and the export
      '`## Lenses`',
      '`## Coverage`',
      '`--out`',
      '`.accord-reports/`',
      'linters, test runners and indexers',
      // the new commands and keys
      '`accord coverage`',
      '`accord review-rounds`',
      '`review.post_floor`',
      '`tests.architecture`',
      '`repos.<name>.architecture`',
      '`Architecture command:`',
      // the smell lens and its lint consequence
      '`smell`',
      'claimed at 0.29.0 or later',
      '`accord/lenses/smell.md`',
      '`lint.lens-file`',
      // listing, onboarding, agents and the posted marker
      '`accord config areas`',
      'onboarding',
      'planner',
      'critic',
      'accord-review: round=',
      '0.28.1',
    ]),
  ).toEqual([]);
});
