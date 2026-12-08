// The pure product writer: parse the action lines, apply add, change, retire, reject, not a rule and promote to the text of business-rules.md, glossary.md or candidates.md (14-03, D-06, D-17).
import { expect, it } from 'vitest';
import { applyProductActions, assignRuleIds, glossaryEntries, nextRuleNumber, parseProductActions, ruleLines, ticketlessNumber } from '../src/index.js';
import type { ProductAction, ProductKind, ProductOrigin } from '../src/index.js';

const ST: ProductOrigin = { ticket: 'ST-1' };
const FREE: ProductOrigin = { ticketless: '20261207-AB' };

const file = (...lines: string[]): string => ['# Business rules', '', ...lines, ''].join('\n');
const parse = (kind: ProductKind, text: string): ProductAction[] => {
  const got = parseProductActions(kind, text);
  if (!got.ok) throw new Error(`line ${got.line}: ${got.reason}`);
  return got.actions;
};
const apply = (kind: ProductKind, current: string, input: string, origin: ProductOrigin = ST, options = {}) => applyProductActions(kind, current, parse(kind, input), origin, options);
const ok = (kind: ProductKind, current: string, input: string, origin: ProductOrigin = ST, options = {}) => {
  const got = apply(kind, current, input, origin, options);
  if (!got.ok) throw new Error(`line ${got.line}: ${got.reason}`);
  return got;
};
const count = (text: string): number => ruleLines(text).filter((l) => l.kind === 'rule' || l.kind === 'tombstone').length;

const THREE = file('- ST-1.r1 money: first rule', '- Rejected: ST-1.r1 round up — it favours the seller', '- ST-1.r2 money: second rule — enforced by: prose', '- ST-1.r3 time: third rule');

it('risk:parsing the input file reads each action word and refuses an unknown one at its line (D-06)', () => {
  const got = parse('rules', 'add: money: a rule\n\nchange ST-1.r2: money: reworded\nretire ST-1.r3: no longer sold\nreject ST-1.r1: round up — it favours the seller\nnot a rule: all prices end in 99 — it is a habit, not a rule\npromote 4: money: from the code\n');
  expect(got.map((a) => a.type)).toEqual(['add', 'change', 'retire', 'reject', 'not-a-rule', 'promote']);
  expect(got.map((a) => a.line)).toEqual([1, 3, 4, 5, 6, 7]);
  expect(got[1]).toMatchObject({ key: 'ST-1.r2', body: 'money: reworded' });
  expect(got[2]).toMatchObject({ key: 'ST-1.r3', reason: 'no longer sold' });
  expect(got[3]).toMatchObject({ id: 'ST-1.r1', option: 'round up', reason: 'it favours the seller' });
  const bad = parseProductActions('rules', 'add: money: ok\ndelete ST-1.r1: no\n');
  expect(bad).toMatchObject({ ok: false, line: 2 });
  expect(parseProductActions('glossary', 'reject ST-1.r1: a — b\n')).toMatchObject({ ok: false, line: 1 });
  expect(parseProductActions('candidates', 'retire x: y\n')).toMatchObject({ ok: false, line: 1 });
  expect(parseProductActions('rules', '\r\n\r\n')).toEqual({ ok: true, actions: [] });
});

it('risk:data-loss change replaces the live line of that id in place and keeps its position and id (D-06)', () => {
  const got = ok('rules', THREE, 'change ST-1.r2: money: second rule reworded — enforced by: lint:lint.product-rule-id');
  expect(got.text).toBe(file('- ST-1.r1 money: first rule', '- Rejected: ST-1.r1 round up — it favours the seller', '- ST-1.r2 money: second rule reworded — enforced by: lint:lint.product-rule-id', '- ST-1.r3 time: third rule'));
  expect(got.written).toEqual([{ line: 5, text: '- ST-1.r2 money: second rule reworded — enforced by: lint:lint.product-rule-id' }]);
  expect(count(got.text)).toBe(count(THREE));
});

