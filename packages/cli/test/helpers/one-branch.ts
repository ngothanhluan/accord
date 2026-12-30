// A clone of one branch, the case in which `git fetch origin` never brings the default branch, and the commands accord names for it run as printed.
import { execSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'vitest';
import { gitRun } from './repo.js';

/** A clone with `--single-branch` of `t/T-1` of an origin whose default branch is main; `repo` holds that branch and origin/main. The temporary folder is pushed on `dirs`. */
export function cloneOfOneBranch(repo: string, dirs: string[]): string {
  const root = mkdtempSync(join(tmpdir(), 'accord-one-'));
  dirs.push(root);
  const origin = join(root, 'origin.git');
  gitRun(repo, 'init', '-q', '--bare', '-b', 'main', origin);
  gitRun(repo, 'push', '-q', origin, 'refs/remotes/origin/main:refs/heads/main', 't/T-1');
  const clone = join(root, 'clone');
  gitRun(repo, 'clone', '-q', '--single-branch', '--branch', 't/T-1', origin, clone);
  return clone;
}

/** Runs the three commands `message` names, in its order and as it spells them, with main for `<default branch>`, and checks that origin's default branch is known afterwards. */
export function runNamed(message: string, clone: string): void {
  const named = message.match(/git (?:remote set-branches|fetch|remote set-head)[^,()\r\n]*/g) ?? [];
  expect(named, message).toEqual(['git remote set-branches --add origin <default branch>', 'git fetch origin', 'git remote set-head origin -a']);
  for (const command of named) execSync(command.replace('<default branch>', 'main'), { cwd: clone, stdio: 'pipe' });
  expect(gitRun(clone, 'symbolic-ref', 'refs/remotes/origin/HEAD').trim()).toBe('refs/remotes/origin/main');
}
