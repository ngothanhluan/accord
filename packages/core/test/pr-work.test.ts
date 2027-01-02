// The work record of pull requests (pr/work.ts): what a file may hold, what a new draft replaces and what the bounds drop. The file's text goes out in the owner's name after a yes, so every field is checked.
import { describe, expect, it } from 'vitest';
import { answeredBy, emptyWork, formatWork, itemKey, parseWork, withDismissed, withHeld, withListed, withLoop, withoutDismissed, withoutHeld, withSelf, withShown, WORK_HELD_MAX, WORK_PULLS_MAX } from '../src/index.js';
import type { HeldReply, PrLoop, PrWork } from '../src/index.js';

const draft = (keys: string[], over: Partial<HeldReply> = {}): HeldReply => ({ keys, kind: 'declined', body: 'no', at: '2027-01-01T10:00:00.000Z', ...over });
const M = '0123456789abcdef';
const A = `discussion_r101:101:${M}`;
const B = `issuecomment-900:900:${M}`;
const C = `pullrequestreview-7:7:${M}`;
const PULL = 'acme/app#12';
const heldOf = (work: PrWork, pull = PULL): string[] => (work.pulls[pull]?.held ?? []).map((h) => `${h.keys.join(' ')} ${h.body}`);
const one = (work: PrWork, keys: string[], body: string): PrWork => withHeld(work, PULL, 'T-1', draft(keys, { body }), false);

it('risk:parsing a key is a comment ref, the id of its newest comment and the mark of its text, and nothing else', () => {
  expect(itemKey(A)).toEqual({ ref: 'discussion_r101', last: 101, mark: M });
  expect(itemKey(`issuecomment-900:901:${M}`)).toEqual({ ref: 'issuecomment-900', last: 901, mark: M });
  for (const no of ['discussion_r101', 'discussion_r101:101', `discussion_r101:0:${M}`, `thread:101:${M}`, `../x:1:${M}`, `discussion_r101:1:${M} 2`, 'discussion_r101:101:abc', '']) expect(itemKey(no), no).toBeUndefined();
});

it('risk:regression a record comes back from its text as it was written', () => {
  const work = withListed(withHeld(one(emptyWork(), [A], 'first'), 'other/lib#3', 'T-2', draft([B, C], { kind: 'fixed', commit: 'a'.repeat(40) }), true), PULL, '2027-01-01T10:00:00.000Z');
  expect(parseWork(formatWork(work))).toEqual({ work, whole: true });
  expect(work.pulls['other/lib#3'].closed).toBe(true);
  expect(work.pulls[PULL].listed).toBe('2027-01-01T10:00:00.000Z');
});

it('risk:data-loss no text makes the reader throw, and what it drops is told, so the file is not written over', () => {
  expect(parseWork(undefined)).toEqual({ work: emptyWork(), whole: true });
  for (const text of ['', '{', 'null', '[]', '"x"', '{"version":2,"pulls":{}}', '{"version":1}', '{"version":1,"pulls":[]}']) expect(parseWork(text), text).toEqual({ work: emptyWork(), whole: false });

  const good = draft([A]);
  const bad: unknown[] = [null, 'x', {}, { ...good, keys: [] }, { ...good, keys: ['x'] }, { ...good, kind: 'merge' }, { ...good, body: '' }, { ...good, body: 'x'.repeat(60_001) }, { ...good, commit: 'HEAD' }, { ...good, at: 3 }];
  for (const entry of bad) {
    const read = parseWork(JSON.stringify({ version: 1, pulls: { [PULL]: { ticket: 'T-1', at: good.at, held: [good, entry] } } }));
    expect([heldOf(read.work), read.whole], JSON.stringify(entry)?.slice(0, 80)).toEqual([[`${A} no`], false]);
  }
  for (const [key, pull] of [['__proto__', { ticket: 'T-1', at: 'x', held: [] }], ['acme/app', { ticket: 'T-1', at: 'x', held: [] }], [PULL, { at: 'x', held: [] }], [PULL, { ticket: 'T-1', at: 'x' }]] as const) {
    expect(parseWork(`{"version":1,"pulls":{${JSON.stringify(key)}:${JSON.stringify(pull)}}}`), key).toEqual({ work: emptyWork(), whole: false });
  }
  // a field it does not know is dropped and costs no draft
  const extra = parseWork(JSON.stringify({ version: 1, more: 1, pulls: { [PULL]: { ticket: 'T-1', at: good.at, more: {}, held: [{ ...good, note: 'x' }] } } }));
  expect(extra).toEqual({ work: { version: 1, pulls: { [PULL]: { ticket: 'T-1', at: good.at, held: [good] } } }, whole: true });
});

