// Closing a cycle in core: every answer checked, turned into edits, and the work a close leaves where it is named.
import { describe, expect, it } from 'vitest';
import { closeEdits, closeProblems, leftAtClose, loadSnapshot, markDropped, parseCycle, setFrontmatterKey, unfinishedChildren } from '../src/index.js';
import type { CloseAnswers } from '../src/index.js';
import { CONFIG, done, laneTicket, P } from '../../../test/helpers/lane.js';
import type { Files } from '../../../test/helpers/lane.js';

const CYCLE = 'accord/cycles/w50.md';
const NEXT = 'accord/cycles/w51.md';

const cycleText = (name: string, goals: string[], body = 'Ship the export.\n'): string =>
  ['---', `name: ${name}`, 'start: 2026-12-07', 'end: 2026-12-18', `goals: [${goals.join(', ')}]`, '---', '', body].join('\n');

/** A goal epic with a `## Done when` line. */
const epic = (id: string, status = 'open', extra: string[] = []): string => laneTicket(id, { lane: 'S', frontmatter: [`status: ${status}`, ...extra], body: '## Understood\nExport for everyone.\n\n## Done when\nThe team can ship the export.\n' }).replace('type: story', 'type: epic');
const child = (id: string, status: string, parent: string): string => laneTicket(id, { frontmatter: [`status: ${status}`, `parent: "${parent}"`] });

/** The snapshot of the default branch holding `files` and the cycle file `w50` with `goals`, the tree naming each of `archived` under accord/archive/. */
function repo(files: Files, goals: string[], archived: string[] = []) {
  const all: Files = { 'accord/config.yml': CONFIG, [CYCLE]: cycleText('w50', goals), ...files };
  return { def: loadSnapshot({ files: all, tree: [...Object.keys(all), ...archived.map((id) => `accord/archive/${id}.md`)] }), texts: all };
}
const cycleOf = (goals: string[]) => parseCycle(CYCLE, cycleText('w50', goals));
const answers = (a: Partial<CloseAnswers> = {}): CloseAnswers => ({ done: [], carry: [], drop: {}, ...a });
const has = (problems: string[], ...words: string[]): boolean => problems.some((p) => words.every((w) => p.includes(w)));

