// The glossary entry grammar and the candidates line grammar of accord/product, the duplicate-term and non-entry lint rules, and the hidden-character rule both share with every
// product line (14-02, D-15, D-03, D-04).
import { expect, it } from 'vitest';
import {
  CANDIDATES_FILE,
  GLOSSARY_FILE,
  LEGACY_GLOSSARY_SAMPLES,
  candidateLines,
  checkProductText,
  glossaryEntries,
  lintSnapshot,
  loadSnapshot,
  ruleLines,
} from '../src/index.js';
import type { RepoSnapshot } from '../src/index.js';

const ZWNJ = String.fromCharCode(0x200c);
const RLO = String.fromCharCode(0x202e);
const file = (...lines: string[]): string => ['# Glossary', '', ...lines, ''].join('\n');
const entry = (term: string, meaning = 'a bill sent to a customer'): string => `- **${term}** — ${meaning}`;

const snap = (text: string | undefined): RepoSnapshot =>
  loadSnapshot({ files: text === undefined ? {} : { [GLOSSARY_FILE]: text }, tree: text === undefined ? [] : [GLOSSARY_FILE] });

/** The glossary findings `accord lint` would print for `text`, with `productBase` as the host read it. */
function found(text: string, productBase?: RepoSnapshot['productBase']): { rule: string; level: string; line?: number; reason: string }[] {
  const base = snap(text);
  const withBase = productBase === undefined ? base : { ...base, productBase };
  return lintSnapshot(withBase).findings.filter((f) => f.rule.startsWith('lint.glossary-'));
}

it('risk:parsing glossaryEntries reads term, meaning, Code identifiers and Not synonyms and never guesses a line that is no entry (D-15)', () => {
  const text = file(
    entry('Invoice'),
    entry('Credit note', 'a refund — issued after an invoice') + ' — Code: CreditNote, credit_note',
    entry('Bill') + ' — Code: Bill — Not: invoice, receipt',
    entry('Quote') + ' — Not: estimate',
    'Dashboard: the first screen',
    '- **Broken** —',
  );
  expect(glossaryEntries(text).map((e) => [e.line, e.section, e.term, e.meaning, e.code, e.not])).toEqual([
    [3, 'live', 'Invoice', 'a bill sent to a customer', [], []],
    [4, 'live', 'Credit note', 'a refund — issued after an invoice', ['CreditNote', 'credit_note'], []],
    [5, 'live', 'Bill', 'a bill sent to a customer', ['Bill'], ['invoice', 'receipt']],
    [6, 'live', 'Quote', 'a bill sent to a customer', [], ['estimate']],
  ]);
});

it('risk:parsing a BOM, CRLF ends, an HTML comment and the Retired section are read the way the rule file is (D-15)', () => {
  const text = String.fromCharCode(0xfeff) + file(entry('Invoice'), '<!-- ' + entry('Hidden') + ' -->', '', '## Retired', '', entry('Old term')).replace(/\n/g, '\r\n');
  expect(glossaryEntries(text).map((e) => [e.line, e.section, e.term])).toEqual([
    [3, 'live', 'Invoice'],
    [8, 'retired', 'Old term'],
  ]);
});

it('risk:regression two entries with one term, compared without case and after trimming, give one duplicate finding at the second line (D-15)', () => {
  const r = found(file(entry('Invoice'), entry('Receipt'), entry('invoice ', 'the same word again')));
  expect(r.map((f) => [f.rule, f.level, f.line])).toEqual([['lint.glossary-duplicate', 'error', 5]]);
  expect(r[0].reason).toContain('line 3');
  // an entry under Retired is history: it is no duplicate of a live one
  expect(found(file(entry('Invoice'), '', '## Retired', '', entry('Invoice', 'the old meaning')))).toEqual([]);
});

it('risk:regression the two sample entries of the pre-0.32.0 template are skipped: no duplicate, no entry, no finding (D-15)', () => {
  expect(LEGACY_GLOSSARY_SAMPLES).toHaveLength(2);
  const text = file(...LEGACY_GLOSSARY_SAMPLES, ...LEGACY_GLOSSARY_SAMPLES);
  expect(glossaryEntries(text)).toEqual([]);
  expect(found(text)).toEqual([]);
});

