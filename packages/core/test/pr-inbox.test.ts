// What of a pull request's feedback still waits for an answer, who counts, and the lines that say so. Pure: the read is built here as the loader builds it.
import { describe, expect, it } from 'vitest';
import { botName, whoOf } from '../src/pr/author.js';
import type { Author, Who } from '../src/pr/author.js';
import { inboxLines, resolvePrWorks, unhandledItems } from '../src/pr/inbox.js';
import type { InboxPull, InboxRead, PrItem, PullFacts } from '../src/pr/inbox.js';

const BEFORE = '2026-12-20T09:00:00Z';
const AT = '2026-12-20T10:00:00Z';
const AFTER = '2026-12-20T11:00:00Z';

let ids = 0;
const item = (kind: PrItem['kind'], who: Who, more: Partial<PrItem> = {}): PrItem => {
  ids += 1;
  return { kind, ref: `${kind}-${ids}`, last: ids, who, login: who, at: AT, ...(kind === 'thread' ? { resolved: false, outdated: false } : {}), ...(kind === 'review' ? { state: 'COMMENTED', hasText: true } : {}), ...more };
};
const thread = (who: Who, more: Partial<PrItem> = {}): PrItem => item('thread', who, more);
const review = (who: Who, more: Partial<PrItem> = {}): PrItem => item('review', who, more);
const comment = (who: Who, more: Partial<PrItem> = {}): PrItem => item('comment', who, more);

describe('unhandledItems', () => {
  // each row: the items of one pull request, and the positions of those that wait
  const rows: [string, PrItem[], number[]][] = [
    ['a resolved thread', [thread('person', { resolved: true })], []],
    ['a thread whose last comment is the viewer’s', [thread('self')], []],
    ['an open thread of a person', [thread('person')], [0]],
    ['a declined thread that got its answer stays open and silent', [thread('self', { outdated: true })], []],
    ['a thread the reviewer answered again', [thread('person'), comment('self', { at: AFTER })], [0]],
    ['an outdated thread that is still open', [thread('person', { outdated: true })], [0]],
    ['an approval with text', [review('person', { state: 'APPROVED' })], []],
    ['a dismissed review', [review('person', { state: 'DISMISSED' })], []],
    ['a review without text', [review('person', { hasText: false })], []],
    ['a review with text that asks for changes', [review('person', { state: 'CHANGES_REQUESTED' })], [0]],
    ['a review before an own conversation comment', [review('person', { at: BEFORE }), comment('self')], []],
    ['a review after an own conversation comment', [review('person', { at: AFTER }), comment('self')], [0]],
    ['a review at the same second as an own conversation comment', [review('person'), comment('self')], [0]],
    ['a comment before an own conversation comment', [comment('person', { at: BEFORE }), comment('self')], []],
    ['a comment after an own conversation comment', [comment('person', { at: AFTER }), comment('self')], [0]],
    ['a comment at the same second as an own conversation comment', [comment('person'), comment('self')], [0]],
    ['the latest of several own comments is the one that counts', [comment('person'), comment('self', { at: AFTER }), comment('self', { at: BEFORE })], []],
    ['an own thread reply, which GitHub also stores as a review, answers no summary', [review('person', { at: BEFORE }), review('self', { at: AFTER })], [0]],
    ['own comment and own review', [comment('self'), review('self')], []],
    ['a comment of a deleted account', [comment('outsider', { login: '' })], [0]],
    ['Copilot in a thread, a review and a comment', [thread('copilot'), review('copilot'), comment('copilot')], [0, 1, 2]],
    ['another bot', [thread('bot'), review('bot'), comment('bot')], []],
    ['an outsider', [thread('outsider'), review('outsider'), comment('outsider')], [0, 1, 2]],
    ['a date that does not parse leaves the item waiting', [comment('person', { at: '' }), comment('self', { at: AFTER })], [0]],
    ['an own comment whose date does not parse answers nothing', [comment('person'), comment('self', { at: 'soon' })], [0]],
    ['no item', [], []],
  ];
  it.each(rows)('risk:complex-branching %s', (_name, items, waiting) => {
    expect(unhandledItems(items)).toEqual(waiting.map((i) => items[i]));
  });

  it('risk:complex-branching dates are compared as times and not as text', () => {
    const items = [comment('person', { at: '2026-12-20T10:00:00+02:00' }), comment('self', { at: '2026-12-20T09:00:00Z' })];
    expect(unhandledItems(items)).toEqual([]);
  });
});