describe('closeProblems', () => {
  const goals = ['E-1', 'E-2', 'E-3'];
  const { def } = repo({ [P('E-1')]: epic('E-1'), [P('E-2')]: epic('E-2'), [P('E-3')]: epic('E-3') }, goals);
  const cycle = cycleOf(goals);
  const fine = (a: Partial<CloseAnswers> = {}): CloseAnswers => answers({ done: ['E-1'], carry: ['E-2'], drop: { 'E-3': 'no longer needed' }, next: { name: 'w51', start: '2026-12-21', end: '2027-01-01' }, ...a });

  it('risk:complex-branching one answer for every goal, a next cycle and a one-line reason give no problem', () => {
    expect(closeProblems(def, cycle, fine())).toEqual([]);
  });

  it('risk:complex-branching a goal with no answer, a goal answered twice and an id that is no goal are each named', () => {
    expect(has(closeProblems(def, cycle, fine({ done: [] })), 'E-1', 'no answer')).toBe(true);
    const twice = closeProblems(def, cycle, fine({ carry: ['E-1', 'E-2'] }));
    expect(has(twice, 'E-1', 'twice')).toBe(true);
    expect(twice.filter((p) => p.includes('twice'))).toHaveLength(1);
    expect(has(closeProblems(def, cycle, fine({ done: ['E-1', 'E-9'] })), 'E-9', 'no goal')).toBe(true);
    expect(has(closeProblems(def, cycle, fine({ drop: { 'E-3': 'x', 'E-1': 'y' } })), 'E-1', 'twice')).toBe(true);
  });

  it('risk:security an id that fails SAFE_ID is named as unsafe, escaped, before anything else is said about it', () => {
    const problems = closeProblems(def, cycle, fine({ done: ['E-1', '../E-1'] }));
    expect(has(problems, '"../E-1"', 'not a safe ticket id')).toBe(true);
    expect(problems.some((p) => p.includes('no goal') && p.includes('../E-1'))).toBe(false);
    expect(has(closeProblems(def, cycle, fine({ drop: { 'E-3': 'x', 'E-2\nE-9': 'y' }, carry: [] })), '\\n', 'not a safe ticket id')).toBe(true);
  });

  it('risk:complex-branching a carry with no next, a next equal to the cycle or outside the name rule, and a closed cycle are each named', () => {
    expect(has(closeProblems(def, cycle, fine({ next: undefined })), 'next cycle')).toBe(true);
    expect(has(closeProblems(def, cycle, fine({ next: { name: 'w50', start: '2026-12-21', end: '2027-01-01' } })), 'w50', 'next')).toBe(true);
    for (const name of ['W51', 'w 51', '../w51', '-w51', '']) expect(has(closeProblems(def, cycle, fine({ next: { name, start: '2026-12-21', end: '2027-01-01' } })), 'cycle name'), name).toBe(true);
    const closed = parseCycle(CYCLE, cycleText('w50', goals, '## Report\n\nClosed.\n'));
    expect(has(closeProblems(def, closed, fine()), 'already closed')).toBe(true);
  });

  it('risk:complex-branching a new next cycle needs both days, each a real day, the end not before the start; an existing next keeps its own days', () => {
    expect(has(closeProblems(def, cycle, fine({ next: { name: 'w51' } })), '--next-start')).toBe(true);
    expect(has(closeProblems(def, cycle, fine({ next: { name: 'w51', start: '2026-12-21' } })), '--next-end')).toBe(true);
    expect(has(closeProblems(def, cycle, fine({ next: { name: 'w51', start: '2026-12-7', end: '2027-01-01' } })), 'YYYY-MM-DD')).toBe(true);
    expect(has(closeProblems(def, cycle, fine({ next: { name: 'w51', start: '2026-02-30', end: '2027-01-01' } })), 'no day of the calendar')).toBe(true);
    expect(has(closeProblems(def, cycle, fine({ next: { name: 'w51', start: '2027-01-02', end: '2027-01-01' } })), 'before start')).toBe(true);
    expect(has(closeProblems(def, cycle, fine({ next: { name: 'w51', start: '2026-12-21\ngoals: [X-1]', end: '2027-01-01' } })), '--next-start', 'YYYY-MM-DD')).toBe(true);
    const existing = { name: 'w51', text: cycleText('w51', ['E-8']) };
    expect(closeProblems(def, cycle, fine({ next: existing }))).toEqual([]);
    expect(has(closeProblems(def, cycle, fine({ next: { ...existing, start: '2026-12-21', end: '2027-01-01' } })), 'already exists')).toBe(true);
    expect(has(closeProblems(def, cycle, fine({ next: { name: 'w51', text: cycleText('w51', ['E-8'], '## Report\n') } })), 'w51', 'already closed')).toBe(true);
    expect(has(closeProblems(def, cycle, fine({ next: { name: 'w51', text: '---\nname: w51\nbogus: 1\n---\n' } })), 'w51', 'does not read')).toBe(true);
  });

  it('risk:security a reason that is empty, holds a line break or a control character, or opens a heading is refused', () => {
    for (const reason of ['', '   ', 'two\nlines', 'a\r\nb', 'one\u2028two', 'bell\u0007', '## Done when']) {
      expect(has(closeProblems(def, cycle, fine({ drop: { 'E-3': reason } })), 'E-3', 'reason'), JSON.stringify(reason)).toBe(true);
    }
    expect(closeProblems(def, cycle, fine({ drop: { 'E-3': 'the owner moved the date: see #12' } }))).toEqual([]);
  });

  it('risk:security a reason that holds a bidi override, a zero-width mark, a soft hyphen or a C1 control character is refused', () => {
    for (const reason of ['fine \u202Esdrawkcab', 'zero\u200Bwidth', 'soft\u00ADhyphen', 'isolate \u2066x', 'next\u0085line', 'tag \u{E0041}']) {
      expect(has(closeProblems(def, cycle, fine({ drop: { 'E-3': reason } })), 'E-3', 'reason'), JSON.stringify(reason)).toBe(true);
    }
  });

  it('risk:complex-branching a done or carry answer for a goal already dropped, and a drop for a goal already closed, are refused', () => {
    const { def: held } = repo({ [P('E-1')]: epic('E-1', 'dropped'), [P('E-2')]: epic('E-2', 'closed'), [P('E-3')]: epic('E-3') }, goals);
    expect(has(closeProblems(held, cycle, fine({ done: ['E-1'], carry: ['E-2'] })), 'E-1', 'already dropped')).toBe(true);
    expect(has(closeProblems(held, cycle, fine({ done: [], carry: ['E-1', 'E-2'], drop: { 'E-3': 'x' } })), 'E-1', 'already dropped')).toBe(true);
    expect(has(closeProblems(held, cycle, fine({ done: ['E-1'], carry: [], drop: { 'E-2': 'x', 'E-3': 'y' } })), 'E-2', 'already closed')).toBe(true);
    expect(closeProblems(held, cycle, fine({ done: ['E-2'], carry: [], drop: { 'E-1': 'x', 'E-3': 'y' } }))).toEqual([]);
  });

  it('risk:complex-branching a goal that is archived may be answered done; a goal with no ticket at all may not be closed or dropped', () => {
    const { def: moved } = repo({ [P('E-2')]: epic('E-2'), [P('E-3')]: epic('E-3') }, goals, ['E-1']);
    expect(closeProblems(moved, cycle, fine())).toEqual([]);
    const { def: none } = repo({ [P('E-2')]: epic('E-2'), [P('E-3')]: epic('E-3') }, goals);
    expect(has(closeProblems(none, cycle, fine()), 'E-1', 'no ticket')).toBe(true);
    expect(has(closeProblems(moved, cycle, fine({ done: [], carry: ['E-1', 'E-2'], drop: { 'E-3': 'x' } })), 'E-1')).toBe(false);
    expect(has(closeProblems(moved, cycle, fine({ done: ['E-2'], carry: [], drop: { 'E-1': 'x', 'E-3': 'y' } })), 'E-1', 'no ticket')).toBe(true);
  });
});

