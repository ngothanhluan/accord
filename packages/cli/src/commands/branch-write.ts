// Put text on a new branch cut from origin's default branch and push it, with nothing of the checkout the command runs in written: the one git path of `accord conventions write` and of
// `accord rules|glossary|candidates write`. The branch is made in a temporary worktree at the default branch's tip (queue.ts's pattern: no checkout, a worktree removed in `finally`, no
// `git worktree prune`), holds one commit and is pushed; the skill opens the pull request and never merges it, because these lines become what every executor brief carries.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DEFAULT_SUBJECTS, prTitleProblem, renderSubject } from '@accord-dev/accord-core';
import type { SubjectName } from '@accord-dev/accord-core';
import { assertNoLink } from '../guard.js';
import { gitDefaultRef, gitFilesAt, UsageError } from '../load/fs.js';
import { shown } from '../load/script-trust.js';
import type { CommandContext } from '../run.js';
import { existingBranchRefusal, forgetRegistration } from './queue.js';
import { git, gitNoPrompt, gitOk } from './worktree.js';

/** The closing phrase of every refusal made before anything is written or pushed. */
export const NOTHING = ' - nothing was written or pushed';

const firstLine = (err: unknown): string => String((err as { stderr?: string }).stderr ?? err).trim().split('\n')[0];

export interface BranchWrite {
  /** The command as a person types it after `accord`, such as `conventions write`, named in the refusals. */
  command: string;
  /** The subject kind of the commit and the text that takes the place of its `{id}`. */
  kind: SubjectName;
  id: string;
  branch: string;
  /** The start of the name of the temporary folder, so a test can see that none is left. */
  folder: string;
  /** Who is committed, in the sentence naming the commit when the push fails: `the conventions are`. */
  committed: string;
  /** The paths read from the default branch and handed to `files` (absent paths are left out of what it gets). */
  paths: readonly string[];
  /** From the default branch's texts (and its short name, such as `main`) to the texts to write, by path; it throws a UsageError to refuse and writes nothing itself. */
  files: (onDefault: Record<string, string>, defaultName: string) => Record<string, string>;
  /** Lines printed after the push and before `branch:`, evaluated once the files exist. */
  afterPush?: () => string;
}

/** Writes the files on `branch` as one commit over origin's default branch and pushes it, printing `branch:`, `base:` and `title:`; every refusal comes before anything is written. */
export function writeOnNewBranch(ctx: CommandContext, job: BranchWrite): number {
  const root = ctx.root;
  // the skill passes this title to a quoted `gh pr create --title`, so it is judged as `accord pr` judges a title, before anything is fetched, written or pushed
  const subject = renderSubject(ctx.snapshot.config, job.kind, job.id);
  const unfit = prTitleProblem(subject);
  if (unfit !== undefined) {
    const key = `commits.subjects.${job.kind}`;
    throw new UsageError(`${unfit.split(' - fix:')[0]} (${key} renders ${shown(subject)}) - fix: change ${key} in accord/config.yml to a template without it (accord config set ${key} '${DEFAULT_SUBJECTS[job.kind]}')${NOTHING}`);
  }

  if (!gitOk(root, ['remote', 'get-url', 'origin'])) throw new UsageError(`no origin remote - accord ${job.command} pushes its branch there${NOTHING}`);
  try {
    gitNoPrompt(root, ['fetch', '--no-prune', 'origin'], undefined, ctx.ssh);
  } catch (err) {
    throw new UsageError('fetch from origin failed: ' + firstLine(err) + NOTHING);
  }
  const ref = gitDefaultRef(root);
  if (ref === undefined) throw new UsageError('no origin/main in this clone - run git fetch origin, then try again' + NOTHING);
  const short = ref.replace('refs/remotes/origin/', '');
  const base = git(root, ['rev-parse', ref]).trim();
  const branch = job.branch;
  if (!gitOk(root, ['check-ref-format', '--branch', branch])) throw new UsageError(`${branch} is not a valid branch name` + NOTHING);
  let onOrigin: string;
  try {
    onOrigin = gitNoPrompt(root, ['ls-remote', 'origin', 'refs/heads/' + branch], undefined, ctx.ssh).trim();
  } catch (err) {
    throw new UsageError('could not read the branches of origin: ' + firstLine(err) + NOTHING);
  }
  if (onOrigin !== '') {
    throw new UsageError(`${branch} already exists on origin - merge or close that pull request first, or delete the branch with git push origin --delete ${branch}, then try again` + NOTHING);
  }
  const here = existingBranchRefusal(root, branch, NOTHING);
  if (here !== undefined) throw new UsageError(here);

  // the files as the default branch has them, never this checkout's copy
  const write = job.files(gitFilesAt(root, ref, job.paths), short);

  // the real path: git records the long form of a Windows short path, and forgetRegistration compares paths
  const folder = realpathSync.native(mkdtempSync(join(tmpdir(), job.folder)));
  const wt = join(folder, 'wt');
  let sha: string;
  try {
    git(root, ['worktree', 'add', '--detach', wt, base]);
    for (const [path, body] of Object.entries(write)) {
      // the worktree holds what the default branch holds, links included: a linked folder or file is refused before anything is written through it
      assertNoLink(wt, path);
      const target = join(wt, ...path.split('/'));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, body);
      git(wt, ['add', '--', path]);
    }
    // no hook: the repository's own commit hook has no installed dependencies in a throwaway folder
    git(wt, ['commit', '-q', '--no-verify', '-m', subject]);
    sha = git(wt, ['rev-parse', 'HEAD']).trim();
  } finally {
    let removed = true;
    try {
      git(root, ['worktree', 'remove', '--force', wt]);
    } catch {
      removed = false;
    }
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
    // never `git worktree prune`: it drops every entry whose folder is missing
    if (!removed) forgetRegistration(root, wt);
  }
  try {
    gitNoPrompt(root, ['push', 'origin', sha + ':refs/heads/' + branch], undefined, ctx.ssh);
  } catch (err) {
    throw new UsageError(`${job.committed} committed as ${sha} but the push failed: ${firstLine(err)} - push it with git push origin ${sha}:refs/heads/${branch}`);
  }
  if (job.afterPush !== undefined) ctx.stdout.write(job.afterPush());
  ctx.stdout.write(`branch: ${branch}\nbase: ${short}\ntitle: ${subject}\n`);
  return 0;
}
