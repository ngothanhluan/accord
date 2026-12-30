// Spec §10 `accord review-package <id> [--base <ref>]`: what a reviewer reads — commits, stat, and the diff
// with ten lines of context. git only, literal argument arrays, no shell (CLI-07).
// Phase 8.5 D-03, D-05, D-07, D-23: after `## Slop` the package carries the reviewer's product blocks (the ruleset, the epic block of a story, the default branch's `## Conventions` and the
// branch's own `## Product files changed`, from core's `productBlocks`), so a branch cannot loosen a rule for its own reviewer; `--out <file>` writes the package into the report folder.
import { execFileSync } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { FULL_SHA, ADVERSARIAL_LENS, ADVERSARIAL_LENS_FROM, approachRisksListed, BUSINESS_RULES_FILE, CHANGED_HEADING, changedTestLine, claimPinBefore, CONVENTIONS_FILE, deliveredLines, deliveredRules, epicBlock, GLOSSARY_FILE, interfaceSigns, isRepoEntry, isSha, lensesFor, MAP_LAYOUTS, mapLayoutOf, mapPathOf, matchedHunks, outsideScope, packageTriggers, parseLens, PACKAGE_RECORDS_FROM, PRODUCT_RULES_FROM, productBlocks, redFirstTasks, reviewerDispatchLine, FINAL_SECURITY_FROM, rulingTokens, REVIEWER_ROUTE_FROM, reviewerRoute, safeAloneAsked, securityExempt, securitySpec, securityTriggers, SLICE_CHECKS_FROM, SLICE_INTEGRATION_LENS, slopLine, SMELL_LENS, SMELL_LENS_FROM, stageOff, TESTS_BASELINE, triggerKeys, triggerText, UI_FINAL_REVIEWER, UI_LENS, undeclaredFiles, workOf } from '@accord-dev/accord-core';
import type { LensFile, RepoSnapshot } from '@accord-dev/accord-core';
import { withClaimPins } from '../load/claim-facts.js';
import { baseConfigOf, currentBranch, defaultRefOf, gitTracked, UsageError } from '../load/fs.js';
import { lensRoundPackages, lensRoundRanges } from '../load/lens-facts.js';
import { readLensFiles } from '../load/lens-files.js';
import { baselineAppended, isRecordPath, mapFilesLine, packageDiff, REF, roundOneBase, why } from '../load/package-diff.js';
import type { PackageDiffResult } from '../load/package-diff.js';
import { cliRuleset, productChange, readProductText, resolveCommit } from '../load/product.js';
import { resolveRepo, toPosix } from '../load/repos.js';
import { redTestsChanged } from '../load/red-tests.js';
import { DELIVERED_FILE, REPORT_DIR, writeAgentFile, writeDeliveredFile, writeRepoTipsFile } from '../load/report.js';
import { exemptCopies, firstTriggers, securityRoundRanges, triggersOfRange as roundTriggers } from '../load/security-facts.js';
import { shown as printable } from '../load/script-trust.js';
import { withSliceRounds } from '../load/slice-rounds.js';
import { branchRef, sliceHomeOf, sliceStart } from '../load/slice-size.js';
import { sliceWarnings, withSliceTouched } from '../load/slice-touched.js';
import { sliceOfBranch } from '../load/slices.js';
import { slopFacts } from '../load/slop-facts.js';
import { nearestCode, readWalk } from '../load/walk.js';
import type { CommandContext } from '../run.js';
import { currentSlice, epicSnapshot } from './anchor.js';
import { branchFactFor, renderedFilesOf } from './branch-fact.js';
import { refuseLaneR, requireLaneTicket } from './lane-args.js';
import { printable as plainLine } from './ticket-shared.js';
import { readRecorded } from './worktree.js';

const cannot = (why: string) => `(cannot tell: ${why})`;
export const NONE = '(none: no pattern matched)';

/** The line under `## Stat` that counts the record files `## Diff` leaves out (#522). */
const recordsLine = (n: number): string =>
  `Ticket records left out of ## Diff: ${n === 1 ? '1 file' : `${n} files`} under accord/tickets/ or accord/tests-baseline.txt; read the ticket and its ledger from their files`;
/** The `## Diff` body of a range that changes ticket records only (#522). */
const RECORDS_ONLY = '(no changes outside the ticket records)';

/** What a package's `## Diff` leaves out (#522): the ticket records, and the test baseline when its change is an exact marked append. Nothing for a ticket claimed before PACKAGE_RECORDS_FROM. */
interface LeftOut {
  records: boolean;
  baseline: boolean;
}

function leftOutOf(root: string, claimed: RepoSnapshot, id: string, base: string, head: string): LeftOut {
  if (claimPinBefore(claimed, id, PACKAGE_RECORDS_FROM)) return { records: false, baseline: false };
  return { records: true, baseline: baselineAppended(root, base, head) };
}

/** The `packageDiff` options that ask for the diff without what `out` leaves out. */
const leftOutOptions = (out: LeftOut | undefined): { withoutRecords: boolean; withoutBaseline: boolean } => ({ withoutRecords: out?.records === true, withoutBaseline: out?.baseline === true });

/** The line to add under `## Stat` and the `## Diff` body of a package read with `leftOutOptions(out)`: the whole diff and no line when nothing was left out. */
function diffBody(pkg: PackageDiffResult, out: LeftOut | undefined): { note: string; diff: string } {
  if (pkg.shownDiff === undefined) return { note: '', diff: pkg.diff };
  const n = pkg.changed.filter((p) => isRecordPath(p) || (out?.baseline === true && p === TESTS_BASELINE)).length;
  return { note: n > 0 ? '\n\n' + recordsLine(n) : '', diff: pkg.shownDiff !== '' ? pkg.shownDiff : pkg.diff !== '' ? RECORDS_ONLY : '' };
}

interface SecuritySections {
  triggers: string;
  /** True when `triggers` names at least one trigger (this repository's or another's) or says `(cannot tell: ...)`, which the skill dispatches as a trigger; false only for a reading that found none. */
  triggered: boolean;
  checklist: string;
  hunks: string;
}

/**
 * ST-LN-36 D-05 (4): the security sections of a package, from its own diff text and changed list so they run no git command of their own. `triggers` is the `## Security triggers`
 * text; with `full`, `checklist` (every item in force, default and team) and `hunks` (matchedHunks, or the none line) are read too.
 * Phase 08.9.3 D-04: `others` are the diffs of the other repositories, scanned by the same patterns each over its own paths (a path pattern is a path of that repository) and printed with the `<name>:` prefix; their hunks
 * follow this repository's under a `### Repository <name>` heading. The generated paths and the exempt skill copies are this repository's, so none applies to another one.
 */
export function securitySections(s: RepoSnapshot, diffText: string, changed: string[], full: boolean, at: { root: string; head: string }, unreadable?: string[], others: OtherDiff[] = []): SecuritySections {
  try {
    const spec = securitySpec(s);
    const generated = s.config?.generated ?? [];
    // BUG-LN-25 D-06, D-08: the copies left out are the ones gate done leaves out, read at this package's own head; a read that fails is `(cannot tell: …)` below.
    const exempt = exemptCopies(at.root, at.head, changed, renderedFilesOf(s.config));
    const found = securityTriggers(spec, diffText, changed, { generated, unreadable, exempt });
    const foundOthers = others.flatMap((o) => (o.cannot !== undefined ? [] : securityTriggers(spec, o.diff, o.changed, { generated: [], unreadable: o.unread }).map((t) => ({ ...t, path: `${o.name}:${t.path}` }))));
    // a repository whose range could not be read is named in the triggers as well as in its own section, so a reviewer never reads "none" for a repository that was not read
    const unreadRepos = others.flatMap((o) => (o.cannot === undefined ? [] : [cannot(`${o.name}: ${o.cannot}`)]));
    let triggers = [...[...found, ...foundOthers].map(triggerText), ...unreadRepos].join('\n') || NONE;
    // ST-LN-36 D-06: a line of the repository's file that did not read is said here too, so a reviewer is never told the list is whole when it is not.
    const unread = spec.problems.length;
    if (unread > 0) triggers += `\n(accord/product/security.md: ${unread} ${unread === 1 ? 'line' : 'lines'} not read; run accord lint)`;
    const triggered = found.length + foundOthers.length + unreadRepos.length > 0;
    if (!full) return { triggers, triggered, checklist: '', hunks: '' };
    return {
      triggers,
      triggered,
      checklist: spec.checklist.map((c) => `- ${c.id}: ${c.text}`).join('\n') || '(none)',
      hunks: [
        matchedHunks(spec, diffText, changed, { generated, unreadable, exempt }).join('\n') || NONE,
        ...others.map((o) => `### Repository ${o.name}\n\n${o.cannot !== undefined ? cannot(o.cannot) : matchedHunks(spec, o.diff, o.changed, { generated: [], unreadable: o.unread }).join('\n') || NONE}`),
      ].join('\n\n'),
    };
  } catch (e) {
    const unread = cannot(e instanceof Error ? e.message : String(e));
    return { triggers: unread, triggered: true, checklist: unread, hunks: unread };
  }
}

/**
 * Phase 8.1 D-14: the `## Slop` text of a package: one `- slop:<kind> <path>:<line> — <label>` per hit of the ticket's cumulative diff (not of this package's own range, so a final reviewer sees
 * exactly what `accord gate done` judges), `(none: no pattern matched)` when there is none, and a note when lines of accord/product/slop.md did not read. Every printed value goes through printable().
 */
function slopSection(ctx: CommandContext, s: RepoSnapshot, id: string, def: string | undefined): string {
  const facts = slopFacts(ctx.root, s, id, renderedFilesOf(s.config), { defaultRef: def });
  if ('error' in facts) return cannot(printable(facts.error));
  let text = facts.hits.map((h) => printable(slopLine(h))).join('\n') || NONE;
  if (facts.unread > 0) text += `\n(accord/product/slop.md: ${facts.unread} ${facts.unread === 1 ? 'line' : 'lines'} not read; run accord lint)`;
  return text;
}

/** The security package's layout, shared with `accord diff-package --security` (ST-LN-83 07-07). */
export const securityText = (title: string, sec: SecuritySections): string =>
  [title, '## Checklist', sec.checklist, '## Security triggers', sec.triggers, '## Matched hunks', sec.hunks].join('\n\n') + '\n';

/**
 * The most bytes one reviewer reads well in a package (#522): about 65 thousand tokens at four bytes a token, a third of a 200 thousand token reviewer context, which leaves room for the
 * ticket, the ledger, the files the reviewer opens and its reasoning; the review stage already splits by area over about 1500 changed lines, whose diff with ten lines of context is 100 to
 * 200 KB, so the two point at the same size. A larger context only means an early warning that blocks nothing.
 */
export const PACKAGE_BUDGET = 262_144;

