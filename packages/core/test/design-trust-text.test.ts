// Phase 12 G2 (D-01, D-04, D-05; 12-ac-12): the design record says what an allow binds and the gap it accepts, and why `setup` and the Jira url guard need no
// code; the release notes tell each person to allow every script once more. The helpers follow design-agents-ext.test.ts (copied, not imported).
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const design = read('../../../docs/design.md');
const releases = read('../../../docs/releases.md');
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
/** The `## Unreleased` section of releases.md, or the section of the release that replaced it; empty when there is none. */
const unreleased = (): string => {
  let start = releases.indexOf('\n## Unreleased');
  if (start < 0) start = releases.indexOf('\n## 0.30.0 — ');
  if (start < 0) return '';
  const end = releases.indexOf('\n## ', start + 1);
  return releases.slice(start, end < 0 ? undefined : end);
};

it('risk:regression the design record states what an allow binds, the accepted gap, and why setup and the Jira url guard need no code (12-ac-12, D-01, D-04, D-05)', () => {
  const trust = flat(paragraph('Script trust'));
  expect(trust, 'docs/design.md has no **Script trust.** paragraph').not.toBe('');
  expect(
    lacks(trust, [
      'command text',
      'accord-trust-v3.json',
      'never committed',
      'accord trust --revoke',
      'scripts/sync.sh',
      'direnv',
      '`build.regenerate`',
      '`setup`',
      '`npm install`',
      '`origin/HEAD`',
    ]),
  ).toEqual([]);
});

it('risk:regression the release notes tell each person to run accord trust once more, why, the accepted gap and what --revoke removes (12-ac-12, D-01)', () => {
  const notes = flat(unreleased());
  expect(notes, 'docs/releases.md has no ## Unreleased section').not.toBe('');
  expect(
    lacks(notes, [
      'runs `accord trust` once more',
      'command text',
      'older record files are not read',
      'a script file the command runs',
      '`accord trust --revoke`',
    ]),
  ).toEqual([]);
});
