// The pure part of the product knowledge measurement (scripts/product-measure-count.mjs): the four metrics, the baseline, the owner's thresholds and the leak check. No git, no file, no model.
import { expect, it } from 'vitest';

type Bytes = { with: number; without: number };
type Ground = { kind: string; ref: string };
type Finding = { severity: string; restsOn?: Ground; restsOnAlso?: Ground[] };
type Facts = { n?: number; taskBriefs?: number; reviewPackages?: number; findings?: Finding[]; intentFindings?: Finding[]; ticketRuleIds?: string[]; executorRuleIds?: string[]; bytes?: { executor: Bytes; reviewer: Bytes }; confirmed?: number };
type Counted = { taskBriefs: number; reviewPackages: number; bytes: { executor: Bytes; reviewer: Bytes }; findings: number; intent: number; executor: number; confirmed: number };
type Summary = {
  tickets: number;
  taskBriefs: number;
  reviewPackages: number;
  bytesPerDispatch: { executor: Bytes; reviewer: Bytes };
  bytesTotal: Bytes;
  findings: number;
  intent: number;
  executor: number;
  confirmedTickets: number;
  mergeConflicts: number;
  ruleEdits: number;
  inFlight: { total: number; max: number };
  mismatches: number;
};
type Growth = { pairs: number; with: number; without: number; fraction: number };
type Candidate = { id: string; at: string; claim: number; pin: string };
type Report = { label: string; date: string; rules: number; terms: number; wanted: number; unpinned: number; measured: Summary; baseline: Summary; tickets: Record<string, number>[]; growth: Growth | undefined; verdict: string };
type Count = {
  GROWTH_LIMIT: number;
  PASS_MIN_TICKETS: number;
  MEASURED_TICKETS: number;
  MIN_RULES: number;
  MIN_TERMS: number;
  countTicket: (f: Facts) => Counted;
  summaryOf: (c: Counted[], w?: { mergeConflicts?: number; inFlight?: number[]; mismatches?: number }) => Summary;
  growthOf: (pairs: { with: number; without: number }[] | undefined) => Growth | undefined;
  verdictOf: (i: { rules: number; terms: number; wanted?: number; tickets: Counted[]; growth: Growth | undefined }) => string;
  measuredOf: (c: Candidate[], o: { from: string; n?: number }) => Candidate[];
  baselineOf: (c: Candidate[], o: { from: string; before?: number; n?: number }) => Candidate[];
  pinBelow: (pin: string, from: string) => boolean;
  leakCheck: (text: string, g: { folder?: string | string[]; remote?: string[] }) => string | undefined;
  remoteSegments: (url: string) => string[];
  renderReport: (r: Report, g: { folder?: string | string[]; remote?: string[] }) => string;
  renderJson: (r: Report, g: { folder?: string | string[]; remote?: string[] }) => string;
};
const load = async (): Promise<Count> => (await import(new URL('../../../scripts/product-measure-count.mjs', import.meta.url).href)) as Count;

const rule = (ref = 'T-1.r1'): Ground => ({ kind: 'rule', ref });
const bytes = { executor: { with: 900, without: 400 }, reviewer: { with: 1200, without: 700 } };
const counted = (c: Count, f: Facts = {}): Counted => c.countTicket({ n: 1, taskBriefs: 2, reviewPackages: 1, bytes, ...f });
/** Five measured tickets: `confirmed` of them with one confirmed finding, and `executor` cites on the first. */
const five = (c: Count, o: { confirmed?: number; findings?: number; executor?: number; extra?: Record<string, unknown> } = {}): Counted[] =>
  Array.from({ length: 5 }, (_, i) => ({
    ...counted(c, {
      n: i + 1,
      findings: i < (o.findings ?? o.confirmed ?? 0) ? [{ severity: 'Must', restsOn: rule() }] : [],
      executorRuleIds: i === 0 && (o.executor ?? 0) > 0 ? ['T-1.r1'] : [],
      confirmed: i < (o.confirmed ?? 0) ? 1 : 0,
    }),
    ...(o.extra ?? {}),
  }));
const growth = (c: Count, fraction: number): Growth => c.growthOf([{ with: 1000 * (1 + fraction), without: 1000 }]) as Growth;