it('risk:parsing a term with U+200C between two letters parses as written and one with a bidi control is refused at its line (D-03)', () => {
  const joined = `Mi${ZWNJ}ra`;
  const text = file(entry(joined), entry(`Bill${RLO}ing`));
  expect(glossaryEntries(text).map((e) => [e.line, e.term, e.problem?.kind])).toEqual([
    [3, joined, undefined],
    [4, `Bill${RLO}ing`, 'bidi'],
  ]);
  const checked = checkProductText(text);
  expect(checked.problems.map((p) => [p.line, p.kind])).toEqual([[4, 'bidi']]);
  expect(checked.lines.find((l) => l.line === 3)?.text).toBe(entry(joined));
});

it('risk:parsing candidateLines reads text, evidence path, symbol, seen date, test file and source, and reports a date that is not a date (D-04)', () => {
  const full = '- an order of zero lines is accepted — evidence: src/orders/create.ts#validate — seen: 2026-11-30 — test: test/orders.test.ts — source: ST-LN-12 D-03';
  const bare = '- amounts are rounded half up — evidence: src/money.ts — seen: 2026-12-01';
  const text = ['# Candidates', '', full, bare, '- a line with a bad date — evidence: a.ts — seen: 2026-13-45', '- seen: 2026-12-01', 'plain prose', '<!-- ' + bare + ' -->', ''].join('\n');
  const r = candidateLines(text);
  expect(r.lines).toEqual([
    { line: 3, text: 'an order of zero lines is accepted', path: 'src/orders/create.ts', symbol: 'validate', seen: '2026-11-30', test: 'test/orders.test.ts', source: { ticket: 'ST-LN-12', decision: 'D-03' } },
    { line: 4, text: 'amounts are rounded half up', path: 'src/money.ts', seen: '2026-12-01' },
  ]);
  expect(r.problems.map((p) => p.line)).toEqual([5, 6]);
  expect(r.problems[0].reason).toContain('YYYY-MM-DD');
  expect(CANDIDATES_FILE).toBe('accord/product/candidates.md');
});

it('risk:parsing a candidate line is never a rule line and carries no id (D-04)', () => {
  const text = '- amounts are rounded half up — evidence: src/money.ts — seen: 2026-12-01\n';
  expect(ruleLines(text).map((l) => [l.kind, l.id])).toEqual([['other', undefined]]);
  expect(Object.keys(candidateLines(text).lines[0])).not.toContain('id');
});

it('risk:regression a prose line, a sub-bullet and a table row each give one glossary-entry finding at their own line, never quoting the line (D-15)', () => {
  const prose = 'Dashboard is the first screen after sign-in';
  const sub = '  - a sub-bullet about the dashboard';
  const row = '| Dashboard | the first screen |';
  const r = found(file(prose, entry('Invoice'), sub, row));
  expect(r.map((f) => [f.rule, f.line])).toEqual([
    ['lint.glossary-entry', 3],
    ['lint.glossary-entry', 5],
    ['lint.glossary-entry', 6],
  ]);
  for (const f of r) for (const part of ['Dashboard', 'sub-bullet', 'first screen']) expect(f.reason).not.toContain(part);
});

it('risk:regression a heading, a closed comment, a blank line, an entry, a sample entry and a line under Retired give no glossary-entry finding (D-15)', () => {
  const text = file('## A heading', '<!-- a note', 'over two lines -->', '', entry('Invoice'), ...LEGACY_GLOSSARY_SAMPLES, '', '## Retired', '', 'free prose under Retired');
  expect(found(text)).toEqual([]);
});

it('risk:regression a non-entry line already on the base is a warning, one the change adds is an error, and no readable base is a warning (D-15)', () => {
  const old = 'a free-form line written before the upgrade';
  const added = 'a free-form line this change adds';
  const text = file(old, entry('Invoice'), added);
  const withBase = found(text, { bytes: 1, glossary: file(old, entry('Invoice')) });
  expect(withBase.map((f) => [f.line, f.level])).toEqual([
    [3, 'warning'],
    [5, 'error'],
  ]);
  expect(found(text, { error: 'git could not read the base' }).map((f) => f.level)).toEqual(['warning', 'warning']);
  expect(found(text).map((f) => f.level)).toEqual(['warning', 'warning']);
  // a base with no glossary file: every line is new
  expect(found(text, { bytes: 0 }).map((f) => f.level)).toEqual(['error', 'error']);
});