describe('closeEdits', () => {
  const goals = ['E-1', 'E-2', 'E-3'];
  const base = (): Files => ({ [P('E-1')]: epic('E-1'), [P('E-2')]: epic('E-2'), [P('E-3')]: epic('E-3'), [P('S-1')]: child('S-1', 'open', 'E-2') });
  const new51 = { name: 'w51', start: '2026-12-21', end: '2027-01-01' };

  it('risk:complex-branching a done goal gets status closed and nothing else changes; a goal already closed is left as it is', () => {
    const { def, texts } = repo({ ...base(), [P('E-2')]: epic('E-2', 'closed') }, goals);
    const out = closeEdits(def, cycleOf(goals), answers({ done: ['E-1', 'E-2'], drop: { 'E-3': 'no longer needed' }, texts }), '2026-12-18');
    expect(out.files[P('E-1')]).toBe(setFrontmatterKey(texts[P('E-1')], 'status', 'closed'));
    expect(Object.hasOwn(out.files, P('E-2'))).toBe(false);
    expect(out.closed).toEqual(['E-1']);
  });

  it('risk:complex-branching a dropped goal is the epic text through markDropped with its reason, and its children are not touched', () => {
    const { def, texts } = repo(base(), goals);
    const out = closeEdits(def, cycleOf(goals), answers({ done: ['E-1'], carry: ['E-2'], drop: { 'E-3': 'no longer needed' }, next: new51, texts }), '2026-12-18');
    expect(out.files[P('E-3')]).toBe(markDropped(texts[P('E-3')], 'no longer needed'));
    expect(out.files[P('E-3')]).toContain('status: "dropped"');
    expect(out.dropped).toEqual(['E-3']);
    expect(Object.keys(out.files).sort()).toEqual([CYCLE, NEXT, P('E-1'), P('E-3')].sort());
  });

  it('risk:complex-branching a carry writes a new next cycle file with its name, days and the carried goals, and edits no ticket', () => {
    const { def, texts } = repo(base(), goals);
    const out = closeEdits(def, cycleOf(goals), answers({ done: ['E-1'], carry: ['E-2'], drop: { 'E-3': 'x' }, next: new51, texts }), '2026-12-18');
    expect(out.files[NEXT]).toBe('---\nname: w51\nstart: 2026-12-21\nend: 2027-01-01\ngoals: [E-2]\n---\n');
    expect(parseCycle(NEXT, out.files[NEXT]).problems).toEqual([]);
    expect(Object.hasOwn(out.files, P('E-2'))).toBe(false);
    expect(Object.hasOwn(out.files, P('S-1'))).toBe(false);
    expect(out.next).toEqual({ path: NEXT, isNew: true });
    expect(out.carried).toEqual(['E-2']);
  });

  it('risk:complex-branching a carry into an existing next cycle adds the id once to its goals and leaves the rest of the file', () => {
    const { def, texts } = repo(base(), goals);
    const text = cycleText('w51', ['E-8'], 'Next up.\n');
    const out = closeEdits(def, cycleOf(goals), answers({ done: ['E-1'], carry: ['E-2'], drop: { 'E-3': 'x' }, next: { name: 'w51', text }, texts }), '2026-12-18');
    expect(parseCycle(NEXT, out.files[NEXT]).goals).toEqual(['E-8', 'E-2']);
    expect(out.files[NEXT]).toContain('Next up.');
    expect(out.next).toEqual({ path: NEXT, isNew: false });

    const listed = closeEdits(def, cycleOf(goals), answers({ done: ['E-1'], carry: ['E-2'], drop: { 'E-3': 'x' }, next: { name: 'w51', text: cycleText('w51', ['E-2', 'E-8']) }, texts }), '2026-12-18');
    expect(Object.hasOwn(listed.files, NEXT)).toBe(false);
    expect(listed.next).toEqual({ path: NEXT, isNew: false });
  });

  it('risk:complex-branching the report names each group, with none for an empty one, the carried goal with its next cycle and the dropped goal with its reason', () => {
    const { def, texts } = repo(base(), goals);
    const all = closeEdits(def, cycleOf(goals), answers({ done: ['E-1'], carry: ['E-2'], drop: { 'E-3': 'no longer needed' }, next: new51, texts }), '2026-12-18').files[CYCLE];
    expect(all).toBe(
      cycleText('w50', goals).trimEnd() +
        '\n\n## Report\n\nClosed on 2026-12-18 by accord cycle close.\n\n- Goals done: E-1 "Export"\n- Goals carried: E-2 "Export" (to w51)\n- Goals dropped: E-3 "Export" (no longer needed)\n',
    );
    const only = repo({ [P('E-1')]: epic('E-1') }, ['E-1']);
    const doneOnly = closeEdits(only.def, cycleOf(['E-1']), answers({ done: ['E-1'], texts: only.texts }), '2026-12-18').files[CYCLE];
    expect(doneOnly).toContain('- Goals done: E-1 "Export"\n- Goals carried: none\n- Goals dropped: none\n');
    expect(parseCycle(CYCLE, doneOnly).closed).toBe(true);
  });

  it('risk:regression a file that used CRLF keeps it, and a title with a quote or control character is written escaped on one line', () => {
    const odd = laneTicket('E-1', { lane: 'S', frontmatter: ['status: open'], body: '## Done when\nx\n' }).replace('type: story', 'type: epic').replace('title: "Export"', 'title: "Say \\"hi\\"\\u0007"');
    const files: Files = { [P('E-1')]: odd, [CYCLE]: cycleText('w50', ['E-1']).replace(/\n/g, '\r\n') };
    const { def, texts } = repo(files, ['E-1']);
    const out = closeEdits(def, parseCycle(CYCLE, files[CYCLE]), answers({ done: ['E-1'], texts }), '2026-12-18').files[CYCLE];
    expect(out.replace(/\r\n/g, '')).not.toContain('\n');
    expect(out).toContain('- Goals done: E-1 "Say \\"hi\\"\\u0007"\r\n');
  });

  it('risk:security a goal title with a bidi override, a line separator or a C1 control character is written escaped, so the report holds none of them', () => {
    const odd = laneTicket('E-1', { lane: 'S', frontmatter: ['status: open'], body: '## Done when\nx\n' }).replace('type: story', 'type: epic').replace('title: "Export"', 'title: "Ship \\u202Esdrawkcab \\u2028 \\u009B \\u200B"');
    const files: Files = { [P('E-1')]: odd, [CYCLE]: cycleText('w50', ['E-1']) };
    const { def, texts } = repo(files, ['E-1']);
    expect(def.tickets['E-1'].frontmatter?.title).toContain('\u202E');
    const out = closeEdits(def, parseCycle(CYCLE, files[CYCLE]), answers({ done: ['E-1'], texts }), '2026-12-18').files[CYCLE];
    expect(out).not.toMatch(/[\u202E\u2028\u009B\u200B]/);
    expect(out).toContain('- Goals done: E-1 "Ship <U+202E>sdrawkcab <U+2028> <U+009B> <U+200B>"\n');
  });

  it('risk:regression a close never writes a cycle key and never edits a ticket that is not a goal', () => {
    const { def, texts } = repo({ ...base(), [P('E-4')]: epic('E-4') }, goals);
    const out = closeEdits(def, cycleOf(goals), answers({ done: ['E-1'], carry: ['E-2'], drop: { 'E-3': 'x' }, next: new51, texts }), '2026-12-18');
    for (const [path, text] of Object.entries(out.files)) {
      if (path.startsWith('accord/tickets/')) expect(text, path).not.toMatch(/^cycle\s*:/m);
    }
    const tickets = Object.keys(out.files).filter((p) => p.startsWith('accord/tickets/'));
    expect(tickets.every((p) => goals.some((g) => P(g) === p))).toBe(true);
    expect(() => closeEdits(def, cycleOf(goals), answers({ done: ['E-1'], texts }), '2026-12-18')).toThrow('no answer');
  });
});

