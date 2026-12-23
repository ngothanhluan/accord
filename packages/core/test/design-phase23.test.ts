// The design record, the README and the release notes say what hooks in nested repositories, the version cache, quiet mode and the personal switch do now,
// and which review items stay as they are with their reasons. Each part of the change holds its own case here, pinned by the phrases a reader looks for.
// The `read`, `flat` and `lacks` helpers follow the other design tests (copied, not imported).
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (path: string): string => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const design = read('docs/design.md');
const releases = read('CHANGELOG.md');
const readme = read('README.md');
const flat = (text: string): string => text.replace(/\s+/g, ' ');
/** The phrases a text lacks (letter case aside, so a sentence may open with one), so a failing case names each one. */
const lacks = (text: string, parts: readonly string[]): string[] => parts.filter((p) => !text.toLowerCase().includes(p.toLowerCase()));
/** The paragraph of the design record that opens with this bold name; empty when there is none. */
const paragraph = (name: string): string => design.split('\n').find((line) => line.startsWith(`**${name}.**`)) ?? '';
/** The section of CHANGELOG.md that holds this change: `## 0.38.0 — <date>` once released, `## Unreleased` before; up to the next `## ` heading; empty when there is none. */
const section = (): string => {
  let start = releases.search(/\n## 0\.38\.0 — /);
  if (start < 0) start = releases.indexOf('\n## Unreleased\n');
  if (start < 0) return '';
  const end = releases.indexOf('\n## ', start + 1);
  return releases.slice(start, end < 0 ? undefined : end);
};
const part = (name: string): string => flat(section().split(`\n### ${name}\n`)[1]?.split('\n### ')[0] ?? '');
/** The README table row of a command, from its opening backtick to the end of the line; empty when there is none. */
const row = (command: string): string => readme.split('\n').find((line) => line.startsWith(`| \`${command}\``)) ?? '';

it('risk:regression the design record, the README and the release notes say what hooks in nested repositories, the version cache and the off switch do, and what stays as it is', () => {
  const bad: string[] = [];
  const wanted = (where: string, text: string, parts: readonly string[]): void => {
    for (const phrase of lacks(text, parts)) bad.push(`${where} lacks: ${phrase}`);
  };

  wanted('**Hooks.**', paragraph('Hooks'), [
    'up to 240 seconds',
    'as long as one install may take',
    'five versions are kept',
    'used last',
    'a cache hit',
    'an empty or relative `LOCALAPPDATA` or `XDG_CACHE_HOME` is ignored',
    'still not absolute',
    'top-level holds no `accord/`',
    'the first enclosing repository that holds one',
    'the rules, the anchor, the off switch, quiet mode and the clean',
    'prints the rules and exits 0',
    'when git gives no answer',
    'typed commands act on their own git top-level only',
  ]);
  for (const old of ['up to 120 seconds', 'Three versions are kept']) if (design.includes(old)) bad.push(`docs/design.md still says: ${old}`);

  wanted('**Quiet mode.**', paragraph('Quiet mode'), ['contains a known id, letter case ignored', '`accord/tickets/` or `accord/archive/`', 'branch templates']);
  if (paragraph('Quiet mode').includes('as a whole word')) bad.push('**Quiet mode.** still says: as a whole word');

  const personal = paragraph('Personal switch');
  wanted('**Personal switch.**', personal, [
    'no gate, lint or CI job reads the marker',
    'the hooks, the pane and `accord worktree check` do',
    'exits 2 when it cannot remove the marker',
    'nested git repository without `accord/`',
    'change nothing, exit 2 and name the accord repository around it',
    'would silence nothing',
  ]);
  if (design.includes('The switch silences hooks only')) bad.push('docs/design.md still says the switch silences hooks only');

  wanted('**Off and quiet, what stays as it is.**', paragraph('Off and quiet, what stays as it is'), [
    'an agent can run `accord off`',
    'no case is on record',
    'an agent can write the marker file itself',
    'a pin that differs',
    'sees no extra line',
    'fixed since 0.20.2',
    'the pane test that failed now and then is fixed',
    'a marker written by 0.20.0 or 0.20.1',
    'replaced on the day they came out',
    'a second `hook_mode` key is refused by the config reader and reported by lint',
    '`CON`',
    'the ids come from Claude Code',
  ]);

  wanted('README `accord off` row', row('accord off'), ['nested git repository without `accord/`', '`accord on`', 'name the folder']);
  wanted('README `accord on` row', row('accord on'), ['exits 2', 'names the marker', 'cannot remove it']);

  if (section() === '') bad.push('CHANGELOG.md has no ## 0.38.0 or ## Unreleased section');
  wanted('New', part('New'), ['five cached versions', 'used last', 'nested git repository']);
  wanted('Changes to watch', part('Changes to watch'), [
    '240 seconds',
    'relative',
    'filled again in the default folder',
    '`accord off`',
    'no longer read',
    'where it exited 2',
    '`accord upgrade`',
  ]);
  wanted('Fixes', part('Fixes'), ['after a compaction', 'pruned', '`st{id}`', 'archived ticket', 'cannot be removed']);
  expect(bad).toEqual([]);
});
