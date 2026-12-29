// Phase 10 D-14, 10-ac-22, 10-ac-20, 999.60, T-10-21, T-10-23: `accord record round <id> <reply> [--plan | --approach] [--final] [--lens <name>] [--append] [--head <sha>]` writes the next critic or review round of a record from an
// agent's reply file. The text is built in core (appendRound) and written only when it parses back with no record problem; a reply the record grammar rejects, or one that tries to forge a heading, a verdict, a Ruling or a version line,
// is refused with its line and nothing is written. A review round's heading, `Security:` line, `Lens: <name> ran` line and `Delivered:` lines are this command's own facts (HEAD or `--head`, the package's triggers, the lens the reply was recorded for, the rules the package delivered), never
// typed. The verb commits nothing and touches no file but the one record. Two runs on one ticket's records never lose a write: each read-modify-write holds an exclusive lock under the git directory. Exit 0 wrote; 1 refused; 2 usage.
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { ACCEPTED_RISK_FROM, ADVERSARIAL_LENS_FROM, AMBIGUOUS_FROM, answersClosed, appendClosed, appendRound, appendVerdict, BUILT_IN_LENS_NAMES, BUSINESS_RULES_FILE, claimPinBefore, CONVENTIONS_FILE, CONVERGED_MUST_FROM, convergedOverMust, cycleOpen, DOES_NOT_HOLD_FROM, FIX_REPORT_KEY_FROM, GENERIC_KINDS_FROM, GLOSSARY_FILE, isRunnableLens, JUDGE_FROM, JUDGE_PLACE_FROM, LENS_MARK_FROM, LENS_SECTION_FROM, LENSES_FROM, mapLayoutOf, mapPathOf, markFinding, NO_NICE_FROM, parseLens, parseRounds, pendingAddedCode, planRoundKind, recordProblems, SECURITY_TRIGGER_FROM, securityExempt, SLICE_CHECKS_FROM, SMELL_LENS_FROM, splitPlace, stageOff, workOf } from '@accord-dev/accord-core';
import type { DeliveredRule, Ledger, MarkAnswer, MarkFault, PlanKind, RepoSnapshot, RepoTip, RoundKind, RoundRecord } from '@accord-dev/accord-core';
import { assertNoLink } from '../guard.js';
import { withClaimPins } from '../load/claim-facts.js';
import { readFixReportEntries } from '../load/fix-reports.js';
import { defaultRefOf, UsageError, withReturnFacts } from '../load/fs.js';
import { withLensFacts } from '../load/lens-facts.js';
import { readLensFiles } from '../load/lens-files.js';
import { takeLock } from '../load/lock.js';
import { roundOneBase } from '../load/package-diff.js';
import { placeExists, placeNotCheckedLine, siblingPlaceExists, trackedPlaces, withPlaceFacts } from '../load/place-facts.js';
import type { NotChecked } from '../load/place-facts.js';
import { resolveCommit } from '../load/product.js';
import { DELIVERED_FILE, readDeliveredFile, readRepoTipsFile, REPO_TIPS_FILE, REPORT_DIR } from '../load/report.js';
import { withRecordPins, withRoundFacts } from '../load/round-facts.js';
import { firstTriggers, noBaseReason, securityRoundRanges, triggersOfRange } from '../load/security-facts.js';
import { nearestCode, readWalk } from '../load/walk.js';
import type { CommandContext } from '../run.js';
import { renderedFilesOf } from './branch-fact.js';
import { refuseLaneR, requireLaneTicket } from './lane-args.js';

export interface RecordRoundOptions {
  plan?: boolean;
  approach?: boolean;
  final?: boolean;
  lens?: string;
  append?: boolean;
  head?: string;
}

const FILE: Record<RoundKind, string> = { review: 'review.md', plan: 'plan-review.md', approach: 'approach-review.md' };
const MAX_REPLY = 1024 * 1024;
const LENS_NAME = /^[a-z0-9][a-z0-9-]*$/;
const SHA = /^[0-9a-f]{7,40}$/i;

/** The reply file's text: a regular file (never a link) of at most 1 MiB, under the repository or not. */
function readReply(ctx: CommandContext, cwd: string, arg: string): string {
  const abs = resolve(cwd, arg);
  const found = lstatSync(abs, { throwIfNoEntry: false });
  if (found === undefined) throw new UsageError(`no reply file ${arg}`);
  if (!found.isFile()) throw new UsageError(`${arg} is not a regular file`);
  if (found.size > MAX_REPLY) throw new UsageError(`${arg} is larger than ${MAX_REPLY} bytes; a reply holds findings, not the work it reviewed`);
  const inside = relative(ctx.root, abs);
  if (inside !== '' && !inside.startsWith('..') && !isAbsolute(inside)) assertNoLink(ctx.root, inside.split(sep).join('/'));
  return readFileSync(abs, 'utf8');
}

