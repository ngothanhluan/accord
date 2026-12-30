// ST-LN-91 91p-ac-1 and 91p-ac-2: from PLAN_FORMAT_FROM, gate plan asks each task for its `after:` line, refuses a fenced block that is not an
// interfaces block, and refuses a task of more than TASK_LINE_CAP non-blank lines. The claim pin decides (D-15), never the plan's baseline pin.
// The plan text is read structurally: fixed fields at fixed positions, fences by their opening line, comments by their delimiters.
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { gatePlan, loadSnapshot, PLAN_FORMAT_FROM, TASK_LINE_CAP, taskLength } from '../src/index.js';
import type { GateResult } from '../src/index.js';
import { PLAN_RULES } from '../src/gate/rules.js';
import { parsePlan } from '../src/load/work.js';
import { approved } from './helpers/approve.js';
import { CONFIG, junit, laneTicket, REPORT } from '../../../test/helpers/lane.js';

// A release moves CONFIG's pin, so every case names the pin it means.
const at = (v: string): string => CONFIG.replace(/accord: "[^"]*"/, `accord: "${v}"`);
const HEAD = ['---', 'baseline: abc1234', 'plan_hash: "fnv1a64:061c24200fe9bbf9"', '---', '', '# Plan', ''];

/** One task: the three fields the older rules read, then `lines`. */
const task = (n: number, lines: string[] = [], heading = `## Task ${n}: Step ${n}`): string =>
  [heading, 'covers: @ac-1, @ac-2, D-01', 'files: src/export.ts', `verify: export#writes-csv (@ac-1) export#escapes-commas (@ac-2)`, ...lines, ''].join('\n');
const planOf = (...tasks: string[]): string => [...HEAD, ...tasks].join('\n');
/** Three tasks; task 2 carries `lines` and the others a correct `after:` line. */
const three = (two: string[], eol = '\n'): string =>
  planOf(task(1, ['after: none']), task(2, two), task(3, ['after: 1'])).replace(/\n/g, eol);

type Claim = { pin?: string; basePin?: string } | { error: string };
interface Opts {
  plan?: string;
  claim?: Claim; // the host's claim fact; absent: no fact
  config?: string;
  lane?: string;
  planPins?: { pin?: string; basePin?: string };
}
const build = ({ plan = three(['after: none']), claim, config = CONFIG, lane, planPins }: Opts = {}) => {
  const files: Record<string, string> = approved(
    {
      'accord/config.yml': config,
      'accord/tickets/T-1.md': laneTicket('T-1', lane === undefined ? {} : { lane }),
      [REPORT]: junit({ 'export#writes-csv': 'passed', 'export#escapes-commas': 'passed' }),
      'accord/tickets/T-1/plan.md': plan,
    },
    'T-1',
  );
  const snapshot = loadSnapshot({ files, tree: Object.keys(files).sort() });
  return { ...snapshot, ...(claim === undefined ? {} : { claimPins: { 'T-1': claim } }), ...(planPins === undefined ? {} : { planPins: { 'T-1': planPins } }) };
};
const check = (o: Opts = {}): GateResult => gatePlan(build(o), 'T-1');
const NEW_RULES = ['gate.task-after-missing', 'gate.task-after-unknown', 'gate.task-code-block', 'gate.task-too-long'];
const format = (r: GateResult) => r.findings.filter((f) => NEW_RULES.includes(f.rule));
const of = (r: GateResult, rule: string) => r.findings.filter((f) => f.rule === rule);
const NEW: Claim = { pin: PLAN_FORMAT_FROM };
const OLD: Claim = { pin: '0.4.0' };

