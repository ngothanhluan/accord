// Phase 10 D-14, 10-ac-22, 10-ac-20, 999.60, T-10-21, T-10-23: `accord record round <id> <reply> [--plan | --approach] [--final] [--lens <name>] [--append] [--head <sha>]` writes the next critic or review round of a record from an
// agent's reply file. The text is built in core (appendRound) and written only when it parses back with no record problem; a reply the record grammar rejects, or one that tries to forge a heading, a verdict, a Ruling or a version line,
// is refused with its line and nothing is written. A review round's heading, `Security:` line and `Lens: <name> ran` line are this command's own facts (HEAD or `--head`, the package's triggers, the lens the reply was recorded for), never
// typed. The verb commits nothing and touches no file but the one record. Two runs on one ticket's records never lose a write: each read-modify-write holds an exclusive lock under the git directory. Exit 0 wrote; 1 refused; 2 usage.
import { execFileSync } from 'node:child_process';
import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { appendRound, BUILT_IN_LENS_NAMES, claimPinBefore, isRunnableLens, LENS_MARK_FROM, LENSES_FROM, NO_NICE_FROM, parseLens, parseRounds, pendingAddedCode, recordProblems, SECURITY_TRIGGER_FROM, securityExemptRounds, stageOff } from '@accord-dev/accord-core';
import type { RepoSnapshot, RoundKind, RoundRecord } from '@accord-dev/accord-core';
import { assertNoLink } from '../guard.js';
import { withClaimPins } from '../load/claim-facts.js';
import { defaultRefOf, UsageError, withReturnFacts } from '../load/fs.js';
import { readLensFiles } from '../load/lens-files.js';
import { roundOneBase } from '../load/package-diff.js';
import { withRecordPins, withRoundFacts } from '../load/round-facts.js';
import { securityRoundRanges, triggersOfRange } from '../load/security-facts.js';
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

const plural = (n: number, one: string, many = one + 's'): string => `${n} ${n === 1 ? one : many}`;

/** The lens a reviewer reply is recorded for: what its findings are marked with and whether the round records `Lens: <name> ran`, by the rules of the ticket's claim pin. A team lens needs a file at the default branch. */
function lensOf(ctx: CommandContext, claimed: RepoSnapshot, id: string, name: string | undefined): { mark?: string; ran?: string } {
  if (name === undefined) return {};
  if (!LENS_NAME.test(name)) throw new UsageError(`--lens ${name} is not a lens name (lower-case letters, digits and hyphens)`);
  if ((BUILT_IN_LENS_NAMES as readonly string[]).includes(name)) {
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
 * Exempt rounds (a final review that follows a round of its stretch) and tickets claimed before SECURITY_TRIGGER_FROM have no line.
 */
function securityOf(ctx: CommandContext, claimed: RepoSnapshot, id: string, head: string, rec: RoundRecord): { line?: 'none'; note?: string } {
  if (claimPinBefore(claimed, id, SECURITY_TRIGGER_FROM)) return {};
  const total = rec.cycles.reduce((n, c) => n + c.rounds.length, 0);
  if (securityExemptRounds(withRounds(claimed, id, 'review', rec), id).has(total)) return {};
  try {
    const ranges = securityRoundRanges(ctx.root, claimed, id);
    if ('error' in ranges) return { note: `the security triggers of this round could not be read (${ranges.error}); no Security: line was written, and accord round says what it needs` };
    const base = ranges.rounds.length === 0 ? roundOneBase(ctx.root, claimed, id) : ranges.rounds[ranges.rounds.length - 1].head;
    if (base === undefined) return { note: 'the security triggers of this round could not be read (the plan records no baseline); no Security: line was written, and accord round says what it needs' };
    const triggers = triggersOfRange(ctx.root, claimed, { base, head }, renderedFilesOf(ctx.snapshot.config));
    if (triggers.length === 0) return { line: 'none' };
    const shown = triggers.slice(0, 5).join('; ') + (triggers.length > 5 ? `, and ${triggers.length - 5} more` : '');
    return {
      note: `the round's package had security triggers (${shown}); no Security: line was written. Dispatch accord-reviewer with lens security on accord review-package ${id} --security --round ${total}, then record its reply with accord record round ${id} <reply> --lens security --append`,
    };
  } catch (e) {
    return { note: `the security triggers of this round could not be read (${e instanceof Error ? e.message : 'git failed'}); no Security: line was written, and accord round says what it needs` };
  }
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

  const lock = lockPathOf(ctx.root, id);
  let held: number;
  try {
    held = openSync(lock, 'wx');
  } catch (e) {
    if ((e as { code?: string }).code !== 'EEXIST') throw e;
    ctx.stdout.write(`refused: another accord record run holds the lock ${lock}; wait for it, or remove the file when no run is left\n`);
    return 1;
  }
  const abs = resolve(ctx.root, record);
  const temp = `${abs}.${process.pid}.tmp`;
  try {
    const before = lstatSync(abs, { throwIfNoEntry: false }) === undefined ? undefined : readFileSync(abs, 'utf8');
    const check = (rec: RoundRecord) => recordProblems(review ? withRounds(facts, id, kind, rec) : withRecordPins(ctx.root, withRounds(facts, id, kind, rec), id, kind as 'plan' | 'approach', plan ? 1 : 2), id, kind);
    const base = {
      file: record,
      noNice,
      check,
      ...(append ? { append: true } : {}),
      ...(head === undefined ? {} : { head: head.slice(0, 12) }),
      ...(options.final === true ? { final: true } : {}),
      ...(added ? { added: true } : {}),
      ...(lens.mark === undefined ? {} : { lensMark: lens.mark }),
      ...(lens.ran === undefined ? {} : { lensRan: lens.ran }),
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
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(temp, result.text);
    renameSync(temp, abs);
    const extra = [...(result.niceNotWritten > 0 ? [`${result.niceNotWritten} Nice not written`] : []), ...(result.proseSkipped > 0 ? [`${plural(result.proseSkipped, 'prose line')} skipped`] : [])];
    ctx.stdout.write(
      `wrote ${record}: ${result.appended ? 'added to round' : 'round'} ${result.round}, ${result.findings === 0 ? 'no findings' : plural(result.findings, 'finding')}${extra.length === 0 ? '' : ` (${extra.join(', ')})`}\n`,
    );
    if (security.note !== undefined) ctx.stdout.write(`note: ${security.note}\n`);
    return 0;
  } finally {
    rmSync(temp, { force: true });
    closeSync(held);
    rmSync(lock, { force: true });
  }
}
