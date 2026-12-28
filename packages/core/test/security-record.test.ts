// ST-LN-36 36-ac-2 (D-05 (3), (5), D-10, the cut-off Ruling and the orchestrator Ruling of 2026-11-17): a version 2 review round records `Security: no pattern matched` or
// `Security: lens security ran`; from SECURITY_TRIGGER_FROM `accord gate done` refuses a round whose package had security triggers and no `Security: lens security ran` line,
// and a round (a final review excepted) that records no `Security:` line at all.
import { expect, it } from 'vitest';
import { FINAL_SECURITY_FROM, SECURITY_OFF_FROM, SECURITY_TRIGGER_FROM, gateDone, nextRound, parseRounds } from '../src/index.js';
import { parseLedger } from '../src/load/work.js';
import type { RepoSnapshot, SecurityFacts } from '../src/index.js';
import { CONFIG } from '../../../test/helpers/lane.js';
import { claimedUnder, facts, H, scopeSnapshot, v2Review } from '../../../test/helpers/review-v2.js';
import type { RoundSpec } from '../../../test/helpers/review-v2.js';

const REVIEW = 'accord/tickets/T-1/review.md';
const RULE = 'gate.security-unreviewed';
const TRIGGER = 'src/run.ts:3: spawn (process spawn)';
const reviewOf = (text: string) => parseRounds(REVIEW, text, 'review');
const ran = 'Security: lens security ran';
const none = 'Security: no pattern matched';

/** A review snapshot claimed under `pin`; `triggers[j - 1]` are round j's triggers (record order, cycles flattened); `security` overrides the whole fact. */
function build(o: { lane?: 'M' | 'S'; cycles: RoundSpec[][]; triggers?: string[][]; pin?: string; security?: SecurityFacts; claim?: Record<string, unknown>; ledger?: string }): RepoSnapshot {
  const count = o.cycles.flat().length;
  const snap = scopeSnapshot({ ...(o.lane === undefined ? {} : { lane: o.lane }), review: v2Review(o.cycles), ...(o.ledger === undefined ? {} : { ledger: o.ledger }), facts: facts(Array.from({ length: count }, () => [])) });
  const withClaim = o.claim === undefined ? claimedUnder(snap, o.pin ?? SECURITY_TRIGGER_FROM) : { ...snap, claimPins: { 'T-1': o.claim } };
  const fact: SecurityFacts = o.security ?? { rounds: Array.from({ length: count }, (_, j) => ({ head: H(j + 1), triggers: o.triggers?.[j] ?? [] })) };
  return { ...withClaim, securityFacts: { 'T-1': fact } } as RepoSnapshot;
}
const reasons = (snap: RepoSnapshot): string[] => gateDone(snap, 'T-1').findings.filter((f) => f.rule === RULE).map((f) => f.reason);
const found = (snap: RepoSnapshot) => gateDone(snap, 'T-1').findings.filter((f) => f.rule === RULE);

it('risk:parsing a round\'s Security line reads one way (ST-LN-36 36-ac-2)', () => {
  const at = (line: string, head = 'Round record: 2') => reviewOf(`${head}\n\n## Round 1 head abc1234\n\nNo findings\n${line}\n`).cycles[0].rounds[0];
  expect(at(none)).toMatchObject({ security: 'none' });
  expect(at(ran)).toMatchObject({ security: 'ran' });
  expect(at('Security: lens security ran on 2 triggers')).toMatchObject({ security: 'ran' });
  expect(at('- ' + ran)).toMatchObject({ security: 'ran' });
  expect(at('* ' + none)).toMatchObject({ security: 'none' });
  expect(at('SECURITY: lens security ran')).toMatchObject({ security: 'ran' });
  // a line that is not one of the two forms is kept as unread, with its line
  for (const bad of ['security: ran', 'Security: done', 'Security:', 'Security: lens security ranged', 'Security: no pattern matched.']) {
    const round = at(bad);
    expect(round.security, bad).toBeUndefined();
    expect(round.securityUnread, bad).toEqual([{ line: 6, text: bad }]);
  }
  // a `ran` line wins over a `none` line of the same round, in either order
  const both = reviewOf(`Round record: 2\n\n## Round 1 head abc1234\n\nNo findings\n${none}\n${ran}\n`).cycles[0].rounds[0];
  expect(both.security).toBe('ran');
  const bothBack = reviewOf(`Round record: 2\n\n## Round 1 head abc1234\n\nNo findings\n${ran}\n${none}\n`).cycles[0].rounds[0];
  expect(bothBack.security).toBe('ran');
  // the line is no record problem, and a round without it holds neither field
  expect(reviewOf(`Round record: 2\n\n## Round 1 head abc1234\n\nNo findings\n${ran}\n`).unreadable).toEqual([]);
  expect(at('prose')).not.toHaveProperty('security');
  // a version 1 record and a plan or approach record read every such line as prose
  expect(at(ran, 'Round record: 1')).not.toHaveProperty('security');
  const v1 = reviewOf(`Round record: 1\n\n## Round 1\n\nNo findings\nSecurity: done\n`).cycles[0].rounds[0];
  expect(v1).not.toHaveProperty('securityUnread');
  for (const kind of ['plan', 'approach'] as const) {
    const r = parseRounds('accord/tickets/T-1/' + kind + '-review.md', `Round record: 1\n\n## Round 1\n\nNo findings\n${ran}\nSecurity: done\n`, kind).cycles[0].rounds[0];
    expect(r, kind).not.toHaveProperty('security');
    expect(r, kind).not.toHaveProperty('securityUnread');
  }
});

