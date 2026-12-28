// The design record's tracker section says that accord writes nothing to a tracker, how the key reaches the tracker's own GitHub integration, which side wins when the two disagree, and what a
// probe with real pull requests showed about closing an issue from a stacked pull request. The helpers follow design-trust-text.test.ts (copied, not imported).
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
/** Section 6 of the design record, up to the next section heading. */
const section6 = (): string => {
  const start = design.indexOf('\n## 6. Tracker and git');
  const end = design.indexOf('\n## 7. ', start + 1);
  return start < 0 ? '' : design.slice(start, end < 0 ? undefined : end);
};

it('risk:regression section 6 says accord writes nothing to a tracker and that the ticket is the source of truth for the work', () => {
  const six = flat(section6());
  expect(six, 'docs/design.md has no section 6 "Tracker and git"').not.toBe('');
  expect(lacks(six, ['writes nothing to a tracker', 'no token with a write scope']), 'section 6').toEqual([]);
  const state = flat(paragraph('Tracker state'));
  expect(state, 'docs/design.md has no **Tracker state.** paragraph').not.toBe('');
  expect(
    lacks(state, [
      'no push when a ticket is claimed or done',
      'branch name',
      'pull request title',
      'Linear and Jira',
      'closing line',
      'GitHub Issues',
      'the ticket is the source of truth',
      'nothing overwrites it from the tracker',
      '`accord status`',
      'display only',
      'only the key',
    ]),
    '**Tracker state.**',
  ).toEqual([]);
  // the old sentence that made the tracker the source of truth for status must be gone
  expect(six).not.toContain('remains the source of truth for status');
});

it('risk:regression the closing paragraph names Fixes, Refs, the check and what the probe of 2026-12-06 showed for each step', () => {
  const closing = flat(paragraph('Closing an issue from a pull request'));
  expect(closing, 'docs/design.md has no **Closing an issue from a pull request.** paragraph').not.toBe('');
  expect(
    lacks(closing, [
      '`Fixes <tracker.repo>#<n>`',
      '`Refs <tracker.repo>#<n>`',
      'another repository',
      'default branch',
      '`closingIssuesReferences`',
      '2026-12-06',
      'Once the base moved',
      'the body was not sent again',
      'an issue of another repository',
      'closed that issue at the merge',
      'accord pr wait',
    ]),
    '**Closing an issue from a pull request.**',
  ).toEqual([]);
});

it('risk:regression both new paragraphs stand in section 6, in order, before any script adapter subheading', () => {
  const at = (needle: string): number => design.indexOf(needle);
  const state = at('**Tracker state.**');
  const closing = at('**Closing an issue from a pull request.**');
  expect(state).toBeGreaterThan(at('\n## 6. Tracker and git'));
  expect(closing).toBeGreaterThan(state);
  expect(closing).toBeLessThan(at('\n## 7. '));
  const sub = at('\n### Script adapter contract\n');
  expect(sub, 'docs/design.md has no heading "### Script adapter contract"').toBeGreaterThan(-1);
  expect(closing).toBeLessThan(sub);
  // each opens exactly one paragraph
  expect(design.split('**Tracker state.**')).toHaveLength(2);
  expect(design.split('**Closing an issue from a pull request.**')).toHaveLength(2);
});
