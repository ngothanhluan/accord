// The rule line grammar of accord/product/business-rules.md: both id namespaces, the live and retired sections, the hash of a rule and the three lint drafts (14-01, D-16, D-17).
import { expect, it } from 'vitest';
import {
  BUSINESS_RULES_FILE,
  LEGACY_RULE_SAMPLES,
  RULE_ID,
  assignRuleIds,
  idlessRuleLines,
  loadSnapshot,
  productRuleDuplicate,
  productRuleId,
  productRuleOrigin,
  ruleHash,
  ruleIdParts,
  ruleIndex,
  ruleLines,
} from '../src/index.js';
import type { Ticket } from '../src/index.js';

const BOM = String.fromCharCode(0xfeff);
const rule = (id: string, text = 'amounts are rounded to two decimal places', domain = 'money'): string => `- ${id} ${domain}: ${text}`;
const file = (...lines: string[]): string => ['# Business rules', '', ...lines, ''].join('\n');
const snap = (text: string | undefined, tickets: Record<string, string> = {}) =>
  loadSnapshot({
    files: {
      ...(text === undefined ? {} : { [BUSINESS_RULES_FILE]: text }),
      ...Object.fromEntries(Object.keys(tickets).map((id) => [`accord/tickets/${id}.md`, tickets[id]])),
    },
    tree: [...(text === undefined ? [] : [BUSINESS_RULES_FILE]), ...Object.keys(tickets).map((id) => `accord/tickets/${id}.md`)],
  });
const ticketText = (id: string): string => `---\nid: "${id}"\ntitle: "A ticket"\ntype: story\nstatus: draft\n---\n\n## Intent\nx\n`;

it('risk:parsing a rule id of either namespace parses and the two namespaces are told apart by shape (D-17)', () => {
  expect(ruleIdParts('ST-LN-12.r1')).toEqual({ kind: 'ticket', ticket: 'ST-LN-12', n: 1 });
  expect(ruleIdParts('20261207-LN.r12')).toEqual({ kind: 'ticketless', date: '20261207', initials: 'LN', n: 12 });
  expect(ruleIdParts('BUG-AB-3.r2')?.kind).toBe('ticket');
  // initials outside two to four capitals read as a ticket id of the same charset, so the origin check judges them
  expect(ruleIdParts('20261207-L.r1')).toEqual({ kind: 'ticket', ticket: '20261207-L', n: 1 });
  for (const bad of ['ST-LN-12', 'ST-LN-12.r0', 'ST-LN-12.r01', 'ST-LN-12.r', '.r1', 'ST LN.r1', 'ST-LN-12.r1 ']) {
    expect(ruleIdParts(bad), bad).toBeUndefined();
    expect(RULE_ID.test(bad), bad).toBe(false);
  }
  const lines = ruleLines(file(rule('ST-LN-12.r1'), rule('20261207-LN.r1')));
  expect(lines.map((l) => [l.line, l.kind, l.id, l.domain, l.section])).toEqual([
    [3, 'rule', 'ST-LN-12.r1', 'money', 'live'],
    [4, 'rule', '20261207-LN.r1', 'money', 'live'],
  ]);
});

it('risk:parsing ruleLines reads a BOM, CRLF and the Retired section, and keeps the 1-based line numbers (D-17)', () => {
  const text = file(rule('ST-LN-1.r1'), '', '## Retired', '', '- ST-LN-1.r2 retired by ST-LN-2.r1: replaced').replace(/\n/g, '\r\n');
  const lines = ruleLines(BOM + text);
  expect(lines.map((l) => [l.line, l.section, l.kind, l.id])).toEqual([
    [3, 'live', 'rule', 'ST-LN-1.r1'],
    [7, 'retired', 'tombstone', 'ST-LN-1.r2'],
  ]);
  expect(ruleIndex(BOM + text).map((l) => l.id)).toEqual(['ST-LN-1.r1']);
});

