// ST-LN-28 D-14 (7-ac-9): the split file an approved epic is written from. Pure: `parseSplit` reads the text and returns the
// split or one problem per fault, so the CLI can refuse a bad split before it writes any file.
import { expect, it } from 'vitest';
import { parseSplit } from '../src/index.js';

const HEAD = ['title: Checkout redesign', 'intent:', '  - Buyers pay faster.', '  - Success is two taps fewer.', 'vetoes:', '  - No new dependency.'];
const story = (title: string | undefined, extra: string[] = ['intent: [Show it.]']): string[] => [
  ...(title === undefined ? ['  -'] : ['  - title: ' + title]),
  ...extra.map((l) => "    " + l),
];
/** A split text: the epic head, then the stories (each a block of lines from `story`). */
const split = (...stories: string[][]): string => [...HEAD, 'stories:', ...stories.flat(), ''].join('\n');
const THREE = split(story('Cart summary'), story('Payment form', ['intent: [Collect the card.]', 'after: [1]']), story('Receipt email', ['intent: [Send a receipt.]', 'after: [1, 2]']));

it('risk:data-loss a split is checked whole before anything is written (ST-LN-28 7-ac-9)', () => {
  // a valid split: the epic, then the stories in file order, `after` as numbers
  const ok = parseSplit(THREE);
  expect(ok.problems).toEqual([]);
  expect(ok.split).toEqual({
    title: 'Checkout redesign',
    intent: ['Buyers pay faster.', 'Success is two taps fewer.'],
    vetoes: ['No new dependency.'],
    decisions: [],
    stories: [
      { title: 'Cart summary', intent: ['Show it.'], after: [] },
      { title: 'Payment form', intent: ['Collect the card.'], after: [1] },
      { title: 'Receipt email', intent: ['Send a receipt.'], after: [1, 2] },
    ],
  });

  // numbers stay strings when read: an id or a title that looks like a number keeps its spelling
  const numeric = parseSplit(['id: 0123', 'title: 1e3', 'intent: [Why.]', 'stories:', '  - id: 0456', '    title: Alpha', '    intent: [A.]', '  - title: Beta', '    intent: [B.]', ''].join('\n'));
  expect(numeric.problems).toEqual([]);
  expect(numeric.split?.id).toBe('0123');
  expect(numeric.split?.title).toBe('1e3');
  expect(numeric.split?.stories[0].id).toBe('0456');
  expect(numeric.split?.vetoes).toEqual([]);
  expect(numeric.split?.decisions).toEqual([]);

  // one problem each, and no split, for every fault the plan names
  const bad = (text: string, ...words: string[]): void => {
    const r = parseSplit(text);
    expect(r.split, text).toBeUndefined();
    expect(r.problems, text).toHaveLength(1);
    for (const w of words) expect(r.problems[0], text).toContain(w);
  };
  bad(split(story('Only one')), 'two to ten stories');
  bad(split(...Array.from({ length: 11 }, (_, i) => story('Story ' + String.fromCharCode(97 + i)))), 'two to ten stories');
  bad(split(story('First', ['intent: []']), story('Second')), 'story 1', 'intent');
  bad(split(story('First', ['intent: [a, b, c, d, e, f]']), story('Second')), 'story 1', 'at most five');
  bad(split(story('First', ['intent: ["one\\ntwo"]']), story('Second')), 'story 1', 'one line');
  bad(split(story('First'), story('Second', ['intent: [Go.]', 'after: [2]'])), 'story 2', 'after 2');
  bad(split(story('First', ['intent: [Go.]', 'after: [3]']), story('Second'), story('Third')), 'story 1', 'after 3');
  bad(split(story('First'), story('Second', ['intent: [Go.]', 'after: [7]'])), 'story 2', 'after 7');
  bad(split(story('First'), story('Second', ['intent: [Go.]', 'after: [0]'])), 'story 2', 'after 0');
  bad(split(story('First'), story(undefined)), 'story 2', 'title');
  bad(THREE.replace('title: Checkout redesign', 'title: ""'), 'epic', 'title');
  bad(THREE.replace('vetoes:\n  - No new dependency.', 'vetoes:\n  - "a\\nb"'), 'epic', 'one line');
  bad(THREE.replace(/stories:[\s\S]*/, 'stories: nope\n'), 'stories');
  bad('title: [unclosed', 'YAML');
});

const D1 = 'Card payments only — "only cards at launch"';
const D2 = 'Guests can pay — "no account is needed"';

