// GitHub #520, reviewer model and effort per lane, lens and trigger: the dispatch lines of the two refusals `accord round` and `accord gate done` print (a lens a round's package printed and the round does not record, a security
// trigger the round does not answer) name the model and effort the one resolver picks for that round's lane, lens and triggers, from the host's facts. A ticket claimed before REVIEWER_ROUTE_FROM keeps the lines it had.
import { expect, it } from 'vitest';
import { gateDone, lensProblems, nextRound, packageTriggers, reviewerDispatchLine, reviewerRoute, REVIEWER_ROUTE_FROM, securityProblems, triggerKeys } from '../src/index.js';
import type { LensFacts, RepoSnapshot, SecurityFacts } from '../src/index.js';
import { CONFIG } from '../../../test/helpers/lane.js';
import { claimedUnder, facts, H, scopeSnapshot, v2Review } from '../../../test/helpers/review-v2.js';

const OLDER = '0.33.1';
const MODELS = (reviewer: string): string => `models:\n  reviewer:\n${reviewer}`;
const LANE_L_OPUS = MODELS('    lane:\n      L: { model: opus }\n');
const SENSITIVE_OPUS = MODELS('    lane:\n      L: { model: haiku }\n    trigger:\n      sensitive: { model: opus, effort: high }\n');
const SECURITY_MAX = MODELS('    lane:\n      L: { model: haiku }\n    trigger:\n      security: { model: opus, effort: max }\n');

/** A one-round lane `lane` review claimed under `pin`, with `models` in the config; the round's package printed lens smell (lens fact) and had `triggers` (security fact), `sensitive` marks both facts' round. */
function build(o: { lane?: 'L' | 'M'; pin?: string; config?: string; lens?: string; triggers?: string[]; sensitive?: true; round?: string[] }): RepoSnapshot {
  const snap = scopeSnapshot({ review: v2Review([[{ lines: o.round ?? ['No findings'] }]]), facts: facts([[]]), config: CONFIG + (o.config ?? '') });
  const lane = o.lane ?? 'M';
  const laned = { ...snap, tickets: { ...snap.tickets, 'T-1': { ...snap.tickets['T-1'], frontmatter: { ...snap.tickets['T-1'].frontmatter, lane } } } } as RepoSnapshot;
  const claimed = claimedUnder(laned, o.pin ?? REVIEWER_ROUTE_FROM);
  const mark = o.sensitive === true ? { sensitive: true as const } : {};
  const lensFact: LensFacts = { rounds: [{ head: H(1), lenses: o.lens === undefined ? [] : [o.lens], ...mark }], modes: { smell: 'block' } };
  const securityFact: SecurityFacts = { rounds: [{ head: H(1), triggers: o.triggers ?? [], ...mark }] };
  return { ...claimed, lensFacts: { 'T-1': lensFact }, securityFacts: { 'T-1': securityFact } } as RepoSnapshot;
}
const lensReason = (snap: RepoSnapshot): string => lensProblems(snap, 'T-1').map((p) => p.reason).join('\n');
const securityReason = (snap: RepoSnapshot): string => securityProblems(snap, 'T-1').map((p) => p.reason).join('\n');
const TRIGGER = 'src/run.ts:3: spawn (process spawn)';
const LENS_TAIL = 'on the package the command at the end of this line writes';

it('risk:regression the cut-off of the dispatch lines is the reviewer route cut-off, 0.34.0', () => {
  expect(REVIEWER_ROUTE_FROM).toBe('0.34.0');
});

it('risk:calculation a lens refusal of a lane L ticket claimed at 0.34.0 names the pair the lane key picks (D-06)', () => {
  const reason = lensReason(build({ lane: 'L', config: LANE_L_OPUS, lens: 'smell' }));
  expect(reason).toContain('dispatch accord-reviewer model=opus effort=medium with lens smell ' + LENS_TAIL);
  expect(reason).toContain('accord review-package T-1 --lens smell --round 1 --out lens-smell-1.md');
});

