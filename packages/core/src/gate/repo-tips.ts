// gate.repo-tip-unreviewed: the code a repository's slice was verified at is the code a review round covered. A review round records the tip of each other repository its package printed a range for (`Repository tip: <name> slice <n> <sha>`),
// and the verifier records the `Verified head:` of the slice; when the two differ, commits reached the slice after the last round (or no round covered it), so Done is refused until a round reviews the added range. Only the highest
// slice of each repository in the run's scope is compared: an earlier slice of the same repository is part of the range the newest tip already covers. Nothing is asked of a ticket claimed before REPO_TIPS_FROM (claimPinBefore: a failed read
// applies the rule), of a ticket whose review stage is off, or of a repository the verifier recorded no head for (the record rules say that).
import type { RepoSnapshot } from '../model/snapshot.js';
import { claimPinBefore, REPO_TIPS_FROM } from '../round/pin.js';
import { repoNeeds, shaEqual, verificationFile, verificationOf } from './done.js';
import { stageOff } from './floor.js';
import type { GateRule } from './rules.js';
import { workOf } from './work.js';

/** The step a refusal prints: a review round over the range the added commits make. */
const next = (id: string): string => `next: run a review round over the added range: accord review-package ${id}`;

/** The newest tip recorded for each repository and slice across every cycle of the review record, the latest round that names one winning. */
function newestTips(snapshot: RepoSnapshot, id: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const cycle of workOf(snapshot, id)?.rounds?.cycles ?? []) {
    for (const round of cycle.rounds) for (const t of round.tips ?? []) out.set(`${t.repo}/${t.slice}`, t.sha);
  }
  return out;
}

export const repoTipUnreviewed: GateRule['check'] = (snapshot, id) => {
  const record = verificationOf(snapshot, id);
  if (record === undefined || claimPinBefore(snapshot, id, REPO_TIPS_FROM) || stageOff(snapshot, id, 'review')) return [];
  const highest = new Map<string, number>();
  for (const need of repoNeeds(snapshot, id)) highest.set(need.repo, Math.max(highest.get(need.repo) ?? 0, need.n));
  if (highest.size === 0) return [];
  const tips = newestTips(snapshot, id);
  return [...highest.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .flatMap(([repo, n]) => {
      const group = (record.repos ?? []).find((r) => r.name === repo)?.slices.find((g) => g.n === n);
      if (group?.verifiedHead === undefined) return [];
      const tip = tips.get(`${repo}/${n}`);
      if (tip !== undefined && shaEqual(tip, group.verifiedHead)) return [];
      const said =
        tip === undefined
          ? `no review round recorded a tip of repository ${repo} slice ${n}, and the record's Verified head is ${group.verifiedHead}`
          : `the newest review round covered repository ${repo} slice ${n} up to ${tip}, but the record's Verified head is ${group.verifiedHead}`;
      return [{ file: verificationFile(id), line: group.line, reason: `Repository ${repo}, slice ${n}: ${said}; ${next(id)}` }];
    });
};
