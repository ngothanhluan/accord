// Phase 22 D-04: the committed record of a slice's start and pull request, `## Slices` of a ticket's ledger. One strict grammar, one reader (`sliceRecords`, filled into `Ledger.slices` by parseLedger) and
// idempotent pure writers (`recordSliceStart`, `recordSlicePr`); a line that does not match is never a fact, and two different starts for one slice are a conflict, never either of them.
import { expect, it } from 'vitest';
import { parseLedger } from '../src/load/work.js';
import { dropsOnlyPrLines, isSliceRecordSubject, lintSnapshot, loadSnapshot, mergeSliceRecords, prOf, recordSlicePr, recordSliceStart, SLICE_RECORD_FILE, sliceOfPr, sliceRecordFile, sliceRecords, startOf, workOf } from '../src/index.js';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const ledger = (...lines: string[]): string => ['# Ledger', '', '## Tasks', '- task 1 done abc1234', '', '## Slices', ...lines, ''].join('\n');

it('risk:regression reads start and pr lines by key, a repository slice apart from this repository, the last pr line winning', () => {
  const r = sliceRecords(ledger(`- slice 2 start ${A}`, '- slice 2 pr #12', `- slice 3 start ${B} web`, '- slice 3 pr #4 web', '- slice 3 pr #7 web'));
  expect(startOf(r, 2)).toEqual({ sha: A });
  expect(startOf(r, 3, 'web')).toEqual({ sha: B });
  expect(startOf(r, 3)).toBeUndefined();
  expect(prOf(r, 2)).toBe(12);
  expect(prOf(r, 3, 'web')).toBe(7);
  expect(prOf(r, 3)).toBeUndefined();
  // a key never reads as a property of Object.prototype
  expect(startOf(r, 2, 'constructor')).toBeUndefined();
});

it('risk:regression two different starts for slice 2 are a conflict, two equal ones are the sha, and order never decides', () => {
  expect(startOf(sliceRecords(ledger(`- slice 2 start ${A}`, `- slice 2 start ${B}`)), 2)).toEqual({ conflict: true });
  expect(startOf(sliceRecords(ledger(`- slice 2 start ${B}`, `- slice 2 start ${A}`)), 2)).toEqual({ conflict: true });
  expect(startOf(sliceRecords(ledger(`- slice 2 start ${A}`, `- slice 2 start ${A}`)), 2)).toEqual({ sha: A });
  expect(startOf(sliceRecords(ledger()), 2)).toBeUndefined();
});

it('risk:regression a line that does not match the strict pattern is ignored, and so is a line outside ## Slices or inside a fence', () => {
  const bad = [
    `- slice 0 start ${A}`,
    `- slice 02 start ${A}`,
    `- slice 100 start ${A}`,
    `- slice 2 start ${A.toUpperCase()}`,
    `- slice 2 start ${A.slice(0, 39)}`,
    `- slice 2 start ${A}0`,
    `- slice 2 start ${A} We_b`,
    `- slice 2 start ${A} web extra`,
    '- slice 2 pr #0',
    '- slice 2 pr #012',
    '- slice 2 pr #1234567890',
    '- slice 2 pr 12',
  ];
  const r = sliceRecords(ledger(...bad));
  expect(r).toEqual({ starts: {}, prs: {} });
  const sha64 = 'c'.repeat(64);
  expect(startOf(sliceRecords(ledger(`- slice 4 start ${sha64}`)), 4)).toEqual({ sha: sha64 });
  const outside = ['# Ledger', '', '## Tasks', `- slice 2 start ${A}`, '', '## Rulings', '- Ruling: x', ''].join('\n');
  expect(sliceRecords(outside)).toEqual({ starts: {}, prs: {} });
  const fenced = ledger('```', `- slice 2 start ${A}`, '```', '<!--', `- slice 3 start ${B}`, '-->');
  expect(sliceRecords(fenced)).toEqual({ starts: {}, prs: {} });
  // a CRLF ledger reads the same
  expect(startOf(sliceRecords(ledger(`- slice 2 start ${A}`).replace(/\n/g, '\r\n')), 2)).toEqual({ sha: A });
});

