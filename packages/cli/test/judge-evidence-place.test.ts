// D-02: from JUDGE_PLACE_FROM a place that closes a finding as evidence (a judge drop, a does-not-hold answer) must be a line of a tracked file outside `.git/`: a path under `.git/`, an untracked file and an ignored file hold nothing a
// reviewer can read. A tracked file other than the finding's own stays valid, as the owner chose. The verb refuses it, and `accord round` reads such a recorded place as not existing. A ticket claimed earlier keeps the old check.
// The CLI runs as the cut-off release (0.37.0, mocked below). Real git in temporary sandboxes.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { cleanup, commitMsg, makeLaneRepo, run, writeFiles } from './helpers/repo.js';
import { REVIEW, reviewed, should } from './helpers/review-budget.js';

vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.37.0' } };
});

const WHY = 'the caller trims the input first';
const TRACKED = { 'package.json': '{ "name": "x" }\n', 'test/a.test.ts': 'export {};\n', '.gitignore': 'scratch/\n' };
const read = (repo: string, file: string): string => readFileSync(join(repo, file), 'utf8');

/** A ticket claimed under `pin` whose review record holds `k` open findings, in a repo that tracks package.json and a test file and ignores scratch/. */
const sandbox = (pin: string, k = 2): string => reviewed(pin, [{ lines: Array.from({ length: k }, (_, i) => should(i + 1)) }], { unjudged: true, extra: TRACKED });

