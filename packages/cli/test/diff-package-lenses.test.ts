// Phase 10.1.1 plan 10 (D-01, D-02, D-03, D-05): `accord diff-package` prints the lenses to dispatch and the files every reviewer reply must cover, decided by the CLI
// from git and never by the model.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { LONG_PATH, makeExportRepo } from './helpers/export-repo.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';
import { CONFIG } from '../../../test/helpers/lane.js';

const fileLine = (out: string): string => /^file: (.+)$/m.exec(out)?.[1] ?? '';
const THIS = 'https://github.com/acme/widget/pull/7';
const OTHER = 'https://github.com/someone/fork/pull/3';

/** The text of one `## <heading>` section of a package, up to the next `## ` heading. */
const section = (pkg: string, heading: string): string[] => {
  const at = pkg.indexOf(`\n${heading}\n`);
  expect(at, heading).toBeGreaterThan(-1);
  const rest = pkg.slice(at + heading.length + 2);
  const end = rest.indexOf('\n## ');
  return (end < 0 ? rest : rest.slice(0, end)).split('\n').filter((l) => l !== '');
};

const DB_LENS = '---\npaths: [src/db/]\n---\n- Every query is parameterised.\n';
const TESTS_LENS = '- A team check named like a core lens.\n';

/** A repository with a base commit on main (the default branch) and a head commit on `t/x` that writes `files`. `origin` is the remote's URL when given. */
function twoCommits(files: Record<string, string>, onBase: Record<string, string> = {}, origin?: string): { repo: string; base: string; head: string } {
  const repo = makeEmptyRepo();
  try {
    gitRun(repo, 'config', 'user.email', 'an@example.com');
    gitRun(repo, 'config', 'user.name', 'an');
    gitRun(repo, 'config', 'commit.gpgsign', 'false');
    writeFiles(repo, { 'accord/config.yml': CONFIG, 'README.md': 'base\n', ...onBase });
    const base = commitMsg(repo, 'base');
    gitRun(repo, 'branch', '-M', 'main');
    if (origin !== undefined) gitRun(repo, 'remote', 'add', 'origin', origin);
    gitRun(repo, 'switch', '-q', '-c', 't/x');
    writeFiles(repo, files);
    const head = commitMsg(repo, 'head');
    return { repo, base, head };
  } catch (e) {
    cleanup(repo);
    throw e;
  }
}

const lensHeadings = (pkg: string): string[] => pkg.split('\n').filter((l) => l.startsWith('### Lens '));

it('risk:regression a package lists its coverage files and the five core lenses, coverage first and both before the stat (D-01, D-03)', async () => {
  const { repo, base, head } = twoCommits({ 'src/a.ts': 'export const a = 1;\n', 'src/b.ts': 'export const b = 1;\n' });
  try {
    const res = await run(['diff-package', base, head, '--out', 'p.md'], repo);
    expect(res.err).toBe('');
    expect(res.code).toBe(0);
    const pkg = readFileSync(fileLine(res.out), 'utf8');
    expect(pkg).toContain('\n## Coverage\n- src/a.ts\n- src/b.ts\n');
    expect(pkg).toContain('\n## Exempt from coverage\n(none)\n');
    const order = ['intent', 'failure-paths', 'tests', 'docs', 'design'].map((n) => pkg.indexOf(`### Lens ${n} (core)\n`));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(pkg.indexOf('\n## Coverage\n')).toBeLessThan(pkg.indexOf('\n## Lenses\n'));
    expect(pkg.indexOf('\n## Lenses\n')).toBeLessThan(pkg.indexOf('\n## Stat\n'));
  } finally {
    cleanup(repo);
  }
}, 120_000);

