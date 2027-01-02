// The one rule of what accord may post, resolve and start without the owner's yes, as tables over every combination of its facts. The rows are built here and the expected sets are written by
// hand as patterns, so a rule that lets one more row out, or one fewer, names the row. Each fact also takes a value the rule does not know: such a row is never a permission.
import { describe, expect, it } from 'vitest';
import { mayDrive, replyRule, resolveRule, reviewRule } from '../src/index.js';
import type { Allowed, ReplyFacts, ResolveFacts, ReviewFacts, ReviewFinding } from '../src/index.js';

/** Every row of the dimensions, one value from each, as the words a pattern matches. */
const rows = (...dimensions: string[][]): string[][] => dimensions.reduce<string[][]>((built, values) => built.flatMap((row) => values.map((v) => [...row, v])), [[]]);

/** A pattern is one part for each dimension, `*` for any value and `a|b` for either; parts are joined by ` ; ` because some values are two words. */
const matches = (row: string[], pattern: string): boolean => {
  const parts = pattern.split(' ; ');
  if (parts.length !== row.length) throw new Error(`pattern of ${parts.length} parts for a row of ${row.length}: ${pattern}`);
  return parts.every((part, i) => part === '*' || part.split('|').includes(row[i]));
};

const outcome = (r: Allowed): 'allowed' | 'held' | 'refused' => (r.ok ? 'allowed' : r.hold ? 'held' : 'refused');

/** The rows whose outcome differs from the expected one, and the number of rows of each outcome. A refusal wins over a permission, and what neither names is held. */
function judge(table: string[][], run: (row: string[]) => Allowed, allowed: string[], refused: string[]): { wrong: string[]; count: Record<string, number> } {
  const wrong: string[] = [];
  const count: Record<string, number> = { allowed: 0, held: 0, refused: 0 };
  for (const row of table) {
    const result = run(row);
    const want = refused.some((p) => matches(row, p)) ? 'refused' : allowed.some((p) => matches(row, p)) ? 'allowed' : 'held';
    if (outcome(result) !== want) wrong.push(`${row.join(' ; ')} -> ${outcome(result)}, expected ${want}`);
    if (!result.ok && result.why.length === 0) wrong.push(`${row.join(' ; ')} -> no reason`);
    count[outcome(result)] += 1;
  }
  return { wrong, count };
}

const LOOPS: Record<string, ReplyFacts['loopBot']> = {
  noloop: undefined,
  'loop-ask': { replies: 'ask', yes: false },
  'loop-yes': { replies: 'ask', yes: true },
  'loop-auto': { replies: 'auto', yes: false },
  'loop-odd': { replies: 'always' as 'ask', yes: true },
};

const replyTable = rows(
  ['draft', 'post', 'auto', 'send'],
  ['fixed', 'declined', 'question', 'answer', 'note'],
  ['self', 'person', 'outsider', 'copilot', 'bot', 'team'],
  ['own', 'other'],
  ['recorded', 'older', 'none', 'maybe'],
  Object.keys(LOOPS),
  ['noyes', 'yes'],
);

const replyFacts = ([level, kind, who, own, record, loop, yes]: string[], attribution: 'on' | 'off' = 'on'): ReplyFacts =>
  ({ level, attribution, kind, who, own: own === 'own', record, loopBot: LOOPS[loop], ownerYes: yes === 'yes' }) as ReplyFacts;

// level ; kind ; author ; whose pull request ; record of the fix ; loop ; the owner's yes
const REPLY_ALLOWED = [
  'auto ; fixed ; person ; own ; recorded ; * ; noyes',
  'auto ; fixed ; copilot ; own ; recorded ; noloop ; noyes',
  'draft|post|auto ; fixed ; copilot|bot ; * ; recorded ; loop-yes|loop-auto ; noyes',
  'draft|post|auto ; declined ; copilot|bot ; * ; * ; loop-yes|loop-auto ; noyes',
  '* ; declined|question|answer ; * ; * ; * ; * ; yes',
  '* ; fixed ; * ; * ; recorded|older ; * ; yes',
];
const REPLY_REFUSED = ['* ; note ; * ; * ; * ; * ; *', '* ; fixed ; * ; * ; none|maybe ; * ; *'];

