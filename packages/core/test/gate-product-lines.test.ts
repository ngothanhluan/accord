// gate.product-after-review on the content of the product files: rules, glossary and candidates after the last review are the file at the recorded commit with the owner's yes answers written by the
// writer, and a no to a rule or a term is kept as a Rejected line. The pure half; the real-git half is packages/cli/test/done-product-lines.test.ts.
import { describe, expect, it } from 'vitest';
import { applyProductActions, BUSINESS_RULES_FILE, gateDone, GLOSSARY_FILE, loadSnapshot, templates } from '../src/index.js';
import type { ProductAction } from '../src/index.js';
import { laneTicket, pinned } from '../../../test/helpers/lane.js';

const REC = 'a'.repeat(40);
const HOST = 'b'.repeat(40);
const RETIRE = 'Proposed: rules retire ST-9.r1: the rounding moved to the price list';
const ADD = 'Proposed: rules add: money: a refund keeps the rounding of the sale';
const ADD_2 = 'Proposed: rules add: money: a refund over the limit needs the owner';
const TERM = 'Proposed: glossary add: **Refund** — money returned to the buyer';
const RULES0 = templates['business-rules.md'] + '\n- ST-9.r1 money: a sale rounds half-even\n';
const GLOSSARY0 = templates['glossary.md'];

const verification = (...lines: string[]): string => ['---', 'ticket: T-1', `commit: ${REC}`, 'reviewed_on: 2026-12-08', '---', '', '## Proposed', '', ...lines, ''].join('\n');
const ledger = (...lines: string[]): string => ['## Product', '', ...lines, ''].join('\n');

interface Case {
  pin?: string;
  proposed?: string[];
  answers?: string[];
  before?: Record<string, string>;
  after?: Record<string, string>;
}

/** The findings of gate.product-after-review on a lane M ticket verified at REC, gated at HOST, with the product files as the host read them. */
function judge(c: Case): { rule: string; file: string; reason: string }[] {
  const files: Record<string, string> = {
    'accord/config.yml': c.pin === undefined ? pinned('0.32.0') : pinned(c.pin),
    'accord/tickets/T-1.md': laneTicket('T-1', { frontmatter: [`verified_commit: "${REC}"`] }),
    'accord/tickets/T-1/verification.md': verification(...(c.proposed ?? [])),
    'accord/tickets/T-1/ledger.md': ledger(...(c.answers ?? [])),
  };
  const snapshot = loadSnapshot({
    files,
    tree: Object.keys(files),
    git: { commit: HOST, authors: {} },
    productSince: { [REC]: { before: { [BUSINESS_RULES_FILE]: RULES0, [GLOSSARY_FILE]: GLOSSARY0, ...c.before }, after: { [BUSINESS_RULES_FILE]: RULES0, [GLOSSARY_FILE]: GLOSSARY0, ...c.after } } },
  });
  return gateDone(snapshot, 'T-1').findings.filter((f) => f.rule === 'gate.product-after-review');
}

/** The rules file as the writer leaves it after `actions`, for the ticket T-1. */
function written(kind: 'rules' | 'glossary', before: string, actions: ProductAction[]): string {
  const applied = applyProductActions(kind, before, actions, { ticket: 'T-1' });
  if (!applied.ok) throw new Error(applied.reason);
  return applied.text;
}
const add = (body: string): ProductAction => ({ type: 'add', line: 1, body });

