// An approach or plan record written before the risk mark was a kind alone may hold `risk: data-loss when the old file is overwritten`. The reader takes that as prose, so it reads as no risk mark and approval is not held,
// and nobody was told. `accord round` and `accord lint` now name each such line in a warning; nothing is refused and the record reads as before.
import { expect, it } from 'vitest';
import { APPROACH_CAP_FROM, lintSnapshot, loadSnapshot, nextRound, roundText } from '../src/index.js';
import type { RepoSnapshot } from '../src/index.js';
import { sentenceRiskLines } from '../src/round/record.js';
import { CONFIG, building } from '../../../test/helpers/lane.js';

const FILE = 'accord/tickets/T-1/approach-review.md';
const LEDGER = '## Rulings\n- task 1 done abc1234\n- task 2 done abc1234\n';
const SENTENCE = '- 1. Must — the export overwrites the old file — risk: data-loss when the old file is overwritten';
const record = (...lines: string[]): string => ['Round record: 1', '', '## Round 1 (whole)', '', ...lines, ''].join('\n');

function repoOf(file: 'approach-review.md' | 'plan-review.md', text: string): RepoSnapshot {
  const files: Record<string, string> = { 'accord/config.yml': CONFIG };
  building(files, 'T-1');
  files['accord/tickets/T-1/ledger.md'] = LEDGER;
  files['accord/tickets/T-1/' + file] = text;
  const snapshot = loadSnapshot({ files, tree: Object.keys(files) });
  return { ...snapshot, claimPins: { 'T-1': { pin: APPROACH_CAP_FROM } } };
}

it('risk:regression sentenceRiskLines names a risk value that starts with a kind and goes on as a sentence, and nothing else (item 11)', () => {
  expect(sentenceRiskLines(record(SENTENCE))).toEqual([{ line: 5, value: 'data-loss when the old file is overwritten' }]);
  expect(sentenceRiskLines(record('1. Must — a — open — risk: security issues are possible here'))).toEqual([{ line: 5, value: 'security issues are possible here' }]);
  for (const value of ['data-loss', 'security: tokens reach the log', 'none', 'low', 'a partial file is left on a crash']) {
    expect(sentenceRiskLines(record(`- 1. Must — x — risk: ${value}`)), value).toEqual([]);
  }
  // a line inside a fence or a comment is no finding, and the prose of a finding's own text is no slot
  expect(sentenceRiskLines(record('```', SENTENCE, '```', '<!--', SENTENCE, '-->', '1. Must — the risk: data-loss when x is real — open'))).toEqual([]);
});

it('risk:regression accord round on an approach record prints a warn line naming the file and line, and the answer is otherwise the one a risk: none line gives (item 11)', () => {
  const sentence = repoOf('approach-review.md', record('1. Should — the impact list misses a caller — open', SENTENCE));
  const plain = repoOf('approach-review.md', record('1. Should — the impact list misses a caller — open', '- 1. Must — the export overwrites the old file — risk: none'));
  const answer = nextRound(sentence, 'T-1', 'approach');
  const control = nextRound(plain, 'T-1', 'approach');
  const { warn, ...rest } = answer;
  expect(warn).toEqual([`${FILE}:6: risk: data-loss when the old file is overwritten is a sentence, so it reads as no risk mark; write the kind alone, as risk: data-loss, and the reason in the finding`]);
  expect(control).not.toHaveProperty('warn');
  expect(rest).toEqual(control);
  expect(roundText(answer)).toContain(`warn: ${FILE}:6: risk: data-loss when the old file is overwritten is a sentence`);
  // a plan record is read the same way
  const plan = nextRound(repoOf('plan-review.md', record(SENTENCE)), 'T-1', 'plan');
  expect(plan.warn).toEqual([expect.stringContaining('plan-review.md:5: risk: data-loss when the old file is overwritten is a sentence')]);
});

it('risk:regression lintSnapshot reports lint.risk-sentence as a warning on that line, so accord lint still passes when it is the only finding (item 11)', () => {
  const found = lintSnapshot(repoOf('approach-review.md', record(SENTENCE))).findings.filter((f) => f.rule === 'lint.risk-sentence');
  expect(found).toHaveLength(1);
  expect(found[0]).toMatchObject({ level: 'warning', file: FILE, line: 5 });
  expect(found[0].reason).toContain('risk: data-loss when the old file is overwritten is a sentence');
  const clean = lintSnapshot(repoOf('approach-review.md', record('- 1. Must — the export overwrites the old file — risk: data-loss'))).findings.filter((f) => f.rule === 'lint.risk-sentence');
  expect(clean).toEqual([]);
});

it('risk:regression the sentence-risk warn line says it never blocks and does not claim the verify report lists it (item 11)', () => {
  const text = roundText(nextRound(repoOf('approach-review.md', record(SENTENCE)), 'T-1', 'approach'));
  const line = text.split('\n').find((l) => l.startsWith('warn: '));
  expect(line).toBe(`warn: ${FILE}:5: risk: data-loss when the old file is overwritten is a sentence, so it reads as no risk mark; write the kind alone, as risk: data-loss, and the reason in the finding: never blocks`);
  expect(text).not.toContain('verify report');
});
