// A lens file whose frontmatter does not read still holds an `on_finding:` line the team wrote. Reading it as `ask` turned a blocking lens into an asking one with no word (item 25, IN-05). The line is kept for
// a ticket claimed at or after LENS_BLOCK_FROM; a ticket claimed before keeps `ask`, as it was judged when it was claimed.
import { expect, it } from 'vitest';
import { LENS_BLOCK_FROM, lensModeFor, loadSnapshot, parseLens } from '../src/index.js';
import type { LensFile, RepoSnapshot } from '../src/index.js';

const PATH = 'accord/lenses/db.md';
/** A frontmatter that does not read (the key `trigger` is not one a lens may hold), with `lines` among its lines. */
const unreadable = (...lines: string[]): string => ['---', 'paths: [src/db/]', 'trigger: src/', ...lines, '---', '', '- Every query uses parameters.', ''].join('\n');

const claimedAt = (pin: string): RepoSnapshot => ({ ...loadSnapshot({ files: {}, tree: [] }), claimPins: { 'T-1': { pin } } });
const before = (): string => {
  const [major, minor] = LENS_BLOCK_FROM.split('.').map(Number);
  return `${major}.${minor - 1}.9`;
};

it('risk:regression an unreadable frontmatter with an on_finding: block line keeps mode block, flagged as recovered, and still reports its problem (IN-05)', () => {
  const lens = parseLens(PATH, unreadable('on_finding: block'));
  expect(lens.mode).toBe('block');
  expect(lens.modeRecovered).toBe(true);
  expect(lens.problems.length).toBeGreaterThan(0);
  // a trailing comment and spaces around the colon are read too
  expect(parseLens(PATH, unreadable('  on_finding :  block   # the team wants it to stop')).mode).toBe('block');
});

it('risk:regression an unreadable frontmatter with on_finding: ask keeps ask, flagged as recovered; one with no such line is ask with no flag (IN-05)', () => {
  const ask = parseLens(PATH, unreadable('on_finding: ask'));
  expect(ask.mode).toBe('ask');
  expect(ask.modeRecovered).toBe(true);
  const none = parseLens(PATH, unreadable());
  expect(none.mode).toBe('ask');
  expect(none).not.toHaveProperty('modeRecovered');
});

it('risk:regression a line that is not a plain block or ask value is not recovered: warn, a misspelling and a value inside the body stay ask (IN-05)', () => {
  for (const line of ['on_finding: warn', 'on_finding: blokc', 'on_finding: block extra']) {
    const lens = parseLens(PATH, unreadable(line));
    expect(lens.mode, line).toBe('ask');
    expect(lens, line).not.toHaveProperty('modeRecovered');
  }
  const body = ['---', 'paths: [src/db/]', 'trigger: src/', '---', '', '- on_finding: block', ''].join('\n');
  expect(parseLens(PATH, body)).not.toHaveProperty('modeRecovered');
});

it('risk:regression a lens whose frontmatter reads keeps its own mode and sets no recovered flag (IN-05)', () => {
  const lens = parseLens(PATH, ['---', 'paths: [src/db/]', 'on_finding: block', '---', '', '- A check.', ''].join('\n'));
  expect(lens.mode).toBe('block');
  expect(lens).not.toHaveProperty('modeRecovered');
});

it('risk:regression lensModeFor gives block for a recovered lens on a ticket claimed at LENS_BLOCK_FROM and ask on one claimed before it; a lens that read gives its own mode on both (IN-05)', () => {
  const recovered = parseLens(PATH, unreadable('on_finding: block'));
  expect(lensModeFor(claimedAt(LENS_BLOCK_FROM), 'T-1', recovered)).toBe('block');
  expect(lensModeFor(claimedAt(before()), 'T-1', recovered)).toBe('ask');
  const read: LensFile = parseLens(PATH, ['---', 'on_finding: block', '---', '', '- A check.', ''].join('\n'));
  expect(lensModeFor(claimedAt(LENS_BLOCK_FROM), 'T-1', read)).toBe('block');
  expect(lensModeFor(claimedAt(before()), 'T-1', read)).toBe('block');
});