describe('replyRule', () => {
  it('risk:consent every combination of level, kind, author, ownership, record, loop and yes gives the outcome of the table', () => {
    const { wrong, count } = judge(replyTable, (row) => replyRule(replyFacts(row)), REPLY_ALLOWED, REPLY_REFUSED);
    expect(wrong.slice(0, 10)).toEqual([]);
    expect([replyTable.length, count.allowed, count.held, count.refused]).toEqual([9600, 3486, 3234, 2880]);
  });

  it('risk:consent a person gets the same answer inside a loop as outside it, reason and all', () => {
    const different = replyTable.filter(([, , who]) => who === 'person').filter((row) => JSON.stringify(replyRule(replyFacts(row))) !== JSON.stringify(replyRule(replyFacts(row.map((v, i) => (i === 5 ? 'noloop' : v))))));
    expect(different.slice(0, 5)).toEqual([]);
  });

  it('risk:regression a reply is attributed exactly when the owner did not see the text and the switch is on', () => {
    for (const attribution of ['on', 'off'] as const) {
      const wrong = replyTable.filter((row) => {
        const result = replyRule(replyFacts(row, attribution));
        return result.ok && result.attributed !== (attribution === 'on' && row[6] === 'noyes');
      });
      expect(wrong.slice(0, 5), attribution).toEqual([]);
    }
  });

  it('risk:consent a fixed reply without its record is refused even with a yes, and one from before the record waits for a yes', () => {
    const facts: ReplyFacts = { level: 'auto', attribution: 'on', kind: 'fixed', who: 'person', own: true, record: 'none', ownerYes: true };
    expect(replyRule(facts)).toEqual({ ok: false, hold: false, why: expect.stringContaining('record') });
    expect(replyRule({ ...facts, record: 'older', ownerYes: false })).toEqual({ ok: false, hold: true, why: expect.stringContaining('before') });
    expect(replyRule({ ...facts, record: 'older' })).toEqual({ ok: true, attributed: false });
  });
});

const OLD = 'a'.repeat(40);
const NEW = 'b'.repeat(40);

const finding = (number: number, more: Partial<ReviewFinding> = {}): ReviewFinding => ({ number, verdict: 'holds', manual: false, dup: 'new', labelled: false, ...more });

const BODIES: Record<string, ReviewFinding[]> = {
  empty: [],
  good: [finding(1)],
  nodup: [finding(1, { dup: undefined })],
  labelled: [finding(1, { labelled: true }), finding(2, { labelled: true })],
  half: [finding(1, { labelled: true }), finding(2)],
  unclear: [finding(1, { verdict: 'unclear' })],
  noverdict: [finding(1, { verdict: undefined })],
  oddverdict: [finding(1, { verdict: 'Holds' })],
  manual: [finding(1, { manual: true })],
  extends: [finding(1, { dup: 'extends' })],
  raised: [finding(1, { dup: 'already raised' })],
  notread: [finding(1, { dup: 'not read' })],
  mixed: [finding(1), finding(2, { verdict: 'unclear' })],
  unclearlabelled: [finding(1, { verdict: 'unclear', labelled: true })],
  refuted: [finding(1, { verdict: 'does not hold' })],
  refutedamong: [finding(1, { verdict: 'unclear' }), finding(2, { verdict: 'does not hold' }), finding(3)],
};

const reviewTable = rows(['draft', 'post', 'auto', 'send'], ['this', 'declared', 'other', 'elsewhere'], ['quiet', 'asks'], ['same', 'moved', 'unread'], ['noyes', 'yes'], ['nonenamed', 'named'], Object.keys(BODIES));

const reviewFacts = ([level, repository, asks, head, yes, named, body]: string[], attribution: 'on' | 'off' = 'on'): ReviewFacts =>
  ({
    level,
    attribution,
    repository,
    findings: BODIES[body],
    asks: asks === 'asks',
    judgedHead: OLD,
    head: head === 'same' ? OLD : head === 'moved' ? NEW : '',
    ownerYes: yes === 'yes',
    named: named === 'named' ? BODIES[body].map((f) => f.number) : [],
    stray: 0,
  }) as ReviewFacts;

