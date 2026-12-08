// The rules a review package delivers, as the `Delivered:` record keeps them: the default branch's live rules, and the rules the branch adds or rewrites at the hash of its own line. A scoped review round after the
// branch rewrote a rule it names has to record that line, or the hash check could never be cleared by the round it asks for.
import { expect, it } from 'vitest';
import { deliveredRules } from '../src/product/assemble.js';
import type { ProductChange, ProductRead } from '../src/product/assemble.js';
import { deliveredLines, parseDelivered, ruleIndex, ruleLineHash } from '../src/product/rules.js';

const A1 = '- T-1.r1 money: a refund keeps the rounding of the sale';
const A2 = '- T-1.r1 money: a refund is rounded half up';
const B = '- T-2.r1 fees: a fee is never refunded';
const NEW = '- T-3.r1 fees: a fee is charged once';
const text = (...lines: string[]): string => `# Business rules\n\n${lines.join('\n')}\n`;
const onDefault = (...lines: string[]): ProductRead => ({ kind: 'text', copy: 'default', text: text(...lines) });
const diff = (...lines: string[]): ProductChange => ({ kind: 'diff', text: 'diff --git a/x b/x\n', headRules: text(...lines) });
const hashOf = (line: string): string => ruleLineHash(ruleIndex(text(line))[0]);
const record = (d: { index: Parameters<typeof deliveredLines>[0]; added: Parameters<typeof deliveredLines>[1] }): { id: string; hash: string; added?: true }[] => parseDelivered(deliveredLines(d.index, d.added));

it('risk:regression a rule the branch rewrote is delivered once, at the hash of the branch\'s line, and a rule it added keeps its mark (CR-01)', () => {
  const got = record(deliveredRules(onDefault(A1, B), diff(A2, B, NEW)));
  expect(got).toEqual([
    { id: 'T-2.r1', hash: hashOf(B) },
    { id: 'T-1.r1', hash: hashOf(A2), added: true },
    { id: 'T-3.r1', hash: hashOf(NEW), added: true },
  ]);
});

it('risk:regression a rule the branch left as it is, or the default branch moved on, is delivered at the default branch\'s hash (CR-01)', () => {
  expect(record(deliveredRules(onDefault(A1, B), diff(A1, B)))).toEqual([
    { id: 'T-1.r1', hash: hashOf(A1) },
    { id: 'T-2.r1', hash: hashOf(B) },
  ]);
  // no change read, a change that could not be told, or no head text: the default branch's lines alone
  for (const change of [undefined, { kind: 'unknown', why: 'x' } as const, { kind: 'diff', text: '' } as const]) {
    expect(record(deliveredRules(onDefault(A1, B), change)).map((r) => r.hash)).toEqual([hashOf(A1), hashOf(B)]);
  }
});

it('risk:regression a rule the branch retired is not delivered, and a rule that left the file without a tombstone keeps the hash it had (CR-01)', () => {
  const retired = `${text(B)}\n## Retired\n- T-1.r1 retired by T-9: no longer holds\n`;
  expect(record(deliveredRules(onDefault(A1, B), { kind: 'diff', text: 'diff --git a/x b/x\n', headRules: retired })).map((r) => r.id)).toEqual(['T-2.r1']);
  expect(record(deliveredRules(onDefault(A1, B), diff(B))).map((r) => r.id)).toEqual(['T-1.r1', 'T-2.r1']);
});