describe('plan format: the after: line', () => {
  it('risk:complex-branching a task with no after: line or an unknown task fails gate plan from the cut-off (ST-LN-91 91p-ac-2)', () => {
    const plan = planOf(task(1, ['after: none']), task(2), task(3, ['after: 1, 4']));
    const r = check({ plan, claim: NEW });
    expect(r.verdict).toBe('fail');
    const missing = of(r, 'gate.task-after-missing');
    expect(missing).toHaveLength(1);
    expect(missing[0].level).toBe('error');
    expect(missing[0].file).toBe('accord/tickets/T-1/plan.md');
    expect(missing[0].reason).toContain('task 2');
    expect(missing[0].reason).toContain('after:');
    const unknown = of(r, 'gate.task-after-unknown');
    expect(unknown).toHaveLength(1);
    expect(unknown[0].reason).toContain('task 3');
    expect(unknown[0].reason).toContain('4');
    expect(unknown[0].line).toBeGreaterThan(missing[0].line as number);
    expect(of(check({ plan: three(['after: x']), claim: NEW }), 'gate.task-after-unknown')[0].reason).toContain('x');
  });

  it('risk:regression after: none holds no deferral word and reaches the task unchanged (ST-LN-91 91p-ac-2)', () => {
    const snapshot = build({ claim: NEW });
    const tasks = snapshot.work!['T-1'].plan!.tasks;
    expect(tasks[0].after).toMatchObject({ tasks: [], unread: [] });
    expect(tasks[0].after!.line).toBe(tasks[0].line + 4);
    expect(tasks[2].after).toMatchObject({ tasks: [1], unread: [] });
    const r = gatePlan(snapshot, 'T-1');
    expect(of(r, 'gate.plan-deferral')).toEqual([]);
    expect(format(r)).toEqual([]);
    expect(tasks[0].lines.some((l) => l.text === 'after: none')).toBe(true); // the line stays in the task, for accord brief
    // the two older per-task rules stay unconditional: a legacy claim still gets them
    const bare = planOf('## Task 1: Bare', 'after: none', '');
    const legacy = check({ plan: bare, claim: OLD });
    expect(of(legacy, 'gate.task-covers-missing')).toHaveLength(1);
    expect(of(legacy, 'gate.task-verify-missing')).toHaveLength(1);
  });

  // [name, lines of task 2, expected finding on task 2: 'ok' | 'missing' | the unknown tokens]
  const AFTER: [string, string[], 'ok' | 'missing' | string[]][] = [
    ['none', ['after: none'], 'ok'],
    ['one task', ['after: 1'], 'ok'],
    ['commas', ['after: 1, 3'], 'ok'],
    ['commas without spaces', ['after: 1,3'], 'ok'],
    ['spaces', ['after: 1 3'], 'ok'],
    ['mixed separators and a trailing comma', ['after: 1 , 3 ,'], 'ok'],
    ['list marker -', ['- after: 1,3'], 'ok'],
    ['list marker *', ['* after: none'], 'ok'],
    ['indented', ['  after: 1'], 'ok'],
    ['self reference is left to the wave builder', ['after: 2'], 'ok'],
    ['first line wins', ['after: 1', 'after: 9'], 'ok'],
    ['a comment above the line', ['<!-- after: 9 -->', 'after: 1'], 'ok'],
    ['no line', [], 'missing'],
    ['no value', ['after:'], 'missing'],
    ['blanks only', ['after:    '], 'missing'],
    ['only separators', ['after: ,'], 'missing'],
    ['capital A', ['After: 1'], 'missing'],
    ['another word', ['afterwards: 1'], 'missing'],
    ['space before the colon', ['after : 1'], 'missing'],
    ['only in a comment', ['<!-- after: 1 -->'], 'missing'],
    // A comment is text: `accord brief` prints it to the executor, so the format rules read it as written (WR-01).
    ['a multi-line comment holding the line', ['<!--', 'after: 1', '-->'], 'ok'],
    ['a comment on the same line is part of the value', ['after: 1 <!-- 9 -->'], ['-->', '9', '<!--']],
    ['a comment that is the value', ['after: <!-- 1 -->'], ['-->', '<!--']],
    ['an unclosed comment in inline code above the line', ['Strip the `<!--` marks first.', 'after: 1'], 'ok'],
    ['an unclosed comment above the line', ['<!-- the writer', 'after: 1'], 'ok'],
    ['quoted', ['> after: 1'], 'missing'],
    ['only in a fenced block', ['```interfaces', 'after: 1', '```'], 'missing'],
    ['a task number the plan lacks', ['after: 4'], ['4']],
    ['one of two lacking', ['after: 1, 4, 5'], ['4', '5']],
    ['a repeated unknown is named once', ['after: 4, 4'], ['4']],
    ['a word', ['after: x'], ['x']],
    ['a leading zero', ['after: 01'], ['01']],
    ['zero', ['after: 0'], ['0']],
    ['negative', ['after: -1'], ['-1']],
    ['the word task', ['after: task 1'], ['task']],
    ['a trailing full stop', ['after: 1.'], ['1.']],
    ['a semicolon', ['after: 1;3'], ['1;3']],
    ['a hash', ['after: #1'], ['#1']],
    ['none beside a task', ['after: none, 1'], ['none']],
    ['None is not none', ['after: None'], ['None']],
    ['a number too large to be exact', ['after: 99999999999999999999'], ['99999999999999999999']],
  ];
  it.each(AFTER)('risk:complex-branching corpus: after: %s (ST-LN-91 91p-ac-2)', (_name, lines, expected) => {
    for (const eol of ['\n', '\r\n']) {
      const r = check({ plan: three(lines, eol), claim: NEW });
      const missing = of(r, 'gate.task-after-missing');
      const unknown = of(r, 'gate.task-after-unknown');
      if (expected === 'ok') {
        expect(missing).toEqual([]);
        expect(unknown).toEqual([]);
      } else if (expected === 'missing') {
        expect(missing.map((f) => f.reason)).toEqual([expect.stringContaining('task 2 ')]);
        expect(unknown).toEqual([]);
      } else {
        expect(missing).toEqual([]);
        expect(unknown).toHaveLength(expected.length);
        for (const [i, token] of expected.entries()) {
          expect(unknown[i].reason).toContain('task 2 ');
          expect(unknown[i].reason).toContain(`names ${token},`);
        }
      }
    }
  });

  it('risk:complex-branching a byte order mark and CRLF do not hide the after: line (ST-LN-91 91p-ac-2)', () => {
    const bom = '﻿' + three(['after: 1'], '\r\n');
    expect(format(check({ plan: bom, claim: NEW }))).toEqual([]);
    expect(of(check({ plan: '﻿' + three([], '\r\n'), claim: NEW }), 'gate.task-after-missing')).toHaveLength(1);
  });

  it('risk:complex-branching task heading variants are read as the older rules read them (ST-LN-91 91p-ac-2)', () => {
    // `## Task 2 : x` is task 2; `## Task 02: x` and `### Task 2: x` are not task headings.
    const spaced = planOf(task(1, ['after: none']), task(2, [], '## Task 2 : Step two'), task(3, ['after: 2']));
    const r = check({ plan: spaced, claim: NEW });
    expect(of(r, 'gate.task-after-missing').map((f) => f.reason)).toEqual([expect.stringContaining('task 2 ')]);
    expect(of(r, 'gate.task-after-unknown')).toEqual([]);
    const zero = planOf(task(1, ['after: none']), task(2, ['after: 1'], '## Task 02: Step two'));
    const rz = check({ plan: zero, claim: NEW });
    expect(rz.findings.some((f) => f.rule === 'gate.task-after-missing')).toBe(false); // task 02 is not a task, so it has no line to ask
    const sub = planOf(task(1, ['after: none', '### Task 2: not a heading']));
    expect(format(check({ plan: sub, claim: NEW }))).toEqual([]);
    const tight = planOf(task(1, ['after: none']), task(2, [], '## Task 2:Step two'));
    expect(of(check({ plan: tight, claim: NEW }), 'gate.task-after-missing')).toHaveLength(1);
    const dup = planOf(task(1, ['after: none']), task(1, []), task(2, ['after: 1']));
    expect(format(check({ plan: dup, claim: NEW }))).toEqual([]); // the duplicate task 1 is dropped by the parser, which reports it
  });
});