it('risk:parsing the rule text and the optional enforced-by target are split off one line (D-16)', () => {
  const [a, b] = ruleLines(file(rule('ST-LN-1.r1', 'no cycle — enforced by: import/no-cycle'), rule('ST-LN-1.r2')));
  expect(a).toMatchObject({ kind: 'rule', text: 'no cycle', target: 'import/no-cycle' });
  expect(b.target).toBeUndefined();
  expect(b.text).toBe('amounts are rounded to two decimal places');
});

it('risk:regression the two sample lines the old template shipped are skipped, and a Rejected line is no rule line (D-16)', () => {
  expect(LEGACY_RULE_SAMPLES).toHaveLength(2);
  const text = file(...LEGACY_RULE_SAMPLES, rule('ST-LN-1.r1'), '- Rejected: ST-LN-1.r1 round half up — it favours the seller');
  expect(ruleLines(text).map((l) => [l.line, l.kind])).toEqual([
    [5, 'rule'],
    [6, 'rejected'],
  ]);
  expect(productRuleId(snap(text))).toEqual([]);
});

it('risk:regression a live line with no id is reported at its line and an indented or non-list line is not (D-16)', () => {
  const text = file(rule('ST-LN-1.r1'), '- rounding is half up', 'A paragraph of prose.', '    - nested note', '* star list line');
  expect(productRuleId(snap(text)).map((d) => d.line)).toEqual([4, 7]);
  const [first] = productRuleId(snap(text));
  expect(first.file).toBe(BUSINESS_RULES_FILE);
  expect(first.reason).toContain('- fix:');
  expect(first.reason).not.toContain('rounding is half up');
});

it('risk:regression a Rejected line naming neither a rule id nor the words not a rule gets its own reason, without quoting the line (D-16)', () => {
  const found = productRuleId(snap(file(rule('ST-LN-1.r1'), '- Rejected: round half up because it is fairer')));
  expect(found.map((d) => d.line)).toEqual([4]);
  expect(found[0].reason).toContain('Rejected');
  expect(found[0].reason).not.toContain('fairer');
  expect(productRuleId(snap(file('- Rejected: not a rule — a tax table in the rules file — it belongs in code')))).toEqual([]);
});

it('risk:regression a tombstone-shaped line above the Retired heading is no rule and is reported as id-less (D-17)', () => {
  const text = file(rule('ST-LN-1.r1'), '- ST-LN-1.r2 retired by ST-LN-2.r1: replaced');
  expect(productRuleId(snap(text)).map((d) => d.line)).toEqual([4]);
});

it('risk:security an unclosed HTML comment cannot hide a later rule line from the id check (T-14-02)', () => {
  const text = file('<!-- this opener never closes', '- a rule with no id after the opener', rule('ST-LN-1.r1'));
  expect(productRuleId(snap(text)).map((d) => d.line)).toEqual([4]);
  const hidden = file('<!--', '- a line inside a closed comment', '-->', rule('ST-LN-1.r1'));
  expect(productRuleId(snap(hidden))).toEqual([]);
});

it('risk:regression a duplicate id is reported at the later line, across live and Retired, and never for a unique id (D-17)', () => {
  const live = file(rule('ST-LN-1.r1'), rule('ST-LN-1.r2'), rule('ST-LN-1.r1', 'another'));
  expect(productRuleDuplicate(snap(live)).map((d) => d.line)).toEqual([5]);
  expect(productRuleDuplicate(snap(live))[0].reason).toContain('line 3');
  const retired = file(rule('ST-LN-1.r1'), '## Retired', '', '- ST-LN-1.r1 retired by ST-LN-2.r1: replaced');
  expect(productRuleDuplicate(snap(retired)).map((d) => d.line)).toEqual([6]);
  expect(productRuleDuplicate(snap(file(rule('ST-LN-1.r1'), rule('ST-LN-1.r2'), rule('20261207-LN.r1'))))).toEqual([]);
  expect(productRuleDuplicate(snap(undefined))).toEqual([]);
});

it('risk:regression a ticketless id that spells like a ticket id is one id space with it, so the second line is a duplicate (D-17)', () => {
  const text = file(rule('20261207-LN.r1'), rule('20261207-LN.r1', 'spelled the same'));
  expect(productRuleDuplicate(snap(text)).map((d) => d.line)).toEqual([4]);
});