describe('whoOf', () => {
  const by = (login: string, bot = false, association = 'NONE'): Author => ({ login, bot, association });
  const rows: [string, Author | null, Who][] = [
    ['the viewer in another letter case', by('Me', false, 'OWNER'), 'self'],
    ['an owner', by('o', false, 'OWNER'), 'person'],
    ['a member', by('m', false, 'MEMBER'), 'person'],
    ['a collaborator', by('c', false, 'COLLABORATOR'), 'person'],
    ['a contributor', by('x', false, 'CONTRIBUTOR'), 'outsider'],
    ['a deleted account', null, 'outsider'],
    ['Copilot as GraphQL spells it', by('copilot-pull-request-reviewer', true, 'CONTRIBUTOR'), 'copilot'],
    ['Copilot as a REST review spells it', by('copilot-pull-request-reviewer[bot]', true), 'copilot'],
    ['Copilot as a REST inline comment spells it', by('Copilot', true), 'copilot'],
    ['a person named copilot who is no bot', by('copilot', false, 'NONE'), 'outsider'],
    ['a collaborator named copilot who is no bot', by('Copilot', false, 'COLLABORATOR'), 'person'],
    ['another bot', by('coderabbitai', true, 'NONE'), 'bot'],
  ];
  it.each(rows)('risk:security %s', (_name, author, who) => {
    expect(whoOf(author, 'me')).toBe(who);
  });

  it('risk:regression a bot name is compared in lower case without its suffix', () => {
    expect(botName('CodeRabbitAI[bot]')).toBe('coderabbitai');
    expect(botName('Copilot-Pull-Request-Reviewer[bot]')).toBe('copilot');
  });
});

const pull = (number: number, items: PrItem[], more: Partial<InboxPull> = {}): InboxPull => ({ number, head: `t/T-${number}`, headOid: 'a'.repeat(40), draft: false, cross: false, items, cut: false, ...more });
const read = (more: Partial<InboxRead> = {}): InboxRead => ({ viewer: 'me', mine: [], asked: [], mineCut: false, askedCut: false, ...more });
const ticketed = (p: InboxPull): PullFacts => ({ ticket: `T-${p.number}`, lane: 'M', stage: 'verify' });
const noTicket = (): PullFacts => ({});
const ASK = 'ask the owner, before any new work, whether to review them now';
const MORE = 'more pull requests than the 20 read: gh pr status';

