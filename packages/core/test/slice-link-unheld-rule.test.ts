// A refused slice link prints a next step that runs. gate.slice-link-unheld names the pull request git showed to hold the slice only when git did show one (the `hint` the host reads with the head); with none it says that no pull
// request this run could read holds the slice's commits, names the step that fixes it (push the slice branch or open its pull request) and points at `accord repos status`, which prints the link line once a pull request holds
// them. gate.slice-link-mismatch takes its next line from the same function. Real loader, real gate, in-memory files; the host's git fact is supplied as the snapshot field the CLI sets.
import { describe, expect, it } from 'vitest';
import { gateDone, loadSnapshot, REPOS_FROM } from '../src/index.js';
import type { GateResult, RepoSnapshot } from '../src/index.js';
import { approved } from './helpers/approve.js';
import { CONFIG, junit, laneTicket, REPORT, sized } from '../../../test/helpers/lane.js';

type Fact = NonNullable<RepoSnapshot['sliceLinkHeld']>[string];

const REMOTE = 'https://github.com/acme/tools.git';
const TESTS = 'node -e "process.exit(0)"';
const REPOS = ['repos:', '  tools:', `    remote: ${REMOTE}`, `    tests: ${TESTS}`, ''].join('\n');
const HEAD = 'b'.repeat(40);
const START = 'a'.repeat(40);
const BODY = sized(8).replace('@ac-1 @test:export#writes-csv', '@ac-1 @test:tools:Tools.Tests#adds');

const PLAN = [
  '---',
  'baseline: abc1234',
  `baseline_tools: ${'a'.repeat(40)}`,
  '---',
  '',
  '# Plan',
  '',
  '## Task 1: Step 1\ncovers: @ac-1\nfiles: tools:src/a.cs\nverify: export#escapes-commas (@ac-2)\nafter: none\nDo step 1.\n',
  '## Task 2: Step 2\ncovers: @ac-2\nfiles: src/svc.ts\nverify: export#escapes-commas (@ac-2)\nafter: none\nDo step 2.\n',
  '## Slice 1: Part 1\nrepo: tools\ntasks: 1\ncovers: @ac-1\n',
  '## Slice 2: Part 2\ntasks: 2\ncovers: @ac-2\n',
].join('\n');

const verification = (pr: string): string =>
  [
    '---',
    'ticket: "T-1"',
    `commit: "${'e'.repeat(40)}"`,
    'reviewed_on: "2026-11-27"',
    '---',
    '',
    '## @ac-1 export writes',
    'Result: pass',
    'Evidence: the tools case adds passed.',
    '',
    '## @ac-2 commas',
    'Result: pass',
    'Evidence: the case escapes-commas passed.',
    '',
    '## Repository tools',
    `Suite: passed ${TESTS}`,
    'Slice: 1',
    `PR: ${pr}`,
    `Verified head: ${HEAD}`,
    `Merged: ${'c'.repeat(40)}`,
    '',
  ].join('\n');

const ledger = (...lines: string[]): string => ['# Ledger', '', '## Tasks', '', '## Rulings', '', '## Deferred', '', '## Slices', ...lines, ''].join('\n');

/** The record files of T-1 (`slices/<name>.md`), each its `## Slices` heading and the given lines, so the first given line is line 2. */
const recordFiles = (records: Record<string, string[]>): Record<string, string> =>
  Object.fromEntries(Object.entries(records).map(([name, lines]) => [`accord/tickets/T-1/slices/${name}.md`, ['## Slices', ...lines, ''].join('\n')]));

/** `links` are the lines of an older ledger.md's `## Slices`, or null for a ticket with no ledger.md; `records` the lines of record files by name. */
function doneOf(fact: Fact | undefined, links: string[] | null = ['- slice 2 pr #13'], pr = '#8', records: Record<string, string[]> = {}): GateResult {
  const files: Record<string, string> = approved(
    {
      'accord/config.yml': CONFIG + REPOS,
      'accord/tickets/T-1.md': laneTicket('T-1', { body: BODY }),
      [REPORT]: junit({ 'export#writes-csv': 'passed', 'export#escapes-commas': 'passed' }),
      'accord/tickets/T-1/plan.md': PLAN,
      'accord/tickets/T-1/verification.md': verification(pr),
      ...(links === null ? {} : { 'accord/tickets/T-1/ledger.md': ledger(...links) }),
      ...recordFiles(records),
    },
    'T-1',
  );
  const snapshot: RepoSnapshot = { ...loadSnapshot({ files, tree: Object.keys(files).sort() }), claimPins: { 'T-1': { pin: REPOS_FROM } }, ...(fact === undefined ? {} : { sliceLinkHeld: { 'T-1': fact } }) };
  return gateDone(snapshot, 'T-1', {});
}
const unheld = (r: GateResult) => r.findings.filter((f) => f.rule === 'gate.slice-link-unheld');
const mismatch = (r: GateResult) => r.findings.filter((f) => f.rule === 'gate.slice-link-mismatch');
const not = (extra: object = {}): Fact => [{ n: 2, pr: 13, held: 'not', start: START, head: HEAD, ...extra }];