const BLOCK = (rule: string, r: GateResult) => of(r, rule);
describe('plan format: fenced blocks', () => {
  // ST-LN-91 g2 round 3, the owner's decision (2026-11-14): a task holds an interfaces block in one form only, a line that is exactly ```interfaces at column 0
  // closed by the first following line that is exactly ``` at column 0. Every other fence-like line (after spaces, tabs, > and list markers, a run of three
  // backticks or tildes) is refused at its own line, an unclosed interfaces block at its opening line.
  // [name, lines of task 2 (after the after: line), the indexes into those lines of every refused line, text the first refusal holds]
  const FENCES: [string, string[], number[], string[]][] = [
    // The one accepted form.
    ['interfaces', ['```interfaces', 'export function f(): void', '```'], [], []],
    ['interfaces with trailing spaces and tabs', ['```interfaces  \t', 'export function f(): void', '``` \t'], [], []],
    ['interfaces holding list items and quotes', ['```interfaces', '- item', '1. x', '> y', '```'], [], []],
    ['two interfaces blocks', ['```interfaces', 'a', '```', 'then', '```interfaces', 'b', '```'], [], []],
    ['interfaces with a blank line inside', ['```interfaces', 'a', '', 'b', '```'], [], []],
    // Any other info string, character or run length.
    ['ts', ['```ts', 'const a = 1;', '```'], [0, 2], ['task 2', '(ts)']],
    ['no info', ['```', 'x', '```'], [0, 2], ['task 2']],
    ['tilde with text', ['~~~ text', 'x', '~~~'], [0, 2], ['(text)']],
    ['interfaces with a language', ['```interfaces ts', 'export function f(): void', '```'], [0, 2], ['(interfaces ts)']],
    ['interfaces with a tab', ['```interfaces\tts', 'x', '```'], [0, 2], []],
    ['interfaces in tildes', ['~~~interfaces', 'x', '~~~'], [0, 2], ['(interfaces)']],
    ['interfaces in four backticks', ['````interfaces', 'x', '````'], [0, 2], ['(interfaces)']],
    ['a longer fence around an inner fence', ['````interfaces', '```ts', 'x', '```', '````'], [0, 1, 3, 4], []],
    ['capital I', ['```Interfaces', 'x', '```'], [0, 2], ['(Interfaces)']],
    ['a word that merely starts with interfaces', ['```interfaces-ts', 'x', '```'], [0, 2], ['(interfaces-ts)']],
    ['an attribute', ['```{.interfaces}', 'x', '```'], [0, 2], []],
    ['info after a space', ['``` interfaces', 'x', '```'], [0, 2], ['(interfaces)']],
    ['info after a space is not the first word', ['``` ts interfaces', 'x', '```'], [0, 2], ['(ts interfaces)']],
    ['a backtick in the info string', ['```ts`x`', 'text'], [0], []],
    ['four backticks', ['````ts', 'x', '````'], [0, 2], ['(ts)']],
    // Indented by any amount.
    ['an interfaces block indented one space', [' ```interfaces', 'x', ' ```'], [0, 2], ['(interfaces)']],
    ['an indented interfaces block with flush-left lines', ['  ```interfaces', 'export function csv(): string', '  ```'], [0, 2], []],
    ['an interfaces block indented by a tab', ['\t```interfaces', 'x', '\t```'], [0, 2], []],
    ['indented fence', ['  ```ts', '  x', '  ```'], [0, 2], ['(ts)']],
    ['a flush interfaces block closed by an indented fence, unclosed', ['```interfaces', 'x', '  ```'], [0, 2], ['no line closes']],
    // After a list marker, with or without a space after it, and on its own line.
    ['a list item holding a fence', ['- step', '  ```sh', '  npm test', '  ```'], [1, 3], ['(sh)']],
    ['an interfaces block on a list marker line', ['- ```interfaces', '  export function csv(): string', '  ```'], [0, 2], ['(interfaces)']],
    ['an interfaces block on a star marker line', ['* ```interfaces', '  x', '  ```'], [0, 2], []],
    ['an interfaces block on a plus marker line', ['+ ```interfaces', '  x', '  ```'], [0, 2], []],
    ['an interfaces block on an ordered marker line', ['1. ```interfaces', '   export function csv(): string', '   ```'], [0, 2], []],
    ['an interfaces block on a parenthesis marker line', ['1) ```interfaces ts', '   export function csv(): string', '   ```'], [0, 2], []],
    ['an interfaces block on a ten marker line', ['10. ```interfaces', '    x', '    ```'], [0, 2], []],
    ['an interfaces block on a tab marker line', ['-\t```interfaces', '\texport function csv(): string', '\t```'], [0, 2], []],
    ['an interfaces block on a nested marker line', ['- step', '  - ```interfaces', '    export function csv(): string', '    ```'], [1, 3], []],
    ['a fence on a dash with no space', ['-```ts', 'x', '-```'], [0, 2], ['(ts)']],
    ['a fence on a star with no space', ['*```ts', 'x'], [0], []],
    ['a fence on an ordered marker with no space', ['1.```ts', 'x', '2)~~~'], [0, 2], []],
    ['a bare dash marker, then an interfaces block under it, then ts', ['', '-', '  ```interfaces', '  export function csv(): string', '', '```ts', 'writer.csv = true;', '```'], [2, 5, 7], []],
    ['a bare ordered marker, then an interfaces block under it, then ts', ['', '1.', '   ```interfaces', '   export function csv(): string', '', '```ts', 'writer.csv = true;', '```'], [2, 5, 7], []],
    ['a ts block on a list marker line', ['- ```ts', '  writer.csv = true;', '  ```'], [0, 2], ['(ts)']],
    ['a ts block on an ordered marker line', ['1. ```ts', '   writer.csv = true;', '   ```'], [0, 2], ['(ts)']],
    ['a block on a list marker line closed flush left', ['- ```ts', '  x();', '```'], [0, 2], ['task 2']],
    ['an interfaces block on a list marker line closed flush left', ['- ```interfaces', '  export function csv(): string', '```'], [0, 2], ['task 2']],
    ['an unclosed interfaces block on a list marker line, then a ts block', ['- ```interfaces', '  export function csv(): string', '', 'Then the writer:', '', '```ts', 'writer.csv = true;', '```'], [0, 5, 7], []],
    ['an unclosed interfaces block on an ordered marker line, then a sh block', ['1. ```interfaces', '   export function csv(): string', 'Then the writer:', '```sh', 'npm test', '```'], [0, 3, 5], []],
    ['an unclosed interfaces block in tildes on a marker line, then a ts block', ['- ~~~interfaces', '  export function csv(): string', 'Then:', '```ts', 'x', '```'], [0, 3, 5], []],
    ['an unclosed interfaces block on a nested marker line, then a ts block', ['- step', '  - ```interfaces', '    export function csv(): string', '  then', '```ts', 'x', '```'], [1, 4, 6], []],
    ['an unclosed interfaces block indented under a list item, then a ts block', ['- Interfaces:', '  ```interfaces', '  export function csv(): string', '', 'Then the writer:', '', '```ts', 'writer.csv = true;', '```'], [1, 6, 8], []],
    ['an unclosed interfaces block indented under an ordered item, then a ts block', ['1. Interfaces:', '', '   ```interfaces', '   export function csv(): string', 'Then:', '```ts', 'x', '```'], [2, 5, 7], []],
    ['a ts block that opens on the line that ends the list item', ['- ```interfaces', '  export function csv(): string', '```ts', 'x', '```'], [0, 2, 4], []],
    ['an interfaces block on a marker line, unclosed to the end of the task', ['- ```interfaces', '  export function csv(): string', '', '    deeper: string', '  more'], [0], []],
    ['an interfaces block indented under a list item, unclosed to the end of the task', ['- Interfaces:', '  ```interfaces', '  export function csv(): string'], [1], []],
    ['an interfaces block indented under a list item, closed at the same indent, then prose', ['- Interfaces:', '  ```interfaces', '  export function csv(): string', '  ```', 'Then the writer.'], [1, 3], []],
    ['an interfaces block indented under a list item, closed flush left', ['- Interfaces:', '  ```interfaces', '  export function csv(): string', '```'], [1, 3], []],
    ['an indented interfaces block after a list item', ['- step', '  ```interfaces', 'export function csv(): string', '  ```'], [1, 3], []],
    // The round-3 bypasses (CR-01, CR-02, CR-03): every fence-like line is refused, so no reading of the list or the indent can hide the ts block.
    ['CR-01: a long interfaces line after a list, re-read as an opening', ['- a step', '', 'Then:', '', '  ```interfaces', '````interfaces', 'export function csv(): string', '  ```', '```ts', 'writer.csv = true;', '````'], [4, 5, 7, 8, 10], []],
    ['CR-01: a tilde interfaces line inside a list item', ['- Interfaces:', '', '    ```interfaces', '  ~~~interfaces', '  export function csv(): string', '    ```', '  ```ts', '  writer.csv = true;', '  ```'], [2, 3, 5, 6, 8], []],
    ['CR-03: an interfaces line indented four spaces, then ts', ['', '    ```interfaces', '```ts', 'writer.csv = true;', '```'], [1, 2, 4], []],
    ['CR-03: an interfaces line indented by a tab, then ts', ['', '\t```interfaces', '```ts', 'writer.csv = true;', '```'], [1, 2, 4], []],
    ['CR-03: an interfaces line indented four spaces after a paragraph, then ts', ['Then:', '    ```interfaces', '```ts', 'writer.csv = true;', '```'], [1, 2, 4], []],
    // In a block quote.
    ['a block in a blockquote', ['> ```ts', '> x', '> ```'], [0, 2], ['(ts)', 'blockquote']],
    ['an interfaces block in a blockquote', ['> ```interfaces', '> export function csv(): string', '> ```'], [0, 2], ['(interfaces)', 'blockquote']],
    ['an interfaces block in a blockquote without a space after the marker', ['>```interfaces', '>x', '>```'], [0, 2], ['blockquote']],
    ['a block in a list item inside a blockquote', ['> - ```ts', '>   x', '>   ```'], [0, 2], ['(ts)', 'blockquote']],
    ['a block in two quote levels', ['> > ~~~ts', '> > x', '> > ~~~'], [0, 2], ['blockquote']],
    // Inside the accepted block: every fence-like line is refused, and the block still ends at its first exact closing line.
    ['a ts fence inside an interfaces block', ['```interfaces', '```ts', 'x', '```', 'after the block'], [1], ['(ts)', 'inside the interfaces block opened at line']],
    ['an indented fence inside an interfaces block', ['```interfaces', '  ```ts', 'x', '  ```', '```'], [1, 3], ['inside the interfaces block']],
    ['a tilde run inside an interfaces block', ['```interfaces', '~~~', '```'], [1], []],
    ['a four-backtick run inside an interfaces block', ['```interfaces', '````', '```'], [1], []],
    ['a quoted fence inside an interfaces block', ['```interfaces', '> ```', '```'], [1], ['blockquote']],
    ['an interfaces line inside an interfaces block', ['```interfaces', '```interfaces', '```'], [1], []],
    ['a fence on a list marker inside an interfaces block', ['```interfaces', '- ```ts', '```'], [1], []],
    ['a closing line with text after it does not close', ['```interfaces', 'x', '``` x'], [0, 2], ['no line closes']],
    // An unclosed interfaces block is refused at its opening line.
    ['an unclosed interfaces block', ['```interfaces', 'x'], [0], ['no line closes']],
    ['unterminated', ['```ts', 'x'], [0], ['(ts)']],
    ['two blocks', ['```ts', 'x', '```', 'then', '```sh', 'y', '```'], [0, 2, 4, 6], []],
    ['an interfaces block and a ts block', ['```interfaces', 'x', '```', '```ts', 'y', '```'], [3, 5], ['(ts)']],
    ['a stray closing line after an interfaces block', ['```interfaces', 'x', '```', '```'], [3], []],
    // A comment hides nothing from the executor, so it hides nothing from the rule (WR-01).
    ['inside an HTML comment', ['<!--', '```ts', 'x', '```', '-->'], [1, 3], ['(ts)']],
    ['after an unclosed comment in inline code', ['Strip the `<!--` marks first.', '```ts', 'x', '```'], [1, 3], ['(ts)']],
    ['after an unclosed comment', ['<!-- the writer', '```ts', 'x', '```'], [1, 3], ['(ts)']],
    ['inside a one-line comment', ['<!-- ```ts -->'], [], []],
    ['an HTML comment inside an interfaces block does not hide its end', ['```interfaces', '<!-- x', '```', '```ts', 'y', '```'], [3, 5], ['(ts)']],
    // Not fence-like.
    ['a list marker line that is prose with inline code', ['- use ```ts``` here', '- and ``` too'], [], []],
    ['only two backticks', ['``ts', 'x', '``'], [], []],
    ['a run of three that is not at the start', ['Write `interfaces` blocks as ```interfaces', 'and ~~~ is a fence too'], [], []],
  ];
  it.each(FENCES)('risk:complex-branching corpus: a task holding %s (ST-LN-91 91p-ac-1)', (_name, lines, refused, texts) => {
    const base = three(['after: 1', ...lines]).split('\n').indexOf('after: 1') + 1;
    for (const eol of ['\n', '\r\n']) {
      const r = check({ plan: three(['after: 1', ...lines], eol), claim: NEW });
      const found = BLOCK('gate.task-code-block', r);
      expect(found.map((f) => f.line)).toEqual(refused.map((i) => base + 1 + i));
      for (const f of found) {
        expect(f.level).toBe('error');
        expect(f.file).toBe('accord/tickets/T-1/plan.md');
        expect(f.reason).toContain(`task 2 `);
        expect(f.reason).toContain(`line ${f.line}`);
        expect(f.reason).toContain('exactly ```interfaces at column 0');
      }
      for (const t of texts) expect(found[0].reason).toContain(t);
      if (refused.length > 0) expect(r.verdict).toBe('fail');
      else expect(format(r)).toEqual([]);
    }
  });

  it('risk:complex-branching each refusal says which kind of line it names (ST-LN-91 91p-ac-1)', () => {
    const reasons = (lines: string[]) => BLOCK('gate.task-code-block', check({ plan: three(['after: 1', ...lines]), claim: NEW })).map((f) => f.reason.split(';')[0]);
    const at = (lines: string[], i: number) => three(['after: 1', ...lines]).split('\n').indexOf('after: 1') + 2 + i;
    const stray = ['  ```ts', 'x'];
    expect(reasons(stray)).toEqual([`task 2 holds a fence line at line ${at(stray, 0)} (ts)`]);
    const quoted = ['> ~~~'];
    expect(reasons(quoted)).toEqual([`task 2 holds a fence line at line ${at(quoted, 0)} in a blockquote`]);
    const inside = ['```interfaces', '~~~sh', '```'];
    expect(reasons(inside)).toEqual([`task 2 holds a fence line at line ${at(inside, 1)} (sh) inside the interfaces block opened at line ${at(inside, 0)}`]);
    const open = ['```interfaces', 'x'];
    expect(reasons(open)).toEqual([`task 2 opens an interfaces block at line ${at(open, 0)} that no line closes`]);
  });

  // ST-LN-91 g2 round 2 WR-01: the block that follows a list item's fence is named at its own opening line, whichever way the fence was opened.
  it.each([
    ['a marker line', ['- ```interfaces', '  export function csv(): string', '', 'Then the writer:', '', '```ts', 'writer.csv = true;', '```']],
    ['an indented line', ['- Interfaces:', '  ```interfaces', '  export function csv(): string', '', 'Then the writer:', '', '```ts', 'writer.csv = true;', '```']],
  ])('risk:complex-branching the ts block after an interfaces block opened on %s is named at its own line (ST-LN-91 91p-ac-1)', (_name, lines) => {
    const plan = three(['after: 1', ...lines]);
    const found = of(check({ plan, claim: NEW }), 'gate.task-code-block');
    expect(found.map((f) => f.line)).toContain(plan.split('\n').indexOf('```ts') + 1);
    expect(check({ plan, claim: NEW }).verdict).toBe('fail');
    expect(format(check({ plan, claim: OLD }))).toEqual([]);
  });

  // ST-LN-91 g2 round 2 IN-02: a quoted fence line hides nothing, so the after: line below a quoted block is still read.
  it.each([
    ['backticks', ['> ```ts', '> x', '> ```']],
    ['tildes', ['> ~~~ts', '> x', '> ~~~']],
    ['two quote levels', ['> > ```ts', '> > x', '> > ```']],
  ])('risk:complex-branching a closed blockquote block in %s does not hold the after: line below it open (ST-LN-91 91p-ac-1)', (_name, quoted) => {
    const r = check({ plan: three([...quoted, 'after: 1']), claim: NEW });
    expect(format(r).map((f) => f.rule)).toEqual(['gate.task-code-block', 'gate.task-code-block']);
  });

  // The owner's decision, Ruling: only the accepted interfaces block hides lines from the after: readers; a refused fence line hides nothing.
  it('risk:complex-branching the after: readers skip the lines of an accepted interfaces block and of nothing else (ST-LN-91 91p-ac-2)', () => {
    // Task 2 is the last task, so a block it leaves open swallows no heading of the plan-level reading.
    const last = (lines: string[]): string => planOf(task(1, ['after: none']), task(2, lines));
    const task2 = (lines: string[]) => build({ plan: last(lines), claim: NEW }).work!['T-1'].plan!.tasks[1];
    // Inside an accepted block: not read, so the after: line below it is the task's.
    expect(task2(['```interfaces', 'after: 9', '```', 'after: 1']).after).toMatchObject({ tasks: [1], unread: [] });
    expect(task2(['```interfaces', 'after: 9', '```']).after).toBeUndefined();
    // Inside an unclosed interfaces block, or between two refused fence lines: read.
    expect(task2(['```interfaces', 'after: 1']).after).toMatchObject({ tasks: [1] });
    expect(task2(['```ts', 'after: 1', '```']).after).toMatchObject({ tasks: [1] });
    expect(task2(['- ```interfaces', '  after: 1', '  ```']).after).toMatchObject({ tasks: [1] });
    expect(task2(['  ```interfaces', 'after: 1', '  ```']).after).toMatchObject({ tasks: [1] });
    // The skipped-line hint follows the same reading.
    const missing = (lines: string[]) => of(check({ plan: last(lines), claim: NEW }), 'gate.task-after-missing')[0].reason;
    expect(missing(['```interfaces', 'After: 1', '```'])).not.toContain('starts with');
    expect(missing(['  ```interfaces', 'After: 1', '  ```'])).toContain('starts with "After:"');
    expect(missing(['```interfaces', 'After: 1'])).toContain('starts with "After:"');
  });
});

