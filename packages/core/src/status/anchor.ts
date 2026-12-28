// Spec §6 re-anchoring: after a compaction the orchestrator re-reads the owner's words instead of
// remembering them. Comments and blank lines are dropped; every other line is printed as written.
import { shaEqual, unfinishedVerification } from '../gate/done.js';
import { stageOff } from '../gate/floor.js';
import { unfinishedPlan } from '../gate/plan.js';
import { discussMissing, discussUnmapped } from '../gate/ready.js';
import { unfinishedDebug, workOf } from '../gate/work.js';
import { headingKey, sectionLines } from '../load/sections.js';
import { RULING } from '../load/work.js';
import type { RepoSnapshot } from '../model/snapshot.js';
import { renderSubject } from '../commits/subjects.js';
import { productBlocks } from '../product/assemble.js';
import type { ProductRead } from '../product/assemble.js';
import { stageFile } from '../skills/targets.js';
import { epicBlock } from './epic.js';
import { ticketWarnings } from './show.js';
import { intentWritten, laneRNext, laneSNext, nextStep, planReadyDue, progressOf } from './stage.js';
import type { LaneRStage, LaneSStage } from './stage.js';

const SECTIONS = ['Intent', 'Vetoes', 'Decisions', 'Corrections'];
/**
 * Phase 10 D-13, 10-ac-2r: the file of the accord skill folder to read for ticket `id`, from core's fixed map (`stageFile`) and the facts of the ticket that move it: an `## Approach` that holds content at stage `intent`, the plan or review
 * stage turned off for the ticket's lane. The result never comes from repository text; `accord anchor` prints it as `Stage file:` and the session-resume hook names the same file. undefined for an id that is no lane ticket in the snapshot and
 * for a stage with no skill file. It reads no claim pin: the files it names are the ones the routing text it replaced named, for a ticket of any `ruleset:`.
 * Issue #454: `slice` is the slice the checkout works (the host's `currentSlice`, as `anchorText` takes it); while the whole ticket is at build the file is that slice's own `stage` (the host reads it with
 * `sliceStage` and the git facts it needs): review.md once its tasks are done, verify.md once its review is closed. Without a slice stage the file is the whole ticket's, as before.
 */
export function stageFileOf(snapshot: RepoSnapshot, id: string, slice?: AnchorSlice): string | undefined {
  if (!Object.hasOwn(snapshot.tickets, id)) return undefined;
  const ticket = snapshot.tickets[id];
  const progress = progressOf(snapshot, ticket);
  return progress === undefined ? undefined : stageFile(ticket.frontmatter?.lane, fileStage(progress.stage, slice), stageFileFacts(snapshot, ticket));
}

/**
 * The slice the checkout works, for the anchor: its number, the plan's last slice number and its task numbers. `stage` is the slice's own stage (`sliceStage`), which the host gives only for a plan whose slices are
 * all in this repository, the plans `accord worktree sync` judges by slice too, so the anchor and sync never disagree.
 */
export interface AnchorSlice {
  n: number;
  of: number;
  tasks: readonly number[];
  stage?: 'build' | 'review' | 'verify';
}

/** Issue #454: the stage whose file is named: the slice's own while the whole ticket is at build, else the whole ticket's. */
const fileStage = (stage: string, slice: AnchorSlice | undefined): string => (stage === 'build' && slice?.stage !== undefined ? slice.stage : stage);

const approachStarted = (ticket: RepoSnapshot['tickets'][string]): boolean => sectionLines(ticket.sections, 'Approach').length > 0;

/** The intent stage is over and `## Approach` is still empty: the Intent and a criterion are written, and discuss is off for the lane, does not apply, or has every gray area settled (the two rules `accord gate ready` runs). */
const approachDue = (snapshot: RepoSnapshot, ticket: RepoSnapshot['tickets'][string]): boolean =>
  !approachStarted(ticket) &&
  intentWritten(ticket) &&
  (stageOff(snapshot, ticket.id, 'discuss') || (discussMissing(snapshot, ticket.id).length === 0 && discussUnmapped(snapshot, ticket.id).length === 0));

/** What follows `Stage: intent, next:`: with no approach yet, the owner's approval is not next, whatever `nextStep` says of the written ticket. */
const intentNext = (snapshot: RepoSnapshot, ticket: RepoSnapshot['tickets'][string]): string =>
  approachDue(snapshot, ticket)
    ? 'the approach stage (approach.md)'
    : intentWritten(ticket) && !approachStarted(ticket)
      ? 'the discuss step (intent.md step 8)'
      : nextStep(ticket, 'intent');

const stageFileFacts = (snapshot: RepoSnapshot, ticket: RepoSnapshot['tickets'][string]) => ({
  approach: approachStarted(ticket) || approachDue(snapshot, ticket),
  planOff: stageOff(snapshot, ticket.id, 'plan'),
  reviewOff: stageOff(snapshot, ticket.id, 'review'),
});

