// Phase 9 D-10, Rulings R9 to R11: the one rule that scores a scout report against the files a ticket's diff changed, and the rule that finds those files in git. Pure: the CLI runs the git argument lists this file names
// (`ticketTruthArgs`) and hands the output back, so the CLI and the offline benchmark scripts count the same commits and the same words. `scripts/round.mjs` calls `recallOf` through the core module and keeps no copy.
import { matches } from '../gate/scope.js';
import { configLists } from '../load/config.js';
import { LEGACY_ID } from '../lint/ids.js';
import { FULL_SHA } from '../model/sha.js';
import { isTestFile } from './candidates.js';
import { expandPath } from './check.js';
import { otherPath, parseScoutReport } from './report.js';

const BEFORE = /[\p{L}\p{N}_.@+\-/]$/u;
const AFTER = /^(?:[\p{L}\p{N}_@+\-/]|\.[\p{L}\p{N}_])/u;

/** Whether the text names `path` in full: not as the tail of a longer path or the head of a longer name; `./` may precede it and `\` reads as `/`. */
export function namesPath(text: string, path: string): boolean {
  const t = text.replace(/\\/g, '/');
  for (let i = t.indexOf(path); i >= 0; i = t.indexOf(path, i + 1)) {
    const from = i >= 2 && t.slice(i - 2, i) === './' ? i - 2 : i;
    if (!BEFORE.test(t.slice(0, from)) && !AFTER.test(t.slice(i + path.length))) return true;
  }
  return false;
}

/** The share of `truth` the text names in full (1 when `truth` is empty), with the named and the missed paths in `truth` order. */
export function recallOf(text: string, truth: readonly string[]): { recall: number; named: string[]; missed: string[] } {
  const named: string[] = [];
  const missed: string[] = [];
  for (const path of truth) (namesPath(text, path) ? named : missed).push(path);
  return { recall: truth.length === 0 ? 1 : named.length / truth.length, named, missed };
}

/** R11: the kinds of a missed file, in the order a path is tried; the first it matches is its kind. */
export const MISSED_KINDS = ['test', 'generated copy', 'index export', 'config', 'skill text', 'other'] as const;
export type MissedKind = (typeof MISSED_KINDS)[number];

const CONFIG_EXTENSION = /\.(?:ya?ml|json|toml)$/;

/** R11: a test; a generated copy (a path `accord skills sync` writes, or one of the config's `generated:` entries, the predicate `laneOf` uses); an index export (`index.*`); config (`*.yml`, `*.yaml`, `*.json`, `*.toml`); skill text (a `.md` under a `skills` or `agents` folder); else other. */
export function missedKind(path: string, facts: { config?: string; rendered?: readonly string[] } = {}): MissedKind {
  if (isTestFile(path)) return 'test';
  if ((facts.rendered ?? []).includes(path) || configLists(facts.config).generated.some((e) => matches(e, path))) return 'generated copy';
  const segments = path.split('/');
  const name = segments[segments.length - 1];
  if (/^index\./.test(name)) return 'index export';
  if (CONFIG_EXTENSION.test(name)) return 'config';
  if (name.endsWith('.md') && segments.slice(0, -1).some((s) => s === 'skills' || s === 'agents')) return 'skill text';
  return 'other';
}

export interface ScoutScore {
  recall: number; // over the expanded `## Files` entries of this repository (D-10)
  recallReply: number; // over the whole reply (the published offline scope, R10)
  named: string[];
  missed: { path: string; kind: MissedKind }[];
  otherRows: number; // `<name>:<path>` rows of `## Files`, not scored (Ruling multi-repository tickets)
}

const byCodePoint = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * R10: `recall` is read over the `## Files` entries of this repository, each shortened entry expanded as `scoutCheck` expands it against `tracked` (the tree the scout read); `recallReply` over the whole report text, so
 * the offline numbers stay reproducible. `truth` is this repository's paths. A `<name>:<path>` row is not scored and is counted in `otherRows`.
 */
export function scoutScore(input: { report: string; truth: readonly string[]; tracked: readonly string[]; config?: string; rendered?: readonly string[] }): ScoutScore {
  const entries = parseScoutReport(input.report, { repos: true }).files ?? [];
  const own = entries.filter((p) => otherPath(p) === undefined);
  const tracked = [...input.tracked].sort(byCodePoint);
  const trackedSet = new Set(tracked);
  const listed = own.map((p) => (trackedSet.has(p) ? p : (expandPath(p, tracked) ?? p)));
  const files = recallOf(listed.join('\n'), input.truth);
  const facts = { ...(input.config === undefined ? {} : { config: input.config }), ...(input.rendered === undefined ? {} : { rendered: input.rendered }) };
  return {
    recall: files.recall,
    recallReply: recallOf(input.report, input.truth).recall,
    named: files.named,
    missed: files.missed.map((path) => ({ path, kind: missedKind(path, facts) })),
    otherRows: entries.length - own.length,
  };
}

