// `accord gate done` names each open finding marked as a data-loss or security risk that the owner's `verdict: accepted-by-owner` passes over, as a warning that blocks nothing. Where Done already refuses the
// finding (the review budget's stop, a drop of the judge that waits for the owner) the refusal stands alone.
import { expect, it } from 'vitest';
import { gateDone, loadSnapshot, parseRounds, setFrontmatterKey } from '../src/index.js';
import { acHash } from '../src/gate/hash.js';
import type { LensFacts, LensMode, RepoSnapshot } from '../src/index.js';
import { approved } from './helpers/approve.js';
import { CONFIG, junit, laneTicket, PLAN, REPORT } from '../../../test/helpers/lane.js';
import { claimedUnder, facts, H, scopeSnapshot, v2Review } from '../../../test/helpers/review-v2.js';
import type { RoundSpec } from '../../../test/helpers/review-v2.js';

const CUT = '0.40.0';
const REVIEW = 'accord/tickets/T-1/review.md';
const RULE = 'gate.risk-accepted';
const OK = '\nverdict: accepted-by-owner "ship it"\n';

/** `<severity> <n>` of a finding in src/a.ts with `state` and its marks, checked by the judge unless the judge dropped it. */
const line = (severity: 'Must' | 'Should' | 'Nice', n: number, state = 'open', ...marks: string[]): string =>
  `${severity} ${n}: the export overwrites the old file — src/a.ts:1 — ${state}${['kind: other', ...marks, ...(state.startsWith('dropped') ? [] : ['judge: holds'])].map((m) => ` — ${m}`).join('')}`;
const risk = (kind = 'data-loss', severity: 'Must' | 'Should' = 'Must', n = 1): string => line(severity, n, 'open', `risk: ${kind}`);
const DROPPED = 'dropped by judge: src/a.ts:1 "it is checked"';

interface Built {
  cycles?: RoundSpec[][];
  lines?: string[];
  review?: string;
  tail?: string;
  ledger?: string;
  pin?: string;
  lane?: 'M' | 'S';
  config?: string;
  doneOnDefault?: true;
}