/**
 * The `size:` line of a package written with `--out`, and a `split:` line when it is over PACKAGE_BUDGET, each ending in a newline (#522). `text` is the whole package, whose bytes `size:` prints;
 * `counted` is the same package with the product blocks (the ruleset, the epic block, the conventions, the glossary and the rules) cut to the heading of each block (every reviewer of a split package is handed that text again, so
 * splitting cannot remove it): the budget and the `largest:` list read it, so a heading inside that text is never ranked. Sections run from a line that starts `# ` or `## ` (after the title line) to the
 * next one; the three largest by UTF-8 bytes are listed, ties in package order, each heading through printable() and cut to 60 characters.
 */
export function sizeLines(text: string, counted: string = text): string {
  const total = Buffer.byteLength(text, 'utf8');
  const budgeted = Buffer.byteLength(counted, 'utf8');
  const sections: { heading: string; bytes: number }[] = [];
  let open: { heading: string; bytes: number } | undefined;
  const lines = counted.split('\n');
  lines.forEach((line, i) => {
    const bytes = Buffer.byteLength(line, 'utf8') + (i < lines.length - 1 ? 1 : 0);
    if (i > 0 && (line.startsWith('# ') || line.startsWith('## '))) {
      open = { heading: printable(line).slice(0, 60), bytes: 0 };
      sections.push(open);
    }
    if (open !== undefined) open.bytes += bytes;
  });
  const top = sections
    .map((x, order) => ({ ...x, order }))
    .sort((a, b) => b.bytes - a.bytes || a.order - b.order)
    .slice(0, 3);
  const size = `size: ${total} bytes; largest: ${top.map((x) => `${x.heading} ${x.bytes}`).join(', ')}\n`;
  return budgeted > PACKAGE_BUDGET
    ? size + `split: ${budgeted} bytes of the package count toward the ${PACKAGE_BUDGET} bytes one reviewer reads well (the ruleset, epic, conventions, glossary and rules blocks do not); review it by area, one reviewer per area and lens plus one integration reviewer, as the review stage does over about 1500 changed lines\n`
    : size;
}

/**
 * D-23, R-5: print the package, or with `--out` write it through the one writer of agent files (`.accord-reports/<id>/<name>`, UTF-8 with no byte order mark) and print what a skill reads:
 * the `Head:` line when the package has one, `file: <path>`, then the size lines (#522) and, for a ticket whose reviewers are routed, the `reviewer:` line that names the dispatch of this package's reviewer
 * with its model and effort. Without `--out` the package is all that is printed.
 */
function emit(ctx: CommandContext, id: string, text: string, out: string | undefined, head: string | undefined, counted?: string, reviewer?: string): void {
  if (out === undefined) {
    ctx.stdout.write(text);
    return;
  }
  const file = writeAgentFile(ctx.root, id, out, text);
  ctx.stdout.write((head === undefined ? '' : 'Head: ' + head + '\n') + 'file: ' + file + '\n' + sizeLines(text, counted) + (reviewer === undefined ? '' : reviewer + '\n'));
}

/** A dispatch text for one agent and lens: `dispatch <agent>`, followed by the model and effort a routed ticket's route resolves. */
type Dispatch = (agent: string, lens: string) => string;
const plainDispatch: Dispatch = (agent) => `dispatch ${agent}`;

/** The triggers one package carries, as the resolver reads them. */
interface Triggers {
  security: boolean;
  sensitive: boolean;
}

/** What a package's lens blocks need to name their dispatch: the text of one dispatch, and the triggers it resolved with. A ticket claimed before REVIEWER_ROUTE_FROM has neither, so its lines are what they were. */
interface Routed {
  dispatch: Dispatch;
  /** The same dispatch for the final review's route, which has its own model and effort. */
  dispatchFinal: Dispatch;
  triggers: Triggers;
}
const UNROUTED: Routed = { dispatch: plainDispatch, dispatchFinal: plainDispatch, triggers: { security: false, sensitive: false } };

/** A routed ticket's lane and the triggers of one package, with the text its lens blocks print; undefined when the ticket is not routed (routedLane). `triggersOf` is read only for a routed ticket. */
interface Routing {
  lane: string;
  routed: Routed;
}
function routingOf(ctx: CommandContext, id: string, claimed: RepoSnapshot, triggersOf: () => Triggers): Routing | undefined {
  const lane = routedLane(ctx, id, claimed);
  if (lane === undefined) return undefined;
  const triggers = triggersOf();
  return { lane, routed: { dispatch: (agent, lens) => dispatchFor(ctx, lane, triggers, agent, lens), dispatchFinal: (agent, lens) => dispatchFor(ctx, lane, triggers, agent, lens, 'reviewer.final'), triggers } };
}

/** The `reviewer:` line (`final reviewer:` for the final review) of a package: the dispatch of its reviewer with the model and effort the route resolves; undefined for a ticket that is not routed. */
function reviewerLineOf(ctx: CommandContext, routing: Routing | undefined, agent: string, lens: string | undefined, final = false): string | undefined {
  if (routing === undefined) return undefined;
  return (final ? 'final reviewer: ' : 'reviewer: ') + dispatchFor(ctx, routing.lane, routing.routed.triggers, agent, lens, final ? 'reviewer.final' : 'reviewer');
}

/**
 * The lane the reviewer dispatch lines of this ticket are routed for: a lane M, L or P ticket claimed at or after REVIEWER_ROUTE_FROM; undefined for lane S, which has no dispatched reviewer, and for an older claim,
 * whose lines stay as they were before the lane, lens and trigger keys existed. `claimed` is the snapshot with the claim pin.
 */
function routedLane(ctx: CommandContext, id: string, claimed: RepoSnapshot): string | undefined {
  const lane = ctx.snapshot.tickets[id]?.frontmatter?.lane;
  return (lane === 'M' || lane === 'L' || lane === 'P') && !claimPinBefore(claimed, id, REVIEWER_ROUTE_FROM) ? lane : undefined;
}

/** The dispatch text of `agent` running `lens` on a package with these triggers: the one resolver, so every printed pair is the pair `accord config explain` shows. */
const dispatchFor = (ctx: CommandContext, lane: string, triggers: Triggers, agent: string, lens: string | undefined, route: 'reviewer' | 'reviewer.final' = 'reviewer'): string =>
  reviewerDispatchLine(agent, reviewerRoute(ctx.snapshot.config, { route, ...(lens === undefined ? {} : { lens }), lane, triggers: triggerKeys(triggers) }));

/** The triggers of a package from its own diff text and changed list, for the lens packages, which print no `## Security triggers` section of their own; read only for a routed ticket. */
const triggersOfRange = (ctx: CommandContext, diffText: string, changed: string[], at: { root: string; head: string }, unread?: string[]): Triggers =>
  packageTriggers(ctx.snapshot.config, changed, securitySections(ctx.snapshot, diffText, changed, false, at, unread).triggered, baseConfigOf(ctx.root));

/** A full 40 or 64 digit sha as its first twelve digits; any other ref as typed. */
const abbrev = (ref: string): string => (FULL_SHA.test(ref) ? ref.slice(0, 12) : ref);

/**
 * The line a final review's package adds, for a ticket claimed from FINAL_SECURITY_FROM with a recorded round, when the change since the last recorded head matches a security pattern or cannot be read.
 * `accord gate done` asks such a final review for a security review, so the session is told before it records the round. The change is read with the function `accord record round` reads it with; the
 * gate judges the head the round records, so a commit made after this package is in the record's and the gate's range and not in this line's.
 */
function finalSecurityLine(ctx: CommandContext, claimed: RepoSnapshot, id: string): string | undefined {
  if (claimPinBefore(claimed, id, FINAL_SECURITY_FROM)) return undefined;
  const rounds = (workOf(ctx.snapshot, id)?.rounds?.cycles ?? []).flatMap((c) => c.rounds);
  const n = rounds.length;
  if (n === 0) return undefined;
  let found: string;
  try {
    const base = rounds[n - 1].head;
    if (base === undefined) throw new Error(`round ${n} names no head`);
    const triggers = roundTriggers(ctx.root, claimed, { base, head: 'HEAD' }, renderedFilesOf(ctx.snapshot.config));
    if (triggers.length === 0) return undefined;
    found = `matches the security list (${firstTriggers(triggers)})`;
  } catch (e) {
    found = `could not be read for security patterns (${e instanceof Error ? e.message : String(e)})`;
  }
  // the order matters: a reply recorded with --append before the final review would join the round before it
  return printable(
    `security review: the change since round ${n} ${found}, so before this final review is recorded run accord review-package ${id} --security ` +
      `and dispatch accord-reviewer with lens security on it; record its reply after the final review's, with accord record round ${id} <reply> --lens security --append`,
  );
}

/**
 * `--security --round <k>`: the security package of the k-th `## Round` section of review.md, over the range the security record rule reads (securityRoundRanges), so a session refused for a
 * skipped security review can review exactly that round. A `(final review)` round that follows a round of its stretch has one only for a ticket claimed from FINAL_SECURITY_FROM whose change since the
 * previous round matched a pattern; a fix the final review itself makes is reviewed at the re-review round after it.
 */
function securityRoundPackage(ctx: CommandContext, id: string, asked: string, out: string | undefined): number {
  if (!/^[1-9][0-9]*$/.test(asked)) throw new UsageError(`--round takes a round number, 1 or more: ${asked}`);
  const k = Number(asked);
  const ranges = securityRoundRanges(ctx.root, ctx.snapshot, id);
  if ('error' in ranges) throw new UsageError(`cannot read the rounds of ${id}: ${ranges.error}`);
  const at = ranges.rounds[k - 1];
  if (at === undefined) {
    const n = ranges.rounds.length;
    throw new UsageError(n === 0 ? `--round ${k}: review.md of ${id} records no round` : `--round ${k}: review.md of ${id} records ${n} ${n === 1 ? 'round' : 'rounds'}`);
  }
  const claimed = withClaimPins(ctx.root, ctx.snapshot, id);
  const exemptFinal = `--round ${k} is a (final review) round that follows a round of its stretch`;
  // with nothing read the answer is yes only for an older claim's final review
  if (securityExempt(claimed, id, k)) throw new UsageError(`${exemptFinal}, which has no security package of its own; its fix is reviewed at the re-review round after it`);
  const range = `${abbrev(at.base)}...${abbrev(at.head)}`;
  let pkg;
  try {
    pkg = packageDiff(ctx.root, { base: at.base, head: at.head, def: defaultRefOf(ctx.root), allowPlainLog: false, mapLayout: mapLayoutOf(ctx.snapshot) });
  } catch (e) {
    if (e instanceof UsageError) throw e;
    throw new UsageError(`cannot diff round ${k} (${range}): ${why(e)}`);
  }
  const sec = securitySections(ctx.snapshot, pkg.diff, pkg.changed, true, { root: ctx.root, head: at.head }, pkg.unread, roundRepositories(ctx, id, k));
  // a newer claim's final review is left out only when this reading of its own change found nothing; a trigger of another repository prints the package too, though the gate asks for none
  if (securityExempt(claimed, id, k, { triggers: sec.triggered ? [sec.triggers] : [] })) {
    throw new UsageError(`${exemptFinal}, and the change since the previous round matches no security pattern, so it needs no security review`);
  }
  const done = pkg;
  const routing = routingOf(ctx, id, claimed, () => packageTriggers(ctx.snapshot.config, done.changed, sec.triggered, baseConfigOf(ctx.root)));
  emit(ctx, id, securityText(withMapLine(`# Security package: ${id} (${range})\nHead: ${abbrev(at.head)}`, pkg.mapFiles), sec), out, abbrev(at.head), undefined, reviewerLineOf(ctx, routing, 'accord-reviewer', 'security'));
  return 0;
}

