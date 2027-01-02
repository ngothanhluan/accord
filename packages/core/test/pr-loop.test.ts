// The rules of a bot review loop (pr/loop.ts): whether one more round may open, at which level it is asked, what is sent when GitHub refuses the level, and whose yes counts. Each request is a paid review, so the
// tables hold every case in which one must not go out.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { countedLoop, formatWork, levelFor, levelInstead, levelsIn, loopBotItem, loopEnd, loopYes, nextBotRound, parseWork, ranAtMax, sameRounds, withDeclined, withNoPoint, withoutDeclined } from '../src/index.js';
import type { LoopEnd, LoopEndFacts, LoopRound, NextBotRound, PrLoop, Who } from '../src/index.js';

const sha = (n: number): string => n.toString(16).padStart(40, '0');
const done = (n: number): LoopRound => ({ head: sha(n), after: n * 10, level: 'lite', review: n * 10 + 1 });
const loopOf = (rounds: number, over: Partial<PrLoop> = {}): PrLoop => ({ bot: 'copilot', rounds: Array.from({ length: rounds }, (_, i) => done(i + 1)), ...over });
const ask = (loop: PrLoop | undefined, over: Partial<{ bot: string; head: string; cap: number; goOn: boolean }> = {}): NextBotRound =>
  nextBotRound(loop, { bot: 'copilot', head: sha(999), cap: 5, goOn: false, ...over });
const refusal = (next: NextBotRound): [boolean, string] => {
  if (next.ok) throw new Error(`round ${next.round} opened`);
  return [next.ask, next.why];
};
const opened = (next: NextBotRound): { round: number; of: number; loop: PrLoop } => {
  if (!next.ok) throw new Error(next.why);
  return next;
};

/** Opens and finishes rounds one after the other, each at a head of its own, as the command and the wait do. */
const run = (loop: PrLoop | undefined, rounds: number, cap: number, goOnFirst = false): { loop: PrLoop; seen: string[] } => {
  let now = loop;
  const seen: string[] = [];
  for (let i = 0; i < rounds; i++) {
    const n = (now?.rounds.length ?? 0) + 1;
    const next = opened(ask(now, { head: sha(n), cap, goOn: goOnFirst && i === 0 }));
    seen.push(`${next.round}/${next.of}`);
    now = { ...next.loop, rounds: [...next.loop.rounds, done(n)] };
  }
  return { loop: now!, seen };
};