it('risk:security a round with security triggers and no security review is refused from 0.7.0 (ST-LN-36 36-ac-2)', () => {
  expect(SECURITY_TRIGGER_FROM).toBe('0.7.0');
  const plain = [[{ lines: [] }]];
  const triggered = reasons(build({ cycles: plain, triggers: [[TRIGGER]] }));
  expect(triggered).toHaveLength(1);
  expect(triggered[0]).toContain('round 1');
  expect(triggered[0]).toContain('src/run.ts:3: spawn');
  expect(triggered[0]).toContain('Security: lens security ran');
  expect(found(build({ cycles: plain, triggers: [[TRIGGER]] }))[0]).toMatchObject({ file: REVIEW, line: 3, level: 'error' });

  // with the lens line there is nothing; a false "no pattern matched" is refused as before
  expect(reasons(build({ cycles: [[{ lines: ['No findings', ran] }]], triggers: [[TRIGGER]] }))).toEqual([]);
  const falseNone = reasons(build({ cycles: [[{ lines: ['No findings', none] }]], triggers: [[TRIGGER]] }));
  expect(falseNone).toHaveLength(1);
  expect(falseNone[0]).toContain('src/run.ts:3: spawn');

  // a round with no trigger and no Security: line is refused, naming the line to write
  const missing = reasons(build({ cycles: plain, triggers: [[]] }));
  expect(missing).toHaveLength(1);
  expect(missing[0]).toContain('round 1');
  expect(missing[0]).toContain('no Security: line');
  expect(missing[0]).toContain('Security: no pattern matched');
  expect(found(build({ cycles: plain, triggers: [[]] }))[0]).toMatchObject({ file: REVIEW, line: 3 });

  // no trigger with either line passes: the lens line is present and true
  expect(reasons(build({ cycles: [[{ lines: ['No findings', none] }]], triggers: [[]] }))).toEqual([]);
  expect(reasons(build({ cycles: [[{ lines: ['No findings', ran] }]], triggers: [[]] }))).toEqual([]);
});

const lineRound = (lines: string[], mark?: 'added' | 'final'): RoundSpec => ({ lines: ['No findings', ...lines], ...(mark === undefined ? {} : { mark }) });