describe('inboxLines', () => {
  it('risk:regression nothing read, and nothing that waits, give no line', () => {
    expect(inboxLines(read(), ticketed)).toEqual([]);
    expect(inboxLines(read({ mine: [pull(1, []), pull(2, [thread('self')]), pull(3, [comment('bot')])] }), ticketed)).toEqual([]);
  });

  it('risk:regression own pull requests come first and then the review requests, each by number, whatever order they were read in', () => {
    const mine = [pull(30, [thread('person')]), pull(4, [thread('person'), comment('copilot')])];
    const expected = [
      'PR #4 (T-4): 2 unhandled items -> /accord-resolve-pr 4',
      'PR #30 (T-30): 1 unhandled item -> /accord-resolve-pr 30',
      'PR #2 asks for your review -> /accord-review-pr 2',
      'PR #15 asks for your review -> /accord-review-pr 15',
      ASK,
    ];
    expect(inboxLines(read({ mine, asked: [{ number: 15 }, { number: 2 }] }), ticketed)).toEqual(expected);
    expect(inboxLines(read({ mine: [...mine].reverse(), asked: [{ number: 2 }, { number: 15 }] }), ticketed)).toEqual(expected);
  });

  it('risk:regression a pull request without a ticket, or from a fork, is named with the command that opens it', () => {
    const items = [thread('person'), comment('person')];
    expect(inboxLines(read({ mine: [pull(12, items)] }), noTicket)).toEqual(['PR #12: 2 unhandled items, no accord ticket -> gh pr view 12 --web']);
    expect(inboxLines(read({ mine: [pull(12, items, { cross: true })] }), ticketed)).toEqual(['PR #12: 2 unhandled items, no accord ticket -> gh pr view 12 --web']);
  });

  it('risk:regression outsiders are counted only when nothing else waits', () => {
    expect(inboxLines(read({ mine: [pull(12, [thread('outsider'), comment('outsider')])] }), ticketed)).toEqual(['PR #12 (T-12): 2 items from people outside the repository -> /accord-resolve-pr 12']);
    expect(inboxLines(read({ mine: [pull(12, [comment('outsider')])] }), noTicket)).toEqual(['PR #12: 1 item from people outside the repository, no accord ticket -> gh pr view 12 --web']);
    expect(inboxLines(read({ mine: [pull(12, [comment('outsider'), thread('copilot')])] }), ticketed)).toEqual(['PR #12 (T-12): 1 unhandled item -> /accord-resolve-pr 12']);
    expect(inboxLines(read({ mine: [pull(12, [comment('bot'), thread('bot')])] }), ticketed)).toEqual([]);
  });

  it('risk:honesty a cut list is never counted as complete', () => {
    const fifty = Array.from({ length: 50 }, () => thread('person'));
    expect(inboxLines(read({ mine: [pull(12, fifty, { cut: true })] }), ticketed)).toEqual(['PR #12 (T-12): at least 50 unhandled items -> /accord-resolve-pr 12']);
    expect(inboxLines(read({ mine: [pull(12, [comment('outsider')], { cut: true })] }), noTicket)).toEqual(['PR #12: at least 1 item from people outside the repository, no accord ticket -> gh pr view 12 --web']);
  });

  it('risk:regression this repository comes first, then the declared ones by name, each named with its name and link', () => {
    const there = (repo: string, number: number): InboxPull => pull(number, [thread('person')], { repo, link: `https://github.com/acme/${repo}/pull/${number}` });
    const mine = [there('web', 1), there('tools', 9), pull(30, [thread('person')]), there('tools', 2)];
    const asked = [{ number: 3, repo: 'tools', link: 'https://github.com/acme/tools/pull/3' }, { number: 40 }];
    expect(inboxLines(read({ mine, asked }), ticketed)).toEqual([
      'PR #30 (T-30): 1 unhandled item -> /accord-resolve-pr 30',
      'PR tools#2 (T-2): 1 unhandled item -> /accord-resolve-pr https://github.com/acme/tools/pull/2',
      'PR tools#9 (T-9): 1 unhandled item -> /accord-resolve-pr https://github.com/acme/tools/pull/9',
      'PR web#1 (T-1): 1 unhandled item -> /accord-resolve-pr https://github.com/acme/web/pull/1',
      'PR #40 asks for your review -> /accord-review-pr 40',
      'PR tools#3 asks for your review -> /accord-review-pr https://github.com/acme/tools/pull/3',
      ASK,
    ]);
    expect(inboxLines(read({ mine: [there('tools', 2)] }), noTicket)).toEqual(['PR tools#2: 1 unhandled item, no accord ticket -> gh pr view https://github.com/acme/tools/pull/2 --web']);
  });

  it('risk:honesty more pull requests than were read are said at the end, for either search', () => {
    expect(inboxLines(read({ mine: [pull(12, [thread('person')])], mineCut: true }), ticketed)).toEqual(['PR #12 (T-12): 1 unhandled item -> /accord-resolve-pr 12', MORE]);
    expect(inboxLines(read({ asked: [{ number: 15 }], askedCut: true }), ticketed)).toEqual(['PR #15 asks for your review -> /accord-review-pr 15', ASK, MORE]);
    expect(inboxLines(read({ mineCut: true }), ticketed)).toEqual([MORE]);
  });
});