it('risk:calculation the lens fact\'s sensitive flag applies the sensitive trigger key, and the security fact\'s triggers apply the security key (D-05, D-06)', () => {
  expect(lensReason(build({ lane: 'L', config: SENSITIVE_OPUS, lens: 'smell', sensitive: true }))).toContain('dispatch accord-reviewer model=opus effort=high with lens smell');
  expect(lensReason(build({ lane: 'L', config: SENSITIVE_OPUS, lens: 'smell' }))).toContain('dispatch accord-reviewer model=haiku effort=medium with lens smell');
  expect(lensReason(build({ lane: 'L', config: SECURITY_MAX, lens: 'smell', triggers: [TRIGGER] }))).toContain('dispatch accord-reviewer model=opus effort=max with lens smell');
  expect(lensReason(build({ lane: 'L', config: SECURITY_MAX, lens: 'smell' }))).toContain('dispatch accord-reviewer model=haiku effort=medium with lens smell');
});

it('risk:calculation the security refusal names the model and effort of lens security with the security trigger applied (D-06)', () => {
  const reason = securityReason(build({ lane: 'L', config: SECURITY_MAX, triggers: [TRIGGER] }));
  expect(reason).toContain(`its review package had security triggers (${TRIGGER})`);
  expect(reason).toContain('dispatch accord-reviewer model=opus effort=max with lens security on accord review-package T-1 --security --round 1');
  // with the sensitive flag too, the security key is consulted first
  const both = securityReason(build({ lane: 'L', config: SECURITY_MAX, triggers: [TRIGGER], sensitive: true }));
  expect(both).toContain('model=opus effort=max with lens security');
  // a lens key for security applies below the trigger keys
  const lens = securityReason(build({ lane: 'M', config: MODELS('    lens:\n      security: { model: opus, effort: xhigh }\n'), triggers: [TRIGGER] }));
  expect(lens).toContain('dispatch accord-reviewer model=opus effort=xhigh with lens security');
});

it('risk:regression the refusal line and the package line of one round are one resolver\'s answer (T-17-15)', () => {
  const config = SENSITIVE_OPUS;
  const snap = build({ lane: 'L', config, lens: 'smell', sensitive: true });
  const pick = reviewerRoute(snap.config, { route: 'reviewer', lens: 'smell', lane: 'L', triggers: triggerKeys(packageTriggers({ sensitive: { auth: ['src/auth/'] } }, ['src/auth/login.ts'], false)) });
  expect(lensReason(snap)).toContain(reviewerDispatchLine('accord-reviewer', pick) + ' with lens smell');
  // a model the dispatch cannot name reads the same sentence as the package line
  const odd = build({ lane: 'L', config: MODELS('    model: claude-opus-4-5\n'), lens: 'smell' });
  expect(lensReason(odd)).toContain('dispatch accord-reviewer as configured, since its model cannot be named in a dispatch with lens smell');
});

it('risk:fail-open a security fact the host could not read counts as a trigger in the lens refusal, as it does in the package line', () => {
  const read = build({ lane: 'L', config: SECURITY_MAX, lens: 'smell', triggers: [TRIGGER] });
  const broken = { ...read, securityFacts: { 'T-1': { error: 'git cat-file failed' } } } as RepoSnapshot;
  expect(lensReason(broken)).toContain('dispatch accord-reviewer model=opus effort=max with lens smell');
  // no fact at all (nothing was read) is still no trigger
  const absent = { ...read, securityFacts: undefined } as RepoSnapshot;
  expect(lensReason(absent)).toContain('dispatch accord-reviewer model=haiku effort=medium with lens smell');
});

/** Two recorded rounds, both printing lens smell, under `config`; `security` is the host's security fact. */
function twoRounds(config: string, security: SecurityFacts): RepoSnapshot {
  const snap = scopeSnapshot({ review: v2Review([[{ lines: ['No findings'] }, { lines: ['No findings'] }]]), facts: facts([[], []]), config: CONFIG + config });
  const laned = { ...snap, tickets: { ...snap.tickets, 'T-1': { ...snap.tickets['T-1'], frontmatter: { ...snap.tickets['T-1'].frontmatter, lane: 'L' } } } } as RepoSnapshot;
  const lensFact: LensFacts = { rounds: [{ head: H(1), lenses: ['smell'] }, { head: H(2), lenses: ['smell'] }], modes: { smell: 'block' } };
  return { ...claimedUnder(laned, REVIEWER_ROUTE_FROM), lensFacts: { 'T-1': lensFact }, securityFacts: { 'T-1': security } } as RepoSnapshot;
}