it('risk:security the security record rule holds in lane S, across cycles and for every round kind (ST-LN-36 36-ac-2)', () => {
  // lane S: the same finding through DONE_S_RULES, and the same no-line finding
  const laneS = (lines: string[], triggers: string[]) => reasons(build({ lane: 'S', cycles: [[lineRound(lines)]], triggers: [triggers] }));
  const refusedS = laneS([], [TRIGGER]);
  expect(refusedS).toHaveLength(1);
  expect(refusedS[0]).toContain('src/run.ts:3: spawn');
  expect(laneS([ran], [TRIGGER])).toEqual([]);
  const missingS = laneS([], []);
  expect(missingS).toHaveLength(1);
  expect(missingS[0]).toContain('no Security: line');
  expect(laneS([none], [])).toEqual([]);

  // a second cycle's round 1 is asked like any round
  const second = reasons(build({ cycles: [[lineRound([ran])], [lineRound([])]], triggers: [[], [TRIGGER]] }));
  expect(second).toHaveLength(1);
  expect(second[0]).toContain('round 1 of cycle 2');
  expect(second[0]).toContain('--round 2');

  // a (final review) round is never asked, for its triggers or for the missing line (D-10)
  expect(reasons(build({ cycles: [[lineRound([ran]), lineRound([], 'final')]], triggers: [[TRIGGER], [TRIGGER]] }))).toEqual([]);
  expect(reasons(build({ cycles: [[lineRound([ran]), lineRound([], 'final')]], triggers: [[TRIGGER], []] }))).toEqual([]);

  // the re-review round after a final review reads the final review's fix: asked, refused without the lens line, passing with it (D-10)
  const rereview = (line: string[]) =>
    reasons(build({ cycles: [[lineRound([ran]), lineRound([], 'final'), lineRound(line)]], triggers: [[TRIGGER], [], ['src/fix.ts:1: spawn (process spawn)']] }));
  const asked = rereview([none]);
  expect(asked).toHaveLength(1);
  expect(asked[0]).toContain('round 3 of cycle 1');
  expect(asked[0]).toContain('src/fix.ts:1: spawn');
  expect(rereview([ran])).toEqual([]);

  // an (added code round 1) round is asked like any round
  const added = reasons(build({ cycles: [[lineRound([ran]), lineRound([], 'added')]], triggers: [[TRIGGER], [TRIGGER]] }));
  expect(added).toHaveLength(1);
  expect(added[0]).toContain('round 2 of cycle 1');

  // a round 2 whose fix matched nothing needs no security review, only the trace line
  expect(reasons(build({ cycles: [[lineRound([ran]), lineRound([none])]], triggers: [[TRIGGER], []] }))).toEqual([]);
  const traceless = reasons(build({ cycles: [[lineRound([ran]), lineRound([])]], triggers: [[TRIGGER], []] }));
  expect(traceless).toHaveLength(1);
  expect(traceless[0]).toContain('round 2 of cycle 1');
  expect(traceless[0]).toContain('no Security: line');

  // a round with no trigger whose only Security: line is unread gives the unread-line problem alone, at that line
  const unreadOnly = found(build({ cycles: [[lineRound(['Security: done'])]], triggers: [[]] }));
  expect(unreadOnly).toHaveLength(1);
  expect(unreadOnly[0].line).toBe(6);
  expect(unreadOnly[0].reason).toContain('"Security: done" is not read');
  // with triggers it gives two: the trigger one at the heading, the unread-line one at that line
  const unreadTriggered = found(build({ cycles: [[lineRound(['Security: done'])]], triggers: [[TRIGGER]] }));
  expect(unreadTriggered.map((f) => f.line)).toEqual([3, 6]);
  expect(unreadTriggered[0].reason).toContain('src/run.ts:3: spawn');
  expect(unreadTriggered[1].reason).toContain('is not read');
});