it('risk:parsing a split carries the epic decisions and refuses a numbered one (ST-LN-28 7-ac-8)', () => {
  const decided = THREE.replace('stories:', 'decisions:\n  - ' + D1 + '\n  - ' + D2 + '\nstories:');
  const ok = parseSplit(decided);
  expect(ok.problems).toEqual([]);
  expect(ok.split?.decisions).toEqual([D1, D2]);

  // backward compatible: no key, a null and an empty list all read as no decisions
  for (const text of [THREE, THREE.replace('stories:', 'decisions:\nstories:'), THREE.replace('stories:', 'decisions: []\nstories:')]) {
    const r = parseSplit(text);
    expect(r.problems, text).toEqual([]);
    expect(r.split?.decisions, text).toEqual([]);
  }

  const bad = (text: string, ...words: string[]): void => {
    const r = parseSplit(text);
    expect(r.split, text).toBeUndefined();
    expect(r.problems, text).toHaveLength(1);
    for (const w of words) expect(r.problems[0], text).toContain(w);
  };
  bad(THREE.replace('stories:', 'decisions: nope\nstories:'), 'epic decisions', 'list');
  bad(THREE.replace('stories:', 'decisions:\n  - D-01 One cart — "x"\nstories:'), 'decision 1', 'D- number');
});

// 999.60 decision 3, D-02 (15-19): a story may list the files and folders the scout found it likely to edit; stories that touch the same code
// are chained through `after`, or the split is refused before anything is written.
const touching = (...stories: string[][]): string => split(...stories);
const withTouches = (title: string, touches: string, after?: string): string[] =>
  story(title, ['intent: [Go.]', ...(after === undefined ? [] : ['after: ' + after]), 'touches: ' + touches]);

it('risk:data-loss two stories that touch one file and do not wait for each other are refused (D-02, 15-19)', () => {
  const r = parseSplit(touching(withTouches('Cart', '[src/cart.ts]'), withTouches('Export', '[src/export.ts]'), withTouches('Report', '[src/export.ts]')));
  expect(r.split).toBeUndefined();
  expect(r.problems).toEqual(['stories 2 and 3 both touch src/export.ts and neither waits for the other: add after: [2] to story 3, or split the shared piece out']);

  // the same file with the order stated is accepted, and the list is kept in the story
  const ok = parseSplit(touching(withTouches('Cart', '[src/cart.ts]'), withTouches('Export', '[src/export.ts]'), withTouches('Report', '[src/export.ts]', '[2]')));
  expect(ok.problems).toEqual([]);
  expect(ok.split?.stories.map((s) => s.touches)).toEqual([['src/cart.ts'], ['src/export.ts'], ['src/export.ts']]);
  expect(ok.split?.stories[2].after).toEqual([2]);
});

it('risk:complex-branching a folder holds the other story\'s path and the chain may run through other stories (D-02, 15-19)', () => {
  const stories = (second: string): string[][] => [withTouches('Base', '[src/report/]'), withTouches('Middle', '[src/other.ts]', second), withTouches('Csv', '[src/report/csv.ts]', '[2]')];
  // story 3 waits for 2, 2 waits for 1: story 3 reaches the folder's story through 2
  const chained = parseSplit(touching(...stories('[1]')));
  expect(chained.problems).toEqual([]);
  // without the link from 2 to 1 the folder and its file are unchained
  const loose = parseSplit(touching(...stories('[]')));
  expect(loose.split).toBeUndefined();
  expect(loose.problems).toHaveLength(1);
  expect(loose.problems[0]).toContain('stories 1 and 3 both touch src/report/csv.ts');
  // two stories that name the same folder, and a folder that is only a prefix of a name (src/rep is not src/report/)
  expect(parseSplit(touching(withTouches('A', '[src/a/]'), withTouches('B', '[src/a/]'))).problems[0]).toContain('both touch src/a/');
  expect(parseSplit(touching(withTouches('A', '[src/rep/]'), withTouches('B', '[src/report/x.ts]'))).problems).toEqual([]);
  expect(parseSplit(touching(withTouches('A', '[src/rep.ts]'), withTouches('B', '[src/rep.tsx]'))).problems).toEqual([]);
});

