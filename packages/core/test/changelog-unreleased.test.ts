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

/** The heading of the onboarding release's section: `## 0.31.0 — <date>` once released, `## Unreleased` before; empty when neither is there. */
const sectionHeading = (): string =>
  headings().find((h) => /^## 0\.31\.0 — \d{4}-\d{2}-\d{2}$/.test(h)) ?? headings().find((h) => h === '## Unreleased') ?? '';

/** The lines under a `## ` heading, up to the next one. */
const linesUnder = (heading: string): string[] => {
  const lines = text.split('\n');
  const start = lines.indexOf(heading);
  if (start < 0) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => l.startsWith('## '));
  return end < 0 ? rest : rest.slice(0, end);
};

/** The lines of the onboarding release's section. */
const unreleased = (): string[] => linesUnder(sectionHeading());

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

it('risk:regression the onboarding release section (## Unreleased, or ## 0.31.0 once released) sits directly above ## 0.30.0, holding New, Changes to watch and Fixes in that order and nothing before New', () => {
  const h = headings();
  const at = h.indexOf(sectionHeading());
  expect(at, 'CHANGELOG.md has neither ## Unreleased nor ## 0.31.0').toBeGreaterThan(-1);
  expect(h[at + 1]).toMatch(/^## 0\.30\.0 — \d{4}-\d{2}-\d{2}$/);
  const lines = unreleased();
  expect(lines.filter((l) => l.startsWith('### ')), 'the Unreleased section does not hold the three parts in order').toEqual(PARTS);
  const before = lines.slice(0, lines.indexOf(PARTS[0]!));
  expect(before.filter((l) => l.trim() !== ''), 'text sits between ## Unreleased and ### New').toEqual([]);
});

it('risk:regression Changes to watch names each change a team or a ticket in flight meets', () => {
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

it('risk:regression Changes to watch says the key reaches the title only without {slug}, that the queued-draft and drop branches follow branch: only when it names new claims, and that the first upgrade keeps the old body', () => {
  const body = part('### Changes to watch');
  expect(body).toContain('title only');
  expect(body).toContain('`backlog/<id>-<date>`');
  expect(body).toContain('`drop/<id>`');
  expect(body).toContain('names new claims');
  expect(body).toContain('old fixed body');
});

it('risk:regression New names each thing a team can now do', () => {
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

it('risk:regression the closing check is worded only as the recorded probe showed it, and accord is said never to close an issue', () => {
  const body = part('### New') + ' ' + part('### Changes to watch');
  expect(body).toContain('close it by hand');
  expect(body).toContain('never closes an issue');
  expect(body).toContain('stacked');
  expect(body).not.toMatch(/every (last )?slice (always )?closes/i);
});

it('risk:regression Fixes holds a bullet or - None.', () => {
  const lines = unreleased();
  const from = lines.indexOf('### Fixes');
  expect(from, 'no ### Fixes part').toBeGreaterThan(-1);
  const bullets = lines.slice(from + 1).filter((l) => l.startsWith('- '));
  expect(bullets.length).toBeGreaterThanOrEqual(1);
});

it('risk:regression the section holds no private planning id and no draft wording', () => {
  // the notes no release has shipped are the first section, whatever release the other cases read
  const body = linesUnder(headings()[0] ?? '').join('\n');
  expect(body.length, 'CHANGELOG.md has no ## section to read').toBeGreaterThan(0);
  expect(body).not.toMatch(/\bD-\d+/);
  expect(body).not.toMatch(/\bPhase \d/);
  expect(body).not.toMatch(/\b13-\d{2}\b/);
  expect(body).not.toMatch(/\bR\d{1,2}\b/);
  expect(body).not.toMatch(/\bdraft pull request\b/i);
});