it('risk:data-loss the accounts that posted a reply stay through every change of the drafts, and only a login is kept', () => {
  const noted = withSelf(withSelf(one(emptyWork(), [A], 'first'), 'claude[bot]'), 'claude[bot]');
  const after = withoutHeld(withListed(one(noted, [B], 'second'), PULL, '2027-01-01T10:00:00.000Z'), PULL, () => true);
  expect(after).toEqual({ version: 1, pulls: {}, selves: ['claude[bot]'] });
  expect(parseWork(formatWork(after))).toEqual({ work: after, whole: true });
  expect(withSelf(after, 'two words\n## item')).toEqual(after);
  expect(['a', 'b', 'c', 'd', 'e', 'f'].reduce(withSelf, emptyWork()).selves).toEqual(['b', 'c', 'd', 'e', 'f']);
  expect(parseWork('{"version":1,"pulls":{},"selves":["ok",7,"no no"]}')).toEqual({ work: { version: 1, pulls: {}, selves: ['ok'] }, whole: true });
});

describe('what a new draft replaces', () => {
  it('risk:data-loss a draft for the same item takes its place, and one that answers another item too stays', () => {
    expect(heldOf(one(one(emptyWork(), [A], 'old'), [`discussion_r101:205:${M}`], 'new'))).toEqual([`discussion_r101:205:${M} new`]);
    expect(heldOf(one(one(emptyWork(), [B], 'old'), [B, C], 'both'))).toEqual([`${B} ${C} both`]);
    expect(heldOf(one(one(emptyWork(), [B, C], 'both'), [B], 'one'))).toEqual([`${B} ${C} both`, `${B} one`]);
    expect(heldOf(one(one(emptyWork(), [A], 'a'), [B], 'b'))).toEqual([`${A} a`, `${B} b`]);
  });

  it('risk:regression a posted reply removes the drafts that answer nothing else, and a pull request with none left', () => {
    const work = one(one(one(emptyWork(), [A], 'a'), [B], 'b'), [B, C], 'bc');
    expect(heldOf(withoutHeld(work, PULL, answeredBy(draft([B]))))).toEqual([`${A} a`, `${B} ${C} bc`]);
    expect(withoutHeld(work, PULL, () => true).pulls).toEqual({});
    expect(withoutHeld(work, 'other/lib#1', () => true)).toBe(work);
  });
});

it(`risk:boundary the record keeps ${WORK_PULLS_MAX} pull requests, the oldest closed ones going first and never the one just written`, () => {
  const at = (n: number): string => new Date(Date.UTC(2027, 0, 1, 0, n)).toISOString();
  let work = emptyWork();
  for (let n = 1; n <= WORK_PULLS_MAX; n++) work = withHeld(work, `acme/app#${n}`, 'T-1', draft([A], { at: at(n) }), n === 20 || n === 30);
  const added = (w: PrWork, n: number, closed = false): PrWork => withHeld(w, `acme/app#${n}`, 'T-1', draft([A], { at: at(n) }), closed);
  const gone = (w: PrWork): number[] => Array.from({ length: WORK_PULLS_MAX }, (_, i) => i + 1).filter((n) => w.pulls[`acme/app#${n}`] === undefined);

  const first = added(work, 101, true);
  expect([Object.keys(first.pulls).length, gone(first), first.pulls['acme/app#101'] !== undefined]).toEqual([WORK_PULLS_MAX, [20], true]);
  const second = added(first, 102);
  expect([gone(second), second.pulls['acme/app#101'] !== undefined]).toEqual([[20, 30], true]);
  // no merged or closed one of the first fifty is left: the added closed one goes, and only then the oldest open one
  const third = added(second, 103);
  expect([gone(third), third.pulls['acme/app#101']]).toEqual([[20, 30], undefined]);
  expect(gone(added(third, 104))).toEqual([1, 20, 30]);
});