/** `text` with the line naming the committed map files the package left out after it, when there are any: names only, never their content. */
const withMapLine = (text: string, mapFiles: readonly string[]): string => {
  const line = mapFilesLine(mapFiles);
  return line === undefined ? text : text + '\n\n' + line;
};

/** The newest of a round's recorded tips of `name`: the one of its highest slice. */
const tipOf = (tips: { repo: string; slice: number; sha: string }[] | undefined, name: string): string | undefined =>
  (tips ?? []).filter((t) => t.repo === name).sort((a, b) => b.slice - a.slice)[0]?.sha;

/**
 * The other repositories of the k-th recorded review round, for its security package: each repository the plan names, over the range from the newest tip an earlier round recorded for it (else `baseline_<name>`) to the
 * tip round k recorded, read in its clone (`cloneDiff`). A round that recorded no tip of a repository, a tip or a base that names no commit of the clone, is that repository's `cannot` reason, never a missing section. A
 * repository with no clone is the UsageError `resolveRepo` words. A plan naming no other repository gives none and runs no git.
 */
function roundRepositories(ctx: CommandContext, id: string, k: number): OtherDiff[] {
  const work = workOf(ctx.snapshot, id);
  const names = repoNamesOf(work?.plan);
  if (names.length === 0) return [];
  const rounds = (work?.rounds?.cycles ?? []).flatMap((c) => c.rounds);
  const found: OtherDiff[] = [];
  for (const name of names) {
    const resolved = resolveRepo(ctx.root, ctx.snapshot.config, name);
    if ('refused' in resolved) throw new UsageError(resolved.refused);
    const clone = resolved.path;
    const typed = tipOf(rounds[k - 1]?.tips, name);
    if (typed === undefined) {
      found.push({ name, diff: '', changed: [], cannot: `round ${k} recorded no tip of ${name} in review.md, so its change of that round is not read` });
      continue;
    }
    const tip = shaIn(clone, typed);
    if (tip === undefined) {
      found.push({ name, diff: '', changed: [], cannot: `the tip ${abbrev(typed)} that round ${k} recorded for ${name} names no commit of the clone at ${toPosix(clone)}` });
      continue;
    }
    let earlier: string | undefined;
    for (let j = k - 2; j >= 0 && earlier === undefined; j--) earlier = tipOf(rounds[j]?.tips, name);
    const baselines = work?.plan?.repoBaselines;
    const given = earlier ?? (baselines !== undefined && Object.hasOwn(baselines, name) ? baselines[name] : undefined);
    const base = given !== undefined && isSha(given) ? shaIn(clone, given) : undefined;
    if (base === undefined) {
      found.push({ name, diff: '', changed: [], cannot: earlier === undefined ? `baseline_${name} of the plan names no commit of the clone at ${toPosix(clone)}` : `the tip ${abbrev(earlier)} an earlier round recorded for ${name} names no commit of the clone at ${toPosix(clone)}` });
      continue;
    }
    const pkg = cloneDiff(clone, name, base, tip);
    found.push({ name, diff: pkg.diff, changed: pkg.changed, ...(pkg.unread === undefined ? {} : { unread: pkg.unread }) });
  }
  return found;
}

const gitIn = (dir: string, args: string[]): string =>
  execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });

/** The full sha a ref resolves to in `dir`, or undefined: only a hexadecimal name ever reaches a later git argument. */
function shaIn(dir: string, ref: string): string | undefined {
  try {
    const sha = gitIn(dir, ['rev-parse', '--verify', '--quiet', ref + '^{commit}']).trim();
    return isSha(sha) ? sha : undefined;
  } catch {
    return undefined;
  }
}

/** Whether `path` is a regular file itself (a link is not followed). */
function isFile(path: string): boolean {
  try {
    return lstatSync(path).isFile();
  } catch {
    return false;
  }
}

/** One other repository's change as the security reading takes it: the diff text and the changed paths as git in its clone printed them (no prefix), and the files its `--text` read left unread. */
export interface OtherDiff {
  name: string;
  diff: string;
  changed: string[];
  unread?: string[];
  /** The slice whose branch tip the range ends at, and that tip: set where the section printed a range. */
  slice?: number;
  tip?: string;
  /** Set when the range of this repository could not be read: the reason. The security reading names the repository with it and has no diff to scan. */
  cannot?: string;
}

/** The names of the other repositories a plan works in: every task's `repo` and every slice's `repo:`, in name order. */
function repoNamesOf(plan: { tasks: { repo?: string }[]; slices?: { repo?: string }[] } | undefined): string[] {
  const names = new Set<string>();
  for (const t of plan?.tasks ?? []) if (t.repo !== undefined) names.add(t.repo);
  for (const s of plan?.slices ?? []) if (s.repo !== undefined) names.add(s.repo);
  return [...names].sort();
}

/**
 * The diff of one other repository over `base...tip`, read in its clone (so no session runs git there), with the shape both the review package and the security round package read: the commits and the stat
 * too. The map covers the main repository only, and files accord was not told are that repository's map are never left out. A failure that is not a UsageError is worded as a UsageError naming the range.
 */
function cloneDiff(clone: string, name: string, base: string, tip: string): PackageDiffResult {
  try {
    return packageDiff(clone, { base, head: tip, def: defaultRefOf(clone), allowPlainLog: false, parts: true, mapLayout: MAP_LAYOUTS.none });
  } catch (e) {
    if (e instanceof UsageError) throw e;
    throw new UsageError(`cannot diff ${name} ${abbrev(base)}...${abbrev(tip)}: ${why(e)}`);
  }
}

/**
 * Phase 08.9.3 D-04, D-05: the `## Repository <name>` section of every other repository the plan names (its tasks' `repo` and its slices' `repo:`), in name order, and what the security reading needs of each. The section's range is read in that
 * repository's clone (`packageDiff(clone, ...)`, so no session runs git there): its base is `baseline_<name>`, its tip the newest slice branch of that repository there (this clone's copy, else origin's). A repository with no clone
 * is a UsageError carrying the D-02 line; one with no slice branch yet, or no baseline that names a commit, is a `(cannot tell: ...)` section. Text of that repository (commit subjects, diff lines) is data under headings this function prints.
 * A plan naming no other repository gives no text and runs no git.
 */
export function repositorySections(ctx: CommandContext, id: string, options: { base?: string } = {}): { text: string; repos: OtherDiff[] } {
  const plan = workOf(ctx.snapshot, id)?.plan;
  const names = repoNamesOf(plan);
  if (plan === undefined || names.length === 0) return { text: '', repos: [] };
  // D-05: while the slice in work is a slice of a repository, its section starts where that slice starts; the final review (--base, which only the plan's baseline can be) reads every repository from its baseline_<name>
  const inWork = options.base === undefined ? currentSlice(ctx, id) : undefined;
  const blocks: string[] = [];
  const repos: OtherDiff[] = [];
  for (const name of names) {
    const heading = `## Repository ${name}`;
    const resolved = resolveRepo(ctx.root, ctx.snapshot.config, name);
    if ('refused' in resolved) throw new UsageError(resolved.refused);
    const clone = resolved.path;
    // the tip: the newest slice of this repository whose branch exists in its clone
    let tip: string | undefined;
    let tipN = 0;
    for (const n of (plan.slices ?? []).filter((x) => x.repo === name).map((x) => x.n).sort((a, b) => b - a)) {
      const home = sliceHomeOf(ctx.snapshot, id, n);
      const ref = home === undefined ? undefined : branchRef(clone, home.branch);
      tip = ref === undefined ? undefined : shaIn(clone, ref);
      if (tip !== undefined) {
        tipN = n;
        break;
      }
    }
    if (tip === undefined) {
      blocks.push(`${heading}\n\n${cannot(`no slice branch of ${name} exists yet in ${toPosix(clone)}, so there is nothing to read there`)}`);
      continue;
    }
    const given = plan.repoBaselines !== undefined && Object.hasOwn(plan.repoBaselines, name) ? plan.repoBaselines[name] : undefined;
    const start = inWork?.repo === name ? sliceStart(ctx.root, ctx.snapshot, id, inWork.n) : undefined;
    const base = start !== undefined && isSha(start) ? shaIn(clone, start) : given !== undefined && isSha(given) ? shaIn(clone, given) : undefined;
    if (base === undefined) {
      blocks.push(`${heading}\n\n${cannot(`baseline_${name} of the plan names no commit of the clone at ${toPosix(clone)}`)}`);
      continue;
    }
    const pkg = cloneDiff(clone, name, base, tip);
    // the changed paths no task of that repository names, as this repository's `## Undeclared files` reads its own
    const declared = plan.tasks.flatMap((t) => [...(t.repoFiles ?? []), ...(t.repoNewFiles ?? [])]).filter((x) => x.repo === name).map((x) => x.path);
    const undeclared = [...new Set(pkg.changed)]
      .filter((p) => !declared.some((d) => (d.endsWith('/') ? p.startsWith(d) : p === d)))
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    let worktree: string | undefined;
    try {
      worktree = readRecorded(ctx.root).find((e) => e.id === id && e.repo === name)?.path;
    } catch {
      worktree = undefined;
    }
    const range = `${abbrev(base)}...${abbrev(tip)}${pkg.excluded ? `, without ${pkg.short}` : ''}`;
    // the listing `accord repos baseline` wrote, so a reviewer reads the other repository's tree from a file the CLI wrote (Ruling, research question 4); a link or a missing file is not named
    const listing = `${REPORT_DIR}/${id}/repos/${name}.files`;
    const listed = isFile(join(ctx.root, ...listing.split('/')));
    blocks.push(
      [
        heading,
        `Range: ${range} (slice ${tipN}${worktree === undefined ? '' : `, worktree ${toPosix(worktree)}`})` + (listed ? `\nFiles: ${toPosix(ctx.root).replace(/\/+$/, '')}/${listing}` : ''),
        '### Commits',
        pkg.commits || '(none)',
        '### Stat',
        pkg.stat || '(no changes)',
        '### Undeclared files',
        undeclared.join('\n') || '(none)',
        '### Diff',
        pkg.diff || '(no changes)',
      ].join('\n\n'),
    );
    repos.push({ name, diff: pkg.diff, changed: pkg.changed, slice: tipN, tip, ...(pkg.unread === undefined ? {} : { unread: pkg.unread }) });
  }
  return { text: blocks.join('\n\n'), repos };
}

/** True when `ui.review` is set, so the `ui` lens is dispatched to `accord-reviewer-ui` (`accord-final-reviewer-ui` in the final review). */
const uiReviewMapped = (ctx: CommandContext): boolean => ctx.snapshot.config?.ui?.review !== undefined;