describe('rules, glossary and candidates after the review (D-08, D-07)', () => {
  it('risk:regression a file equal to what the writer makes of the yes answers passes (D-08)', () => {
    const after = written('rules', RULES0, [add('money: a refund keeps the rounding of the sale'), { type: 'retire', line: 2, key: 'ST-9.r1', reason: 'the rounding moved to the price list' }]);
    expect(judge({ proposed: [ADD, RETIRE], answers: [`- yes: ${ADD}`, `- yes: ${RETIRE}`], after: { [BUSINESS_RULES_FILE]: after } })).toEqual([]);
  });

  it('risk:security a line the owner did not accept, added on top of the written answers, is refused naming the line (D-08)', () => {
    const after = written('rules', RULES0, [add('money: a refund keeps the rounding of the sale')]) + '- T-1.r9 money: a late addition nobody accepted\n';
    const found = judge({ proposed: [ADD], answers: [`- yes: ${ADD}`], after: { [BUSINESS_RULES_FILE]: after } });
    expect(found).toHaveLength(1);
    expect(found[0].file).toBe(BUSINESS_RULES_FILE);
    expect(found[0].reason).toContain('a late addition nobody accepted');
    expect(found[0].reason).toContain('accord rules write --ticket T-1');
  });

  it('risk:data-loss a no to a rule is written as a Rejected line, and a file without it is refused naming the writer (D-07)', () => {
    const answers = [`- yes: ${ADD}`, `- no: ${ADD_2} — the owner decides over the limit, not a rule`];
    const written1 = written('rules', RULES0, [add('money: a refund keeps the rounding of the sale')]);
    const missing = judge({ proposed: [ADD, ADD_2], answers, after: { [BUSINESS_RULES_FILE]: written1 } });
    expect(missing).toHaveLength(1);
    expect(missing[0].reason).toContain('accord rules write --ticket T-1');
    expect(missing[0].reason).toContain('not a rule:');
    const rejected = written('rules', RULES0, [add('money: a refund keeps the rounding of the sale'), { type: 'not-a-rule', line: 2, text: 'money: a refund over the limit needs the owner', reason: 'the owner decides over the limit, not a rule' }]);
    expect(judge({ proposed: [ADD, ADD_2], answers, after: { [BUSINESS_RULES_FILE]: rejected } })).toEqual([]);
  });

  it('risk:data-loss a rule line changed with no yes-answered change is an edit that needs a review round (D-08)', () => {
    const edited = RULES0.replace('a sale rounds half-even', 'a sale rounds half-up');
    const found = judge({ after: { [BUSINESS_RULES_FILE]: edited } });
    expect(found).toHaveLength(1);
    expect(found[0].reason).toContain('an edit needs a review round');
    expect(found[0].reason).toContain('ST-9.r1 money: a sale rounds half-even');
  });

  it('risk:security an added glossary entry that holds a key shape is refused with the secret reason (D-21)', () => {
    const key = 'AKIA' + 'ABCDEFGH12345678';
    const after = GLOSSARY0 + `\n- **Vault** — the store behind ${key}\n`;
    const found = judge({ after: { [GLOSSARY_FILE]: after } });
    expect(found.length).toBeGreaterThan(0);
    expect(found.some((f) => f.reason.includes('key shape'))).toBe(true);
    expect(JSON.stringify(found)).not.toContain(key);
  });

  it('risk:data-loss a yes that matches no recorded proposal is refused naming the answer line (D-07)', () => {
    const found = judge({ proposed: [ADD], answers: ['- yes: Proposed: rules add: money: nobody proposed this'] });
    expect(found).toHaveLength(1);
    expect(found[0].file).toBe('accord/tickets/T-1/ledger.md');
    expect(found[0].reason).toContain('Proposed: rules add: money: nobody proposed this');
  });

  it('risk:regression a ticket claimed before the product release fails on any change of the glossary after review and passes with none (D-08)', () => {
    expect(judge({ pin: '0.31.0' })).toEqual([]);
    const found = judge({ pin: '0.31.0', after: { [GLOSSARY_FILE]: GLOSSARY0 + '\n- **Refund** — money returned to the buyer\n' } });
    expect(found.map((f) => f.file)).toEqual([GLOSSARY_FILE]);
    expect(found[0].reason).toContain('needs a review round');
  });

  it('risk:data-loss an answered glossary term is written by the writer and a hand-written one with another shape is refused (D-08, R5)', () => {
    const answers = [`- yes: ${TERM}`];
    const good = written('glossary', GLOSSARY0, [add('**Refund** — money returned to the buyer')]);
    expect(judge({ proposed: [TERM], answers, after: { [GLOSSARY_FILE]: good } })).toEqual([]);
    const hand = good.replace('money returned to the buyer', 'money given back to the buyer');
    const found = judge({ proposed: [TERM], answers, after: { [GLOSSARY_FILE]: hand } });
    expect(found).toHaveLength(1);
    expect(found[0].reason).toContain('accord glossary write --ticket T-1');
  });
});