const has = (ticket: { sections: { heading: string }[] }, name: string): boolean => ticket.sections.some((x) => headingKey(x.heading) === headingKey(name));

/**
 * ST-LN-72 D-11 and its Ruling: the resume-or-restart fact for a plan.md, a verification.md or a debug.md that still carries the unfinished marker, in that order, for exactly the tickets the gates refuse them on
 * (unfinishedPlan, unfinishedVerification) and, for debug.md, the lanes of the debug stage (unfinishedDebug). The skills have no byte room for the rule, so the tool prints it and the skill follows the line. A verifier
 * resumes only on the work it began on: the frontmatter `commit:` is HEAD (shaEqual: both at least 7 hex characters), or the host found (`recordsSince`, the paths changed from that commit to HEAD) that nothing outside
 * the ticket's own folder accord/tickets/<id>/ changed since, which is what committing the partial verification.md before `accord worktree sync` does to HEAD (ST-LN-72 review round 2). Any other difference, no
 * `commit:`, no HEAD or no fact says start over.
 */
function unfinishedLines(snapshot: RepoSnapshot, id: string): string[] {
  const lines: string[] = [];
  const plan = unfinishedPlan(snapshot, id);
  if (plan !== undefined) lines.push(`Unfinished: ${plan.file}: resume the planner`);
  const v = unfinishedVerification(snapshot, id);
  if (v !== undefined) {
    const written = v.frontmatter?.commit;
    const head = snapshot.git?.commit;
    const since = written !== undefined && snapshot.recordsSince !== undefined && Object.hasOwn(snapshot.recordsSince, written) ? snapshot.recordsSince[written] : undefined;
    const same = written !== undefined && ((head !== undefined && shaEqual(written, head)) || (since !== undefined && since.every((p) => p.startsWith('accord/tickets/' + id + '/'))));
    lines.push(
      same
        ? `Unfinished: ${v.file}: resume the verifier`
        : `Unfinished: ${v.file}: written at ${written ?? 'unknown'}, HEAD is ${head ?? 'unknown'}: start the verifier over`,
    );
  }
  const debug = unfinishedDebug(snapshot, id);
  if (debug !== undefined) lines.push(`Unfinished: ${debug.file}: resume the debugger`);
  return lines;
}

/**
 * undefined when `id` is not a lane ticket in the snapshot. `header` is extra header lines the host supplies (ST-LN-50 D-08: `stages off for lane <L>: ...`); they close the base lines (Stage, Review base)
 * and come before the Unfinished lines, so the header reads in one order whoever prints it.
 * Phase 8.5 D-17: `product` is what the host read of the working branch's conventions.md (D-06; core reads nothing). A lane S ticket at `build` or `review`, the stages where its session writes code
 * with no brief, gets the conventions block of `productBlocks('lane-s-session')` last, after `## Rulings`, with its duty line and every line checked; any other ticket and stage, and a call without `product`, print today's text.
 * When `product` also holds the glossary and the business rules (a ticket claimed at or after the release that delivers them), the block set is the lane S row's: the Rejected lines of both files, the conventions, the glossary and the rules.
 * Phase 15 D-07: `slice` is the slice the checkout is on (the host's `currentSlice`) with that slice's task numbers; at build the anchor then names only a task of that slice, and says the slice's tasks are done when none is left.
 * Without `slice`, which every unsliced ticket gives, the text is today's byte for byte.
 * Issue #464 OD-1: a plan held at plan only for want of its plan-ready commit gets a Stage line that names the subject to commit plan.md with (`planReadyDue`).
 */