it('risk:security the security record rule keeps the older answer before 0.7.0 and fails closed (ST-LN-36 36-ac-2)', () => {
  const plain = [[lineRound([])]];
  // a ticket claimed under 0.6.0 answers as before, for a triggered round and for a round with no Security: line alike
  expect(reasons(build({ cycles: plain, triggers: [[TRIGGER]], pin: '0.6.0' }))).toEqual([]);
  expect(reasons(build({ cycles: plain, triggers: [[]], pin: '0.6.0' }))).toEqual([]);
  expect(reasons(build({ cycles: plain, triggers: [[TRIGGER]], claim: { pin: '0.7.0', ruleset: '0.6.0' } }))).toEqual([]);
  // a failed claim read applies the rule
  expect(reasons(build({ cycles: plain, triggers: [[TRIGGER]], claim: { error: 'fatal: bad object deadbeef' } }))).toHaveLength(1);
  expect(reasons(build({ cycles: plain, triggers: [[]], claim: { error: 'fatal: bad object deadbeef' } }))).toHaveLength(1);

  // a failed host read is one finding naming git's error; a fact of another round count is one finding
  const failed = reasons(build({ cycles: plain, security: { error: 'git failed reading the package of review round 1: bad revision' } }));
  expect(failed).toHaveLength(1);
  expect(failed[0]).toContain('bad revision');
  const miscount = reasons(build({ cycles: [[lineRound([ran]), lineRound([ran])]], security: { rounds: [{ head: H(1), triggers: [] }] } }));
  expect(miscount).toHaveLength(1);
  expect(miscount[0]).toContain('1 rounds');

  // a skipped ticket (HEAD on the default branch, or the ticket done there) gets no security fact and no finding, a round with no Security: line included
  const skipRecord = v2Review(plain);
  const skippedSnap = claimedUnder(scopeSnapshot({ review: skipRecord, facts: facts([[]], { skip: 'on-default' }) }), SECURITY_TRIGGER_FROM);
  expect(gateDone(skippedSnap, 'T-1').findings.filter((f) => f.rule === RULE)).toEqual([]);
  const doneThere = claimedUnder(scopeSnapshot({ review: v2Review(plain, '\nverdict: converged\n'), facts: facts([[]]), doneOnDefault: true }), SECURITY_TRIGGER_FROM);
  expect(gateDone(doneThere, 'T-1').findings.filter((f) => f.rule === RULE)).toEqual([]);
  // the same skipped snapshot with a fact listing a trigger set by hand still gives none: securityOn reads `skipped`, not the fact
  const handSet = { ...skippedSnap, securityFacts: { 'T-1': { rounds: [{ head: H(1), triggers: [TRIGGER] }] } } } as RepoSnapshot;
  expect(gateDone(handSet, 'T-1').findings.filter((f) => f.rule === RULE)).toEqual([]);

  // a version 1 record gives none, its rounds holding no Security: line
  const v1 = scopeSnapshot({ review: 'Round record: 1\n\n## Round 1\n\nNo findings\n\nverdict: converged\n', facts: facts([[]]) });
  const v1Snap = { ...claimedUnder(v1, SECURITY_TRIGGER_FROM), securityFacts: { 'T-1': { rounds: [{ head: H(1), triggers: [TRIGGER] }] } } } as RepoSnapshot;
  expect(gateDone(v1Snap, 'T-1').findings.filter((f) => f.rule === RULE)).toEqual([]);
});

// post-phase review WR-03: the (final review) exemption (D-10) holds only for a final review that follows a round which was not one, in its stretch.
it('risk:security a (final review) round is exempt only when a non-final round comes before it in its stretch (WR-03)', () => {
  // a ticket whose only round is marked final: asked for its triggers and for the Security: line like any round
  const lone = reasons(build({ cycles: [[lineRound([], 'final')]], triggers: [[TRIGGER]] }));
  expect(lone).toHaveLength(1);
  expect(lone[0]).toContain('round 1 of cycle 1');
  expect(lone[0]).toContain('src/run.ts:3: spawn');
  const loneBare = reasons(build({ cycles: [[lineRound([], 'final')]], triggers: [[]] }));
  expect(loneBare).toHaveLength(1);
  expect(loneBare[0]).toContain('no Security: line');
  expect(reasons(build({ cycles: [[lineRound([ran], 'final')]], triggers: [[TRIGGER]] }))).toEqual([]);

  // a final review that comes first, with a round after it, is the same
  const first = reasons(build({ cycles: [[lineRound([], 'final'), lineRound([none])]], triggers: [[TRIGGER], []] }));
  expect(first).toHaveLength(1);
  expect(first[0]).toContain('round 1 of cycle 1');

  // a final review after a non-final round of its own stretch stays exempt
  expect(reasons(build({ cycles: [[lineRound([ran]), lineRound([], 'final')]], triggers: [[TRIGGER], [TRIGGER]] }))).toEqual([]);

  // an owner allowance after round 2 starts a new stretch at round 3: a final review at round 3 has no round before it in its stretch, one at round 4 has
  const ledger = '- Ruling: the owner allows 2 more review rounds after round 2 of cycle 1 — "go on" — cost if wrong: 2 rounds\n';
  const rounds = (marked: 3 | 4) => [lineRound([ran]), lineRound([ran]), ...(marked === 3 ? [lineRound([], 'final'), lineRound([ran])] : [lineRound([ran]), lineRound([], 'final')])];
  const cut = reasons(build({ cycles: [rounds(3)], triggers: [[TRIGGER], [TRIGGER], [TRIGGER], []], ledger }));
  expect(cut).toHaveLength(1);
  expect(cut[0]).toContain('round 3 of cycle 1');
  expect(reasons(build({ cycles: [rounds(4)], triggers: [[TRIGGER], [TRIGGER], [TRIGGER], [TRIGGER]], ledger }))).toEqual([]);

  // a record claimed before 0.7.0 is unchanged
  expect(reasons(build({ cycles: [[lineRound([], 'final')]], triggers: [[TRIGGER]], pin: '0.6.0' }))).toEqual([]);
});

