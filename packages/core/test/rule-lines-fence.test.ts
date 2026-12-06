// 12-ac-7: a fence opener with no closer hides no later rule line of the rule-line golden's source.
import { expect, it } from 'vitest';
import { RULE_WORD, ruleLines } from './helpers/rule-lines.js';

const rule = '- Never commit a secret.';

it('risk:regression an unclosed backtick fence hides no later rule line (12-ac-7, D-09)', () => {
  expect(ruleLines('```\n' + rule + '\n')).toEqual([{ line: 2, end: 2, text: rule }]);
  expect(ruleLines('```ts\ncode\n\n' + rule + '\nplain line\n').map((r) => r.line)).toEqual([4]);
});

it('risk:regression an unclosed tilde fence hides no later rule line (12-ac-7, D-09)', () => {
  expect(ruleLines('~~~\n' + rule + '\n').map((r) => r.line)).toEqual([2]);
  // a fence of the other kind never closes it, so both openers are read as plain lines
  expect(ruleLines('~~~\n```\n' + rule + '\n').map((r) => r.line)).toEqual([3]);
});

it('risk:regression a closed fence still hides its lines, and a longer closer still closes it (12-ac-7, D-09)', () => {
  expect(ruleLines('```\n' + rule + '\n```\n')).toEqual([]);
  expect(ruleLines('~~~\n' + rule + '\n~~~\n')).toEqual([]);
  expect(ruleLines('```\n' + rule + '\n`````\n- Always run it.\n').map((r) => r.line)).toEqual([4]);
  expect(ruleLines('````\n```\n' + rule + '\n````\n- Always run it.\n').map((r) => r.line)).toEqual([5]);
});

it('risk:regression RULE_WORD keeps its six words and matches nothing else (12-ac-7, D-09)', () => {
  for (const w of ['never', 'always', 'only', 'must', 'refuse', 'refuses', 'refused', 'stop', 'stops', 'Never', 'MUST']) expect(RULE_WORD.test(`a ${w} b`), w).toBe(true);
  for (const w of ['should', 'neverland', 'stopped', 'refusal', 'musty', 'onlyone']) expect(RULE_WORD.test(`a ${w} b`), w).toBe(false);
});
