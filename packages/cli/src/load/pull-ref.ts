// The head of an earlier slice's pull request, fetched from origin into `refs/accord/pull/<n>`: GitHub keeps `refs/pull/<n>/head` after the branch is deleted and after a squash or rebase merge, so a slice
// whose previous branch is gone can still read where its previous slice ended. A leaf of the loader (it imports no command), so slice-size.ts can use it; every failure is "no answer" (undefined).
import { execFileSync } from 'node:child_process';

/** A pull request number the way a person or a ledger line writes it: 1 to 999999999, no sign, point, exponent or leading zero. */
const PULL_NUMBER = /^[1-9][0-9]{0,8}$/;

/** How long one fetch may take; a hung or slow origin falls to the next source instead of holding the command. */
const FETCH_MS = 20_000;

/** How long a failed fetch is remembered, counted from the moment it failed. */
const FAILED_MS = 30_000;

/**
 * Pull requests this process failed to fetch a moment ago, keyed by clone and number (`root + '\0' + n`). An entry counts for FAILED_MS and is never written to disk: `accord pr wait` runs for hours, so origin is asked
 * again once it may answer. `no-ref` is origin answering that it has no such head; `unreachable` is anything else (a slow or down origin, the costly case: up to FETCH_MS a call).
 */
const failedFetches = new Map<string, { why: 'no-ref' | 'unreachable'; at: number }>();

const quiet = { encoding: 'utf8' as const, stdio: ['ignore', 'pipe', 'pipe'] as ['ignore', 'pipe', 'pipe'] };

/** The first word of a shell command line, quotes removed. */
const firstWord = (cmd: string): string => (/^\s*(?:"([^"]*)"|'([^']*)'|(\S+))/.exec(cmd) ?? []).slice(1).find((w) => w !== undefined) ?? '';

/**
 * The `-c` flags and environment that keep a network fetch from ever asking anyone anything. The same rule as the network commands of `accord worktree` (that module cannot be imported here without a cycle):
 * the terminal prompt is off, the credential helper may not open a window, and ssh gets BatchMode only when the command is OpenSSH, so a person's own ssh program is never replaced.
 */
function noPrompt(cwd: string): { flags: string[]; env: NodeJS.ProcessEnv } {
  let configured = '';
  try {
    configured = execFileSync('git', ['config', '--get', 'core.sshCommand'], { cwd, ...quiet }).trim();
  } catch {
    // not set
  }
  const fromEnv = (process.env.GIT_SSH_COMMAND ?? '') !== '';
  const cmd = fromEnv ? (process.env.GIT_SSH_COMMAND as string) : configured;
  const base = firstWord(cmd).split(/[\\/]/).pop()!.toLowerCase();
  let ssh: string | undefined;
  if (cmd !== '') ssh = base === 'ssh' || base === 'ssh.exe' ? cmd + ' -o BatchMode=yes' : undefined;
  else if ((process.env.GIT_SSH ?? '') === '') ssh = 'ssh -o BatchMode=yes';
  return {
    flags: ['-c', 'credential.interactive=never', ...(ssh === undefined ? [] : ['-c', 'core.sshCommand=' + ssh])],
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...(ssh !== undefined && fromEnv ? { GIT_SSH_COMMAND: undefined } : {}) },
  };
}

/** The commit `ref` names in `root`, as a full sha, or undefined. */
function resolves(root: string, ref: string): string | undefined {
  try {
    return execFileSync('git', ['rev-parse', '--verify', '-q', '--end-of-options', ref + '^{commit}'], { cwd: root, ...quiet }).trim() || undefined;
  } catch {
    return undefined;
  }
}

/** The commit pull request `n` was last cached at in `root` (`refs/accord/pull/<n>`), as a full sha, or undefined when `n` is no pull request number or nothing is cached. Reads no network. */
export function cachedPullHead(root: string, n: number | string): string | undefined {
  const text = String(n);
  return PULL_NUMBER.test(text) ? resolves(root, `refs/accord/pull/${text}`) : undefined;
}

/** How a reader asks for a pull request head: `refresh` skips the cached ref and fetches from origin (a cache older than the pull request's head would otherwise stand); `failed` is told why a fetch gave nothing. */
export interface PullHeadOptions {
  refresh?: boolean;
  failed?: (why: 'no-ref' | 'unreachable') => void;
}

/**
 * The commit pull request `n` of origin's repository ended at, as a full sha, or undefined when `n` is no pull request number, origin has no such head, origin cannot be reached within the bound, or the local ref
 * is locked by another run. The head is kept in `refs/accord/pull/<n>` (never pushed, never a branch name, so no branch reader counts it) and read from there on every later call unless `opts.refresh` is set: an earlier slice's pull request
 * only grows, so an older cached head gives an earlier start than a fresh one would, and an earlier start counts more files, never fewer. A fetch that fails tells `opts.failed` whether origin had no such ref or could not be reached
 * (git's message is read in the C locale), so the caller can say why nothing was read.
 * A failed fetch is remembered for about 30 seconds (per clone and number), so a missing or unreachable head costs one fetch for a burst of asks, and a long command such as `accord pr wait` still reads it later.
 * The memory answers only when no head is cached: a later ask then fetches nothing, returns undefined and tells `opts.failed` the remembered reason. `opts.refresh` skips the cached ref and the remembered failure alike,
 * and a fetch that succeeds forgets the failure.
 */
export function fetchPullHead(root: string, n: number | string, opts: PullHeadOptions = {}): string | undefined {
  const text = String(n);
  if (!PULL_NUMBER.test(text)) return undefined;
  const key = root + '\0' + text;
  const local = `refs/accord/pull/${text}`;
  if (opts.refresh !== true) {
    const cached = resolves(root, local);
    if (cached !== undefined) return cached;
    const failed = failedFetches.get(key);
    if (failed !== undefined) {
      const age = Date.now() - failed.at; // below zero: the clock was set back, so the entry says nothing about now
      if (age >= 0 && age < FAILED_MS) {
        opts.failed?.(failed.why); // no head is cached and the fetch failed a moment ago: do not ask origin again
        return undefined;
      }
      failedFetches.delete(key);
    }
  }
  try {
    const { flags, env } = noPrompt(root);
    execFileSync('git', [...flags, 'fetch', '--no-tags', 'origin', `+refs/pull/${text}/head:${local}`], { cwd: root, ...quiet, env: { ...env, LC_ALL: 'C' }, timeout: FETCH_MS });
  } catch (err) {
    const why = /couldn't find remote ref/i.test(String((err as { stderr?: unknown }).stderr ?? '')) ? 'no-ref' : 'unreachable';
    failedFetches.set(key, { why, at: Date.now() }); // the time after the failure, so a timeout does not use up its own memory
    opts.failed?.(why);
    return undefined;
  }
  failedFetches.delete(key);
  return resolves(root, local);
}

/** A full commit sha: 40 hex digits (sha-1) or 64 (sha-256), lower case. */
const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/**
 * True when a pull request whose head is `head` holds a slice that starts at `start`: the head descends from the start and is not the start itself. Both are checked as full shas before any git call, and any failure
 * of git is "no". The one definition of the start fact, shared by `accord pr link` and `accord gate done`, so the two never disagree about what holding a slice's start means.
 */
export function holdsStart(dir: string, start: string, head: string): boolean {
  if (!OBJECT_ID.test(start) || !OBJECT_ID.test(head) || start === head) return false;
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', start, head], { cwd: dir, ...quiet });
    return true;
  } catch {
    return false;
  }
}
