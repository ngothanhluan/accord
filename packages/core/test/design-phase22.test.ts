// Phase 22: the design record, the release notes and the README say what the multi-repository and slice work built and what it closed, with the reasons.
// The slice records and links, the two exceptions the owner accepted, the closures and the notes are each pinned by the phrase a reader looks for.
// The `read`, `flat` and `lacks` helpers follow design-repos.test.ts (copied, not imported).
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (path: string): string => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const design = read('docs/design.md');
const releases = read('CHANGELOG.md');
const readme = read('README.md');
const flat = (text: string): string => text.replace(/\s+/g, ' ');
/** The phrases a text lacks (letter case aside, so a sentence may open with one), so a failing case names each one. */
const lacks = (text: string, parts: readonly string[]): string[] => parts.filter((p) => !text.toLowerCase().includes(p.toLowerCase()));
/** The text from one bold paragraph name up to the next one named; empty when either is missing. The record is two paragraphs: the records, then the link check and the exceptions. */
const between = (from: string, to: string): string => {
  const start = design.indexOf(`**${from}.**`);
  const end = design.indexOf(`**${to}.**`);
  return start < 0 || end < start ? '' : design.slice(start, end);
};
/** The section of CHANGELOG.md that holds this change: `## 0.37.0 — <date>` once released, `## Unreleased` before; up to the next `## ` heading; empty when there is none. */
const unreleased = (): string => {
  let start = releases.search(/\n## 0\.37\.0 — /);
  if (start < 0) start = releases.indexOf('\n## Unreleased\n');
  if (start < 0) return '';
  const end = releases.indexOf('\n## ', start + 1);
  return releases.slice(start, end < 0 ? undefined : end);
};
/** The README table row of a command, from its opening backtick to the end of the line; empty when there is none. */
const row = (command: string): string => readme.split('\n').find((line) => line.startsWith(`| \`${command}`)) ?? '';

it('risk:regression the design record describes the slice records, the read order, the link check and the two exceptions the owner accepted', () => {
  const records = flat(between('Slice records', 'Phase 22 closures'));
  const bad: string[] = [];
  if (records === '') bad.push('docs/design.md has no **Slice records.** paragraphs');
  for (const phrase of lacks(records, [
    '`## Slices`',
    'recorded start',
    'linked pull request',
    '`accord pr link`',
    '`refs/accord/pull/<n>`',
    'the default branch with a warning',
    'before the link is pushed',
    'widened or as its first slice',
    'with git alone',
    'no gh, no token',
    '`gate.slice-link-unheld`',
    'one warning line and no refusal',
    'the claim slice',
    'push the slice branch',
    'open its pull request',
    '`accord repos status <id>`',
    'not checked in CI',
    'no clone or token',
    '`Merged:`',
    '`accord pr wait`',
    '`gate.slice-link-mismatch`',
    'the start line alone',
    'rides the slice\'s first commit',
    'counted, with one warning and no refusal',
    '`accord/tickets/<id>/slices/claim.md`',
    '`accord/tickets/<id>/slices/<k>.md`',
    'never meets two edits of one file',
    'still read',
    'the highest number',
    'refuses a lower number',
    'marked `(closed)`',
    'ledger.md or the record file',
    '`commits.subjects.slice_start`',
    '`commits.subjects.slice_pr`',
    'hooks run after it',
    'not fetched again',
    '`lint.slice-start-conflict`',
    'writes no second start line',
    '30 seconds',
    'names the record line to delete first',
    'keep the line with the commit the slice was cut from (after a rebase, the commit its branch holds)',
    'a done ticket is skipped',
    'two hand edits of a record stay on purpose',
    'name the record file and line',
  ])) bad.push(`**Slice records.** lacks: ${phrase}`);
  const repositories = flat(between('Repositories', 'Slice records'));
  for (const phrase of lacks(repositories, ['`<id> (slice <n>)`', 'no ticket text', 'a private tracker repository\'s name can show there'])) bad.push(`**Repositories.** lacks: ${phrase}`);
  expect(bad).toEqual([]);
});

it('risk:regression the design record holds each closure and each note of Phase 22', () => {
  const text = flat(design);
  const bad: string[] = [];
  for (const phrase of lacks(text, [
    // D-07 closure
    'deploy-order CI check is not built',
    'reading a sibling pull request\'s state from CI would need a token for that repository',
    // D-12 closures 1-5
    'the pre-0.22.0 `tools:` token is folded only by the rules reader',
    'a diff package has no ticket or plan, so it has no other repository',
    'no `estimate:` line gives no early slice-size warning',
    'a `github.com-<alias>` host counts as github.com by design',
    'the progress push is inert while no forge is proven',
    'the repeated `kept` line at session start moves to the quiet session-start work',
    // notes
    '`.accord-reports/` is written inside a sibling worktree',
    'kept out of git there by its own `.gitignore`',
    'a sync or pickup merge pushes the claim branch whatever `progress.push` says',
    'does not see another session\'s fetch and needs a reflog',
    'a path printed into a shell line that starts with `-` is prefixed `./`',
    'no new parity exception',
    // decisions log row
    'committed slice records',
    'one record file for each writing branch',
    'the highest unmarked number',
  ])) bad.push(`docs/design.md lacks: ${phrase}`);
  expect(bad).toEqual([]);
});

it('risk:regression the release notes name what Phase 22 built and say tickets in flight keep their rules', () => {
  const notes = flat(unreleased());
  const bad: string[] = [];
  if (notes === '') bad.push('CHANGELOG.md has no ## 0.37.0 or ## Unreleased section');
  for (const phrase of lacks(notes, [
    '`accord pr link`',
    '`gate.slice-link-mismatch`',
    '`gate.slice-link-unheld`',
    '`gate.repo-report-missing`',
    '`gate.repo-tip-unreviewed`',
    '`refs/pull/<n>/head`',
    '`repos.<name>.disposable`',
    '`Repository tip:`',
    '`GITHUB_REF`',
    '`--pr <N>`',
    'NUL-separated',
    '`accord upgrade`',
    'committed workflow',
    'claimed before 0.37.0',
    '`accord/tickets/<id>/slices/claim.md`',
    '`commits.subjects.slice_start`',
    '`commits.subjects.slice_pr`',
    '`lint.commit-rule`',
    '`lint.slice-start-conflict`',
    'keep the line with the commit the slice was cut from (after a rebase, the commit its branch holds)',
    '`<id> (slice <n>)`',
    'the record line to delete first',
  ])) bad.push(`Unreleased lacks: ${phrase}`);
  // `accord upgrade` shows this part first, so what a team has to act on stands here
  const watch = flat(unreleased().split('\n### Changes to watch\n')[1]?.split('\n### ')[0] ?? '');
  for (const phrase of lacks(watch, ['two new `lint.commit-rule` errors', '`commits.message.pattern`', 'a private tracker repository\'s name can show there'])) bad.push(`Changes to watch lacks: ${phrase}`);
  expect(bad).toEqual([]);
});

it('risk:regression the README rows match what Phase 22 built and no public file gained a backlog number', () => {
  const bad: string[] = [];
  const gateDone = flat(row('accord gate done <id>'));
  for (const phrase of lacks(gateDone, ['`--pr <N>`', 'holds the slice\'s recorded start'])) bad.push(`gate done row lacks: ${phrase}`);
  for (const phrase of lacks(flat(row('accord pr wait <id>')), ['(repository <name>)', 'linked pull request'])) bad.push(`pr wait row lacks: ${phrase}`);
  for (const phrase of lacks(flat(row('accord repos status [<id>]')), ['next: accord pr link', 'linked pull request'])) bad.push(`repos status row lacks: ${phrase}`);
  for (const phrase of lacks(flat(row('accord pr link <id> --slice <n> <PR>')), ['slices/claim.md', 'refused', 'the highest'])) bad.push(`pr link row lacks: ${phrase}`);
  for (const phrase of lacks(flat(row('accord subject <name> <id> [tail...]')), ['slice_start', 'slice_pr', 'slice <n> start', 'slice <n> pr #<N>'])) bad.push(`subject row lacks: ${phrase}`);
  for (const phrase of lacks(flat(row('accord approve <id>')), ['not checked, no clone'])) bad.push(`approve row lacks: ${phrase}`);
  for (const phrase of lacks(flat(row('accord pr <id>')), ['`<id> (slice <n>)`'])) bad.push(`pr row lacks: ${phrase}`);
  for (const phrase of lacks(flat(row('accord repos status [<id>]')), ['the line to delete first'])) bad.push(`repos status row lacks: ${phrase}`);
  for (const phrase of lacks(flat(row('accord worktree slice <id> <n>')), ['no second start line'])) bad.push(`worktree slice row lacks: ${phrase}`);
  /** The number of lines that hold a backlog number, as `grep -c` counts them. */
  const count = (text: string): number => text.split('\n').filter((line) => line.includes('999.')).length;
  if (count(design) !== 4) bad.push(`docs/design.md holds ${count(design)} lines with a backlog number, baseline 4`);
  if (count(releases) !== 8) bad.push(`CHANGELOG.md holds ${count(releases)} lines with a backlog number, baseline 8`);
  if (count(readme) !== 0) bad.push(`README.md holds ${count(readme)} lines with a backlog number, baseline 0`);
  expect(bad).toEqual([]);
});