it('risk:parsing a ticket counts its dispatches, its bytes with and without the rules and its cites of a rule (D-11)', async () => {
  const c = await load();
  const t = counted(c, {
    findings: [
      { severity: 'Must', restsOn: rule('T-1.r1') },
      { severity: 'Should', restsOn: { kind: 'ac', ref: 'ac-1' }, restsOnAlso: [rule('T-1.r2')] },
      { severity: 'Nice', restsOn: rule('T-1.r3') },
      { severity: 'Must', restsOn: { kind: 'Rejected', ref: 'a line' } },
    ],
    intentFindings: [{ severity: 'Should', restsOn: { kind: 'Rejected', ref: 'a line' } }, { severity: 'Must', restsOn: { kind: 'decision', ref: 'D-01' } }],
    ticketRuleIds: ['T-1.r1', 'T-1.r1', 'T-1.r2'],
    executorRuleIds: ['T-1.r4', 'T-1.r4'],
    confirmed: 2,
  });
  // Must and Should findings resting on a rule (also as the second ground): two; a Nice and a Rejected ground are not; intent: one Rejected finding plus two distinct rule ids the ticket names
  expect(t).toMatchObject({ taskBriefs: 2, reviewPackages: 1, findings: 2, intent: 3, executor: 1, confirmed: 2 });
  expect(t.bytes).toEqual(bytes);
});

it('risk:data-loss a confirmed count above the cites it can be about is refused, and a negative or fractional one too (D-11)', async () => {
  const c = await load();
  expect(() => counted(c, { n: 3, confirmed: 1 })).toThrow(/ticket 3.*only 0/);
  expect(() => counted(c, { findings: [{ severity: 'Must', restsOn: rule() }], confirmed: 2 })).toThrow(RangeError);
  expect(() => counted(c, { findings: [{ severity: 'Must', restsOn: rule() }], confirmed: -1 })).toThrow(RangeError);
  expect(() => counted(c, { findings: [{ severity: 'Must', restsOn: rule() }], confirmed: 0.5 })).toThrow(RangeError);
});

it('risk:regression metric (a) averages the bytes per dispatch over the tickets and totals them over the dispatches (D-11)', async () => {
  const c = await load();
  const a = counted(c, { taskBriefs: 3, reviewPackages: 2 });
  const b = counted(c, { taskBriefs: 1, reviewPackages: 0, bytes: { executor: { with: 1100, without: 600 }, reviewer: { with: 0, without: 0 } } });
  const s = c.summaryOf([a, b]);
  expect(s).toMatchObject({ tickets: 2, taskBriefs: 4, reviewPackages: 2 });
  expect(s.bytesPerDispatch.executor).toEqual({ with: 1000, without: 500 });
  expect(s.bytesPerDispatch.reviewer).toEqual({ with: 600, without: 350 });
  expect(s.bytesTotal).toEqual({ with: 3 * 900 + 2 * 1200 + 1 * 1100, without: 3 * 400 + 2 * 700 + 1 * 600 });
  expect(c.summaryOf([])).toMatchObject({ tickets: 0, bytesTotal: { with: 0, without: 0 }, inFlight: { total: 0, max: 0 } });
});

it('risk:parsing metric (c) is the growth of the paired tokens, and is not run without a pair or a base (D-11)', async () => {
  const c = await load();
  const g = c.growthOf([{ with: 1100, without: 1000 }, { with: 300, without: 250 }]) as Growth;
  expect(g.pairs).toBe(2);
  expect(g.fraction).toBeCloseTo(150 / 1250, 10);
  expect(c.growthOf([])).toBeUndefined();
  expect(c.growthOf(undefined)).toBeUndefined();
  expect(c.growthOf([{ with: 5, without: 0 }])).toBeUndefined();
});

it('risk:parsing metric (d) counts the merges, the rule edits, the tickets in flight at each and the mismatches of a window (D-11)', async () => {
  const c = await load();
  const s = c.summaryOf([], { mergeConflicts: 2, inFlight: [3, 0, 1], mismatches: 4 });
  expect(s).toMatchObject({ mergeConflicts: 2, ruleEdits: 3, inFlight: { total: 4, max: 3 }, mismatches: 4 });
});

