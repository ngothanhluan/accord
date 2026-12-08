// The pure checks of audit group 7 (the product files): empty or missing files, bold phrases the glossary lacks, `Code:` identifiers, rule tests missing from the report, and candidates that are ready or stale.
import { expect, it } from 'vitest';
import {
  CANDIDATE_STALE_DAYS,
  candidateLines,
  candidateStatus,
  decisionsOf,
  emptyProduct,
  glossaryCode,
  missingCode,
  missingTerms,
  ruleIndex,
  templates,
  testTargets,
} from '../src/index.js';
import type { Ticket } from '../src/index.js';

function ticket(id: string, intent: string[], criteria: string[] = [], status: 'draft' | 'open' | 'archived' | 'dropped' = 'open', decisions: string[] = []): Ticket {
  const section = (heading: string, texts: string[], from: number) => ({ heading, line: from, lines: texts.map((text, i) => ({ line: from + 1 + i, text })) });
  return {
    id,
    file: `accord/tickets/${id}.md`,
    frontmatter: { id, title: id, type: 'story', status, ui: false },
    sections: [section('Intent', intent, 1), section('Acceptance criteria', criteria, 20), section('Decisions', decisions, 40)],
    requirements: [],
    scenarios: [],
  };
}

const GLOSSARY = ['# Glossary', '', '- **Invoice** — the bill sent after delivery — Code: InvoiceService, Invoice — Not: bill, statement', '- **Refund** — money returned', ''].join('\n');

it('risk:regression a file equal to its template, an absent file and a file of only comments and retired lines all count as empty (D-09a)', () => {
  expect(emptyProduct({ rules: templates['business-rules.md'], glossary: templates['glossary.md'] })).toEqual([
    { kind: 'rules', state: 'empty' },
    { kind: 'glossary', state: 'empty' },
  ]);
  expect(emptyProduct({})).toEqual([
    { kind: 'rules', state: 'missing' },
    { kind: 'glossary', state: 'missing' },
  ]);
  const retiredOnly = '# Business rules\n\n## Retired\n- R-1.r1 retired by T-2: gone\n';
  expect(emptyProduct({ rules: retiredOnly, glossary: '# Glossary\n\n## Retired\n- **Old** — gone\n' }).map((e) => e.state)).toEqual(['empty', 'empty']);
});

it('risk:regression a file holding one live rule and one live entry is not empty (D-09a)', () => {
  expect(emptyProduct({ rules: '# R\n\n- T-1.r1 money: round half up\n', glossary: GLOSSARY })).toEqual([]);
});

it('risk:parsing a bold phrase of an open ticket that the glossary lacks, or holds only as a Not synonym, is named with the ticket and the term to use (D-15)', () => {
  const tickets = [
    ticket('T-1', ['The **Refund window** closes after 30 days and a **Refund** is paid.'], ['  Given the **bill** is paid']),
    ticket('T-2', ['Plain text, no bold.']),
    ticket('T-3', ['The **Gone** phrase'], [], 'archived'),
    ticket('T-4', ['The **gone** phrase'], [], 'dropped'),
  ];
  expect(missingTerms(tickets, GLOSSARY)).toEqual([
    { ticket: 'T-1', phrase: 'Refund window', kind: 'missing' },
    { ticket: 'T-1', phrase: 'bill', kind: 'synonym', term: 'Invoice' },
  ]);
});

it('risk:parsing a term is compared without case or spacing, a repeat in one ticket is one finding and a comment hides its bold text (D-15)', () => {
  const t = ticket('T-1', ['**refund**  and **REFUND** and **New  Term** and **new term**', '<!-- **Hidden** -->']);
  expect(missingTerms([t], GLOSSARY)).toEqual([{ ticket: 'T-1', phrase: 'New Term', kind: 'missing' }]);
});

it('risk:regression a glossary with no live entry reports no missing term, since the empty file is the gap (D-15)', () => {
  expect(missingTerms([ticket('T-1', ['The **Refund window**'])], undefined)).toEqual([]);
  expect(missingTerms([ticket('T-1', ['The **Refund window**'])], templates['glossary.md'])).toEqual([]);
});

