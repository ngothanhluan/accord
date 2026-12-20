// `accord record mark` over a review record and a ledger that came out of a Windows checkout with core.autocrlf=true: a byte order mark and CRLF line ends. The answer rewrites one line and the ledger gets one line; neither
// file turns into LF lines or loses its mark. The CRLF form is built in code because .gitattributes keeps this repository's own files LF.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { cleanup, run, writeFiles } from './helpers/repo.js';
import { reviewed, REVIEW, should } from './helpers/review-budget.js';

const LEDGER = 'accord/tickets/T-1/ledger.md';
const BOM = String.fromCharCode(0xfeff);
const crlf = (lf: string): string => BOM + lf.replace(/\n/g, '\r\n');
const loneLf = (text: string): boolean => /(?<!\r)\n/.test(text);
const read = (repo: string, file: string): string => readFileSync(join(repo, file), 'utf8');

it('risk:data-loss mark deferred over a BOM plus CRLF review record and ledger leaves both BOM plus CRLF (IN-04)', async () => {
  const repo = reviewed('0.24.0', [{ lines: [should(1), should(2)] }], { unjudged: true });
  try {
    writeFiles(repo, { [REVIEW]: crlf(read(repo, REVIEW)), [LEDGER]: crlf(['## Rulings', '- task 1 done abc1234', '', '## Deferred', ''].join('\n')) });
    const answer = await run(['record', 'mark', 'T-1', '1.1', 'deferred', '--failing-case', 'a field with a comma is cut in two'], repo);
    expect(answer.err).toBe('');
    expect(answer.code).toBe(0);
    for (const file of [REVIEW, LEDGER]) {
      const text = read(repo, file);
      expect(text.startsWith(BOM), `${file} keeps its byte order mark`).toBe(true);
      expect(text.indexOf(BOM, 1), `${file} holds the mark once`).toBe(-1);
      expect(loneLf(text), `${file} holds no LF line end without its CR`).toBe(false);
    }
    expect(read(repo, REVIEW)).toContain('— deferred — rests on: ac-1');
    expect(read(repo, LEDGER)).toContain('- review 1.1: a comma is not quoted — failing case: a field with a comma is cut in two');
  } finally {
    cleanup(repo);
  }
}, 120_000);