/** A task-2 body that holds exactly `n` non-blank lines under its heading: the three field lines, the after: line, and filler. */
const filler = (count: number, prefix = 'Step'): string[] => Array.from({ length: count }, (_, i) => `${prefix} ${i + 1}.`);
const withLength = (n: number): string[] => ['after: 1', ...filler(n - 4)];

describe('plan format: the task cap', () => {
  it('risk:complex-branching a task longer than the cap fails gate plan with its length (ST-LN-91 91p-ac-1)', () => {
    expect(TASK_LINE_CAP).toBe(120);
    for (const eol of ['\n', '\r\n']) {
      expect(of(check({ plan: three(withLength(TASK_LINE_CAP), eol), claim: NEW }), 'gate.task-too-long')).toEqual([]);
      const r = check({ plan: three(withLength(TASK_LINE_CAP + 1), eol), claim: NEW });
      expect(r.verdict).toBe('fail');
      const f = of(r, 'gate.task-too-long');
      expect(f).toHaveLength(1);
      expect(f[0].level).toBe('error');
      expect(f[0].reason).toContain('task 2');
      expect(f[0].reason).toContain('121');
      expect(f[0].reason).toContain('120');
      expect(f[0].file).toBe('accord/tickets/T-1/plan.md');
    }
  });

  const snapshotTask = (lines: string[], n = 2) => build({ plan: three(lines), claim: NEW }).work!['T-1'].plan!.tasks[n - 1];
  // [name, lines of task 2 after the after: line, extra non-blank lines they add to the 4 above]
  const COUNT: [string, string[], number][] = [
    ['plain lines', filler(3), 3],
    ['blank lines are not counted', ['', filler(1)[0], '', '', '   ', filler(1, 'B')[0]], 2],
    ['a comment line is counted', ['<!-- note -->', 'text'], 2],
    ['a multi-line comment is counted', ['<!--', 'a', 'b', '-->', 'text'], 5],
    ['an unclosed comment in inline code counts the lines after it', ['Strip the `<!--` marks first.', 'a', 'b'], 3],
    ['an unclosed comment counts the lines after it', ['<!-- the writer', 'a', 'b'], 3],
    ['text beside a comment is counted', ['text <!-- c -->', '<!-- c --> more'], 2],
    ['fenced lines are counted', ['```ts', 'a', '', 'b', '```'], 4],
    ['an interfaces block is counted', ['```interfaces', 'a', 'b', '```'], 4],
    ['a comment inside a fence is code and is counted', ['```interfaces', '<!-- a', 'b -->', '```'], 4],
    ['sub-headings are counted', ['### Notes', 'text'], 2],
    ['a list is counted line by line', ['- a', '- b', '  continued'], 3],
  ];
  it.each(COUNT)('risk:complex-branching corpus: taskLength counts %s (ST-LN-91 91p-ac-1)', (_name, lines, extra) => {
    expect(taskLength(snapshotTask(['after: 1', ...lines]))).toBe(4 + extra);
  });

  it('risk:complex-branching the heading and the next task are not part of a task length (ST-LN-91 91p-ac-1)', () => {
    expect(taskLength(snapshotTask(['after: 1']))).toBe(4);
    expect(taskLength(snapshotTask(['after: 1'], 3))).toBe(4);
  });

  it('risk:complex-branching 120 lines pass and 121 fail whichever way the lines are written (ST-LN-91 91p-ac-1)', () => {
    const shapes: [string, (n: number) => string[]][] = [
      ['plain', (n) => withLength(n)],
      ['blanks between', (n) => ['after: 1', ...filler(n - 4).flatMap((l) => [l, ''])]],
      ['comments between', (n) => ['after: 1', ...Array.from({ length: n - 4 }, (_, i) => (i % 2 === 0 ? `Step ${i}.` : '<!-- c -->'))]],
      ['inside an interfaces block', (n) => ['after: 1', '```interfaces', ...filler(n - 6), '```']],
    ];
    for (const [name, shape] of shapes) {
      expect(taskLength(snapshotTask(shape(120))), name).toBe(120);
      expect(of(check({ plan: three(shape(120)), claim: NEW }), 'gate.task-too-long'), name).toEqual([]);
      expect(taskLength(snapshotTask(shape(121))), name).toBe(121);
      expect(of(check({ plan: three(shape(121)), claim: NEW }), 'gate.task-too-long'), name).toHaveLength(1);
    }
  });
});

