// One spelling for a place in another repository, `<name>:<path>:<line>`, read by the one parser every place site of a round record uses; every spelling accepted before it reads as it did.
import { expect, it } from 'vitest';
import { markFinding, parseRounds, placeText, splitPlace } from '../src/index.js';
import { readPlaces } from '../src/round/record.js';

const REVIEW = 'accord/tickets/T-1/review.md';
const OPTS = { file: REVIEW, ledgerFile: 'accord/tickets/T-1/ledger.md' };
const head = 'Round record: 2\n\n## Round 1 head abc1234\n\n';
const findingsOf = (line: string) => parseRounds(REVIEW, head + line + '\n', 'review');
const written = (r: { text: string } | { faults: { reason: string }[] }): string => {
  if (!('text' in r)) throw new Error(`refused: ${r.faults.map((f) => f.reason).join('; ')}`);
  return r.text;
};

it('risk:regression splitPlace reads <name>:<path>:<line>, <name>:<path> and the bare forms, and a backticked path with a space in each', () => {
  expect(splitPlace('web:src/a.ts:12')).toEqual({ repo: 'web', path: 'src/a.ts', line: 12 });
  expect(splitPlace('web:src/a.ts')).toEqual({ repo: 'web', path: 'src/a.ts' });
  expect(splitPlace('src/a.ts:12')).toEqual({ path: 'src/a.ts', line: 12 });
  expect(splitPlace('src/a.ts')).toEqual({ path: 'src/a.ts' });
  expect(splitPlace('web:`src/my a.ts`:3')).toEqual({ repo: 'web', path: 'src/my a.ts', line: 3 });
  expect(splitPlace('`src/my a.ts`:3')).toEqual({ path: 'src/my a.ts', line: 3 });
  expect(splitPlace('web:src/a.ts:12-14', 'location')).toEqual({ repo: 'web', path: 'src/a.ts', line: 12, end: 14 });
  expect(splitPlace('src/a.ts:12-14', 'location')).toEqual({ path: 'src/a.ts', line: 12, end: 14 });
  // a name followed only by a number stays the path of that name at that line, as before
  expect(splitPlace('web:12')).toEqual({ path: 'web', line: 12 });
  // the inverse
  expect(placeText({ repo: 'web', path: 'src/a.ts', line: 12 })).toBe('web:src/a.ts:12');
  expect(placeText({ repo: 'web', path: 'src/my a.ts', line: 3 })).toBe('web:`src/my a.ts`:3');
  expect(placeText({ path: 'src/a.ts' })).toBe('src/a.ts');
});

it('risk:regression a drive letter, an upper-case name and a path that leaves the repository are never read as a repository (encoding edges)', () => {
  for (const text of ['C:/src/a.ts', 'c:src/a.ts', 'Web:src/a.ts', 'web:src/../x', 'web:/etc/x', 'web:src\\a.ts', 'web:./x', 'web:src//x', 'web:..']) {
    expect(splitPlace(text, 'location'), text).not.toHaveProperty('repo');
    expect(splitPlace(text), text).toBeUndefined();
  }
  // the location form still reads the whole text as one path, as it always did
  expect(splitPlace('C:/src/a.ts', 'location')).toEqual({ path: 'C:/src/a.ts' });
  expect(splitPlace('Web:src/a.ts:3', 'location')).toEqual({ path: 'Web:src/a.ts', line: 3 });
  // a name alone is no place with a path in a repository
  expect(splitPlace('web:')).toBeUndefined();
  expect(readPlaces('web:src/../x')).toBeUndefined();
  expect(readPlaces('C:/src/a.ts')).toBeUndefined();
});

it('risk:regression a version 2 finding line located in another repository reads with its repository, and one located here reads as before', () => {
  const there = findingsOf('Must 1: the guard is missing — web:src/a.ts:12 — open').cycles[0].rounds[0].findings[0];
  expect(there).toMatchObject({ severity: 'Must', n: 1, file: 'src/a.ts', repo: 'web', state: 'open' });
  const here = findingsOf('Must 1: the guard is missing — src/a.ts:12 — open').cycles[0].rounds[0].findings[0];
  expect(here).toMatchObject({ file: 'src/a.ts', state: 'open' });
  expect(here).not.toHaveProperty('repo');
  const drive = findingsOf('Must 1: the guard is missing — C:/src/a.ts:12 — open').cycles[0].rounds[0].findings[0];
  expect(drive).toMatchObject({ file: 'C:/src/a.ts' });
  expect(drive).not.toHaveProperty('repo');
  const none = findingsOf('Must 1: the guard is missing — none — open').cycles[0].rounds[0].findings[0];
  expect(none).not.toHaveProperty('file');
});

it('risk:regression a fix in another repository names its places, and the place answers write them back unchanged', () => {
  const fixed = 'Must 1: the guard is missing — web:src/a.ts:12 — fixed in abc1234 — checked: web:src/a.ts:12, src/b.ts:3';
  const read = findingsOf(fixed).cycles[0].rounds[0].findings[0];
  expect(read.checked).toEqual(['web:src/a.ts:12', 'src/b.ts:3']);
  // an answer in the sibling repository is written back byte-identical, and read again
  const record = head + fixed + '\n';
  const answered = written(markFinding('review', record, '1.1', { answer: 'addressed', place: 'web:src/a.ts:3' }, OPTS));
  expect(answered).toContain(' — addressed: web:src/a.ts:3');
  const after = parseRounds(REVIEW, answered, 'review').cycles[0].rounds[0].findings[0];
  expect(after.addressed).toEqual({ repo: 'web', file: 'src/a.ts', line: 3 });
  const not = written(markFinding('review', record, '1.1', { answer: 'not-addressed', place: 'web:`src/my a.ts`:4' }, OPTS));
  expect(not).toContain(' — not addressed: web:`src/my a.ts`:4');
  expect(parseRounds(REVIEW, not, 'review').cycles[0].rounds[0].findings[0].notAddressed).toEqual({ repo: 'web', file: 'src/my a.ts', line: 4 });
  // a name alone has no path and no line: refused as the bare form is
  const bare = markFinding('review', record, '1.1', { answer: 'addressed', place: 'web' }, OPTS);
  expect('faults' in bare).toBe(true);
  const noLine = markFinding('review', record, '1.1', { answer: 'addressed', place: 'web:src/a.ts' }, OPTS);
  expect('faults' in noLine).toBe(true);
  // the old forms are written as before
  expect(written(markFinding('review', record, '1.1', { answer: 'addressed', place: 'src/a.ts:3' }, OPTS))).toContain(' — addressed: src/a.ts:3');
  expect(written(markFinding('review', record, '1.1', { answer: 'addressed', place: '`src/my a.ts`:3' }, OPTS))).toContain(' — addressed: `src/my a.ts`:3');
  // a path that leaves the repository is refused
  expect('faults' in markFinding('review', record, '1.1', { answer: 'addressed', place: 'web:../x:3' }, OPTS)).toBe(true);
});
