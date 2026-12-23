// lint.slice-start-conflict: two different recorded starts for one slice read as none, so accord finds the start another way, which can count more files as the slice's, and nothing said why. One warning per such slice
// names every start line and the step. A done ticket gives none: its files are not edited (`gate.done-ticket-edited` refuses that), so nobody may take the step. Reads the snapshot's loaded records only.
import type { RepoSnapshot } from '../model/snapshot.js';
import { isDone } from '../status/stage.js';
import type { Draft } from './rules.js';

/** The lint check of `lint.slice-start-conflict`: one draft per slice with two or more different starts, of every ticket that is not done, at the first of its lines. */
export function sliceStartConflict(snapshot: RepoSnapshot): Draft[] {
  const out: Draft[] = [];
  for (const id of Object.keys(snapshot.work ?? {}).sort()) {
    const conflicts = snapshot.work?.[id].ledger?.slices?.startConflicts;
    if (conflicts === undefined || isDone(snapshot, id)) continue;
    for (const { n, repo, lines } of conflicts) {
      const slice = repo === undefined ? `slice ${n}` : `slice ${n} of ${repo}`;
      // each line is written again from what the strict pattern matched, never copied from the file
      const held = lines.map((l) => `${l.file}:${l.line} (- slice ${n} start ${l.sha}${repo === undefined ? '' : ' ' + repo})`).join(', ');
      out.push({
        file: lines[0].file,
        line: lines[0].line,
        reason: `${slice} has ${new Set(lines.map((l) => l.sha)).size} different recorded starts: ${held}; accord uses none of them and finds the start another way, which can count more files as the slice's; keep the line with the commit the slice was cut from (after a rebase, the commit its branch holds) and delete the others`,
      });
    }
  }
  return out;
}