/** D-04: what a package prints under `## Team lenses` when it is a later round, which re-checks the fixes of the lenses round 1 and the final review ran. */
const LATER_ROUNDS = '(none: later rounds re-check the fixes of the lenses round 1 and the final review ran)';

/** The line under a team lens that names another repository's paths: what accord does not check about it. */
const OTHER_REPO_NOTE = "note: accord round and accord gate done do not check that this lens ran on another repository's changes";

/** One line of a lens file's name or paths as the package prints it: the package itself writes each control character as `<U+XXXX>` and turns a backslash into a slash, so a reviewer never reads either as a path. Lint does not check this. */
const lensLine = (text: string): string => printable(text).replace(/\\/g, '/');

/** The most characters of one lens checklist the package prints; the cap of a review body in the threads file. */
const LENS_BODY_MAX = 20_000;

/**
 * A lens checklist as the package prints it: trimmed, a tab as four spaces, every other control character but newline replaced by a space, and cut at `LENS_BODY_MAX` characters with one last line that says how many
 * characters were left out, so a long checklist is never dropped without a word.
 */
function lensBody(text: string): string {
  const clean = text.trim().replace(/\r\n/g, '\n').split('\n').map((line) => plainLine(line.replace(/\t/g, '    '))).join('\n');
  if (clean.length <= LENS_BODY_MAX) return clean;
  // a cut between the two halves of a surrogate pair would leave a lone half
  const at = /[\ud800-\udbff]/.test(clean[LENS_BODY_MAX - 1] as string) ? LENS_BODY_MAX - 1 : LENS_BODY_MAX;
  return `${clean.slice(0, at)}\n(cut: a lens checklist is capped at ${LENS_BODY_MAX} characters; the last ${clean.length - at} characters of this one are left out)`;
}

/**
 * GitHub #520: the first line of the adversarial lens's block. The dispatch names `accord-reviewer` with the model and effort `reviewerRoute` resolves for the lens and lane (opus at high effort with no team key), and the
 * command that writes the package it reads; the builder's framing is not in that package, so the line tells the dispatcher to give the reviewer no other file.
 */
function adversarialLine(ctx: CommandContext, id: string, lane: string | undefined, base: string, triggers: Triggers): string {
  const pick = reviewerRoute(ctx.snapshot.config, { route: 'reviewer', lens: ADVERSARIAL_LENS.name, lane, triggers: triggerKeys(triggers) });
  return `on_finding: ${ADVERSARIAL_LENS.mode}; once, in the final review of every lane M, L or P ticket; ${reviewerDispatchLine('accord-reviewer', pick)} with lens adversarial on the package that accord review-package ${id} --lens adversarial --base ${base} --out lens-adversarial.md writes, and give it no other file`;
}

/**
 * One lens as the package prints it: its `### Lens <name>` heading, its mode and paths and the dispatch to run, then its checklist. The built-in `ui` lens (Phase 11 D-07, D-08) says it is built in and runs on every
 * `ui: true` ticket; with `ui.review` set (`mapped`) it is dispatched to `accord-reviewer-ui`, or in the final review (`final` given) to `accord-final-reviewer-ui`, whose review skill takes the craft judgement while the checklist stays its contract. Roles are named, never the skill.
 * The built-in `smell` lens (D-18) says it runs on every lane M, L or P ticket and is dispatched to `accord-reviewer`. The built-in `adversarial` lens prints the line it is given (`adversarialLine`)
 * in place of its mode line: the model and effort of its dispatch and the command that writes the one package it is given. `dispatch` names a dispatch with the model and effort the route resolves
 * for that lens (a ticket claimed at or after REVIEWER_ROUTE_FROM); without it each line names the agent alone, as it did before the lane, lens and trigger keys.
 * A team lens whose `paths` holds a `<repository>:<path>` entry carries one more line right under its mode line (OTHER_REPO_NOTE), because the round and Done checks read only this repository's changes and so
 * cannot tell whether the lens ran on another repository's; the heading and the mode line stay as they were.
 */
function lensBlock(l: LensFile, mapped: boolean, adversarial?: string, dispatch: Dispatch = plainDispatch, final?: Dispatch): string {
  if (l === ADVERSARIAL_LENS && adversarial !== undefined) {
    return `### Lens adversarial (built in)
${adversarial}

${lensBody(l.body)}`;
  }
  if (l === SLICE_INTEGRATION_LENS) {
    // GitHub #523 (item 3): the round of a slice whose range first changes a file an earlier slice delivered; it goes to the plain reviewer, which checks the criteria `## Earlier slices touched` names
    return `### Lens slice-integration (built in)
on_finding: ${l.mode}; in the round of a slice whose range first changes a file an earlier slice delivered; ${dispatch('accord-reviewer', 'slice-integration')} with lens slice-integration on this package, against the criteria of ## Earlier slices touched

${lensBody(l.body)}`;
  }
  if (l === SMELL_LENS) {
    // D-18: the smell lens is a built-in lens of every lane M, L or P ticket claimed at or after the smell cut-off; it always goes to the plain reviewer
    return `### Lens smell (built in)
on_finding: ${l.mode}; on every lane M, L or P ticket; ${dispatch('accord-reviewer', 'smell')} with lens smell and the checklist below

${lensBody(l.body)}`;
  }
  if (l === UI_LENS) {
    // the final review's ui lens (`final` is its dispatch) goes to the final UI reviewer, which runs at the final reviewer's model and effort; every other round keeps the per-round UI reviewer
    const run = mapped
      ? `${final === undefined ? dispatch('accord-reviewer-ui', 'ui') : final(UI_FINAL_REVIEWER, 'ui')} with lens ui: its review skill judges the craft, and the checklist below stays its contract`
      : `${dispatch('accord-reviewer', 'ui')} with lens ui and the checklist below`;
    return `### Lens ui (built in)
on_finding: ${l.mode}; on every ui: true ticket; ${run}

${lensBody(l.body)}`;
  }
  const paths = l.paths === undefined ? 'every lane M ticket' : l.paths.map(lensLine).join(', ');
  const note = l.paths?.some(isRepoEntry) === true ? `\n${OTHER_REPO_NOTE}` : '';
  return `### Lens ${lensLine(l.name)}\non_finding: ${l.mode}; paths: ${paths}; ${dispatch('accord-reviewer', l.name)} with lens ${lensLine(l.name)}${note}\n\n${lensBody(l.body)}`;
}

/**
 * Phase 11 D-04, D-05, Rulings R4 to R8: the `## Team lenses` text of a package, from the lens files of the default branch and the package's own changed paths (this repository's and each other
 * repository's), by git, files and config alone. `later` is a package after a recorded round: it names none. Undefined when the repository holds no lens file at all (the package is then byte for byte
 * what it was before lenses existed, unless the ticket is `ui: true` or holds the built-in smell lens: `smell`, true for a ticket claimed at or after the smell cut-off) and for lane S, which has no dispatched reviewer.
 */
function lensSection(ctx: CommandContext, lane: string | undefined, def: string | undefined, changed: string[], others: OtherDiff[], later: boolean, ui: boolean, smell: boolean, adversarial?: { id: string; base: string }, routed: Routed = UNROUTED, integration = false, final = false): string | undefined {
  if (lane !== 'M' && lane !== 'L' && lane !== 'P') return undefined;
  const read = readLensFiles(ctx.root, def);
  // WR-01: a package that prints fewer lenses than the default branch holds would be the silent loss the rule exists to stop
  if (read.error !== undefined) throw new UsageError(`cannot read the team lenses: ${read.error}`);
  // D-08: a ui: true ticket always has the built-in ui lens, so its package has the section with no lens file at all
  // D-18: a ticket claimed at or after the smell cut-off always has the built-in smell lens as well
  // the built-in adversarial lens is printed in the final review of a ticket claimed at or after its cut-off, so that package has the section as well
  // the built-in slice-integration lens is printed in round 1 of a slice that changed a file an earlier slice delivered, so that package has the section as well
  if (read.lenses.length === 0 && read.branchOnly.length === 0 && !ui && !smell && adversarial === undefined && !integration) return undefined;
  const mapped = uiReviewMapped(ctx);
  // a package after a recorded round re-checks fixes and names no lens, except round 1 of a later slice, which names only the slice-integration lens: the lenses of round 1 of slice 1 are not run again on a later slice
  const picked = later
    ? integration ? [SLICE_INTEGRATION_LENS] : []
    : lensesFor(read.lenses.map((l) => parseLens(l.path, l.text)), { lane, changed, others: others.map((o) => ({ name: o.name, changed: o.changed })), ui, smell, adversarial: adversarial !== undefined, sliceIntegration: integration });
  const lines: string[] = [];
  if (later && !integration) lines.push(LATER_ROUNDS);
  else if (picked.length === 0) lines.push('(none)');
  else {
    for (const l of picked) lines.push(lensBlock(l, mapped, adversarial === undefined ? undefined : adversarialLine(ctx, adversarial.id, lane, adversarial.base, routed.triggers), routed.dispatch, final ? routed.dispatchFinal : undefined));
  }
  if (read.note === 'no-default-ref') lines.push('(read from this checkout: no default branch)');
  for (const name of read.branchOnly) lines.push(`branch only, applies after merge: ${lensLine(name)}`);
  return lines.join('\n\n');
}

/**
 * Phase 10 D-13 (shrinking D-03), 10-ac-7r: the changed-tests section: one line per test id a red-first task wrote that a later commit changed, or `(none)`. Undefined for a ticket with no red-first task (a lane S or R ticket, a plan
 * with no task, one claimed before RED_FIRST_FROM): it gets no section. The report never refuses.
 */
function changedTestsSection(ctx: CommandContext, id: string, lane: string | undefined): string | undefined {
  if ((lane !== 'M' && lane !== 'L' && lane !== 'P') || (workOf(ctx.snapshot, id)?.plan?.tasks.length ?? 0) === 0) return undefined;
  const claimed = withClaimPins(ctx.root, ctx.snapshot, id);
  if (redFirstTasks(claimed, id).length === 0) return undefined;
  const rows = redTestsChanged(ctx.root, claimed, id);
  return rows.length === 0 ? '(none)' : rows.map((r) => printable(changedTestLine(r))).join('\n');
}

/**
 * Phase 10 D-14, 10-ac-26: the Rulings section: the ledger's `Ruling:` lines, verbatim and in ledger order, that hold a token naming a path git tracks (the reviewer's Undeclared-files check reads no other Ruling), or `(none)`.
 * The lines pass the filter every repository text of the package passes. Read only: the same for every lane.
 */
function rulingsSection(ctx: CommandContext, id: string): string {
  const rulings = workOf(ctx.snapshot, id)?.ledger?.rulings ?? [];
  if (rulings.length === 0) return '(none)';
  let tracked: Set<string>;
  try {
    tracked = new Set(gitTracked(ctx.root));
  } catch {
    tracked = new Set(ctx.snapshot.tree);
  }
  const named = rulings.filter((r) => rulingTokens(r).some((t) => tracked.has(t)));
  return named.length === 0 ? '(none)' : named.map(printable).join('\n');
}