/** One change of `git diff --name-status --no-renames -z`: the status letter and the path. */
export interface NameStatus {
  status: string;
  path: string;
}

/** `git diff --name-status --no-renames -z` output: pairs of a status and a path; a trailing half pair is dropped. */
export function parseNameStatus(z: string): NameStatus[] {
  const parts = z.split('\0');
  if (parts.length > 0 && parts[parts.length - 1] === '') parts.pop();
  const out: NameStatus[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) out.push({ status: parts[i], path: parts[i + 1] });
  return out;
}

/**
 * D-09, R13: whether a first-parent commit, given by its changes, is the ticket's own: it adds at least one file under `accord/tickets/<id>/`. A commit that only edits or deletes files in the folder is another change's edit of the ticket's
 * records (a repository-wide edit of every ticket folder is one), and its diff is not the ticket's work. The live path (`ticketTruthAt`) and the offline re-score (`scripts/rescore.mjs`) both feed `ticketTruth` only the commits this accepts.
 */
export function ownCommit(ticket: string, changes: readonly NameStatus[]): boolean {
  const folder = 'accord/tickets/' + ticket + '/';
  return changes.some((change) => change.status === 'A' && change.path.startsWith(folder));
}

/**
 * R9: the files a ticket's pull requests changed. `commits` holds each first-parent commit's changes, in any order; modified and deleted paths (and a changed type) are kept, added ones dropped (a created file never
 * counts against the scout), the ticket's own file and folder dropped, and when `tracked` is given only the paths it holds are kept (the files that existed when the scout ran). United, deduplicated, sorted by code point.
 */
export function ticketTruth(input: { ticket: string; commits: readonly (readonly NameStatus[])[]; tracked?: readonly string[] }): string[] {
  const folder = 'accord/tickets/' + input.ticket + '/';
  const file = 'accord/tickets/' + input.ticket + '.md';
  const existing = input.tracked === undefined ? undefined : new Set(input.tracked);
  const kept = new Set<string>();
  for (const commit of input.commits) {
    for (const change of commit) {
      if (change.status !== 'M' && change.status !== 'D' && change.status !== 'T') continue;
      if (change.path === file || change.path.startsWith(folder)) continue;
      if (existing !== undefined && !existing.has(change.path)) continue;
      kept.add(change.path);
    }
  }
  return [...kept].sort(byCodePoint);
}

/**
 * R9, T-09-11: the git argument lists (the CLI runs each with `--literal-pathspecs`, no shell) that find a ticket's truth. The id must be a ticket id; every `log` turns the signature display off and puts `--end-of-options` before
 * the ref; a sha is checked to be hex before it enters a list. `commits` lists the first-parent commits of the ref that touch the ticket's folder, newest first; `diff(sha)` is one commit against its first parent; `scoutAdd` is the newest
 * commit that added the ticket's `scout.md`; `tracked(sha)` is every path that commit holds and `trackedBefore(sha)` every path its first parent holds (a squash commit's own tree lacks the files the ticket deleted).
 */
export function ticketTruthArgs(ref: string, id: string): { commits: string[]; diff: (sha: string) => string[]; scoutAdd: string[]; tracked: (sha: string) => string[]; trackedBefore: (sha: string) => string[] } {
  if (!LEGACY_ID.test(id) || id.includes('..')) throw new Error('not a ticket id: ' + id);
  const sha = (value: string): string => {
    if (!FULL_SHA.test(value)) throw new Error('not a commit id: ' + value);
    return value;
  };
  const log = ['-c', 'log.showSignature=false', 'log', '--no-show-signature'];
  return {
    commits: [...log, '--first-parent', '--format=%H', '-z', '--end-of-options', ref, '--', 'accord/tickets/' + id + '/'],
    diff: (value) => ['diff', '--name-status', '--no-renames', '-z', sha(value) + '^1', sha(value), '--'],
    scoutAdd: [...log, '--diff-filter=A', '--format=%H', '-1', '--end-of-options', ref, '--', 'accord/tickets/' + id + '/scout.md'],
    tracked: (value) => ['ls-tree', '-r', '-z', '--name-only', sha(value)],
    trackedBefore: (value) => ['ls-tree', '-r', '-z', '--name-only', sha(value) + '^1'],
  };
}
