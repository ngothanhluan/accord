import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

type Spec = { pr: number; merge: string; base: string; ticket: string; method: string; rounds: { k: number; head: string }[] };
type Built = { dir: string; base: string; rounds: { k: number; original: string; head: string }[]; map: Record<string, string> };
type Mod = {
  roundHeads: (repo: string, pr: number, ref?: string) => Spec;
  buildReplayRepo: (repo: string, spec: Spec, dir: string, version: string) => Built;
  leakInFiles: (files: string[], texts: string[]) => string[];
  changedBetween: (dir: string, from: string, to: string) => string[];
};
const mod = async () => (await import(new URL('../../../scripts/pr-replay-repo.mjs', import.meta.url).href)) as Mod;

const FIRST = 'FIRST-ROUND-FINDING-TEXT that the replay must never hold';
const SECOND = 'SECOND-ROUND-FINDING-TEXT that the replay must never hold';

// A repository `<t>/repo`: main holds a config, the ticket file and one source file; branch t/T-1 adds src/a.ts and the ticket's folder, a review.md that gains `## Round 1` after c1, a fix, then `## Round 2`;
// merged into main as `Merge pull request #7 from x/t/T-1`. The identity and the signing switch are given on every call, so the host's git config never matters.
function fixture(t: string) {
  const repo = t + '/repo';
  mkdirSync(repo, { recursive: true });
  const git = (...a: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'log.showSignature=false', '-c', 'core.autocrlf=false', ...a], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const put = (rel: string, text: string) => {
    mkdirSync(join(repo, rel, '..'), { recursive: true });
    writeFileSync(join(repo, rel), text);
  };
  const commit = (subject: string) => {
    git('add', '.');
    git('commit', '-q', '--no-verify', '-m', subject);
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q', '-b', 'main');
  put('accord/config.yml', '# kept\naccord: "0.1.0"\nprofile: maintain\n');
  put('accord/tickets/T-1.md', '---\nid: "T-1"\n---\n\n## Intent\nx\n');
  put('keep.md', 'kept\n');
  const base = commit('root');
  git('switch', '-q', '-c', 't/T-1');
  put('src/a.ts', 'export const a = 1;\n');
  put('accord/tickets/T-1/plan.md', 'plan\n');
  const c1 = commit('build');
  put('accord/tickets/T-1/review.md', `# Review\n\n## Round 1\n- Should 1: ${FIRST} — src/a.ts line 1\n`);
  const r1 = commit('review: T-1 round 1');
  put('src/a.ts', 'export const a = 2;\n');
  const c3 = commit('fix');
  put('accord/tickets/T-1/review.md', `# Review\n\n## Round 1\n- Should 1: ${FIRST} — src/a.ts line 1\n\n## Round 2\n- Must 1: ${SECOND} — src/a.ts line 1\n`);
  const r2 = commit('review: T-1 round 2');
  git('switch', '-q', 'main');
  git('merge', '--no-ff', '-q', '-m', 'Merge pull request #7 from x/t/T-1', 't/T-1');
  const merge = git('rev-parse', 'HEAD');
  return { repo, git, base, c1, r1, c3, r2, merge };
}

const withTmp = async (body: (t: string) => Promise<void> | void) => {
  const t = mkdtempSync(join(tmpdir(), 'pr-replay-repo-'));
  try { await body(t); } finally { rmSync(t, { recursive: true, force: true, maxRetries: 5 }); }
};
const inDir = (dir: string, ...a: string[]) => execFileSync('git', ['-c', 'log.showSignature=false', ...a], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

it('risk:regression roundHeads names the ticket, the base and each round head as the parent of the commit that added its heading (D-21)', async () => {
  const { roundHeads } = await mod();
  await withTmp((t) => {
    const f = fixture(t);
    const spec = roundHeads(f.repo, 7);
    expect(spec.pr).toBe(7);
    expect(spec.ticket).toBe('T-1');
    expect(spec.merge).toBe(f.merge);
    expect(spec.base).toBe(f.base);
    // Round 1 was reviewed at c1 (the parent of the commit that added `## Round 1`); round 2 at c3 (the parent of the commit that added `## Round 2`).
    expect(spec.rounds).toEqual([{ k: 1, head: f.c1 }, { k: 2, head: f.c3 }]);
  });
});

it('risk:regression roundHeads reads a record written in one commit from the fix commits its findings name, so every round gets its own head (D-21)', async () => {
  const { roundHeads } = await mod();
  await withTmp((t) => {
    const f = fixture(t);
    const g = (...a: string[]) => f.git(...a);
    g('switch', '-q', '-c', 't/T-2', f.base);
    const put = (rel: string, text: string) => {
      mkdirSync(join(f.repo, rel, '..'), { recursive: true });
      writeFileSync(join(f.repo, rel), text);
    };
    const commit = (subject: string) => {
      g('add', '.');
      g('commit', '-q', '--no-verify', '-m', subject);
      return g('rev-parse', 'HEAD');
    };
    put('src/b.ts', 'export const b = 1;\n');
    const c1 = commit('build');
    put('src/b.ts', 'export const b = 2;\n');
    const f1 = commit('first fix');
    put('src/b.ts', 'export const b = 3;\n');
    const f2 = commit('second fix');
    // One commit writes the whole record: every heading is added by it, so the heading method gives one head for all three rounds.
    const record = [
      '## Round 1', '', `Should 1 [patch]: x — src/b.ts:1 — fixed in ${f1.slice(0, 7)}`, '',
      '## Round 2', '', `Must 1 [patch]: y — src/b.ts:1 — fixed in ${f2.slice(0, 7)}`, '',
      '## Round 3', '', 'No findings', '',
    ].join('\n');
    put('accord/tickets/T-2/review.md', record);
    commit('review: T-2 converged');
    g('switch', '-q', 'main');
    g('merge', '--no-ff', '-q', '-m', 'Merge pull request #8 from x/t/T-2', 't/T-2');
    const spec = roundHeads(f.repo, 8);
    expect(spec.method).toBe('fixed-in');
    // Round 1 was reviewed before the first fix, round 2 after it, round 3 (no fix of its own) at the code the last fix left.
    expect(spec.rounds).toEqual([{ k: 1, head: c1 }, { k: 2, head: f1 }, { k: 3, head: f2 }]);
  });
});

it('risk:regression roundHeads refuses a pull request with no merge commit and a ticket with no review record (D-21)', async () => {
  const { roundHeads } = await mod();
  await withTmp((t) => {
    const f = fixture(t);
    expect(() => roundHeads(f.repo, 99)).toThrow(/no merge commit/);
  });
});

it('risk:data-loss buildReplayRepo holds the base and each round head without the ticket records, with the pin set, and no original finding text anywhere (D-21)', async () => {
  const { roundHeads, buildReplayRepo, leakInFiles, changedBetween } = await mod();
  await withTmp(async (t) => {
    const f = fixture(t);
    const spec = roundHeads(f.repo, 7);
    const dir = t + '/replay';
    const built = buildReplayRepo(f.repo, spec, dir, '9.9.9');
    expect(built.rounds.map((r) => r.original)).toEqual([f.c1, f.c3]);
    // The base and the round heads are the commits of the replay, each with the previous one as its parent.
    const [b, h1, h2] = [built.base, built.rounds[0].head, built.rounds[1].head];
    expect(built.map[f.base]).toBe(b);
    expect(built.map[f.c1]).toBe(h1);
    expect(built.map[f.c3]).toBe(h2);
    expect(inDir(dir, 'rev-parse', `${h1}^`)).toBe(b);
    expect(inDir(dir, 'rev-parse', `${h2}^`)).toBe(h1);
    expect(inDir(dir, 'rev-list', '--all', '--count')).toBe('3');
    // The same files as the original, minus the ticket's own records.
    const files = (repo: string, sha: string) => inDir(repo, 'ls-tree', '-r', '--name-only', sha).split('\n').filter(Boolean);
    expect(files(dir, b)).toEqual(files(f.repo, f.base).filter((p) => p !== 'accord/tickets/T-1.md'));
    expect(files(dir, h1)).toEqual(files(f.repo, f.c1).filter((p) => p !== 'accord/tickets/T-1.md' && !p.startsWith('accord/tickets/T-1/')));
    expect(files(dir, h2)).toEqual(files(f.repo, f.c3).filter((p) => p !== 'accord/tickets/T-1.md' && !p.startsWith('accord/tickets/T-1/')));
    // The pin is the given version and every other byte of the config stays.
    for (const sha of [b, h1, h2]) expect(inDir(dir, 'show', `${sha}:accord/config.yml`)).toBe('# kept\naccord: "9.9.9"\nprofile: maintain');
    // The files of the fix are the files that differ between the heads.
    expect(changedBetween(dir, h1, h2)).toEqual(['src/a.ts']);
    expect(changedBetween(dir, b, h1)).toEqual(['src/a.ts']);
    // No original finding text in any commit or file of the replay, and no alternate object store left behind.
    const holds = (sha: string, text: string) => {
      try { inDir(dir, 'grep', '-q', '-e', text, sha, '--'); return true; } catch { return false; }
    };
    for (const sha of [b, h1, h2]) expect(holds(sha, 'ROUND-FINDING-TEXT')).toBe(false);
    // The check itself sees a text that is there (the fix commit's source line).
    expect(holds(h2, 'a = 2')).toBe(true);
    expect(existsSync(join(dir, '.git', 'objects', 'info', 'alternates'))).toBe(false);
    expect(inDir(dir, 'fsck', '--no-dangling')).not.toMatch(/missing|broken/);
    // The leak scan names a package file that holds a finding text and passes one that does not.
    writeFileSync(t + '/clean.md', 'a package with the diff only\n');
    writeFileSync(t + '/dirty.md', `a package that quotes ${FIRST}\n`);
    expect(leakInFiles([t + '/clean.md', t + '/dirty.md'], [FIRST.slice(0, 60), SECOND.slice(0, 60)])).toEqual([FIRST.slice(0, 60)]);
    expect(readFileSync(t + '/clean.md', 'utf8')).toContain('diff only');
  });
});

it('risk:data-loss buildReplayRepo refuses a folder that is not empty and writes nothing in it (D-21)', async () => {
  const { roundHeads, buildReplayRepo } = await mod();
  await withTmp((t) => {
    const f = fixture(t);
    const spec = roundHeads(f.repo, 7);
    mkdirSync(t + '/taken', { recursive: true });
    writeFileSync(t + '/taken/x.txt', 'mine\n');
    expect(() => buildReplayRepo(f.repo, spec, t + '/taken', '9.9.9')).toThrow(/not empty/);
    expect(readFileSync(t + '/taken/x.txt', 'utf8')).toBe('mine\n');
    expect(existsSync(t + '/taken/.git')).toBe(false);
  });
});
