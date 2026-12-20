// The warning for an old sentence-form risk value quotes the value, which a plan or approach record's author wrote. A control or invisible character in it (an ESC sequence, a carriage return, a bidi override) must
// not reach the terminal: `accord round` and `accord lint` both print the reason as written, so the reason itself carries the value on one printable line.
import { expect, it } from 'vitest';
import { APPROACH_CAP_FROM, lintSnapshot, loadSnapshot, nextRound, roundText } from '../src/index.js';
import type { RepoSnapshot } from '../src/index.js';
import { sentenceRiskReason } from '../src/round/record.js';
import { CONFIG, building } from '../../../test/helpers/lane.js';

const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const LEDGER = '## Rulings\n- task 1 done abc1234\n- task 2 done abc1234\n';
const ESC = '\u001b';
const VALUE = `data-loss when ${ESC}[2J${ESC}[31mthe old\r file\u202e is overwritten`;
const record = (...lines: string[]): string => ['Round record: 1', '', '## Round 1 (whole)', '', ...lines, ''].join('\n');

function repoOf(text: string): RepoSnapshot {
  const files: Record<string, string> = { 'accord/config.yml': CONFIG };
  building(files, 'T-1');
  files['accord/tickets/T-1/ledger.md'] = LEDGER;
  files['accord/tickets/T-1/approach-review.md'] = text;
  const snapshot = loadSnapshot({ files, tree: Object.keys(files) });
  return { ...snapshot, claimPins: { 'T-1': { pin: APPROACH_CAP_FROM } } };
}

it('risk:security the reason quotes the value with every control and invisible character replaced by a space (WR-07)', () => {
  const reason = sentenceRiskReason(VALUE);
  expect(reason).not.toMatch(HIDDEN);
  expect(reason).toContain('risk: data-loss when  [2J [31mthe old  file  is overwritten is a sentence, so it reads as no risk mark');
  // a plain value is quoted as it was
  expect(sentenceRiskReason('data-loss when the old file is overwritten')).toBe(
    'risk: data-loss when the old file is overwritten is a sentence, so it reads as no risk mark; write the kind alone, as risk: data-loss, and the reason in the finding',
  );
});

it('risk:security accord round and accord lint print no control character of a record line (WR-07)', () => {
  const repo = repoOf(record('- 1. Must — the export overwrites the old file — risk: ' + VALUE));
  const printed = roundText(nextRound(repo, 'T-1', 'approach'));
  const warn = printed.split('\n').find((l) => l.startsWith('warn: '));
  expect(warn).toContain('is a sentence, so it reads as no risk mark');
  expect(warn).not.toMatch(HIDDEN);
  const found = lintSnapshot(repo).findings.filter((f) => f.rule === 'lint.risk-sentence');
  expect(found).toHaveLength(1);
  expect(found[0]!.reason).not.toMatch(HIDDEN);
});
