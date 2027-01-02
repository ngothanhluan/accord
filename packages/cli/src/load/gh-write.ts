// The one place accord sends something new to GitHub. Every endpoint stands in a list, a call that is not on it is refused before `gh` runs, and a test pins the list, so a new write cannot come in unread. The older
// writes of a pull request's own body, base and state (`gh pr edit`, `pr create`, `pr ready`) stay where they are.
import { rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { FULL_SHA, REVIEW_LEVELS } from '@accord-dev/accord-core';
import type { ReviewLevel } from '@accord-dev/accord-core';
import { UsageError } from './fs.js';
import { ghRun } from './gh.js';
import { gitDirsOf } from './gitdir.js';

const REPOSITORY = String.raw`[A-Za-z0-9][A-Za-z0-9_-]{0,38}\/[A-Za-z0-9._-]{1,100}`;
const NUMBER = String.raw`[1-9][0-9]{0,8}`;

/** What a thread's node id is made of; anything else is not passed on. */
const NODE_ID = /^[A-Za-z0-9_=-]{1,200}$/;
/** The one change made through GraphQL. The text is fixed, and the id goes beside it as a variable, so nothing is written into the query. */
const RESOLVE = 'mutation($id:ID!){resolveReviewThread(input:{threadId:$id}){thread{isResolved}}}';

/** Every write of this module: a REST endpoint as its method and the pattern its path has to match, a GraphQL change by its name. */
export const GH_WRITES: readonly { method: 'POST' | 'mutation'; path: RegExp }[] = [
  { method: 'POST', path: new RegExp(`^repos/${REPOSITORY}/pulls/${NUMBER}/comments/[1-9][0-9]{0,19}/replies$`) },
  { method: 'POST', path: new RegExp(`^repos/${REPOSITORY}/issues/${NUMBER}/comments$`) },
  { method: 'POST', path: new RegExp(`^repos/${REPOSITORY}/pulls/${NUMBER}/reviews$`) },
  { method: 'POST', path: new RegExp(`^repos/${REPOSITORY}/pulls/${NUMBER}/copilot-code-review$`) },
  { method: 'mutation', path: /^resolveReviewThread$/ },
];

function listed(method: string, path: string): void {
  if (!GH_WRITES.some((w) => w.method === method && w.path.test(path))) throw new Error('accord makes no such write to GitHub: ' + method + ' ' + path);
}

/**
 * One write of `body` as the field `body` of a listed endpoint; returns the id GitHub gave the new comment, or undefined when it printed none. With `named`, the answer is also asked for the login it was posted under,
 * which `named` is given. The text goes in a file this function writes in the git directory and
 * removes: `-F` reads the file an `@` names, so no other text is ever given to it; `fields` are the other arguments, each given with `-f`. Throws what `gh` throws.
 */
function write(root: string, env: NodeJS.ProcessEnv, method: string, path: string, body: string, fields: string[] = [], named?: (login: string) => void): number | undefined {
  listed(method, path);
  const dirs = gitDirsOf(root);
  if (dirs === undefined) throw new UsageError('the git directory of this checkout cannot be read');
  const file = resolve(join(dirs.gitDir, `accord-reply-${process.pid}.md`)).replace(/\\/g, '/');
  writeFileSync(file, body);
  try {
    const answer = ghRun(root, ['api', path, '--method', method, ...fields, '-F', `body=@${file}`, '--jq', named === undefined ? '.id' : '.id, .user.login'], env);
    const [id, login] = answer.trim().split(/\r?\n/);
    if (login !== undefined) named?.(login);
    return /^[1-9][0-9]{0,19}$/.test(id) ? Number(id) : undefined;
  } finally {
    rmSync(file, { force: true });
  }
}

/** A reply in the review thread that `comment`, its first comment, opened. */
export const postThreadReply = (root: string, env: NodeJS.ProcessEnv, repo: string, pr: number, comment: string, body: string, named?: (login: string) => void): number | undefined =>
  write(root, env, 'POST', `repos/${repo}/pulls/${pr}/comments/${comment}/replies`, body, [], named);

/** A comment on the conversation of a pull request. */
export const postIssueComment = (root: string, env: NodeJS.ProcessEnv, repo: string, pr: number, body: string, named?: (login: string) => void): number | undefined =>
  write(root, env, 'POST', `repos/${repo}/issues/${pr}/comments`, body, [], named);

/** A review of `body` on the commit `commit`. It is a comment and never a verdict on the pull request: the event is written here, and no caller chooses it. */
export function postReview(root: string, env: NodeJS.ProcessEnv, repo: string, pr: number, commit: string, body: string): number | undefined {
  if (!FULL_SHA.test(commit)) throw new Error('a review is posted on a full commit sha');
  return write(root, env, 'POST', `repos/${repo}/pulls/${pr}/reviews`, body, ['-f', `commit_id=${commit}`, '-f', 'event=COMMENT']);
}

/**
 * The one call that asks Copilot for a review of pull request `pr`, which its owner pays for. `level` is one of the words GitHub takes, and the request names none without it. Throws what `gh` throws.
 */
export function requestBotReview(root: string, env: NodeJS.ProcessEnv, repo: string, pr: number, level?: ReviewLevel): void {
  const path = `repos/${repo}/pulls/${pr}/copilot-code-review`;
  listed('POST', path);
  if (level !== undefined && !REVIEW_LEVELS.includes(level)) throw new Error('that is no level of a review');
  ghRun(root, ['api', path, '--method', 'POST', ...(level === undefined ? [] : ['-f', `review_effort=${level}`])], env);
}

/** Resolve the review thread GraphQL knows as `nodeId`. Throws what `gh` throws, and when the answer does not say that the thread is resolved. */
export function resolveThread(root: string, env: NodeJS.ProcessEnv, repo: string, nodeId: string): void {
  listed('mutation', 'resolveReviewThread');
  if (!NODE_ID.test(nodeId)) throw new Error('GitHub named the thread in a form accord does not pass on');
  const done = ghRun(root, ['api', 'graphql', '-f', `id=${nodeId}`, '-f', `query=${RESOLVE}`, '--jq', '.data.resolveReviewThread.thread.isResolved'], env, repo);
  if (done.trim() !== 'true') throw new Error('GitHub did not say that the thread is resolved');
}