describe('the command a line ends in', () => {
  const works = 'resolve';
  const goOn = 'ticket';
  // each row: what is known of the ticket of the head branch, and which of the two commands handles its pull request
  const rows: [string, Omit<PullFacts, 'ticket'>, typeof works | typeof goOn][] = [
    ['lane M at verify', { lane: 'M', stage: 'verify' }, works],
    ['lane M at done', { lane: 'M', stage: 'done' }, works],
    ['lane L at verify', { lane: 'L', stage: 'verify' }, works],
    ['lane L at done', { lane: 'L', stage: 'done' }, works],
    ['lane P at verify', { lane: 'P', stage: 'verify' }, works],
    ['lane P at done', { lane: 'P', stage: 'done' }, works],
    ['lane S at review', { lane: 'S', stage: 'review' }, works],
    ['lane S at done', { lane: 'S', stage: 'done' }, works],
    ['a slice pull request of a ticket still at build', { lane: 'M', stage: 'build', slice: 2 }, works],
    ['lane M at intent', { lane: 'M', stage: 'intent' }, goOn],
    ['lane M at plan', { lane: 'M', stage: 'plan' }, goOn],
    ['lane M at build', { lane: 'M', stage: 'build' }, goOn],
    ['lane M at review', { lane: 'M', stage: 'review' }, goOn],
    ['lane L at review', { lane: 'L', stage: 'review' }, goOn],
    ['lane P at build', { lane: 'P', stage: 'build' }, goOn],
    ['lane S at intent', { lane: 'S', stage: 'intent' }, goOn],
    ['lane S at build', { lane: 'S', stage: 'build' }, goOn],
    ['lane R at intent', { lane: 'R', stage: 'intent' }, goOn],
    ['lane R at research', { lane: 'R', stage: 'research' }, goOn],
    ['lane R at done', { lane: 'R', stage: 'done' }, goOn],
    ['no lane', { stage: 'verify' }, goOn],
    ['no stage', { lane: 'M' }, goOn],
    ['neither', {}, goOn],
    ['a slice with no lane or stage known', { slice: 2 }, goOn],
  ];
  it.each(rows)('risk:complex-branching %s', (_name, known, command) => {
    expect(resolvePrWorks(known)).toBe(command === works);
    const ending = command === works ? '/accord-resolve-pr 12' : '/accord T-1';
    expect(inboxLines(read({ mine: [pull(12, [thread('person')])] }), () => ({ ticket: 'T-1', ...known }))).toEqual([`PR #12 (T-1): 1 unhandled item -> ${ending}`]);
  });

  it('risk:regression outsiders’ items and a declared repository follow the same rule, and the other lines end as before', () => {
    const building = (): PullFacts => ({ ticket: 'T-1', lane: 'M', stage: 'build' });
    const there = pull(7, [thread('person')], { repo: 'tools', link: 'https://github.com/acme/tools/pull/7' });
    const mine = [pull(12, [comment('outsider')]), pull(13, [thread('person')], { cross: true }), there];
    expect(inboxLines(read({ mine, asked: [{ number: 15 }] }), building)).toEqual([
      'PR #12 (T-1): 1 item from people outside the repository -> /accord T-1',
      'PR #13: 1 unhandled item, no accord ticket -> gh pr view 13 --web',
      'PR tools#7 (T-1): 1 unhandled item -> /accord T-1',
      'PR #15 asks for your review -> /accord-review-pr 15',
      ASK,
    ]);
    expect(inboxLines(read({ mine: [pull(12, [thread('person')])] }), noTicket)).toEqual(['PR #12: 1 unhandled item, no accord ticket -> gh pr view 12 --web']);
  });
});

