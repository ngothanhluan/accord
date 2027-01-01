// What `accord pr review` reads from a review body and the judges' replies: the findings the body names by heading, with their labels, joined with the verdicts by number. A line that cannot be read gives no verdict,
// and no verdict never reads as a confirmation.
import { describe, expect, it } from 'vitest';
import { postable, verdictsOf } from '../src/index.js';

const HEAD = 'b'.repeat(40);
const MARK = `<!-- accord-review: round=1 head=${HEAD} -->`;
const body = (...blocks: string[]): string => [MARK, '', ...blocks].join('\n') + '\n';
const finding = (n: number, ...more: string[]): string => [`### Finding ${n}`, 'Should, lens failure-paths, src/a.ts:4', ...more, ''].join('\n');
const holds = (n: number): string => `item ${n}: code — holds — the line is there\nevidence: src/a.ts:4`;

describe('verdictsOf', () => {
  it('risk:parsing reads the judge block and the dup block of each number', () => {
    const read = verdictsOf([holds(1), 'item 1: dup — new — nothing matches', '- `item 2: bug — unclear — no test`', 'item 2: dup — already raised https://github.com/acme/app/pull/15#discussion_r1 — same place', 'item 3: style — does not hold — the file says so'].join('\n'));

    expect([...read]).toEqual([
      [1, { verdict: 'holds', dup: 'new' }],
      [2, { verdict: 'unclear', dup: 'already raised' }],
      [3, { verdict: 'does not hold' }],
    ]);
  });

  it('risk:consent of two replies for one number the more doubtful counts', () => {
    const read = verdictsOf([holds(1), 'item 1: code — does not hold — read again', holds(1), holds(2), 'item 2: code — unclear — later', 'item 3: dup — extends https://x — more', 'item 3: dup — new — nothing'].join('\n'));

    expect(read.get(1)).toEqual({ verdict: 'does not hold' });
    expect(read.get(2)).toEqual({ verdict: 'unclear' });
    expect(read.get(3)).toEqual({ dup: 'extends' });
  });

  it('risk:consent a line of another form gives no verdict', () => {
    expect([...verdictsOf(['item 1: code — probably holds — x', 'item 2 holds', 'the review of item 3: code — holds — y', 'item 4: holds'].join('\n'))]).toEqual([]);
  });
});