it("risk:security a team lens of the default branch is printed when its paths match, a lens added only on the head branch is not, and one named like a core lens stays apart (D-02, T-10.1.1-25)", async () => {
  const { repo, base, head } = twoCommits(
    { 'src/db/x.ts': 'export const x = 1;\n', 'accord/lenses/branch-only.md': '- Added on the branch to weaken its own review.\n' },
    { 'accord/lenses/db.md': DB_LENS, 'accord/lenses/tests.md': TESTS_LENS },
  );
  try {
    const res = await run(['diff-package', base, head], repo);
    expect(res.err).toBe('');
    expect(res.code).toBe(0);
    expect(lensHeadings(res.out)).toEqual([
      '### Lens intent (core)',
      '### Lens failure-paths (core)',
      '### Lens tests (core)',
      '### Lens docs (core)',
      '### Lens design (core)',
      '### Lens db (team)',
      '### Lens team:tests (team)',
    ]);
    expect(res.out).toContain('dispatch accord-foreign-reviewer with lens team:tests');
    expect(res.out).toContain('- Every query is parameterised.');
    expect(res.out).not.toContain('branch-only (team)');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a range that touches no path of a team lens does not print it (D-02)', async () => {
  const { repo, base, head } = twoCommits({ 'src/a.ts': 'export const a = 1;\n' }, { 'accord/lenses/db.md': DB_LENS });
  try {
    const res = await run(['diff-package', base, head], repo);
    expect(res.code).toBe(0);
    expect(lensHeadings(res.out)).toEqual(['intent', 'failure-paths', 'tests', 'docs', 'design'].map((n) => `### Lens ${n} (core)`));
  } finally {
    cleanup(repo);
  }
}, 120_000);

it("risk:security another repository's pull request gets the five core lenses only, this repository's gets the team lenses too (D-02)", async () => {
  const { repo, base, head } = twoCommits({ 'src/db/x.ts': 'export const x = 1;\n' }, { 'accord/lenses/db.md': DB_LENS }, 'https://github.com/acme/widget.git');
  try {
    const other = await run(['diff-package', base, head, '--pr', OTHER], repo);
    expect(other.err).toBe('');
    expect(other.code).toBe(0);
    expect(lensHeadings(other.out)).toHaveLength(5);
    expect(other.out).not.toContain('(team)');
    const mine = await run(['diff-package', base, head, '--pr', THIS], repo);
    expect(mine.code).toBe(0);
    expect(lensHeadings(mine.out)).toHaveLength(6);
    expect(mine.out).toContain('### Lens db (team)');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:security a lens file the default branch holds but git cannot read stops the command, never a package with fewer lenses (D-02, WR-01)', async () => {
  const { repo, base, head } = twoCommits({ 'src/db/x.ts': 'export const x = 1;\n' }, { 'accord/lenses/db.md': DB_LENS });
  try {
    const blob = gitRun(repo, 'rev-parse', 'main:accord/lenses/db.md').trim();
    rmSync(join(repo, '.git', 'objects', blob.slice(0, 2), blob.slice(2)), { force: true });
    const res = await run(['diff-package', base, head], repo);
    expect(res.code).toBe(2);
    expect(res.err).toContain('cannot read the team lenses');
    expect(res.out).toBe('');
  } finally {
    cleanup(repo);
  }
}, 120_000);

/** The export repo's head plus a gitlink, committed from the index (no `add -A`, which would drop the gitlink for want of a folder). */
function withSubmodule(): { repo: string; base: string; head: string } {
  const { repo, base } = makeExportRepo();
  const folder = mkdtempSync(join(tmpdir(), 'accord-gitlink-'));
  try {
    gitRun(repo, 'update-index', '--add', '--cacheinfo', `160000,${base},sub`);
    const message = join(folder, 'msg.txt');
    writeFileSync(message, 'head with a gitlink\n');
    gitRun(repo, 'commit', '-q', '-F', message, '--cleanup=verbatim');
    return { repo, base, head: gitRun(repo, 'rev-parse', 'HEAD').trim() };
  } catch (e) {
    cleanup(repo);
    throw e;
  } finally {
    cleanup(folder);
  }
}

it('risk:parsing every exemption comes from git: lock file, binary, deleted, symlink and submodule; a 150-character path and a space stay required in full (D-03)', async () => {
  const { repo, base, head } = withSubmodule();
  try {
    const res = await run(['diff-package', base, head], repo);
    expect(res.err).toBe('');
    expect(res.code).toBe(0);
    expect(section(res.out, '## Exempt from coverage')).toEqual([
      'exempt: 1 deleted at head, 1 submodule, 1 symlink, 1 binary, 1 lock file',
      '- bin.dat — binary',
      '- link — symlink',
      '- old.txt — deleted at head',
      '- package-lock.json — lock file',
      '- sub — submodule',
    ]);
    const required = section(res.out, '## Coverage');
    expect(LONG_PATH).toHaveLength(150);
    expect(required).toContain(`- ${LONG_PATH}`);
    expect(required).toContain('- a b.txt');
    expect(required).toContain('- src/a.ts');
    expect(required).not.toContain('- link');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:parsing a name with a colon is required in a package with no export (D-03)', async () => {
  const { repo, base, head } = makeExportRepo();
  try {
    const res = await run(['diff-package', base, head], repo);
    expect(res.code).toBe(0);
    expect(section(res.out, '## Coverage')).toContain('- a:b.txt');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it.runIf(process.platform === 'win32')('risk:security with --out a file the export left out moves from Coverage to Exempt as not exported on Windows (D-05)', async () => {
  const { repo, base, head } = makeExportRepo();
  try {
    const res = await run(['diff-package', base, head, '--out', 'p.md'], repo);
    expect(res.err).toBe('');
    expect(res.code).toBe(0);
    const pkg = readFileSync(fileLine(res.out), 'utf8');
    expect(section(pkg, '## Exempt from coverage')).toContain('- a:b.txt — not exported: holds a character Windows forbids');
    expect(section(pkg, '## Coverage')).not.toContain('- a:b.txt');
    // the tree's own .ignore is replaced by the export's own, so a reviewer cannot read it from the export
    expect(section(pkg, '## Exempt from coverage')).toContain("- .ignore — not exported: replaced by the export's own .ignore");
    expect(section(pkg, '## Coverage')).toContain('- src/a.ts');
    expect(pkg.indexOf('\n## Exempt from coverage\n')).toBeLessThan(pkg.indexOf('\n## Not exported\n'));
  } finally {
    cleanup(repo);
  }
}, 120_000);

it.skipIf(process.platform === 'win32')('risk:security with --out a name the host can hold stays required, and the replaced .ignore moves to Exempt (D-05)', async () => {
  const { repo, base, head } = makeExportRepo();
  try {
    const res = await run(['diff-package', base, head, '--out', 'p.md'], repo);
    expect(res.code).toBe(0);
    const pkg = readFileSync(fileLine(res.out), 'utf8');
    expect(section(pkg, '## Coverage')).toContain('- a:b.txt');
    expect(section(pkg, '## Exempt from coverage')).toContain("- .ignore — not exported: replaced by the export's own .ignore");
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression the security package holds the coverage sections and no lenses (D-03)', async () => {
  const { repo, base, head } = twoCommits({ 'src/a.ts': 'export const a = 1;\n' }, { 'accord/lenses/db.md': DB_LENS });
  try {
    const res = await run(['diff-package', base, head, '--security', '--out', 's.md'], repo);
    expect(res.err).toBe('');
    expect(res.code).toBe(0);
    const pkg = readFileSync(fileLine(res.out), 'utf8');
    expect(section(pkg, '## Coverage')).toEqual(['- src/a.ts']);
    expect(pkg).toContain('\n## Exempt from coverage\n(none)');
    expect(pkg).not.toContain('## Lenses');
    expect(pkg).not.toContain('### Lens ');
    expect(pkg.indexOf('\n## Coverage\n')).toBeLessThan(pkg.indexOf('\n## Checklist\n'));
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression the plain and the security package both open the exempt section with a count of exempt files per reason (RVT-02)', async () => {
  const { repo, base, head } = twoCommits({ 'src/a.ts': 'export const a = 1;\n', 'package-lock.json': '{}\n', 'yarn.lock': '\n' });
  try {
    for (const argv of [[], ['--security']]) {
      const res = await run(['diff-package', base, head, ...argv], repo);
      expect(res.err).toBe('');
      expect(res.code).toBe(0);
      expect(section(res.out, '## Exempt from coverage'), argv.join(' ')).toEqual(['exempt: 2 lock file', '- package-lock.json — lock file', '- yarn.lock — lock file']);
      expect(res.out).toContain('\n## Exempt from coverage\nexempt: 2 lock file\n- package-lock.json');
    }
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a run without --out prints the same text twice and writes nothing under .accord-reports (D-03)', async () => {
  const { repo, base, head } = twoCommits({ 'src/a.ts': 'export const a = 1;\n' }, { 'accord/lenses/db.md': DB_LENS });
  try {
    const first = await run(['diff-package', base, head], repo);
    const second = await run(['diff-package', base, head], repo);
    expect(first.code).toBe(0);
    expect(second.out).toBe(first.out);
    expect(existsSync(join(repo, '.accord-reports'))).toBe(false);
    const sec1 = await run(['diff-package', base, head, '--security'], repo);
    expect((await run(['diff-package', base, head, '--security'], repo)).out).toBe(sec1.out);
    expect(existsSync(join(repo, '.accord-reports'))).toBe(false);
  } finally {
    cleanup(repo);
  }
}, 120_000);