it('risk:regression a ticket-namespace id naming no ticket of the working tree is an origin finding, a ticketless one never is (D-17)', () => {
  const text = file(rule('ST-LN-1.r1'), rule('ST-LN-2.r1'), rule('20261207-LN.r1'));
  const found = productRuleOrigin(snap(text, { 'ST-LN-1': ticketText('ST-LN-1') }));
  expect(found.map((d) => d.line)).toEqual([4]);
  expect(found[0].reason).toContain('ST-LN-2');
  expect(found[0].reason).toContain('- fix:');
  expect(productRuleOrigin(snap(text, { 'ST-LN-1': ticketText('ST-LN-1'), 'ST-LN-2': ticketText('ST-LN-2') }))).toEqual([]);
});

it('risk:regression a ticket that exists only on the default branch still counts as the id origin (D-17)', () => {
  const text = file(rule('ST-LN-3.r1'));
  const base = snap(text);
  const onDefault = { ref: 'origin/main', snapshot: snap(undefined, { 'ST-LN-3': ticketText('ST-LN-3') }) };
  expect(productRuleOrigin(base).map((d) => d.line)).toEqual([3]);
  expect(productRuleOrigin({ ...base, defaultRef: onDefault })).toEqual([]);
  const tickets: Record<string, Ticket> = onDefault.snapshot.tickets;
  expect(Object.keys(tickets)).toEqual(['ST-LN-3']);
});

it('risk:regression ruleHash is 16 hex, ignores runs of whitespace and the id, and changes when one word changes (D-16)', () => {
  const base = ruleHash(rule('ST-LN-1.r1', 'amounts are rounded to two decimal places'));
  expect(base).toMatch(/^[0-9a-f]{16}$/);
  expect(ruleHash(rule('ST-LN-1.r1', '  amounts   are rounded\tto two decimal places  '))).toBe(base);
  expect(ruleHash(rule('ST-LN-9.r4', 'amounts are rounded to two decimal places'))).toBe(base);
  expect(ruleHash(rule('ST-LN-1.r1', 'amounts are rounded to three decimal places'))).not.toBe(base);
  expect(ruleHash(rule('ST-LN-1.r1', 'amounts are rounded to two decimal places', 'billing'))).not.toBe(base);
});

it('risk:resource a long line of repeated characters is parsed in linear time and never matches (D-17)', () => {
  const long = '- ' + 'a.'.repeat(5000) + 'r1 money: x';
  const started = Date.now();
  expect(ruleLines(file(long, '- ' + '-'.repeat(20000) + ' x'))).toHaveLength(2);
  expect(Date.now() - started).toBeLessThan(1000);
  expect(productRuleId(snap(file(long))).map((d) => d.line)).toEqual([3]);
});

it('risk:regression the business rules file is kept in the snapshot beside the conventions file (D-16)', () => {
  expect(Object.keys(snap(file(rule('ST-LN-1.r1'))).files)).toContain(BUSINESS_RULES_FILE);
  expect(Object.keys(snap(undefined).files)).not.toContain(BUSINESS_RULES_FILE);
});

it('risk:parsing a rule line target is read through the typed enforced-by grammar (D-18)', () => {
  const lines = ruleLines(file(rule('ST-LN-1.r1', 'one — enforced by: lint:no-cycle'), rule('ST-LN-1.r2', 'two — enforced by: test:packages/a/test/b.test.ts'), rule('ST-LN-1.r3', 'three — enforced by: prose'), rule('ST-LN-1.r4', 'four — enforced by: scripts/check.mjs'), rule('ST-LN-1.r5', 'five')));
  expect(lines.map((l) => l.enforced)).toEqual([
    { kind: 'lint', value: 'no-cycle' },
    { kind: 'test', value: 'packages/a/test/b.test.ts' },
    { kind: 'prose', value: 'prose' },
    { kind: 'bare', value: 'scripts/check.mjs' },
    undefined,
  ]);
});