it('risk:data-loss retire moves the rule under Retired as a tombstone with its rule-bound Rejected lines, and never deletes (D-06)', () => {
  const got = ok('rules', THREE, 'retire ST-1.r1: no longer sold');
  expect(got.text).toBe(file('- ST-1.r2 money: second rule — enforced by: prose', '- ST-1.r3 time: third rule', '', '## Retired', '', '- ST-1.r1 retired by ST-1: no longer sold', '- Rejected: ST-1.r1 round up — it favours the seller'));
  const lines = ruleLines(got.text);
  expect(lines.find((l) => l.id === 'ST-1.r1')).toMatchObject({ kind: 'tombstone', section: 'retired', retiredBy: 'ST-1', reason: 'no longer sold' });
  expect(lines.find((l) => l.kind === 'rejected')).toMatchObject({ section: 'retired', rule: 'ST-1.r1' });
  expect(count(got.text)).toBe(count(THREE));
  expect(got.written).toEqual([{ line: 8, text: '- ST-1.r1 retired by ST-1: no longer sold' }]);
  // a second retire goes under the heading that now exists, and a ticketless run names itself
  const again = ok('rules', got.text, 'retire ST-1.r3: replaced by the cap', FREE);
  expect(again.text).toBe(file('- ST-1.r2 money: second rule — enforced by: prose', '', '## Retired', '', '- ST-1.r1 retired by ST-1: no longer sold', '- Rejected: ST-1.r1 round up — it favours the seller', '- ST-1.r3 retired by 20261207-AB: replaced by the cap'));
  expect(count(again.text)).toBe(count(THREE));
});

it('risk:data-loss retire and change refuse an id that is unknown or already retired, naming the input line, and write nothing (D-06 D-17)', () => {
  const retired = ok('rules', THREE, 'retire ST-1.r1: no longer sold').text;
  for (const [input, line, word] of [
    ['add: money: fine\nretire ST-9.r1: not here', 2, 'no rule of this file'],
    ['change ST-1.r1: money: back again', 1, 'already retired'],
    ['retire ST-1.r1: twice', 1, 'already retired'],
    ['retire ST-1: not an id', 1, 'no rule id'],
    ['reject ST-1.r7: a — b', 1, 'no rule of this file'],
  ] as const) {
    const got = apply('rules', retired, input);
    expect(got, input).toMatchObject({ ok: false, line });
    expect((got as { reason: string }).reason, input).toContain(word);
  }
});

it('risk:data-loss reject writes the rule-bound Rejected line directly under its rule and not a rule writes the refusal at the end of the live list (D-06)', () => {
  const got = ok('rules', THREE, 'reject ST-1.r1: round down — it favours the buyer\nreject ST-1.r3: no rounding — it breaks totals\nnot a rule: prices end in 99 — a habit, not a rule');
  expect(got.text).toBe(
    file(
      '- ST-1.r1 money: first rule',
      '- Rejected: ST-1.r1 round up — it favours the seller',
      '- Rejected: ST-1.r1 round down — it favours the buyer',
      '- ST-1.r2 money: second rule — enforced by: prose',
      '- ST-1.r3 time: third rule',
      '- Rejected: ST-1.r3 no rounding — it breaks totals',
      '- Rejected: not a rule — prices end in 99 — a habit, not a rule',
    ),
  );
  expect(ruleLines(got.text).map((l) => l.kind)).toEqual(['rule', 'rejected', 'rejected', 'rule', 'rule', 'rejected', 'rejected']);
});

it('risk:data-loss promote adds the rule under the ticketless id and removes that candidates line in the same result (D-09)', () => {
  const candidates = '# Candidates\n\n- rounds half up — evidence: src/money.ts#round — seen: 2026-12-01\n- caps a discount at 30 — evidence: src/discount.ts — seen: 2026-12-02\n- sends the receipt late — evidence: src/mail.ts — seen: 2026-12-03\n';
  const got = ok('rules', file('- 20261207-AB.r1 money: an older ticketless rule'), 'promote 4: money: a discount is capped at 30 percent', FREE, { candidates });
  expect(got.text).toBe(file('- 20261207-AB.r1 money: an older ticketless rule', '- 20261207-AB.r2 money: a discount is capped at 30 percent'));
  expect(got.candidates).toBe('# Candidates\n\n- rounds half up — evidence: src/money.ts#round — seen: 2026-12-01\n- sends the receipt late — evidence: src/mail.ts — seen: 2026-12-03\n');
  // a line that is no candidate, a repeat, and no candidates file are refused at the action's input line
  expect(apply('rules', file(), 'promote 1: money: x', FREE, { candidates })).toMatchObject({ ok: false, line: 1 });
  expect(apply('rules', file(), 'promote 3: money: x\npromote 3: money: y', FREE, { candidates })).toMatchObject({ ok: false, line: 2 });
  expect(apply('rules', file(), 'promote 3: money: x', FREE)).toMatchObject({ ok: false, line: 1 });
});