// level ; repository ; round ; head ; the owner's yes ; numbers the owner named ; body
const REVIEW_ALLOWED = [
  'post|auto ; this|declared ; quiet ; same ; noyes ; * ; good|nodup|labelled|half',
  '* ; * ; * ; same ; yes ; * ; empty|good|nodup|labelled|half',
  '* ; * ; * ; same ; yes ; named ; unclear|noverdict|oddverdict|manual|extends|raised|notread|mixed|unclearlabelled',
  '* ; * ; * ; moved ; yes ; * ; labelled',
  '* ; * ; * ; moved ; yes ; named ; unclearlabelled',
];
const REVIEW_REFUSED = ['* ; * ; * ; * ; * ; * ; refuted|refutedamong'];

describe('reviewRule', () => {
  it('risk:consent every combination of level, repository, round, head, yes, named numbers and body gives the outcome of the table', () => {
    const { wrong, count } = judge(reviewTable, (row) => reviewRule(reviewFacts(row)), REVIEW_ALLOWED, REVIEW_REFUSED);
    expect(wrong.slice(0, 10)).toEqual([]);
    expect([reviewTable.length, count.allowed, count.held, count.refused]).toEqual([6144, 736, 4640, 768]);
  });

  it('risk:consent text no judge saw holds every review that would go out without a yes, and changes nothing else', () => {
    const wrong = reviewTable.filter((row) => {
      const seen = outcome(reviewRule(reviewFacts(row)));
      return outcome(reviewRule({ ...reviewFacts(row), stray: 3 })) !== (seen === 'allowed' && row[4] === 'noyes' ? 'held' : seen);
    });
    expect(wrong.slice(0, 10)).toEqual([]);
    expect(reviewRule({ ...reviewFacts(['auto', 'this', 'quiet', 'same', 'noyes', 'nonenamed', 'good']), stray: 7 })).toEqual({ ok: false, hold: true, why: expect.stringContaining('line 7') });
  });

  it('risk:regression a review is attributed exactly when the owner did not see the text and the switch is on', () => {
    for (const attribution of ['on', 'off'] as const) {
      const wrong = reviewTable.filter((row) => {
        const result = reviewRule(reviewFacts(row, attribution));
        return result.ok && result.attributed !== (attribution === 'on' && row[4] === 'noyes');
      });
      expect(wrong.slice(0, 5), attribution).toEqual([]);
    }
  });

  const base = reviewFacts(['post', 'this', 'quiet', 'same', 'noyes', 'nonenamed', 'good']);
  const why = (more: Partial<ReviewFacts>): string => {
    const result = reviewRule({ ...base, ...more });
    return result.ok ? '' : result.why;
  };

  it('risk:consent the reason names the number of the finding that holds or refuses the review, and a refusal comes first', () => {
    expect(why({ findings: [finding(1), finding(4, { verdict: 'unclear' })] })).toContain('finding 4');
    expect(why({ findings: [finding(1), finding(4, { dup: 'answered' })] })).toContain('finding 4');
    const refusedFirst = reviewRule({ ...base, level: 'draft', head: NEW, findings: [finding(3, { verdict: 'unclear' }), finding(7, { verdict: 'does not hold' })] });
    expect(refusedFirst).toEqual({ ok: false, hold: false, why: expect.stringContaining('finding 7') });
  });

  it('risk:consent with a yes, only the numbers the owner named go out, and the reason lists the ones still to name', () => {
    const findings = [finding(1), finding(2, { verdict: 'unclear' }), finding(5, { manual: true })];
    expect(why({ findings, ownerYes: true, named: [2] })).toContain('finding 5');
    expect(why({ findings, ownerYes: true, named: [2] })).not.toContain('2');
    expect(why({ findings, ownerYes: true, named: [1] })).toContain('findings 2, 5');
    expect(reviewRule({ ...base, findings, ownerYes: true, named: [2, 5] })).toEqual({ ok: true, attributed: false });
    expect(reviewRule({ ...base, findings, named: [2, 5] }).ok).toBe(false);
  });

  it('risk:consent after the head moved the reason names both commits, with and without a yes', () => {
    const moved = `the pull request moved to ${NEW}, reviewed at ${OLD}`;
    expect(why({ head: NEW })).toBe(moved);
    expect(why({ head: NEW, ownerYes: true })).toBe(moved);
    expect(why({ head: NEW, ownerYes: true, findings: [] })).toBe(moved);
  });

  it('risk:consent a head that was not read holds the review, with a yes too', () => {
    for (const facts of [{ head: '' }, { judgedHead: '' }, { head: '', judgedHead: '' }]) {
      expect(outcome(reviewRule({ ...base, ...facts, ownerYes: true })), JSON.stringify(facts)).toBe('held');
    }
  });
});

