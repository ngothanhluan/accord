// #522: the review package leaves accord's own ticket records out of `## Diff`, and a package written with `--out` reports its size.
import { expect, it } from 'vitest';
import { cleanup, commitMsg, run, writeFiles } from './helpers/repo.js';
import { packageFixture } from './helpers/review-package-fixtures.js';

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
    expect(diff).not.toContain('diff --git a/accord/tests-baseline.txt');
    const stat = section(pkg.out, '## Stat');
    expect(stat).toContain('accord/tickets/T-1/ledger.md');
    expect(stat).toContain('accord/tickets/T-1/plan.md');
    expect(stat).toContain('accord/tests-baseline.txt');
    expect(stat).toContain(RECORDS_LINE(3));
    // only the fixture's two code triggers: no record file is named, and none is listed as a path the diff does not show
    expect(section(pkg.out, '## Security triggers')).toBe('## Security triggers\n\n.github/workflows/ci.yml: ci-workflow (CI workflow files)\nsrc/run.ts:4: spawn (process spawn)');
  } finally {
    cleanup(repo);
  }
}, 120_000);
