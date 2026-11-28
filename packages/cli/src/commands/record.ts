// Phase 10 D-14, 10-ac-22, 10-ac-20, T-10-21, T-10-23: `accord record round <id> <reply> [--plan | --approach]` writes the next critic round of a record from an agent's reply file. The text is built in core (appendRound) and
// written only when it parses back with no record problem; a reply the record grammar rejects, or one that tries to forge a heading, a verdict, a Ruling or a version line, is refused with its line and nothing is written.
// The verb commits nothing and touches no file but the one record. Two runs on one ticket's records never lose a write: each read-modify-write holds an exclusive lock under the git directory. Exit 0 wrote; 1 refused; 2 usage.
import { execFileSync } from 'node:child_process';
import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { appendRound, claimPinBefore, NO_NICE_FROM, recordProblems, stageOff } from '@accord-dev/accord-core';
import type { RepoSnapshot, RoundKind, RoundRecord } from '@accord-dev/accord-core';
import { assertNoLink } from '../guard.js';
import { withClaimPins } from '../load/claim-facts.js';
import { UsageError } from '../load/fs.js';
import { withRecordPins } from '../load/round-facts.js';
import type { CommandContext } from '../run.js';
import { refuseLaneR, requireLaneTicket } from './lane-args.js';

export interface RecordRoundOptions {
  plan?: boolean;
  approach?: boolean;
}

const FILE: Record<RoundKind, string> = { review: 'review.md', plan: 'plan-review.md', approach: 'approach-review.md' };
const MAX_REPLY = 1024 * 1024;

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

/** `snapshot` as if the ticket's record of `kind` read as `rec`: what `accord round` would read once the round is written. */
function withRounds(snapshot: RepoSnapshot, id: string, kind: RoundKind, rec: RoundRecord): RepoSnapshot {
  const key = kind === 'review' ? 'rounds' : kind === 'plan' ? 'planRounds' : 'approachRounds';
  return { ...snapshot, work: { ...snapshot.work, [id]: { ...snapshot.work?.[id], [key]: rec } } };
}

const plural = (n: number, one: string, many = one + 's'): string => `${n} ${n === 1 ? one : many}`;

/** Phase 10 D-14: the next plan or approach critique round of the ticket's record, written from the critic's reply; exit 0 wrote it, 1 refused it (nothing written), 2 a usage error. */
export function recordRound(ctx: CommandContext, cwd: string, id: string, replyArg: string, options: RecordRoundOptions): number {
  const ticket = requireLaneTicket(ctx, id);
  const plan = options.plan === true;
  const approach = options.approach === true;
  if (plan && approach) throw new UsageError('give --plan or --approach, not both');
  if (!plan && !approach) throw new UsageError('accord record round writes --approach and --plan rounds; give one');
  const kind: RoundKind = plan ? 'plan' : 'approach';
  refuseLaneR(ticket, id, plan ? 'plan critique' : 'approach critique');
  const lane = ticket.frontmatter?.lane;
  if (lane === 'S') throw new UsageError(`lane S has no ${plan ? 'plan' : 'approach'} critique; it has no ${FILE[kind]} to write`);
  if (stageOff(ctx.snapshot, id, kind)) throw new UsageError(`the ${kind} stage is off for lane ${String(lane)} (strictness.stages.${String(lane)}.${kind}) - there is no ${kind} critique to write`);
  const record = `accord/tickets/${id}/${FILE[kind]}`;
  assertNoLink(ctx.root, record);
  const reply = readReply(ctx, cwd, replyArg);
  // D-14, 10-ac-20: a ticket claimed at or after NO_NICE_FROM gets no Nice finding recorded; a failed claim read is not before it, so the new rule applies (fail closed).
  const claimed = withClaimPins(ctx.root, ctx.snapshot, id);
  const noNice = !claimPinBefore(claimed, id, NO_NICE_FROM);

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
    const result = appendRound(kind, before, reply, {
      file: record,
      noNice,
      check: (rec) => recordProblems(withRecordPins(ctx.root, withRounds(claimed, id, kind, rec), id, kind, plan ? 1 : 2), id, kind),
    });
    if ('faults' in result) {
      ctx.stdout.write(result.faults.map((f) => `refused: line ${f.line} of ${f.of === 'reply' ? replyArg : record}: ${f.reason}\n`).join(''));
      return 1;
    }
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(temp, result.text);
    renameSync(temp, abs);
    const extra = [...(result.niceNotWritten > 0 ? [`${result.niceNotWritten} Nice not written`] : []), ...(result.proseSkipped > 0 ? [`${plural(result.proseSkipped, 'prose line')} skipped`] : [])];
    ctx.stdout.write(`wrote ${record}: round ${result.round}, ${result.findings === 0 ? 'no findings' : plural(result.findings, 'finding')}${extra.length === 0 ? '' : ` (${extra.join(', ')})`}\n`);
    return 0;
  } finally {
    rmSync(temp, { force: true });
    closeSync(held);
    rmSync(lock, { force: true });
  }
}
