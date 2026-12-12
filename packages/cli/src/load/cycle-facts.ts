// The host fact the report of a closed cycle reads: when each ticket was claimed on the default branch. A claim is the commit `claim: <id>` (the team's template and every legacy one) and its time is the
// author time, which a rebase keeps. A ticket whose branch was squash-merged has no claim commit there, so it takes the time its record folder first appeared. Two git processes for any number of tickets.
import { SAFE_ID, subjectsFor } from '@accord-dev/accord-core';
import type { AccordConfig } from '@accord-dev/accord-core';
import { UsageError } from './fs.js';
import { runGitSync } from './git-spawn.js';

const GIT = { encoding: 'utf8' as const, stdio: ['ignore', 'pipe', 'pipe'] as ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, env: { ...process.env, GIT_NO_LAZY_FETCH: '1' } };
const FOLDER_FILE = /^accord\/tickets\/([^/]+)\/./;

/** `time` when it is a finite number and earlier than `known`, so each id keeps its earliest. */
const earlier = (known: number | undefined, time: number): number => (known === undefined || time < known ? time : known);

/**
 * The author time (unix seconds) of the earliest claim commit of each of `ids` on `ref`, matched by the exact subject (subjectsFor, today's template and every legacy one); an id with none there takes
 * the author time of the first commit of `ref` that added a file under accord/tickets/<id>/; an id with neither is left out. An id that fails SAFE_ID is dropped before any subject is built, a
 * subject is only compared and never reaches git, and the one pathspec is literal, so nothing a teammate wrote can change what git is asked.
 */
export function claimTimesAt(root: string, ref: string, ids: readonly string[], config: Pick<AccordConfig, 'commits'> | undefined): Map<string, number> {
  if (ref === '' || ref.startsWith('-')) throw new UsageError('not a revision: ' + ref);
  const wanted = [...new Set(ids.filter((id) => SAFE_ID.test(id)))];
  const times = new Map<string, number>();
  if (wanted.length === 0) return times;
  const bySubject = new Map<string, string[]>();
  for (const id of wanted) {
    for (const subject of subjectsFor(config, 'claim', id)) bySubject.set(subject, [...(bySubject.get(subject) ?? []), id]);
  }
  let claims: string;
  try {
    claims = runGitSync(['-c', 'log.showSignature=false', 'log', '--no-show-signature', '--format=%at%x00%s', ref, '--'], { cwd: root, ...GIT });
  } catch {
    throw new UsageError('git could not read the history of ' + ref);
  }
  for (const line of claims.split('\n')) {
    const [time, subject, ...rest] = line.split('\0');
    const named = subject === undefined || rest.length > 0 ? undefined : bySubject.get(subject);
    if (named === undefined || !Number.isFinite(Number(time))) continue;
    for (const id of named) times.set(id, earlier(times.get(id), Number(time)));
  }
  const without = new Set(wanted.filter((id) => !times.has(id)));
  if (without.size === 0) return times;
  let added: string;
  try {
    added = runGitSync(['-c', 'log.showSignature=false', 'log', '--no-show-signature', '--reverse', '--no-renames', '--diff-filter=A', '--format=%x01%at', '--name-only', '-z', ref, '--', ':(literal)accord/tickets/'], { cwd: root, ...GIT });
  } catch {
    throw new UsageError('git could not read the history of ' + ref);
  }
  // a commit is `\x01<time>` and its paths follow, NUL-separated; the first path of a commit comes after a newline
  const first = new Map<string, number>();
  let time = Number.NaN;
  for (const raw of added.split('\0')) {
    const token = raw.replace(/^\n+/, '');
    if (token.startsWith('\x01')) {
      time = Number(token.slice(1));
      continue;
    }
    const id = FOLDER_FILE.exec(token)?.[1];
    if (id !== undefined && without.has(id) && Number.isFinite(time)) first.set(id, earlier(first.get(id), time));
  }
  for (const [id, at] of first) times.set(id, at);
  return times;
}