// 8-ac-5 (D-10): a team pattern line that is not in force (it does not compile or is refused as backtracking) is a gate finding, not a silent pass, for a ticket under the security rule.
const SECURITY_FILE = 'accord/product/security.md';
const withSecurityFile = (snap: RepoSnapshot, ...lines: string[]): RepoSnapshot => ({
  ...snap,
  files: { ...snap.files, [SECURITY_FILE]: ['# Security review', '', '## Patterns', '', ...lines, ''].join('\n') },
});

it('risk:security a team pattern that is not in force is a gate finding of gate done and accord round (8-ac-5)', () => {
  const clean = build({ cycles: [[lineRound([none])]], triggers: [[]] });
  // with no such line the findings are as before, a good team line included
  expect(reasons(clean)).toEqual([]);
  expect(reasons(withSecurityFile(clean, '- infra: path infra/ — infrastructure', '- word: line /\\bfoo\\b/ — a safe pattern'))).toEqual([]);
  expect(nextRound(withSecurityFile(clean, '- infra: path infra/ — infrastructure'), 'T-1', 'review').reasons.join('\n')).not.toContain('security.md');

  for (const [pattern, why] of [['/(/', 'does not compile'], ['/(a+)+$/', 'very slow']]) {
    const snap = withSecurityFile(clean, `- team: line ${pattern} — a team pattern`);
    const hits = found(snap);
    expect(hits, pattern).toHaveLength(1);
    expect(hits[0].reason, pattern).toMatch(/^accord\/product\/security\.md:5: /);
    expect(hits[0].reason, pattern).toContain(why);
    expect(hits[0].reason, pattern).toMatch(/fix the line, then run accord lint$/);
    expect(hits[0], pattern).toMatchObject({ file: REVIEW, level: 'error' });
    // accord round reads the same rule and refuses, naming the same line
    const answer = nextRound(snap, 'T-1', 'review');
    expect(answer.kind, pattern).toBe('refused');
    expect(answer.reasons.join('\n'), pattern).toContain('accord/product/security.md:5: ');
    // the pattern problem comes before the trigger facts: it holds with no fact at all
    const noFact = { ...snap, securityFacts: undefined } as RepoSnapshot;
    expect(found(noFact), pattern).toHaveLength(1);
    // a ticket the security rule does not apply to (claimed before 0.7.0) answers as before
    const old = withSecurityFile(build({ cycles: [[lineRound([none])]], triggers: [[]], pin: '0.6.0' }), `- team: line ${pattern} — a team pattern`);
    expect(reasons(old), pattern).toEqual([]);
  }

  // another problem of the file (a checklist line) stays a lint matter and is not a gate finding
  const checklist = { ...clean, files: { ...clean.files, [SECURITY_FILE]: '## Checklist\n\n- a check with no id\n' } } as RepoSnapshot;
  expect(reasons(checklist)).toEqual([]);
});

// Phase 08.8 D-03: with the review stage off the security review is read from the ledger's `## Security` section, and the host supplies the triggers of the ticket's whole diff and of the diff since the recorded sha.
const LEDGER = 'accord/tickets/T-1/ledger.md';
const OFF = 'strictness:\n  stages:\n    M:\n      review: "off"\n';
const AT = 'Security: lens security ran at abc1234';
const section = (...lines: string[]): string => `\n## Security\n\n${lines.join('\n')}\n`;
const T_A = 'src/a.ts:3: spawn (process spawn)';

/** A lane M ticket with the review stage off (on when `stage` is 'on'), claimed under `pin`, holding the host fact `fact`; `ledger` is appended to the ledger. */
function offTicket(o: { fact?: SecurityFacts; ledger?: string; pin?: string; claim?: Record<string, unknown>; stage?: 'on' }): RepoSnapshot {
  const snap = scopeSnapshot({ review: '', config: o.stage === 'on' ? CONFIG : CONFIG + OFF, ...(o.ledger === undefined ? {} : { ledger: o.ledger }) });
  const claimed = o.claim === undefined ? claimedUnder(snap, o.pin ?? SECURITY_OFF_FROM) : { ...snap, claimPins: { 'T-1': o.claim } };
  return { ...claimed, ...(o.fact === undefined ? {} : { securityFacts: { 'T-1': o.fact } }) } as RepoSnapshot;
}