describe('plan format: the cut-off', () => {
  // A plan that breaks all four rules in task 2.
  const BROKEN = planOf(task(1, ['after: none']), task(2, ['```ts', 'x', '```', ...filler(130)]), task(3, ['after: 7']));
  const rules = (r: GateResult): string[] => [...new Set(format(r).map((f) => f.rule))].sort();
  const ALL = [...NEW_RULES].sort();

  it('risk:complex-branching the format rules keep the older answer for a ticket claimed under 0.4.0 (ST-LN-91 91p-ac-1)', () => {
    expect(rules(check({ plan: BROKEN, claim: NEW }))).toEqual(ALL);
    expect(rules(check({ plan: BROKEN, claim: OLD }))).toEqual([]);
    // a plan written and baselined after the upgrade, on a ticket claimed before it (D-15)
    expect(rules(check({ plan: BROKEN, claim: OLD, planPins: { pin: PLAN_FORMAT_FROM }, config: at(PLAN_FORMAT_FROM) }))).toEqual([]);
    expect(rules(check({ plan: BROKEN, claim: OLD, planPins: { pin: PLAN_FORMAT_FROM, basePin: PLAN_FORMAT_FROM } }))).toEqual([]);
    // the claim pin at the cut-off with a plan baselined under 0.4.0 gets all of them
    expect(rules(check({ plan: BROKEN, claim: NEW, planPins: { pin: '0.4.0' } }))).toEqual(ALL);
    // a pin above the cut-off is not below it
    expect(rules(check({ plan: BROKEN, claim: { pin: '0.5.0' } }))).toEqual(ALL);
  });

  it('risk:security a lowered, non-plain or unreadable claim pin applies the format rules (ST-LN-91 91p-ac-1, T-03-12)', () => {
    const ALL_BAD: [string, Opts][] = [
      ['claim 0.4.0 with a base pin at the cut-off', { claim: { pin: '0.4.0', basePin: PLAN_FORMAT_FROM } }],
      ['claim pin main', { claim: { pin: 'main' } }],
      ['claim pin with a suffix', { claim: { pin: '0.4.0-rc.1' } }],
      ['claim pin with a prefix', { claim: { pin: 'v0.4.0' } }],
      ['claim pin empty', { claim: { pin: '' } }],
      ['claim fact without a pin', { claim: {} }],
      ['claim fact with an error', { claim: { error: 'git: bad object' } }],
      ['no claim fact, working-tree pin at the cut-off', { config: at(PLAN_FORMAT_FROM) }],
      ['no claim fact, working-tree pin above the cut-off', { config: at('0.9.9') }],
    ];
    for (const [name, o] of ALL_BAD) expect(rules(check({ plan: BROKEN, ...o })), name).toEqual(ALL);
    const KEPT: [string, Opts][] = [
      ['claim 0.4.0, base pin 0.4.0', { claim: { pin: '0.4.0', basePin: '0.4.0' } }],
      ['claim 0.3.9, base pin 0.3.0', { claim: { pin: '0.3.9', basePin: '0.3.0' } }],
      ['no claim fact, working-tree pin 0.4.0', { config: at('0.4.0') }],
    ];
    for (const [name, o] of KEPT) expect(rules(check({ plan: BROKEN, ...o })), name).toEqual([]);
  });

  it('risk:regression a ticket claimed under 0.4.0 gets exactly the findings the older gate gave (ST-LN-91 91p-ac-1)', () => {
    const old = check({ plan: BROKEN, claim: OLD });
    const fresh = check({ plan: BROKEN, claim: NEW });
    expect(fresh.findings.filter((f) => !NEW_RULES.includes(f.rule))).toEqual(old.findings);
    expect(old.findings.map((f) => f.rule)).not.toEqual(expect.arrayContaining(NEW_RULES));
    // the four rows sit after gate.task-verify-missing and before gate.task-file-unknown
    const ids = PLAN_RULES.map((r) => r.id);
    const at4 = ids.indexOf('gate.task-verify-missing');
    expect(ids.slice(at4 + 1, at4 + 5)).toEqual(NEW_RULES);
    expect(ids[at4 + 5]).toBe('gate.task-file-unknown');
  });

  it('risk:complex-branching lane S gets none of the format rules and lanes L and P get them as lane M does (ST-LN-91 91p-ac-1, D-18)', () => {
    expect(rules(check({ plan: BROKEN, claim: NEW, lane: 'S' }))).toEqual([]);
    for (const lane of ['M', 'L', 'P']) expect(rules(check({ plan: BROKEN, claim: NEW, lane })), lane).toEqual(ALL);
  });

  it('risk:regression a ticket with no lane or no plan gets none of the format rules (ST-LN-91 91p-ac-1)', () => {
    const files = { 'accord/config.yml': CONFIG, 'accord/tickets/T-1.md': laneTicket('T-1').replace(/^lane: M\n/m, ''), 'accord/tickets/T-1/plan.md': BROKEN };
    const r = gatePlan({ ...loadSnapshot({ files, tree: Object.keys(files).sort() }), claimPins: { 'T-1': NEW } }, 'T-1');
    expect(format(r)).toEqual([]);
  });
});

