// The closing line of a pull request body for a ticket that tracks a GitHub issue: `Fixes <owner>/<repo>#<n>` on the pull request that finishes the ticket, `Refs <owner>/<repo>#<n>` on every other one. GitHub's own
// integration reads the keyword and moves the issue; accord only writes the text into the body file and calls no tracker. The repository and the number come from a config and a ticket file that anyone with push
// access can edit, so both must pass an allow-list before any text is built, and a value that fails never appears in the problem text.
import type { AccordConfig } from '../model/snapshot.js';
import { TRACKER_KEY, trackerKeyOk } from '../lint/ids.js';
import type { SlicePart } from './template.js';

/** `Fixes` closes the issue when the pull request merges; `Refs` only links it. */
export type ClosingWord = 'Fixes' | 'Refs';

/** `<owner>/<repo>` as GitHub spells it: letters, digits, `_`, `.` and `-` on each side of one slash, nothing else. */
export const ISSUE_REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
/** An issue number: no sign, no `#`, no leading zero, at most ten digits. */
export const ISSUE_NUMBER = /^[1-9][0-9]{0,9}$/;

/**
 * Which word the pull request of `part` carries. An epic's pull request and a queued draft's only refer to the issue, since merging them does not do the work. An unsliced ticket and the last slice close it;
 * every earlier slice refers to it.
 */
export function closingWord(part: SlicePart | undefined, at: { epic: boolean; queued: boolean }): ClosingWord {
  if (at.epic || at.queued) return 'Refs';
  return part === undefined || part.n === part.of ? 'Fixes' : 'Refs';
}

/**
 * The line for `tracker` (the ticket's `tracker:` frontmatter) under `config`: undefined when the adapter is not `github-issues` or the ticket holds no `github-issues` value, `{ problem }` when the repository or
 * the number fails its allow-list (the text names which one, never the value), else `{ line }`.
 */
export function trackerLine(
  config: Pick<AccordConfig, 'tracker'> | undefined,
  tracker: Readonly<Record<string, string>> | undefined,
  word: ClosingWord,
): { line: string } | { problem: string } | undefined {
  if (config?.tracker.adapter !== 'github-issues' || tracker === undefined || !Object.hasOwn(tracker, 'github-issues')) return undefined;
  const repo = config.tracker.repo;
  if (typeof repo !== 'string' || !ISSUE_REPO.test(repo)) return { problem: 'tracker.repo in accord/config.yml is not of the form owner/repository' };
  const issue = tracker['github-issues'];
  if (typeof issue !== 'string' || !ISSUE_NUMBER.test(issue)) return { problem: 'the github-issues value in the ticket tracker: line is not an issue number' };
  return { line: `${word} ${repo}#${issue}` };
}

/**
 * The Linear or Jira key a pull request title and a claim branch name carry for ticket `id`, so the tracker's GitHub integration links the pull request: undefined unless the adapter is `linear` or `jira`, and
 * undefined under `ids.mode: tracker` for an id that already is the key (a second copy would only repeat it). Every other ticket, a `legacy_ids` id included, takes its own `tracker.<adapter>` value. The value comes
 * from a ticket file anyone with push access can edit and ends up in a branch name and a quoted `gh` argument, so only the tracker key form gets through, and a key equal to the id adds nothing.
 */
export function trackerKeyOf(config: Pick<AccordConfig, 'tracker' | 'ids' | 'legacy_ids'> | undefined, tracker: Readonly<Record<string, string>> | undefined, id: string): string | undefined {
  const adapter = config?.tracker.adapter;
  if (adapter !== 'linear' && adapter !== 'jira') return undefined;
  if (config?.ids?.mode === 'tracker' && !(config.legacy_ids ?? []).includes(id) && trackerKeyOk(id, config.ids)) return undefined;
  if (tracker === undefined || !Object.hasOwn(tracker, adapter)) return undefined;
  const key = tracker[adapter];
  return typeof key === 'string' && TRACKER_KEY.test(key) && key !== id ? key : undefined;
}

/** `body` with `line` as its last line after one blank line; a body that already holds the line on a line of its own is returned unchanged. */
export function withTrackerLine(body: string, line: string): string {
  if (body.split('\n').some((l) => l.trimEnd() === line)) return body;
  const text = body.replace(/\s+$/, '');
  return text === '' ? line + '\n' : `${text}\n\n${line}\n`;
}