it(`risk:boundary a pull request keeps its ${WORK_HELD_MAX} newest drafts`, () => {
  let work = emptyWork();
  for (let n = 1; n <= WORK_HELD_MAX + 2; n++) work = one(work, [`issuecomment-${n}:${n}:${M}`], String(n));
  expect(work.pulls[PULL].held.length).toBe(WORK_HELD_MAX);
  expect(work.pulls[PULL].held[0].body).toBe('3');
});

it('risk:data-loss a dismissed draft leaves the record, its item is kept as dismissed through every later write and read', () => {
  const work = one(one(emptyWork(), [A], 'first'), [B], 'second');
  const gone = withDismissed(work, PULL, (h) => h.body === 'first', [A]);
  expect([heldOf(gone), gone.pulls[PULL].dismissed]).toEqual([[`${B} second`], [A]]);
  // the last draft leaving takes the pull request away only when nothing was dismissed on it
  const empty = withoutHeld(gone, PULL, () => true);
  expect(empty.pulls[PULL].dismissed).toEqual([A]);
  expect(parseWork(formatWork(empty))).toEqual({ work: empty, whole: true });
  expect(one(empty, [C], 'third').pulls[PULL].dismissed).toEqual([A]);
  expect(parseWork(JSON.stringify({ version: 1, pulls: { [PULL]: { ticket: 'T-1', at: 'x', dismissed: ['nonsense', A], held: [] } } })).work.pulls[PULL].dismissed).toEqual([A]);
});

it('risk:regression a new draft for a dismissed item lifts the dismissal, so that the item counts as drafted again', () => {
  const dismissed = withDismissed(one(one(emptyWork(), [A], 'first'), [B], 'second'), PULL, () => true, [A, B]);
  const again = one(dismissed, [`discussion_r101:102:${M}`], 'again');
  expect([again.pulls[PULL].dismissed, heldOf(again).length]).toEqual([[B], 1]);
  expect(one(again, [B], 'also').pulls[PULL].dismissed).toBeUndefined();
});

it('risk:data-loss a pull request with no draft left goes before one that still holds a draft', () => {
  const at = (n: number): string => new Date(Date.UTC(2027, 0, 1, 0, n)).toISOString();
  let work = withHeld(emptyWork(), 'acme/app#1', 'T-1', draft([A], { at: at(1) }), false);
  for (let n = 2; n <= WORK_PULLS_MAX; n++) work = withDismissed(withHeld(work, `acme/app#${n}`, 'T-1', draft([A], { at: at(n) }), false), `acme/app#${n}`, () => true, [A]);
  const over = withHeld(work, 'acme/app#101', 'T-1', draft([A], { at: at(101) }), false);
  expect([heldOf(over, 'acme/app#1').length, over.pulls['acme/app#2'], Object.keys(over.pulls).length]).toEqual([1, undefined, WORK_PULLS_MAX]);
});

