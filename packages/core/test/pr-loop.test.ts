// The rules of a bot review loop (pr/loop.ts): whether one more round may open, at which level it is asked, what is sent when GitHub refuses the level, and whose yes counts. Each request is a paid review, so the
// tables hold every case in which one must not go out.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { countedLoop, levelFor, levelInstead, levelsIn, loopYes, nextBotRound, ranAtMax, sameRounds } from '../src/index.js';
import type { LoopRound, NextBotRound, PrLoop } from '../src/index.js';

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
