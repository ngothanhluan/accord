// A goal of a cycle is an epic with a "done when" line, created without stories: the split file's `done_when` key (parsing here, the
// written epic in packages/cli/test/goal-epic.test.ts) and the new-epic skill's goal path (rendered text, asserted below).
import { expect, it } from 'vitest';
import { parseSplit, skillDirs, skillTargets } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';
import { stagePath } from './helpers/stage-files.js';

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

// The goal path of new-epic.md, asserted over the RENDERED text of every tool a runtime loads (skillTargets), not the source file.
const RUNTIMES: AccordConfig['runtimes'] = ['claude', 'codex', 'cursor', 'copilot'];
const config = (runtime: AccordConfig['runtimes'][number]): AccordConfig => ({
  accord: '0.1.0',
  profile: 'build',
  tracker: { adapter: 'none' },
  design: { tokens: '' },
  roles: ['ba', 'dev'],
  runtimes: [runtime],
});
const flat = (text: string): string => text.replace(/\s+/g, ' ');
const lacks = (text: string, parts: readonly string[]): string[] => parts.filter((p) => !text.includes(p));
/** Every render of the epic file under a runtime: one per skill directory the runtime loads. */
const epicFiles = (runtime: AccordConfig['runtimes'][number]) => {
  const wanted = new Set(skillDirs(config(runtime)).map((dir) => stagePath('new', 'epic', dir)));
  return skillTargets(config(runtime)).filter((f) => wanted.has(f.path));
};

it('risk:regression the rendered new-epic.md asks the done-when lines and lets a goal epic skip the scout, split and critic steps in all four tools', () => {
  const bad: string[] = [];
  for (const runtime of RUNTIMES) {
    const files = epicFiles(runtime);
    if (files.length === 0) bad.push(runtime + ': ' + stagePath('new', 'epic') + ' is not rendered');
    for (const f of files) {
      for (const p of lacks(flat(f.text), [
        'one to three done-when lines in the owner\'s words',
        'An epic the owner wants created without stories',
        'a goal of a cycle',
        'skips steps 2, 3 and 5',
        'and says so',
        'an epic with stories follows every step',
        '`done_when`, a list of one to three lines',
        'leave `stories` out',
        'its Done when lines',
      ])) bad.push(runtime + ' ' + f.path + ' lacks: ' + p);
    }
  }
  expect(bad).toEqual([]);
});

it('risk:regression the opening done-when sentence of new-epic.md covers an epic with no stories in all four tools', () => {
  const bad: string[] = [];
  for (const runtime of RUNTIMES) {
    for (const f of epicFiles(runtime)) {
      const text = flat(f.text);
      for (const p of lacks(text, ['Done when the epic, and every story it has, is queued as a draft ticket in one pull request', 'an epic with no stories is queued alone'])) bad.push(runtime + ' ' + f.path + ' lacks: ' + p);
    }
  }
  expect(bad).toEqual([]);
});

it('risk:regression the new-epic.md copies are identical across runtimes and still name every step of the split', () => {
  const bodies = RUNTIMES.flatMap((runtime) => epicFiles(runtime).map((f) => f.text.replace(/\r\n/g, '\n').slice(f.text.indexOf('# An epic and its stories'))));
  expect(bodies.length).toBeGreaterThanOrEqual(RUNTIMES.length);
  expect(new Set(bodies).size).toBe(1);
  expect(lacks(flat(bodies[0]), ['dispatch `accord-scout` once for the whole epic', 'dispatch `accord-critic` once in mode `split`', 'Never add a point the owner did not make'])).toEqual([]);
});