export function anchorText(
  snapshot: RepoSnapshot,
  id: string,
  header: readonly string[] = [],
  product?: { conventions: ProductRead; glossary?: ProductRead; rules?: ProductRead },
  slice?: AnchorSlice,
): string | undefined {
  if (!Object.hasOwn(snapshot.tickets, id)) return undefined;
  const ticket = snapshot.tickets[id];
  const progress = progressOf(snapshot, ticket);
  if (progress === undefined) return undefined;
  const work = workOf(snapshot, id);
  let where: string;
  if (progress.stage === 'build') {
    // Phase 15 D-07: on a slice of a sliced ticket the next task is the first one of that slice still to build; with none left the slice is built, and no task of a later slice is named
    const done = work?.ledger?.done ?? {};
    const next =
      slice === undefined
        ? progress.next
        : [...(work?.plan?.tasks ?? [])].sort((a, b) => a.n - b.n).find((t) => slice.tasks.includes(t.n) && !Object.hasOwn(done, String(t.n)))?.n;
    const task = work?.plan?.tasks.find((t) => t.n === next);
    where =
      `build ${progress.tasksDone}/${progress.tasksTotal}` +
      (slice !== undefined && task === undefined ? `, slice ${slice.n} of ${slice.of}: its tasks are done` : task === undefined ? '' : `, next: task ${task.n} "${task.title}"`);
  } else {
    // Issue #464 OD-1: a gated plan held at plan only for want of its plan-ready commit names that commit's subject, the one `accord subject plan_ready` prints
    where =
      progress.stage === 'plan' && planReadyDue(snapshot, id)
        ? `plan, next: commit plan.md as "${renderSubject(snapshot.config, 'plan_ready', id)}" (accord gate plan passed on it; a commit of other files only, or an empty commit, does not count)`
        : `${progress.stage}, next: ${progress.stage === 'intent' ? intentNext(snapshot, ticket) : nextStep(ticket, progress.stage)}`;
  }
  const lane = ticket.frontmatter?.lane;
  const out = [`# Anchor: ${id} "${ticket.frontmatter?.title ?? ''}"`, ''];
  // Phase 08.8.1 D-05: the session-resume hook prints this text into an agent's context, which must not read `build 0/3` or `plan` as fact for a ticket whose records git does not hold: the
  // not-committed text (an ignored accord/ only) takes the place of the Stage line, and any other warning (WR-01 an untracked plan.md, D-02 a gated plan held at plan) follows it. With none, today's anchor byte for byte.
  const warnings = ticketWarnings(snapshot, id);
  const notCommitted = warnings.find((w) => w.kind === 'not-committed');
  const stage = (line: string): string => notCommitted?.text ?? line;
  if (lane === 'S') out.push('Lane: S', stage(`Stage: ${progress.stage}, next: ${laneSNext(progress.stage as LaneSStage)}`));
  // ST-LN-94 94-ac-5: lane R prints its own stage and the three sections gate ready hashed.
  else if (lane === 'R') out.push('Lane: R', stage(`Stage: ${progress.stage}, next: ${laneRNext(progress.stage as LaneRStage, id)}`));
  else out.push(stage(`Stage: ${where}`));
  // Phase 10 D-13, 10-ac-2r: the file to read for this stage, right after the Stage line; a stage with no skill file prints nothing.
  // Issue #454: on a slice whose tasks are done, the file of that slice's own stage (stageFileOf, which the session-resume hook prints too)
  const file = stageFile(lane, fileStage(progress.stage, slice), stageFileFacts(snapshot, ticket));
  if (file !== undefined) out.push(`Stage file: ${file}`);
  out.push(...warnings.filter((w) => w.kind !== 'not-committed').map((w) => w.text));
  if (progress.base !== undefined) out.push(`Review base: ${progress.base}`);
  out.push(...header, ...unfinishedLines(snapshot, id));
  const optional = (names: string[]) => names.filter((n) => has(ticket, n));
  const names =
    lane === 'S' ? ['Understood', 'Done when', ...optional(['Scope', 'Vetoes', 'Decisions', 'Corrections'])]
    : lane === 'R' ? ['Question', 'Timebox', 'Token budget', ...optional(['Vetoes', 'Decisions', 'Corrections'])]
    : SECTIONS;
  for (const name of names) {
    const lines = sectionLines(ticket.sections, name);
    out.push('', `## ${name}`, ...(lines.length === 0 ? ['(none)'] : lines));
  }
  // ST-LN-28 D-13: a story of an epic carries the epic's Vetoes and Decisions, built here, after its own sections.
  const epic = epicBlock(snapshot, id);
  if (epic !== undefined) out.push('', epic);
  // ST-LN-13: the research records the ticket lists, as written, in key order.
  const research = ticket.frontmatter?.research;
  if (research !== undefined && research.length > 0) out.push('', '## Research', ...research);
  // The section verbatim, so a Ruling in a form the parser does not read is never dropped; then any
  // parsed Ruling: line from elsewhere in the ledger that the section did not already print.
  const written = work?.ledger?.rulingsSection ?? [];
  const printed = new Set(written.map((l) => RULING.exec(l)?.[1]));
  const rulings = [...written, ...(work?.ledger?.rulings ?? []).filter((r) => !printed.has(r))];
  out.push('', '## Rulings', ...(rulings.length === 0 ? ['(none)'] : rulings));
  if (lane === 'S' && (progress.stage === 'build' || progress.stage === 'review') && product !== undefined) {
    // with the glossary or the rules read the session also gets them and the refusals of both files; with neither, the conventions block it always had
    const { conventions, glossary, rules } = product;
    // one blank line between the blocks, as every other file and brief holds them
    out.push('', productBlocks('lane-s-session', { conventions, glossary, rules }, { layout: glossary === undefined && rules === undefined ? 'shared' : 'rules' }).join('\n\n'));
  }
  return out.join('\n') + '\n';
}
