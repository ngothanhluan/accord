// gate.slice-link-mismatch: the pull request a slice of another repository is linked to in the ticket's ledger (`- slice <n> pr #<N> <repo>`) is the one its verification group records (`PR: #<M>`). The link is what
// readers follow to a slice's pull request and the group is what the verifier saw, so a disagreement is refused at Done instead of leaving two answers. Only slices that have both a link line and a group with a
// readable `PR:` line are compared (an absent line is another rule's finding), only slices of another repository (a slice of this repository has no group), and only in the scope the repository record rules already
// use: nothing is asked of a ticket claimed before repositories existed, and a slice past `--slice n` is not yet judged. The next step printed is read-only: `accord repos status <id>` shows the pull request each slice is
// linked to and prints the exact `accord pr link` line when the link does not hold.
import { prOf } from '../plan/slice-record.js';
import { repoNeeds, verificationFile, verificationOf } from './done.js';
import type { GateRule } from './rules.js';
import { workOf } from './work.js';

export const sliceLinkMismatch: GateRule['check'] = (snapshot, id) => {
  const links = workOf(snapshot, id)?.ledger?.slices;
  const record = verificationOf(snapshot, id);
  if (links === undefined || record === undefined) return [];
  return repoNeeds(snapshot, id).flatMap((need) => {
    const linked = prOf(links, need.n, need.repo);
    const group = (record.repos ?? []).find((r) => r.name === need.repo)?.slices.find((g) => g.n === need.n);
    if (linked === undefined || group?.pr === undefined || group.pr === linked) return [];
    return [
      {
        file: verificationFile(id),
        line: group.line,
        reason: `Repository ${need.repo}, slice ${need.n}: the ledger links pull request #${linked} (- slice ${need.n} pr #${linked} ${need.repo}) but the verification records PR: #${group.pr}; next: accord repos status ${id}`,
      },
    ];
  });
};