it('risk:parsing a Rejected line bound to a rule carries the rule id, the option and the reason, and is never a rule line (D-17)', () => {
  const [bound, ticketless] = ruleLines(file('- Rejected: ST-LN-1.r1 round half up — it favours the seller', '- Rejected: 20261207-LN.r2 a flat fee — the contract says per item — not per order'));
  expect(bound).toMatchObject({ kind: 'rejected', rule: 'ST-LN-1.r1', option: 'round half up', reason: 'it favours the seller' });
  expect(bound.id).toBeUndefined();
  expect(ticketless).toMatchObject({ kind: 'rejected', rule: '20261207-LN.r2', option: 'a flat fee', reason: 'the contract says per item — not per order' });
});

it('risk:parsing a Rejected not-a-rule line carries the proposed text and the reason, and no rule id (D-07)', () => {
  const [free] = ruleLines(file('- Rejected: not a rule — a tax table in the rules file — it belongs in code'));
  expect(free).toMatchObject({ kind: 'rejected', option: 'a tax table in the rules file', reason: 'it belongs in code' });
  expect(free.rule).toBeUndefined();
  expect(free.id).toBeUndefined();
});

it('risk:parsing a Rejected line missing its reason, or its rule id, is not a Rejected line (D-17)', () => {
  const lines = ruleLines(file('- Rejected: ST-LN-1.r1 round half up', '- Rejected: round half up — it favours the seller', '- Rejected: not a rule — no reason given'));
  expect(lines.map((l) => l.kind)).toEqual(['other', 'other', 'other']);
});

it('risk:parsing a tombstone parses only under the Retired heading and carries the id that retired the rule and the reason (D-17)', () => {
  const lines = ruleLines(file('- ST-LN-1.r1 retired by ST-LN-2.r1: not valid above the heading', '', '## Retired', '', '- ST-LN-1.r2 retired by 20261207-LN.r1: replaced: the cap moved'));
  expect(lines[0]).toMatchObject({ kind: 'other', section: 'live' });
  expect(lines[0].id).toBeUndefined();
  expect(lines[1]).toMatchObject({ kind: 'tombstone', section: 'retired', id: 'ST-LN-1.r2', retiredBy: '20261207-LN.r1', reason: 'replaced: the cap moved' });
});

it('risk:regression an id spelled in a tombstone above the heading no longer counts in the duplicate check but is still reported as id-less (D-17)', () => {
  const text = file(rule('ST-LN-1.r1'), '- ST-LN-1.r1 retired by ST-LN-2.r1: misplaced');
  expect(productRuleDuplicate(snap(text))).toEqual([]);
  expect(productRuleId(snap(text)).map((d) => d.line)).toEqual([4]);
});

it('risk:parsing a tombstone names a ticket id or a ticketless run as what retired the rule, as well as a rule id (D-06)', () => {
  const lines = ruleLines(file('## Retired', '', '- ST-LN-1.r1 retired by ST-LN-2: no longer sold', '- ST-LN-1.r2 retired by 20261207-LN: replaced', '- ST-LN-1.r3 retired by : no origin'));
  expect(lines.map((l) => l.kind)).toEqual(['tombstone', 'tombstone', 'other']);
  expect(lines[0]).toMatchObject({ id: 'ST-LN-1.r1', retiredBy: 'ST-LN-2', reason: 'no longer sold' });
  expect(lines[1]).toMatchObject({ id: 'ST-LN-1.r2', retiredBy: '20261207-LN', reason: 'replaced' });
});

// --- the id an upgrade gives a rule line written before ids existed (D-16) ---

it('risk:data-loss assignRuleIds puts the id after the bullet and changes no other byte, line end or byte order mark (D-16)', () => {
  for (const eol of ['\n', '\r\n', '\r']) {
    const original = BOM + ['# Business rules', '', '- money: amounts are rounded', rule('ST-1.r1'), '- shipping: orders over 100 ship free — enforced by: prose <!-- note -->', ''].join(eol);
    const { text, assigned } = assignRuleIds(original, '20261207-AB.r', 3);
    expect(assigned).toEqual([
      { line: 3, id: '20261207-AB.r3' },
      { line: 5, id: '20261207-AB.r4' },
    ]);
    expect(text.replace(/- 20261207-AB\.r\d /g, '- ')).toBe(original);
    expect(text.startsWith(BOM + '# Business rules' + eol)).toBe(true);
    expect(ruleLines(text).filter((l) => l.kind === 'other')).toEqual([]);
  }
});

