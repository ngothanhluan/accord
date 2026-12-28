// Phase 9 D-11, Ruling R12 and the CONTEXT Ruling "the D-11 window": the two suggestions `/accord` can show from the scout's own numbers. Pure: the CLI reads the records and scores of the last scored tickets
// from git and hands them in; nothing here reads a file, calls a model or writes anything, and a suggestion is only text the owner may turn into a ticket with a yes.
// T-09-13: every printed word comes from this file's fixed sentences, counts, `SCOUT_LADDER` names and `MISSED_KINDS` names; nothing read from a record or a report is ever printed.
import { SCOUT_LADDER, repairPlan } from '../scout/ladder.js';
import type { Rung } from '../scout/ladder.js';
import type { ScoutRunRecord } from '../scout/runs.js';
import { MISSED_KINDS } from '../scout/score.js';

/** The window: a suggestion looks at this many of the last scored tickets with records, and there is none while fewer are scored (9-ac-7). */
export const SCOUT_SUGGEST_MIN = 5;
/** A kind of file missed on at least this many of the window's tickets suggests adding that kind to the candidate list. */
export const SCOUT_SUGGEST_MISSED_MIN = 4;
/** The start rung passing first try on at most this many of the window's tickets, while a higher rung passed every attempt it made, suggests starting there. */
export const SCOUT_SUGGEST_FIRST_TRY_MAX = 2;

/** One ticket the loader read: its scout run records and, when it is done and has a saved report, the kinds of files its scout missed. A ticket with no `score` is not counted. */
export interface ScoutTicketStats {
  id: string;
  records: ScoutRunRecord[];
  score?: { missed: { kind: string }[] };
}

export interface ScoutSuggestion {
  rule: 'start-rung' | 'missed-kind';
  text: string;
}

// The model aliases and efforts a rung line may name: the ones a dispatch can say, so a start read from a config can never put its own text into a line.
const ALIASES: readonly string[] = SCOUT_LADDER.map((r) => r.model);
const EFFORTS: readonly string[] = ['low', 'medium', 'high', 'xhigh', 'max'];

const same = (a: Rung, b: Rung): boolean => a.model === b.model && a.effort === b.effort;
const name = (r: Rung): string => r.model + ' ' + r.effort;

/** A ticket passed first try when no record of it is a repair and a passing record was asked at the start rung (a `candidates` record is not a repair, D-07). */
function firstTry(t: ScoutTicketStats, start: Rung): boolean {
  return t.records.every((r) => r.kind !== 'repair') && t.records.some((r) => r.pass && same(r.asked, start));
}

function startRung(window: readonly ScoutTicketStats[], start: Rung): ScoutSuggestion | undefined {
  if (!ALIASES.includes(start.model) || !EFFORTS.includes(start.effort)) return undefined;
  const plan = repairPlan(start);
  if (!plan.named) return undefined; // a start off the ladder (`inherit`, a `claude-*` id)
  const first = window.filter((t) => firstTry(t, start)).length;
  if (first > SCOUT_SUGGEST_FIRST_TRY_MAX) return undefined;
  const all = window.flatMap((t) => t.records);
  // R1's order from the lowest rung above the start; a rung with no attempt in the window never qualifies
  for (const rung of plan.rungs.filter((r) => !same(r, start))) {
    const asked = all.filter((r) => same(r.asked, rung));
    if (asked.length === 0 || !asked.every((r) => r.pass)) continue;
    return {
      rule: 'start-rung',
      text:
        `suggest: the scout's first rung ${name(start)} passed with no repair on ${first} of the last ${SCOUT_SUGGEST_MIN} scored tickets, and ${name(rung)} passed ${asked.length} of ${asked.length} attempts on them: ` +
        "queue a ticket to start the scout there (models.scout), on the owner's yes",
    };
  }
  return undefined;
}

function missedKinds(window: readonly ScoutTicketStats[]): ScoutSuggestion[] {
  const out: ScoutSuggestion[] = [];
  // `other` is not a kind of file a candidate rule can look for, and a candidate list never holds a generated copy, so a ticket to add them would have no end: neither suggests one
  for (const kind of MISSED_KINDS.filter((k) => k !== 'other' && k !== 'generated copy')) {
    const count = window.filter((t) => (t.score?.missed ?? []).some((m) => m.kind === kind)).length;
    if (count < SCOUT_SUGGEST_MISSED_MIN) continue;
    out.push({
      rule: 'missed-kind',
      text: `suggest: the scout missed ${kind} files on ${count} of the last ${SCOUT_SUGGEST_MIN} scored tickets: queue a ticket to add ${kind} files to the candidate list, on the owner's yes`,
    });
  }
  return out;
}

/**
 * R12: the suggestions over the last `SCOUT_SUGGEST_MIN` scored tickets (`tickets` newest first; a ticket with no score is skipped), none while fewer are scored. The start rung is `start` (D-02, `scoutStart`).
 * Start rung: the start passed first try on at most `SCOUT_SUGGEST_FIRST_TRY_MAX` of the window while the lowest rung above it that was asked in the window passed every attempt (at least one) names that rung with its count.
 * Missed kind: a kind of `MISSED_KINDS` (but `other` and `generated copy`) that the score of at least `SCOUT_SUGGEST_MISSED_MIN` of the window missed.
 */
export function scoutSuggestions(tickets: readonly ScoutTicketStats[], start: Rung): ScoutSuggestion[] {
  const window = tickets.filter((t) => t.score !== undefined).slice(0, SCOUT_SUGGEST_MIN);
  if (window.length < SCOUT_SUGGEST_MIN) return [];
  const rung = startRung(window, start);
  return [...(rung === undefined ? [] : [rung]), ...missedKinds(window)];
}