/** A ticket claimed at 0.40.0 whose review.md holds `cycles`, or one round with `lines`, ended by the owner's quoted verdict unless `tail` says otherwise; src/a.ts has a line 1 to cite. */
function build(o: Built): RepoSnapshot {
  const review = o.review ?? v2Review(o.cycles ?? [[{ lines: o.lines ?? [] }]], o.tail ?? OK);
  const count = [...review.matchAll(/^## Round /gm)].length;
  const snap = scopeSnapshot({
    review,
    facts: facts(Array.from({ length: count }, () => [])),
    ...(o.ledger === undefined ? {} : { ledger: o.ledger }),
    ...(o.lane === undefined ? {} : { lane: o.lane }),
    ...(o.config === undefined ? {} : { config: o.config }),
    ...(o.doneOnDefault === undefined ? {} : { doneOnDefault: o.doneOnDefault }),
  });
  return { ...claimedUnder(snap, o.pin ?? CUT), places: { 'T-1': { 'src/a.ts:1': true } } };
}

const done = (snap: RepoSnapshot) => gateDone(snap, 'T-1');
const warned = (snap: RepoSnapshot) => done(snap).findings.filter((f) => f.rule === RULE);
const refusals = (snap: RepoSnapshot) => done(snap).findings.filter((f) => f.rule === 'gate.review-rounds').map((f) => f.reason);
const findingLine = (snap: RepoSnapshot, cycle = 0, round = 0, i = 0): number => snap.work!['T-1'].rounds!.cycles[cycle].rounds[round].findings[i].line;
const levels = (level: string): string => `${CONFIG}strictness:\n  levels:\n    ${RULE}: ${level}\n`;

it('risk:regression an open data-loss or security Must under accepted-by-owner is one warning at its line that names it and blocks nothing', () => {
  for (const kind of ['data-loss', 'security']) {
    const snap = build({ lines: [risk(kind)] });
    const out = warned(snap);
    expect(out, kind).toHaveLength(1);
    expect(out[0], kind).toMatchObject({ level: 'warning', file: REVIEW, line: findingLine(snap) });
    expect(out[0].reason, kind).toBe(
      `finding 1.1 "Must 1: the export overwrites the old file — src/a.ts:1 — open — kind: other — risk: ${kind} — judge: holds" is marked risk: data-loss or risk: security and still open, and the owner's sentence of verdict: accepted-by-owner passes over it; nothing is blocked unless strictness.levels raises ${RULE} to an error`,
    );
    // the verdict of Done and every other finding are those of the same ticket without it
    const without = build({ lines: [] });
    expect(done(snap).verdict, kind).toBe(done(without).verdict);
    expect(done(snap).findings.filter((f) => f.rule !== RULE), kind).toEqual(done(without).findings);
  }
});

it('risk:regression a Should marked as a risk and a lane S ticket are warned about too, and each finding gets its own warning', () => {
  expect(warned(build({ lines: [risk('security', 'Should')] }))).toHaveLength(1);
  expect(warned(build({ lines: [risk()], lane: 'S' }))).toHaveLength(1);
  const two = warned(build({ lines: [risk(), risk('security', 'Should', 2)] }));
  expect(two.map((f) => f.reason.split(' "')[0])).toEqual(['finding 1.1', 'finding 1.2']);
});

it('risk:regression no warning without a risk mark, for a finding that is fixed or closed by the owner\'s words, or where no accepted verdict passes over it', () => {
  const silent: [string, Built][] = [
    ['a Must with no risk mark', { lines: [line('Must', 1)] }],
    ['fixed', { lines: [line('Must', 1, 'fixed in abc1234', 'risk: security', 'checked: src/a.ts:1', 'addressed: src/a.ts:1')] }],
    ['dropped with the owner\'s words', { lines: [line('Must', 1, DROPPED, 'risk: security', 'owner: "not reachable"')] }],
    ['no verdict', { lines: [risk()], tail: '\n' }],
    ['an accepted verdict with no sentence', { lines: [risk()], tail: '\nverdict: accepted-by-owner\n' }],
    ['converged', { lines: [risk()], tail: '\nverdict: converged\n' }],
    ['converged on an older claim', { lines: [risk()], tail: '\nverdict: converged\n', pin: '0.39.0' }],
    ['done on the default branch', { lines: [risk()], doneOnDefault: true }],
  ];
  for (const [what, o] of silent) expect(warned(build(o)), what).toEqual([]);
  expect(warned(build({ lines: [risk()], pin: '0.23.0' })), 'it has no cut-off by the claim').toHaveLength(1);
});

it('risk:regression no warning for a warn or ask team lens finding, or for a plan or approach record', () => {
  const review = v2Review([[{ lines: ['### Lens db', line('Must', 1, 'open', 'lens: db'), 'Lens: db ran'] }]], OK);
  const withFact = (mode: LensMode): RepoSnapshot => {
    const fact: LensFacts = { rounds: [{ head: H(1), lenses: ['db'] }], modes: { db: mode } };
    return { ...build({ review }), lensFacts: { 'T-1': fact } };
  };
  expect(warned(withFact('warn'))).toEqual([]);
  expect(warned(withFact('ask'))).toEqual([]);

  const snap = build({ lines: [] });
  const record = `Round record: 1\n\n## Round 1 (whole)\n\n1. Must — a gap — open — risk: security\n${OK}`;
  const both = {
    ...snap,
    work: {
      ...snap.work,
      'T-1': { ...snap.work!['T-1'], planRounds: parseRounds('accord/tickets/T-1/plan-review.md', record, 'plan'), approachRounds: parseRounds('accord/tickets/T-1/approach-review.md', record, 'approach') },
    },
  };
  expect(warned(both)).toEqual([]);
});

it('risk:regression at the review budget\'s stop the refusal stands alone, and an earlier cycle\'s accepted risk is still warned about', () => {
  const should = (n: number): string => line('Should', n);
  const stopped: RoundSpec[] = [{ lines: [should(1), should(2), should(3)] }, { lines: [should(1), risk('security', 'Must', 2)] }, { lines: [should(1)] }];
  const at = build({ cycles: [stopped] });
  expect(refusals(at)).toHaveLength(1);
  expect(refusals(at)[0]).toContain('2.2 "Must 2: the export overwrites the old file');
  expect(refusals(at)[0]).toContain('which verdict: accepted-by-owner does not lift');
  expect(warned(at)).toEqual([]);

  // two cycles: the first was ended by the owner below its stop, the second stops
  const review = v2Review([[{ lines: [risk()] }], stopped], OK).replace('verdict: converged', 'verdict: accepted-by-owner "the first cycle ships"');
  const two = build({ review });
  expect(refusals(two)).toHaveLength(1);
  const out = warned(two);
  expect(out).toHaveLength(1);
  expect(out[0].line).toBe(findingLine(two));
  expect(out[0].reason).toContain('finding 1.1 of cycle 1 "Must 1:');

  // under the older round rules the verdict lifts the stop whole, so the warning is what names the finding
  // a ticket claimed before the judge's cut-off reads its record without the judge's mark
  const unjudged = v2Review([[{ lines: [risk()] }, { lines: [should(1)] }, { lines: [should(1)] }]], OK).replaceAll(' — judge: holds', '');
  const older = build({ review: unjudged, pin: '0.23.0' });
  expect(refusals(older)).toEqual([]);
  expect(warned(older)).toHaveLength(1);
});

it('risk:regression a finding the judge dropped that waits for the owner is refused and not warned about too', () => {
  const snap = build({ lines: [line('Must', 1, DROPPED, 'risk: security')] });
  expect(refusals(snap).filter((r) => r.includes('dropped by the judge'))).toHaveLength(1);
  expect(warned(snap)).toEqual([]);
  // with the judge off nothing refuses it, so it is named
  const off = build({ lines: [line('Must', 1, DROPPED, 'risk: security')], config: CONFIG.replace('  mode: outcome\n', '  mode: outcome\n  judge: off\n') });
  expect(refusals(off)).toEqual([]);
  expect(warned(off)).toHaveLength(1);
});

it('risk:regression a risk the owner passed over at an earlier slice is named although the cycle ends converged', () => {
  const slices = (second: string): string =>
    `Round record: 2\n\n## Round 1 head ${H(1)}\n\n${risk()}\n\nverdict: accepted-by-owner "slice 1 ships"\n\n## Round 2 head ${H(2)}\n\n${second}\n\nverdict: converged\n`;
  const snap = build({ review: slices('No findings') });
  expect(warned(snap).map((f) => f.line)).toEqual([findingLine(snap)]);
  // a risk of a round after the owner's sentence is not passed over by it: converged has its own refusal
  const later = build({ review: slices(risk('security')) });
  expect(warned(later).map((f) => f.line)).toEqual([findingLine(later)]);
  expect(refusals(later).filter((r) => r.includes('finding 2.1 is a Must marked risk:'))).toHaveLength(1);
});

it('risk:regression strictness.levels turns the warning off or raises it to an error', () => {
  expect(warned(build({ lines: [risk()], config: levels('off') }))).toEqual([]);
  const raised = build({ lines: [risk()], config: levels('error') });
  expect(warned(raised).map((f) => f.level)).toEqual(['error']);
  expect(done(raised).verdict).toBe('fail');
});

/** A lane M ticket claimed at 0.23.0 that passes Done, with `review` as its review.md. */
function passing(review: string): RepoSnapshot {
  const block = (n: number, test: string): string => `## @ac-${n}\n\nResult: pass\n\nEvidence: export#${test} passed in ${REPORT}\n\n`;
  const files: Record<string, string> = approved(
    {
      'accord/config.yml': CONFIG,
      'accord/tickets/T-1.md': laneTicket('T-1'),
      'accord/tickets/T-1/plan.md': PLAN,
      'accord/tickets/T-1/ledger.md': '## Tasks\n- task 1 done 1234567\n- task 2 done 1234567\n',
      [REVIEW]: review,
      'accord/tickets/T-1/verification.md': `---\nticket: "T-1"\ncommit: "1234567"\nreviewed_on: "2026-10-12"\n---\n\n${block(1, 'writes-csv')}${block(2, 'escapes-commas')}`,
      [REPORT]: junit({ 'export#writes-csv': 'passed', 'export#escapes-commas': 'passed' }),
    },
    'T-1',
  );
  const hash = acHash(loadSnapshot({ files, tree: [] }).tickets['T-1'].scenarios) as string;
  let text = setFrontmatterKey(files['accord/tickets/T-1.md'], 'ac_hash', hash);
  for (const [key, value] of [['verified', ['ac-1', 'ac-2']], ['verified_hash', hash], ['verified_commit', '1234567']] as const) text = setFrontmatterKey(text, key, value as string | string[]);
  files['accord/tickets/T-1.md'] = text;
  const commit = '1234567890abcdef1234567890abcdef12345678';
  const snap = loadSnapshot({
    files,
    tree: Object.keys(files).sort(),
    git: { commit, authors: { [commit]: 'dev@example.test', 'accord/tickets/T-1/verification.md': 'reviewer@example.test' } },
    branchFacts: { 'T-1': { base: 'b'.repeat(40), changes: [{ path: 'accord/tickets/T-1.md', kind: 'modified', lines: 1 }], synced: [] } },
    roundFacts: { 'T-1': facts([[]]) },
  });
  return claimedUnder(snap, '0.23.0');
}

it('risk:regression a ticket that passes Done still passes with the warning', () => {
  const unjudged = (l: string): string => v2Review([[{ lines: [l] }]], OK).replace(' — judge: holds', '');
  const clean = done(passing(v2Review([[{ lines: [] }]], OK)));
  expect(clean.findings.filter((f) => f.level === 'error')).toEqual([]);
  const r = done(passing(unjudged(risk())));
  expect(r.findings.filter((f) => f.rule === RULE)).toHaveLength(1);
  expect(r.findings.filter((f) => f.level === 'error')).toEqual([]);
  expect([r.verdict, clean.verdict]).toEqual(['pass', 'pass']);
});
