// #522: the review package leaves accord's own ticket records out of `## Diff`, and a package written with `--out` reports its size.
import { expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PACKAGE_RECORDS_FROM } from '@accord-dev/accord-core';
import { claimedUnder, cleanup, commitMsg, run, writeFiles } from './helpers/repo.js';
import { packageFixture } from './helpers/review-package-fixtures.js';
import { spawnLog } from './helpers/git-spawns.js';

vi.mock('node:child_process', async (orig) => (await import('./helpers/git-spawns.js')).wrapChildProcess(await orig<typeof import('node:child_process')>()));

/** The text of the `heading` section of a package, up to the next line that starts a section; empty when it has none. */
const section = (text: string, heading: string): string => {
  const start = text.indexOf('\n' + heading + '\n');
  if (start < 0) return '';
  const next = text.slice(start + 1).search(/\n#{1,2} /);
  return text.slice(start + 1, next < 0 ? undefined : start + 1 + next).trimEnd();
};

const RECORDS_LINE = (n: number): string =>
  `Ticket records left out of ## Diff: ${n === 1 ? '1 file' : `${n} files`} under accord/tickets/ or accord/tests-baseline.txt; read the ticket and its ledger from their files`;

it('risk:regression the review package leaves ticket records and the test baseline out of ## Diff, counts them under ## Stat, and its security triggers still read the whole diff (#522)', async () => {
  const repo = packageFixture('lane-m');
  try {
    claimedUnder(repo, PACKAGE_RECORDS_FROM);
    writeFiles(repo, {
      'accord/tickets/T-1/ledger.md': '# Ledger\n\n## Rulings\n(none)\n',
      'accord/tests-baseline.txt': 'legacy#kept\n',
      'src/c.ts': 'export const c = 1;\n',
    });
    commitMsg(repo, 'records and code');
    const pkg = await run(['review-package', 'T-1'], repo);
    expect(pkg.err).toBe('');
    expect(pkg.code).toBe(0);
    const diff = section(pkg.out, '## Diff');
    expect(diff).toContain('diff --git a/src/c.ts');
    expect(diff).toContain('diff --git a/src/run.ts');
    expect(diff).not.toContain('diff --git a/accord/tickets/');
    // the baseline is no ticket record: a change of it stays in the diff unless it is an exact marked append
    expect(diff).toContain('diff --git a/accord/tests-baseline.txt');
    const stat = section(pkg.out, '## Stat');
    expect(stat).toContain('accord/tickets/T-1/ledger.md');
    expect(stat).toContain('accord/tickets/T-1/plan.md');
    expect(stat).toContain('accord/tests-baseline.txt');
    expect(stat).toContain(RECORDS_LINE(2));
    // only the fixture's two code triggers: no record file is named, and none is listed as a path the diff does not show
    expect(section(pkg.out, '## Security triggers')).toBe('## Security triggers\n\n.github/workflows/ci.yml: ci-workflow (CI workflow files)\nsrc/run.ts:4: spawn (process spawn)');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression only the files accord writes under accord/tickets/ are left out of ## Diff: a code file in a ticket folder stays in it (#522)', async () => {
  const repo = packageFixture('lane-m');
  try {
    claimedUnder(repo, PACKAGE_RECORDS_FROM);
    writeFiles(repo, {
      'accord/tickets/T-1/impl.mjs': 'export const logic = 1;\n',
      'accord/tickets/T-2/other.ts': 'export const other = 2;\n',
      'accord/tickets/T-1/sub/plan.md': 'nested\n',
      'accord/tickets/T-2.md': 'a ticket\n',
      'accord/tickets/T-1/plan-review.md': 'rounds\n',
      'accord/tickets/T-1/evidence/ac-1-after.png': 'png\n',
      'accord/tickets/T-1/scout-runs/001-abcd1234.json': '{}\n',
    });
    commitMsg(repo, 'records and code in the ticket folders');
    const pkg = await run(['review-package', 'T-1'], repo);
    expect(pkg.err).toBe('');
    const diff = section(pkg.out, '## Diff');
    for (const code of ['accord/tickets/T-1/impl.mjs', 'accord/tickets/T-2/other.ts', 'accord/tickets/T-1/sub/plan.md']) expect(diff, code).toContain('diff --git a/' + code);
    for (const record of ['accord/tickets/T-1/plan.md', 'accord/tickets/T-2.md', 'accord/tickets/T-1/plan-review.md', 'accord/tickets/T-1/evidence/ac-1-after.png', 'accord/tickets/T-1/scout-runs/001-abcd1234.json']) {
      expect(diff, record).not.toContain('diff --git a/' + record);
    }
    expect(section(pkg.out, '## Stat')).toContain(RECORDS_LINE(5));
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression the log read of ## Diff without the ticket records passes --full-history, as the --text reread does, so history simplification drops no commit (#522)', async () => {
  const repo = packageFixture('excluded');
  try {
    claimedUnder(repo, PACKAGE_RECORDS_FROM);
    spawnLog.calls = [];
    spawnLog.on = true;
    const pkg = await run(['review-package', 'T-1'], repo);
    spawnLog.on = false;
    expect(pkg.err).toBe('');
    expect(pkg.out).toContain('without main');
    const reads = spawnLog.calls.filter((args) => args.includes('log') && args.some((a) => a.startsWith(':(exclude,glob)accord/tickets/')));
    expect(reads.length).toBeGreaterThan(0);
    for (const args of reads) expect(args).toContain('--full-history');
  } finally {
    spawnLog.on = false;
    cleanup(repo);
  }
}, 120_000);

const MARKER = '# from the default branch at ' + 'a'.repeat(40) + ': accord tests baseline --from-default-branch';

it('risk:regression a change of the test baseline that is an exact marked append is left out of ## Diff and counted, and any other change of it stays in the diff (#522)', async () => {
  const appended = packageFixture('lane-m', { 'accord/tests-baseline.txt': 'legacy#kept\n' });
  try {
    claimedUnder(appended, PACKAGE_RECORDS_FROM);
    writeFiles(appended, { 'accord/tests-baseline.txt': 'legacy#kept\n' + MARKER + '\nnew#id\n' });
    commitMsg(appended, 'baseline append');
    const pkg = await run(['review-package', 'T-1'], appended);
    expect(pkg.err).toBe('');
    expect(section(pkg.out, '## Diff')).not.toContain('accord/tests-baseline.txt');
    expect(section(pkg.out, '## Stat')).toContain('accord/tests-baseline.txt');
    expect(section(pkg.out, '## Stat')).toContain(RECORDS_LINE(2));
  } finally {
    cleanup(appended);
  }
  const edited = packageFixture('lane-m', { 'accord/tests-baseline.txt': 'legacy#kept' + '\n' });
  try {
    claimedUnder(edited, PACKAGE_RECORDS_FROM);
    // an unmarked id added by hand is a change the reviewer reads
    writeFiles(edited, { 'accord/tests-baseline.txt': 'legacy#kept\nhand#added\n' });
    commitMsg(edited, 'baseline hand edit');
    const pkg = await run(['review-package', 'T-1'], edited);
    expect(pkg.err).toBe('');
    expect(section(pkg.out, '## Diff')).toContain('+hand#added');
    expect(section(pkg.out, '## Stat')).toContain(RECORDS_LINE(1));
  } finally {
    cleanup(edited);
  }
}, 120_000);

it('risk:regression a ticket claimed before the package records release keeps the whole diff, records and baseline in it, and no records line (#522)', async () => {
  const repo = packageFixture('lane-m');
  try {
    writeFiles(repo, { 'accord/tickets/T-1/ledger.md': '# Ledger\n', 'src/c.ts': 'export const c = 1;\n' });
    commitMsg(repo, 'records and code');
    const pkg = await run(['review-package', 'T-1'], repo);
    expect(pkg.err).toBe('');
    const diff = section(pkg.out, '## Diff');
    expect(diff).toContain('diff --git a/accord/tickets/T-1/plan.md');
    expect(diff).toContain('diff --git a/accord/tickets/T-1/ledger.md');
    expect(pkg.out).not.toContain('Ticket records left out');
  } finally {
    cleanup(repo);
  }
}, 120_000);

const SIZE = /^size: (\d+) bytes; largest: (.+)$/;
const SPLIT = (total: number): string =>
  `split: the package is ${total} bytes, over the 262144 bytes one reviewer reads well; review it by area, one reviewer per area and lens plus one integration reviewer, as the review stage does over about 1500 changed lines`;

/** The `<heading> <bytes>` entries of a size line's `largest:` list. */
const largest = (list: string): { heading: string; bytes: number }[] =>
  list.split(', ').map((e) => {
    const m = /^(.*) (\d+)$/.exec(e);
    return { heading: m?.[1] ?? e, bytes: Number(m?.[2]) };
  });

it('risk:regression review-package --out prints the package size and its three largest sections after the file line (#522)', async () => {
  const repo = packageFixture('lane-m');
  try {
    const out = await run(['review-package', 'T-1', '--out', 'package-1.md'], repo);
    expect(out.err).toBe('');
    expect(out.code).toBe(0);
    const lines = out.out.split('\n');
    expect(lines).toHaveLength(4);
    expect(lines[0]).toMatch(/^Head: /);
    expect(lines[1]).toMatch(/^file: /);
    expect(lines[3]).toBe('');
    const written = readFileSync(join(repo, '.accord-reports', 'T-1', 'package-1.md'), 'utf8');
    const m = SIZE.exec(lines[2]);
    expect(m).not.toBeNull();
    expect(Number(m?.[1])).toBe(Buffer.byteLength(written, 'utf8'));
    const entries = largest(m?.[2] ?? '');
    expect(entries).toHaveLength(3);
    const headings = written.split('\n').filter((l) => l.startsWith('# ') || l.startsWith('## '));
    for (const e of entries) expect(headings, e.heading).toContain(e.heading);
    for (let i = 1; i < entries.length; i++) expect(entries[i].bytes).toBeLessThanOrEqual(entries[i - 1].bytes);
    expect(out.out).not.toContain('split:');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:resource a package over the 262144-byte budget prints a split line that names the per-area review (#522)', async () => {
  const repo = packageFixture('lane-m');
  try {
    writeFiles(repo, { 'src/big.ts': 'export const x = 1;\n'.repeat(15000) });
    commitMsg(repo, 'a big file');
    const out = await run(['review-package', 'T-1', '--out', 'package-1.md'], repo);
    expect(out.err).toBe('');
    expect(out.code).toBe(0);
    const lines = out.out.split('\n');
    expect(lines).toHaveLength(5);
    const total = Buffer.byteLength(readFileSync(join(repo, '.accord-reports', 'T-1', 'package-1.md'), 'utf8'), 'utf8');
    expect(total).toBeGreaterThan(262_144);
    const m = SIZE.exec(lines[2]);
    expect(m).not.toBeNull();
    expect(largest(m?.[2] ?? '')[0].heading).toBe('## Diff');
    expect(lines[3]).toBe(SPLIT(total));
    expect(lines[4]).toBe('');
  } finally {
    cleanup(repo);
  }
}, 120_000);