it('risk:security with review off the ledger record is judged against the triggers since its sha (D-03)', () => {
  // triggers and no record: one problem, at the top of the ledger, naming the command and the line to write
  const missing = found(offTicket({ fact: { ticket: { triggers: [T_A] } } }));
  expect(missing).toHaveLength(1);
  expect(missing[0]).toMatchObject({ file: LEDGER, line: 1, level: 'error' });
  expect(missing[0].reason).toContain('src/a.ts:3: spawn');
  expect(missing[0].reason).toContain('accord review-package T-1 --security');
  expect(missing[0].reason).toContain('Security: lens security ran at <sha>');
  expect(missing[0].reason).toContain('the review stage is off');

  // a record and nothing since: no problem
  expect(found(offTicket({ fact: { ticket: { triggers: [T_A], sinceReview: [] } }, ledger: section(AT) }))).toEqual([]);

  // triggers since the recorded sha: the review is stale, one problem at the record's line naming the sha and the new trigger
  const ledger = section(AT);
  const stale = found(offTicket({ fact: { ticket: { triggers: [T_A], sinceReview: ['src/b.ts:9: spawn (process spawn)'] } }, ledger }));
  expect(stale).toHaveLength(1);
  expect(stale[0]).toMatchObject({ file: LEDGER, level: 'error', line: ('## Rulings\n- task 1 done abc1234\n- task 2 done abc1234\n' + ledger).split('\n').indexOf(AT) + 1 });
  expect(stale[0].reason).toContain('abc1234');
  expect(stale[0].reason).toContain('src/b.ts:9: spawn');

  // any other line of the section is not read
  const unread = found(offTicket({ fact: { ticket: { triggers: [T_A], sinceReview: [] } }, ledger: section(AT, 'Security: done') }));
  expect(unread).toHaveLength(1);
  expect(unread[0].reason).toContain('"Security: done" is not read');

  // no trigger in the ticket's diff: nothing to review and nothing to read, even with no section
  expect(found(offTicket({ fact: { ticket: { triggers: [] } } }))).toEqual([]);

  // a host that could not read git is one problem (fail closed); no fact at all is nothing to judge
  const failed = found(offTicket({ fact: { error: "git failed reading the ticket's diff" } }));
  expect(failed).toHaveLength(1);
  expect(failed[0].reason).toContain('cannot be checked');
  expect(found(offTicket({}))).toEqual([]);
});

// Phase 08.8 D-03: the ledger's `## Security` section as the loader reads it.
it('risk:parsing the ledger security record is the last ran-at line of the first Security section (D-03)', () => {
  const read = (text: string) => parseLedger('l.md', text);
  expect(read('## Security\n\nSecurity: lens security ran at abc1234\n').securityReview).toEqual({ line: 3, head: 'abc1234' });
  expect(read('## Security\n- security: LENS SECURITY RAN AT ABCDEF1\n').securityReview).toEqual({ line: 2, head: 'ABCDEF1' });
  // the last line wins, and an earlier one is no unread line
  const two = read('## Security\nSecurity: lens security ran at abc1234\nSecurity: lens security ran at def5678\n');
  expect(two.securityReview).toEqual({ line: 3, head: 'def5678' });
  expect(two.securityUnread).toBeUndefined();
  // 7 to 64 hex digits; anything else, and every other non-blank line, is unread with its line
  for (const bad of ['Security: lens security ran at abc123', 'Security: lens security ran at xyz1234', 'Security: lens security ran', 'Security: done']) {
    const r = read(`## Security\n${bad}\n`);
    expect(r.securityReview, bad).toBeUndefined();
    expect(r.securityUnread, bad).toEqual([{ line: 2, text: bad }]);
  }
  // a fence, a comment and a section of another name hold no record
  expect(read('## Security\n```\nSecurity: lens security ran at abc1234\n```\n<!-- Security: lens security ran at abc1234 -->\n').securityReview).toBeUndefined();
  expect(read('## Rulings\nSecurity: lens security ran at abc1234\n').securityReview).toBeUndefined();
  expect(read('- task 1 done abc1234\n').securityUnread).toBeUndefined();
});

