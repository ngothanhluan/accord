// Onboarding reads at most MAX_REFS refs, and the progress copies accord keeps under refs/remotes/origin-accord/ are no branches: they must not use the cap. A clone with many progress refs
// used to lose real branches from the count, because the cap was applied before the progress refs were filtered out. Refs are created with one `git update-ref --stdin` call, so 500 of them cost
// one process.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { branchNames, MAX_REFS } from '../src/load/detect.js';
import { cleanup } from './helpers/repo.js';

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) cleanup(dir);
});

function git(dir: string, args: string[], input?: string): string {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'] });
}

/** A repository in its own temporary folder with `origin` and `upstream` configured, no local branch, and the given refs (full names) all pointing at one commit. */
function repoWith(refs: string[]): string {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'accord-refcap-')));
  made.push(dir);
  git(dir, ['init', '-q', '-b', 'main']);
  for (const [k, v] of [['user.email', 'fixture@example.invalid'], ['user.name', 'fixture'], ['commit.gpgsign', 'false'], ['gc.auto', '0']]) git(dir, ['config', k, v]);
  git(dir, ['commit', '-q', '--allow-empty', '-m', 'one']);
  const sha = git(dir, ['rev-parse', 'HEAD']).trim();
  git(dir, ['remote', 'add', 'origin', 'https://example.invalid/acme/svc.git']);
  git(dir, ['remote', 'add', 'upstream', 'https://example.invalid/acme/upstream.git']);
  git(dir, ['update-ref', '--stdin'], refs.map((r) => `create ${r} ${sha}\n`).join(''));
  git(dir, ['update-ref', '-d', 'refs/heads/main']);
  return dir;
}

const numbered = (prefix: string, n: number): string[] => Array.from({ length: n }, (_, i) => `${prefix}${String(i).padStart(4, '0')}`);

it('risk:regression the cap is 500, and a repository holding exactly that many real branches plus progress refs is read in full', () => {
  expect(MAX_REFS).toBe(500);
  const dir = repoWith([...numbered('refs/remotes/origin-accord/ST-', 50), ...numbered('refs/remotes/origin/b-', MAX_REFS)]);
  const names = branchNames(dir, 'main');
  expect(names).toHaveLength(MAX_REFS);
  expect(names).toEqual(expect.arrayContaining(['b-0000', 'b-0499']));
  expect(names.some((n) => n.startsWith('ST-') || n.includes('origin-accord'))).toBe(false);
});

it('risk:regression one real branch more than the cap reads the cap, and a progress ref is still no branch', () => {
  const dir = repoWith([...numbered('refs/remotes/origin-accord/ST-', 50), ...numbered('refs/remotes/origin/b-', MAX_REFS + 1)]);
  const names = branchNames(dir, 'main');
  expect(names).toHaveLength(MAX_REFS);
  expect(names.some((n) => n.startsWith('ST-'))).toBe(false);
});

it('risk:regression the branches of a second configured remote are read too, next to the local ones', () => {
  const dir = repoWith(['refs/heads/feature/local-1', 'refs/remotes/origin/feature/one', 'refs/remotes/upstream/feature/two', 'refs/remotes/origin-accord/ST-1']);
  expect(branchNames(dir, 'main').sort()).toEqual(['feature/local-1', 'feature/one', 'feature/two']);
});