it('risk:fail-open a security read that failed in one round is a trigger for that round only: the other round keeps its own pair, and the security rule refuses the failed round', () => {
  const security: SecurityFacts = { rounds: [{ head: H(1), triggers: [] }, { head: H(2), triggers: [], error: 'git failed reading the package of review round 2' }] };
  const snap = twoRounds(SECURITY_MAX, security);
  const reasons = lensProblems(snap, 'T-1').map((p) => p.reason);
  const of = (n: number): string => reasons.find((r) => r.startsWith(`round ${n} of cycle 1`)) ?? '';
  expect(of(1)).toContain('dispatch accord-reviewer model=haiku effort=medium with lens smell');
  expect(of(2)).toContain('dispatch accord-reviewer model=opus effort=max with lens smell');
  // the security rule cannot judge the failed round and says so; the readable round is judged as before
  const sec = securityProblems(snap, 'T-1').map((p) => p.reason);
  expect(sec.some((r) => r.includes('round 2 of cycle 1') && r.includes('cannot be checked') && r.includes('git failed reading the package of review round 2'))).toBe(true);
  expect(sec.some((r) => r.startsWith('round 1 of cycle 1: records no Security: line') || r.includes('round 1 of cycle 1 records no Security: line'))).toBe(true);
});

it('risk:regression a ticket claimed before REVIEWER_ROUTE_FROM keeps both refusal lines byte for byte, whatever the keys say', () => {
  const plain = lensReason(build({ lane: 'L', pin: OLDER, config: LANE_L_OPUS, lens: 'smell' }));
  expect(plain).toContain('to run it, dispatch accord-reviewer with lens smell on the package the command at the end of this line writes');
  expect(plain).not.toContain('model=');
  const sec = securityReason(build({ lane: 'L', pin: OLDER, config: SECURITY_MAX, triggers: [TRIGGER] }));
  expect(sec).toContain('dispatch accord-reviewer with lens security on accord review-package T-1 --security --round 1 and write "Security: lens security ran" in the round');
  expect(sec).not.toContain('model=');
});

it('risk:regression the refusals reach accord round and gate done with the pair (D-06)', () => {
  const snap = build({ lane: 'L', config: LANE_L_OPUS, lens: 'smell', round: ['No findings', 'Security: no pattern matched'] });
  const answer = nextRound(snap, 'T-1', 'review');
  expect(answer.reasons.join('\n')).toContain('dispatch accord-reviewer model=opus effort=medium with lens smell');
  const done = gateDone(snap, 'T-1').findings.filter((f) => f.rule === 'gate.lens-unreviewed');
  expect(done).toHaveLength(1);
  expect(done[0].reason).toContain('dispatch accord-reviewer model=opus effort=medium with lens smell');
});

it('risk:calculation with the review stage off the ledger refusal names the pair too, the ticket fact\'s sensitive flag applying the sensitive key (D-06)', () => {
  const off = 'strictness:\n  stages:\n    L:\n      review: "off"\n';
  const at = (pin: string, ticket: { triggers: string[]; sensitive?: true }): string => {
    const snap = scopeSnapshot({ review: '', config: CONFIG + off + SENSITIVE_OPUS });
    const withLane = { ...snap, tickets: { ...snap.tickets, 'T-1': { ...snap.tickets['T-1'], frontmatter: { ...snap.tickets['T-1'].frontmatter, lane: 'L' } } } } as RepoSnapshot;
    return securityReason({ ...claimedUnder(withLane, pin), securityFacts: { 'T-1': { ticket } } } as RepoSnapshot);
  };
  expect(at(REVIEWER_ROUTE_FROM, { triggers: [TRIGGER], sensitive: true })).toContain('run accord review-package T-1 --security, dispatch accord-reviewer model=opus effort=high with lens security on it, fix what it finds');
  expect(at(REVIEWER_ROUTE_FROM, { triggers: [TRIGGER] })).toContain('dispatch accord-reviewer model=haiku effort=medium with lens security on it');
  expect(at('0.33.1', { triggers: [TRIGGER], sensitive: true })).toContain('run accord review-package T-1 --security, dispatch accord-reviewer with lens security on it, fix what it finds');
});