describe('plan format: a line starting after: is read for deferral words as before (ST-LN-91 CR-01)', () => {
  // The deferral rule reads an `after:` line as free text, as origin/main b057d135 did for every claim pin: a prose line that starts with `after:`
  // never escapes it, and a second `after:` line (the format reader keeps only the first) hides nothing.
  const DEFER: [string, string[], string][] = [
    ['a full stop after the word', ['after: none', 'after: the parser lands, wire it later.'], 'later'],
    ['the words for now', ['after: none', 'after: the writer lands we keep the flag for now'], 'for now'],
    ['the only after: line', ['after: none for now'], 'for now'],
    ['a second after: line', ['after: 1', 'after: the parser lands, wire it later.'], 'later'],
    ['a capital After: line', ['after: none', 'After: the parser lands, wire it later.'], 'later'],
    ['a list marker', ['after: none', '- after: wire it later.'], 'later'],
    ['TBD with a comma', ['after: none', 'after: TBD, once the parser lands'], 'TBD'],
  ];
  it.each(DEFER)('risk:regression corpus: %s is a deferral at every claim pin (ST-LN-91 mig-ac-1, CR-01)', (_name, lines, word) => {
    for (const claim of [OLD, NEW, { pin: '0.4.0', basePin: '0.4.0' }]) {
      const found = of(check({ plan: three(lines), claim }), 'gate.plan-deferral');
      expect(found.map((f) => f.reason), JSON.stringify(claim)).toEqual([`task 2 defers work: "${word}"`]);
    }
  });

  it('risk:regression an after: line with a task number holds no deferral word (ST-LN-91 91p-ac-2)', () => {
    for (const lines of [['after: none'], ['after: 1, 3'], ['after: 1 2'], ['- after: 1']]) expect(of(check({ plan: three(lines), claim: NEW }), 'gate.plan-deferral')).toEqual([]);
  });
});