const APPROACH_RISKS_HEADING = '## Approach risks left open';

/**
 * GitHub #521: the round-1 package's list of the approach risks the owner accepted, one line each (`<r>.<n>[ cycle <k>]: <the critic's text> — accepted by the owner: "<words>"`) and the line each reviewer answers
 * them in; undefined when there is none. Built from the critic's finding text and the owner's words alone, through the filter every repository text of the package passes.
 */
function approachRisksSection(claimed: RepoSnapshot, id: string): string | undefined {
  const risks = approachRisksListed(claimed, id);
  if (risks.length === 0) return undefined;
  return [
    ...risks.map((x) => printable(`${x.round}.${x.n}${x.cycle >= 2 ? ` cycle ${x.cycle}` : ''}: ${x.text} — accepted by the owner: "${x.words}"`)),
    '',
    'Answer each one in your reply on its own line: Approach risk <r>.<n>: holds — <path>:<line> (the risk is real in the code, and you report it as a finding that names approach <r>.<n>) or Approach risk <r>.<n>: does not hold — <path>:<line> (the code that shows it does not happen)',
  ].join('\n');
}

const EARLIER_TOUCHED_HEADING = '## Earlier slices touched';

/** The warnings of reading the earlier slices as `warning: <text>` lines, one each, as the commands print them; empty when there are none. Each text passes the package's own filter. */
const warningLines = (texts: string[]): string => texts.map((t) => `warning: ${printable(t)}`).join('\n');

/**
 * The section when git cannot say which earlier slices the slice in work changed the files of: the reason, then every earlier slice of this repository as touched with its criteria, so the slice-integration lens has
 * the same slices to judge as when git could say. Without the slice number (`n`) only the reason line is written.
 */
function unreadableSection(claimed: RepoSnapshot, id: string, error: string, n: number | undefined): string {
  const earlier = n === undefined ? [] : (workOf(claimed, id)?.plan?.slices ?? []).filter((s) => s.repo === undefined && s.n < n).sort((a, b) => a.n - b.n);
  return [
    `(cannot tell: ${printable(error)}; every earlier slice counts)`,
    ...earlier.map((s) => `slice ${s.n} (cannot tell whether it is merged): every file this slice changes${criteriaOf(claimed, id, s.n)}`),
  ].join('\n');
}

const AC_TOKEN = /^@(ac-[1-9][0-9]*)$/;

/** The criteria slice `k` covers, as ` — criteria: `@ac-<n>` <scenario name>; ...`, from the plan's `covers:` tokens and the ticket's scenarios; empty when the slice covers no criterion. Scenario names pass the filter every repository text of the package passes. */
function criteriaOf(claimed: RepoSnapshot, id: string, k: number): string {
  const slice = (workOf(claimed, id)?.plan?.slices ?? []).find((s) => s.n === k);
  const tags = [...new Set((slice?.covers ?? []).flatMap((c) => AC_TOKEN.exec(c)?.[1] ?? []))];
  if (tags.length === 0) return '';
  const scenarios = claimed.tickets[id]?.scenarios ?? [];
  return ' — criteria: ' + tags.map((tag) => '`@' + tag + '`' + printableName(scenarios.find((s) => s.acTag === tag)?.name)).join('; ');
}

/** A scenario name as ` <name>` through the package's filter, or nothing when there is none. */
const printableName = (name: string | undefined): string => (name === undefined ? '' : ' ' + printable(name));

/** The `sliceTouched` fact of the slice in work, read for a package: slice 2 or later of this repository; undefined on any other checkout or ticket and when the fact does not apply (withSliceTouched). */
type TouchedFact = NonNullable<RepoSnapshot['sliceTouched']>[string];
function touchedFactOf(ctx: CommandContext, claimed: RepoSnapshot, id: string): TouchedFact | undefined {
  const slice = currentSlice(ctx, id);
  if (slice === undefined || slice.repo !== undefined || slice.n < 2) return undefined;
  return withSliceTouched(ctx.root, claimed, id, slice.n).sliceTouched?.[id];
}

/**
 * GitHub #523 (item 3): on `slice/<id>/<n>` (n of 2 or more) of a sliced lane M, L or P ticket claimed at or after SLICE_CHECKS_FROM, the earlier slices whose delivered files this slice's diff changes (`fact`, from
 * touchedFactOf), one line each (`slice <k> (not merged yet|merged): <files> — criteria: `@ac-<n>` <scenario name>`), then what the person does about it. Absent when this slice changes no file of an earlier slice, and
 * for any other checkout or ticket; a range git cannot read is `(cannot tell: <why>; every earlier slice counts)` with each earlier slice of this repository and its criteria (`n` is the slice in work), never an empty section. Read only, and git alone: no `gh`.
 */
function earlierSlicesSection(claimed: RepoSnapshot, id: string, fact: TouchedFact | undefined, n?: number): string | undefined {
  if (fact === undefined) return undefined;
  if ('error' in fact) return unreadableSection(claimed, id, fact.error, n);
  if (fact.touched.length === 0) return undefined;
  return [
    ...fact.touched.map((t) => `slice ${t.slice} (${t.merged ? 'merged' : 'not merged yet'}): ${t.files.map(printable).join(', ')}${criteriaOf(claimed, id, t.slice)}`),
    '',
    "A change to a file an earlier slice delivered is a warning only. While that slice's pull request is open the change belongs on its branch, merged forward. The round whose range first holds such a change runs the slice-integration lens, and this slice's verify judges those slices' criteria again.",
  ].join('\n');
}

const SAFE_ALONE_HEADING = '## Safe alone';

/**
 * Whether the package is round 1 of the slice in work, for a lane M, L or P ticket claimed at or after SLICE_CHECKS_FROM whose plan has two or more slices (the safe-alone rule's own test, safeAloneAsked): the recorded
 * rounds are exactly the ones lying before that slice's start (the `before` count `accord round` and `accord gate done` read, through the same `withSliceRounds`): slice 1 on the claim branch before any round, slice n
 * on its own branch once slice n-1's rounds are recorded. A slice that git cannot place counts (more asked, never fewer). Undefined for every other package, a slice of another repository and a ticket that is not asked.
 */
function roundOneOfSlice(ctx: CommandContext, claimed: RepoSnapshot, id: string): { n: number; of: number } | undefined {
  if (!safeAloneAsked(claimed, id)) return undefined;
  const slice = currentSlice(ctx, id);
  if (slice === undefined || slice.repo !== undefined) return undefined;
  const recorded = (workOf(claimed, id)?.rounds?.cycles ?? []).reduce((n, c) => n + c.rounds.length, 0);
  const fact = withSliceRounds(ctx.root, claimed, id, slice.n).sliceRounds?.[id];
  if (fact !== undefined && !('error' in fact) && fact.before !== recorded) return undefined;
  if (fact === undefined && recorded !== 0) return undefined;
  return { n: slice.n, of: slice.of };
}

/** GitHub #523 (item 2): the package of round 1 of a slice asks each reviewer whether the slice is safe to merge and switch on alone; undefined for every other package (roundOneOfSlice). */
function safeAloneSection(ctx: CommandContext, claimed: RepoSnapshot, id: string): string | undefined {
  const slice = roundOneOfSlice(ctx, claimed, id);
  if (slice === undefined) return undefined;
  return [
    `This is round 1 of slice ${slice.n} of ${slice.of}. End your reply with one line: Safe alone: yes — <reason> or Safe alone: no — <reason>.`,
    'The question: with this slice and the slices before it merged and no later slice, does the default branch keep working, and can this slice be switched on alone, with no feature flag? Judge it on the diff of this slice with the slices before it.',
    'A no is also a Must: report why the slice cannot ship alone as a finding of this round.',
  ].join('\n');
}

/**
 * GitHub #523 (item 3): true when the package is the next round of slice 2 or later and its range newly changes a file an earlier slice delivered: some touched slice has no `round`, so no recorded round of the slice has read the
 * change yet. It prints the built-in slice-integration lens, in round 1 of the slice or in the later round whose fix first touches an earlier slice. A touched fact that cannot be read counts every earlier slice as touched, so
 * it prints the lens too, with `(cannot tell: ...)` in its section: the lens is never shown not needed because git could not say.
 */
const sliceIntegrationRuns = (fact: TouchedFact | undefined): boolean => fact !== undefined && ('error' in fact || fact.touched.some((t) => t.round === undefined));

/**
 * Phase 11 D-05, Ruling R9: `--lens <name> --round <k>`: the package of the k-th `## Round` section of review.md over the range the lens record rule reads (lensRoundRanges, through lensRoundPackages: the one
 * range function), with only that lens's `### Lens <name>` section, so a session refused for a skipped lens can run exactly that review. Refused: a name outside the lens name rule or with no lens file at the
 * default branch, a round out of range, a round whose package printed no lens, and a round whose package did not print that lens.
 */
function lensRoundPackage(ctx: CommandContext, id: string, name: string, asked: string, out: string | undefined): number {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new UsageError(`--lens takes a lens name, lower-case letters, digits and dashes: ${printable(name)}`);
  if (!/^[1-9][0-9]*$/.test(asked)) throw new UsageError(`--round takes a round number, 1 or more: ${asked}`);
  const k = Number(asked);
  // GitHub #523 (item 3): the slice-integration lens is a built-in lens of a slice, never of a lens file, so it has its own range and refusals
  if (name === SLICE_INTEGRATION_LENS.name) return sliceIntegrationRoundPackage(ctx, id, k, out);
  // D-18: the built-in smell lens follows the claim pin, which lensRoundPackages reads from the snapshot it is given
  const claimed = withClaimPins(ctx.root, ctx.snapshot, id);
  const read = lensRoundPackages(ctx.root, claimed, id);
  if ('error' in read) throw new UsageError(`cannot read the rounds of ${id}: ${read.error}`);
  const lens = read.lenses.find((l) => l.name === name);
  if (lens === undefined && name === UI_LENS.name) throw new UsageError(`--lens ui: ${id} is not a ui: true lane M, L or P ticket, so it has no built-in ui lens`);
  if (lens === undefined && name === SMELL_LENS.name) {
    throw new UsageError(claimPinBefore(claimed, id, SMELL_LENS_FROM) ? `--lens smell: ${id} was claimed before ${SMELL_LENS_FROM}, so it has no built-in smell lens` : `--lens smell: ${id} is not a lane M, L or P ticket, so it has no built-in smell lens`);
  }
  if (lens === undefined && name === ADVERSARIAL_LENS.name) {
    throw new UsageError(claimPinBefore(claimed, id, ADVERSARIAL_LENS_FROM) ? `--lens adversarial: ${id} was claimed before ${ADVERSARIAL_LENS_FROM}, so it has no built-in adversarial lens` : `--lens adversarial: ${id} is not a lane M, L or P ticket, so it has no built-in adversarial lens`);
  }
  if (lens === undefined) {
    throw new UsageError(`--lens ${name}: no lens file accord/lenses/${name}.md at the default branch; the lens files there are: ${read.lenses.map((l) => l.name).join(', ') || '(none)'}`);
  }
  const at = read.rounds[k - 1];
  if (at === undefined) {
    const n = read.rounds.length;
    throw new UsageError(n === 0 ? `--round ${k}: review.md of ${id} records no round` : `--round ${k}: review.md of ${id} records ${n} ${n === 1 ? 'round' : 'rounds'}`);
  }
  if (!at.lenses) throw new UsageError(`--round ${k}: the package of that round names no lens (only round 1 and a (final review) round name lenses; later rounds re-check the fixes)`);
  if (!at.printed.includes(name)) {
    throw new UsageError(`--round ${k}: the package of that round did not name lens ${name} (it named: ${at.printed.join(', ') || 'none'})`);
  }
  if (name === ADVERSARIAL_LENS.name) return adversarialPackage(ctx, id, claimed, { base: at.base, head: at.head, printedBase: at.base }, out);
  return lensRangePackage(ctx, id, claimed, { k, base: at.base, head: at.head, final: at.final }, lens, name, read.note === 'no-default-ref' ? ['(read from this checkout: no default branch)'] : [], [], out);
}