it('risk:data-loss the next number skips every n used live or retired, in both copies given (D-17)', () => {
  const working = file('- ST-1.r1 money: a', '', '## Retired', '', '- ST-1.r2 retired by ST-1: gone');
  const defaultBranch = file('- ST-1.r1 money: a', '- ST-1.r5 money: b', '- ST-10.r9 money: another ticket');
  expect(nextRuleNumber('ST-1.r', [working])).toBe(3);
  expect(nextRuleNumber('ST-1.r', [working, defaultBranch])).toBe(6);
  expect(nextRuleNumber('ST-10.r', [working, defaultBranch])).toBe(10);
  expect(nextRuleNumber('ST-2.r', [working, defaultBranch])).toBe(1);
  expect(nextRuleNumber('20261207-AB.r', [file('- 20261207-AB.r4 money: a'), '- 20261207-XY.r8 x'])).toBe(5);
  const got = ok('rules', working, 'add: money: one\nadd: money: two', ST, { alsoSeen: [defaultBranch] });
  expect(got.written.map((w) => w.text)).toEqual(['- ST-1.r6 money: one', '- ST-1.r7 money: two']);
});

it('risk:security every written line passes the delivery line check, holds no comment marker and parses with the rule grammar (T-14-07)', () => {
  const refused: [string, string][] = [
    ['a comment opener', 'add: money: a <!-- rule'],
    ['a comment closer', 'add: money: a --> rule'],
    ['a bidi control', `add: money: a${String.fromCodePoint(0x202e)}b rule`],
    ['a tag character', `add: money: a${String.fromCodePoint(0xe0041)}b rule`],
    ['a TAB', 'add: money: a\tb rule'],
    ['over 300 characters', `add: money: ${'x'.repeat(300)}`],
    ['no domain', 'add: Amounts are rounded'],
    ['an upper-case domain', 'add: Money: Amounts are rounded'],
    ['an id of its own', 'add: ST-9.r1 money: smuggled'],
  ];
  for (const [what, input] of refused) {
    const got = apply('rules', THREE, input);
    expect(got, what).toMatchObject({ ok: false, line: 1 });
  }
  expect(apply('rules', THREE, 'retire ST-1.r1: a <!-- reason')).toMatchObject({ ok: false, line: 1 });
  expect(apply('rules', THREE, 'reject ST-1.r1: a --> b — c')).toMatchObject({ ok: false, line: 1 });
  // CRLF and a BOM in the file are kept; only the lines it writes are new
  const crlf = String.fromCharCode(0xfeff) + THREE.replace(/\n/g, '\r\n');
  const got = ok('rules', crlf, 'add: money: kept the file ending');
  expect(got.text.startsWith(String.fromCharCode(0xfeff))).toBe(true);
  expect(got.text.replace(/\r\n/g, '').includes('\n')).toBe(false);
  expect(got.text.endsWith('- ST-1.r4 money: kept the file ending\r\n')).toBe(true);
});

