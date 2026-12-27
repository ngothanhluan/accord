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

it('risk:regression the design record, the README and the release notes say which lines a session start prints, where the others go, which branch is deleted and what gate done reads', () => {
  const bad: string[] = [];
  const wanted = (where: string, text: string, parts: readonly string[]): void => {
    for (const phrase of lacks(text, parts)) bad.push(`${where} lacks: ${phrase}`);
  };

  wanted('**What a session start says.**', paragraph('What a session start says'), [
    'a class that each writer of a line gives it',
    'the last 200 lines',
    '`accord worktree clean --log`',
    'one line above its count line',
    'failed, was skipped or was stopped is said every time',
    'said once, and again when its reason or its tip changes',
    "for a ticket's branch",
    '`backlog/`, `fix/` or `release/`',
    'goes to the log alone only when',
    'looked at the files and the commits',
    'main checkout stands on',
    'print every line and write no log',
    'once per release on each machine',
    'until the default branch pins it',
    "pin on origin's default branch",
  ]);

  wanted('**Branch clean.**', paragraph('Branch clean'), ['no worktree has it or rebases it', 'only the name goes', '(was <sha>)', 'a worktree has, the main checkout included, stays']);
  if (design.includes('it has no commit of its own')) bad.push('docs/design.md still says such a branch is kept: it has no commit of its own');

  wanted('**Start-up cost.**', paragraph('Start-up cost'), ['`gate done` reads', 'of every other ticket its id and the test ids its scenarios name']);
  if (design.includes('`gate done` keeps the full load')) bad.push('docs/design.md still says gate done keeps the full load');

  wanted('README `accord worktree clean` row', row('accord worktree clean'), ['`accord worktree clean --log`', 'no commit of its own', 'no worktree has or rebases']);
  wanted('README upgrade paragraph', readme.split('\n').find((line) => line.startsWith('`/accord` says when a newer release is out')) ?? '', ['once per release', "origin's default branch"]);

  wanted('New', part('New'), ['`accord worktree clean --log`', 'the test ids its scenarios name']);
  wanted('Changes to watch', part('Changes to watch'), ['clean log', 'told once', 'once per release', 'no commit of its own', "origin's default branch", 'git branch <branch> <sha>']);
  wanted('Fixes', part('Fixes'), ['old branch']);
  expect(bad).toEqual([]);
});

it('risk:regression the design record, the README and the release notes describe the upgrade in two steps and the one manual step of the first upgrade', () => {
  const bad: string[] = [];
  const wanted = (where: string, text: string, parts: readonly string[]): void => {
    for (const phrase of lacks(text, parts)) bad.push(`${where} lacks: ${phrase}`);
  };

  wanted('**Upgrading in two steps.**', paragraph('Upgrading in two steps'), [
    '`accord upgrade`',
    '`accord upgrade --push --commit <sha>`',
    'pushes nothing',
    'waits for a yes',
    '`refs/accord-upgrade/<version>`',
    'what was shown is what is pushed',
    'exactly one commit',
    '`upgrade: accord <version>`',
    'author and committer',
    'the one git commits under here',
    'builds the upgrade again',
    '`--force-with-lease`',
    '`git commit --amend --reset-author`',
    'the body comes from the package',
    '`--expect <version>`',
    'last line',
    'the version before',
    'refuses a version that differs',
    'without `accord/config.yml`',
    'pins the running version',
    'hooks name a newer version',
    '`accord skills sync`',
  ]);
  if (!design.split('\n').some((line) => line.startsWith('| The pin branch `upgrade/<version>`') && line.includes('`refs/accord-upgrade/<version>`'))) {
    bad.push('the upgrade branch row of docs/design.md does not name the held ref');
  }

  wanted('README `accord upgrade` row', row('accord upgrade'), ['pushes nothing', '`accord upgrade --push --commit <sha>`', '`--expect <version>`', '`gh`']);
  wanted('README upgrade paragraph', readme.split('\n').find((line) => line.startsWith('`/accord` says when a newer release is out')) ?? '', [
    'pushes nothing',
    '`upgrade --push`',
    '`--expect <version>`',
    'without `gh`',
    'from a version before the two steps',
    'last line',
  ]);
  if (readme.includes('which pushes a branch `upgrade/<version>`')) bad.push('README.md still says the upgrade pushes at once');

  const watch = part('Changes to watch');
  wanted('the first Changes to watch bullet', watch.trim().split(' - ')[0]!, [
    'first upgrade to this release',
    'older skill text',
    'no pull request opens by itself',
    'last line',
    'terminal at the repository root',
    '`upgrade --push`',
  ]);
  wanted('Changes to watch', watch, ['`accord upgrade` no longer pushes', '`branch:`', '`body-file:`', 'after `--push`']);
  wanted('New', part('New'), ['`--expect <version>`', 'opens the pull request']);
  wanted('Fixes', part('Fixes'), ['deleted by hand', 'without the changes to watch', '`accord init`', 'hooks of a newer version']);
  expect(bad).toEqual([]);
});

it('risk:regression the design record, the README and the release notes say what the pane draws about stage times, agent marks and states, and what it does not show', async () => {
  const bad: string[] = [];
  const wanted = (where: string, text: string, parts: readonly string[]): void => {
    for (const phrase of lacks(text, parts)) bad.push(`${where} lacks: ${phrase}`);
  };

  wanted('**Panel.**', paragraph('Panel'), [
    'commit times',
    '`stageTimes`',
    '`accord show <id> --json`',
    'tilde',
    'when work was recorded and not when it was done',
    'more than 60 minutes without a commit',
    'shown apart',
    'boundary commit cannot be found is left out',
    'no activity sentences',
    'no cost, no tokens and no context',
    'accord records no money',
    "one machine's transcripts",
    'claude-hud shows context and usage',
    'a mark for each accord agent type',
    'four states',
    'at most four columns',
    '`auto`',
    'no sprites and no user script',
    'keeps the old one',
    'failed or was stopped',
    'keeps the drawn picture',
    'says that accord is off',
    "session's root folder",
  ]);
  if (design.includes('task times or durations')) bad.push('docs/design.md still says the tab has no durations');
  // the types the sentence names are the panel's own list, so a new agent changes no number here
  const { AGENT_MARKS } = (await import(new URL('../panel/view.js', import.meta.url).href)) as { AGENT_MARKS: string[] };
  const named = /a mark for each accord agent type \(([^)]*?)\)/.exec(paragraph('Panel'))?.[1] ?? '';
  expect([...named.matchAll(/`([a-z-]+)`/g)].map((m) => m[1])).toEqual(AGENT_MARKS);

  const pane = readme.split('\n').find((line) => line.startsWith('In Claude Code, the pane beside the chat')) ?? '';
  wanted('README pane paragraph', pane, ['time each finished stage took', 'commit times', 'mark']);
  wanted('README switch paragraph', readme.split('\n').find((line) => line.startsWith("Accord's hooks then stay silent")) ?? '', ['says that accord is off']);

  wanted('New', part('New'), ['commit times', '#400', 'sprites', 'user script']);
  wanted('Changes to watch', part('Changes to watch'), ['failed, stopped or waiting', 'colour and motion']);
  wanted('Fixes', part('Fixes'), ['drawn as done', 'refresh', '`cd`']);
  expect(bad).toEqual([]);
});