it('risk:security a judge drop that cites a path under .git/ is refused with a reason that names .git/ and tracked files, and nothing is written (WR-04a, D-02)', async () => {
  const repo = sandbox('0.37.0');
  try {
    const before = read(repo, REVIEW);
    for (const place of ['.git/config:1', '.GIT/config:1']) {
      const drop = await run(['record', 'mark', 'T-1', '1.1', 'judge', 'drop', place, WHY], repo);
      expect(drop.code, place).toBe(1);
      expect(drop.out, place).toMatch(/^refused: .*\.git\/.*tracked/);
    }
    expect(read(repo, REVIEW)).toBe(before);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:security a judge drop that cites an untracked file or an ignored file is refused and nothing is written (WR-04a, D-02)', async () => {
  const repo = sandbox('0.37.0');
  try {
    writeFiles(repo, { 'src/scratch.ts': 'export const s = 1;\n', 'scratch/notes.txt': 'notes\n' });
    const before = read(repo, REVIEW);
    for (const place of ['src/scratch.ts:1', 'scratch/notes.txt:1']) {
      const drop = await run(['record', 'mark', 'T-1', '1.1', 'judge', 'drop', place, WHY], repo);
      expect(drop.code, place).toBe(1);
      expect(drop.out, place).toMatch(/^refused: .*not a tracked file/);
    }
    expect(read(repo, REVIEW)).toBe(before);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a judge drop that cites a tracked file that is not the finding\'s own (package.json, a test file) is written, as the owner chose (WR-04a, D-02)', async () => {
  const repo = sandbox('0.37.0');
  try {
    const one = await run(['record', 'mark', 'T-1', '1.1', 'judge', 'drop', 'package.json:1', WHY], repo);
    expect(one, one.out + one.err).toMatchObject({ code: 0 });
    const two = await run(['record', 'mark', 'T-1', '1.2', 'judge', 'drop', 'test/a.test.ts:1', WHY], repo);
    expect(two, two.out + two.err).toMatchObject({ code: 0 });
    expect(read(repo, REVIEW)).toContain(`dropped by judge: package.json:1 "${WHY}"`);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a ticket claimed at 0.36.1 keeps the old place check: .git/config:1 is written as a judge drop (WR-04a, D-02)', async () => {
  const repo = sandbox('0.36.1');
  try {
    const drop = await run(['record', 'mark', 'T-1', '1.1', 'judge', 'drop', '.git/config:1', WHY], repo);
    expect(drop, drop.out + drop.err).toMatchObject({ code: 0 });
    expect(read(repo, REVIEW)).toContain('dropped by judge: .git/config:1');
  } finally {
    cleanup(repo);
  }
}, 120_000);

const CITED = `dropped by judge: .git/config:1 "${WHY}"`;
const HOLDS = 'judge: holds';
const KIND = 'kind: quality:fail-open';

it('risk:security accord round reads a dropped place under .git/ as not existing for a ticket claimed at the cut-off, and as before for one claimed at 0.36.1 (WR-04a, D-02)', async () => {
  // round 2 reports one Should after round 1's one Should: the count did not fall, unless round 2's finding is closed by a place that exists
  const at = reviewed('0.37.0', [{ lines: [should(1, 'open', HOLDS, KIND)] }, { lines: [should(1, CITED, KIND)] }], { unjudged: true });
  const before = reviewed('0.36.1', [{ lines: [should(1, 'open', HOLDS, KIND)] }, { lines: [should(1, CITED, KIND)] }], { unjudged: true });
  try {
    const older = await run(['round', 'T-1'], before);
    expect(older, older.out + older.err).toMatchObject({ code: 0 });
    expect(older.out).toContain('Round: 3 of 3\n');
    const now = await run(['round', 'T-1'], at);
    expect(now.code, now.out + now.err).toBe(1);
    expect(now.out).not.toContain('Round: 3 of 3');
    expect(now.out).toContain('.git/config:1');
  } finally {
    cleanup(at);
    cleanup(before);
  }
}, 240_000);

it('risk:security a does-not-hold answer on a plan record that cites an untracked file is refused, a tracked one is written (WR-04a, D-02)', async () => {
  const repo = makeLaneRepo();
  try {
    const PLAN = 'accord/tickets/T-1/plan-review.md';
    writeFiles(repo, { 'accord/config.yml': CONFIG.replace(/accord: "[^"]*"/, 'accord: "0.37.0"') });
    commitMsg(repo, 'claim: T-1');
    writeFiles(repo, { [PLAN]: ['Round record: 1', '', '## Round 1 (whole)', '', '1. Should — the impact list misses the export caller — open', '   rests on: ac-1', ''].join('\n'), 'src/scratch.ts': 'x\n' });
    const before = read(repo, PLAN);
    const untracked = await run(['record', 'mark', 'T-1', '1.1', 'does-not-hold', 'src/scratch.ts:1', '--plan'], repo);
    expect(untracked.code).toBe(1);
    expect(untracked.out).toMatch(/^refused: .*not a tracked file/);
    expect(read(repo, PLAN)).toBe(before);
    const tracked = await run(['record', 'mark', 'T-1', '1.1', 'does-not-hold', 'src/export.ts:1', '--plan'], repo);
    expect(tracked, tracked.out + tracked.err).toMatchObject({ code: 0 });
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:security a does-not-hold answer on an approach record that cites a path under .git/ is refused (WR-04a, D-02)', async () => {
  const repo = makeLaneRepo();
  try {
    const APPROACH = 'accord/tickets/T-1/approach-review.md';
    writeFiles(repo, { 'accord/config.yml': CONFIG.replace(/accord: "[^"]*"/, 'accord: "0.37.0"') });
    commitMsg(repo, 'claim: T-1');
    writeFileSync(join(repo, APPROACH), ['Round record: 1', '', '## Round 1 (whole)', '', '1. Should — the approach misses the export caller — open', '   rests on: ac-1', ''].join('\n'));
    const before = read(repo, APPROACH);
    const drop = await run(['record', 'mark', 'T-1', '1.1', 'does-not-hold', '.git/config:1', '--approach'], repo);
    expect(drop.code).toBe(1);
    expect(drop.out).toMatch(/^refused: .*\.git\/.*tracked/);
    expect(read(repo, APPROACH)).toBe(before);
  } finally {
    cleanup(repo);
  }
}, 120_000);
