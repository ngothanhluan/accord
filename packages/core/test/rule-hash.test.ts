// The rule hash check on its own, with the host's texts handed in: which rule ids a ticket names, what counts as changed at HEAD and at the base, the claim-commit fallback of a ticket with no record,
// the demotion on a slice below the last, and the after-merge list. The real-git cases live in packages/cli/test/gate-rule-hash.test.ts.
import { expect, it } from 'vitest';
import { afterMergeMismatches, citedRuleIds, gateDone, loadSnapshot, productRuleChanged, productRuleNotice, ruleIndex, ruleLineHash } from '../src/index.js';
import type { RepoSnapshot, RuleTexts } from '../src/index.js';
import { CONFIG, done, laneTicket, P, PLAN } from '../../../test/helpers/lane.js';

const RULES = 'accord/product/business-rules.md';
const V1 = '- T-9.r1 money: a refund keeps the rounding of the sale';
const V2 = '- T-9.r1 money: a refund is rounded half up';
const OTHER = '- T-9.r2 money: a fee is never refunded';
const text = (...lines: string[]): string => `# Business rules\n\n${lines.join('\n')}\n`;
const RETIRED = '# Business rules\n\n## Retired\n- T-9.r1 retired by T-8: no longer holds\n- T-9.r2 retired by T-8: no longer holds\n';
const hashOf = (line: string, n = 0): string => ruleLineHash(ruleIndex(text(line))[n]);

/** A lane M ticket T-1 claimed at the product release: its plan names `names`, and its review recorded `delivered` (id, hash) when given. */
function ticket(o: { names?: string; delivered?: [string, string][]; texts?: RuleTexts; slice?: boolean; pin?: string; tail?: string; yes?: string[]; no?: string[] } = {}): RepoSnapshot {
  const files: Record<string, string> = { 'accord/config.yml': CONFIG, [RULES]: text(V1, OTHER) };
  done(files, 'T-1');
  files['accord/tickets/T-1/plan.md'] = PLAN + (o.names === undefined ? '' : `Respects rule ${o.names}.\n`);
  if (o.yes !== undefined || o.no !== undefined) {
    const answers = [...(o.yes ?? []).map((y) => `- yes: ${y}`), ...(o.no ?? []).map((n) => `- no: ${n}`)];
    files['accord/tickets/T-1/ledger.md'] += `\n## Product\n\n${answers.join('\n')}\n`;
  }
  if (o.delivered !== undefined) {
    const line = `Delivered: ${o.delivered.map(([id, hash]) => `${id} ${hash}`).join('; ')}`;
    files['accord/tickets/T-1/review.md'] = `Round record: 2\n\n## Round 1 head ${'a'.repeat(40)}\n\nNo findings\n\n${line}\n\nverdict: converged\n`;
  }
  const base = loadSnapshot({ files, tree: Object.keys(files) });
  return {
    ...base,
    claimPins: { 'T-1': { pin: o.pin ?? '0.32.0' } },
    ...(o.texts === undefined ? {} : { ruleTexts: { 'T-1': o.texts } }),
    ...(o.slice === true ? { doneSlice: { 'T-1': ['ac-1'] } } : {}),
  };
}
const both = (s: RepoSnapshot) => ({ changed: productRuleChanged(s, 'T-1', undefined as never), notice: productRuleNotice(s, 'T-1', undefined as never) });
const RECORD: [string, string][] = [['T-9.r1', hashOf(V1)], ['T-9.r2', hashOf(OTHER)]];

it('risk:parsing a ticket names a rule by its file, its plan or a finding resting on it, and a look-alike or a longer id is no mention (14-12 D-20)', () => {
  const s = ticket({ names: 'T-9.r1', delivered: RECORD, texts: { head: text(V1, OTHER) } });
  expect(citedRuleIds(s, 'T-1')).toEqual(['T-9.r1']);
  // T-9.r10 holds the same characters up to the number and names another rule; a file name ending .r2 is no rule id
  const longer = ticket({ names: 'T-9.r10 and notes.r2 and XT-9.r1', delivered: RECORD, texts: { head: text(V1, OTHER) } });
  expect(citedRuleIds(longer, 'T-1')).toEqual([]);
  // an id at the end of a sentence still counts
  expect(citedRuleIds(ticket({ names: 'T-9.r2', delivered: RECORD }), 'T-1')).toEqual(['T-9.r2']);
});

it('risk:regression a named rule that changed, was retired or is gone at HEAD is one error each, and a rule unchanged is none (14-12 D-20)', () => {
  const same = ticket({ names: 'T-9.r1', delivered: RECORD, texts: { head: text(V1, OTHER) } });
  expect(both(same)).toEqual({ changed: [], notice: [] });
  const changed = both(ticket({ names: 'T-9.r1', delivered: RECORD, texts: { head: text(V2, OTHER) } }));
  expect(changed.changed).toHaveLength(1);
  expect(changed.changed[0].reason).toContain('T-9.r1');
  expect(changed.notice).toEqual([]);
  expect(both(ticket({ names: 'T-9.r1', delivered: RECORD, texts: { head: RETIRED } })).changed[0].reason).toContain('is retired');
  expect(both(ticket({ names: 'T-9.r1', delivered: RECORD, texts: { head: text(OTHER) } })).changed[0].reason).toContain('is gone');
});