describe('postable', () => {
  const read = (text: string, verdicts = '') => postable(text, verdicts, HEAD);

  it('risk:parsing names each finding by its heading, with its verdicts and labels', () => {
    const text = body('- ADDRESSED: the earlier one', finding(1), finding(2, 'needs a manual check'), finding(4, `reviewed at ${HEAD.slice(0, 12)}`));
    const got = read(text, [holds(1), 'item 1: dup — new — x', 'item 4: code — unclear — y'].join('\n'));

    expect(got).toEqual({
      round: 1,
      stray: 3,
      findings: [
        { number: 1, verdict: 'holds', manual: false, dup: 'new', labelled: false },
        { number: 2, manual: true, labelled: false },
        { number: 4, verdict: 'unclear', manual: false, labelled: true },
      ],
    });
  });

  it('risk:consent a label counts only on a line of its own and with the judged commit', () => {
    const labelled = (line: string): boolean | undefined => {
      const got = read(body(finding(1, line)));
      return 'findings' in got ? got.findings[0].labelled : undefined;
    };

    expect([`reviewed at ${HEAD}`, `- reviewed at \`${HEAD.slice(0, 7)}\``, `**reviewed at ${HEAD}**`].map(labelled)).toEqual([true, true, true]);
    expect([`reviewed at ${'c'.repeat(40)}`, `reviewed at ${HEAD.slice(0, 6)}`, `this was not reviewed at ${HEAD}`, `reviewed at ${HEAD} by nobody`].map(labelled)).toEqual([false, false, false, false]);
  });

  it('risk:consent a label of one finding does not carry to the next', () => {
    const got = read(body(finding(1, `reviewed at ${HEAD}`), finding(2), '## Notes', 'needs a manual check'));

    expect('findings' in got && got.findings.map((f) => [f.labelled, f.manual])).toEqual([
      [true, false],
      [false, false],
    ]);
  });

  it('risk:parsing a body of another form is refused with the reason', () => {
    const cases: [string, string][] = [
      [finding(1), 'the body does not start with the marker: line that accord review-rounds printed'],
      ['Findings.\n' + body(finding(1)), 'the body does not start with the marker: line that accord review-rounds printed'],
      [`<!-- accord-review: round=1 -->\n${finding(1)}`, 'the body does not start with the marker: line that accord review-rounds printed'],
      [body(finding(1)).replace(HEAD, 'c'.repeat(40)), `the marker line names ${'c'.repeat(40)}, and the judged head is ${HEAD}`],
      [body(finding(1), finding(1)), 'finding 1 stands twice in the body'],
      [body(finding(1), '### Finding 2 (Must)', 'unjudged'), 'a finding is headed ### Finding <n> alone, on a line of its own'],
      [body(finding(1), '## Finding 2', 'unjudged'), 'a finding is headed ### Finding <n> alone, on a line of its own'],
      [body('x'.repeat(60_001)), 'the body holds more than 60000 characters'],
    ];

    for (const [text, problem] of cases) expect(read(text)).toEqual({ problem });
  });

  it('risk:parsing a body of CRLF lines with a byte order mark reads the same', () => {
    const got = read('\uFEFF' + body(finding(1, `reviewed at ${HEAD}`)).replace(/\n/g, '\r\n'));

    expect(got).toEqual({ round: 1, stray: 0, findings: [{ number: 1, manual: false, labelled: true }] });
  });

  const strayOf = (text: string): number | string => {
    const got = read(text);
    return 'stray' in got ? got.stray : got.problem;
  };

  it('risk:consent names the first line that stands outside every finding', () => {
    expect(strayOf(body(finding(1), finding(2)))).toBe(0);
    expect(strayOf(body('Also: the cache is never cleared.', finding(1)))).toBe(3);
    const after: [string, string[]][] = [
      ['a heading of the same level', ['### Also', 'Unjudged.']],
      ['a higher heading', ['## Notes', 'Unjudged.']],
      ['an indented heading', ['  ## Notes', 'Unjudged.']],
      ['a line that only starts with a code span', ['``` js``` is what it uses', '## Notes', 'Unjudged.']],
      ['an underlined heading', ['Notes', '---', 'Unjudged.']],
    ];
    for (const [name, lines] of after) expect(strayOf(body(finding(1), ...lines)), name).toBeGreaterThan(0);
  });

  it('risk:parsing a heading inside a code block of a finding ends no section', () => {
    for (const fence of ['```', '~~~', '````']) expect(strayOf(body(finding(1, fence + 'sh', '# install it', '## twice', fence), finding(2))), fence).toBe(0);
    expect(strayOf(body(finding(1, 'a rule', '', '---', 'more of the finding')))).toBe(0);
  });

  it('risk:consent a closing round may list what became of the earlier findings, in the shape the threads reviewer answers in', () => {
    const closing = (line: string, round = 2): number | string => strayOf(body(line, finding(1)).replace('round=1', `round=${round}`));
    const shaped = ['ADDRESSED src/a.ts:4', '- ADDRESSED `src/a.ts:4`', 'NOT ADDRESSED src/a.ts:9 — the list is still read past its end'];

    expect(shaped.map((line) => closing(line))).toEqual([0, 0, 0]);
    expect(shaped.map((line) => closing(line, 1))).toEqual([3, 3, 3]);
    const other = ['ADDRESSED: the earlier one', 'ADDRESSED src/a.ts:4 and the cache is never cleared', 'NOT ADDRESSED src/a.ts:9', 'NOT ADDRESSED — still wrong', 'addressed src/a.ts:4', '## Earlier findings'];
    expect(other.map((line) => closing(line))).toEqual(other.map(() => 3));
  });
});
