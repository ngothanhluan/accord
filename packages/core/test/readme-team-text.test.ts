// The README lines for the team onboarding release: the trial mode of a git-ignored accord/, the setup plugin, the tracker key, the command rows and the upgrade notes.
// Phrase checks over the flattened text of the root README, the way the design tests read docs/design.md.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const text = readFileSync(new URL('../../../README.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const flat = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** The text from one heading line up to the next heading of the same or a higher level. */
const section = (heading: string): string => {
  const from = text.indexOf(`\n${heading}\n`);
  if (from < 0) return '';
  const level = /^#+/.exec(heading)![0].length;
  const rest = text.slice(from + heading.length + 2);
  const next = rest.search(new RegExp(`\\n#{1,${level}} `));
  return flat(next < 0 ? rest : rest.slice(0, next));
};

/** One bullet or table row of the README, whitespace collapsed, found by the text its line starts with. */
const line = (start: string): string => flat(text.split('\n').find((l) => l.startsWith(start)) ?? '');

const missing = (body: string, phrases: string[]): string[] => phrases.filter((p) => !body.includes(p));

const INSTALL = 'claude plugin install accord-setup --marketplace ngothanhluan/accord';

it('risk:regression section 3 says a git-ignored accord/ is a trial mode in which stage tracking does not work and the two commands refuse with exit 2', () => {
  const body = section('### 3. Commit what init wrote');
  expect(missing(body, ['trial mode', 'git-ignored', 'stage', '`accord task-done`', '`accord gate plan`', 'exit 2'])).toEqual([]);
  expect(text.split('trial mode').length - 1, 'the README names the trial mode').toBeGreaterThanOrEqual(1);
});

it('risk:regression section 2 shows the plugin install and /accord-setup:add-accord after the init command, for Claude Code, and says the plugin never upgrades', () => {
  const body = section('### 2. Initialise a repository');
  expect(missing(body, [INSTALL, '`/accord-setup:add-accord`', 'Claude Code', 'never upgrades'])).toEqual([]);
  const init = /@\d+\.\d+\.\d+ init/.exec(body);
  expect(init, 'section 2 shows no pinned `@<version> init` command').not.toBeNull();
  expect(body.indexOf(INSTALL), 'the plugin install comes after the init command').toBeGreaterThan(init!.index);
  expect(text.split(INSTALL).length - 1, 'the install line appears once').toBe(1);
});

it('risk:regression section 2 names Claude Code 2.1.292 or later beside the plugin command', () => {
  const body = section('### 2. Initialise a repository');
  const version = body.indexOf('Claude Code 2.1.292 or later');
  expect(version, 'section 2 names no Claude Code version').toBeGreaterThanOrEqual(0);
  expect(version, 'the version stands before the command block').toBeLessThan(body.indexOf(INSTALL));
  expect(body.indexOf(INSTALL) - version, 'the version stands beside the command').toBeLessThan(200);
});

it('risk:regression the tracker paragraph says how the key reaches the tracker, that accord writes nothing to it and that the team switches on the tracker integration', () => {
  const body = line('- Trackers, design tools');
  expect(
    missing(body, [
      'pull request title',
      '`{slug}`',
      '`Fixes <owner>/<repo>#<n>`',
      '`Refs <owner>/<repo>#<n>`',
      'another repository',
      'writes nothing to a tracker',
      "tracker's own GitHub integration",
      '`--tracker <key>`',
    ]),
  ).toEqual([]);
  expect(body, 'the paragraph still calls tracker data display only').not.toContain('display only');
});

it('risk:regression the tracker paragraph tells a Jira team to use a branch template that does not start with t/ and says the schema refuses t/{id}-{slug}', () => {
  const body = line('- Trackers, design tools');
  expect(
    missing(body, [
      'development panel',
      'does not start with `t/`',
      '`{type}/{id}-{slug}`',
      '`t/{id}-{slug}`',
      'config schema',
      'read only as `t/{id}`',
      'title only',
    ]),
  ).toEqual([]);
});

it('risk:regression the README says accord status shows each linked issue\'s link and a Linear team sets tracker.url, and that queued-draft and drop branches follow branch: with chore as their type', () => {
  const tracker = line('- Trackers, design tools');
  expect(missing(tracker, ['`accord status`', "each linked issue's link", '`tracker.url: https://linear.app/<workspace>`'])).toEqual([]);
  const usage = section('### 5. Daily use in your coding agent');
  expect(missing(usage, ['`accord new ticket --queue`', '`accord drop`', '`chore`', '`backlog/<id>-<date>`', '`drop/<id>`', 'names new claims'])).toEqual([]);
});

it('risk:regression the command rows name --tracker <key> and --mcp-servers <names>, and section 8 says accord upgrade prints the notes since the pin and writes the pull request body', () => {
  expect(line('| `accord new ticket')).toContain('[--tracker <key>]');
  expect(line('| `accord dashboard')).toContain('[--mcp-servers <names>]');
  const body = section('### 8. Version pin and upgrading');
  expect(missing(body, ['`accord upgrade`', 'the notes since the pin', '`changes:`', '`body-file:`', '`CHANGELOG.md`'])).toEqual([]);
});

it('risk:regression the new README lines hold no private planning id', () => {
  const parts = [
    section('### 2. Initialise a repository'),
    section('### 3. Commit what init wrote'),
    section('### 8. Version pin and upgrading'),
    line('- Trackers, design tools'),
    line('| `accord new ticket'),
    line('| `accord dashboard'),
  ].join(' ');
  expect(parts.length, 'the README sections were not found').toBeGreaterThan(500);
  expect(parts).not.toMatch(/\bD-\d+/);
  expect(parts).not.toMatch(/\bPhase \d/);
  expect(parts).not.toMatch(/\b13-\d{2}\b/);
});
