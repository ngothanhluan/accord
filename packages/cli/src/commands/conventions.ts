// Phase 8.1 G3a (D-09 step 4) `accord conventions write <file>`: put the convention lines the owner accepted, and only those, on a new branch conventions/<date> made from origin's default
// branch, in a temporary worktree, and push it. The skill opens the pull request and never merges it: these lines become what every executor brief carries, so they reach the default
// branch only after the owner reads them. Nothing of the checkout the command runs in is written: the branch, worktree and push are `writeOnNewBranch`'s (branch-write.ts).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ENFORCED_BY_LINE, lineProblem, loadSnapshot, SECRET_FIX, secretProblem, templates, writableConventions } from '@accord-dev/accord-core';
import { gitDefaultRef, gitFilesAt, UsageError } from '../load/fs.js';
import { shown } from '../load/script-trust.js';
import type { CommandContext } from '../run.js';
import { NOTHING, writeOnNewBranch } from './branch-write.js';
import { utcDate } from './queue.js';
import { branchOf, git, gitOk, ID } from './worktree.js';

const CONVENTIONS = 'accord/product/conventions.md';
const BOM = new RegExp('^' + String.fromCharCode(0xfeff));
const FORMAT_FIX = 'write each accepted line as "- <convention> — enforced by: <rule id or prose>", on one line of at most 300 characters, with no comment marker';

/** The accepted lines of the file with their 1-based line numbers; a line that cannot be read stops the run, naming it and the fix. */
function acceptedLines(text: string, name: string): { n: number; line: string }[] {
  const out: { n: number; line: string }[] = [];
  const lines = text.replace(BOM, '').replace(/\r\n?/g, '\n').split('\n');
  lines.forEach((raw, i) => {
    const line = raw.trimEnd();
    if (line.trim() === '') return;
    const where = `line ${i + 1} of ${shown(name)}`;
    const refuse = (why: string): never => {
      throw new UsageError(`${where} ${why} (${shown(line.slice(0, 80))}) - fix: ${FORMAT_FIX}${NOTHING}`);
    };
    // a line that holds a secret is refused without being quoted, as the rules, glossary and candidates writers refuse it
    const secret = secretProblem(line);
    if (secret !== undefined) throw new UsageError(`${where} ${secret.reason} - fix: ${SECRET_FIX}${NOTHING}`);
    // D-12: the length, hidden-character and reserved-start refusals are the delivery check's, so the writer accepts exactly what delivery will deliver
    const verdict = lineProblem(line);
    if (verdict !== undefined) refuse(verdict.reason);
    if (line.includes('<!--') || line.includes('-->')) refuse('holds an HTML comment marker');
    if (!ENFORCED_BY_LINE.test(line)) refuse('does not read "- <convention> — enforced by: <rule id or prose>"');
    out.push({ n: i + 1, line });
  });
  return out;
}

const rev = (root: string, ref: string): string | undefined => {
  try {
    return git(root, ['rev-parse', '--verify', '-q', ref]).trim();
  } catch {
    return undefined;
  }
};

/**
 * The tip of the ticket's branch `branch`: this clone's copy or origin's, the one that holds the other; undefined when neither is there. Two copies that diverged are refused, since either one would leave
 * the other's records out; `command` and `nothing` word that refusal for the caller.
 */
export function branchTip(root: string, branch: string, command: string, nothing: string): string | undefined {
  const local = rev(root, 'refs/heads/' + branch);
  const remote = rev(root, 'refs/remotes/origin/' + branch);
  if (local === undefined || remote === undefined || local === remote) return local ?? remote;
  if (gitOk(root, ['merge-base', '--is-ancestor', remote, local])) return local;
  if (gitOk(root, ['merge-base', '--is-ancestor', local, remote])) return remote;
  throw new UsageError(`${branch} here and origin/${branch} have diverged - pull or push ${branch} so one holds the other, then run accord ${command} again` + nothing);
}

/** The accepted convention lines of ticket `id` as its records at `at` hold them, and whether there is a ledger there at all. */
export function acceptedAt(root: string, id: string, at: string): ReturnType<typeof writableConventions> & { ledger: boolean } {
  const dir = 'accord/tickets/' + id;
  const ledger = dir + '/ledger.md';
  const files = gitFilesAt(root, at, [dir + '.md', ledger, dir + '/review.md', dir + '/verification.md']);
  return { ...writableConventions(loadSnapshot({ files, tree: [] }), id, files[ledger]), ledger: Object.hasOwn(files, ledger) };
}

