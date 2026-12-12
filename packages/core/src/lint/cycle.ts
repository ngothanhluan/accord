// lint.cycle-file: a cycle file a team writes wrongly would be a view or a close that reads the wrong goals or days, so every problem `parseCycle` returns is one error naming the file, the line where it can
// and the fix. Reads the snapshot only: the cycle files kept at `accord/cycles/<name>.md` and, for the files that are no cycle, the tree.
import type { RepoSnapshot } from '../model/snapshot.js';
import { isCycleFile, parseCycle } from '../cycle/spec.js';
import type { Draft } from './rules.js';

/** The lint check of `lint.cycle-file`: one draft per cycle-file problem. A repository with no cycle folder has none. */
export function cycleFile(snapshot: RepoSnapshot): Draft[] {
  const out: Draft[] = [];
  for (const file of Object.keys(snapshot.files).sort()) {
    if (!isCycleFile(file)) continue;
    for (const p of parseCycle(file, snapshot.files[file]).problems) out.push({ file, ...(p.line === undefined ? {} : { line: p.line }), reason: p.reason });
  }
  return out.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : (a.line ?? 0) - (b.line ?? 0)));
}