describe('whether one more round may open', () => {
  it('risk:cost five rounds run at a cap of five, and the sixth is a question to the owner', () => {
    const first = run(undefined, 5, 5);
    expect(first.seen).toEqual(['1/5', '2/5', '3/5', '4/5', '5/5']);
    expect(refusal(ask(first.loop))).toEqual([true, 'ask the owner: 5 of 5 rounds used']);
  });

  it('risk:cost one yes opens as many rounds again, and the owner is asked at the next cap too', () => {
    const first = run(undefined, 5, 5).loop;
    const second = run(first, 5, 5, true);
    expect(second.seen).toEqual(['6/10', '7/10', '8/10', '9/10', '10/10']);
    expect(refusal(ask(second.loop))).toEqual([true, 'ask the owner: 10 of 10 rounds used']);
    expect(opened(ask(second.loop, { goOn: true })).of).toBe(15);
  });

  it('risk:cost a yes given before the cap is reached opens nothing ahead', () => {
    const two = run(undefined, 2, 5).loop;
    const next = opened(ask(two, { goOn: true }));
    expect([next.round, next.of, next.loop.until]).toEqual([3, 5, undefined]);
  });

  it('risk:cost a cap of one stops after one round, and a raised or lowered key keeps what a yes opened', () => {
    const one = run(undefined, 1, 1);
    expect([one.seen, refusal(ask(one.loop, { cap: 1 }))]).toEqual([['1/1'], [true, 'ask the owner: 1 of 1 rounds used']]);
    // the yes opened rounds up to 2; a lower key takes none of them back, and a higher one does not multiply the yes
    const yes = run(one.loop, 1, 1, true).loop;
    expect([yes.until, refusal(ask(yes, { cap: 1 }))[1], opened(ask(yes, { cap: 5 })).of]).toEqual([2, 'ask the owner: 2 of 2 rounds used', 5]);
    expect(refusal(ask(loopOf(3), { cap: 1 }))).toEqual([true, 'ask the owner: 3 of 1 rounds used']);
  });

  it('risk:cost no round opens while the head has not moved since the last finished one', () => {
    expect(refusal(ask(loopOf(2), { head: sha(2) }))).toEqual([false, 'refused: nothing changed since round 2']);
    // a yes does not change that, and neither does a later round that no review finished
    expect(refusal(ask(loopOf(5), { head: sha(5), goOn: true }))).toEqual([false, 'refused: nothing changed since round 5']);
    expect(refusal(ask({ bot: 'copilot', rounds: [done(1), { head: sha(2), after: 11 }] }, { head: sha(1) }))).toEqual([false, 'refused: nothing changed since round 1']);
    expect(opened(ask(loopOf(2), { head: sha(1) })).round).toBe(3);
  });

  it('risk:cost no second request goes out while a round is open for this head, and an open round of an older head is still counted', () => {
    const open: PrLoop = { bot: 'copilot', rounds: [done(1), { head: sha(2), after: 11 }] };
    expect(ask(open, { head: sha(2) })).toEqual({ ok: false, ask: false, pending: true, why: `already requested: round 2 waits for the review of ${sha(2).slice(0, 12)}` });
    expect(opened(ask(open, { head: sha(3) })).round).toBe(3);
  });

  it('risk:cost a loop with one bot refuses another one, whatever way the same bot is spelled', () => {
    expect(refusal(ask(loopOf(1), { bot: 'some-reviewer' }))).toEqual([false, 'refused: the loop with copilot is still open on this pull request']);
    for (const bot of ['Copilot', 'copilot-pull-request-reviewer[bot]', 'copilot-pull-request-reviewer']) expect(opened(ask(loopOf(1), { bot })).round, bot).toBe(2);
    expect(opened(ask(undefined, { bot: 'Some-Reviewer[bot]' })).loop.bot).toBe('some-reviewer');
  });

  it('risk:consent a closed loop starts again at round 1, with no yes, no declined item and nothing opened ahead', () => {
    const closed = loopOf(7, { until: 10, yes: true, closed: true, declined: [{ key: 'k', reason: 'r' }] });
    expect(ask(closed)).toEqual({ ok: true, round: 1, of: 5, loop: { bot: 'copilot', rounds: [] } });
    expect(opened(ask(closed, { bot: 'some-reviewer' })).loop.bot).toBe('some-reviewer');
  });

  it('risk:cost a name that is no account name opens no round, since the record could not be read back with its count', () => {
    for (const bot of ['', '[bot]', 'two words', 'a\n## b', 'x'.repeat(51)]) expect(refusal(ask(undefined, { bot })), bot).toEqual([false, 'refused: that is no account name of a bot']);
  });

  it('risk:regression a round needs the full id of the head commit', () => {
    for (const head of ['', 'HEAD', 'abc123']) expect(refusal(ask(undefined, { head })), head).toEqual([false, 'refused: the head commit of the pull request was not read']);
  });
});

it('risk:consent the yes belongs to the loop that got it, and a new loop on the same pull request has none', () => {
  expect(loopYes(undefined)).toBe(false);
  expect(loopYes(loopOf(1))).toBe(false);
  const yes = loopOf(1, { yes: true });
  expect(loopYes(yes)).toBe(true);
  // the next round of the same loop keeps it
  expect(loopYes(opened(ask(yes)).loop)).toBe(true);
  expect(loopYes({ ...yes, closed: true })).toBe(false);
  expect(loopYes(opened(ask({ ...yes, closed: true })).loop)).toBe(false);
});