/** The lines of a conventions file, trimmed: what an accepted line is compared with. */
export const heldLines = (text: string): Set<string> => new Set(text.replace(/\r\n?/g, '\n').split('\n').map((l) => l.trim()));

/** The line that names a refused accepted line, by its number and reason and without its text. */
export const refusedLine = (r: { n: number; reason: string }, total: number): string => `cannot be written: accepted line ${r.n} of ${total}: ${r.reason}\n`;

/** One commit on conventions/<date> over origin's default branch holding the lines of `wanted` the default branch lacks. `wanted` is asked after the fetch and throws to refuse. */
function writeLines(ctx: CommandContext, wanted: (short: string) => readonly string[], every: string): number {
  const date = utcDate();
  return writeOnNewBranch(ctx, {
    command: 'conventions write',
    kind: 'conventions',
    id: date,
    branch: 'conventions/' + date,
    folder: 'accord-conventions-',
    committed: 'the conventions are',
    paths: [CONVENTIONS],
    files: (onDefault, short) => {
      // the file as the default branch has it (the template when the default branch has none), never this checkout's copy
      const current = onDefault[CONVENTIONS] ?? templates['conventions.md'];
      const have = heldLines(current);
      const added: string[] = [];
      for (const line of wanted(short)) {
        if (have.has(line)) {
          ctx.stdout.write(`skipped: ${shown(line)} (already in ${CONVENTIONS})\n`);
          continue;
        }
        have.add(line);
        added.push(line);
      }
      if (added.length === 0) throw new UsageError(`every ${every} is already in ${CONVENTIONS} on ${short}${NOTHING}`);
      const eol = current.includes('\r\n') ? '\r\n' : '\n';
      return { [CONVENTIONS]: (current === '' || /\n$/.test(current) ? current : current + eol) + added.map((l) => l + eol).join('') };
    },
  });
}

/** `--ticket <id>`: the lines the owner accepted in the ticket, read from its own branch and judged one by one, so one refused line does not hold back the others. */
function writeFromTicket(ctx: CommandContext, id: string): number {
  if (!ID.test(id)) throw new UsageError('not a valid ticket id: ' + id + NOTHING);
  const branch = branchOf(ctx.snapshot, id);
  return writeLines(
    ctx,
    (short) => {
      const tip = branchTip(ctx.root, branch, 'conventions write', NOTHING);
      // a ticket with no branch left is read from the default branch, as `accord drop` reads it
      const read = acceptedAt(ctx.root, id, tip ?? gitDefaultRef(ctx.root) ?? short);
      if (tip === undefined && !read.ledger) throw new UsageError(`${id} has no branch here or on origin (${branch}) and ${short} holds no ledger of it${NOTHING}`);
      for (const r of read.refused) ctx.stderr.write(refusedLine(r, read.total));
      if (read.total === 0) throw new UsageError(`the records of ${id} hold no accepted line${NOTHING}`);
      if (read.good.length === 0) throw new UsageError(`no accepted line of ${id} can be written${NOTHING}`);
      return read.good;
    },
    'accepted line that can be written',
  );
}

export function conventionsWrite(ctx: CommandContext, file: string | undefined, cwd: string, opts: { ticket?: string } = {}): number {
  if (file !== undefined && opts.ticket === undefined) return writeFromFile(ctx, file, cwd);
  if (file === undefined && opts.ticket !== undefined) return writeFromTicket(ctx, opts.ticket);
  throw new UsageError(`accord conventions write takes a <file> or --ticket <id>, exactly one of the two${NOTHING}`);
}

function writeFromFile(ctx: CommandContext, file: string, cwd: string): number {
  let text: string;
  try {
    text = readFileSync(resolve(cwd, file), 'utf8');
  } catch {
    throw new UsageError(`cannot read ${shown(file)} - fix: write the accepted lines to a file outside the repository and give accord conventions write its path${NOTHING}`);
  }
  const wanted = acceptedLines(text, file);
  if (wanted.length === 0) throw new UsageError(`${shown(file)} holds no accepted line - fix: write the lines the owner said yes to, one per line${NOTHING}`);
  return writeLines(ctx, () => wanted.map((w) => w.line), 'accepted line');
}
