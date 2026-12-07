// scripts/release-notes.mjs prints one version's notes from CHANGELOG.md (D-08): the body of the release's
// `## <x.y.z> — <date>` section, with `--tag` the tag message's first line, and one line on stderr for a refusal.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const script = join(root, 'scripts', 'release-notes.mjs');
const made: string[] = [];
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** Runs the script at `at` (default the repository's own) and returns what it printed. */
const notes = (args: string[], at = script): { code: number | null; out: string; err: string } => {
  const run = spawnSync(process.execPath, [at, ...args], { encoding: 'utf8', cwd: tmpdir() });
  return { code: run.status, out: run.stdout, err: run.stderr };
};

/** A temporary repository layout: scripts/release-notes.mjs beside a CHANGELOG.md written by the test. */
const layout = (changelog: string): string => {
  const dir = mkdtempSync(join(tmpdir(), 'accord-notes-'));
  made.push(dir);
  mkdirSync(join(dir, 'scripts'));
  copyFileSync(script, join(dir, 'scripts', 'release-notes.mjs'));
  writeFileSync(join(dir, 'CHANGELOG.md'), changelog, 'utf8');
  return join(dir, 'scripts', 'release-notes.mjs');
};

it('risk:regression a release version prints its CHANGELOG section, with --tag after the subject line, and an output path writes the same text (D-08)', () => {
  const plain = notes(['0.30.0']);
  expect(plain.code).toBe(0);
  expect(plain.out.split('\n').find((line) => line.trim() !== '')).toBe('### New');
  expect(plain.out.endsWith('\n')).toBe(true);
  expect(plain.out).not.toContain('## 0.29.1');
  const tagged = notes(['0.30.0', '--tag']);
  expect(tagged.code).toBe(0);
  const lines = tagged.out.split('\n');
  expect(lines[0]).toBe('accord 0.30.0');
  expect(lines[1]).toBe('');
  expect(tagged.out).toBe(`accord 0.30.0\n\n${plain.out}`);
  const prose = notes(['0.4.1']);
  expect(prose.code).toBe(0);
  expect(prose.out).toContain('Discuss stage (from `DISCUSS_FROM`, 0.4.1)');
  expect(prose.out).not.toContain('## 0.4.1');
  const dir = mkdtempSync(join(tmpdir(), 'accord-notes-out-'));
  made.push(dir);
  const file = join(dir, 'tag.txt');
  const written = notes(['0.30.0', '--tag', file]);
  expect(written.code).toBe(0);
  expect(written.out).toBe('');
  expect(readFileSync(file, 'utf8')).toBe(tagged.out);
});

it('risk:regression Unreleased prints the Unreleased section, and a CRLF file with a BOM reads the same (D-08)', () => {
  const body = '### New\n\n- a line\n\n### Fixes\n\n- another\n';
  const text = `# Changelog\n\nintro\n\n## Unreleased\n\n${body}\n## 1.2.3 — 2026-01-01\n\nold\n`;
  const lf = notes(['Unreleased'], layout(text));
  expect(lf.code).toBe(0);
  expect(lf.out).toBe(body);
  const crlf = notes(['Unreleased'], layout(String.fromCharCode(0xfeff) + text.replace(/\n/g, '\r\n')));
  expect(crlf.code).toBe(0);
  expect(crlf.out).toBe(body);
  const old = notes(['1.2.3'], layout(text));
  expect(old.out).toBe('old\n');
});

it('risk:security a version with no section, or not a version, exits 1 with one stderr line and prints nothing (D-08, T-13-21)', () => {
  for (const arg of ['9.9.9', '1.0;rm', '../x', '0.30', '', 'v0.30.0', '0.30.0\nx']) {
    const run = notes([arg]);
    expect(run.code, `argument ${JSON.stringify(arg)}`).toBe(1);
    expect(run.out, `argument ${JSON.stringify(arg)}`).toBe('');
    expect(run.err.trim().split('\n'), `argument ${JSON.stringify(arg)}`).toHaveLength(1);
    expect(run.err.trim()).not.toBe('');
  }
  const none = notes([]);
  expect(none.code).toBe(1);
  expect(none.out).toBe('');
  const missing = notes(['Unreleased'], layout('# Changelog\n\n## 1.2.3 — 2026-01-01\n\nold\n'));
  expect(missing.code).toBe(1);
  expect(missing.err.trim().split('\n')).toHaveLength(1);
});

it('risk:regression a tag made with the documented command holds exactly the text the script wrote, its ### headings included', () => {
  const dir = mkdtempSync(join(tmpdir(), 'accord-notes-tag-'));
  made.push(dir);
  const file = join(dir, 'tag.txt');
  expect(notes(['0.30.0', '--tag', file]).code).toBe(0);
  const text = readFileSync(file, 'utf8');
  expect(text.split('\n').filter((l) => l.startsWith('### ')), 'the notes hold the three part headings').toEqual(['### New', '### Changes to watch', '### Fixes']);
  const git = (...args: string[]): string => execFileSync('git', ['-c', 'user.name=Tester', '-c', 'user.email=tester@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'release');
  // the command of the Releasing paragraph in docs/design.md
  git('tag', '-a', 'v0.30.0', '--cleanup=verbatim', '-F', file);
  expect(git('tag', '-l', '--format=%(contents)', 'v0.30.0').trimEnd()).toBe(text.trimEnd());
});