describe('plan format: the rules read the text accord brief prints (ST-LN-91 WR-01, WR-02)', () => {
  const task2 = (lines: string[]) => build({ plan: three(lines), claim: NEW }).work!['T-1'].plan!.tasks[1];
  const nonBlank = (lines: string[]): number => task2(lines).lines.filter((l) => l.text.trim() !== '').length;

  it('risk:regression taskLength is the count of non-blank lines the executor receives, whatever comments the task holds (WR-01)', () => {
    const SHAPES: [string, string[]][] = [
      ['an unclosed comment in inline code', ['after: 1', 'Strip the `<!--` marks first.', ...filler(130)]],
      ['an unclosed comment', ['after: 1', '<!-- the writer', ...filler(130)]],
      ['a comment holding a fence', ['after: 1', '<!--', '```ts', 'x', '```', '-->', ...filler(120)]],
      ['a comment holding a long run', ['after: 1', '<!--', ...filler(125), '-->']],
      ['a closed comment', ['after: 1', '<!-- note -->', ...filler(3)]],
      ['a comment inside an interfaces block', ['after: 1', '```interfaces', '<!-- a', 'b -->', '```']],
    ];
    for (const [name, lines] of SHAPES) expect(taskLength(task2(lines)), name).toBe(nonBlank(lines));
    // The two probes of the review: 130 lines after the inline mark are 130 lines, and a fence in a comment is a fence.
    expect(of(check({ plan: three(SHAPES[0][1]), claim: NEW }), 'gate.task-too-long')).toHaveLength(1);
    expect(of(check({ plan: three(SHAPES[2][1]), claim: NEW }), 'gate.task-code-block')).toHaveLength(2);
  });

  it('risk:regression an unclosed comment mark does not hide the after: line below it (WR-01)', () => {
    expect(of(check({ plan: three(['Strip the `<!--` marks first.', 'after: 1']), claim: NEW }), 'gate.task-after-missing')).toEqual([]);
    expect(task2(['Strip the `<!--` marks first.', 'after: 1']).after).toMatchObject({ tasks: [1], unread: [] });
  });

  it('risk:regression every task of ST-LN-79/plan.md is measured by its raw non-blank lines: task 2 holds 98, not 53 (WR-01)', () => {
    const p = 'accord/tickets/ST-LN-79/plan.md';
    const tasks = parsePlan(p, readFileSync(new URL('../../../' + p, import.meta.url), 'utf8')).plan.tasks;
    expect(tasks).toHaveLength(15);
    for (const t of tasks) expect(taskLength(t), 'task ' + t.n).toBe(t.lines.filter((l) => l.text.trim() !== '').length);
    expect(taskLength(tasks[1])).toBe(98);
    expect(taskLength(tasks[11])).toBe(54);
  });

  it('risk:regression a block on a list marker line is named at the line it opens on and hides nothing below it (WR-02)', () => {
    const lines = ['after: 1', 'Interfaces:', '- ```ts', '  writer.csv = true;', '  ```', 'then more.'];
    const text = three(lines).split('\n');
    const found = of(check({ plan: three(lines), claim: NEW }), 'gate.task-code-block');
    expect(found.map((f) => f.line)).toEqual([text.indexOf('- ```ts') + 1, text.indexOf('  ```') + 1]);
    expect(found[0].reason).toContain(`line ${found[0].line} `);
    // Round 3, the owner's decision: an interfaces block on a list marker line is refused too, and an after: line below it is still read.
    const marker = ['Interfaces:', '- ```interfaces', '  export function csv(): string', '  ```', '', 'after: 1'];
    expect(format(check({ plan: three(marker), claim: NEW })).map((f) => f.rule)).toEqual(['gate.task-code-block', 'gate.task-code-block']);
    expect(of(check({ plan: three(['- ```interfaces', '  export function csv(): string', '  ```', 'after: none']), claim: NEW }), 'gate.task-after-missing')).toEqual([]);
  });

  it('risk:regression a code block in a blockquote is refused and says it is in a blockquote, at its opening line (WR-02)', () => {
    const lines = ['after: 1', '> ```ts', '> x', '> ```'];
    const found = of(check({ plan: three(lines), claim: NEW }), 'gate.task-code-block');
    expect(found).toHaveLength(2);
    expect(found[0].line).toBe(three(lines).split('\n').indexOf('> ```ts') + 1);
    expect(found[0].reason).toContain('blockquote');
  });
});

describe('plan format: a failed claim-pin read says why the rules apply (ST-LN-91 WR-04)', () => {
  const GIT = 'git failed reading the claim pin of T-1: bad object';
  const BROKEN = planOf(task(1, ['after: none']), task(2, ['```ts', 'x', '```', ...filler(130)]), task(3, ['after: 7']));

  it('risk:security each of the four format findings names the git error, and none of them does when the pin was read (WR-04)', () => {
    const failed = format(check({ plan: BROKEN, claim: { error: GIT } }));
    expect([...new Set(failed.map((f) => f.rule))].sort()).toEqual([...NEW_RULES].sort());
    for (const f of failed) {
      expect(f.reason, f.rule).toContain(GIT);
      expect(f.reason, f.rule).toContain('the claim pin could not be read');
      expect(f.level).toBe('error');
    }
    // Only the reason differs from the answer for a claim at the cut-off.
    const read = format(check({ plan: BROKEN, claim: NEW }));
    expect(failed.map((f) => ({ ...f, reason: f.reason.split('; ' + GIT)[0] }))).toEqual(read);
    for (const f of read) expect(f.reason).not.toContain('could not be read');
    for (const f of format(check({ plan: BROKEN, claim: OLD }))) expect(f.reason).not.toContain('could not be read');
  });
});

describe('plan format: the key is read in lowercase, as the other fields are (ST-LN-91 verifier Info 3)', () => {
  const fields = (lines: string[]) => parsePlan('plan.md', ['## Task 1: Step', ...lines, ''].join('\n')).plan.tasks[0];

  it('risk:regression covers:, files:, verify: and after: are read in lowercase only, so After: is no looser than Covers: (verifier Info 3)', () => {
    const lower = fields(['covers: @ac-1', 'files: src/a.ts', 'verify: a#b (@ac-1)', 'after: 1']);
    expect(lower).toMatchObject({ covers: ['@ac-1'], files: ['src/a.ts'], verify: ['a#b'] });
    expect(lower.after).toMatchObject({ tasks: [1] });
    const capital = fields(['Covers: @ac-1', 'Files: src/a.ts', 'Verify: a#b (@ac-1)', 'After: 1']);
    expect(capital).toMatchObject({ covers: [], files: [], verify: [] });
    expect(capital.after).toBeUndefined();
  });

  it('risk:regression a task whose after: line is not read says which line it skipped and why (verifier Info 3)', () => {
    const reason = (lines: string[]): string => of(check({ plan: three(lines), claim: NEW }), 'gate.task-after-missing')[0].reason;
    const base = 'task 2 has no after: line naming the tasks it follows (after: 1, 2), or after: none';
    const at = three(['After: 1']).split('\n').indexOf('After: 1') + 1;
    expect(reason(['After: 1'])).toBe(base + `; line ${at} starts with "After:", which is not read: write the key in lowercase, as covers:, files: and verify: are`);
    expect(reason(['- AFTER: none'])).toContain('starts with "AFTER:"');
    expect(reason(['after : 1'])).toContain('starts with "after :"');
    // No hint where no line looks like the key.
    expect(reason([])).toBe(base);
    expect(reason(['afterwards: 1'])).toBe(base);
    expect(reason(['```interfaces', 'After: 1', '```'])).toBe(base);
    // A correct line beside a capital one: the task has its line, so nothing is missing.
    expect(of(check({ plan: three(['After: 9', 'after: 1']), claim: NEW }), 'gate.task-after-missing')).toEqual([]);
  });
});