/**
 * The package of one recorded round over `round.base...round.head` with only `lens`'s block: the lens block, the commits, the stat and the diff. `note` lines follow the block; `extra` is more heading and text items
 * after the `## Team lenses` section (the slice-integration lens's touched slices and their criteria).
 */
function lensRangePackage(ctx: CommandContext, id: string, claimed: RepoSnapshot, round: { k: number; base: string; head: string; final?: boolean }, lens: LensFile, name: string, note: string[], extra: string[], out: string | undefined): number {
  const range = `${abbrev(round.base)}...${abbrev(round.head)}`;
  let pkg;
  let left: LeftOut | undefined;
  try {
    left = leftOutOf(ctx.root, claimed, id, round.base, round.head);
    pkg = packageDiff(ctx.root, { base: round.base, head: round.head, def: defaultRefOf(ctx.root), allowPlainLog: false, parts: true, mapLayout: mapLayoutOf(ctx.snapshot), ...leftOutOptions(left) });
  } catch (e) {
    if (e instanceof UsageError) throw e;
    throw new UsageError(`cannot diff round ${round.k} (${range}): ${why(e)}`);
  }
  const body = diffBody(pkg, left);
  const diffPkg = pkg;
  const routing = routingOf(ctx, id, claimed, () => triggersOfRange(ctx, diffPkg.diff, diffPkg.changed, { root: ctx.root, head: round.head }, diffPkg.unread));
  const parts = [
    `# Lens package: ${id} (${pkg.excluded ? `${range}, without ${pkg.short}` : range})\nHead: ${abbrev(round.head)}`,
    '## Team lenses',
    [lensBlock(lens, uiReviewMapped(ctx), undefined, routing?.routed.dispatch, round.final === true ? (routing?.routed.dispatchFinal ?? plainDispatch) : undefined), ...note].join('\n\n'),
    ...extra,
    '## Commits',
    pkg.commits || '(none)',
    '## Stat',
    withMapLine(pkg.stat || '(no changes)', pkg.mapFiles) + body.note,
    '## Diff',
    body.diff || '(no changes)',
  ];
  const finalUi = name === UI_LENS.name && uiReviewMapped(ctx) && round.final === true;
  emit(ctx, id, parts.join('\n\n') + '\n', out, abbrev(round.head), undefined, reviewerLineOf(ctx, routing, finalUi ? UI_FINAL_REVIEWER : name === UI_LENS.name && uiReviewMapped(ctx) ? 'accord-reviewer-ui' : 'accord-reviewer', name, finalUi));
  return 0;
}

/**
 * GitHub #523 (item 3): `--lens slice-integration --round <k>`: the package of round k over the range the lens record rule reads (lensRoundRanges), with the slice-integration lens block, the earlier slices this slice
 * changed the files of and their criteria. Round k must be the round `accord round` asks the lens of: the first round whose range holds the change. Refused: a ticket that is not lane M, L or P or was claimed before SLICE_CHECKS_FROM,
 * a checkout that works no slice 2 or later of this repository, a slice that changes no file of an earlier slice, a round out of range and a round whose range does not first change a file of an earlier slice (the fact's `round`). A touched fact or a
 * rounds fact git could not give is not a refusal: every earlier slice counts as touched and the newest round is the round that is asked, which is the one `accord round` names.
 */
function sliceIntegrationRoundPackage(ctx: CommandContext, id: string, k: number, out: string | undefined): number {
  const name = SLICE_INTEGRATION_LENS.name;
  const lane = ctx.snapshot.tickets[id]?.frontmatter?.lane;
  if (lane !== 'M' && lane !== 'L' && lane !== 'P') throw new UsageError(`--lens ${name}: ${id} is not a lane M, L or P ticket, so it has no built-in ${name} lens`);
  const claimed = withClaimPins(ctx.root, ctx.snapshot, id);
  if (claimPinBefore(claimed, id, SLICE_CHECKS_FROM)) throw new UsageError(`--lens ${name}: ${id} was claimed before ${SLICE_CHECKS_FROM}, so it has no built-in ${name} lens`);
  const slice = currentSlice(ctx, id);
  if (slice === undefined || slice.repo !== undefined || slice.n < 2) {
    throw new UsageError(`--lens ${name}: this checkout works no slice 2 or later of ${id} in this repository; check out the slice branch (slice/${id}/<n>)`);
  }
  const fact = withSliceTouched(ctx.root, claimed, id, slice.n).sliceTouched?.[id];
  const unknownTouched = fact !== undefined && 'error' in fact;
  if (!unknownTouched && (fact === undefined || fact.touched.length === 0)) {
    throw new UsageError(`--lens ${name}: no earlier slice's delivered file is changed by slice ${slice.n} of ${id}, so the lens does not apply`);
  }
  const ranges = lensRoundRanges(ctx.root, claimed, id);
  if ('error' in ranges) throw new UsageError(`cannot read the rounds of ${id}: ${ranges.error}`);
  const at = ranges.rounds[k - 1];
  if (at === undefined) {
    const n = ranges.rounds.length;
    throw new UsageError(n === 0 ? `--round ${k}: review.md of ${id} records no round` : `--round ${k}: review.md of ${id} records ${n} ${n === 1 ? 'round' : 'rounds'}`);
  }
  // the lens runs on the round whose range first holds the change to an earlier slice's file (`round` of the fact), which is round 1 of the slice when the slice changed such a file by then
  const rounds = withSliceRounds(ctx.root, claimed, id, slice.n).sliceRounds?.[id];
  if (rounds !== undefined && !('error' in rounds) && k <= rounds.before) {
    throw new UsageError(`--round ${k}: that round is not a round of slice ${slice.n}; round ${k} of review.md belongs to an earlier slice, and the lens runs on the round of slice ${slice.n} whose range first changes a file of an earlier slice`);
  }
  // a fact git could not give: every earlier slice counts as touched and the newest round is the round that is asked, the one `accord round` names
  if (unknownTouched || (rounds !== undefined && 'error' in rounds)) {
    const newest = ranges.rounds.length;
    if (k !== newest) {
      throw new UsageError(`--round ${k}: git could not read ${unknownTouched ? 'which earlier slices' : 'where the slice in work starts, so which round first changes the files of an earlier slice,'} for slice ${slice.n}, so the lens runs on the newest round, round ${newest}`);
    }
    const everyone = unknownTouched ? unreadableSection(claimed, id, fact.error, slice.n) : (earlierSlicesSection(claimed, id, fact as NonNullable<typeof fact>, slice.n) as string);
    return lensRangePackage(ctx, id, claimed, { k, base: at.base, head: at.head }, SLICE_INTEGRATION_LENS, name, [], [EARLIER_TOUCHED_HEADING, everyone], out);
  }
  const touched = fact as Extract<NonNullable<typeof fact>, { touched: unknown }>;
  const asked = touched.touched.filter((t) => t.round === k);
  if (asked.length === 0) {
    const first = [...new Set(touched.touched.flatMap((t) => (t.round === undefined ? [] : [t.round])))].sort((x, y) => x - y);
    const where = first.length === 0 ? 'no recorded round yet reads such a change, so the package of the next round carries the lens' : `the round${first.length === 1 ? '' : 's'} whose range first holds such a change ${first.length === 1 ? 'is' : 'are'} round ${first.join(', ')}`;
    throw new UsageError(`--round ${k}: that round's range does not first change a file of an earlier slice; ${where}`);
  }
  const section = earlierSlicesSection(claimed, id, { n: touched.n, touched: asked }) as string;
  return lensRangePackage(ctx, id, claimed, { k, base: at.base, head: at.head }, SLICE_INTEGRATION_LENS, name, [], [EARLIER_TOUCHED_HEADING, section], out);
}

