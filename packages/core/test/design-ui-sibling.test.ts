// GitHub #549: a ticket whose screen lives in another repository. The release notes name the `ui_repo` key with its `UI repository:` line, the `gate.screen-unmarked` warning
// (a screen scenario not tagged `@ui`, marked ticket or not, and a `@ui` scenario on a ticket that sets neither marker) and the `ui-screenshots-sibling` setup gap, and say
// what a team meets (an older pin, the claim cut-off, one more audit gap). docs/design.md records the key, the line, the warning and the gap, and README.md's audit row lists the gap.
// The helpers follow design-repos.test.ts (copied, not imported).
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { UI_WORDING_FROM } from '../src/index.js';

const read = (path: string): string => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const design = read('docs/design.md');
const releases = read('CHANGELOG.md');
const readme = read('README.md');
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
/** The section of the release notes that holds this change: `## <UI_WORDING_FROM> — <date>` once released, `## Unreleased` before; up to the next `## ` heading; empty when there is none. */
const section = (): string => {
  let start = releases.indexOf(`\n## ${UI_WORDING_FROM} — `);
  if (start < 0) start = releases.indexOf('\n## Unreleased\n');
  if (start < 0) return '';
  const end = releases.indexOf('\n## ', start + 1);
  return releases.slice(start, end < 0 ? undefined : end);
};
/** One `### ` part of the section, up to the next `### ` heading; empty when there is none. */
const part = (heading: string): string => {
  const text = section();
  const start = text.indexOf(`\n### ${heading}\n`);
  if (start < 0) return '';
  const end = text.indexOf('\n### ', start + 1);
  return text.slice(start, end < 0 ? undefined : end);
};
/** The line of docs/design.md that holds the sentence; empty when there is none. */
const lineWith = (text: string, sentence: string): string => text.split('\n').find((l) => l.includes(sentence)) ?? '';

it('risk:regression the release notes name the key, the line, the warning and the gap under New, and what a team meets under Changes to watch (GitHub #549)', () => {
  const added = flat(part('New'));
  const watch = flat(part('Changes to watch'));
  const bad: string[] = [];
  if (added === '') bad.push('the release section has no ### New part');
  if (watch === '') bad.push('the release section has no ### Changes to watch part');
  for (const phrase of lacks(added, [
    '`ui_repo`',
    '`UI repository: <name> <sha>`',
    '`gate.screen-unmarked`',
    'marked or not',
    'not tagged `@ui`',
    'sets neither `ui: true` nor `ui_repo`',
    '`strictness.levels`',
    '`ui-screenshots-sibling`',
    '#549',
  ]))
    bad.push(`New lacks ${phrase}`);
  for (const phrase of lacks(watch, ['`ui_repo`', 'older accord', 'claimed before', '`gaps: <n>`'])) bad.push(`Changes to watch lacks ${phrase}`);
  if (watch.includes('#549')) bad.push('Changes to watch names the issue number');
  expect(bad).toEqual([]);
});

it('risk:regression docs/design.md records ui_repo, the UI repository line, the warning and its switch, and the audit gap (GitHub #549)', () => {
  const bad: string[] = [];
  const keys = flat(lineWith(design, 'optional `parent`, `tracker`'));
  if (!keys.includes('`ui`, `ui_repo` (')) bad.push('the frontmatter key list does not name `ui_repo` after `ui`');
  const notEvery = flat(lineWith(design, 'Not every ticket has UI.'));
  for (const phrase of lacks(notEvery, ['`ui: false`', '`ui_repo`', '`UI repository: <name> <sha>`'])) bad.push(`the sentence "Not every ticket has UI." lacks ${phrase}`);
  const tickets = flat(paragraph('UI tickets'));
  if (tickets === '') bad.push('docs/design.md has no **UI tickets.** paragraph');
  for (const phrase of lacks(tickets, [
    '`ui_repo`',
    '`UI repository: <name> <sha>`',
    '`Evidence commit:`',
    '`gate.screen-unmarked`',
    'whether or not the ticket carries',
    'sets neither `ui: true` nor `ui_repo`',
    '`strictness.levels`',
  ]))
    bad.push(`the **UI tickets.** paragraph lacks ${phrase}`);
  if (!flat(design).includes('(`ui-screenshots-sibling`)')) bad.push('the audit setup gaps do not name `ui-screenshots-sibling`');
  if (!flat(lineWith(readme, '| `accord audit` |')).includes('`ui-screenshots-sibling`')) bad.push('README.md audit row does not list `ui-screenshots-sibling`');
  expect(bad).toEqual([]);
});

it('risk:regression the release section and the new design sentences hold no private planning id', () => {
  const body = section();
  expect(body.length, 'there is no release section to read').toBeGreaterThan(0);
  const tickets = paragraph('UI tickets');
  const sentence = lineWith(design, 'Not every ticket has UI.');
  // The **UI tickets.** paragraph names `Phase 11` from before this change; the new sentences are the ones read here.
  const added = tickets.slice(tickets.indexOf('`UI repository:'));
  for (const text of [body, sentence, added]) {
    expect(text).not.toMatch(/\bD-\d+/);
    expect(text).not.toMatch(/\bPhase \d/);
    expect(text).not.toMatch(/\bR\d{1,2}\b/);
  }
});
