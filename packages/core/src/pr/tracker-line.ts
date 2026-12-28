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
/** Whether `repo` may stand in a link or a closing line: `ISSUE_REPO`, and neither side is `.` or `..`, which would be read as a path and not a name. */
export function issueRepoOk(repo: unknown): repo is string {
  return typeof repo === 'string' && ISSUE_REPO.test(repo) && !repo.split('/').some((part) => part === '.' || part === '..');
}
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
  if (!issueRepoOk(repo)) return { problem: 'tracker.repo in accord/config.yml is not of the form owner/repository' };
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

/** The longest link accord prints for an issue; a longer one is a config or ticket gone wrong, and prints nothing. */
export const ISSUE_LINK_MAX = 200;

/** The schema's `tracker.url`: https, a host with no path delimiter or `@`, an optional path with no query or fragment. */
const SITE_URL = /^https:\/\/[^\s/?#@]+(\/[^\s?#]*)?$/;
const PRINTABLE_ASCII = /^[\x20-\x7e]*$/;

/**
 * The link to the issue a ticket works on, built from the key the ticket stores and the config, or undefined when there is none to build: GitHub Issues `https://github.com/<repo>/issues/<n>`, Jira `<url>/browse/<KEY>`,
 * Linear `<url>/issue/<KEY>` (Linear needs `tracker.url`, `https://linear.app/<workspace>`, since a key alone does not name the workspace). Under `ids.mode: tracker` a Linear or Jira ticket's own id is the key; a
 * `legacy_ids` id takes its stored value. Every part comes from a config and a ticket file that anyone with push access can edit and the result is printed in a terminal and read by people who click it, so each part must
 * pass its allow-list, GitHub's host is fixed, and a link over `ISSUE_LINK_MAX` characters or outside printable ASCII is dropped.
 */
export function issueLink(
  config: Pick<AccordConfig, 'tracker' | 'ids' | 'legacy_ids'> | undefined,
  tracker: Readonly<Record<string, string>> | undefined,
  id: string,
): string | undefined {
  const adapter = config?.tracker.adapter;
  if (config === undefined || (adapter !== 'github-issues' && adapter !== 'jira' && adapter !== 'linear')) return undefined;
  const own = adapter !== 'github-issues' && config.ids?.mode === 'tracker' && !(config.legacy_ids ?? []).includes(id) && trackerKeyOk(id, config.ids);
  const key = own ? id : tracker !== undefined && Object.hasOwn(tracker, adapter) ? tracker[adapter] : undefined;
  if (typeof key !== 'string') return undefined;
  let link: string;
  if (adapter === 'github-issues') {
    const repo = config.tracker.repo;
    if (!issueRepoOk(repo) || !ISSUE_NUMBER.test(key)) return undefined;
    link = `https://github.com/${repo}/issues/${key}`;
  } else {
    const url = config.tracker.url;
    if (typeof url !== 'string' || !SITE_URL.test(url) || !TRACKER_KEY.test(key)) return undefined;
    link = `${url.replace(/\/$/, '')}/${adapter === 'jira' ? 'browse' : 'issue'}/${key}`;
  }
  return link.length <= ISSUE_LINK_MAX && PRINTABLE_ASCII.test(link) ? link : undefined;
}

/** `body` with `line` as its last line after one blank line; a body that already holds the line on a line of its own is returned unchanged. */
export function withTrackerLine(body: string, line: string): string {
  if (body.split('\n').some((l) => l.trimEnd() === line)) return body;
  const text = body.replace(/\s+$/, '');
  return text === '' ? line + '\n' : `${text}\n\n${line}\n`;
}
