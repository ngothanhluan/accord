// The tip of another repository a review round covered, written in the round as `Repository tip: <name> slice <n> <sha>`. The host writes the line from the file the review package left behind and the gate reads it back, so the
// grammar lives in one place: the name is a repository name, the slice a whole number from 1 to 99 and the sha a full 40-character commit. A line that does not read whole names no tip.
import { REPO_NAME } from '../load/work.js';

/** One repository's tip as a review round recorded it: the slice whose branch it is the tip of, and the full commit. */
export interface RepoTip {
  repo: string;
  slice: number;
  sha: string;
}

const TIP_LINE = /^(?:[-*]\s+)?Repository tip: (\S+) slice ([0-9]{1,2}) ([0-9a-f]{40})$/;
/** A line that starts like a tip line, so a malformed one is never read as prose of a finding. */
export const REPO_TIP_START = /^(?:[-*]\s+)?Repository tip:/;

/** The tip a round-body line names, or undefined when it does not read whole (the name, the slice from 1 to 99 and a 40-character lower-case sha). */
export function parseRepoTip(line: string): RepoTip | undefined {
  const m = TIP_LINE.exec(line.trim());
  if (m === null || !REPO_NAME.test(m[1])) return undefined;
  const slice = Number(m[2]);
  return slice >= 1 && slice <= 99 ? { repo: m[1], slice, sha: m[3] } : undefined;
}

const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The `Repository tip:` lines of a round, sorted by repository (code point) then slice, each repository and slice once (the first given wins). */
export function formatRepoTips(tips: readonly RepoTip[]): string[] {
  const seen = new Set<string>();
  return [...tips]
    .sort((a, b) => order(a.repo, b.repo) || a.slice - b.slice)
    .filter((t) => {
      const key = `${t.repo}/${t.slice}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((t) => `Repository tip: ${t.repo} slice ${t.slice} ${t.sha}`);
}