it('risk:security a touches entry that is absolute, climbs out, has a backslash or is not text is a problem line (T-15-41, 15-19)', () => {
  const one = (touches: string): string[] => parseSplit(touching(withTouches('A', touches), story('B'))).problems;
  expect(one('[/etc/passwd]')).toEqual(['story 1: touches entry "/etc/passwd" must be a path inside the repository: no leading slash, no drive letter, no .. segment, no backslash, no backtick']);
  for (const bad of ['[../x]', '[src/../x.ts]', '[C:/x.ts]', '["src\\\\a.ts"]', '["a\\nb"]', '[""]', '[[a]]']) {
    const problems = one(bad);
    expect(problems, bad).toHaveLength(1);
    expect(problems[0], bad).toContain('story 1: touches');
  }
  expect(one('nope')[0]).toContain('story 1: touches must be a list of paths');
  expect(one('[' + Array.from({ length: 31 }, (_, i) => 'src/f' + i + '.ts').join(', ') + ']')).toEqual(['story 1: touches holds 31 entries: at most 30']);
  // thirty entries pass
  expect(one('[' + Array.from({ length: 30 }, (_, i) => 'src/f' + i + '.ts').join(', ') + ']')).toEqual([]);
});

it('risk:regression a split with no touches anywhere parses as before (D-02, 15-19)', () => {
  const r = parseSplit(THREE);
  expect(r.problems).toEqual([]);
  for (const s of r.split?.stories ?? []) expect('touches' in s).toBe(false);
  // an empty or null touches is no list at all, and stories without touches never conflict
  expect(parseSplit(touching(withTouches('A', '[]'), withTouches('B', '[]'))).problems).toEqual([]);
  expect(parseSplit(touching(withTouches('A', '[src/a.ts]'), story('B'))).problems).toEqual([]);
});

// Phase 15 review C-WR-04: two stories that write one path in different spellings are the same overlap.
it('risk:parsing touches written as ./, //, a folder without a slash, a trailing-slash mismatch or another case still overlap (C-WR-04)', () => {
  const pairs: Array<[string, string]> = [
    ['./src/a.ts', 'src/a.ts'],
    ['src', 'src/x.ts'],
    ['src', 'src/'],
    ['Src/a.ts', 'src/a.ts'],
    ['src//a.ts', 'src/a.ts'],
    ['src/./a.ts', 'src/a.ts'],
    ['src/a/', 'src/a/b.ts'],
    ['./src/', 'src/a.ts'],
  ];
  for (const [a, b] of pairs) {
    for (const [x, y] of [[a, b], [b, a]]) {
      const r = parseSplit(touching(withTouches('A', '["' + x + '"]'), withTouches('B', '["' + y + '"]')));
      expect(r.problems.length, x + ' vs ' + y).toBe(1);
      expect(r.problems[0], x + ' vs ' + y).toContain('stories 1 and 2 both touch');
    }
  }
  // chained by after, they pass; and true non-overlaps still pass
  expect(parseSplit(touching(withTouches('A', '["./src"]'), withTouches('B', '["src/x.ts"]', '[1]'))).problems).toEqual([]);
  for (const [a, b] of [['src/a/b', 'src/a/bc'], ['src/a', 'src/ab/x.ts'], ['./a.ts', 'b.ts']]) {
    expect(parseSplit(touching(withTouches('A', '["' + a + '"]'), withTouches('B', '["' + b + '"]'))).problems, a + ' vs ' + b).toEqual([]);
  }
  // an entry that names no path once spelled out is refused
  for (const bad of ['.', './', '//']) {
    expect(parseSplit(touching(withTouches('A', '["' + bad + '"]'), story('B'))).problems[0], bad).toContain('story 1: touches');
  }
});

// A split line is written into a ticket as it stands, so a line the ticket's reader takes for a section heading, or one with a comment marker, breaks that ticket.
const quoted = (s: string): string => JSON.stringify(s);
const inSecond = (line: string): string => split(story('First'), story('Second', ['intent:', '  - ' + quoted(line)]));
/** THREE with one line `line` in the named list of the epic itself. */
const epicWith: Record<string, (line: string) => string> = {
  'epic intent': (line) => THREE.replace('  - Success is two taps fewer.', '  - ' + quoted(line)),
  'epic vetoes': (line) => THREE.replace('  - No new dependency.', '  - ' + quoted(line)),
  'epic decisions': (line) => THREE.replace('stories:', 'decisions:\n  - ' + quoted(line) + '\nstories:'),
  'epic done_when': (line) => THREE.replace('stories:', 'done_when:\n  - ' + quoted(line) + '\nstories:'),
};

