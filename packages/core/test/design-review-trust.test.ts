// Pins only what has no behaviour: the shape of the release text. The Phase 20 trust changes and their accepted limits are tested as behaviour, and the phrases that used to pin how the
// design record and the release notes describe them are gone; each is covered by the test named here (file and title, all in the wave-end set of the plan that closed this phase):
//  - the marker ancestry check, the head the clone does not hold and the current head: cli review-rounds.test.ts "does not count a marked review whose head is on a side branch of its commit",
//    "counts a marked review whose head the clone does not hold and adds the note to its counted line", and core review-marker.test.ts "a probe answering false skips the review with its reason"
//    and "a head equal to the commit ... never call the probe";
//  - the count line of the exempt section: cli diff-package-lenses.test.ts "the plain and the security package both open the exempt section with a count" and the core coverage.test.ts count cases;
//  - the `team:<name>` label: the core pr-lenses.test.ts team label cases; the kinds the audit leaves out: the cli audit-finding-kinds.test.ts cases;
//  - an old bare mark on a done ticket: cli audit-done-marks.test.ts and the core deferred.test.ts bare-number cases;
//  - the item of a done ticket never marked and the text file with one NUL byte: cli review-trust-limits.test.ts, both cases;
//  - the lens heading and its cut-off: cli lens-section-record.test.ts and core lens-section.test.ts; the lens on another repository's paths: core lens-lint.test.ts;
//  - the team `smell.md` limit: core lens-match.test.ts and cli smell-lens-round.test.ts; the public ticket id limit: cli comment-ratchet.test.ts.
// The helpers follow design-lenses.test.ts (copied, not imported).
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { LENS_SECTION_FROM } from '../src/index.js';

const releases = readFileSync(new URL('../../../CHANGELOG.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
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

it('risk:regression the release section holds no private planning id and no draft wording (RVT-08)', () => {
  const body = unreleased();
  expect(body.length, 'there is no release section to read').toBeGreaterThan(0);
  expect(body).not.toMatch(/\bD-\d+/);
  expect(body).not.toMatch(/\bPhase \d/);
  expect(body).not.toMatch(/\bR\d{1,2}\b/);
  expect(body).not.toMatch(/\b999\.\d+/);
  expect(body).not.toMatch(/\bdraft\b/i);
});

it('risk:regression the release section holds a bullet in each of New, Changes to watch and Fixes (RVT-08)', () => {
  for (const name of ['New', 'Changes to watch', 'Fixes']) expect(part(name), `the ${name} part holds no bullet`).toMatch(/\n- (?!None\.)/);
});