// Phase 08.8 D-03: with the review stage on nothing changes; the ledger's Security section and a ticket-level fact are not read for a ticket that records rounds.
it('risk:regression with review on the security record rules read review.md as before (D-03)', () => {
  // the expectations of the first case of this file: a round with triggers and no security review is one problem naming the round, the trigger and the line to write
  const plain = [[{ lines: [] }]];
  const triggered = reasons(build({ cycles: plain, triggers: [[TRIGGER]], ledger: section(AT) }));
  expect(triggered).toHaveLength(1);
  expect(triggered[0]).toContain('round 1');
  expect(triggered[0]).toContain('src/run.ts:3: spawn');
  expect(triggered[0]).toContain('Security: lens security ran');
  expect(found(build({ cycles: plain, triggers: [[TRIGGER]], ledger: section(AT) }))[0]).toMatchObject({ file: REVIEW, line: 3, level: 'error' });
  expect(reasons(build({ cycles: [[{ lines: ['No findings', ran] }]], triggers: [[TRIGGER]] }))).toEqual([]);
  // a review-on ticket with no round record and no fact asks nothing, whatever its ledger holds
  expect(found(offTicket({ stage: 'on', ledger: section(AT) }))).toEqual([]);
});

// Phase 08.8 D-03: a ticket claimed before SECURITY_OFF_FROM with review off keeps its answer, as every cut-off.
it('risk:regression a review-off ticket claimed before SECURITY_OFF_FROM is not asked (D-03)', () => {
  expect(SECURITY_OFF_FROM).toBe('0.16.0');
  const fact: SecurityFacts = { ticket: { triggers: [T_A] } };
  expect(found(offTicket({ fact, pin: '0.15.0' }))).toEqual([]);
  expect(found(offTicket({ fact, pin: '0.16.0' }))).toHaveLength(1);
  // a failed claim read is not before the cut-off, so the rule applies
  expect(found(offTicket({ fact, claim: { error: 'git failed' } }))).toHaveLength(1);
});

// A pattern the team added after a round was reviewed: the host names it in the round's `newer`, and the refusal says that the round could not know it.
const WORD = 'src/run.ts:4: new-word (a new word)';
const refusalOf = (triggers: string, since: string): string =>
  `round 1 of cycle 1: its review package had security triggers (${triggers}), and the round records no security review; ${since}` +
  'dispatch accord-reviewer with lens security on accord review-package T-1 --security --round 1 and write "Security: lens security ran" in the round';
const one = (triggers: string[], newer?: string[]): string[] =>
  reasons(build({ cycles: [[{ lines: ['No findings', none] }]], security: { rounds: [{ head: H(1), triggers, ...(newer === undefined ? {} : { newer }) }] } }));

it('risk:regression a refusal for a pattern newer than the round says so and keeps the round, the triggers and the command', () => {
  expect(one([WORD], ['new-word'])).toEqual([
    refusalOf(WORD, 'the pattern new-word in accord/product/security.md was added or changed after this round, so the round could not know it; '),
  ]);
});

it('risk:regression a refusal for a pattern the round could know reads word for word as it did', () => {
  expect(one([TRIGGER])).toEqual([refusalOf(TRIGGER, '')]);
  expect(one([TRIGGER], [])).toEqual([refusalOf(TRIGGER, '')]);
});

it('risk:regression of two triggers only the newer pattern is named as newer, and several are named together', () => {
  expect(one([TRIGGER, WORD], ['new-word'])).toEqual([
    refusalOf(`${TRIGGER}; ${WORD}`, 'the pattern new-word in accord/product/security.md was added or changed after this round, so the round could not know it; '),
  ]);
  expect(one([TRIGGER, WORD], ['new-word', 'spawn'])).toEqual([
    refusalOf(`${TRIGGER}; ${WORD}`, 'the patterns new-word, spawn in accord/product/security.md were added or changed after this round, so the round could not know them; '),
  ]);
});

// From FINAL_SECURITY_FROM the exemption of a final review depends on the change it read: a last fix that matches a security pattern, or that git cannot read, is asked like any round.
const BEFORE_FINAL = '0.39.0';
const FIX = 'src/fix.ts:1: spawn (process spawn)';
const GIT = 'git failed reading the package of review round 2: fatal: no merge base';
/** Round 1 with no trigger, then a final review: `final` are the final round's own lines, `last` the host's answer on the change it read. */
const lastFix = (o: { pin?: string; claim?: Record<string, unknown>; final?: string[]; last?: { triggers: string[]; error?: string } }): RepoSnapshot => {
  const last = o.last ?? { triggers: [FIX] };
  return build({
    cycles: [[lineRound([none]), lineRound(o.final ?? [], 'final')]],
    security: { rounds: [{ head: H(1), triggers: [] }, { head: H(2), ...last }] },
    ...(o.claim === undefined ? { pin: o.pin ?? FINAL_SECURITY_FROM } : { claim: o.claim }),
  });
};
const finalRefusal =
  `round 2 of cycle 1: its review package had security triggers (${FIX}), and the round records no security review; ` +
  'dispatch accord-reviewer model=sonnet effort=medium with lens security on accord review-package T-1 --security --round 2 and write "Security: lens security ran" in the round';

