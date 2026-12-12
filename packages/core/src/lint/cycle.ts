// lint.cycle-file: a cycle file a team writes wrongly would be a view or a close that reads the wrong goals or days, so every problem `parseCycle` returns is one error naming the file, the line where it can
// and the fix. Reads the snapshot only: the cycle files kept at `accord/cycles/<name>.md`, the tickets they name (live, or archived by name in the tree) and, for the files that are no cycle, the tree.
import { knownTicketId } from '../archive/lookup.js';
import { sectionLines } from '../load/sections.js';
import type { RepoSnapshot } from '../model/snapshot.js';
import { CYCLE_DIR, isCycleFile, parseCycle, shown } from '../cycle/spec.js';
import type { CycleFile } from '../cycle/spec.js';
import type { Draft } from './rules.js';

/** A placeholder that keeps an empty folder in git is no cycle file and no mistake. */
const KEEP = CYCLE_DIR + '.gitkeep';

/** One finding on each cycle whose days share a day with another's: the inclusive ranges are compared, so a cycle ending on the day another starts overlaps it. */
function overlaps(cycles: { file: string; cycle: CycleFile }[]): Draft[] {
  const dated = cycles.filter((c): c is { file: string; cycle: CycleFile & { start: string; end: string } } => c.cycle.start !== undefined && c.cycle.end !== undefined);
  const out: Draft[] = [];
  for (const a of dated) {
    const others = dated.filter((b) => b !== a && a.cycle.start <= b.cycle.end && b.cycle.start <= a.cycle.end);
    if (others.length === 0) continue;
    const named = others.map((b) => `${shown(b.cycle.name)} (${b.cycle.start} to ${b.cycle.end}, ${b.file})`).join(', ');
    const line = a.cycle.lines.start;
    out.push({
      file: a.file,
      ...(line === undefined ? {} : { line }),
      reason: `the days ${a.cycle.start} to ${a.cycle.end} overlap the cycle ${named}; change the days of one of them so that no day belongs to two cycles`,
    });
  }
  return out;
}

/** The findings about the goals of one cycle: an id that is no ticket, a live goal that is no epic, and, while the cycle is open, a live goal epic that says nothing under `## Done when`. */
function goalFindings(snapshot: RepoSnapshot, file: string, cycle: CycleFile): Draft[] {
  const out: Draft[] = [];
  for (const id of cycle.goals) {
    const line = cycle.lines.goals[id];
    const at = line === undefined ? {} : { line };
    if (!knownTicketId(snapshot, id)) {
      out.push({ file, ...at, reason: `the goal ${shown(id)} is no ticket: neither ${shown(`accord/tickets/${id}.md`)} nor ${shown(`accord/archive/${id}.md`)} exists; name the id of an existing epic or remove it` });
      continue;
    }
    if (!Object.hasOwn(snapshot.tickets, id)) continue;
    const ticket = snapshot.tickets[id];
    if (ticket.frontmatter === undefined) continue;
    if (ticket.frontmatter.type !== 'epic') {
      out.push({ file, ...at, reason: `the goal ${shown(id)} is a ${ticket.frontmatter.type}, and a goal is an epic; name an epic, or change the ticket's type to epic` });
    } else if (!cycle.closed && sectionLines(ticket.sections, 'Done when').length === 0) {
      out.push({ file, ...at, reason: `the goal epic ${shown(id)} has no line under "## Done when" in ${ticket.file}; write there what done means for this goal` });
    }
  }
  return out;
}

/**
 * The lint check of `lint.cycle-file`: one draft per cycle-file problem; per cycle whose days overlap another's; per goal id that is no ticket, a live ticket that is no epic, or (in a cycle with no `## Report`) a live
 * epic with nothing under `## Done when`; and one per file under the folder that is no cycle (only `<name>.md` directly under it is read). A repository with no cycle folder has none.
 */
export function cycleFile(snapshot: RepoSnapshot): Draft[] {
  const cycles = Object.keys(snapshot.files)
    .filter(isCycleFile)
    .sort()
    .map((file) => ({ file, cycle: parseCycle(file, snapshot.files[file]) }));
  const out: Draft[] = [];
  for (const { file, cycle } of cycles) {
    for (const p of cycle.problems) out.push({ file, ...(p.line === undefined ? {} : { line: p.line }), reason: p.reason });
    out.push(...goalFindings(snapshot, file, cycle));
  }
  out.push(...overlaps(cycles));
  for (const file of snapshot.tree) {
    if (!file.startsWith(CYCLE_DIR) || isCycleFile(file) || file === KEEP) continue;
    out.push({ file, reason: `${file} is ignored: only <name>.md directly under ${CYCLE_DIR} is a cycle; rename it to <name>.md in that folder, or move it out of the folder` });
  }
  return out.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : (a.line ?? 0) - (b.line ?? 0)));
}