it('risk:regression a changed rule the ticket does not name is one notice listing it, never an error (14-12 D-20)', () => {
  const s = both(ticket({ delivered: RECORD, texts: { head: text(V2, OTHER) } }));
  expect(s.changed).toEqual([]);
  expect(s.notice).toHaveLength(1);
  expect(s.notice[0].reason).toContain('T-9.r1');
  expect(s.notice[0].reason).not.toContain('T-9.r2');
});

it('risk:regression a slice below the last reports the named rule as a notice and the last slice as the error (14-12 D-24)', () => {
  const low = both(ticket({ names: 'T-9.r1', delivered: RECORD, texts: { head: text(V2, OTHER) }, slice: true }));
  expect(low.changed).toEqual([]);
  expect(low.notice).toHaveLength(1);
  expect(low.notice[0].reason).toContain('below the last');
  expect(both(ticket({ names: 'T-9.r1', delivered: RECORD, texts: { head: text(V2, OTHER) } })).changed).toHaveLength(1);
});

it('risk:regression the base is compared too, and a rule the base never held is a rule the branch added, not a change (14-12 D-20)', () => {
  const head = text(V1, OTHER);
  const onBase = both(ticket({ names: 'T-9.r1', delivered: RECORD, texts: { head, base: text(V2, OTHER) } }));
  expect(onBase.changed).toHaveLength(1);
  expect(onBase.changed[0].reason).toContain('the base of the pull request');
  expect(both(ticket({ names: 'T-9.r1', delivered: RECORD, texts: { head, base: text(OTHER) } })).changed).toEqual([]);
  expect(both(ticket({ names: 'T-9.r1', delivered: RECORD, texts: { head, base: '' } })).changed).toEqual([]);
  expect(both(ticket({ names: 'T-9.r1', delivered: RECORD, texts: { head, base: RETIRED } })).changed[0].reason).toContain('is retired');
});

it('risk:regression a ticket with no Delivered line is held to the rules at its claim commit, and one with no record at all is not judged (14-12 R1)', () => {
  const claimed = text(V1, OTHER);
  expect(both(ticket({ names: 'T-9.r1', texts: { head: text(V2, OTHER), claim: claimed } })).changed).toHaveLength(1);
  expect(both(ticket({ names: 'T-9.r1', texts: { head: text(V1, OTHER), claim: claimed } }))).toEqual({ changed: [], notice: [] });
  expect(both(ticket({ names: 'T-9.r1', texts: { head: text(V2, OTHER) } }))).toEqual({ changed: [], notice: [] });
});

it('risk:security a host that could not read the rules fails a ticket with a record closed, and a claim before the product release is never judged (14-12 D-20, D-22)', () => {
  const unread = both(ticket({ names: 'T-9.r1', delivered: RECORD, texts: { error: 'bad object' } }));
  expect(unread.changed).toHaveLength(1);
  expect(unread.changed[0].reason).toContain('could not read');
  expect(both(ticket({ names: 'T-9.r1', texts: { error: 'bad object' } }))).toEqual({ changed: [], notice: [] });
  expect(both(ticket({ names: 'T-9.r1', delivered: RECORD, texts: { head: text(V2, OTHER) }, pin: '0.31.0' }))).toEqual({ changed: [], notice: [] });
  expect(both(ticket({ names: 'T-9.r1', delivered: RECORD }))).toEqual({ changed: [], notice: [] });
});

it('risk:regression both rules sit in the lane M done table and report through gateDone with their own ids (14-12 D-20)', () => {
  const s = ticket({ names: 'T-9.r1', delivered: RECORD, texts: { head: text(V2, OTHER) } });
  const found = gateDone(s, 'T-1').findings.filter((f) => f.rule.startsWith('gate.product-rule-'));
  expect(found.map((f) => [f.rule, f.level])).toEqual([['gate.product-rule-changed', 'error']]);
});