describe('gate.slice-link-unheld points at the file that holds the link', () => {
  const place = (links: string[] | null, records: Record<string, string[]> = {}): [string, number | undefined] => {
    const found = unheld(doneOf(not(), links, '#8', records));
    expect(found).toHaveLength(1);
    return [found[0].file, found[0].line];
  };
  const CLAIM_FILE = 'accord/tickets/T-1/slices/claim.md';
  const SLICE_FILE = 'accord/tickets/T-1/slices/2.md';

  it('risk:regression a link that stands in a record file, with no ledger.md, is reported at that file and line', () => {
    expect(place(null, { claim: [`- slice 2 start ${START}`, '- slice 2 pr #13'] })).toEqual([CLAIM_FILE, 3]);
  });

  it('risk:regression the file is the one of the line that is the link: the highest number, a marked line only when every line is marked, a record file before ledger.md', () => {
    expect(place(null, { claim: ['- slice 2 pr #12'], '2': ['- slice 2 pr #13'] })).toEqual([SLICE_FILE, 2]);
    expect(place(null, { claim: ['- slice 2 pr #30 (closed)'], '2': ['- slice 2 pr #13'] })).toEqual([SLICE_FILE, 2]);
    expect(place(null, { claim: ['- slice 2 pr #13 (closed)'] })).toEqual([CLAIM_FILE, 2]);
    expect(place(['- slice 2 pr #13'], { claim: ['- slice 2 pr #13'] })).toEqual([CLAIM_FILE, 2]);
  });

  it('risk:regression an older ledger.md with its own section and no record file is still where the link is, now with its line', () => {
    expect(place(['- slice 2 pr #13'])).toEqual(['accord/tickets/T-1/ledger.md', 10]);
  });
});

describe('gate.slice-link-unheld prints a next step that runs', () => {
  it('risk:regression a link that does not hold: the pr link line when git showed a pull request that holds the slice, else the push-or-open step and repos status; holds, unread and no fact are silent', () => {
    const hinted = unheld(doneOf(not({ hint: 14 })));
    expect(hinted).toHaveLength(1);
    expect(hinted[0].level).toBe('error');
    expect(hinted[0].file).toBe('accord/tickets/T-1/ledger.md');
    expect(hinted[0].reason).toContain('#13');
    expect(hinted[0].reason).toContain(HEAD.slice(0, 12));
    expect(hinted[0].reason).toContain(START.slice(0, 12));
    expect(hinted[0].reason.endsWith('next: accord pr link T-1 --slice 2 14')).toBe(true);
    const bare = unheld(doneOf(not()));
    expect(bare).toHaveLength(1);
    expect(bare[0].reason).toContain("no pull request this run could read holds slice 2's commits");
    expect(bare[0].reason).toContain('if no open pull request holds them, push the slice branch or open its pull request, then run the next line, which prints the accord pr link line to run');
    expect(bare[0].reason.endsWith('; next: accord repos status T-1')).toBe(true);
    expect(bare[0].reason).not.toContain('accord pr link T-1');
    for (const held of ['holds', 'unread'] as const) expect(unheld(doneOf([{ n: 2, pr: 13, held, start: START, head: HEAD, hint: 14 }]))).toEqual([]);
    expect(unheld(doneOf(undefined))).toEqual([]);
  });

  it('risk:regression a lower number is offered behind every higher unmarked line, which must go first; a line marked (closed) never counts', () => {
    const step = (hint: number, links: string[], pr: number): string => unheld(doneOf([{ n: 2, pr, held: 'not', start: START, head: HEAD, hint }], links))[0].reason;
    expect(step(12, ['- slice 2 pr #13'], 13).endsWith('next: delete each - slice 2 pr #13 line under accord/tickets/T-1/ and commit that, then run accord pr link T-1 --slice 2 12')).toBe(true);
    expect(step(13, ['- slice 2 pr #30', '- slice 2 pr #13', '- slice 2 pr #22', '- slice 1 pr #40 tools'], 30).endsWith('next: delete each - slice 2 pr #22 and - slice 2 pr #30 line under accord/tickets/T-1/ and commit that, then run accord pr link T-1 --slice 2 13')).toBe(true);
    expect(step(14, ['- slice 2 pr #13', '- slice 2 pr #30 (closed)'], 13).endsWith('; next: accord pr link T-1 --slice 2 14')).toBe(true);
  });

  it('risk:regression gate.slice-link-mismatch takes the same next line: pr link when the group PR is the one git showed to hold, repos status with a holding link or no fact', () => {
    const link = ['- slice 1 pr #9 tools'];
    const group = (entry: Fact | undefined): string => mismatch(doneOf(entry, link))[0].reason;
    expect(group([{ n: 1, repo: 'tools', pr: 9, held: 'not', start: START, head: HEAD, hint: 8 }]).endsWith('next: delete each - slice 1 pr #9 tools line under accord/tickets/T-1/ and commit that, then run accord pr link T-1 --slice 1 8')).toBe(true);
    // a hint that is not the pull request the group records is not offered
    expect(group([{ n: 1, repo: 'tools', pr: 9, held: 'not', start: START, head: HEAD, hint: 7 }]).endsWith('next: accord repos status T-1')).toBe(true);
    expect(group([{ n: 1, repo: 'tools', pr: 9, held: 'holds', start: START, head: HEAD }]).endsWith('next: accord repos status T-1')).toBe(true);
    expect(group(undefined).endsWith('next: accord repos status T-1')).toBe(true);
  });
});