it('risk:security an identifier with a control character or a space is skipped and counted, and a leading dash is kept for the argument list (D-15)', () => {
  const text = ['- **A** — a — Code: Good, -dash, has space, bad\u0007bell', '- **B** — b — Code: Good', '## Retired', '- **C** — c — Code: Old'].join('\n');
  const { checked, skipped } = glossaryCode(text);
  expect(checked).toEqual([
    { term: 'A', identifier: 'Good' },
    { term: 'A', identifier: '-dash' },
    { term: 'B', identifier: 'Good' },
  ]);
  expect(skipped.map((s) => s.term)).toEqual(['A', 'A']);
  expect(missingCode(checked, new Set(['Good']))).toEqual([{ term: 'A', identifier: '-dash' }]);
});

const RULES_TEXT = ['# Business rules', '', '- T-1.r1 money: round half up — enforced by: test:packages/core/test/round.test.ts', '- T-1.r2 money: a fee is 5% — enforced by: test:tests/FeesTests.cs', '- T-1.r3 money: nothing else — enforced by: lint:no-x', ''].join('\n');

it('risk:parsing a rule whose test file has no testcase in the report is listed, and a rule with no report is never listed (D-18)', () => {
  const index = ruleIndex(RULES_TEXT);
  const report = { 'packages/core/test/round.test.ts#rounds-up': 'passed', 'Shop.FeesTests#a-fee': 'passed' } as const;
  expect(testTargets(index, report)).toEqual([]);
  expect(testTargets(index, { 'other/test/x.test.ts#case': 'passed' })).toEqual([
    { rule: 'T-1.r1', file: 'packages/core/test/round.test.ts' },
    { rule: 'T-1.r2', file: 'tests/FeesTests.cs' },
  ]);
  expect(testTargets(index, undefined)).toEqual([]);
  expect(testTargets(index, {})).toEqual([]);
});

const CANDIDATES = [
  '# Candidates',
  '',
  '- orders over 100 ship free — evidence: src/ship.ts#free — seen: 2026-12-01 — test: tests/ship.test.ts',
  '- amounts round half even by default — evidence: src/money.ts#round — seen: 2026-12-01',
  '- a refund is paid in the original currency — evidence: src/refund.ts#pay — seen: 2026-12-01 — source: T-7 D-03',
  '- a refund is paid in the original currency — evidence: src/refund.ts#pay — seen: 2026-12-01 — source: T-7 D-09',
  '- nothing ready here yet — evidence: src/x.ts — seen: 2026-08-01',
  '- fresh and plain — evidence: src/y.ts — seen: 2026-12-05',
  '',
].join('\n');

it('risk:parsing a candidate is ready by a test file in the tree, a three-word run of a Rejected line or a Decision its source ticket holds, and stale after 90 days (D-09a)', () => {
  expect(CANDIDATE_STALE_DAYS).toBe(90);
  const { lines, problems } = candidateLines(CANDIDATES);
  expect(problems).toEqual([]);
  const facts = {
    tree: new Set(['tests/ship.test.ts', 'src/ship.ts']),
    rejected: ['- Rejected: T-2.r1 Rounding up — the owner wants amounts round half even by default for the audit'],
    decisions: { 'T-7': ['D-03'] },
  };
  const states = candidateStatus(lines, facts, '2026-12-08');
  expect(states.map((s) => [s.line, s.ready ?? null, s.stale])).toEqual([
    [3, 'test', false],
    [4, 'rejected', false],
    [5, 'source', false],
    [6, null, false],
    [7, null, true],
    [8, null, false],
  ]);
  // exactly 90 days is not stale, 91 is
  const edge = candidateLines('- a thing — evidence: a.ts — seen: 2026-09-09\n').lines;
  expect(candidateStatus(edge, { tree: new Set(), rejected: [], decisions: {} }, '2026-12-08')[0].stale).toBe(false);
  expect(candidateStatus(edge, { tree: new Set(), rejected: [], decisions: {} }, '2026-12-09')[0].stale).toBe(true);
});

it('risk:parsing the Decisions of a ticket are the D-nn tokens of its Decisions section, comments left out (D-09a)', () => {
  const t = ticket('T-7', [], [], 'open', ['<!-- D-99 example -->', '- D-03 use cents — "yes"', '- D-4 other']);
  expect(decisionsOf({ 'T-7': t })).toEqual({ 'T-7': ['D-03', 'D-4'] });
});
