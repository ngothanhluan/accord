// gate.slice-link-mismatch: a slice of another repository whose ledger link (`- slice <n> pr #<N> <repo>`) names a pull request other than the one its verification group records (`PR: #<M>`) is refused at Done, with a
// read-only next step. A same-repository slice has no group to compare, a slice with no link line is not asked, and a ticket claimed before the repositories release is never asked. Real loader, real gate, in-memory files.
import { describe, expect, it } from 'vitest';
import { gateDone, loadSnapshot, REPOS_FROM } from '../src/index.js';
import type { GateResult, RepoSnapshot } from '../src/index.js';
import { approved } from './helpers/approve.js';
import { CONFIG, junit, laneTicket, REPORT, sized } from '../../../test/helpers/lane.js';

const REMOTE = 'https://github.com/acme/tools.git';
const TESTS = 'node -e "process.exit(0)"';
const REPOS = ['repos:', '  tools:', `    remote: ${REMOTE}`, `    tests: ${TESTS}`, ''].join('\n');
const HEAD = 'b'.repeat(40);
const MERGED = 'c'.repeat(40);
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
    `Merged: ${MERGED}`,
    '',
  ].join('\n');

const ledger = (...lines: string[]): string => ['# Ledger', '', '## Tasks', '', '## Rulings', '', '## Deferred', '', '## Slices', ...lines, ''].join('\n');

/** The record files of T-1 (`slices/<name>.md`), each its `## Slices` heading and the given lines, so the first given line is line 2. */
const recordFiles = (records: Record<string, string[]>): Record<string, string> =>
  Object.fromEntries(Object.entries(records).map(([name, lines]) => [`accord/tickets/T-1/slices/${name}.md`, ['## Slices', ...lines, ''].join('\n')]));

interface Opts {
  ledger?: string | null;
  records?: Record<string, string[]>; // the lines of record files by name
  pr?: string; // the verification group's PR line value
  claim?: { pin: string };
}
function doneOf({ ledger: l = null, records = {}, pr = '#8', claim = { pin: REPOS_FROM } }: Opts = {}): GateResult {
  const files: Record<string, string> = approved(
    {
      'accord/config.yml': CONFIG + REPOS,
      'accord/tickets/T-1.md': laneTicket('T-1', { body: BODY }),
      [REPORT]: junit({ 'export#writes-csv': 'passed', 'export#escapes-commas': 'passed' }),
      'accord/tickets/T-1/plan.md': PLAN,
      'accord/tickets/T-1/verification.md': verification(pr),
      ...(l === null ? {} : { 'accord/tickets/T-1/ledger.md': l }),
      ...recordFiles(records),
    },
    'T-1',
  );
  const snapshot: RepoSnapshot = { ...loadSnapshot({ files, tree: Object.keys(files).sort() }), claimPins: { 'T-1': claim } };
  return gateDone(snapshot, 'T-1', {});
}
const mismatch = (r: GateResult) => r.findings.filter((f) => f.rule === 'gate.slice-link-mismatch');

describe('gate.slice-link-mismatch', () => {
  it('risk:regression a link naming #9 while the verification group records #8 is an error naming both and the read-only next step', () => {
    const f = mismatch(doneOf({ ledger: ledger('- slice 1 pr #9 tools'), pr: '#8' }));
    expect(f).toHaveLength(1);
    expect(f[0].level).toBe('error');
    expect(f[0].file).toBe('accord/tickets/T-1/verification.md');
    expect(f[0].reason).toContain('#9');
    expect(f[0].reason).toContain('#8');
    expect(f[0].reason).toContain('tools');
    expect(f[0].reason).toContain('next: accord repos status T-1');
    expect(f[0].line).toBeGreaterThan(0);
  });

  it('risk:regression a link that stands in a record file is named by its file and line, the finding stays on the group of verification.md, and nothing says the ledger links', () => {
    const f = mismatch(doneOf({ records: { claim: [`- slice 1 start ${HEAD} tools`, '- slice 1 pr #9 tools'] }, pr: '#8' }));
    expect(f).toHaveLength(1);
    expect(f[0].file).toBe('accord/tickets/T-1/verification.md');
    expect(f[0].line).toBe(mismatch(doneOf({ ledger: ledger('- slice 1 pr #9 tools'), pr: '#8' }))[0].line);
    expect(f[0].reason).toContain('accord/tickets/T-1/slices/claim.md:3 links pull request #9 (- slice 1 pr #9 tools)');
    expect(f[0].reason).toContain('PR: #8');
    expect(f[0].reason).not.toContain('the ledger links');
  });

  it('risk:regression the same link naming the same pull request as the group, or no link line at all, is no finding', () => {
    expect(mismatch(doneOf({ ledger: ledger('- slice 1 pr #9 tools'), pr: '#9' }))).toEqual([]);
    expect(mismatch(doneOf({ ledger: ledger(), pr: '#8' }))).toEqual([]);
    expect(mismatch(doneOf({ ledger: null, pr: '#8' }))).toEqual([]);
    // an older link of the slice is superseded by the last one, which is the one compared
    expect(mismatch(doneOf({ ledger: ledger('- slice 1 pr #4 tools', '- slice 1 pr #8 tools'), pr: '#8' }))).toEqual([]);
  });

  it('risk:regression a same-repository slice link has no group to compare and is not cross-checked, and a ticket claimed before repositories existed is never asked', () => {
    expect(mismatch(doneOf({ ledger: ledger('- slice 2 pr #9'), pr: '#8' }))).toEqual([]);
    // a link naming another repository's slice 1 is no link of this repository's slice 1
    expect(mismatch(doneOf({ ledger: ledger('- slice 1 pr #9'), pr: '#8' }))).toEqual([]);
    expect(mismatch(doneOf({ ledger: ledger('- slice 1 pr #9 tools'), pr: '#8', claim: { pin: '0.21.1' } }))).toEqual([]);
  });
});
