// A record checked out on Windows with core.autocrlf=true starts with a byte order mark or holds CRLF line ends. Every rewrite of a record (an answer on a finding, a verdict, a close, a new round) gives the file back in
// the form it came in: the same byte order mark, and one line ending throughout, as the ledger writer already does. The cases build the CRLF form in code because .gitattributes keeps every checkout of this repository LF.
import { expect, it } from 'vitest';
import { appendClosed, appendRound, appendVerdict, markFinding, normaliseText } from '../src/index.js';

const BOM = String.fromCharCode(0xfeff);
const FILE = 'accord/tickets/T-1/approach-review.md';
const OPTS = { file: FILE, noNice: true };
const REPLY = '1. Should — the impact list misses the export caller\n   rests on: ac-1\n';
const SECOND = '1. Should — the plan has no rollback\n   rests on: ac-1\n';

const crlf = (lf: string): string => lf.replace(/\n/g, '\r\n');
const loneLf = (text: string): boolean => /(?<!\r)\n/.test(text);
const written = (r: { text: string } | { faults: unknown[] }): string => {
  if (!('text' in r)) throw new Error(`refused: ${JSON.stringify(r.faults)}`);
  return r.text;
};

/** The LF record of one critic round, as appendRound builds it from nothing. */
const LF = written(appendRound('approach', undefined, REPLY, OPTS));
const WITH_BOM = BOM + crlf(LF);

it('risk:data-loss appendRound adds a round to a BOM plus CRLF record and keeps both (IN-04)', () => {
  const out = written(appendRound('approach', WITH_BOM, SECOND, OPTS));
  expect(out.startsWith(BOM)).toBe(true);
  expect(out.indexOf(BOM, 1)).toBe(-1);
  expect(loneLf(out)).toBe(false);
  expect(out).toContain('## Round 2 (diff)');
});

it('risk:data-loss markFinding answers a finding of a BOM plus CRLF record and keeps both (IN-04)', () => {
  const out = written(markFinding('approach', WITH_BOM, '1.1', { answer: 'fixed' }, { file: FILE, ledgerFile: 'accord/tickets/T-1/ledger.md' }));
  expect(out.startsWith(BOM)).toBe(true);
  expect(loneLf(out)).toBe(false);
  expect(out).toContain('— fixed');
});

it('risk:data-loss appendVerdict ends a BOM plus CRLF record with its verdict and keeps both (IN-04)', () => {
  const out = written(appendVerdict('approach', WITH_BOM, 'converged', undefined, { file: FILE }));
  expect(out.startsWith(BOM)).toBe(true);
  expect(loneLf(out)).toBe(false);
  expect(out.endsWith('verdict: converged\r\n')).toBe(true);
});

it('risk:data-loss appendClosed closes a BOM plus CRLF record and keeps both (IN-04)', () => {
  const out = written(appendClosed('approach', WITH_BOM, 'the approach stands', { file: FILE }));
  expect(out.startsWith(BOM)).toBe(true);
  expect(loneLf(out)).toBe(false);
  expect(out.endsWith('## Closed the approach stands\r\n')).toBe(true);
});

it('risk:regression the same writers given LF text without a byte order mark return LF text without one, and the CRLF form reads the same lines (IN-04)', () => {
  const same = (lf: string, crlfForm: string): void => {
    expect(lf.startsWith(BOM)).toBe(false);
    expect(lf).not.toContain('\r');
    expect(normaliseText(crlfForm)).toBe(lf);
  };
  same(written(appendRound('approach', LF, SECOND, OPTS)), written(appendRound('approach', WITH_BOM, SECOND, OPTS)));
  const mark = { file: FILE, ledgerFile: 'accord/tickets/T-1/ledger.md' };
  same(written(markFinding('approach', LF, '1.1', { answer: 'fixed' }, mark)), written(markFinding('approach', WITH_BOM, '1.1', { answer: 'fixed' }, mark)));
  same(written(appendVerdict('approach', LF, 'converged', undefined, { file: FILE })), written(appendVerdict('approach', WITH_BOM, 'converged', undefined, { file: FILE })));
  same(written(appendClosed('approach', LF, 'done', { file: FILE })), written(appendClosed('approach', WITH_BOM, 'done', { file: FILE })));
});

it('risk:data-loss a record with no byte order mark gets none, and a mixed record is written all CRLF as the ledger writer does (IN-04)', () => {
  const noBom = written(appendVerdict('approach', crlf(LF), 'converged', undefined, { file: FILE }));
  expect(noBom.startsWith(BOM)).toBe(false);
  expect(loneLf(noBom)).toBe(false);
  const halfCrlf = LF.replace(/\n/, '\r\n');
  expect(halfCrlf).toContain('\r\n');
  const out = written(appendClosed('approach', halfCrlf, 'done', { file: FILE }));
  expect(out.startsWith(BOM)).toBe(false);
  expect(loneLf(out)).toBe(false);
});