it('risk:regression the after-merge list names a done ticket whose named rule changed on the default branch and skips one that is not done or names nothing (14-12 D-20)', () => {
  const s = ticket({ names: 'T-9.r1', delivered: RECORD });
  expect(afterMergeMismatches(s, text(V1, OTHER))).toEqual([]);
  expect(afterMergeMismatches(s, text(V2, OTHER))).toEqual([{ id: 'T-1', rule: 'T-9.r1' }]);
  expect(afterMergeMismatches(s, RETIRED)).toEqual([{ id: 'T-1', rule: 'T-9.r1' }]);
  // the rule is changed but the ticket does not name it
  expect(afterMergeMismatches(ticket({ delivered: RECORD }), text(V2, OTHER))).toEqual([]);
  // a ticket that is not done there is not listed
  const open = loadSnapshot({ files: { 'accord/config.yml': CONFIG, [RULES]: text(V1, OTHER), [P('T-1')]: laneTicket('T-1'), 'accord/tickets/T-1/review.md': `Round record: 2\n\n## Round 1 head ${'a'.repeat(40)}\n\nNo findings\n\nDelivered: T-9.r1 ${hashOf(V1)}\n` }, tree: [] });
  expect(afterMergeMismatches(open, text(V2, OTHER))).toEqual([]);
});

// A ticket that changes or retires a rule it names, through the product writer after the owner said yes, is not a change under it: its own line is what the owner accepted.
const CHANGE = 'Proposed: rules change T-9.r1: money: a refund is rounded half up';
const RETIRE = 'Proposed: rules retire T-9.r1: no longer holds';
const OWN_RETIRED = `# Business rules\n\n${OTHER}\n\n## Retired\n- T-9.r1 retired by T-1: no longer holds\n`;
const DOWN = '- T-9.r1 money: a refund is rounded down';

it('risk:regression a rule the ticket changed itself through the writer passes at HEAD, and a change by anyone else does not (CR-01)', () => {
  expect(both(ticket({ names: 'T-9.r1', delivered: RECORD, yes: [CHANGE], texts: { head: text(V2, OTHER) } }))).toEqual({ changed: [], notice: [] });
  // the line at HEAD is not the text the owner accepted: someone edited it after the answer
  expect(both(ticket({ names: 'T-9.r1', delivered: RECORD, yes: [CHANGE], texts: { head: text(DOWN, OTHER) } })).changed).toHaveLength(1);
  // the default branch moved the rule on after the review: the ticket's own change does not hide that
  const moved = both(ticket({ names: 'T-9.r1', delivered: RECORD, yes: [CHANGE], texts: { head: text(V2, OTHER), base: text(DOWN, OTHER) } }));
  expect(moved.changed).toHaveLength(1);
  expect(moved.changed[0].reason).toContain('the base of the pull request');
  // a yes for another rule exempts nothing here
  expect(both(ticket({ names: 'T-9.r1', delivered: RECORD, yes: ['Proposed: rules change T-9.r2: money: a fee is refunded once'], texts: { head: text(V2, OTHER) } })).changed).toHaveLength(1);
});

it('risk:regression a rule the ticket retired itself passes, and a tombstone of another origin does not (CR-01)', () => {
  expect(both(ticket({ names: 'T-9.r1', delivered: RECORD, yes: [RETIRE], texts: { head: OWN_RETIRED } }))).toEqual({ changed: [], notice: [] });
  expect(both(ticket({ names: 'T-9.r1', delivered: RECORD, yes: [RETIRE], texts: { head: RETIRED } })).changed).toHaveLength(1);
  expect(both(ticket({ names: 'T-9.r1', delivered: RECORD, texts: { head: OWN_RETIRED } })).changed).toHaveLength(1);
});

it('risk:regression after merge the ticket\'s own change is no drift and a later change by someone else is (CR-01)', () => {
  const s = ticket({ names: 'T-9.r1', delivered: RECORD, yes: [CHANGE] });
  expect(afterMergeMismatches(s, text(V2, OTHER))).toEqual([]);
  expect(afterMergeMismatches(s, text(V1, OTHER))).toEqual([]);
  expect(afterMergeMismatches(s, text(DOWN, OTHER))).toEqual([{ id: 'T-1', rule: 'T-9.r1' }]);
  const retired = ticket({ names: 'T-9.r1', delivered: RECORD, yes: [RETIRE] });
  expect(afterMergeMismatches(retired, OWN_RETIRED)).toEqual([]);
  expect(afterMergeMismatches(retired, RETIRED)).toEqual([{ id: 'T-1', rule: 'T-9.r1' }]);
});

it('risk:security a line the owner answered both ways is a no and exempts nothing, with or without a reason, at HEAD and after merge (CR-01)', () => {
  for (const no of [CHANGE, `${CHANGE} — not what was decided`]) {
    const s = ticket({ names: 'T-9.r1', delivered: RECORD, yes: [CHANGE], no: [no], texts: { head: text(V2, OTHER) } });
    expect(both(s).changed, no).toHaveLength(1);
    expect(afterMergeMismatches(s, text(V2, OTHER)), no).toEqual([{ id: 'T-1', rule: 'T-9.r1' }]);
  }
  // a no for another line leaves the yes as it was
  expect(both(ticket({ names: 'T-9.r1', delivered: RECORD, yes: [CHANGE], no: [`${RETIRE} — kept`], texts: { head: text(V2, OTHER) } })).changed).toEqual([]);
});
