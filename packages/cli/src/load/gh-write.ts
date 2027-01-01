// The one place accord sends something new to GitHub. Every endpoint stands in a list, a call that is not on it is refused before `gh` runs, and a test pins the list, so a new write cannot come in unread. The older
// writes of a pull request's own body, base and state (`gh pr edit`, `pr create`, `pr ready`) stay where they are.
import { rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { UsageError } from './fs.js';
import { ghRun } from './gh.js';
import { gitDirsOf } from './gitdir.js';

const REPOSITORY = String.raw`[A-Za-z0-9][A-Za-z0-9_-]{0,38}\/[A-Za-z0-9._-]{1,100}`;
const NUMBER = String.raw`[1-9][0-9]{0,8}`;

/** Every endpoint this module writes to, as its method and the pattern its path has to match. */
export const GH_WRITES: readonly { method: 'POST'; path: RegExp }[] = [
  { method: 'POST', path: new RegExp(`^repos/${REPOSITORY}/pulls/${NUMBER}/comments/[1-9][0-9]{0,19}/replies$`) },
  { method: 'POST', path: new RegExp(`^repos/${REPOSITORY}/issues/${NUMBER}/comments$`) },
];

/**
 * One write of `body` as the field `body` of a listed endpoint; returns the id GitHub gave the new comment, or undefined when it printed none. The text goes in a file this function writes in the git directory and
 * removes: `-F` reads the file an `@` names, so no other text is ever given to it. Throws what `gh` throws.
 */
function write(root: string, env: NodeJS.ProcessEnv, method: string, path: string, body: string): number | undefined {
  if (!GH_WRITES.some((w) => w.method === method && w.path.test(path))) throw new Error('accord makes no such write to GitHub: ' + method + ' ' + path);
  const dirs = gitDirsOf(root);
  if (dirs === undefined) throw new UsageError('the git directory of this checkout cannot be read');
  const file = resolve(join(dirs.gitDir, `accord-reply-${process.pid}.md`)).replace(/\\/g, '/');
  writeFileSync(file, body);
  try {
    const id = ghRun(root, ['api', path, '--method', method, '-F', `body=@${file}`, '--jq', '.id'], env).trim();
    return /^[1-9][0-9]{0,19}$/.test(id) ? Number(id) : undefined;
  } finally {
    rmSync(file, { force: true });
  }
}

/** A reply in the review thread that `comment`, its first comment, opened. */
export const postThreadReply = (root: string, env: NodeJS.ProcessEnv, repo: string, pr: number, comment: string, body: string): number | undefined => write(root, env, 'POST', `repos/${repo}/pulls/${pr}/comments/${comment}/replies`, body);

/** A comment on the conversation of a pull request. */
export const postIssueComment = (root: string, env: NodeJS.ProcessEnv, repo: string, pr: number, body: string): number | undefined => write(root, env, 'POST', `repos/${repo}/issues/${pr}/comments`, body);