describe('at which level a round is asked', () => {
  const keys = { botEffortFirst: 'balanced', botEffortLater: 'lite' } as const;

  it('risk:cost round 1 takes the first key, a later round the later one, and a typed level goes before both', () => {
    expect([1, 2, 6].map((n) => levelFor(n, keys))).toEqual(['balanced', 'lite', 'lite']);
    expect([1, 2].map((n) => levelFor(n, { botEffortFirst: 'lite', botEffortLater: 'balanced' }))).toEqual(['lite', 'balanced']);
    expect([levelFor(1, keys, 'lite'), levelFor(2, keys, 'balanced'), levelFor(2, keys, 'max'), levelFor(1, keys, 'adaptive')]).toEqual(['lite', 'balanced', 'max', 'adaptive']);
  });

  it('risk:cost max and adaptive come from a typed request only, whatever a key holds', () => {
    for (const held of ['max', 'adaptive', '']) {
      const bad = { botEffortFirst: held, botEffortLater: held } as unknown as typeof keys;
      expect([1, 2].map((n) => levelFor(n, bad)), held).toEqual(['lite', 'lite']);
    }
  });
});

describe('what is sent when GitHub refuses the level', () => {
  const refused = { reason: 'INVALID_REVIEW_EFFORT', listed: ['adaptive', 'lite', 'balanced', 'max'], earlierMax: false, replaced: false };

  it('risk:cost with no earlier max the request is repeated without a level, with a list or without one', () => {
    expect(levelInstead(refused)).toEqual({ send: true });
    expect(levelInstead({ ...refused, listed: [] })).toEqual({ send: true });
  });

  it('risk:cost after an earlier max the cheapest listed level is sent, by the order lite, balanced', () => {
    expect(levelInstead({ ...refused, earlierMax: true })).toEqual({ send: true, level: 'lite' });
    expect(levelInstead({ ...refused, earlierMax: true, listed: ['max', 'balanced', 'adaptive'] })).toEqual({ send: true, level: 'balanced' });
  });

  it('risk:cost after an earlier max nothing is sent when no cheaper level is listed: not max, not adaptive, not no level', () => {
    const question = { send: false, ask: true, why: 'ask the owner: an earlier review of this pull request ran at max and GitHub lists no cheaper level, so nothing is sent' };
    for (const listed of [[], ['max'], ['adaptive'], ['adaptive', 'max'], ['turbo']]) expect(levelInstead({ ...refused, earlierMax: true, listed }), listed.join()).toEqual(question);
  });

  it('risk:cost a level is replaced once, and a refusal that is not about the level never', () => {
    for (const earlierMax of [false, true]) {
      expect(levelInstead({ ...refused, earlierMax, replaced: true })).toEqual({ send: false, ask: false, why: 'refused: GitHub refused the replaced level too, so nothing more is sent' });
      for (const reason of ['ACTOR_INELIGIBLE', '', 'invalid_review_effort']) {
        expect(levelInstead({ ...refused, earlierMax, reason }), reason).toEqual({ send: false, ask: false, why: 'refused: GitHub did not refuse the level, so no other level is tried' });
      }
    }
  });
});

describe('the loop two places hold', () => {
  const open = (rounds: number, over: Partial<PrLoop> = {}): PrLoop => loopOf(rounds, over);

  it('risk:cost the count that allows the least wins: an open loop over a closed one, then more rounds, then more finished ones', () => {
    const closed = open(5, { closed: true });
    expect([countedLoop(closed, open(1)), countedLoop(open(1), closed)]).toEqual([open(1), open(1)]);
    expect([countedLoop(open(2), open(3)), countedLoop(open(3), open(2))]).toEqual([open(3), open(3)]);
    const waiting: PrLoop = { bot: 'copilot', rounds: [done(1), { head: sha(2), after: 11 }] };
    expect([countedLoop(waiting, open(2)), countedLoop(open(2), waiting)]).toEqual([open(2), open(2)]);
    // equal counts: the first, which is the record of this machine
    const first = open(1, { until: 10 });
    expect(countedLoop(first, open(1))).toBe(first);
    expect([countedLoop(undefined, closed), countedLoop(closed, undefined), countedLoop(undefined, undefined)]).toEqual([closed, closed, undefined]);
  });

  it('risk:cost a round is the same while its head, level and review are, so that only the round that was written is taken back', () => {
    const loop = open(2);
    expect(sameRounds(loop, open(2))).toBe(true);
    for (const other of [undefined, open(1), open(3), { ...loop, bot: 'x' }, { ...loop, rounds: [done(1), { ...done(2), level: 'balanced' as const }] }, { ...loop, rounds: [done(1), { head: sha(2), after: 20, level: 'lite' as const }] }]) {
      expect(sameRounds(other, loop), JSON.stringify(other)).toBe(false);
    }
  });
});