describe('the work a close leaves where it is', () => {
  it('risk:complex-branching the unfinished children of a dropped goal are named with their status in id order, and none is edited or carried', () => {
    const files: Files = { [P('E-2')]: epic('E-2'), [P('E-3')]: epic('E-3'), [P('S-10')]: child('S-10', 'dropped', 'E-3'), [P('S-11')]: child('S-11', 'closed', 'E-3'), [P('S-8')]: child('S-8', 'draft', 'E-3'), [P('S-7')]: child('S-7', 'open', 'E-3') };
    done(files, 'S-9', { frontmatter: ['status: open', 'parent: "E-3"'] });
    files[P('S-12')] = child('S-12', 'open', 'E-2');
    const { def, texts } = repo(files, ['E-2', 'E-3']);
    expect(unfinishedChildren(def, 'E-3')).toEqual([
      { id: 'S-7', status: 'open' },
      { id: 'S-8', status: 'draft' },
    ]);
    expect(unfinishedChildren(def, 'E-9')).toEqual([]);
    const out = closeEdits(def, cycleOf(['E-2', 'E-3']), answers({ carry: ['E-2'], drop: { 'E-3': 'no longer needed' }, next: { name: 'w51', start: '2026-12-21', end: '2027-01-01' }, texts }), '2026-12-18');
    for (const id of ['S-7', 'S-8', 'S-9', 'S-10', 'S-11']) expect(Object.hasOwn(out.files, P(id)), id).toBe(false);
    expect(parseCycle(NEXT, out.files[NEXT]).goals).toEqual(['E-2']);
  });

  it('risk:complex-branching the edited goals whose default-branch frontmatter holds approved_hash, verified or ac_hash are named with the first such key', () => {
    const { def } = repo(
      {
        [P('E-1')]: epic('E-1'),
        [P('E-5')]: epic('E-5', 'open', ['approved_hash: "fnv1a64:0000000000000001"', 'verified: [ac-1]']),
        [P('E-6')]: epic('E-6', 'open', ['verified: []']),
        [P('E-7')]: epic('E-7', 'open', ['ac_hash: "fnv1a64:0000000000000002"']),
      },
      ['E-1', 'E-5', 'E-6', 'E-7'],
    );
    expect(leftAtClose(def, ['E-7', 'E-1', 'E-5', 'E-6', 'E-9'])).toEqual([
      { id: 'E-5', key: 'approved_hash' },
      { id: 'E-6', key: 'verified' },
      { id: 'E-7', key: 'ac_hash' },
    ]);
    expect(leftAtClose(def, ['E-1'])).toEqual([]);
  });
});