it('risk:regression the writers append once: a start is kept as first written, a pr line is written again only when the number changes', () => {
  const text = ledger();
  const first = recordSliceStart(text, 2, A);
  expect(first).toContain(`## Slices\n- slice 2 start ${A}\n`);
  expect(recordSliceStart(first, 2, B)).toBeUndefined();
  expect(recordSliceStart(first, 2, A)).toBeUndefined();
  // another repository's slice 2 is another key
  const web = recordSliceStart(first, 2, B, 'web');
  expect(startOf(sliceRecords(web ?? ''), 2, 'web')).toEqual({ sha: B });
  expect(startOf(sliceRecords(web ?? ''), 2)).toEqual({ sha: A });
  const linked = recordSlicePr(first, 2, 12);
  expect(recordSlicePr(linked, 2, 12)).toBeUndefined();
  const moved = recordSlicePr(linked, 2, 13);
  expect(prOf(sliceRecords(moved ?? ''), 2)).toBe(13);
  expect((moved ?? '').match(/- slice 2 pr #/g)).toHaveLength(2);
  // an argument that would not read back is never written
  expect(recordSliceStart(text, 0, A)).toBeUndefined();
  expect(recordSliceStart(text, 2, A.slice(0, 7))).toBeUndefined();
  expect(recordSliceStart(text, 2, A, 'We_b')).toBeUndefined();
  expect(recordSlicePr(text, 2, 0)).toBeUndefined();
  // no text gives a record file (the section and the line, no ledger skeleton); no section appends it after one blank line
  expect(recordSliceStart(undefined, 2, A)).toBe(`## Slices\n- slice 2 start ${A}\n`);
  expect(recordSliceStart('# Ledger\n\n## Tasks\n- task 1 done abc1234\n', 3, A)).toBe(`# Ledger\n\n## Tasks\n- task 1 done abc1234\n\n## Slices\n- slice 3 start ${A}\n`);
  // the line goes at the end of the section, before the next heading
  const mid = ['# Ledger', '## Slices', `- slice 2 start ${A}`, '', '## Rulings', '- Ruling: x', ''].join('\n');
  expect(recordSlicePr(mid, 2, 5)).toBe(['# Ledger', '## Slices', `- slice 2 start ${A}`, '- slice 2 pr #5', '', '## Rulings', '- Ruling: x', ''].join('\n'));
});

it('risk:regression parseLedger fills Ledger.slices only when the section holds a valid line, so existing snapshots stay as they are', () => {
  const without = parseLedger('l.md', '# Ledger\n\n## Tasks\n- task 1 done abc1234\n\n## Slices\n- slice 0 start nonsense\n');
  expect('slices' in without).toBe(false);
  expect('slices' in parseLedger('l.md', '# Ledger\n\n## Tasks\n- task 1 done abc1234\n')).toBe(false);
  const withLines = parseLedger('l.md', ledger(`- slice 2 start ${A}`, '- slice 2 pr #12'));
  expect(withLines.slices).toEqual({ starts: { '2': [A] }, prs: { '2': [12] } });
  expect(withLines.done).toEqual({ '1': 'abc1234' });
});

// 22-27 (WR-01, reader): one record file per writing branch, merged with the ledger's own lines into Ledger.slices.
const C = 'c'.repeat(40);
const load = (files: Record<string, string>) => loadSnapshot({ files, tree: Object.keys(files).sort() });
const repo = (extra: Record<string, string>) => ({ 'accord/config.yml': CONFIG, 'accord/tickets/ST-9.md': laneTicket('ST-9'), ...extra });
const record = (...lines: string[]): string => ['## Slices', ...lines, ''].join('\n');

it('risk:regression a lane ticket reads its ledger lines and every record file into ledger.slices', () => {
  const snap = load(
    repo({
      'accord/tickets/ST-9/ledger.md': ledger(`- slice 2 start ${A}`),
      'accord/tickets/ST-9/slices/claim.md': record('- slice 1 pr #12'),
      'accord/tickets/ST-9/slices/3.md': record(`- slice 3 start ${B}`, '- slice 2 pr #14'),
    }),
  );
  const slices = workOf(snap, 'ST-9')?.ledger?.slices;
  expect(slices).toBeDefined();
  const r = slices ?? { starts: {}, prs: {} };
  expect(startOf(r, 2)).toEqual({ sha: A });
  expect(startOf(r, 3)).toEqual({ sha: B });
  expect(prOf(r, 1)).toBe(12);
  expect(prOf(r, 2)).toBe(14);
  // the ledger's own facts are still read (the memoised object is not touched)
  expect(workOf(snap, 'ST-9')?.ledger?.done).toEqual({ '1': 'abc1234' });
});

it('risk:regression a record file with no ledger.md still reads at ledger.slices, and lint says what it said without the file', () => {
  const bare = repo({});
  const withFile = repo({ 'accord/tickets/ST-9/slices/claim.md': record('- slice 1 pr #12') });
  const snap = load(withFile);
  expect(prOf(workOf(snap, 'ST-9')?.ledger?.slices ?? { starts: {}, prs: {} }, 1)).toBe(12);
  expect(workOf(snap, 'ST-9')?.ledger?.file).toBe('accord/tickets/ST-9/ledger.md');
  expect(lintSnapshot(snap).findings).toEqual(lintSnapshot(load(bare)).findings);
});

it('risk:parsing a file under slices/ with any other name is ignored, a missing ticket is an orphan, a ticket with no lane gives nothing', () => {
  const ignored = ['0', '01', '100', 'notes'].map((n) => `accord/tickets/ST-9/slices/${n}.md`).concat('accord/tickets/ST-9/slices/x/2.md');
  const snap = load(repo(Object.fromEntries(ignored.map((f) => [f, record(`- slice 2 start ${A}`)]))));
  expect(workOf(snap, 'ST-9')?.ledger).toBeUndefined();
  expect(snap.errors.filter((f) => f.rule === 'load.work-orphan')).toEqual([]);
  const orphan = load(repo({ 'accord/tickets/GONE/slices/2.md': record('- slice 2 pr #3') }));
  expect(orphan.errors.filter((f) => f.rule === 'load.work-orphan')).toEqual([
    { file: 'accord/tickets/GONE/slices/2.md', rule: 'load.work-orphan', reason: 'work record without a ticket: accord/tickets/GONE.md is missing' },
  ]);
  const old = load(repo({ 'accord/tickets/OLD.md': laneTicket('OLD', { lane: '' }), 'accord/tickets/OLD/slices/claim.md': record('- slice 1 pr #3') }));
  expect(old.work?.OLD).toBeUndefined();
  expect(old.errors.filter((f) => f.file.startsWith('accord/tickets/OLD/'))).toEqual([]);
});

it('risk:regression two files holding different starts for slice 2 read as a conflict, equal ones as the sha', () => {
  const two = load(repo({ 'accord/tickets/ST-9/slices/claim.md': record(`- slice 2 start ${A}`), 'accord/tickets/ST-9/slices/2.md': record(`- slice 2 start ${C}`) }));
  expect(startOf(workOf(two, 'ST-9')?.ledger?.slices ?? { starts: {}, prs: {} }, 2)).toEqual({ conflict: true });
  const same = load(repo({ 'accord/tickets/ST-9/slices/claim.md': record(`- slice 2 start ${A}`), 'accord/tickets/ST-9/slices/2.md': record(`- slice 2 start ${A}`) }));
  expect(startOf(workOf(same, 'ST-9')?.ledger?.slices ?? { starts: {}, prs: {} }, 2)).toEqual({ sha: A });
});

it('risk:regression the highest pull request number is the link: lines in any order read the same, a repeated number is one entry', () => {
  const r = sliceRecords(ledger('- slice 2 pr #14', '- slice 2 pr #12', '- slice 2 pr #14', '- slice 3 pr #5 web', '- slice 3 pr #5 web'));
  expect(prOf(r, 2)).toBe(14);
  expect(r.prs['2']).toEqual([12, 14]);
  expect(r.prs['3 web']).toEqual([5]);
  expect(prOf(sliceRecords(ledger('- slice 2 pr #12', '- slice 2 pr #14')), 2)).toBe(14);
  // merging record sets: starts in the order given, pull requests unique and ascending, a differing start stays a conflict
  const merged = mergeSliceRecords([sliceRecords(ledger(`- slice 2 start ${A}`, '- slice 2 pr #14')), sliceRecords(ledger(`- slice 2 start ${B}`, '- slice 2 pr #12', '- slice 2 pr #14'))]);
  expect(merged.prs['2']).toEqual([12, 14]);
  expect(merged.starts['2']).toEqual([A, B]);
  expect(startOf(merged, 2)).toEqual({ conflict: true });
});

it('risk:regression recordSlicePr writes nothing for a number the key already holds or is below, and adds a higher one', () => {
  const text = ledger('- slice 2 pr #14');
  expect(recordSlicePr(text, 2, 12)).toBeUndefined();
  expect(recordSlicePr(text, 2, 14)).toBeUndefined();
  const higher = recordSlicePr(text, 2, 15);
  expect(higher).toContain('- slice 2 pr #15');
  expect(prOf(sliceRecords(higher ?? ''), 2)).toBe(15);
  // another key is another link
  expect(recordSlicePr(text, 2, 12, 'web')).toContain('- slice 2 pr #12 web');
});

it('risk:regression on no text the writers produce a record file, never the ledger skeleton', () => {
  expect(recordSliceStart(undefined, 2, A)).toBe(`## Slices\n- slice 2 start ${A}\n`);
  expect(recordSlicePr(undefined, 1, 12)).toBe('## Slices\n- slice 1 pr #12\n');
  // the text of a record file is read back by the same reader
  expect(prOf(sliceRecords(recordSlicePr(undefined, 1, 12) ?? ''), 1)).toBe(12);
});

it('risk:parsing the record file path rule admits claim and 1 to 99 only, and sliceRecordFile refuses any other key', () => {
  for (const ok of ['claim', '1', '9', '10', '99']) expect(SLICE_RECORD_FILE.exec(`accord/tickets/ST-9/slices/${ok}.md`)?.[1]).toBe('ST-9');
  for (const bad of ['0', '01', '100', 'notes', 'Claim', 'claim2']) expect(SLICE_RECORD_FILE.test(`accord/tickets/ST-9/slices/${bad}.md`)).toBe(false);
  expect(SLICE_RECORD_FILE.test('accord/tickets/ST-9/slices/x/2.md')).toBe(false);
  expect(sliceRecordFile('ST-9', 'claim')).toBe('accord/tickets/ST-9/slices/claim.md');
  expect(sliceRecordFile('ST-9', 3)).toBe('accord/tickets/ST-9/slices/3.md');
  for (const bad of ['0', '100', '01', 'notes', '../x']) expect(() => sliceRecordFile('ST-9', bad)).toThrow();
});

it('risk:regression a line marked (closed) is read into closedPrs, never into prs, and the link is the highest unmarked number, else the highest marked one', () => {
  const only = sliceRecords(ledger('- slice 2 pr #21 (closed)'));
  expect(only.closedPrs).toEqual({ '2': [21] });
  expect(only.prs).toEqual({});
  expect(prOf(only, 2)).toBe(21);
  // an unmarked line wins over a marked one, whatever the numbers
  expect(prOf(sliceRecords(ledger('- slice 2 pr #21 (closed)', '- slice 2 pr #20')), 2)).toBe(20);
  expect(prOf(sliceRecords(ledger('- slice 2 pr #20', '- slice 2 pr #21 (closed)')), 2)).toBe(20);
  // with a repository name the mark follows it
  const named = sliceRecords(ledger('- slice 2 pr #21 tools (closed)', '- slice 2 pr #5 tools'));
  expect(named.closedPrs).toEqual({ '2 tools': [21] });
  expect(prOf(named, 2, 'tools')).toBe(5);
  expect(prOf(named, 2)).toBeUndefined();
  expect(sliceOfPr(only, 21)).toBe(2);
  // a malformed mark is no line at all
  expect(sliceRecords(ledger('- slice 2 pr #21 (Closed)', '- slice 2 pr #21(closed)', '- slice 2 pr #21 (closed) tools', '- slice 2 pr #21 (closed) (closed)'))).toEqual({ starts: {}, prs: {} });
});

it('risk:regression a record with no marked line reads as before: no closedPrs key, whatever is merged', () => {
  const plain = sliceRecords(ledger('- slice 2 pr #12'));
  expect(Object.keys(plain)).toEqual(['starts', 'prs']);
  expect(Object.keys(mergeSliceRecords([plain, sliceRecords(ledger('- slice 2 pr #14'))]))).toEqual(['starts', 'prs']);
  // marked lines of several files are unioned, unique and ascending
  const merged = mergeSliceRecords([sliceRecords(ledger('- slice 2 pr #21 (closed)', '- slice 3 pr #9 (closed)')), sliceRecords(ledger('- slice 2 pr #19 (closed)', '- slice 2 pr #21 (closed)', '- slice 2 pr #12'))]);
  expect(merged.closedPrs).toEqual({ '2': [19, 21], '3': [9] });
  expect(merged.prs).toEqual({ '2': [12] });
  expect(prOf(merged, 2)).toBe(12);
});

it('risk:regression recordSlicePr with closed writes the marked line once, and the unmarked line keeps the highest-number rule beside a marked one', () => {
  expect(recordSlicePr(undefined, 2, 21, undefined, { closed: true })).toBe('## Slices\n- slice 2 pr #21 (closed)\n');
  expect(recordSlicePr(undefined, 2, 21, 'tools', { closed: true })).toBe('## Slices\n- slice 2 pr #21 tools (closed)\n');
  const marked = ledger('- slice 2 pr #21 (closed)');
  expect(recordSlicePr(marked, 2, 21, undefined, { closed: true })).toBeUndefined();
  // the key already names 21 as an open or merged pull request: no marked copy
  expect(recordSlicePr(ledger('- slice 2 pr #21'), 2, 21, undefined, { closed: true })).toBeUndefined();
  // an unmarked line beside a marked one: the number a person links later is written even when it is lower
  const lower = recordSlicePr(marked, 2, 20);
  expect(lower).toContain('- slice 2 pr #20');
  expect(prOf(sliceRecords(lower ?? ''), 2)).toBe(20);
  // the unmarked rule is 22-27's: nothing for a number the unmarked lines hold or are below
  expect(recordSlicePr(ledger('- slice 2 pr #14', '- slice 2 pr #21 (closed)'), 2, 12)).toBeUndefined();
  expect(recordSlicePr(ledger('- slice 2 pr #14'), 2, 14)).toBeUndefined();
});

it('risk:parsing isSliceRecordSubject reads accord\'s record subjects through the subject kinds, each head with its own tail, and the old literal with either', () => {
  const config = { commits: { subjects: { slice_start: 'chore(accord): open {id}', slice_pr: 'chore(accord): link {id}' } } } as Parameters<typeof isSliceRecordSubject>[0];
  const yes = ['chore(accord): open ST-9 slice 2 start', 'chore(accord): link ST-9 slice 1 pr #11', 'accord: ST-9 slice 2 start', 'accord: ST-9 slice 1 pr #11', 'chore(accord): link ST-9 slice 99 pr #999999999'];
  for (const s of yes) expect(isSliceRecordSubject(config, 'ST-9', s), s).toBe(true);
  const no = [
    'chore(accord): link ST-9 slice 2 start',
    'chore(accord): open ST-9 slice 1 pr #11',
    'chore(accord): open ST-9 slice 0 start',
    'chore(accord): open ST-9 slice 02 start',
    'chore(accord): open ST-9 slice 100 start',
    'chore(accord): link ST-9 slice 1 pr #012',
    'chore(accord): link ST-9 slice 1 pr #0',
    'chore(accord): link ST-9 slice 1 pr #11 extra',
    'chore(accord): open ST-9 slice 2 start extra',
    'chore(accord): open ST-8 slice 2 start',
    'accord: ST-8 slice 2 start',
    'accord: ST-9 slice 2',
    'accord: ST-9 slice 2 start\nmore',
  ];
  for (const s of no) expect(isSliceRecordSubject(config, 'ST-9', s), s).toBe(false);
  // an empty config reads today's subjects, and nothing a team's template would have written
  expect(isSliceRecordSubject({}, 'ST-9', 'accord: ST-9 slice 2 start')).toBe(true);
  expect(isSliceRecordSubject({}, 'ST-9', 'chore(accord): open ST-9 slice 2 start')).toBe(false);
  // a legacy template stays accord's own
  const legacy = { commits: { subjects: { slice_pr: 'chore(accord): link {id}' }, legacy_subjects: { slice_pr: ['record: {id}'] } } } as Parameters<typeof isSliceRecordSubject>[0];
  expect(isSliceRecordSubject(legacy, 'ST-9', 'record: ST-9 slice 3 pr #7')).toBe(true);
  expect(isSliceRecordSubject(legacy, 'ST-9', 'record: ST-9 slice 3 start')).toBe(false);
});

it('risk:security an edit counts as dropping pull request lines only when pull request lines went and nothing else changed', () => {
  const two = ledger(`- slice 2 start ${A}`, '- slice 2 pr #22', '- slice 2 pr #30', '- slice 3 pr #31 web (closed)');
  const without = (...gone: string[]): string => two.split('\n').filter((l) => !gone.includes(l)).join('\n');
  expect(dropsOnlyPrLines(two, without('- slice 2 pr #30'))).toBe(true);
  expect(dropsOnlyPrLines(two, without('- slice 2 pr #30', '- slice 3 pr #31 web (closed)'))).toBe(true);
  // an editor that writes CRLF or cuts the last newline changes nothing
  expect(dropsOnlyPrLines(two, without('- slice 2 pr #30').replace(/\n/g, '\r\n').trimEnd())).toBe(true);
  expect(dropsOnlyPrLines(two, two), 'nothing went').toBe(false);
  expect(dropsOnlyPrLines(two, without(`- slice 2 start ${A}`)), 'a start line went').toBe(false);
  expect(dropsOnlyPrLines(two, without('- slice 2 pr #30', '- task 1 done abc1234')), 'another line went too').toBe(false);
  expect(dropsOnlyPrLines(two, without('- slice 2 pr #30') + 'more\n'), 'a line was added').toBe(false);
  expect(dropsOnlyPrLines(two, two.replace('#30', '#29')), 'a line was changed').toBe(false);
});
