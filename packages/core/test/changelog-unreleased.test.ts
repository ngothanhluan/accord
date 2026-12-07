// The `## Unreleased` section of CHANGELOG.md for the team onboarding release: where it sits, its three parts, and that each change a team or a ticket in flight must notice is named.
// The section reader is copied from the changelog format test, not imported, as the design tests do.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const text = readFileSync(new URL('../../../CHANGELOG.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const PARTS = ['### New', '### Changes to watch', '### Fixes'];

/** The `## ` headings of the file, outside fenced code. */
const headings = (): string[] => {
  let fenced = false;
  const out: string[] = [];
  for (const line of text.split('\n')) {
    if (/^```/.test(line)) fenced = !fenced;
    if (!fenced && line.startsWith('## ')) out.push(line);
  }
  return out;
};

/** The lines under `## Unreleased`, up to the next `## ` heading. */
const unreleased = (): string[] => {
  const lines = text.split('\n');
  const start = lines.indexOf('## Unreleased');
  if (start < 0) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => l.startsWith('## '));
  return end < 0 ? rest : rest.slice(0, end);
};

/** The text of one part of the Unreleased section, whitespace collapsed. */
const part = (name: string): string => {
  const lines = unreleased();
  const from = lines.indexOf(name);
  if (from < 0) return '';
  const rest = lines.slice(from + 1);
  const end = rest.findIndex((l) => l.startsWith('### '));
  return (end < 0 ? rest : rest.slice(0, end)).join('\n').replace(/\s+/g, ' ').trim();
};

const missing = (body: string, phrases: string[]): string[] => phrases.filter((p) => !body.includes(p));

it('risk:regression CHANGELOG.md opens with ## Unreleased directly above ## 0.30.0, holding New, Changes to watch and Fixes in that order and nothing before New (D-13)', () => {
  const h = headings();
  expect(h[0]).toBe('## Unreleased');
  expect(h[1]).toMatch(/^## 0\.30\.0 — \d{4}-\d{2}-\d{2}$/);
  const lines = unreleased();
  expect(lines.filter((l) => l.startsWith('### ')), 'the Unreleased section does not hold the three parts in order').toEqual(PARTS);
  const before = lines.slice(0, lines.indexOf(PARTS[0]!));
  expect(before.filter((l) => l.trim() !== ''), 'text sits between ## Unreleased and ### New').toEqual([]);
});

it('risk:regression Changes to watch names each change a team or a ticket in flight meets (D-13, D-14, D-02, D-11, D-15, D-18, D-21, D-06, D-07)', () => {
  const body = part('### Changes to watch');
  expect(
    missing(body, [
      '`accord task-done`',
      '`accord gate plan`',
      'git-ignored',
      'exit 2',
      '[ENG-123]',
      '{slug}',
      'Fixes <owner>/<repo>#<n>',
      'Refs <owner>/<repo>#<n>',
      'another repository',
      '`chore`',
      '`id:`',
      '`CHANGELOG.md`',
      '`docs/design.md`',
      'discuss',
      '`--body-file`',
      'deleted',
    ]),
  ).toEqual([]);
});

it('risk:regression Changes to watch says the key reaches the title only without {slug}, that the queued-draft and drop branches follow branch: only when it names new claims, and that the first upgrade keeps the old body (D-16, D-19, D-07)', () => {
  const body = part('### Changes to watch');
  expect(body).toContain('title only');
  expect(body).toContain('`backlog/<id>-<date>`');
  expect(body).toContain('`drop/<id>`');
  expect(body).toContain('names new claims');
  expect(body).toContain('old fixed body');
});

it('risk:regression New names each thing a team can now do (D-13, D-17, D-03, D-04, D-07, D-10, D-12, D-09)', () => {
  const body = part('### New');
  expect(
    missing(body, [
      '--tracker',
      '`accord status`',
      'link',
      '`accord pr wait`',
      '--mcp-servers',
      '`/accord-onboard`',
      '`accord upgrade`',
      '`accord-setup`',
      'settings table',
    ]),
  ).toEqual([]);
});

it('risk:regression the closing check is worded only as the recorded probe showed it, and accord is said never to close an issue (D-11, D-01)', () => {
  const body = part('### New') + ' ' + part('### Changes to watch');
  expect(body).toContain('close it by hand');
  expect(body).toContain('never closes an issue');
  expect(body).toContain('stacked');
  expect(body).not.toMatch(/every (last )?slice (always )?closes/i);
});

it('risk:regression Fixes holds a bullet or - None. (D-13)', () => {
  const lines = unreleased();
  const from = lines.indexOf('### Fixes');
  expect(from, 'no ### Fixes part').toBeGreaterThan(-1);
  const bullets = lines.slice(from + 1).filter((l) => l.startsWith('- '));
  expect(bullets.length).toBeGreaterThanOrEqual(1);
});

it('risk:regression the section holds no private planning id and no draft wording (D-13)', () => {
  const body = unreleased().join('\n');
  expect(body.length, 'there is no Unreleased section to read').toBeGreaterThan(0);
  expect(body).not.toMatch(/\bD-\d+/);
  expect(body).not.toMatch(/\bPhase \d/);
  expect(body).not.toMatch(/\b13-\d{2}\b/);
  expect(body).not.toMatch(/\bR\d{1,2}\b/);
  expect(body).not.toMatch(/\bdraft pull request\b/i);
});
