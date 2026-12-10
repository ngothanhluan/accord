// GitHub #523 (item 2): the record of a review thread's fixed answer. One line per fixed thread under `## Thread answers` of a ticket's ledger; one grammar, one reader (`threadAnswers`) and one pure writer (`recordThreadAnswer`).
import { expect, it } from 'vitest';
import { recordThreadAnswer, THREAD_ANSWER, threadAnswerLine, threadAnswers } from '../src/index.js';

const SHA = '0123456789ab';
const ledger = (...lines: string[]): string => ['# Ledger', '', '## Thread answers', ...lines, ''].join('\n');

it('risk:parse reads a list line with its file line, another list marker too; a line that fits no part of the grammar is kept as unread with its file line', () => {
  const read = threadAnswers(
    ledger(
      `- thread #7 discussion_r101: fixed in ${SHA} on slice/T-1/2`,
      `* thread #7 issuecomment-55: fixed in ${SHA}0 on t/T-1`,
      `- thread #8 pullrequestreview-9: fixed in ${SHA} on t/T-1`,
      `- thread #7 r101: fixed in ${SHA} on t/T-1`,
      `- thread #0 discussion_r1: fixed in ${SHA} on t/T-1`,
      `- thread #7 discussion_r0: fixed in ${SHA} on t/T-1`,
      `- thread #7 discussion_r101 and more: fixed in ${SHA} on t/T-1`,
      `- thread #7 discussion_r101: fixed in ${SHA}`,
      `- thread #7 discussion_r101: fixed in abc on t/T-1`,
      `- thread #7 discussion_r101: fixed in ${SHA} on -x`,
      'a prose line',
    ),
  );
  expect(read.answers).toEqual([
    { pr: 7, ref: 'discussion_r101', sha: SHA, branch: 'slice/T-1/2', line: 4 },
    { pr: 7, ref: 'issuecomment-55', sha: SHA + '0', branch: 't/T-1', line: 5 },
    { pr: 8, ref: 'pullrequestreview-9', sha: SHA, branch: 't/T-1', line: 6 },
  ]);
  expect(read.unread.map((u) => u.line)).toEqual([7, 8, 9, 10, 11, 12, 13, 14]);
  expect(read.unread[0].text).toBe(`- thread #7 r101: fixed in ${SHA} on t/T-1`);
});

it('risk:parse cuts an unread line at 160 characters', () => {
  const long = '- ' + 'x'.repeat(300);
  expect(threadAnswers(ledger(long)).unread[0].text).toHaveLength(160);
});

it('risk:parse does not read a line inside a fence or an HTML comment, nor a second section of the same name', () => {
  const line = `- thread #7 discussion_r101: fixed in ${SHA} on t/T-1`;
  const text = ['## Thread answers', '```', line, '```', '<!--', line, '-->', `<!-- ${line} -->`, '', '## Rulings', '', '## Thread answers', line, ''].join('\n');
  const read = threadAnswers(text);
  expect(read.answers).toEqual([]);
  expect(read.unread).toEqual([]);
});

it('risk:parse reads a CRLF ledger as its LF form, and a ledger with no section as nothing', () => {
  const lf = ledger(`- thread #7 discussion_r101: fixed in ${SHA} on t/T-1`);
  expect(threadAnswers(lf.replace(/\n/g, '\r\n'))).toEqual(threadAnswers(lf));
  expect(threadAnswers('# Ledger\n\n## Tasks\n- task 1 done abc\n')).toEqual({ answers: [], unread: [] });
});

const answer = { pr: 7, ref: 'discussion_r101', sha: SHA, branch: 't/T-1' };

it('risk:data-loss recordThreadAnswer gives the skeleton with the section and the line when there is no ledger', () => {
  expect(recordThreadAnswer(undefined, answer)).toBe(`# Ledger\n\n## Tasks\n\n## Rulings\n\n## Deferred\n\n## Thread answers\n- thread #7 discussion_r101: fixed in ${SHA} on t/T-1\n`);
});

it('risk:data-loss recordThreadAnswer adds the section at the end of a ledger that has none, and keeps every other line', () => {
  const before = '# Ledger\n\n## Tasks\n- task 1 done abc1234abc12\n\n## Deferred\n- one thing\n';
  expect(recordThreadAnswer(before, answer)).toBe(`${before}\n## Thread answers\n- thread #7 discussion_r101: fixed in ${SHA} on t/T-1\n`);
});

it('risk:data-loss recordThreadAnswer adds the line as the last line of the section, before the section that follows it', () => {
  const first = `- thread #7 discussion_r100: fixed in ${SHA} on t/T-1`;
  const before = `## Thread answers\n${first}\n\n## Deferred\n- one thing\n`;
  expect(recordThreadAnswer(before, answer)).toBe(`## Thread answers\n${first}\n- thread #7 discussion_r101: fixed in ${SHA} on t/T-1\n\n## Deferred\n- one thing\n`);
  // an empty section takes the line right under its heading
  expect(recordThreadAnswer('## Thread answers\n\n## Deferred\n', answer)).toBe(`## Thread answers\n- thread #7 discussion_r101: fixed in ${SHA} on t/T-1\n\n## Deferred\n`);
});

it('risk:data-loss the same pull request, ref and commit again writes nothing; another commit for the same thread adds a second line, and the CRLF form is written as LF', () => {
  const once = recordThreadAnswer(undefined, answer) as string;
  expect(recordThreadAnswer(once, answer)).toBeUndefined();
  expect(recordThreadAnswer(once, { ...answer, branch: 'slice/T-1/2' })).toBeUndefined();
  const twice = recordThreadAnswer(once.replace(/\n/g, '\r\n'), { ...answer, sha: 'ba9876543210' }) as string;
  expect(twice).not.toContain('\r');
  expect(threadAnswers(twice).answers.map((a) => a.sha)).toEqual([SHA, 'ba9876543210']);
});

it('risk:parse threadAnswerLine output parses back through the grammar and the reader', () => {
  const line = threadAnswerLine(answer);
  expect(THREAD_ANSWER.test(line)).toBe(true);
  expect(threadAnswers(ledger(line)).answers).toEqual([{ ...answer, line: 4 }]);
});

it('risk:security a pull request, ref, sha or branch carrying a newline or option-like text is not a line of the grammar', () => {
  for (const bad of [
    `- thread #7 discussion_r101: fixed in ${SHA} on t/T-1\n- thread #8 discussion_r1: fixed in ${SHA} on t/T-1`,
    `- thread #7 discussion_r101\n: fixed in ${SHA} on t/T-1`,
    `- thread #7 discussion_r101: fixed in ${SHA} on --upload-pack=x`,
    `- thread #7 discussion_r101: fixed in ${SHA} on t/T-1 [x](y)`,
    `- thread #7 discussion_r101: fixed in ${SHA};x on t/T-1`,
  ]) {
    expect(THREAD_ANSWER.test(bad), bad).toBe(false);
  }
});
