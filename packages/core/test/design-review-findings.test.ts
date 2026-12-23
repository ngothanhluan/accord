// Secondary evidence only: it shows that the design record and the release notes say what the gate, trust and audit changes of this release do for teams. Each change's behaviour is tested
// by the plan that built it, so a sentence here may drift without hiding a defect. The helpers follow design-review-trust.test.ts (copied, not imported).
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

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
  return flat(design.slice(start, end < 0 ? undefined : end));
};
/** The section of CHANGELOG.md that holds this change: `## 0.37.0 — <date>` once released, `## Unreleased` before; up to the next `## ` heading; empty when there is none. */
const unreleased = (): string => {
  let start = releases.search(/\n## 0\.37\.0 — /);
  if (start < 0) start = releases.indexOf('\n## Unreleased');
  if (start < 0) return '';
  const end = releases.indexOf('\n## ', start + 1);
  return flat(releases.slice(start, end < 0 ? undefined : end));
};

it('risk:regression the design record names ui.screenshots under trust, the screenshots verb, the Answers line and its refusal, the bytes warning, the final reviewer UI agent and the design labels (RVT-11)', () => {
  const script = paragraph('**Script trust.**');
  expect(script, 'docs/design.md has no **Script trust.** paragraph').not.toBe('');
  expect(lacks(script, ['`ui.screenshots`', '`accord screenshots <id>`'])).toEqual([]);
  const ui = paragraph('**UI tickets.**');
  expect(ui, 'docs/design.md has no **UI tickets.** paragraph').not.toBe('');
  expect(lacks(ui, ['`Answers: <path>`', '`gate.owner-answers-inside`', '`ANSWERS_PATH_FROM`', '`gate.ui-evidence-bytes`', 'PNG, JPEG or WebP', '`accord-final-reviewer-ui`', 'Phase 11 Ruling R20'])).toEqual([]);
  expect(lacks(design, ['| accord-final-reviewer-ui (with `ui.review`)'])).toEqual([]);
  const guard = paragraph('**Reviewer dispatch guard.**');
  expect(guard, 'docs/design.md has no **Reviewer dispatch guard.** paragraph').not.toBe('');
  expect(lacks(guard, ['`accord-final-reviewer-ui`', 'still accepts `accord-reviewer-ui`'])).toEqual([]);
  const first = paragraph('**Design first.**');
  expect(first, 'docs/design.md has no **Design first.** paragraph').not.toBe('');
  expect(lacks(first, ['bold or numbered', 'an empty or placeholder value still fails'])).toEqual([]);
  const lenses = paragraph('**Lenses.**');
  expect(lacks(lenses, ['whose paths all name another repository is no record problem'])).toEqual([]);
});

it('risk:regression the release notes say to run accord trust once for ui.screenshots and name the Answers line, the screenshots verb and the fixes of this release, with no planning id (RVT-11)', () => {
  const body = unreleased();
  expect(body.length, 'there is no ## 0.37.0 or ## Unreleased section to read').toBeGreaterThan(0);
  expect(
    lacks(body, [
      '`accord screenshots <id>`',
      'runs `accord trust` once after upgrading',
      '`Answers: <path>`',
      'refuses an answers file inside the repository',
      'Git Bash',
      'whose bytes are not an image',
      'A bold or numbered design label',
      '`Owner:` line that is not one quoted string',
      'one `@ui` block gets one error',
      'a ticket with a design link skips the visual options',
      'never reads a file through a folder linked outside the repository',
      'a dropped security finding asks for no pattern',
      'dotted rule id such as `ruff.E501` therefore gets no path warning',
      'The audit skill says when a bare number is prose',
    ]),
  ).toEqual([]);
});