describe('plan format: the text above the first task', () => {
  const RULE = 'gate.task-code-block';
  const TOP: Claim = { pin: '0.40.0' };
  const BEFORE: Claim = { pin: '0.39.0' };
  /** A plan that holds `above` between its title and three correct tasks. */
  const withTop = (above: string[], eol = '\n'): string =>
    planOf(...above, '', task(1, ['after: none']), task(2, ['after: 1']), task(3, ['after: 1'])).replace(/\n/g, eol);
  /** The 1-based line of the first line of `plan` that is `text`. */
  const lineOf = (plan: string, text: string): number => plan.split(/\r?\n/).indexOf(text) + 1;
  const found = (o: Opts) => of(check(o), RULE);

  it('risk:regression a fenced block above the first task is refused at its lines for a ticket claimed from 0.40.0', () => {
    for (const eol of ['\n', '\r\n']) {
      const plan = withTop(['```ts', 'writer.csv = true;', '```'], eol);
      const r = check({ plan, claim: TOP });
      expect(r.verdict).toBe('fail');
      const got = of(r, RULE);
      expect(got.map((f) => f.line)).toEqual([lineOf(plan, '```ts'), lineOf(plan, '```')]);
      for (const f of got) {
        expect(f.level).toBe('error');
        expect(f.file).toBe('accord/tickets/T-1/plan.md');
        expect(f.reason).toContain(`the text above the first task holds a fence line at line ${f.line}`);
        expect(f.reason).toContain('this text says what and not how, like a task');
        expect(f.reason).toContain('exactly ```interfaces at column 0');
      }
      expect(got[0].reason).toContain('(ts)');
    }
  });

  it('risk:regression the same plan passes for a ticket claimed before 0.40.0, also when the working tree alone was raised', () => {
    const plan = withTop(['```ts', 'writer.csv = true;', '```']);
    const raised = at('0.40.0');
    for (const o of [
      { plan, claim: BEFORE },
      { plan, claim: BEFORE, config: raised },
      { plan, claim: { pin: '0.40.0', ruleset: '0.39.0' } as Claim, config: raised },
      { plan, claim: BEFORE, config: raised, planPins: { pin: '0.40.0' } },
    ]) {
      const r = check(o);
      expect(of(r, RULE), JSON.stringify(o.claim)).toEqual([]);
      expect(format(r)).toEqual([]);
    }
  });

  it.each([
    ['an indented fence', ['- Writer:', '  ```ts', '  x', '  ```'], ['  ```ts', '  ```']],
    ['a tilde fence', ['~~~', 'x', '~~~'], ['~~~']],
    ['a fence in a blockquote', ['> ```ts', '> x', '> ```'], ['> ```ts', '> ```']],
  ])('risk:regression %s above the first task is refused as in a task', (_name, above, lines) => {
    const plan = withTop(above);
    const got = found({ plan, claim: TOP });
    expect(got.length).toBeGreaterThanOrEqual(2);
    expect(got[0].line).toBe(lineOf(plan, lines[0]));
    expect(got[0].reason).toContain('above the first task');
  });

  it('risk:regression an interfaces block in the one form passes above the first task', () => {
    const r = check({ plan: withTop(['```interfaces', 'export function csv(rows: Row[]): string', '```']), claim: TOP });
    expect(format(r)).toEqual([]);
  });

  it('risk:regression with slices the block under the first slice heading is refused and the one under a later slice heading is not read', () => {
    const plan = [
      ...HEAD,
      '## Slice 1: First',
      'tasks: 1',
      'covers: @ac-1',
      '```sh',
      'echo one',
      '```',
      task(1, ['after: none']),
      '## Slice 2: Second',
      'tasks: 2, 3',
      'covers: @ac-2',
      '```py',
      'print(2)',
      '```',
      task(2, ['after: 1']),
      task(3, ['after: 1']),
    ].join('\n');
    const got = found({ plan, claim: TOP });
    expect(got.map((f) => f.line)).toEqual([lineOf(plan, '```sh'), lineOf(plan, '```sh') + 2]);
    for (const f of got) expect(f.reason).toContain('above the first task');
  });

  it('risk:regression a plan with nothing above its first task, one with no task heading and a lane S ticket give no finding', () => {
    const bare = ['---', 'baseline: abc1234', '---', task(1, ['after: none'])].join('\n');
    expect(found({ plan: bare, claim: TOP })).toEqual([]);
    const none = [...HEAD, '```ts', 'x', '```', ''].join('\n');
    expect(found({ plan: none, claim: TOP })).toEqual([]);
    expect(found({ plan: withTop(['```ts', 'x', '```']), claim: TOP, lane: 'S' })).toEqual([]);
  });

  it('risk:regression a ticket whose claim git could not read gets no finding above the first task, and keeps the one inside a task', () => {
    const GIT = 'git failed reading the claim pin of T-1: bad object';
    const plan = planOf('```ts', 'x', '```', '', task(1, ['after: none']), task(2, ['after: 1', '```sh', 'y', '```']), task(3, ['after: 1']));
    const got = found({ plan, claim: { error: GIT }, config: at('0.40.0') });
    expect(got.map((f) => f.line)).toEqual([lineOf(plan, '```sh'), lineOf(plan, '```sh') + 2]);
    for (const f of got) {
      expect(f.reason).toContain('task 2 holds a fence line');
      expect(f.reason).toContain(GIT);
    }
  });

  it('risk:regression the parsed plan holds the lines above its first task heading with their numbers, comments and slice headings included', () => {
    const text = ['---', 'baseline: abc1234', '---', '# Plan', '<!-- note -->', '## Slice 1: First', 'tasks: 1', '## Task 1: Step', 'covers: @ac-1', ''].join('\r\n');
    expect(parsePlan('plan.md', text).plan.beforeTasks).toEqual([
      { line: 4, text: '# Plan' },
      { line: 5, text: '<!-- note -->' },
      { line: 6, text: '## Slice 1: First' },
      { line: 7, text: 'tasks: 1' },
    ]);
    expect(parsePlan('plan.md', '# Plan\n\nProse only.\n').plan).not.toHaveProperty('beforeTasks');
  });

  // Four finished tickets of this repository keep a fence above Task 1. Each was claimed long before the cut-off; the second read shows that their text does hold the fences.
  it.each([
    ['ST-LN-6', '0.1.0', [52, 72]],
    ['ST-LN-8', '0.1.0', [65, 69, 72, 78]],
    ['ST-LN-80', '0.3.0', [60, 62, 72, 74, 91, 93, 96, 98]],
    ['ST-LN-81', '0.4.0', [73, 78, 84, 96]],
  ])('risk:regression the stored plan of %s, claimed under %s, stays clear of the rule', (id, pin, lines) => {
    const path = ['tickets', 'archive'].map((dir) => new URL(`../../../accord/${dir}/${id}/plan.md`, import.meta.url)).find((url) => existsSync(url))!;
    const plan = readFileSync(path, 'utf8');
    expect(found({ plan, claim: { pin } })).toEqual([]);
    const judged = found({ plan, claim: TOP }).filter((f) => f.reason.startsWith('the text above the first task'));
    expect(judged.map((f) => f.line)).toEqual(lines);
  });
});