it('risk:regression the verdict is PASS at 2 of 5 confirmed with 18% growth, STOP at no cite, SWITCH at 25% with no executor cite and INCONCLUSIVE at 1 of 5 (D-11)', async () => {
  const c = await load();
  const base = { rules: 15, terms: 10, wanted: 5 };
  expect(c.verdictOf({ ...base, tickets: five(c, { confirmed: 2 }), growth: growth(c, 0.18) })).toBe('PASS');
  expect(c.verdictOf({ ...base, tickets: five(c), growth: growth(c, 0.18) })).toBe('STOP');
  expect(c.verdictOf({ ...base, tickets: five(c), growth: undefined })).toBe('STOP');
  expect(c.verdictOf({ ...base, tickets: five(c, { findings: 1 }), growth: growth(c, 0.25) })).toBe('SWITCH');
  expect(c.verdictOf({ ...base, tickets: five(c, { confirmed: 1 }), growth: growth(c, 0.1) })).toBe('INCONCLUSIVE');
  // growth above the limit with an executor-side cite is no SWITCH, and without a confirmation no PASS
  expect(c.verdictOf({ ...base, tickets: five(c, { confirmed: 2, executor: 1 }), growth: growth(c, 0.25) })).toBe('INCONCLUSIVE');
  // the limit itself passes; one thousandth over is no PASS and, with no executor-side cite, a SWITCH
  expect(c.verdictOf({ ...base, tickets: five(c, { confirmed: 2 }), growth: c.growthOf([{ with: 1200, without: 1000 }]) })).toBe('PASS');
  expect(c.verdictOf({ ...base, tickets: five(c, { confirmed: 2 }), growth: c.growthOf([{ with: 1201, without: 1000 }]) })).toBe('SWITCH');
  // no replay is no PASS; fewer tickets than asked for decide nothing
  expect(c.verdictOf({ ...base, tickets: five(c, { confirmed: 3 }), growth: undefined })).toBe('INCONCLUSIVE');
  expect(c.verdictOf({ ...base, tickets: five(c, { confirmed: 3 }).slice(0, 3), growth: growth(c, 0.1) })).toBe('INCONCLUSIVE');
  expect(c.verdictOf({ ...base, tickets: five(c).slice(0, 3), growth: growth(c, 0.1) })).toBe('INCONCLUSIVE');
  expect(c.verdictOf({ ...base, wanted: 3, tickets: five(c, { confirmed: 2 }).slice(0, 3), growth: growth(c, 0.1) })).toBe('PASS');
});

it('risk:regression a repository with fewer than 15 rules or 10 terms is not measurable whatever else it holds (D-11)', async () => {
  const c = await load();
  const tickets = five(c, { confirmed: 5 });
  expect(c.verdictOf({ rules: 14, terms: 10, tickets, growth: growth(c, 0.1) })).toBe('not measurable');
  expect(c.verdictOf({ rules: 15, terms: 9, tickets, growth: growth(c, 0.1) })).toBe('not measurable');
  expect(c.verdictOf({ rules: 15, terms: 10, tickets, growth: growth(c, 0.1) })).toBe('PASS');
});

it('risk:regression no verdict reads review rounds or total tokens (D-11)', async () => {
  const c = await load();
  const base = { rules: 15, terms: 10, wanted: 5 };
  for (const [confirmed, g, want] of [[2, 0.18, 'PASS'], [0, 0.18, 'STOP'], [1, 0.25, 'SWITCH'], [1, 0.1, 'INCONCLUSIVE']] as const) {
    const plain = five(c, { confirmed, findings: confirmed, executor: 0 });
    // rounds and tokens carried on every ticket, and on the growth, at wildly different sizes
    const loud = five(c, { confirmed, findings: confirmed, executor: 0, extra: { reviewRounds: 99, totalTokens: 9_999_999, rounds: 7 } });
    const quiet = five(c, { confirmed, findings: confirmed, executor: 0, extra: { reviewRounds: 0, totalTokens: 0, rounds: 0 } });
    expect(c.verdictOf({ ...base, tickets: plain, growth: growth(c, g) })).toBe(want);
    expect(c.verdictOf({ ...base, tickets: loud, growth: { ...growth(c, g), totalTokens: 1, reviewRounds: 50 } as Growth })).toBe(want);
    expect(c.verdictOf({ ...base, tickets: quiet, growth: growth(c, g) })).toBe(want);
  }
});

it('risk:regression the measured tickets are the first claimed at or after the release and the baseline the last before them (D-11)', async () => {
  const c = await load();
  const one = (id: string, claim: number, pin: string): Candidate => ({ id, at: 'x', claim, pin });
  const all = [
    ...Array.from({ length: 7 }, (_, i) => one(`old${i}`, 100 + i, i < 3 ? '0.30.0' : '0.31.0')),
    one('mid', 300, '0.32.0'),
    ...Array.from({ length: 6 }, (_, i) => one(`new${i}`, 400 + i, '0.33.1')),
    one('late', 90, '0.32.0'),
    one('none', 500, 'not-a-pin'),
  ];
  const measured = c.measuredOf(all, { from: '0.32.0' });
  expect(measured.map((x) => x.id)).toEqual(['late', 'mid', 'new0', 'new1', 'new2']);
  const baseline = c.baselineOf(all, { from: '0.32.0', before: measured[0].claim });
  // `late` was claimed first (time 90), so nothing is before it
  expect(baseline).toEqual([]);
  const without = all.filter((x) => x.id !== 'late');
  const m2 = c.measuredOf(without, { from: '0.32.0' });
  expect(m2.map((x) => x.id)).toEqual(['mid', 'new0', 'new1', 'new2', 'new3']);
  expect(c.baselineOf(without, { from: '0.32.0', before: m2[0].claim }).map((x) => x.id)).toEqual(['old2', 'old3', 'old4', 'old5', 'old6']);
  expect(c.baselineOf(without, { from: '0.32.0', before: m2[0].claim, n: 2 }).map((x) => x.id)).toEqual(['old5', 'old6']);
  expect(c.measuredOf(without, { from: '0.32.0', n: 2 }).map((x) => x.id)).toEqual(['mid', 'new0']);
  // with no measured ticket every older one is a candidate, a ticket with no plain pin is in neither set
  expect(c.baselineOf(all, { from: '0.32.0' }).map((x) => x.id)).toEqual(['old2', 'old3', 'old4', 'old5', 'old6']);
  expect([...measured, ...baseline].some((x) => x.id === 'none')).toBe(false);
  expect([c.pinBelow('0.9.0', '0.10.0'), c.pinBelow('0.32.0', '0.32.0'), c.pinBelow('1.0.0', '0.32.0'), c.pinBelow('x', '0.32.0')]).toEqual([true, false, false, false]);
});