const AT = '2027-01-01T11:00:00.000Z';
const HEAD = 'a'.repeat(40);
const loop: PrLoop = {
  bot: 'copilot',
  rounds: [
    { head: HEAD, after: 0, level: 'balanced', used: 'balanced', review: 9_000_000_101 },
    { head: 'b'.repeat(40), after: 9_000_000_101 },
  ],
  until: 10,
  yes: true,
  declined: [{ key: A, path: 'src/a.ts', line: 3, reason: 'the value is checked\nby the caller' }, { key: C, reason: 'not so' }],
  closed: true,
};
const open: PrLoop = { bot: 'copilot', rounds: [{ head: HEAD, after: 0, level: 'lite' }] };
const withEntry = (value: unknown): ReturnType<typeof parseWork> => parseWork(JSON.stringify({ version: 1, pulls: { [PULL]: { ticket: 'T-1', at: AT, held: [draft([A])], loop: value } } }));

describe('the loop of a pull request', () => {
  it('risk:regression a record with a loop, its rounds, its yes and its declined items comes back as it was written', () => {
    const work = withLoop(one(emptyWork(), [A], 'first'), PULL, 'T-1', AT, loop);
    expect(parseWork(formatWork(work))).toEqual({ work, whole: true });
    expect(work.pulls[PULL].loop).toEqual(loop);
    // a pull request with no draft gets an entry for its loop, and loses it again when the round it was made for is taken back
    const alone = withLoop(emptyWork(), PULL, 'T-1', AT, open);
    expect(parseWork(formatWork(alone))).toEqual({ work: { version: 1, pulls: { [PULL]: { ticket: 'T-1', at: AT, loop: open, held: [] } } }, whole: true });
    expect(withLoop(alone, PULL, 'T-1', AT, undefined).pulls).toEqual({});
    expect(withLoop(work, PULL, 'T-1', AT, undefined).pulls[PULL]).toEqual({ ticket: 'T-1', at: AT, held: work.pulls[PULL].held });
    // what the owner was last shown out of the ledger outlives a round that is taken back
    const shown = withLoop(withShown(emptyWork(), PULL, 'T-1', AT, [M]), PULL, 'T-1', AT, open);
    expect(withLoop(shown, PULL, 'T-1', AT, undefined).pulls[PULL]).toEqual({ ticket: 'T-1', at: AT, shown: [M], held: [] });
  });

  it('risk:data-loss a broken loop is dropped, the held replies stay, and the file is not written over', () => {
    const round = { head: HEAD, after: 0 };
    const broken: unknown[] = [null, 'x', [], {}, { bot: 'copilot' }, { bot: 'two words', rounds: [] }, { bot: 'copilot', rounds: {} }, { bot: 'copilot', rounds: [round, null] },
      { bot: 'copilot', rounds: [round, { head: 'HEAD', after: 0 }] }, { bot: 'copilot', rounds: [round, { head: HEAD }] }, { bot: 'copilot', rounds: [{ head: HEAD, after: -1 }] }];
    for (const value of broken) {
      const read = withEntry(value);
      expect([read.whole, read.work.pulls[PULL].loop, heldOf(read.work)], JSON.stringify(value)).toEqual([false, undefined, [`${A} no`]]);
    }
  });

  it('risk:consent a field of a loop that does not read is dropped on the side that spends and posts nothing', () => {
    const read = withEntry({
      bot: 'copilot',
      more: 1,
      until: '99',
      yes: 'true',
      closed: 'true',
      rounds: [{ head: HEAD, after: 0, level: 'turbo', used: 'two words', review: 'x', more: 1 }],
      declined: [{ key: 'nonsense', reason: 'r' }, { key: A, reason: '' }, { key: A, path: 'a\nb', line: 0, reason: 'x'.repeat(3000) }],
    });
    expect(read.whole).toBe(true);
    // no yes, no round opened ahead, and a round with no review stays open
    expect(read.work.pulls[PULL].loop).toEqual({ bot: 'copilot', rounds: [{ head: HEAD, after: 0 }], declined: [{ key: A, reason: 'x'.repeat(2000) }] });
  });

  it('risk:data-loss the loop stays through every change of the drafts, the last one leaving included', () => {
    let work = withLoop(emptyWork(), PULL, 'T-1', AT, open);
    const held = (w: PrWork): unknown => w.pulls[PULL]?.loop;
    work = one(work, [A], 'first');
    expect(held(work)).toEqual(open);
    for (const next of [
      withListed(work, PULL, AT),
      withShown(work, PULL, 'T-1', AT, [M]),
      withDismissed(work, PULL, () => true, [A]),
      withoutDismissed(withDismissed(work, PULL, () => true, [A]), PULL, draft([A])),
      withoutHeld(work, PULL, () => true),
      one(work, [B], 'second'),
    ]) expect(held(next)).toEqual(open);
    expect(withoutHeld(work, PULL, () => true).pulls[PULL].held).toEqual([]);
  });

  it(`risk:cost an entry with an open loop is never dropped to keep the record at ${WORK_PULLS_MAX}, and pushes no draft out`, () => {
    const at = (n: number): string => new Date(Date.UTC(2027, 0, 1, 0, n)).toISOString();
    // the oldest entry of all, with no draft, and one more that is marked closed, as a pull request that was closed and may be opened again
    let work = withLoop(emptyWork(), 'acme/app#500', 'T-1', at(0), open);
    work = withHeld(work, 'acme/app#501', 'T-1', draft([A], { at: at(0) }), true);
    work = withoutHeld(withLoop(work, 'acme/app#501', 'T-1', at(0), open), 'acme/app#501', () => true);
    work = withHeld(work, 'acme/app#501', 'T-1', draft([A], { at: at(0) }), true);
    for (let n = 1; n <= WORK_PULLS_MAX; n++) work = withHeld(work, `acme/app#${n}`, 'T-1', draft([A], { at: at(n) }), false);
    expect(Object.keys(work.pulls).length).toBe(WORK_PULLS_MAX + 2);
    for (const over of [
      withHeld(work, 'acme/app#101', 'T-1', draft([A], { at: at(101) }), false),
      withShown(work, 'acme/app#101', 'T-1', at(101), [M]),
      withLoop(work, 'acme/app#101', 'T-1', at(101), { ...open, closed: true }),
    ]) {
      expect([over.pulls['acme/app#500']?.loop, over.pulls['acme/app#501']?.loop]).toEqual([open, open]);
      expect(Object.keys(over.pulls).length).toBe(WORK_PULLS_MAX + 2);
    }
    // the fifty that count are the ones without an open loop: one more of them drops one of them, an open loop drops none
    expect(Object.keys(withLoop(work, 'acme/app#101', 'T-1', at(101), open).pulls).length).toBe(WORK_PULLS_MAX + 3);
  });

  it('risk:regression a closed loop counts among the entries that may be dropped, before one that holds a draft', () => {
    const at = (n: number): string => new Date(Date.UTC(2027, 0, 1, 0, n)).toISOString();
    let work = withLoop(emptyWork(), 'acme/app#500', 'T-1', at(99), { ...open, closed: true });
    for (let n = 1; n < WORK_PULLS_MAX; n++) work = withHeld(work, `acme/app#${n}`, 'T-1', draft([A], { at: at(n) }), false);
    const over = withHeld(work, 'acme/app#101', 'T-1', draft([A], { at: at(101) }), false);
    expect([over.pulls['acme/app#500'], over.pulls['acme/app#1'] !== undefined, Object.keys(over.pulls).length]).toEqual([undefined, true, WORK_PULLS_MAX]);
  });

  it('risk:cost an open loop clears the closed mark of its entry, since a round is opened on an open pull request only', () => {
    const marked = withHeld(emptyWork(), PULL, 'T-1', draft([A]), true);
    expect(withLoop(marked, PULL, 'T-1', AT, open).pulls[PULL].closed).toBeUndefined();
    expect(withLoop(marked, PULL, 'T-1', AT, { ...open, closed: true }).pulls[PULL].closed).toBe(true);
  });
});