it('risk:data-loss a glossary entry is added, changed and retired by term, and a term already present in any case is refused (D-15)', () => {
  const g = '# Glossary\n\n- **Invoice** — a bill sent to a customer — Code: Invoice\n- **Credit note** — a refund bill\n';
  const added = ok('glossary', g, 'add: **Payment** — money received — Not: remittance', ST);
  expect(added.text).toBe('# Glossary\n\n- **Invoice** — a bill sent to a customer — Code: Invoice\n- **Credit note** — a refund bill\n- **Payment** — money received — Not: remittance\n');
  expect(apply('glossary', g, 'add: **INVOICE** — shouted')).toMatchObject({ ok: false, line: 1 });
  expect(apply('glossary', g, 'add: **Fine** — a term\nadd: **fine** — again')).toMatchObject({ ok: false, line: 2 });
  expect(apply('glossary', g, 'add: free text, no term')).toMatchObject({ ok: false, line: 1 });
  const changed = ok('glossary', g, 'change credit note: **Credit note** — money given back to a customer — Code: CreditNote');
  expect(changed.text).toBe('# Glossary\n\n- **Invoice** — a bill sent to a customer — Code: Invoice\n- **Credit note** — money given back to a customer — Code: CreditNote\n');
  expect(apply('glossary', g, 'change Invoice: **Bill** — renamed')).toMatchObject({ ok: false, line: 1 });
  const retired = ok('glossary', g, 'retire Invoice: merged into Bill');
  expect(retired.text).toBe('# Glossary\n\n- **Credit note** — a refund bill\n\n## Retired\n\n- **Invoice** — retired by ST-1: merged into Bill\n');
  expect(glossaryEntries(retired.text).map((e) => [e.term, e.section])).toEqual([['Credit note', 'live'], ['Invoice', 'retired']]);
  expect(apply('glossary', retired.text, 'retire Invoice: again')).toMatchObject({ ok: false, line: 1 });
  expect(apply('glossary', retired.text, 'change Invoice: **Invoice** — back')).toMatchObject({ ok: false, line: 1 });
  // a retired term can be added again as a new entry
  expect(ok('glossary', retired.text, 'add: **Invoice** — the new meaning').text).toContain('- **Invoice** — the new meaning\n');
});

it('risk:parsing a candidates line needs its evidence and its seen date, and only add is an action of candidates (D-09)', () => {
  const c = '# Candidates\n';
  const good = ok('candidates', c, 'add: rounds half up — evidence: src/money.ts#round — seen: 2026-12-01');
  expect(good.text).toBe('# Candidates\n\n- rounds half up — evidence: src/money.ts#round — seen: 2026-12-01\n');
  expect(apply('candidates', c, 'add: rounds half up — seen: 2026-12-01')).toMatchObject({ ok: false, line: 1 });
  expect(apply('candidates', c, 'add: rounds half up — evidence: src/money.ts')).toMatchObject({ ok: false, line: 1 });
  expect(apply('candidates', c, 'add: rounds half up — evidence: src/money.ts — seen: 2026-02-31')).toMatchObject({ ok: false, line: 1 });
  expect(apply('candidates', c, 'add: x — evidence: a.ts — seen: 2026-12-01 <!-- hidden')).toMatchObject({ ok: false, line: 1 });
});

it('risk:data-loss the ticketless ids the writer gives are even and the ones accord upgrade gives are odd, so the two never give one id on one day (WR-03)', () => {
  const prefix = '20261207-AB.r';
  const idOf = (line: string): string => line.split(' ')[1];
  expect(ok('rules', file(), 'add: money: first\nadd: money: second', FREE).written.map((w) => idOf(w.text))).toEqual([`${prefix}2`, `${prefix}4`]);
  for (let highest = 0; highest <= 12; highest++) {
    const held = file(...(highest === 0 ? [] : [`- ${prefix}${highest} money: held`]));
    const writer = ok('rules', held, 'add: money: new one\nadd: money: another', FREE).written.map((w) => idOf(w.text));
    const legacy = held.replace(/\n$/, '\n- money: legacy one\n- money: legacy two\n');
    const upgrade = assignRuleIds(legacy, prefix, ticketlessNumber(nextRuleNumber(prefix, [legacy]), 'upgrade'), 2).assigned.map((a) => a.id);
    expect(upgrade, `highest ${highest}`).toHaveLength(2);
    expect(writer.filter((id) => upgrade.includes(id)), `highest ${highest}`).toEqual([]);
    for (const id of upgrade) expect(Number(id.slice(prefix.length)) % 2).toBe(1);
    for (const id of writer) expect(Number(id.slice(prefix.length)) % 2).toBe(0);
  }
  // an id of a ticket is not touched: it counts up by one from the highest, as before
  expect(ok('rules', THREE, 'add: money: fourth', ST).written.map((w) => idOf(w.text))).toEqual(['ST-1.r4']);
});