const guard = { folder: 'payments-hub', remote: ['git@github.com:zorbco/payments-hub.git', 'https://example.invalid/zorbco/ledger-core'] };

it('risk:security the leak check names the folder or a path segment of a remote, as a whole word without regard to case (D-10)', async () => {
  const c = await load();
  expect(c.leakCheck('a report of Payments-Hub counts', guard)).toBe('payments-hub');
  expect(c.leakCheck('team ZORBCO measured', guard)).toBe('zorbco');
  expect(c.leakCheck('the ledger-core tickets', guard)).toBe('ledger-core');
  expect(c.leakCheck('counts of github.com', guard)).toBe('github.com');
  // a name inside a longer word is no leak, and the user part of an ssh remote and a short name are not words of the repository
  expect(c.leakCheck('the zorbcoin and apps-payments-hubs', guard)).toBeUndefined();
  expect(c.leakCheck('git is spawned, and a is a word', { folder: 'a', remote: ['git@host.example:o/r.git'] })).toBeUndefined();
  expect(c.leakCheck('the app approach', { folder: 'app' })).toBe('app');
  expect(c.leakCheck('the approach', { folder: 'app' })).toBeUndefined();
  expect(c.leakCheck('x', { folder: ['alpha', 'beta'] })).toBeUndefined();
  expect(c.leakCheck('beta', { folder: ['alpha', 'beta'] })).toBe('beta');
  expect(c.remoteSegments('ssh://git@host.example:2222/team/app.git')).toEqual(['host.example', '2222', 'team', 'app']);
});

const REPORT = (c: Count, label: string): Report => {
  const tickets = five(c, { confirmed: 2 });
  return {
    label,
    date: '2026-12-08',
    rules: 15,
    terms: 10,
    wanted: 5,
    unpinned: 1,
    measured: c.summaryOf(tickets, { mergeConflicts: 1, inFlight: [2], mismatches: 1 }),
    baseline: c.summaryOf(five(c), {}),
    tickets: tickets.map((t, i) => ({ n: i + 1, taskBriefs: t.taskBriefs, reviewPackages: t.reviewPackages, findings: t.findings, intent: t.intent, executor: t.executor, confirmed: t.confirmed })),
    growth: growth(c, 0.18),
    verdict: 'PASS',
  };
};

it('risk:security renderReport and renderJson refuse a text that names the repository and return counts otherwise (D-10)', async () => {
  const c = await load();
  const text = c.renderReport(REPORT(c, 'team-a'), guard);
  expect(text).toContain('Verdict: PASS');
  expect(text).toContain('## (a) Product text per dispatch, in bytes');
  expect(text).toContain('| 1 | 2 | 1 | 1 | 0 | 0 | 1 |');
  expect(text).toContain('growth 18.0% against a limit of 20.0%');
  expect(c.renderJson(REPORT(c, 'team-a'), guard)).toContain('"verdict": "PASS"');
  // the label is the one free word of the report
  expect(() => c.renderReport(REPORT(c, 'payments-hub'), guard)).toThrow(/nothing was written/);
  expect(() => c.renderJson(REPORT(c, 'zorbco'), guard)).toThrow(/nothing was written/);
  // the error never prints the word it refused
  try {
    c.renderReport(REPORT(c, 'payments-hub'), guard);
  } catch (e) {
    expect(String((e as Error).message)).not.toContain('payments-hub');
  }
});

it('risk:regression the thresholds are the owner\'s numbers and are named once in the module (D-11)', async () => {
  const c = await load();
  expect([c.GROWTH_LIMIT, c.PASS_MIN_TICKETS, c.MEASURED_TICKETS, c.MIN_RULES, c.MIN_TERMS]).toEqual([0.2, 2, 5, 15, 10]);
});