it('risk:security a final review whose change since the previous round matches a pattern needs a security review', () => {
  expect(FINAL_SECURITY_FROM).toBe('0.40.0');
  expect(reasons(lastFix({}))).toEqual([finalRefusal]);
  expect(reasons(lastFix({ final: [none] }))).toEqual([finalRefusal]);
  expect(reasons(lastFix({ final: [ran] }))).toEqual([]);
});

it('risk:regression a ticket claimed before 0.40.0 keeps the exemption of its final review, also when the change cannot be read', () => {
  expect(reasons(lastFix({ pin: BEFORE_FINAL }))).toEqual([]);
  expect(reasons(lastFix({ pin: BEFORE_FINAL, last: { triggers: [], error: GIT } }))).toEqual([]);
  expect(reasons(lastFix({ claim: { pin: FINAL_SECURITY_FROM, ruleset: BEFORE_FINAL } }))).toEqual([]);
});

it('risk:security a change of a final review that git cannot read is not taken as harmless', () => {
  expect(reasons(lastFix({ last: { triggers: [], error: GIT } }))).toEqual([`round 2 of cycle 1: the security review cannot be checked: ${GIT}`]);
});

it('risk:security a claim git cannot read has its final review checked, and the refusal says that the claim could not be read', () => {
  const broken = { error: 'git failed reading the claim of T-1: fatal: bad object deadbeef' };
  const note = 'git failed reading the claim of T-1: fatal: bad object deadbeef; the claim pin could not be read, so the new plan rules apply';
  expect(reasons(lastFix({ claim: broken }))).toEqual([`${finalRefusal}; ${note}`]);
  expect(reasons(lastFix({ claim: broken, last: { triggers: [], error: GIT } }))).toEqual([`round 2 of cycle 1: the security review cannot be checked: ${GIT}; ${note}`]);
  expect(reasons(lastFix({ claim: broken, last: { triggers: [] } }))).toEqual([]);
  // a round no claim could exempt is worded as it was
  const lone = reasons(build({ cycles: [[lineRound([])]], triggers: [[FIX]], claim: broken }));
  expect(lone).toHaveLength(1);
  expect(lone[0]).not.toContain('claim');
});

it('risk:regression a final review whose change matches nothing needs no security review and no Security: line', () => {
  for (const final of [[], [none], [ran]]) expect(reasons(lastFix({ final, last: { triggers: [] } })), final.join()).toEqual([]);
});

it('risk:regression from 0.40.0 the round after a final review, a lone final review and a new stretch are read as before', () => {
  const pin = FINAL_SECURITY_FROM;
  // the fix a final review itself makes is read at the round after it
  const after = reasons(build({ cycles: [[lineRound([ran]), lineRound([], 'final'), lineRound([none])]], triggers: [[TRIGGER], [], [FIX]], pin }));
  expect(after).toHaveLength(1);
  expect(after[0]).toContain('round 3 of cycle 1');
  const lone = reasons(build({ cycles: [[lineRound([], 'final')]], triggers: [[]], pin }));
  expect(lone).toHaveLength(1);
  expect(lone[0]).toContain('no Security: line');
  // an owner allowance after round 2 starts a new stretch: a final review at round 3 is asked for its Security: line, one at round 4 is not
  const ledger = '- Ruling: the owner allows 2 more review rounds after round 2 of cycle 1 — "go on" — cost if wrong: 2 rounds\n';
  const three = reasons(build({ cycles: [[lineRound([ran]), lineRound([ran]), lineRound([], 'final')]], triggers: [[], [], []], ledger, pin }));
  expect(three).toHaveLength(1);
  expect(three[0]).toContain('round 3 of cycle 1');
  expect(reasons(build({ cycles: [[lineRound([ran]), lineRound([ran]), lineRound([ran]), lineRound([], 'final')]], triggers: [[], [], [], []], ledger, pin }))).toEqual([]);
});