const resolveTable = rows(
  ['on', 'off', 'maybe'],
  ['fixed', 'declined', 'question', 'answer', 'note'],
  ['self', 'person', 'outsider', 'copilot', 'bot', 'team'],
  ['recorded', 'older', 'none'],
  ['cites', 'silent'],
  ['may', 'maynot'],
  ['loop', 'noloop'],
  ['posted', 'unposted'],
  ['newest', 'movedon'],
  ['graphql', 'rest'],
);

const resolveFacts = ([resolve, kind, who, record, cites, permitted, loop, posted, newest, graphql]: string[]): ResolveFacts =>
  ({
    unchanged: true,
    resolve,
    kind,
    who,
    record,
    cites: cites === 'cites',
    permitted: permitted === 'may',
    loopBot: loop === 'loop',
    posted: posted === 'posted',
    newest: newest === 'newest',
    graphql: graphql === 'graphql',
  }) as ResolveFacts;

// switch ; kind ; author ; record ; reply names the commit ; GitHub's permission ; loop ; reply ; thread ; session
const RESOLVE_ALLOWED = [
  'on ; fixed ; person ; recorded ; cites ; may ; * ; posted ; newest ; graphql',
  '* ; fixed|declined|question|answer ; copilot|bot ; * ; * ; may ; loop ; posted ; newest ; graphql',
];

describe('resolveRule', () => {
  it('risk:consent a thread whose judged comments were changed is never resolved', () => {
    expect(resolveTable.filter((row) => resolveRule({ ...resolveFacts(row), unchanged: false }).ok)).toEqual([]);
  });

  it('risk:consent every combination gives the outcome of the table, and what it does not allow is left open, with nothing waiting for a yes', () => {
    const wrong: string[] = [];
    let allowed = 0;
    for (const row of resolveTable) {
      const result = resolveRule(resolveFacts(row));
      const want = RESOLVE_ALLOWED.some((p) => matches(row, p));
      if (result.ok !== want) wrong.push(`${row.join(' ; ')} -> ${outcome(result)}`);
      if (!result.ok && (result.hold || result.why.length === 0)) wrong.push(`${row.join(' ; ')} -> held or without a reason`);
      if (result.ok) allowed += 1;
    }
    expect(wrong.slice(0, 10)).toEqual([]);
    expect([resolveTable.length, allowed]).toEqual([17280, 146]);
  });
});

describe('mayDrive', () => {
  it('risk:security only a person, Copilot and the named bot of a loop lead to a fix nobody typed a command for', () => {
    const table = rows(['self', 'person', 'outsider', 'copilot', 'bot', 'team'], ['loop', 'noloop'], ['typed', 'untyped']);
    const allowed = ['* ; * ; typed', 'person|copilot ; * ; untyped', 'bot ; loop ; untyped'];
    const wrong = table.filter(([who, loop, typed]) => mayDrive({ who: who as never, loopBot: loop === 'loop', typed: typed === 'typed' }) !== allowed.some((p) => matches([who, loop, typed], p)));
    expect(wrong).toEqual([]);
    expect(table.length).toBe(24);
  });
});
