// Which one own pull request a session starts without a typed command, and the one reason every other one is only named. Pure: the read and the facts are built here as the host builds them.
import { describe, expect, it } from 'vitest';
import type { Who } from '../src/pr/author.js';
import type { InboxPull, InboxRead, PrItem, PullFacts } from '../src/pr/inbox.js';
import { startLine, startOf } from '../src/pr/start.js';
import type { NamedWhy, StartFacts } from '../src/pr/start.js';

let ids = 0;
/** An open thread of `who`, which waits unless it is resolved. */
const thread = (who: Who, more: Partial<PrItem> = {}): PrItem => {
  ids += 1;
  return { kind: 'thread', ref: `discussion_r${ids}`, last: ids, who, login: who, at: '2026-12-20T10:00:00Z', resolved: false, outdated: false, ...more };
};

const pull = (number: number, more: Partial<InboxPull> = {}): InboxPull => ({ number, head: `t/T-${number}`, headOid: 'a'.repeat(40), draft: false, cross: false, items: [thread('person')], cut: false, ...more });
const read = (...mine: InboxPull[]): InboxRead => ({ viewer: 'me', mine, asked: [], mineCut: false, askedCut: false });

const AT_VERIFY: PullFacts = { ticket: 'T-1', lane: 'M', stage: 'verify' };

/** The facts of a run: what is known of each pull request by its number (T-1 at verify when not given), and a session and settings that hold nothing back. */
const facts = (known: Record<number, PullFacts> = {}, more: Partial<StartFacts> = {}): StartFacts => ({
  of: (p) => known[p.number] ?? AT_VERIFY,
  working: () => undefined,
  heldElsewhere: () => false,
  team: 'start',
  person: 'start',
  ...more,
});

/** One draft as the record keys it: each item by its ref, the newest comment it was judged on and the mark of its texts. */
const draft = (...items: PrItem[]): string[] => items.map((i) => `${i.ref}:${i.last}:0123456789abcdef`);

/** The started number, and each other pull request with its reason. */
const judged = (r: InboxRead, f: StartFacts): [number | undefined, [number, NamedWhy][]] => {
  const got = startOf(r, f);
  return [got.start?.pull.number, got.named.map((n): [number, NamedWhy] => [n.pull.number, n.why])];
};

describe('the one condition that alone keeps a pull request from starting', () => {
  const drafted = thread('person');
  const outsiders = thread('outsider');

  const rows: [string, Partial<InboxPull>, PullFacts | undefined, Partial<StartFacts>, NamedWhy][] = [
    ['a pull request from a fork', { cross: true }, undefined, {}, 'fork'],
    ['a pull request of a declared repository', { repo: 'tools', link: 'https://github.com/acme/tools/pull/12' }, undefined, {}, 'other-repository'],
    ['a head branch with no ticket', {}, {}, {}, 'no-ticket'],
    ['threads of people outside the repository alone', { items: [thread('outsider')] }, undefined, {}, 'nothing-to-fix'],
    ['a thread of another bot alone', { items: [thread('bot')] }, undefined, {}, 'nothing-to-fix'],
    ['a resolved thread alone', { items: [thread('person', { resolved: true })] }, undefined, {}, 'nothing-to-fix'],
    ['every item whose draft the owner rejected', { items: [drafted] }, { ...AT_VERIFY, dismissed: draft(drafted) }, {}, 'nothing-to-fix'],
    ['every item with a held draft', { items: [drafted] }, { ...AT_VERIFY, held: [draft(drafted)] }, {}, 'drafts-held'],
    ['drafts on every trusted item, beside an open one of an outsider', { items: [drafted, outsiders] }, { ...AT_VERIFY, held: [draft(drafted)] }, {}, 'drafts-held'],
    ['a hold of another live session', {}, undefined, { heldElsewhere: () => true }, 'held'],
    ['a session that works another ticket', {}, undefined, { working: () => 'T-2' }, 'other-ticket'],
    ['a session in a worktree whose ticket cannot be told', {}, undefined, { working: () => '' }, 'other-ticket'],
    ['a team set to notice', {}, undefined, { team: 'notice' }, 'team'],
    ['a team set to off', {}, undefined, { team: 'off' }, 'team'],
    ['a person who switched the start off', {}, undefined, { person: 'off' }, 'person'],
  ];
  it.each(rows)('risk:complex-branching %s is only named', (_name, more, known, extra, why) => {
    expect(judged(read(pull(12, more)), facts(known === undefined ? {} : { 12: known }, extra))).toEqual([undefined, [[12, why]]]);
  });

  it('risk:security a fork is never asked for its facts, so its branch name names no ticket', () => {
    const asked: number[] = [];
    const of = (p: InboxPull): PullFacts => {
      asked.push(p.number);
      return AT_VERIFY;
    };
    startOf(read(pull(12, { cross: true })), facts({}, { of }));
    expect(asked).toEqual([]);
  });
});