it('risk:data-loss assignRuleIds leaves a different bullet, a Rejected line, a sample, a tombstone and a commented line as they are, and gives an id-less line with no domain the domain general (D-16, owner 2026-12-08)', () => {
  const original = file(
    '- Amounts are rounded',
    '* money: a star bullet',
    '- Rejected: rounding up — the owner said no',
    LEGACY_RULE_SAMPLES[0],
    '<!--',
    '- money: inside a comment',
    '-->',
    '## Retired',
    '',
    '- ST-1.r1 retired by ST-2: gone',
  );
  expect(idlessRuleLines(original)).toEqual({ assignable: [], general: [3], unassignable: [4] });
  const { text, assigned, left } = assignRuleIds(original, '20261207-AB.r', 1);
  expect(assigned).toEqual([{ line: 3, id: '20261207-AB.r1', domain: 'general' }]);
  expect(left).toEqual([]);
  expect(text).toBe(original.replace('- Amounts are rounded', '- 20261207-AB.r1 general: Amounts are rounded'));
});

it('risk:data-loss assignRuleIds numbers domained and domain-less lines in line order, keeps the enforced-by suffix and the text after the colon, and a second run changes nothing (owner 2026-12-08)', () => {
  const original = file('- Late fee: 5%', '- billing: Rounded', '- Shipping over 100 is free — enforced by: lint:lint.x', '- fees - none');
  expect(idlessRuleLines(original)).toEqual({ assignable: [4], general: [3, 5, 6], unassignable: [] });
  const { text, assigned } = assignRuleIds(original, '20261207-AB.r', 1);
  expect(assigned).toEqual([
    { line: 3, id: '20261207-AB.r1', domain: 'general' },
    { line: 4, id: '20261207-AB.r2' },
    { line: 5, id: '20261207-AB.r3', domain: 'general' },
    { line: 6, id: '20261207-AB.r4', domain: 'general' },
  ]);
  expect(text.replace(/- 20261207-AB\.r\d (general: )?/g, '- ')).toBe(original);
  expect(ruleLines(text).map((l) => [l.kind, l.domain])).toEqual([['rule', 'general'], ['rule', 'billing'], ['rule', 'general'], ['rule', 'general']]);
  expect(ruleLines(text)[2]).toMatchObject({ text: 'Shipping over 100 is free', target: 'lint:lint.x' });
  expect(assignRuleIds(text, '20261207-AB.r', 5)).toEqual({ text, assigned: [], left: [] });
});

it('risk:resource assignRuleIds leaves a line that is over 300 characters with its id and domain, or holds a hidden character, unchanged and lists it (owner 2026-12-08)', () => {
  const fits = '- ' + 'a'.repeat(274);
  const over = '- ' + 'b'.repeat(275);
  const domained = '- money: ' + 'c'.repeat(300 - 9 - 15); // 285 characters: 300 with the id of r1 to r9 (14 characters and a space), 301 with r10
  const bidi = '- Late fee is 5%' + String.fromCodePoint(0x202e);
  const original = file(fits, over, bidi);
  expect(idlessRuleLines(original)).toEqual({ assignable: [], general: [3], unassignable: [4, 5] });
  const first = assignRuleIds(original, '20261207-AB.r', 1);
  expect(first.assigned).toEqual([{ line: 3, id: '20261207-AB.r1', domain: 'general' }]);
  expect(first.left).toEqual([]);
  expect(first.text.split('\n')[2]).toHaveLength(300);
  expect(first.text.split('\n')[3]).toBe(over);
  expect(first.text.split('\n')[4]).toBe(bidi);
  // the real id is longer than the probe at r10 (15 characters): the line that fitted at r9 no longer fits
  const edge = file(domained);
  expect(assignRuleIds(edge, '20261207-AB.r', 9).assigned).toHaveLength(1);
  expect(assignRuleIds(edge, '20261207-AB.r', 10)).toEqual({ text: edge, assigned: [], left: [3] });
});
