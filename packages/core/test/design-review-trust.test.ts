// Pins how the design record and the release notes describe the review and record trust changes and their accepted limits: the marker ancestry check of `accord review-rounds`, the count line
// of the exempt section, the `team:<name>` label, the kinds the audit leaves out of its count, the note and warning for a lens on another repository's paths, the lens heading rule and the old
// bare marks on done tickets, and each limit that stays (a marker an author can post, a NUL byte, a team `smell.md`, an unmarked item of a done ticket, the comment check). The helpers follow
// design-lenses.test.ts (copied, not imported).
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { LENS_SECTION_FROM } from '../src/index.js';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const design = read('../../../docs/design.md');
const releases = read('../../../CHANGELOG.md');
const flat = (text: string): string => text.replace(/\s+/g, ' ');
/** The phrases a text lacks, so a failing case names each one. */
const lacks = (text: string, parts: readonly string[]): string[] => parts.filter((p) => !text.includes(p));
/** The paragraph of the design record that opens with the given words, up to the next blank line; empty when there is none. */
const paragraph = (opening: string): string => {
  const start = design.indexOf(opening);
  if (start < 0) return '';
  const end = design.indexOf('\n\n', start);
  return design.slice(start, end < 0 ? undefined : end);
};
/** The section of CHANGELOG.md that holds this change: `## <LENS_SECTION_FROM> — <date>` once released, `## Unreleased` before; up to the next `## ` heading; empty when there is none. */
const unreleased = (): string => {
  let start = releases.indexOf(`\n## ${LENS_SECTION_FROM} — `);
  if (start < 0) start = releases.indexOf('\n## Unreleased');
  if (start < 0) return '';
  const end = releases.indexOf('\n## ', start + 1);
  return releases.slice(start, end < 0 ? undefined : end);
};
/** The part of that section under one `### ` heading, up to the next one; empty when there is none. */
const part = (heading: string): string => {
  const section = unreleased();
  const start = section.indexOf(`\n### ${heading}\n`);
  if (start < 0) return '';
  const end = section.indexOf('\n### ', start + 1);
  return section.slice(start, end < 0 ? undefined : end);
};

it('risk:regression the review paragraph and the release notes say a marker whose head is not in the history of its commit is not counted, and a head the clone does not hold is (RVT-01, D-01)', () => {
  const review = flat(paragraph('**Pull request review.**'));
  expect(review, 'docs/design.md has no **Pull request review.** paragraph').not.toBe('');
  expect(lacks(review, ['is not an ancestor of the reviewed commit', 'head not in this clone'])).toEqual([]);
  expect(flat(part('Fixes')), 'the Fixes part of the release section does not name the ancestry check').toContain('is not in the history of the commit it reviewed');
});

it('risk:regression the release section holds no private planning id and no draft wording (RVT-08)', () => {
  const body = unreleased();
  expect(body.length, 'there is no release section to read').toBeGreaterThan(0);
  expect(body).not.toMatch(/\bD-\d+/);
  expect(body).not.toMatch(/\bPhase \d/);
  expect(body).not.toMatch(/\bR\d{1,2}\b/);
  expect(body).not.toMatch(/\b999\.\d+/);
  expect(body).not.toMatch(/\bdraft\b/i);
});

it('risk:regression the review paragraph names the count line, the team label and the limits that stay: a marker with the current head, a head that does not exist, one NUL byte (RVT-01, RVT-02, RVT-03)', () => {
  const review = flat(paragraph('**Pull request review.**'));
  expect(lacks(review, ['`exempt: 2 binary, 1 lock file`', '`team:<name>`', 'a review marked with the current head', 'does not exist', 'one NUL byte'])).toEqual([]);
});

it('risk:regression the finding kinds paragraph names the skipped kinds and the audit paragraph the old mark on a done ticket and the item never marked (RVT-04, RVT-07)', () => {
  const kinds = flat(paragraph('A further group counts the kinds of defect'));
  expect(kinds, 'docs/design.md has no finding kinds paragraph').not.toBe('');
  expect(lacks(kinds, ['`finding-kinds-skipped`'])).toEqual([]);
  const audit = flat(paragraph("`accord audit` also reports accord's own setup"));
  expect(audit, 'docs/design.md has no audit paragraph').not.toBe('');
  expect(lacks(audit, ['an old ` → 42` mark on a done ticket counts', 'never marked'])).toEqual([]);
});

it('risk:regression the Lenses paragraph names the heading cut-off, the heading and the warning for a lens on another repository (RVT-05)', () => {
  const lenses = flat(paragraph('**Lenses.**'));
  expect(lenses, 'docs/design.md has no **Lenses.** paragraph').not.toBe('');
  expect(lacks(lenses, ['`LENS_SECTION_FROM`', '`### Lens <name>`', 'reports it as a warning'])).toEqual([]);
});

it('risk:regression the release section names every change, accepted risk and closure in plain words (RVT-01 to RVT-05, RVT-07, RVT-08)', () => {
  const body = flat(unreleased());
  expect(
    lacks(body, [
      '`exempt: 2 binary, 1 lock file`',
      '`team:<name>`',
      '`finding-kinds-skipped`',
      'another repository',
      '`### Lens <name>`',
      '` → 42`',
      'the current head',
      'does not exist',
      'head not in this clone',
      'one NUL byte',
      '`accord/lenses/smell.md`',
      'never marked',
      'public ticket id',
    ]),
  ).toEqual([]);
  for (const name of ['New', 'Changes to watch', 'Fixes']) expect(part(name), `the ${name} part holds no bullet`).toMatch(/\n- (?!None\.)/);
});