/** The lock of a ticket's records: created exclusively for one read-modify-write and removed after it. */
function lockPathOf(root: string, id: string): string {
  const raw = execFileSync('git', ['rev-parse', '--git-path', `accord-record-${id}.lock`], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  return resolve(root, raw);
}

/** The full sha of the commit a review round reviewed: `--head <sha>` after git has verified it, else HEAD of this checkout; a usage error when git knows no such commit. */
function headOf(root: string, asked: string | undefined): string {
  if (asked !== undefined && !SHA.test(asked)) throw new UsageError(`--head ${asked} is not a commit sha (7 to 40 hex digits)`);
  try {
    return execFileSync('git', ['rev-parse', '--verify', '--quiet', `${asked ?? 'HEAD'}^{commit}`], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim().toLowerCase();
  } catch {
    throw new UsageError(asked === undefined ? 'HEAD names no commit in this repository' : `--head ${asked} names no commit in this repository`);
  }
}

/** `snapshot` as if the ticket's record of `kind` read as `rec`: what `accord round` would read once the round is written. */
function withRounds(snapshot: RepoSnapshot, id: string, kind: RoundKind, rec: RoundRecord): RepoSnapshot {
  const key = kind === 'review' ? 'rounds' : kind === 'plan' ? 'planRounds' : 'approachRounds';
  return { ...snapshot, work: { ...snapshot.work, [id]: { ...snapshot.work?.[id], [key]: rec } } };
}

/** The kind of the plan round about to be written, over the record as it stands and with the place facts its answers need: what `accord round` printed for the same record. */
function nextPlanKind(ctx: CommandContext, claimed: RepoSnapshot, id: string, file: string, before: string | undefined): PlanKind {
  const rec = before === undefined ? undefined : parseRounds(file, before, 'plan');
  if (rec === undefined) return planRoundKind(undefined, new Set());
  const snapshot = withPlaceFacts(ctx.root, withRounds(claimed, id, 'plan', rec), id);
  return planRoundKind(rec.cycles[rec.cycles.length - 1], answersClosed(snapshot, id, 'plan', rec.cycles.length - 1));
}

const plural = (n: number, one: string, many = one + 's'): string => `${n} ${n === 1 ? one : many}`;

/** The lens a reviewer reply is recorded for: what its findings are marked with and whether the round records `Lens: <name> ran`, by the rules of the ticket's claim pin. A team lens needs a file at the default branch. */
function lensOf(ctx: CommandContext, claimed: RepoSnapshot, id: string, name: string | undefined): { mark?: string; ran?: string } {
  if (name === undefined) return {};
  if (!LENS_NAME.test(name)) throw new UsageError(`--lens ${name} is not a lens name (lower-case letters, digits and hyphens)`);
  if ((BUILT_IN_LENS_NAMES as readonly string[]).includes(name)) {
    // D-18: the smell lens is run through this command, so a ticket claimed at or after its cut-off writes the mark and the round's `Lens: smell ran` line, as a team lens does.
    if (name === 'smell' && !claimPinBefore(claimed, id, SMELL_LENS_FROM)) return { mark: name, ran: name };
    // GitHub #520: the adversarial lens is run through this command too, so a ticket claimed at or after its cut-off writes the mark and the round's `Lens: adversarial ran` line.
    if (name === 'adversarial' && !claimPinBefore(claimed, id, ADVERSARIAL_LENS_FROM)) return { mark: name, ran: name };
    // GitHub #523 (item 3): the slice-integration lens is run through this command too, so a ticket claimed at or after SLICE_CHECKS_FROM writes the mark and the round's `Lens: slice-integration ran` line.
    if (name === 'slice-integration' && !claimPinBefore(claimed, id, SLICE_CHECKS_FROM)) return { mark: name, ran: name };
    // Backlog 999.60, 10-ac-11: a ticket claimed at or after LENS_MARK_FROM records the built-in lens of each finding; one claimed before it keeps 0.23.1, where no mark is written.
    return claimPinBefore(claimed, id, LENS_MARK_FROM) ? {} : { mark: name };
  }
  const read = readLensFiles(ctx.root, defaultRefOf(ctx.root));
  if (read.error !== undefined) throw new UsageError(read.error);
  if (!read.lenses.some((l) => {
    const lens = parseLens(l.path, l.text);
    return lens.name === name && isRunnableLens(lens);
  })) {
    throw new UsageError(`no lens ${name} exists at the default branch (accord/lenses/${name}.md); name a lens its package printed`);
  }
  // Phase 11: a team lens finding carries ` — lens: <name>` and the round records `Lens: <name> ran`, from LENSES_FROM.
  return claimPinBefore(claimed, id, LENSES_FROM) ? {} : { mark: name, ran: name };
}

/**
 * The `Security:` line of the round about to be written, from the package it reviews: `none` when no pattern matched, nothing when a trigger needs the security reviewer (the note says so) or when the facts cannot be read.
 * A round securityExempt leaves out (a final review that follows a round of its stretch, on an older claim or with a change that matched nothing) and every round of a ticket claimed before
 * SECURITY_TRIGGER_FROM have no line.
 */
function securityOf(ctx: CommandContext, claimed: RepoSnapshot, id: string, head: string, rec: RoundRecord): { line?: 'none'; note?: string } {
  if (claimPinBefore(claimed, id, SECURITY_TRIGGER_FROM)) return {};
  const total = rec.cycles.reduce((n, c) => n + c.rounds.length, 0);
  const after = withRounds(claimed, id, 'review', rec);
  if (securityExempt(after, id, total)) return {}; // with nothing read the answer is yes only for an older claim, whose final review is never read
  try {
    const ranges = securityRoundRanges(ctx.root, claimed, id);
    if ('error' in ranges) return { note: `the security triggers of this round could not be read (${ranges.error}); no Security: line was written, and accord round says what it needs` };
    const base = ranges.rounds.length === 0 ? roundOneBase(ctx.root, claimed, id) : ranges.rounds[ranges.rounds.length - 1].head;
    if (base === undefined) return { note: `the security triggers of this round could not be read (${noBaseReason(claimed, id)}); no Security: line was written, and accord round says what it needs` };
    const triggers = triggersOfRange(ctx.root, claimed, { base, head }, renderedFilesOf(ctx.snapshot.config));
    if (securityExempt(after, id, total, { triggers })) return {}; // a newer claim's final review whose own change matched nothing needs no line
    if (triggers.length === 0) return { line: 'none' };
    return {
      note: `the round's package had security triggers (${firstTriggers(triggers)}); no Security: line was written. Dispatch accord-reviewer with lens security on accord review-package ${id} --security --round ${total}, then record its reply with accord record round ${id} <reply> --lens security --append`,
    };
  } catch (e) {
    return { note: `the security triggers of this round could not be read (${e instanceof Error ? e.message : 'git failed'}); no Security: line was written, and accord round says what it needs` };
  }
}

/**
 * True when the commit a package was built at (`built`) and the head a review round is recorded at name the same code: the same commit, or two whose nearest code commit is one, as `accord review-package` prints it on its
 * `Head:` line while the package itself is built at a later commit that holds only the ticket's own records. History git cannot walk is no answer: only the same commit is the same code then.
 */
function sameCode(ctx: CommandContext, id: string, built: string, roundHead: string): boolean {
  if (built === roundHead) return true;
  const walk = readWalk(ctx.root, { laneS: ctx.snapshot.tickets[id]?.frontmatter?.lane === 'S', def: defaultRefOf(ctx.root), baseline: workOf(ctx.snapshot, id)?.plan?.baseline });
  if ('error' in walk) return false;
  const isMap = mapPathOf(mapLayoutOf(ctx.snapshot));
  return nearestCode(walk, built, id, isMap) === nearestCode(walk, roundHead, id, isMap);
}

/**
 * True when a package built at `built` showed the reviewer the product rules of `roundHead` or newer ones: it was built at or after that commit, or the product files read the same at both. They count as records, so `sameCode`
 * passes over a commit that changes them; git that cannot say is no.
 */
function sameRules(ctx: CommandContext, built: string, roundHead: string): boolean {
  const holds = (...args: string[]): boolean => {
    try {
      execFileSync('git', args, { cwd: ctx.root, stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  };
  return holds('merge-base', '--is-ancestor', roundHead, built) || holds('--literal-pathspecs', 'diff', '--quiet', '--no-ext-diff', built, roundHead, '--', BUSINESS_RULES_FILE, CONVENTIONS_FILE, GLOSSARY_FILE);
}

/**
 * The rules the round's package delivered, copied from the file the package or the critic's related file wrote: only when the file was built at the commit this round is recorded at (a review round:
 * at the same code and the same product files, `sameCode` and `sameRules`), so a package built before a later code or rule commit never vouches for the text of the round. With another commit the round gets no `Delivered:` line and the note says why; with no file nothing was delivered and nothing is said.
 */
function deliveredOf(ctx: CommandContext, id: string, kind: RoundKind, roundHead: string | undefined): { rules: DeliveredRule[]; note?: string } {
  const name = DELIVERED_FILE[kind];
  const path = `${REPORT_DIR}/${id}/${name}`;
  const again = kind === 'review' ? `accord review-package ${id} --out <file>` : `accord related ${id} --for critic --out <file>`;
  const read = readDeliveredFile(ctx.root, id, name);
  // No file means no package or related file was built with its delivered record (a ticket claimed before the rules were delivered, or a session that wrote none): nothing was delivered to vouch for, and nothing is said.
  if (read === undefined) return { rules: [] };
  if (roundHead === undefined || !(kind === 'review' ? sameCode(ctx, id, read.head, roundHead) && sameRules(ctx, read.head, roundHead) : read.head === roundHead)) {
    return {
      rules: [],
      note: `${path} was built at ${read.head.slice(0, 12)} and this round is at ${roundHead === undefined ? 'a commit git cannot name' : roundHead.slice(0, 12)} (head mismatch); no Delivered: line was written. Run ${again} at the head you record, then record the round again`,
    };
  }
  return { rules: read.rules };
}

/**
 * The tip of each other repository the round's package covered, copied from the file the package wrote: only when the file was built at the same code this round is recorded at (`sameCode`), as the delivered rules are, so a package built before
 * a later code commit never vouches for the tips of the round. With another commit the round gets no `Repository tip:` line and the note says why; with no file nothing was covered and nothing is said.
 */
function tipsOf(ctx: CommandContext, id: string, roundHead: string): { tips: RepoTip[]; note?: string } {
  const read = readRepoTipsFile(ctx.root, id);
  if (read === undefined) return { tips: [] };
  if (!sameCode(ctx, id, read.head, roundHead)) {
    return {
      tips: [],
      note: `${REPORT_DIR}/${id}/${REPO_TIPS_FILE} was built at ${read.head.slice(0, 12)} and this round is at ${roundHead.slice(0, 12)} (head mismatch); no Repository tip: line was written. Run accord review-package ${id} at the head you record, then record the round again`,
    };
  }
  return { tips: read.tips };
}

/**
 * Phase 10 D-14: the next critic round of the ticket's plan or approach record, or the next review round of its review record, written from the agent's reply; exit 0 wrote it, 1 refused it (nothing written), 2 a usage error.
 * No kind flag means the review record.
 */
export function recordRound(ctx: CommandContext, cwd: string, id: string, replyArg: string, options: RecordRoundOptions): number {
  const ticket = requireLaneTicket(ctx, id);
  const plan = options.plan === true;
  const approach = options.approach === true;
  if (plan && approach) throw new UsageError('give --plan or --approach, not both');
  const review = !plan && !approach;
  const append = options.append === true;
  if (!review && (options.final === true || options.lens !== undefined || options.head !== undefined)) throw new UsageError('--final, --lens and --head apply to a review round, not to --plan or --approach');
  if (append && (options.final === true || options.head !== undefined)) throw new UsageError('--final and --head start a round; --append adds to the last one');
  const kind: RoundKind = plan ? 'plan' : approach ? 'approach' : 'review';
  refuseLaneR(ticket, id, review ? 'review rounds' : plan ? 'plan critique' : 'approach critique');
  const lane = ticket.frontmatter?.lane;
  if (!review && lane === 'S') throw new UsageError(`lane S has no ${plan ? 'plan' : 'approach'} critique; it has no ${FILE[kind]} to write`);
  if (stageOff(ctx.snapshot, id, kind)) throw new UsageError(`the ${kind} stage is off for lane ${String(lane)} (strictness.stages.${String(lane)}.${kind}) - there is no ${kind} record to write`);
  const record = `accord/tickets/${id}/${FILE[kind]}`;
  assertNoLink(ctx.root, record);
  const reply = readReply(ctx, cwd, replyArg);
  // D-14, 10-ac-20: a ticket claimed at or after NO_NICE_FROM gets no Nice finding recorded; a failed claim read is not before it, so the new rule applies (fail closed).
  const claimed = withClaimPins(ctx.root, ctx.snapshot, id);
  const noNice = !claimPinBefore(claimed, id, NO_NICE_FROM);
  const lens = lensOf(ctx, claimed, id, options.lens);
  // Review rounds: the round facts of git (is code added that no round reviewed?) and the return markers the record problems read; the head the heading names, verified by git.
  const facts = review ? withRoundFacts(ctx.root, withReturnFacts(ctx.root, claimed, id), id) : claimed;
  const head = review && !append ? headOf(ctx.root, options.head) : undefined;
  const added = review && !append && options.final !== true && pendingAddedCode(facts, id);
  // The round's `Delivered:` lines are a host fact like its head: a new round copies them from the package's file, an added reply to a round copies nothing.
  const delivered = append ? { rules: [] as DeliveredRule[] } : deliveredOf(ctx, id, kind, review ? head : resolveCommit(ctx.root, 'HEAD')?.toLowerCase());

  // A new review round also copies the tips of the other repositories its package covered, a host fact like its head.
  const covered: { tips: RepoTip[]; note?: string } = review && !append && head !== undefined ? tipsOf(ctx, id, head) : { tips: [] };

  const abs = resolve(ctx.root, record);
  return locked(ctx, id, () => {
    const before = lstatSync(abs, { throwIfNoEntry: false }) === undefined ? undefined : readFileSync(abs, 'utf8');
    const check = (rec: RoundRecord) => recordProblems(review ? withRounds(facts, id, kind, rec) : withRecordPins(ctx.root, withRounds(facts, id, kind, rec), id, kind as 'plan' | 'approach', plan ? 1 : 2), id, kind);
    const base = {
      file: record,
      noNice,
      check,
      ...(review && claimPinBefore(claimed, id, GENERIC_KINDS_FROM) ? { earlierKinds: true } : {}),
      ...(append ? { append: true } : {}),
      ...(head === undefined ? {} : { head: head.slice(0, 12) }),
      ...(options.final === true ? { final: true } : {}),
      ...(added ? { added: true } : {}),
      ...(plan && !append ? { planKind: nextPlanKind(ctx, claimed, id, record, before) } : {}),
      ...(lens.mark === undefined ? {} : { lensMark: lens.mark }),
      ...(lens.ran === undefined ? {} : { lensRan: lens.ran }),
      ...(lens.mark !== undefined && !claimPinBefore(claimed, id, LENS_SECTION_FROM) ? { lensSection: true } : {}),
      ...(delivered.rules.length === 0 ? {} : { delivered: delivered.rules }),
      ...(covered.tips.length === 0 ? {} : { tips: covered.tips }),
    };
    let security: { line?: 'none'; note?: string } = {};
    let result = appendRound(kind, before, reply, { ...base, ...(options.lens === 'security' ? { security: 'ran' as const } : {}) });
    if (review && !('faults' in result) && options.lens !== 'security' && !append) {
      // the Security line depends on where the round lands (a final review after a round of its stretch needs none): decided on the round as it reads, then written
      security = securityOf(ctx, facts, id, head as string, parseRounds(record, result.text, 'review'));
      if (security.line !== undefined) result = appendRound(kind, before, reply, { ...base, security: security.line });
    }
    if ('faults' in result) {
      ctx.stdout.write(result.faults.map((f) => `refused: line ${f.line} of ${f.of === 'reply' ? replyArg : record}: ${f.reason}\n`).join(''));
      return 1;
    }
    writeAtomic(abs, result.text);
    const extra = [...(result.niceNotWritten > 0 ? [`${result.niceNotWritten} Nice not written`] : []), ...(result.proseSkipped > 0 ? [`${plural(result.proseSkipped, 'prose line')} skipped`] : [])];
    ctx.stdout.write(
      `wrote ${record}: ${result.appended ? 'added to round' : 'round'} ${result.round}, ${result.findings === 0 ? 'no findings' : plural(result.findings, 'finding')}${extra.length === 0 ? '' : ` (${extra.join(', ')})`}\n`,
    );
    if (security.note !== undefined) ctx.stdout.write(`note: ${security.note}\n`);
    if (delivered.note !== undefined) ctx.stdout.write(`note: ${delivered.note}\n`);
    if (covered.note !== undefined) ctx.stdout.write(`note: ${covered.note}\n`);
    return 0;
  });
}

/** The refusal a run prints when another run holds the lock of the records: the lock path with forward slashes on every OS, so a person can copy it into a shell. */
export function lockRefusal(lock: string): string {
  return `refused: another accord record run holds the lock ${lock.replaceAll('\\', '/')}; wait for it, or remove the file when no run is left\n`;
}

/** A record lock whose run is gone, or that is older than this, is removed by the next run: a record verb holds it for well under a second. */
const RECORD_LOCK_STALE_MS = 120_000;

/** The lock of a ticket's records held for one read-modify-write: a run that finds it held by a live, young run refuses, names it and returns 1; a lock left by a run that is gone is cleared; the lock is removed after `body`, however it ends. */
function locked(ctx: CommandContext, id: string, body: () => number): number {
  const lock = lockPathOf(ctx.root, id);
  const taken = takeLock(lock, RECORD_LOCK_STALE_MS);
  if ('held' in taken) {
    ctx.stdout.write(lockRefusal(lock));
    return 1;
  }
  try {
    return body();
  } finally {
    taken.release();
  }
}

/** One file written the safe way: a temp file beside it, then a rename, so a reader sees the old text or the new and never half of it. */
function writeAtomic(abs: string, text: string): void {
  const temp = `${abs}.${process.pid}.tmp`;
  mkdirSync(dirname(abs), { recursive: true });
  try {
    writeFileSync(temp, text);
    renameSync(temp, abs);
  } finally {
    rmSync(temp, { force: true });
  }
}

// Phase 10 D-14, 10-ac-22, 10-ac-11, T-10-22, T-10-24, T-10-54: the answers, the verdict and the close. `accord record mark <id> <r>.<n> <answer...>` writes one answer on one finding, `verdict` the last line of a record and `close` the
// `## Closed` line of a plan or approach record. Each is built in core and written only when the record's own reader reads it back with no new record problem; a ticket claimed before an answer's cut-off is refused that answer with the
// line the Legacy rule names, before anything is read or written. The ledger line of `deferred` and `accepted-risk` is written first, so a crash between the two files leaves a line no record refers to, never a state with no line.

export interface RecordMarkOptions {
  plan?: boolean;
  approach?: boolean;
  cycle?: string;
  failingCase?: string;
  checked?: string;
}

const ANSWERS = 'fixed [<sha>], deferred, unverified <reason>, does-not-hold <path>:<line>, accepted-risk <why>, ambiguous ac-<n> <reading>, judge holds | unclear | drop <path>:<line> <evidence>, addressed <path>:<line>, not-addressed <path>:<line>, owner <words>, withdrawn, repeated-as <r>.<n>, open <words>, class patch | plan-gap | intent-gap';
const REF = /^([1-9][0-9]*)\.([1-9][0-9]*)$/;

/** What a record verb works on: the kind of record (no kind flag means the review record), where it and the ledger are. */
interface Target {
  kind: RoundKind;
  review: boolean;
  plan: boolean;
  record: string;
  ledger: string;
}

/** The ticket and the record a record verb names, with the checks `accord record round` makes before it reads anything: the ticket is a lane ticket with that stage on, and the records are no links. */
function targetOf(ctx: CommandContext, id: string, options: { plan?: boolean; approach?: boolean }, needKind: string | undefined): Target {
  const ticket = requireLaneTicket(ctx, id);
  const plan = options.plan === true;
  const approach = options.approach === true;
  if (plan && approach) throw new UsageError('give --plan or --approach, not both');
  const review = !plan && !approach;
  if (review && needKind !== undefined) throw new UsageError(`accord record ${needKind} needs --plan or --approach: a review record has no ## Closed line, it ends with its verdict`);
  const kind: RoundKind = plan ? 'plan' : approach ? 'approach' : 'review';
  refuseLaneR(ticket, id, review ? 'review rounds' : plan ? 'plan critique' : 'approach critique');
  const lane = ticket.frontmatter?.lane;
  if (!review && lane === 'S') throw new UsageError(`lane S has no ${plan ? 'plan' : 'approach'} critique; it has no ${FILE[kind]} to write`);
  if (stageOff(ctx.snapshot, id, kind)) throw new UsageError(`the ${kind} stage is off for lane ${String(lane)} (strictness.stages.${String(lane)}.${kind}) - there is no ${kind} record to write`);
  const record = `accord/tickets/${id}/${FILE[kind]}`;
  const ledger = `accord/tickets/${id}/ledger.md`;
  assertNoLink(ctx.root, record);
  assertNoLink(ctx.root, ledger);
  return { kind, review, plan, record, ledger };
}

/** The text of a record or ledger file, or undefined when there is none. */
const textOf = (root: string, rel: string): string | undefined => {
  const abs = resolve(root, rel);
  return lstatSync(abs, { throwIfNoEntry: false }) === undefined ? undefined : readFileSync(abs, 'utf8');
};

/** `snapshot` as if the ticket's ledger read as `ledger`. */
const withLedger = (snapshot: RepoSnapshot, id: string, ledger: Ledger): RepoSnapshot => ({ ...snapshot, work: { ...snapshot.work, [id]: { ...snapshot.work?.[id], ledger } } });

/** The facts a record problem reads: the round facts of git for a review record (as `accord round` loads them), the claim pin for every kind. */
function factsFor(ctx: CommandContext, claimed: RepoSnapshot, id: string, t: Target): RepoSnapshot {
  return t.review ? withRoundFacts(ctx.root, withReturnFacts(ctx.root, claimed, id), id) : claimed;
}

/** The `recordProblems` of `accord round` over a record as it would read (and the ledger as it would read), with the place facts the planner's and the judge's answers need. */
function checkerOf(ctx: CommandContext, facts: RepoSnapshot, id: string, t: Target, notChecked?: NotChecked): (rec: RoundRecord, ledger?: Ledger) => { line: number; reason: string }[] {
  return (rec, ledger) => {
    let snapshot = withRounds(facts, id, t.kind, rec);
    if (ledger !== undefined) snapshot = withLedger(snapshot, id, ledger);
    if (!t.review) snapshot = withRecordPins(ctx.root, snapshot, id, t.kind as 'plan' | 'approach', t.plan ? 1 : 2);
    return recordProblems(withPlaceFacts(ctx.root, snapshot, id, notChecked), id, t.kind);
  };
}

/** One line for each repository whose clone a place was not read in, so a place never reads as checked when it was not. */
function sayNotChecked(ctx: CommandContext, notChecked: NotChecked): void {
  for (const [name, reason] of notChecked) ctx.stdout.write(placeNotCheckedLine(name, reason));
}

/** What a refusal prints: the answer's own reason, or the record's line and reason. */
function printFaults(ctx: CommandContext, faults: MarkFault[], record: string, ledger: string): void {
  ctx.stdout.write(
    faults.map((f) => `refused: ${f.of === 'answer' || f.line === undefined ? '' : `line ${f.line} of ${f.of === 'ledger' ? ledger : record}: `}${f.reason}\n`).join(''),
  );
}

/** The `<path>` and `<line>` of a place written `<path>:<line>` (the path in backticks when it holds a space), or undefined. */
function placeParts(place: string): { file: string; line: number } | undefined {
  const m = /^(?:`([^`]+)`|([^\s,`:]+)):([1-9][0-9]*)$/.exec(place.trim());
  return m === null ? undefined : { file: m[1] ?? m[2], line: Number(m[3]) };
}

/** The words a session typed after the finding's reference as one answer; a UsageError (exit 2) names what is wrong. */
function parseAnswer(words: string[], o: RecordMarkOptions): MarkAnswer {
  const [head, ...rest] = words;
  if (head === undefined) throw new UsageError(`name the answer: ${ANSWERS}`);
  const need = (n: number, what: string): void => {
    if (rest.length < n) throw new UsageError(`${head} needs ${what}`);
  };
  const only = (what: string): string => {
    if (rest.length !== 1) throw new UsageError(`${head} takes ${what} and nothing else`);
    return rest[0];
  };
  if (o.failingCase !== undefined && head !== 'deferred' && head !== 'accepted-risk') throw new UsageError('--failing-case belongs to the deferred and accepted-risk answers');
  if (o.checked !== undefined && head !== 'fixed') throw new UsageError('--checked belongs to the fixed answer');
  switch (head) {
    case 'fixed':
      if (rest.length > 1) throw new UsageError('fixed takes the commit sha, or none to take it from the fix report');
      return { answer: 'fixed', ...(rest.length === 1 && rest[0] !== 'none' ? { sha: rest[0] } : {}) };
    case 'deferred':
      if (rest.length > 0) throw new UsageError('deferred takes no words: the case that fails goes in --failing-case <case>');
      return { answer: 'deferred', ...(o.failingCase === undefined ? {} : { failingCase: o.failingCase }) };
    case 'unverified':
      need(1, 'the reason');
      return { answer: 'unverified', reason: rest.join(' ') };
    case 'does-not-hold':
      return { answer: 'does-not-hold', place: only('<path>:<line>') };
    case 'accepted-risk':
      need(1, 'the reason');
      return { answer: 'accepted-risk', why: rest.join(' '), ...(o.failingCase === undefined ? {} : { failingCase: o.failingCase }) };
    case 'ambiguous': {
      const ac = /^ac-([1-9][0-9]*)$/.exec(rest[0] ?? '');
      if (ac === null || rest.length < 2) throw new UsageError('ambiguous needs the criterion as ac-<n> and the reading that was built');
      return { answer: 'ambiguous', ac: Number(ac[1]), reading: rest.slice(1).join(' ') };
    }
    case 'judge': {
      const word = rest[0];
      if (word === 'holds' || word === 'unclear') {
        if (rest.length !== 1) throw new UsageError(`judge ${word} takes nothing else`);
        return { answer: 'judge', verdict: word };
      }
      if (word === 'drop') {
        if (rest.length < 3) throw new UsageError('judge drop needs the place that shows the finding false as <path>:<line>, and the evidence');
        return { answer: 'judge-drop', place: rest[1], evidence: rest.slice(2).join(' ') };
      }
      throw new UsageError('judge takes holds, unclear, or drop <path>:<line> <evidence>');
    }
    case 'addressed':
    case 'not-addressed':
      return { answer: head, place: only('<path>:<line>') };
    case 'owner':
      need(1, "the owner's words");
      return { answer: 'owner', words: rest.join(' ') };
    case 'withdrawn':
      if (rest.length > 0) throw new UsageError('withdrawn takes no words');
      return { answer: 'withdrawn' };
    case 'repeated-as': {
      const word = only('the later finding as <round>.<number>');
      const to = REF.exec(word);
      if (to === null) throw new UsageError(`${word} is no finding: name it <round>.<number>, for example 1.2`);
      return { answer: 'repeated-as', round: Number(to[1]), n: Number(to[2]) };
    }
    case 'open':
      need(1, "the owner's words");
      return { answer: 'open', words: rest.join(' ') };
    case 'class': {
      const value = only('patch, plan-gap or intent-gap');
      if (value !== 'patch' && value !== 'plan-gap' && value !== 'intent-gap') throw new UsageError('class takes patch, plan-gap or intent-gap');
      return { answer: 'class', value };
    }
    default:
      throw new UsageError(`unknown answer ${head}; the answers are: ${ANSWERS}`);
  }
}

/**
 * Phase 10, 10-ac-11 (the CLI half of the Legacy rule): the refusal of an answer a rule adds, for a ticket claimed before that rule's cut-off, or undefined. The version comes from the rule's own constant, and a claim git could not read
 * is not before it (claimPinBefore fails closed), so the new rules apply.
 */
function earlierClaim(claimed: RepoSnapshot, id: string, t: Target, a: MarkAnswer): string | undefined {
  const refuse = (read: string, ending: string): string => `refused: ${read}; ${id} was claimed before it, so ${ending}\n`;
  const planEnd = 'fix the finding or mark it unverified <reason>';
  const reviewEnd = 'fix the finding, defer it with its failing case, or put it to the owner';
  const judgeEnd = 'its review asks no judge verdict: send the finding to its fix';
  if (!t.review) {
    if (a.answer === 'does-not-hold' && claimPinBefore(claimed, id, DOES_NOT_HOLD_FROM)) return refuse(`does-not-hold is read from accord ${DOES_NOT_HOLD_FROM}`, planEnd);
    if (a.answer === 'accepted-risk' && claimPinBefore(claimed, id, ACCEPTED_RISK_FROM)) return refuse(`accepted-risk is read from accord ${ACCEPTED_RISK_FROM}`, planEnd);
    return undefined;
  }
  if (a.answer === 'accepted-risk' && claimPinBefore(claimed, id, ACCEPTED_RISK_FROM)) return refuse(`accepted-risk is read from accord ${ACCEPTED_RISK_FROM}`, reviewEnd);
  if (a.answer === 'ambiguous' && claimPinBefore(claimed, id, AMBIGUOUS_FROM)) return refuse(`ambiguous is read from accord ${AMBIGUOUS_FROM}`, reviewEnd);
  if ((a.answer === 'judge' || a.answer === 'judge-drop' || a.answer === 'owner') && claimPinBefore(claimed, id, JUDGE_FROM)) {
    const name = a.answer === 'judge' ? `judge ${a.verdict}` : a.answer === 'judge-drop' ? 'judge drop' : 'owner';
    return refuse(`${name} is read from accord ${JUDGE_FROM}`, judgeEnd);
  }
  return undefined;
}

/** The full sha of a commit git knows, from what a fix report or a session wrote; undefined when git knows none. */
function commitOf(root: string, sha: string): string | undefined {
  try {
    return execFileSync('git', ['rev-parse', '--verify', '--quiet', `${sha}^{commit}`], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim().toLowerCase();
  } catch {
    return undefined;
  }
}

/** The line a fix report writes for finding `p.n` of `cycle`: the round and number, and from cycle 2 the cycle. */
const reportLine = (p: number, n: number, cycle: number): string => `places checked: ${p}.${n}${cycle >= 2 ? ` cycle ${cycle}` : ''}: <place>, ...`;

/**
 * `fixed` for a review finding (audit C #1): the commit and the places come from the newest fix report under `.accord-reports/<id>/` that lists the finding (its newest commit, and its `places checked:` line for the finding), or from the
 * session: the sha given, and `--checked <places>`. A string is the refusal. For a ticket claimed at or after FIX_REPORT_KEY_FROM a line lists the finding only by its round, cycle and number (`<p>.<n>`, with ` cycle <c>` from cycle 2;
 * a line with no cycle is cycle 1), so an old report of another cycle supplies neither commit nor places, and a line that names the finding by a bare number is refused with the form to write; an earlier ticket keeps the bare-number match.
 * `cycle` is the cycle the mark lands in.
 */
function resolveFix(ctx: CommandContext, claimed: RepoSnapshot, id: string, p: number, n: number, cycle: number, given: { sha?: string; checked?: string }): { sha: string; checked: string[] } | string {
  const entries = readFixReportEntries(ctx.root, id);
  const keyed = !claimPinBefore(claimed, id, FIX_REPORT_KEY_FROM);
  const lists = (l: { n: string; cycle?: number }): boolean => (keyed ? l.n === `${p}.${n}` && (l.cycle ?? 1) === cycle : l.n === String(n) || l.n === `${p}.${n}`);
  const entry = entries.find((e) => e.places.some(lists));
  const line = entry?.places.find(lists);
  const checked = given.checked === undefined ? line?.places : given.checked.split(',').map((x) => x.trim()).filter((x) => x !== '');
  const path = `${REPORT_DIR}/${id}/${entries[0]?.file ?? 'fix-<k>.md'}`;
  if (checked === undefined) {
    const form = reportLine(p, n, keyed ? cycle : 1);
    const manual = `accord record mark ${id} ${p}.${n} fixed <sha> --checked <places>`;
    const bare = keyed ? entries.find((e) => e.places.some((l) => l.n === String(n))) : undefined;
    if (bare !== undefined) {
      return `refused: ${REPORT_DIR}/${id}/${bare.file} names finding ${n} without its round and cycle: write "${form}" (the round and number as ## Findings gives them${cycle >= 2 ? ', and the cycle' : ''}), or give the commit and the places yourself: ${manual}\n`;
    }
    return `refused: no fix report lists finding ${p}.${n}: ${path} holds no "${form}" line; build the fix with accord brief ${id} --fix <findings file> so an executor writes that report, or give the commit and the places yourself: ${manual}\n`;
  }
  const sha = given.sha ?? entry?.commits[entry.commits.length - 1];
  if (sha === undefined) {
    return `refused: the fix report ${REPORT_DIR}/${id}/${entry?.file ?? 'fix-<k>.md'} lists no commit for finding ${p}.${n} ("commits: none"): give the commit that fixed it: accord record mark ${id} ${p}.${n} fixed <sha>\n`;
  }
  const full = commitOf(ctx.root, sha);
  return full === undefined ? `refused: ${sha} names no commit in this repository\n` : { sha: full, checked: [...checked] };
}

/** Phase 10 D-14: write one answer on one finding of a record; exit 0 wrote it, 1 refused it (nothing written), 2 a usage error. */
export function recordMark(ctx: CommandContext, id: string, ref: string, words: string[], options: RecordMarkOptions): number {
  const t = targetOf(ctx, id, options, undefined);
  const at = REF.exec(ref);
  if (at === null) throw new UsageError(`${ref} is no finding: name it <round>.<number>, for example 1.2`);
  const [p, n] = [Number(at[1]), Number(at[2])];
  let cycle: number | undefined;
  if (options.cycle !== undefined) {
    if (!/^[1-9][0-9]*$/.test(options.cycle)) throw new UsageError(`--cycle ${options.cycle} is no cycle number`);
    cycle = Number(options.cycle);
  }
  const parsed = parseAnswer(words, options);
  const claimed = withClaimPins(ctx.root, ctx.snapshot, id);
  const earlier = earlierClaim(claimed, id, t, parsed);
  if (earlier !== undefined) {
    ctx.stdout.write(earlier);
    return 1;
  }
  // an answer that names a place closes nothing unless the working tree holds it: `accord round` would refuse the record, so the verb does first
  if (parsed.answer === 'does-not-hold' || parsed.answer === 'judge-drop') {
    const place = placeParts(parsed.place);
    // from JUDGE_PLACE_FROM the place must be a tracked file outside .git/: a path under .git/, an untracked or an ignored file holds no evidence a reviewer can read (a tracked file that is not the finding's own is still accepted)
    if (place !== undefined && !claimPinBefore(claimed, id, JUDGE_PLACE_FROM) && (place.file.split('/')[0].toLowerCase() === '.git' || !trackedPlaces(ctx.root, [place.file]).has(place.file))) {
      ctx.stdout.write(`refused: ${parsed.place} is not a tracked file of this repository (a path under .git/, an untracked or an ignored file holds no evidence); cite a line of a tracked file\n`);
      return 1;
    }
    if (place !== undefined && !placeExists(ctx.root, place.file, place.line)) {
      ctx.stdout.write(
        `refused: ${parsed.place} does not exist in the working tree (a relative path inside it with no .., no link, a regular file with at least ${place.line} lines), so ${parsed.answer === 'judge-drop' ? 'it cannot drop a finding' : 'does not hold would close nothing'}\n`,
      );
      return 1;
    }
  }
  const notChecked: NotChecked = new Map();
  if (parsed.answer === 'does-not-hold' || parsed.answer === 'judge-drop') {
    // a place in another repository is read in that repository's clone, by the rules a place here is read by
    const sibling = splitPlace(parsed.place.trim());
    if (sibling?.repo !== undefined && sibling.line !== undefined) {
      const declared = ctx.snapshot.config?.repos !== undefined && Object.hasOwn(ctx.snapshot.config.repos, sibling.repo);
      const found = declared ? siblingPlaceExists(ctx.root, ctx.snapshot.config, sibling.repo, sibling.path, sibling.line, !claimPinBefore(claimed, id, JUDGE_PLACE_FROM)) : false;
      if (found === false) {
        const where = declared ? `in the ${sibling.repo} clone (a relative path inside it with no .., no link, a regular file with at least ${sibling.line} lines)` : `anywhere: ${sibling.repo} is no repository declared under repos: in accord/config.yml`;
        ctx.stdout.write(`refused: ${parsed.place} does not exist ${where}, so ${parsed.answer === 'judge-drop' ? 'it cannot drop a finding' : 'does not hold would close nothing'}\n`);
        return 1;
      }
      if (typeof found !== 'boolean') notChecked.set(sibling.repo, found.notChecked);
    }
  }
  let answer: MarkAnswer = parsed;
  if (parsed.answer === 'fixed' && t.review) {
    const fix = resolveFix(ctx, claimed, id, p, n, cycle ?? Math.max(1, parseRounds(t.record, textOf(ctx.root, t.record) ?? '', 'review').cycles.length), { ...(parsed.sha === undefined ? {} : { sha: parsed.sha }), ...(options.checked === undefined ? {} : { checked: options.checked }) });
    if (typeof fix === 'string') {
      ctx.stdout.write(fix);
      return 1;
    }
    answer = { answer: 'fixed', sha: fix.sha, checked: fix.checked };
  }
  const facts = factsFor(ctx, claimed, id, t);
  const check = checkerOf(ctx, facts, id, t, notChecked);
  return locked(ctx, id, () => {
    const ledgerText = textOf(ctx.root, t.ledger);
    const result = markFinding(t.kind, textOf(ctx.root, t.record), ref, answer, {
      file: t.record,
      ledgerFile: t.ledger,
      ...(ledgerText === undefined ? {} : { ledgerText }),
      ...(cycle === undefined ? {} : { cycle }),
      check,
    });
    if ('faults' in result) {
      printFaults(ctx, result.faults, t.record, t.ledger);
      return 1;
    }
    // the ledger line first: a crash between the two files leaves a line no record refers to, never a state the ledger does not back
    if (result.ledger !== undefined) {
      writeAtomic(resolve(ctx.root, t.ledger), result.ledger.text);
      ctx.stdout.write(`wrote ${t.ledger}: ${result.ledger.heading === 'Rulings' ? `Ruling accepted risk for ${ref}` : `## Deferred line for ${ref}`}\n`);
    }
    const of = cycle !== undefined && cycle >= 2 ? ` of cycle ${cycle}` : '';
    writeAtomic(resolve(ctx.root, t.record), result.text);
    ctx.stdout.write(`wrote ${t.record}: finding ${ref}${of} ${result.summary}\n`);
    sayNotChecked(ctx, notChecked);
    return 0;
  });
}

export interface RecordKindOptions {
  plan?: boolean;
  approach?: boolean;
}

/** Phase 10 D-14: the last line of a record, `verdict: converged` or `verdict: accepted-by-owner "<words>"`; exit 0 wrote it, 1 refused it, 2 usage. */
export function recordVerdict(ctx: CommandContext, id: string, value: string, words: string[], options: RecordKindOptions): number {
  const t = targetOf(ctx, id, options, undefined);
  if (value !== 'converged' && value !== 'accepted-by-owner') throw new UsageError(`${value} is no verdict: write converged, or accepted-by-owner "<the owner's words>"`);
  const claimed = withClaimPins(ctx.root, ctx.snapshot, id);
  const notChecked: NotChecked = new Map();
  const facts = factsFor(ctx, claimed, id, t);
  const check = checkerOf(ctx, facts, id, t, notChecked);
  // A review record does not end converged over an open Must: the rule `accord gate done` holds (round/next.ts), asked before anything is written. Only this verdict on a ticket claimed at or after the cut-off reads the lenses.
  const lenses = t.review && value === 'converged' && !claimPinBefore(claimed, id, CONVERGED_MUST_FROM) ? withLensFacts(ctx.root, facts, id) : undefined;
  // only over a record whose last cycle has ended, so the record as it was holds none of these and each one of the record as it would read refuses the verdict
  const overMust = (rec: RoundRecord) =>
    lenses === undefined || cycleOpen(rec.cycles[rec.cycles.length - 1]) ? [] : convergedOverMust(withPlaceFacts(ctx.root, withRounds(lenses, id, t.kind, rec), id, notChecked), id);
  return locked(ctx, id, () => {
    const result = appendVerdict(t.kind, textOf(ctx.root, t.record), value, words.length === 0 ? undefined : words.join(' '), { file: t.record, check: (rec) => [...check(rec), ...overMust(rec)] });
    if ('faults' in result) {
      printFaults(ctx, result.faults, t.record, t.ledger);
      return 1;
    }
    writeAtomic(resolve(ctx.root, t.record), result.text);
    ctx.stdout.write(`wrote ${t.record}: ${result.summary}\n`);
    sayNotChecked(ctx, notChecked);
    return 0;
  });
}

/** Phase 10 D-14: the `## Closed <words>` line that ends a cycle of a plan or approach record; exit 0 wrote it, 1 refused it, 2 usage. */
export function recordClose(ctx: CommandContext, id: string, words: string[], options: RecordKindOptions): number {
  const t = targetOf(ctx, id, options, 'close');
  const claimed = withClaimPins(ctx.root, ctx.snapshot, id);
  const notChecked: NotChecked = new Map();
  const check = checkerOf(ctx, factsFor(ctx, claimed, id, t), id, t, notChecked);
  return locked(ctx, id, () => {
    const result = appendClosed(t.kind, textOf(ctx.root, t.record), words.join(' '), { file: t.record, check: (rec) => check(rec) });
    if ('faults' in result) {
      printFaults(ctx, result.faults, t.record, t.ledger);
      return 1;
    }
    writeAtomic(resolve(ctx.root, t.record), result.text);
    ctx.stdout.write(`wrote ${t.record}: ${result.summary}\n`);
    sayNotChecked(ctx, notChecked);
    return 0;
  });
}