it('risk:data-loss a line that starts a section heading is one problem that names the list and the line', () => {
  const r = parseSplit(inSecond('## Decisions'));
  expect(r.split).toBeUndefined();
  expect(r.problems).toEqual(['story 2 intent line starts a heading: "## Decisions" - fix: reword the line so that it does not start with "##"']);
  // the line is read trimmed, so leading spaces do not hide the heading
  expect(parseSplit(inSecond('  ##\tVetoes')).problems).toHaveLength(1);
  for (const [what, text] of Object.entries(epicWith)) {
    const found = parseSplit(text('## Plan'));
    expect(found.split, what).toBeUndefined();
    expect(found.problems, what).toEqual([what + ' line starts a heading: "## Plan" - fix: reword the line so that it does not start with "##"']);
  }
});

it('risk:data-loss a line that holds a comment marker is one problem in the words of the product files', () => {
  for (const line of ['Show it <!-- later', 'Show it --> now']) {
    expect(parseSplit(inSecond(line)).problems, line).toEqual(['story 2 intent line holds an HTML comment marker: ' + quoted(line) + ' - fix: take the comment marker out of the line']);
    for (const [what, text] of Object.entries(epicWith)) {
      const found = parseSplit(text(line));
      expect(found.split, what).toBeUndefined();
      expect(found.problems, what).toEqual([what + ' line holds an HTML comment marker: ' + quoted(line) + ' - fix: take the comment marker out of the line']);
    }
  }
});

it('risk:regression a hash that starts no section heading passes in every list, with no warning', () => {
  for (const line of ['#12 is closed first', 'a ## b', 'C# only', '### A smaller point', '##12']) {
    for (const text of [inSecond(line), ...Object.values(epicWith).map((of) => of(line))]) {
      const r = parseSplit(text);
      expect(r.problems, text).toEqual([]);
      expect(r.warnings, text).toEqual([]);
    }
  }
});

it('risk:regression an intent line that opens a code fence no line closes is a warning, and the split is still read', () => {
  const warned = (what: string): string => what + ' opens a code fence that no line closes, so the fence hides the sections below it - fix: close the fence or take the line out';
  const story2 = parseSplit(inSecond('```ts'));
  expect(story2.problems).toEqual([]);
  expect(story2.split?.stories[1].intent).toEqual(['```ts']);
  expect(story2.warnings).toEqual([warned('story 2 intent')]);
  expect(parseSplit(epicWith['epic intent']('~~~')).warnings).toEqual([warned('epic intent')]);
  // a fence the next line closes hides nothing, and a line written as a list item opens none
  expect(parseSplit(split(story('First'), story('Second', ['intent: ["```", "code", "```"]']))).warnings).toEqual([]);
  for (const what of ['epic vetoes', 'epic decisions', 'epic done_when']) expect(parseSplit(epicWith[what]('```')).warnings, what).toEqual([]);
});

it('risk:data-loss a title or a touches entry with a comment marker is one problem that names the place and the text', () => {
  const clean = story('Second', ['intent: [Show it.]']);
  for (const marked of ['Strip <!-- comments', 'Arrow --> here']) {
    const places: [string, string, string][] = [
      ['epic title', split(story('First'), clean).replace('title: Checkout redesign', 'title: ' + quoted(marked)), 'title'],
      ['story 1 title', split(story(quoted(marked)), clean), 'title'],
      ['story 2 title', split(story('First'), story(quoted(marked))), 'title'],
      ['story 1: touches entry', split(story('First', ['intent: [Show it.]', 'touches: [' + quoted(marked) + ']']), clean), 'touches entry'],
    ];
    for (const [what, text, noun] of places) {
      const found = parseSplit(text);
      expect(found.split, what).toBeUndefined();
      expect(found.problems, what).toEqual([what + ' holds an HTML comment marker: ' + quoted(marked) + ' - fix: take the comment marker out of the ' + noun]);
    }
  }
});

it('risk:regression a title that starts with two hashes, or holds a single angle bracket or two dashes, is no problem', () => {
  for (const title of ['## Export', 'Count < 5 rows', 'Add a --dry-run flag']) {
    const r = parseSplit(split(story(quoted(title)), story('Second')).replace('title: Checkout redesign', 'title: ' + quoted(title)));
    expect(r.problems, title).toEqual([]);
    expect(r.split?.stories[0].title, title).toBe(title);
  }
});