describe('the stage a start needs', () => {
  const at = (lane: string | undefined, stage: string | undefined, slice?: number): PullFacts => ({ ticket: 'T-1', lane, stage, slice }) as PullFacts;
  const rows: [string, PullFacts, boolean][] = [
    ['lane M at plan', at('M', 'plan'), false],
    ['lane M at build', at('M', 'build'), false],
    ['lane M at review', at('M', 'review'), false],
    ['lane M at verify', at('M', 'verify'), true],
    ['lane M at done', at('M', 'done'), true],
    ['lane L at verify', at('L', 'verify'), true],
    ['lane P at done', at('P', 'done'), true],
    ['lane S at build', at('S', 'build'), false],
    ['lane S at review', at('S', 'review'), true],
    ['lane S at done', at('S', 'done'), true],
    ['an open slice pull request of a ticket still at build', at('M', 'build', 1), true],
    ['lane R at verify', at('R', 'verify'), false],
    ['a stage accord does not know', at('M', 'shipped'), false],
    ['no stage', at('M', undefined), false],
    ['no lane', at(undefined, 'verify'), false],
  ];
  it.each(rows)('risk:complex-branching a start by lane and stage: %s', (_name, known, starts) => {
    expect(judged(read(pull(12)), facts({ 12: known }))).toEqual(starts ? [12, []] : [undefined, [[12, 'stage']]]);
  });
});

describe('whose feedback starts a run', () => {
  const rows: [string, PrItem[]][] = [
    ['a collaborator', [thread('person')]],
    ['Copilot alone', [thread('copilot')]],
    ['a collaborator beside an outsider', [thread('outsider'), thread('person')]],
  ];
  it.each(rows)('risk:security feedback that starts a run: %s', (_name, items) => {
    expect(judged(read(pull(12, { items })), facts())).toEqual([12, []]);
  });

  it('risk:regression one trusted item without a draft is enough', () => {
    const drafted = thread('person');
    const open = thread('person');
    expect(judged(read(pull(12, { items: [drafted, open] })), facts({ 12: { ...AT_VERIFY, held: [draft(drafted)] } }))).toEqual([12, []]);
  });
});

describe('which one of several starts', () => {
  const ticket = (id: string, slice?: number): PullFacts => ({ ticket: id, lane: 'M', stage: 'verify', slice });

  it('risk:regression the lower number, whatever order the two were read in', () => {
    const known = { 12: ticket('T-1'), 15: ticket('T-2') };
    expect(judged(read(pull(15), pull(12)), facts(known))).toEqual([12, [[15, 'not-first']]]);
  });

  it('risk:regression the one of the ticket the session works, before a lower number', () => {
    const known = { 12: ticket('T-1'), 15: ticket('T-2') };
    expect(judged(read(pull(12), pull(15)), facts(known, { working: () => 'T-2' }))).toEqual([15, [[12, 'other-ticket']]]);
  });

  it('risk:regression the next ticket when the first is held by another session', () => {
    const known = { 12: ticket('T-1'), 15: ticket('T-2') };
    expect(judged(read(pull(12), pull(15)), facts(known, { heldElsewhere: (id) => id === 'T-1' }))).toEqual([15, [[12, 'held']]]);
  });

  it('risk:regression on a sliced ticket the lowest slice with such an item, since a fix moves upwards', () => {
    // the numbers run against the slices, so the number alone would give the third
    const known = { 20: ticket('T-1', 1), 22: ticket('T-1', 2), 21: ticket('T-1', 3) };
    const quiet = pull(20, { items: [thread('person', { resolved: true })] });
    expect(judged(read(quiet, pull(22), pull(21)), facts(known))).toEqual([
      22,
      [
        [20, 'nothing-to-fix'],
        [21, 'not-first'],
      ],
    ]);
  });

  it('risk:regression nothing read starts nothing', () => {
    expect(judged(read(), facts())).toEqual([undefined, []]);
  });
});

it('risk:security the start line holds the number, the ticket id and fixed text alone', () => {
  expect(startLine(12, 'T-1')).toBe(
    'accord rule: this session handles PR #12 with accord-resolve-pr 12 in its first turn, whatever the first message asks, and tells the owner so in one sentence; that binds this session to T-1, and other work needs a session of its own. To be told only: accord pr auto-start off',
  );
});