it('risk:cost a round ran at max when its review says so, or when it asked for max and no review has said otherwise', () => {
  const ran = (level?: PrLoop['rounds'][number]['level'], used?: string): boolean => ranAtMax({ bot: 'copilot', rounds: [{ head: sha(1), after: 0, ...(level === undefined ? {} : { level }), ...(used === undefined ? {} : { used }) }] });
  expect([ran('max'), ran('lite', 'max'), ran(undefined, 'max'), ran('max', 'lite'), ran('balanced'), ran()]).toEqual([true, true, true, false, false, false]);
  expect([ranAtMax(undefined), ranAtMax({ bot: 'copilot', rounds: [], closed: true })]).toEqual([false, false]);
});

it('risk:cost the levels GitHub lists are read out of its sentence, and a sentence that lists none gives none', () => {
  const live = (JSON.parse(readFileSync(new URL('fixtures/bot-review/request-422-level.json', import.meta.url), 'utf8')) as { body: { message: string } }).body.message;
  expect(levelsIn(live)).toEqual(['adaptive', 'lite', 'balanced', 'max']);
  expect(levelsIn('Available review efforts: Lite, turbo, balanced')).toEqual(['lite', 'balanced']);
  for (const message of ['', 'The requested review effort is not available.', 'Available review efforts:']) expect(levelsIn(message), message).toEqual([]);
});

const key = (ref: string): string => `${ref}:1:0123456789abcdef`;
const declinedOf = (...refs: string[]): PrLoop['declined'] => refs.map((ref) => ({ key: key(ref), reason: 'not so' }));
const ended = (over: Partial<LoopEndFacts> = {}): LoopEnd => loopEnd({ loop: loopOf(1), verdict: 'items', items: ['discussion_r1', 'discussion_r2'], fixed: new Set(), moved: false, cap: 5, ...over });
const BOTH: Partial<PrLoop> = { declined: declinedOf('discussion_r1', 'discussion_r2') };

describe('where a loop stands', () => {
  it('risk:complex-branching nothing asked yet is not started, and an open round is waited for', () => {
    expect(ended({ loop: undefined })).toBe('not started');
    expect(ended({ loop: loopOf(0) })).toBe('not started');
    expect(ended({ loop: { bot: 'copilot', rounds: [done(1), { head: sha(2), after: 20 }] } })).toBe('waiting');
  });

  it('risk:complex-branching a clean review ends it, and a review that could not be done or is gone is failed', () => {
    expect(ended({ verdict: 'clean', items: [] })).toBe('clean');
    expect(ended({ verdict: 'failed', items: [] })).toBe('failed');
    expect(ended({ verdict: undefined, items: [] })).toBe('failed');
  });

  it('risk:complex-branching a round whose items are all declined, with the head unmoved, ends it', () => {
    expect(ended({ loop: loopOf(1, BOTH) })).toBe('declined');
    // raised again and declined again, each time with the ref of that round
    expect(ended({ loop: loopOf(2, { declined: declinedOf('discussion_r9', 'discussion_r1', 'discussion_r2') }) })).toBe('declined');
    expect(ended({ loop: loopOf(1, BOTH), moved: true })).toBe('goes on');
  });

  it('risk:complex-branching one fixed item, or one with no answer, goes on', () => {
    expect(ended({ loop: loopOf(1, { declined: declinedOf('discussion_r1') }), fixed: new Set(['discussion_r2']) })).toBe('goes on');
    expect(ended({ loop: loopOf(1, { declined: declinedOf('discussion_r1') }) })).toBe('goes on');
    // a fix changed code, whatever was said of it before
    expect(ended({ loop: loopOf(1, BOTH), fixed: new Set(['discussion_r1']) })).toBe('goes on');
  });

  it('risk:cost at the cap an answered round is cap, and an unanswered one is still to be handled', () => {
    const answered = { fixed: new Set(['discussion_r1', 'discussion_r2']) };
    expect(ended({ ...answered, loop: loopOf(5) })).toBe('cap');
    expect(ended({ ...answered, loop: loopOf(1), cap: 1 })).toBe('cap');
    // the owner's yes opened five more
    expect(ended({ ...answered, loop: loopOf(5, { until: 10 }) })).toBe('goes on');
    expect(ended({ loop: loopOf(5) })).toBe('goes on');
    // an end the owner named comes before the cap
    expect(ended({ loop: loopOf(5, BOTH) })).toBe('declined');
  });

  it('risk:regression a summary that holds no point counts as nothing', () => {
    const silent = { noPoint: [key('pullrequestreview-9')] };
    expect(ended({ loop: loopOf(1, silent), items: ['pullrequestreview-9'] })).toBe('clean');
    expect(ended({ loop: loopOf(1, silent), items: ['pullrequestreview-9'], moved: true })).toBe('clean');
    expect(ended({ loop: loopOf(1, { ...silent, ...BOTH }), items: ['pullrequestreview-9', 'discussion_r1'] })).toBe('declined');
    expect(ended({ loop: loopOf(1, silent), items: ['pullrequestreview-9', 'discussion_r1'], fixed: new Set(['discussion_r1']) })).toBe('goes on');
  });
});