describe('inboxLines with drafts that wait for the yes', () => {
  const open = (id: number, more: Partial<PrItem> = {}): PrItem => thread('person', { ref: `discussion_r${id}`, last: id, ...more });
  const summary = (id: number): PrItem => comment('person', { ref: `issuecomment-${id}`, last: id });
  /** One draft as the record keys it: each item by its ref and the newest comment it was judged on. */
  const draft = (...items: PrItem[]): string[] => items.map((i) => `${i.ref}:${i.last}:0123456789abcdef`);
  const lines = (items: PrItem[], held: string[][], more: Partial<InboxPull> = {}, known: PullFacts = { ticket: 'T-1', lane: 'M', stage: 'verify' }): string[] =>
    inboxLines(read({ mine: [pull(12, items, more)] }), () => ({ ...known, held }));
  const all = [open(101), open(102), open(103)];

  it('risk:regression an item with a draft is not counted as unhandled, and the line says how many drafts wait', () => {
    expect(lines(all, all.map((i) => draft(i)))).toEqual(['PR #12 (T-1): 3 drafts wait for your yes -> /accord-resolve-pr 12']);
    expect(lines(all, [draft(all[1])])).toEqual(['PR #12 (T-1): 2 unhandled items -> /accord-resolve-pr 12, 1 draft waits for your yes']);
    expect(lines(all, [draft(all[0]), draft(all[2])])).toEqual(['PR #12 (T-1): 1 unhandled item -> /accord-resolve-pr 12, 2 drafts wait for your yes']);
    expect(lines(all, [])).toEqual(['PR #12 (T-1): 3 unhandled items -> /accord-resolve-pr 12']);
  });

  it('risk:consent a draft holds an item only at the comment it was judged on', () => {
    expect(lines([open(101, { last: 110 })], [draft(open(101))])).toEqual(['PR #12 (T-1): 1 unhandled item -> /accord-resolve-pr 12']);
    // a draft of another item, and a key that is none, hold nothing
    expect(lines([open(101)], [draft(open(999)), ['discussion_r101:101']])).toEqual(['PR #12 (T-1): 1 unhandled item -> /accord-resolve-pr 12']);
  });

  it('risk:regression one comment that answers several items is one draft, and an item the account answered is counted nowhere', () => {
    const two = [summary(900), summary(901)];
    expect(lines(two, [draft(...two)])).toEqual(['PR #12 (T-1): 1 draft waits for your yes -> /accord-resolve-pr 12']);
    expect(lines([open(101, { who: 'self' })], [draft(open(101))])).toEqual([]);
    expect(lines([open(101, { resolved: true })], [draft(open(101))])).toEqual([]);
  });

  it('risk:regression a line with drafts ends as every other line does, for outsiders and an earlier stage too', () => {
    expect(lines([open(101)], [draft(open(101))], {}, { ticket: 'T-1', lane: 'M', stage: 'build' })).toEqual(['PR #12 (T-1): 1 draft waits for your yes -> /accord T-1']);
    expect(lines([open(101), open(102, { who: 'outsider' })], [draft(open(101))])).toEqual(['PR #12 (T-1): 1 item from people outside the repository -> /accord-resolve-pr 12, 1 draft waits for your yes']);
    expect(lines([open(101)], [draft(open(101))], {}, {})).toEqual(['PR #12: 1 draft waits for your yes, no accord ticket -> gh pr view 12 --web']);
  });

  it('risk:honesty a cut list with every read item held does not read as complete', () => {
    expect(lines([open(101)], [draft(open(101))], { cut: true })).toEqual(['PR #12 (T-1): at least 1 draft waits for your yes -> /accord-resolve-pr 12']);
  });
});

it('risk:regression a dismissed item is named by no line until its newest comment is another one', () => {
  const dismissed = ['discussion_r101:101:0123456789abcdef'];
  const facts = (p: InboxPull): PullFacts => ({ ...ticketed(p), dismissed });
  const lines = (last: number): string[] => inboxLines(read({ mine: [pull(12, [thread('person', { ref: 'discussion_r101', last })])] }), facts);
  expect(lines(101)).toEqual([]);
  expect(lines(102)).toEqual(['PR #12 (T-12): 1 unhandled item -> /accord-resolve-pr 12']);
});
