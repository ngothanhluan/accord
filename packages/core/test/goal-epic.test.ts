// A goal of a cycle is an epic with a "done when" line, created without stories: the split file's `done_when` key (parsing here, the
// written epic in packages/cli/test/goal-epic.test.ts) and the new-epic skill's goal path (rendered text, asserted below).
import { expect, it } from 'vitest';
import { parseSplit } from '../src/index.js';

const HEAD = ['title: Export reports', 'intent:', '  - Users take their data out.'].join('\n') + '\n';
const STORIES = ['stories:', '  - title: One', '    intent: [First.]', '  - title: Two', '    intent: [Second.]'].join('\n') + '\n';

it('risk:parsing a split with done_when and no stories parses to the lines and an empty story list', () => {
  const r = parseSplit(HEAD + 'done_when:\n  - users download a CSV\n');
  expect(r.problems).toEqual([]);
  expect(r.split?.doneWhen).toEqual(['users download a CSV']);
  expect(r.split?.stories).toEqual([]);
});

it('risk:parsing `stories: []` with done_when is the same as no stories key', () => {
  const r = parseSplit(HEAD + 'done_when: [users download a CSV, users pick the columns]\nstories: []\n');
  expect(r.problems).toEqual([]);
  expect(r.split?.doneWhen).toEqual(['users download a CSV', 'users pick the columns']);
  expect(r.split?.stories).toEqual([]);
});

it('risk:parsing a split with neither stories nor done_when is refused naming both ways', () => {
  for (const text of [HEAD, HEAD + 'stories: []\n']) {
    const r = parseSplit(text);
    expect(r.split).toBeUndefined();
    expect(r.problems).toContain('stories must be a list of 2 to 10 stories, or give done_when for a goal epic with no stories yet');
  }
});

it('risk:parsing done_when of four lines, an empty line, a multi-line entry or a non-list is refused', () => {
  const four = parseSplit(HEAD + 'done_when: [a, b, c, d]\n');
  expect(four.split).toBeUndefined();
  expect(four.problems.join('\n')).toMatch(/done_when is 4 lines: one to at most three lines/);
  const empty = parseSplit(HEAD + 'done_when: ["  "]\n');
  expect(empty.split).toBeUndefined();
  expect(empty.problems.join('\n')).toMatch(/done_when/);
  const multi = parseSplit(HEAD + 'done_when:\n  - "first\\n## Heading"\n');
  expect(multi.split).toBeUndefined();
  expect(multi.problems.join('\n')).toMatch(/done_when line must be one line of text/);
  const none = parseSplit(HEAD + 'done_when: []\n');
  expect(none.split).toBeUndefined();
  expect(none.problems.join('\n')).toMatch(/done_when is 0 lines: one to at most three lines/);
  const scalar = parseSplit(HEAD + 'done_when: users download a CSV\n');
  expect(scalar.split).toBeUndefined();
  expect(scalar.problems.join('\n')).toMatch(/done_when must be a list of lines/);
});

it('risk:parsing one story with done_when is refused as today: stories need two to ten when given', () => {
  const r = parseSplit(HEAD + 'done_when: [users download a CSV]\nstories:\n  - title: One\n    intent: [First.]\n');
  expect(r.split).toBeUndefined();
  expect(r.problems.join('\n')).toMatch(/the split holds 1 stories: it needs two to ten stories/);
});

it('risk:regression a split with stories and done_when keeps both', () => {
  const r = parseSplit(HEAD + 'done_when: [users download a CSV]\n' + STORIES);
  expect(r.problems).toEqual([]);
  expect(r.split?.doneWhen).toEqual(['users download a CSV']);
  expect(r.split?.stories).toHaveLength(2);
});

it('risk:regression a split with stories and no done_when has no doneWhen key', () => {
  const r = parseSplit(HEAD + STORIES);
  expect(r.problems).toEqual([]);
  expect(r.split && 'doneWhen' in r.split).toBe(false);
});