/** The lines of the ticket's `## <name>` section as the adversarial package prints them: HTML comments dropped, every line through printable(), a line that would read as a heading shown indented, no blank line at either end. */
function ticketSection(ctx: CommandContext, id: string, name: string): string {
  const section = ctx.snapshot.tickets[id]?.sections.find((x) => x.heading.trim().toLowerCase() === name.toLowerCase());
  if (section === undefined) return '(none)';
  const lines = section.lines
    .map((l) => l.text)
    .join('\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .split('\n')
    .map((l) => (/^\s*#/.test(l) ? '    ' + printable(l) : printable(l)));
  while (lines.length > 0 && lines[0].trim() === '') lines.shift();
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();
  return lines.join('\n') || '(none)';
}

/**
 * GitHub #520: the adversarial lens's package over `base...head`: the ticket's Intent and acceptance criteria, the lens's own block, the stat and the diff, and nothing the builder wrote to explain the change: no `## Commits`,
 * no ledger Ruling, no `## Approach`, and no ticket record in the diff (a ticket claimed at or after PACKAGE_RECORDS_FROM leaves them out of `## Diff`, and every ticket the lens runs on is). `printedBase` is the base the
 * block's command names, so the command it prints is the one that wrote this package.
 */
function adversarialPackage(ctx: CommandContext, id: string, claimed: RepoSnapshot, at: { base: string; head: string; printedBase: string }, out: string | undefined): number {
  const lane = ctx.snapshot.tickets[id]?.frontmatter?.lane;
  const range = `${abbrev(at.base)}...${abbrev(at.head)}`;
  let pkg;
  let left: LeftOut | undefined;
  try {
    left = leftOutOf(ctx.root, claimed, id, at.base, at.head);
    pkg = packageDiff(ctx.root, { base: at.base, head: at.head, def: defaultRefOf(ctx.root), allowPlainLog: false, parts: true, mapLayout: mapLayoutOf(ctx.snapshot), ...leftOutOptions(left) });
  } catch (e) {
    if (e instanceof UsageError) throw e;
    throw new UsageError(`cannot diff ${range}: ${why(e)}`);
  }
  const body = diffBody(pkg, left);
  const diffPkg = pkg;
  const routing = routingOf(ctx, id, claimed, () => triggersOfRange(ctx, diffPkg.diff, diffPkg.changed, { root: ctx.root, head: at.head }, diffPkg.unread));
  const parts = [
    `# Lens package: ${id} (${pkg.excluded ? `${range}, without ${pkg.short}` : range})\nHead: ${abbrev(at.head)}`,
    '## Intent',
    ticketSection(ctx, id, 'Intent'),
    '## Acceptance criteria',
    ticketSection(ctx, id, 'Acceptance criteria'),
    '## Team lenses',
    lensBlock(ADVERSARIAL_LENS, uiReviewMapped(ctx), adversarialLine(ctx, id, lane, at.printedBase, routing?.routed.triggers ?? UNROUTED.triggers)),
    '## Stat',
    withMapLine(pkg.stat || '(no changes)', pkg.mapFiles) + body.note,
    '## Diff',
    body.diff || '(no changes)',
  ];
  emit(ctx, id, parts.join('\n\n') + '\n', out, abbrev(at.head), undefined, reviewerLineOf(ctx, routing, 'accord-reviewer', ADVERSARIAL_LENS.name));
  return 0;
}

/** The start of every refusal of `--base` on a version 2 record. */
const LOOP_BASE = "in a version 2 review record every loop round is built from the last round's head; ";

/**
 * Why `given` is no base for the final review of a version 2 record, or undefined when it is one: the plan's baseline, or, with the plan stage off, the default branch (or where this branch left it). The one check
 * `accord review-package --base` and `--lens adversarial --base` share, so the lens package and the final package read the same range.
 */
function finalBaseProblem(root: string, given: string, baseline: string | undefined, planOffDefault: string | undefined): string | undefined {
  const sha = shaIn(root, given);
  if (planOffDefault !== undefined) {
    let mergeBase: string | undefined;
    try {
      mergeBase = gitIn(root, ['merge-base', planOffDefault, 'HEAD']).trim();
    } catch {
      mergeBase = undefined;
    }
    return sha !== undefined && (sha === shaIn(root, planOffDefault) || sha === mergeBase) ? undefined : '--base is accepted only for the final review, as the default branch (the plan stage is off): ' + planOffDefault;
  }
  return baseline !== undefined && sha !== undefined && sha === shaIn(root, baseline) ? undefined : "--base is accepted only for the final review, as the plan's baseline: " + (baseline ?? '(none)');
}

/**
 * GitHub #520: `--lens adversarial --base <base>`: the adversarial package of the final review, written before the final round is recorded (after it, `--lens adversarial --round <k>` writes the same package). Refused for a
 * ticket that is no lane M, L or P ticket, one claimed before ADVERSARIAL_LENS_FROM, a record with no round, one whose final review is already recorded (the lens runs once per ticket), and a base the final review would refuse.
 */
function adversarialBasePackage(ctx: CommandContext, id: string, given: string, out: string | undefined): number {
  const lane = ctx.snapshot.tickets[id]?.frontmatter?.lane;
  if (lane !== 'M' && lane !== 'L' && lane !== 'P') throw new UsageError(`--lens adversarial: ${id} is not a lane M, L or P ticket, so it has no built-in adversarial lens`);
  const claimed = withClaimPins(ctx.root, ctx.snapshot, id);
  if (claimPinBefore(claimed, id, ADVERSARIAL_LENS_FROM)) throw new UsageError(`--lens adversarial: ${id} was claimed before ${ADVERSARIAL_LENS_FROM}, so it has no built-in adversarial lens`);
  const rec = workOf(ctx.snapshot, id)?.rounds;
  if (rec === undefined || rec.version !== 2 || !rec.cycles.some((c) => c.rounds.length > 0)) {
    throw new UsageError(`--lens adversarial --base: the lens runs in the final review, which follows a recorded round; review.md of ${id} is no version 2 record with a round`);
  }
  const recorded = rec.cycles.flatMap((c) => c.rounds);
  const finalAt = recorded.findIndex((r) => r.final === true);
  if (finalAt >= 0) throw new UsageError(`--lens adversarial --base: review.md of ${id} already records its (final review) round, round ${finalAt + 1}, and the lens runs once per ticket; name the recorded round: --lens adversarial --round ${finalAt + 1}`);
  const baseline = workOf(ctx.snapshot, id)?.plan?.baseline;
  const planOffDefault = baseline === undefined && stageOff(ctx.snapshot, id, 'plan') ? defaultRefOf(ctx.root) : undefined;
  const problem = finalBaseProblem(ctx.root, given, baseline, planOffDefault);
  if (problem !== undefined) throw new UsageError(LOOP_BASE + problem);
  if (!REF.test(given)) throw new UsageError('not a git ref: ' + given);
  const head = shaIn(ctx.root, 'HEAD');
  if (head === undefined) throw new UsageError('the repository has no commit to review');
  return adversarialPackage(ctx, id, claimed, { base: shaIn(ctx.root, given) ?? given, head, printedBase: given }, out);
}

/** The start of the slice this checkout is on when it is on `slice/<id>/<n>` of this ticket; undefined on any other branch, and when git cannot say. */
function sliceBase(ctx: CommandContext, id: string): string | undefined {
  const name = ctx.branch === undefined ? currentBranch(ctx.root) : ctx.branch.name;
  const slice = name === undefined ? undefined : sliceOfBranch(name);
  return slice === undefined || slice.id !== id ? undefined : sliceStart(ctx.root, ctx.snapshot, id, slice.n);
}

export function reviewPackage(ctx: CommandContext, id: string, options: { base?: string; security?: boolean; round?: string; lens?: string; out?: string }): number {
  const ticket = requireLaneTicket(ctx, id);
  refuseLaneR(ticket, id, 'review package');
  if (options.lens !== undefined) {
    // Phase 11 D-05: the lens package of a recorded round; the lens, the round and the security package never mix
    if (options.security === true) throw new UsageError('--lens and --security are two different packages: give one of them');
    // GitHub #520: the adversarial lens alone takes --base, for the final review's package before that round is recorded
    if (options.lens === ADVERSARIAL_LENS.name && options.base !== undefined && options.round === undefined) return adversarialBasePackage(ctx, id, options.base, options.out);
    if (options.round === undefined) throw new UsageError('--lens takes the recorded round to review: give --round <k>' + (options.lens === ADVERSARIAL_LENS.name ? ', or --base <the plan baseline> for the final review before it is recorded' : ''));
    if (options.base !== undefined) throw new UsageError('--round takes the range of the recorded round; give no --base');
    return lensRoundPackage(ctx, id, options.lens, options.round, options.out);
  }
  if (options.round !== undefined && options.security !== true) throw new UsageError('--round is for the security package: give --security too');
  if (options.security === true && options.round !== undefined) {
    if (options.base !== undefined) throw new UsageError('--round takes the range of the recorded round; give no --base');
    return securityRoundPackage(ctx, id, options.round, options.out);
  }
  const laneS = ticket.frontmatter?.lane === 'S';
  const git = (args: string[]) =>
    execFileSync('git', args, {
      cwd: ctx.root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
    });
  const commitOf = (ref: string): string | undefined => {
    try {
      return git(['rev-parse', '--verify', '--quiet', ref + '^{commit}']).trim();
    } catch {
      return undefined;
    }
  };
  // ST-LN-57: a version 2 record builds every loop round from the last round's head; a version 1 or
  // unversioned record with rounds keeps today's package.
  const work = workOf(ctx.snapshot, id);
  const rec = work?.rounds;
  const v2 = rec?.version === 2;
  const old = rec !== undefined && !v2 && rec.cycles.some((c) => c.rounds.length > 0);
  const baseline = work?.plan?.baseline;
  // ST-LN-50 D-08: with the plan stage off a ticket has no plan baseline, so its work is read from the default branch, as lane S's is (and as readWalk and the round facts read it).
  const planOffDefault = !laneS && baseline === undefined && stageOff(ctx.snapshot, id, 'plan') ? defaultRefOf(ctx.root) : undefined;
  let lastHead: string | undefined;
  if (v2) {
    if (options.base !== undefined) {
      if (laneS) throw new UsageError(LOOP_BASE + 'lane S takes no --base');
      const problem = finalBaseProblem(ctx.root, options.base, baseline, planOffDefault);
      if (problem !== undefined) throw new UsageError(LOOP_BASE + problem);
    } else {
      let k = rec!.cycles.length - 1;
      while (k >= 0 && rec!.cycles[k].rounds.length === 0) k--;
      if (k >= 0) {
        const rounds = rec!.cycles[k].rounds;
        const last = rounds[rounds.length - 1];
        if (last.head === undefined) throw new UsageError(`round ${rounds.length} of cycle ${k + 1} names no readable head in review.md; fix its heading`);
        if (commitOf(last.head) === undefined) {
          throw new UsageError(
            `round ${rounds.length} of cycle ${k + 1}'s head ${last.head} names no commit in this repository; after a rebase, retype each round's head to the commit that now holds the same change`,
          );
        }
        lastHead = last.head;
      }
    }
  }
  // The default ref read for a lane S base is the one the exclusion below uses.
  const laneSDefault = laneS && (options.base === undefined || v2) ? defaultRefOf(ctx.root) : undefined;
  // Phase 15 D-10: on a slice branch (slice 2 or later) before any round is recorded, the package reads from where the slice starts, so each slice is reviewed on its own diff; a round's head and --base come first.
  const roundless = rec === undefined || rec.cycles.every((c) => c.rounds.length === 0);
  const sliceAt = !laneS && lastHead === undefined && options.base === undefined && roundless ? sliceBase(ctx, id) : undefined;
  const base = lastHead ?? options.base ?? sliceAt ?? roundOneBase(ctx.root, ctx.snapshot, id, { defaultRef: laneS ? laneSDefault : planOffDefault });
  if (base === undefined) {
    throw new UsageError(
      laneS
        ? 'no --base given and no default branch: none of origin/HEAD, origin/main, origin/master, main or master resolves'
        : stageOff(ctx.snapshot, id, 'plan')
          ? 'no --base given, the plan stage is off so there is no plan baseline, and no default branch: none of origin/HEAD, origin/main, origin/master, main or master resolves'
          : 'no --base given and plan.md records no baseline:',
    );
  }
  if (!REF.test(base)) throw new UsageError('not a git ref: ' + base);
  const range = base + '...HEAD';
  try {
    git(['rev-parse', '--verify', '--quiet', base + '^{commit}']);
  } catch {
    let headless = false;
    try {
      git(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
    } catch {
      headless = true;
    }
    throw new UsageError(headless ? 'the repository has no commit to review' : 'unknown base ref: ' + base);
  }
  const def = laneSDefault ?? defaultRefOf(ctx.root);
  // the claim pin decides the lens, the product blocks and the records of ## Diff, never the working-tree pin
  let claimedRead: RepoSnapshot | undefined;
  const claimedOf = (): RepoSnapshot => (claimedRead ??= withClaimPins(ctx.root, ctx.snapshot, id));
  const f = branchFactFor(ctx, id, { defaultRef: def });
  const s = { ...ctx.snapshot, branchFacts: { [id]: f } };
  let parts: string[];
  let label: string;
  let diffText: string;
  let changedFiles: string[];
  let unread: string[] | undefined;
  let mapFiles: string[];
  try {
    // ST-LN-36: the package diff of a head is one function (the security record rule reads each round's head through it); ST-LN-26's exclusion of a merge from the default branch lives there.
    // #522: for a ticket claimed at or after PACKAGE_RECORDS_FROM the printed ## Diff leaves ticket records out through a second read; the security package prints no ## Diff, so it asks for none.
    const out = options.security === true ? undefined : leftOutOf(ctx.root, claimedOf(), id, base, 'HEAD');
    const pkg = packageDiff(ctx.root, { base, head: 'HEAD', def, allowPlainLog: old, parts: true, mapLayout: mapLayoutOf(ctx.snapshot), ...leftOutOptions(out) });
    const changed = pkg.changed;
    const body = diffBody(pkg, out);
    label = pkg.excluded ? `${base}..HEAD, without ${pkg.short}` : range;
    parts = [
      `# Review package: ${id} (${label})`,
      '## Commits',
      pkg.commits || '(none)',
      '## Stat',
      withMapLine(pkg.stat || '(no changes)', pkg.mapFiles) + body.note,
      '## Diff',
      body.diff || '(no changes)',
    ];
    mapFiles = pkg.mapFiles;
    // ST-LN-36 D-05: the security triggers read the package's own diff text and changed list, so they run no git command of their own.
    diffText = pkg.diff;
    changedFiles = changed;
    unread = pkg.unread;
    const undeclared = undeclaredFiles(s, id, changed);
    parts.splice(
      parts.indexOf('## Diff'),
      0,
      '## Undeclared files',
      undeclared === undefined ? '(no plan)' : undeclared.join('\n') || '(none)',
    );
  } catch (e) {
    if (e instanceof UsageError) throw e;
    throw new UsageError(`cannot diff ${range}: ${why(e)}`);
  }
  // ST-LN-62: what `accord gate done` would name, shown before it runs; the command never fails on the fact.
  let headLine: string | undefined;
  if (!old) {
    const walk = readWalk(ctx.root, { laneS, def, baseline, planOff: stageOff(ctx.snapshot, id, 'plan') });
    const commit = ctx.snapshot.git?.commit;
    const head = 'error' in walk ? '(cannot tell: ' + walk.error + ')' : commit === undefined ? '(cannot tell: no commit)' : nearestCode(walk, commit, id, mapPathOf(mapLayoutOf(ctx.snapshot)));
    headLine = head;
    parts[0] += '\nHead: ' + head;
  }
  const shown: string[] = [];
  if (laneS) {
    const o = outsideScope(s, id);
    shown.push(
      '## Out-of-scope files',
      'error' in f ? cannot(f.error) : o !== undefined && 'cannot' in o ? cannot(o.cannot) : o?.paths.join('\n') || '(none)',
    );
  }
  const signs = interfaceSigns(s, id);
  shown.push(
    '## Interface signs',
    'error' in f ? cannot(f.error) : signs?.map((x) => `${x.path}: ${x.sign}`).join('\n') || '(none)',
  );
  // Phase 08.9.3 D-04, D-05: read before anything is written, so a repository with no clone stops the command with its D-02 line and no package.
  const others = repositorySections(ctx, id, options);
  const sec = securitySections(s, diffText, changedFiles, options.security === true, { root: ctx.root, head: 'HEAD' }, unread, others.repos);
  // the package's triggers (its `## Security triggers` names one; a changed path is under `sensitive:`) decide the pair its reviewer lines name; read only for a ticket claimed at or after REVIEWER_ROUTE_FROM
  const routing = routingOf(ctx, id, claimedOf(), () => packageTriggers(ctx.snapshot.config, changedFiles, sec.triggered, baseConfigOf(ctx.root)));
  if (options.security === true) {
    // The security package: the same range and diff, but only the checklist, the triggers and the hunks they match.
    const at = parts[0].indexOf('\nHead: ');
    emit(ctx, id, securityText(withMapLine(`# Security package: ${id} (${label})${at < 0 ? '' : parts[0].slice(at)}`, mapFiles), sec), options.out, headLine, undefined, reviewerLineOf(ctx, routing, 'accord-reviewer', 'security'));
    return 0;
  }
  // the final review's package (--base on a version 2 record) says before the round is recorded that its last fix needs a security review
  const finalSecurity = v2 && options.base !== undefined ? finalSecurityLine(ctx, claimedOf(), id) : undefined;
  shown.push('## Security triggers', sec.triggers, ...(finalSecurity === undefined ? [] : [finalSecurity]));
  // Phase 11 D-04: a package after a recorded round re-checks fixes and names no lens; round 1 and the final review (--base) name the lenses the package's own diff touches.
  const later = lastHead !== undefined || (old && options.base === undefined);
  // D-18 Ruling: the smell lens follows the claim pin, so a ticket claimed before the smell cut-off gets none (lane S has no dispatched reviewer and reads no claim)
  const laneOf = ticket.frontmatter?.lane;
  const claimed = claimedOf();
  const smell = (laneOf === 'M' || laneOf === 'L' || laneOf === 'P') && !claimPinBefore(claimed, id, SMELL_LENS_FROM);
  // GitHub #520: the adversarial lens is in the final review (--base on a version 2 record that holds a round) of a lane M, L or P ticket claimed at or after its cut-off, once per ticket: not when a final review is already recorded
  const finalRecorded = rec?.cycles.some((c) => c.rounds.some((r) => r.final === true)) === true;
  const adversarial =
    v2 && options.base !== undefined && rec!.cycles.some((c) => c.rounds.length > 0) && !finalRecorded && (laneOf === 'M' || laneOf === 'L' || laneOf === 'P') && !claimPinBefore(claimed, id, ADVERSARIAL_LENS_FROM)
      ? { id, base: options.base }
      : undefined;
  // GitHub #523 (item 3): the earlier slices this slice's diff changes the files of, read once for the lens and for the section below
  const touchedFact = touchedFactOf(ctx, claimed, id);
  const integration = options.base === undefined && sliceIntegrationRuns(touchedFact);
  const lenses = lensSection(ctx, laneOf, def, changedFiles, others.repos, later, ticket.frontmatter?.ui === true, smell, adversarial, routing?.routed, integration, options.base !== undefined);
  if (lenses !== undefined) shown.push('## Team lenses', lenses);
  shown.push('## Slop', slopSection(ctx, s, id, def));
  // Phase 10 D-13, D-14: the tests a later commit changed after the red-first task wrote them, and the Rulings that name a file, read from git and the ledger alone
  const changedTests = changedTestsSection(ctx, id, ticket.frontmatter?.lane);
  if (changedTests !== undefined) shown.push('## Tests changed since the red-first task', changedTests);
  shown.push('## Rulings that name a file', rulingsSection(ctx, id));
  // GitHub #523 (item 3): a later slice that changes what an earlier slice delivered is named, on every package of the slice
  const inWork = currentSlice(ctx, id)?.n;
  const touchedEarlier = [warningLines(sliceWarnings(ctx.root, claimed, id, inWork, touchedFact)), earlierSlicesSection(claimed, id, touchedFact, inWork)].filter((t) => t !== undefined && t !== '').join('\n\n');
  if (touchedEarlier !== '') shown.push(EARLIER_TOUCHED_HEADING, touchedEarlier);
  // GitHub #521: round 1 alone (no recorded round, no --base) answers each approach risk the owner accepted against the built code
  if (options.base === undefined && roundless) {
    const risks = approachRisksSection(claimed, id);
    if (risks !== undefined) shown.push(APPROACH_RISKS_HEADING, risks);
  }
  // GitHub #523 (item 2): round 1 of each slice of a sliced ticket is asked whether the slice is safe to merge and switch on alone
  if (options.base === undefined) {
    const alone = safeAloneSection(ctx, claimed, id);
    if (alone !== undefined) shown.push(SAFE_ALONE_HEADING, alone);
  }
  // D-03, D-05, D-07: the reviewer's product blocks, read from the default ref this function already read (no second lookup); a clone with no default ref gets the working copy and the one line saying so.
  // A ticket claimed at or after PRODUCT_RULES_FROM is reviewed against the default branch's glossary and business rules too, and sees the branch's change to all three files; an older claim keeps the package it always had.
  const withRules = !claimPinBefore(claimed, id, PRODUCT_RULES_FROM);
  const defaultCopy = (file: string) => readProductText(ctx.root, { from: 'default', ref: def }, file);
  const rules = withRules ? defaultCopy(BUSINESS_RULES_FILE) : undefined;
  const changed = productChange(ctx.root, def, 'HEAD', withRules ? [CONVENTIONS_FILE, GLOSSARY_FILE, BUSINESS_RULES_FILE] : CONVENTIONS_FILE);
  const product = productBlocks(
    'reviewer',
    {
      ruleset: cliRuleset(),
      epic: epicBlock(epicSnapshot(ctx, id), id),
      conventions: defaultCopy(CONVENTIONS_FILE),
      ...(withRules ? { glossary: defaultCopy(GLOSSARY_FILE), rules } : {}),
      changed,
    },
    { layout: withRules ? 'rules' : 'shared' },
  );
  // The rules this package delivered, and the commit it was built at, go to a file `accord record round` copies into the round: a finding may rest on a rule only when the record says it was delivered.
  if (withRules) {
    const built = resolveCommit(ctx.root, 'HEAD');
    const delivered = deliveredRules(rules, changed);
    if (built !== undefined) writeDeliveredFile(ctx.root, id, DELIVERED_FILE.review, built, deliveredLines(delivered.index, delivered.added));
  }
  // The tip of each other repository this package printed a range for, and the commit it was built at, go to a file `accord record round` copies into the round: gate done compares the last reviewed tip with the verified head.
  if (others.text !== '') {
    const built = resolveCommit(ctx.root, 'HEAD');
    if (built !== undefined)
      writeRepoTipsFile(
        ctx.root,
        id,
        built,
        others.repos.flatMap((o) => (o.slice !== undefined && o.tip !== undefined && /^[0-9a-f]{40}$/.test(o.tip) ? [{ repo: o.name, slice: o.slice, sha: o.tip }] : [])),
      );
  }
  parts.splice(parts.indexOf('## Stat'), 0, ...shown, ...product);
  if (others.text !== '') parts.push(others.text);
  // #522: the ruleset, epic, conventions, glossary and rules blocks count for their heading line alone toward the size budget; the branch's change to the product files is part of the change and counts in full
  const embedded = new Set(product.filter((block) => !block.startsWith(CHANGED_HEADING)));
  const counted = parts.map((part) => (embedded.has(part) ? part.split('\n', 1)[0] : part)).join('\n\n') + '\n';
  const reviewer = reviewerLineOf(ctx, routing, options.base === undefined ? 'accord-reviewer' : 'accord-final-reviewer', undefined, options.base !== undefined);
  // on the terminal the security line stands beside the reviewer line
  emit(ctx, id, parts.join('\n\n') + '\n', options.out, headLine, counted, [reviewer, finalSecurity].filter((l) => l !== undefined).join('\n') || undefined);
  return 0;
}