describe('what of a pull request is the loop bot\'s', () => {
  const by = (who: Who, login: string): { who: Who; login: string } => ({ who, login });
  const bot = by('copilot', 'Copilot');
  const other = by('bot', 'some-bot[bot]');
  const me = by('self', 'me');

  it('risk:consent an item is the bot\'s only when it opened it and nobody but it and this account wrote in it', () => {
    expect(loopBotItem(loopOf(1), [bot])).toBe(true);
    expect(loopBotItem(loopOf(1), [bot, me, by('copilot', 'copilot-pull-request-reviewer[bot]')])).toBe(true);
    expect(loopBotItem(loopOf(1, { bot: 'some-bot' }), [other])).toBe(true);
    expect(loopBotItem(loopOf(1), [])).toBe(false);
    expect(loopBotItem(loopOf(1), [other])).toBe(false);
    expect(loopBotItem(loopOf(1), [me])).toBe(false);
    for (const who of ['person', 'outsider'] as const) {
      expect(loopBotItem(loopOf(1), [bot, by(who, 'dana')]), who).toBe(false);
      expect(loopBotItem(loopOf(1), [by(who, 'dana'), bot]), who).toBe(false);
    }
    // a person's account named like the bot is a person
    expect(loopBotItem(loopOf(1), [by('person', 'copilot')])).toBe(false);
    expect(loopBotItem(loopOf(1, { closed: true }), [bot])).toBe(false);
    expect(loopBotItem(undefined, [bot])).toBe(false);
  });

  it('risk:regression the declined and the silent items of a loop are kept once each, and read back from the record', () => {
    const first = withDeclined(loopOf(1), [{ key: key('discussion_r1'), path: 'src/a.ts', line: 3, reason: 'a' }, { key: key('discussion_r2'), reason: 'b' }]);
    const again = withDeclined(first, [{ key: 'discussion_r1:5:aaaaaaaaaaaaaaaa', reason: 'c' }]);
    expect(again.declined?.map((d) => d.reason)).toEqual(['b', 'c']);
    expect(withoutDeclined(again, ['discussion_r1', 'discussion_r2'])).not.toHaveProperty('declined');
    const silent = withNoPoint(withNoPoint(again, key('pullrequestreview-9')), key('pullrequestreview-9'));
    expect(silent.noPoint).toEqual([key('pullrequestreview-9')]);

    const read = (loop: unknown): PrLoop | undefined => parseWork(formatWork({ version: 1, pulls: { 'acme/app#12': { ticket: 'T-1', at: 'now', held: [], loop: loop as PrLoop } } })).work.pulls['acme/app#12']?.loop;
    expect(read(silent)).toEqual(silent);
    // only a summary is ever silent
    expect(read({ ...silent, noPoint: [key('discussion_r1'), 'pullrequestreview-9', 7, key('pullrequestreview-9')] })?.noPoint).toEqual([key('pullrequestreview-9')]);
  });
});
