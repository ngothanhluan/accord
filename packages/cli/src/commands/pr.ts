// Phase 8.1 D-01, D-03: `accord pr <id>` builds the title and the body file of a ticket's pull request and prints them; the skills at the pull request sites only pass them to
// `gh pr create`, by running the `create:` line printed with them. The body comes from the team's script (`pr.command`, only after `accord trust`), which replaces the template entirely; else from the
// repository's PR template with every heading kept and what the ticket knows filled in; else it is today's fixed body. It reads the repository and writes files under .git: it never calls `gh` (D-03); only `--update` (`prUpdate`), which reads an open pull request and writes its body, and `ready` do.
import { existsSync, lstatSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FULL_SHA, ADVERSARIAL_LENS, BUSINESS_RULES_FILE, GLOSSARY_FILE, blockChange, claimPinBefore, claimsFileHash, claimsHash, claimsOf, claimsReplyHash, claimsReplyHead, claimsText, closingWord, createLine, deployOrderBlock, earlierSlicesSection, epicBody, fillTemplate, findTemplate, normaliseText, prFacts, prTitle, productPrBlock, parseRepoUrl, prTitleProblem, restrictedSliceTitle, SAFE_BRANCH, firstMainSlice, isCiFile, outsideCriteria, ownerAcceptsSection, ownerDecisionFor, PR_BODY_BLOCK_FROM, readClaimsReply, renderBlock, replaceBlock, reviewFinding, sliceBlock, sliceBudget, sliceFacts, sliceScope, sliceTitle, titleWithKey, todaysBody, trackerKeyOf, trackerLine, undeclaredFiles, withTrackerLine, workOf } from '@accord-dev/accord-core';
import type { CreateLineParts, PrFacts, SliceHome, SlicePart } from '@accord-dev/accord-core';
import { gitBranchCommits, gitDefaultRef, gitFilesAt, gitTracked, mergeBaseOf, UsageError, withQueued } from '../load/fs.js';
import { ghFirstLine, ghRepoOf, ghRepoOfDeclared, ghRun } from '../load/gh.js';
import { originOf } from '../load/repos.js';
import { scriptRefusal, shown } from '../load/script-trust.js';
import { withClaimPins } from '../load/claim-facts.js';
import { withSliceTouched } from '../load/slice-touched.js';
import { branchRef, gitSliceSize, sliceHomeOf, sliceRange } from '../load/slice-size.js';
import { runTeamCommand } from '../load/team-run.js';
import type { CommandContext } from '../run.js';
import { renderedFilesOf } from './branch-fact.js';
import { quote } from './brief.js';
import { withNext } from './next-action.js';
import { syncBody } from './pr-body-sync.js';
import { defaultBranch, newestOf } from './pr-wait.js';
import { branchOf, git, gitOk, ID } from './worktree.js';

/**
 * Phase 15 D-06: slice `value` of ticket `id`'s plan, or a usage error (exit 2): the value is not a whole number of 1 to 3 digits, the plan holds no `## Slice` section, or none has that number.
 * `of` is the plan's last slice number; `covers` the tokens of the slice's `covers:` line.
 */
function sliceOf(snapshot: CommandContext['snapshot'], id: string, value: string): { n: number; of: number; covers: string[] } {
  if (!/^[0-9]{1,3}$/.test(value)) throw new UsageError(`--slice needs a whole number from 1 to the plan's last slice, got "${shown(value.slice(0, 40))}"`);
  const slices = workOf(snapshot, id)?.plan?.slices;
  if (slices === undefined || slices.length === 0) throw new UsageError(`${id} has no "## Slice" section in its plan, so --slice does not apply`);
  const n = Number(value);
  const found = slices.find((s) => s.n === n);
  if (found === undefined) throw new UsageError(`--slice ${value} is not one of the plan's slices (1 to ${Math.max(...slices.map((s) => s.n))})`);
  return { n, of: Math.max(...slices.map((s) => s.n)), covers: found.covers };
}

/** The title script may run this long and print this much (Ruling "pr.command contract"). */
const PR_TIMEOUT_MS = 60_000;
const PR_MAX_BUFFER = 1024 * 1024;

/** The way to a known default branch. A clone of one branch fetches that branch alone, so there the default branch is added to what it fetches first; elsewhere that command does no harm. */
const KNOW_DEFAULT_BRANCH = 'in a clone of one branch run first git remote set-branches --add origin <default branch>, then git fetch origin, then git remote set-head origin -a';

/** The template file as the working tree holds it; a tracked path that is not a regular file (a link out of the repository) is refused, never followed. */
function readTemplate(root: string, path: string): string {
  const abs = resolve(root, path);
  let regular = false;
  try {
    const st = lstatSync(abs);
    regular = st.isFile() && !st.isSymbolicLink();
  } catch {
    // unreadable: reported below
  }
  if (!regular) throw new UsageError(`the PR template ${shown(path)} is tracked but is not a regular file in this checkout - fix: restore it with git checkout -- ${shown(path)}, or name another tracked file in pr.template`);
  return readFileSync(abs, 'utf8');
}

/** The text of a draft ticket as its backlog branch holds it (origin's copy of the branch first, as `withQueued` reads it), or undefined when neither ref has it. */
function queuedText(root: string, branch: string, id: string): string | undefined {
  const path = `accord/tickets/${id}.md`;
  for (const ref of [`refs/remotes/origin/${branch}`, `refs/heads/${branch}`]) {
    const text = gitFilesAt(root, ref, [path])[path];
    if (text !== undefined) return text;
  }
  return undefined;
}

/** The first lines of each non-merge commit of this branch since the default ref, oldest first: what `gh pr create --fill` filled the body with. */
function branchSubjects(root: string): string[] {
  if (gitDefaultRef(root) === undefined) {
    throw new UsageError('none of origin/HEAD, origin/main and origin/master exists here, so the commits of this branch cannot be listed for the pull request body - fix: make the default branch known: ' + KNOW_DEFAULT_BRANCH + ', or add a PR template or pr.command');
  }
  return gitBranchCommits(root)
    .filter((c) => c.merge !== true)
    .map((c) => (normaliseText(c.message).split('\n')[0] ?? '').trim())
    .reverse();
}

/**
 * Run `pr.command` with the ticket only in the environment (ACCORD_TICKET, ACCORD_TICKET_FILE, ACCORD_BASE_REF, ACCORD_ROOT) and split what it printed: the first line is the title, the rest the body, CRLF read as LF.
 * An untrusted script never runs (the refusal names `accord trust`); a non-zero exit, a timeout, too much output or an empty first line stops the step, quoting the stderr tail, with no fallback to the template.
 */
function runScript(ctx: CommandContext, command: string, id: string, ticketFile: string): { title: string; body: string } {
  const refusal = scriptRefusal(ctx.root, 'pr.command', command);
  if (refusal !== undefined) throw new UsageError(withNext('trust', `${refusal} - no pull request title or body was built`));
  const r = runTeamCommand(command, {
    cwd: ctx.root,
    env: { ...process.env, ...ctx.env, ACCORD_TICKET: id, ACCORD_TICKET_FILE: ticketFile, ACCORD_BASE_REF: gitDefaultRef(ctx.root) ?? '', ACCORD_ROOT: ctx.root },
    timeoutMs: PR_TIMEOUT_MS,
    maxBuffer: PR_MAX_BUFFER,
  });
  const lines = r.stdout.replace(/\r\n/g, '\n').split('\n');
  let why: string | undefined;
  if (r.timedOut) why = `timed out after ${PR_TIMEOUT_MS / 1000} s`;
  else if (r.oversize) why = `printed more than ${PR_MAX_BUFFER / 1024 / 1024} MiB`;
  else if (r.code !== 0) why = r.code === null ? `was killed${r.signal === null ? '' : ' by ' + r.signal}` : `exited ${r.code}`;
  else if ((lines[0] ?? '').trim() === '') why = 'printed no title: its first line of output is empty';
  if (why !== undefined) {
    const said = (r.stderr.trim() !== '' ? r.stderr : r.stdout).trim();
    const tail = said === '' ? '' : ' - ' + said.split('\n').slice(-20).map((l) => shown(l.trimEnd())).join(' / ');
    throw new UsageError(`pr.command "${shown(command)}" ${why}${tail} - no pull request title or body was built; fix the script, or remove pr.command to use the PR template`);
  }
  return { title: (lines[0] ?? '').trim(), body: lines.slice(1).join('\n').replace(/\n*$/, '\n') };
}

/**
 * The names another repository's pull request may give this repository, read from its origin: `slug` is `<owner>/<repo>` on github.com (`ghRepoOf` vets both), `hosted` is `<host>/<owner>/<repo>` through the display
 * filter; each undefined when the origin does not give it. The origin URL itself is never printed, so a credential in it never reaches another repository's pull request.
 */
function originNames(ctx: CommandContext): { slug: string | undefined; hosted: string | undefined } {
  const origin = originOf(ctx.root);
  const parsed = origin === undefined ? undefined : parseRepoUrl(origin);
  return { slug: origin === undefined ? undefined : ghRepoOf(origin), hosted: parsed === undefined ? undefined : shown(`${parsed.host}/${parsed.owner}/${parsed.repo}`) };
}

/**
 * The `Ticket:` line of an unrestricted pull request of a slice built in another repository, which holds no ticket of its own: a link to the ticket file on this repository's claim branch when this repository's origin is on
 * github.com and the branch name passes SAFE_BRANCH, else the file and branch in plain words with the host, owner and repository of the origin when it reads as one.
 */
function ticketLine(ctx: CommandContext, id: string): string {
  const path = `accord/tickets/${id}.md`;
  const claim = branchOf(ctx.snapshot, id);
  const safe = SAFE_BRANCH.test(claim) && !claim.startsWith('-') && !claim.includes('..');
  const { slug, hosted } = originNames(ctx);
  if (slug !== undefined && safe) return `Ticket: https://github.com/${slug}/blob/${claim}/${path}\n`;
  const of = hosted === undefined ? '' : ` of ${hosted}`;
  return `Ticket: ${path}${safe ? ` on branch ${claim}` : ''}${of}\n`;
}

/** Whether `gh repo view` says the repository (this one when `slug` is undefined) is private; undefined when `gh` cannot say. `gh repo view` does not read `GH_REPO`, so the repository is its argument. */
function isPrivate(ctx: CommandContext, slug: string | undefined): boolean | undefined {
  try {
    const said = (JSON.parse(ghRun(ctx.root, ['repo', 'view', ...(slug === undefined ? [] : [slug]), '--json', 'isPrivate'], ctx.env, slug)) as { isPrivate?: unknown }).isPrivate;
    return typeof said === 'boolean' ? said : undefined;
  } catch {
    return undefined;
  }
}

/** The address of the open pull request of this repository's claim branch as `gh` names it, or undefined when there is none, `gh` fails or the address is not a github.com pull request link. */
function ownPrUrl(ctx: CommandContext, id: string): string | undefined {
  const branch = branchOf(ctx.snapshot, id);
  if (!SAFE_BRANCH.test(branch) || branch.startsWith('-')) return undefined;
  try {
    const list = JSON.parse(ghRun(ctx.root, ['pr', 'list', '--head', branch, '--json', 'url', '--limit', '1'], ctx.env)) as { url?: unknown }[];
    const url = typeof list[0]?.url === 'string' ? list[0].url : '';
    return /^https:\/\/github\.com\/[A-Za-z0-9][A-Za-z0-9_-]{0,38}\/[A-Za-z0-9._-]{1,100}\/pull\/[1-9][0-9]{0,9}$/.test(url) ? url : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether a sibling slice's pull request may carry this ticket's text: undefined when it may, else the link it carries instead, on its `Criteria:` line and its `Ticket:` line, under a title without the ticket's. The
 * text of a private repository's ticket must not reach a public one, and a repository whose visibility `gh` cannot say is read as the worse case. Each repository's visibility is read once, this one's and the
 * sibling's `slug`: private here and public there, or either not known, restricts. The link is this repository's pull request, or words that name the repository while it has none.
 */
function criteriaLink(ctx: CommandContext, id: string, slug: string): { link: string } | undefined {
  const here = isPrivate(ctx, undefined);
  const there = isPrivate(ctx, slug);
  if (here !== undefined && there !== undefined && !(here && !there)) return undefined;
  const { slug: own, hosted } = originNames(ctx);
  return { link: ownPrUrl(ctx, id) ?? `in this ticket's pull request of ${own ?? hosted ?? 'this repository'}` };
}

/**
 * Phase 08.9.3 D-03, D-08: the pull request of a slice built in another repository. Its body is the slice block, the deploy order and the `Ticket:` line: no template and no `pr.command` of either repository is read (the
 * other repository needs nothing of accord, and this one's template describes this repository's change). Besides `title:`, `body-file:` and `template: none (another repository)` it prints the `create:` line and what that line gives
 * `gh pr create --repo`: `repository: <owner>/<repo>` (from the declared remote), `head: slice/<id>/<n>` and `base:`, the previous slice of that repository's branch, or for its first slice that repository's default branch read in
 * its stored clone. A remote that is not github.com, or a default branch that cannot be read, is exit 2 with nothing written.
 * When `criteriaLink` restricts, the whole pull request holds no ticket text: the title is the id and the slice number, and the `Delivers` block and the `Ticket:` line carry the link.
 */
function otherRepositoryPr(
  ctx: CommandContext,
  snapshot: CommandContext['snapshot'],
  id: string,
  at: { slice: { n: number; of: number }; part: SlicePart; facts: PrFacts; home: SliceHome & { repo: string }; title: string; where: string; order: string },
): number {
  const { home, part, facts, where } = at;
  const slug = ghRepoOfDeclared(ctx.snapshot.config, home.repo);
  if (slug === undefined) throw new UsageError(`${home.repo}: its remote is not a github.com repository, so the pull request of slice ${part.n} cannot be made with gh pr create --repo; nothing was written`);
  // one decision for the whole pull request: its title, its Delivers block and its Ticket: line
  const restrict = criteriaLink(ctx, id, slug);
  const title = restrict === undefined ? at.title : restrictedSliceTitle(id, part.n);
  const problem = prTitleProblem(title);
  if (problem !== undefined) throw new UsageError(`ticket ${id}: ${problem}`);
  let base: string;
  if (home.previous !== undefined) base = home.previous.branch;
  else {
    const def = defaultBranch(ctx, home.repo);
    if (def === undefined) {
      throw new UsageError(`nothing was written: the default branch of ${home.repo} is not known here, since its clone is not stored or has no origin/HEAD, origin/main or origin/master - fix: accord repos set ${home.repo} <path>, then in that clone make the default branch known: ${KNOW_DEFAULT_BRANCH}`);
    }
    base = def;
  }
  const size = gitSliceSize(ctx.root, snapshot, id, part.n, renderedFilesOf(ctx.snapshot.config));
  // a pull request built in another repository only refers to the issue: the plan gate refuses a last slice there, and merging this one does not finish the ticket
  const ticket = restrict === undefined ? ticketLine(ctx, id) : `Ticket: ${restrict.link}\n`;
  let body = sliceBlock(part, facts.criteria, size, sliceBudget(snapshot), restrict) + at.order + ticket;
  const closing = trackerLine(ctx.snapshot.config, snapshot.tickets[id].frontmatter?.tracker, 'Refs');
  if (closing !== undefined && 'line' in closing) body = withTrackerLine(body, closing.line);
  else if (closing !== undefined) ctx.stderr.write(shown(`warning: tracker: ${closing.problem} - no closing line was added`) + '\n');
  writeFileSync(where, body);
  const bodyFile = where.replaceAll('\\', '/');
  ctx.stdout.write(`title: ${title}\n`);
  ctx.stdout.write(`body-file: ${bodyFile}\n`);
  ctx.stdout.write(createLine({ title, bodyFile, draft: true, repo: slug, head: home.branch, base }, quote) + '\n');
  ctx.stdout.write('template: none (another repository)\n');
  ctx.stdout.write(`repository: ${slug}\n`);
  ctx.stdout.write(`head: ${home.branch}\n`);
  ctx.stdout.write(`base: ${base}\n`);
  return 0;
}

/**
 * The block of rule and glossary lines this branch adds, changes or retires against its merge base with the default ref, each line through the display filter, or an empty string when there is none.
 * Both texts are read from commits (the base and HEAD), never from the working tree. No default ref means nothing to compare with and no block, with one warning when HEAD holds either file, so a body is
 * never silently without its lines (a checkout with neither file has nothing to list); a git failure is the same warning with its reason and no block. The pull request is still built either way.
 */
function productLinesBlock(ctx: CommandContext): string {
  const unread = (why: string): string => {
    ctx.stderr.write(shown(`warning: the product lines of this branch could not be read, so the body lists none: ${why}`) + '\n');
    return '';
  };
  try {
    const paths = [BUSINESS_RULES_FILE, GLOSSARY_FILE];
    const def = gitDefaultRef(ctx.root);
    if (def === undefined) {
      return Object.keys(gitFilesAt(ctx.root, 'HEAD', paths)).length === 0 ? '' : unread(`no default branch to compare with - fix: ${KNOW_DEFAULT_BRANCH}`);
    }
    const was = gitFilesAt(ctx.root, mergeBaseOf(ctx.root, def, 'HEAD'), paths);
    const is = gitFilesAt(ctx.root, 'HEAD', paths);
    const block = productPrBlock({ rules: was[BUSINESS_RULES_FILE], glossary: was[GLOSSARY_FILE] }, { rules: is[BUSINESS_RULES_FILE], glossary: is[GLOSSARY_FILE] });
    return block === undefined ? '' : block.split('\n').map(shown).join('\n');
  } catch (err) {
    return unread((err as Error).message.split('\n')[0]);
  }
}

/**
 * GitHub #523: the lane (M, L, P or S) of a ticket whose pull request body carries accord's marked block, or undefined: an epic, a queued draft, a lane R or lane-less ticket and a ticket claimed before PR_BODY_BLOCK_FROM
 * keep today's body (claimPinBefore: the claim pin decides, never the working-tree pin of a ticket already claimed).
 */
function blockedLane(ctx: CommandContext, snapshot: CommandContext['snapshot'], id: string, queued: boolean): 'M' | 'L' | 'P' | 'S' | undefined {
  const frontmatter = snapshot.tickets[id].frontmatter;
  const lane = frontmatter?.lane;
  if (queued || frontmatter?.type === 'epic' || (lane !== 'M' && lane !== 'L' && lane !== 'P' && lane !== 'S')) return undefined;
  return claimPinBefore(withClaimPins(ctx.root, snapshot, id), id, PR_BODY_BLOCK_FROM) ? undefined : lane;
}

/** The paths this pull request changes: slice `n`'s range when given, else the merge base with the default ref to HEAD; `{ error }` (git's first error line) when git cannot say. */
function readChanged(ctx: CommandContext, snapshot: CommandContext['snapshot'], id: string, n: number | undefined): { paths: string[] } | { error: string } {
  try {
    let range: { base: string; tip: string } | undefined;
    if (n !== undefined) range = sliceRange(ctx.root, snapshot, id, n);
    else {
      const def = gitDefaultRef(ctx.root);
      range = def === undefined ? undefined : { base: mergeBaseOf(ctx.root, def, 'HEAD'), tip: 'HEAD' };
    }
    if (range === undefined) throw new Error('no default branch or slice range to compare with');
    return { paths: git(ctx.root, ['diff', '--name-only', '--no-renames', '-z', `${range.base}...${range.tip}`, '--']).split('\0').filter((p) => p !== '') };
  } catch (err) {
    return { error: (err as Error).message.split('\n')[0] };
  }
}

/** The paths this pull request changes, or undefined with one warning when git cannot say: the claims file then lists no files. */
function changedPaths(ctx: CommandContext, snapshot: CommandContext['snapshot'], id: string, n: number | undefined): string[] | undefined {
  const read = readChanged(ctx, snapshot, id, n);
  if ('error' in read) {
    ctx.stderr.write(shown(`warning: the files of this pull request could not be read, so the claims file lists none: ${read.error}`) + '\n');
    return undefined;
  }
  return read.paths;
}

/**
 * The `Outside the criteria` lines of a lane M, L or P pull request (its undeclared files and every changed CI file, each with its Ruling) and the files that have none; `{ unreadable }` (git's error) when the changed files
 * cannot be read, since a pull request whose files are unknown cannot be shown to have none outside the criteria.
 */
function outsideSection(ctx: CommandContext, snapshot: CommandContext['snapshot'], id: string, n: number | undefined): ReturnType<typeof outsideCriteria> | { unreadable: string } {
  const read = readChanged(ctx, snapshot, id, n);
  if ('error' in read) return { unreadable: read.error };
  const changed = read.paths;
  const extra = ctx.snapshot.config?.pr?.ci_paths ?? [];
  return outsideCriteria({ undeclared: undeclaredFiles(snapshot, id, changed) ?? [], ci: changed.filter((p) => isCiFile(p, extra)), rulings: workOf(snapshot, id)?.ledger?.rulings ?? [] });
}

/**
 * GitHub #520: the `Accepted by the owner` lines of the body: the review accepts of the ledger's `## Owner decisions` (the first accept of a finding is the one that counts) whose finding review.md holds as a
 * finding of the adversarial lens, or does not hold at all; an accept of another lens's finding answers nothing and is not printed. Empty when there is none.
 */
function acceptedByOwner(snapshot: CommandContext['snapshot'], id: string): string[] {
  const decisions = (workOf(snapshot, id)?.ledger?.ownerDecisions ?? []).filter((d) => {
    if (d.kind !== 'review' || ownerDecisionFor(snapshot, id, d) !== d) return false;
    const found = reviewFinding(snapshot, id, d);
    return found === undefined || found.lens === ADVERSARIAL_LENS.name;
  });
  return ownerAcceptsSection(decisions, (round, n, cycle) => reviewFinding(snapshot, id, { round, n, cycle })?.text);
}

/**
 * GitHub #523 (item 3): the `Earlier slices touched` text of slice `n` (2 or more) of a lane M, L or P ticket claimed at or after SLICE_CHECKS_FROM: the earlier slices of this repository whose delivered files this slice
 * changes, read through `withSliceTouched` (git alone, no `gh`). Empty for slice 1, a whole-ticket pull request and every ticket or slice the fact does not apply to; a range git cannot read is a `(cannot tell: ...)` line and never a refusal.
 */
function earlierSlices(ctx: CommandContext, snapshot: CommandContext['snapshot'], id: string, n: number | undefined): string {
  if (n === undefined || n < 2) return '';
  const fact = withSliceTouched(ctx.root, withClaimPins(ctx.root, snapshot, id), id, n).sliceTouched?.[id];
  if (fact === undefined) return '';
  return earlierSlicesSection('error' in fact ? fact : fact.touched.map((t) => ({ slice: t.slice, files: t.files, merged: t.merged }))).join('\n');
}

/** The repository's pull request template filled with the ticket's facts, or undefined when it has none; a `pr.template` that git does not track is a usage error. */
function filledTemplate(ctx: CommandContext, facts: PrFacts): { found: NonNullable<ReturnType<typeof findTemplate>>; filled: ReturnType<typeof fillTemplate> } | undefined {
  const configured = ctx.snapshot.config?.pr?.template;
  const tracked = gitTracked(ctx.root);
  if (configured !== undefined && !tracked.includes(configured)) {
    throw new UsageError(`pr.template ${shown(configured)} is not a file git tracks in this repository - fix: name a tracked file (git ls-files lists them), or remove the key with accord config unset pr.template`);
  }
  const found = findTemplate(tracked, configured);
  return found === undefined ? undefined : { found, filled: fillTemplate(readTemplate(ctx.root, found.path), facts) };
}

/**
 * GitHub #523 (item 3): the claims of a live pull request body `accord pr --update` and `accord pr wait` read: only the lines in the template sections the session writes (the sections `accord pr` lists as `remaining:`,
 * found by place, each up to the next template heading), less the template fill's own text and the closing tracker line. A pull request body is shared, so a note a person or a bot adds above the block, under a heading
 * accord filled or under a heading of their own placed before a later template heading is kept and never judged; a line added inside a session section, at the end of the body under the session's last section included,
 * is read as the session's and judged, and so is a line there that copies a line accord wrote elsewhere. When the session's sections cannot be placed for certain (a template heading after the block renamed, deleted,
 * doubled, added inside a session section or moved above the block, or the block moved below them), every line of the body accord did not write is judged. None with `pr.command` (the script's body holds no sentence the session
 * wrote) or with no template (there is no section the session writes). A line accord wrote when the pull request was opened is accord's own too, whatever has changed in the ticket's facts since: the template filled with no
 * verification facts (what `accord pr` printed before verify filled the evidence lines) and the body file `accord pr` kept in this worktree's git directory when it still exists (a teammate's clone and CI hold none; a file
 * that is gone or cannot be read is skipped). Throws `UsageError` for a `pr.template` git does not track.
 */
export function sessionClaims(ctx: CommandContext, body: string, facts: PrFacts, part: SlicePart | undefined): ReturnType<typeof claimsOf> {
  const config = ctx.snapshot.config;
  if (config?.pr?.command !== undefined) return [];
  const used = filledTemplate(ctx, facts);
  if (used === undefined) return [];
  const ticket = Object.hasOwn(ctx.snapshot.tickets, facts.id) ? ctx.snapshot.tickets[facts.id] : undefined;
  const closing = trackerLine(config, ticket?.frontmatter?.tracker, closingWord(part, { epic: false, queued: false }));
  const others = [creationLook(ctx, used.found.path, ticket, facts), keptBody(ctx, facts.id)].filter((b): b is string => b !== undefined);
  return claimsOf(body, used.filled.body, closing !== undefined && 'line' in closing ? [closing.line] : [], used.filled.remaining, others);
}

/** The template filled as `accord pr` printed it before verify: today's facts with the evidence lines of a ticket that has no verification. Undefined when the ticket is not here or the template cannot be read. */
function creationLook(ctx: CommandContext, templatePath: string, ticket: CommandContext['snapshot']['tickets'][string] | undefined, facts: PrFacts): string | undefined {
  if (ticket === undefined) return undefined;
  try {
    const today = prFacts(ticket, ctx.snapshot.verifications[facts.id]).evidence;
    const then = prFacts(ticket, undefined).evidence;
    const taken = new Set<number>();
    // the evidence lines of this pull request (a slice keeps only its own) are the ones of the whole ticket at the same place
    const evidence = facts.evidence.map((line) => {
      const at = today.findIndex((t, i) => !taken.has(i) && t === line);
      if (at < 0 || then[at] === undefined) return line;
      taken.add(at);
      return then[at];
    });
    return fillTemplate(readTemplate(ctx.root, templatePath), { ...facts, evidence }).body;
  } catch {
    return undefined;
  }
}

/** The body `accord pr` wrote and kept in this worktree's git directory, or undefined when there is none or it cannot be read. */
function keptBody(ctx: CommandContext, id: string): string | undefined {
  try {
    return readFileSync(gitFileOf(ctx, id, 'generated.md'), 'utf8');
  } catch {
    return undefined;
  }
}

/** A file of this worktree's git directory, `accord-pr-<id>.<suffix>`: never tracked, one per worktree. */
const gitFileOf = (ctx: CommandContext, id: string, suffix: string): string => resolve(ctx.root, git(ctx.root, ['rev-parse', '--git-path', `accord-pr-${id}.${suffix}`]).trim());

/** Takes what the claim check looks at, from any folder of the checkout: the modified, staged, deleted and untracked files outside accord/, and nothing under it. */
const STASH_OUTSIDE_ACCORD = 'git stash push -u -- ":/" ":(top,exclude)accord"';

/**
 * Why no claim can be judged now: a path outside accord/ has an uncommitted change (modified, staged, deleted or not tracked yet). The judge reads the working tree, and a reply is recorded for the commit, so
 * a claim that holds only in code no commit holds would be recorded as checked at that commit. A folder that is a git repository of its own is named first, since no stash takes it. Undefined when the tree is clean there.
 */
function dirtyOutsideAccord(ctx: CommandContext, head: string): string | undefined {
  const lines = git(ctx.root, ['status', '--porcelain', '--untracked-files=all', '--', '.', ':(exclude)accord']).split('\n').filter((l) => l.trim() !== '');
  if (lines.length === 0) return undefined;
  const pathOf = (line: string): string => shown(/^\s*\S+\s+(.*)$/.exec(line)?.[1] ?? line);
  // with every untracked file listed, git names a folder only when it is a repository of its own; a name with a space stands in quotes
  const own = lines.find((l) => l.startsWith('?? ') && /\/"?$/.test(l));
  if (own !== undefined) return `the folder ${pathOf(own)} outside accord/ is a git repository of its own, which no stash takes: move it out of the checkout, or list it in .gitignore and commit that line`;
  return `the working tree has uncommitted changes outside accord/ (${pathOf(lines[0])}), so the judge would read code that ${head.slice(0, 12)} does not hold: commit them, or stash them with ${STASH_OUTSIDE_ACCORD}`;
}

/** Why a reply of the judge is not taken: it names no hash line or another hash than the claims file it was asked about (so it may answer claims that have since been replaced), or no head line or another head than this checkout's (so it may judge code that has since changed); undefined when it names both. */
function replyRefusal(reply: string, hash: string, head: string): string | undefined {
  const named = claimsReplyHash(reply);
  if (named === undefined) return `the reply of the judge has no hash line: it must begin with hash: ${hash}`;
  if (named !== hash) return `the reply of the judge names hash ${named}, the claims file ${hash}: it answers other claims`;
  // the same sentences can be false at a later commit: a reply is good for the commit it was judged at
  const at = claimsReplyHead(reply);
  if (at === undefined) return `the reply of the judge has no head line: it must name head: ${head}`;
  return at === head ? undefined : `the reply of the judge names head ${at.slice(0, 12)}, this checkout is at ${head.slice(0, 12)}: the code changed since the claims were judged`;
}

/** Record that the claims of hash `hash` were checked at HEAD, in `<git-path>/accord-pr-<id>.check`; the line printed says so. */
function recordCheck(ctx: CommandContext, id: string, hash: string): void {
  const head = git(ctx.root, ['rev-parse', 'HEAD']).trim();
  writeFileSync(gitFileOf(ctx, id, 'check'), JSON.stringify({ hash, head }) + '\n');
  ctx.stdout.write(`check: recorded ${hash} at ${head}\n`);
}

/**
 * GitHub #523 (item 3): `accord pr <id> --check` reads the body file as the session edited it (and never rewrites it), refuses a body whose accord block is not the one `accord pr` wrote, writes
 * `<git-path>/accord-pr-<id>.claims.md` (the numbered sentences the session wrote: every line of the body that is not in the body `accord pr` wrote, their hash, the files this pull request changes) and prints `claims:` and `hash:` for one fresh `accord-judge` to read; `--checked <reply>` reads that judge's reply and, only when the body's claims
 * hash is still the claims file's and every claim holds with a `path:line`, records the check and prints `title:` and `body-file:`. Otherwise it prints one `refused:` line per claim to fix or remove, exit 1. A body with no sentence
 * to check is recorded at once. A ticket the check does not apply to (an epic, a queued draft, lane R, one claimed before the cut-off, a `pr.command` body) prints `title:` and `body-file:` from `accord pr <id>`, as before.
 */
function claimCheck(
  ctx: CommandContext,
  snapshot: CommandContext['snapshot'],
  id: string,
  at: { part: SlicePart | undefined; marked: boolean; title: string; where: string; opens: Opens; check: boolean; reply?: string; cwd?: string },
): number {
  const say = (line: string): void => void ctx.stdout.write(line + '\n');
  const sliceFlag = at.part === undefined ? '' : ` --slice ${at.part.n}`;
  const config = ctx.snapshot.config;
  if (!at.marked || config?.pr?.command !== undefined) {
    say(`check: none needed for ${id}: its body holds no sentence the session writes, so run accord pr ${id}${sliceFlag} for the title and the body file`);
    return 0;
  }
  if (!existsSync(at.where)) throw new UsageError(`no body file for ${id} in this checkout - run accord pr ${id}${sliceFlag} first`);
  const problem = prTitleProblem(at.title);
  if (problem !== undefined) throw new UsageError(`ticket ${id}: ${problem}`);
  const closing = trackerLine(config, snapshot.tickets[id].frontmatter?.tracker, closingWord(at.part, { epic: false, queued: false }));
  const generatedPath = gitFileOf(ctx, id, 'generated.md');
  if (!existsSync(generatedPath)) throw new UsageError(`no record of the body accord wrote for ${id} in this checkout - run accord pr ${id}${sliceFlag} first`);
  const generated = readFileSync(generatedPath, 'utf8');
  const text = readFileSync(at.where, 'utf8');
  const stale = (): void => rmSync(gitFileOf(ctx, id, 'check'), { force: true });
  // everything between the markers is read as accord's own text, so a marker moved or a block line edited would hide what the session wrote there
  const moved = blockChange(text, generated);
  if (moved !== undefined) {
    stale();
    say(shown(`refused: ${moved}: run accord pr ${id}${sliceFlag} again, then write the sections outside the block`));
    return 1;
  }
  const claims = claimsOf(text, generated, closing !== undefined && 'line' in closing ? [closing.line] : []);
  const hash = claimsHash(claims);
  const claimsPath = gitFileOf(ctx, id, 'claims.md');
  const uncommitted = claims.length === 0 ? undefined : dirtyOutsideAccord(ctx, git(ctx.root, ['rev-parse', 'HEAD']).trim());
  if (uncommitted !== undefined) {
    say(`refused: ${uncommitted}, then run accord pr ${id}${sliceFlag} --check again`);
    return 1;
  }
  const opening = (): void => {
    const bodyFile = at.where.replaceAll('\\', '/');
    say(`title: ${at.title}`);
    say(`body-file: ${bodyFile}`);
    say(createLine({ title: at.title, bodyFile, ...at.opens }, quote));
  };
  if (at.check) {
    const slice = at.part === undefined ? undefined : at.part.n;
    writeFileSync(claimsPath, claimsText(claims, hash, changedPaths(ctx, snapshot, id, slice), git(ctx.root, ['rev-parse', 'HEAD']).trim()));
    say(`claims: ${claimsPath.replaceAll('\\', '/')}`);
    say(`hash: ${hash}`);
    if (claims.length === 0) {
      // nothing the session wrote is left to judge
      recordCheck(ctx, id, hash);
      opening();
    }
    return 0;
  }
  if (!existsSync(claimsPath)) throw new UsageError(`no claims file for ${id} in this checkout - run accord pr ${id}${sliceFlag} --check first`);
  if (claimsFileHash(readFileSync(claimsPath, 'utf8')) !== hash) {
    stale();
    say(`refused: the body changed since accord pr ${id}${sliceFlag} --check: run it again`);
    return 1;
  }
  let reply: string;
  try {
    reply = readFileSync(resolve(at.cwd ?? ctx.root, at.reply as string), 'utf8');
  } catch {
    throw new UsageError(`the judge's reply file ${shown(at.reply as string)} cannot be read - give the path of the file the reply of accord-judge was written to`);
  }
  const unbound = replyRefusal(reply, hash, git(ctx.root, ['rev-parse', 'HEAD']).trim());
  if (unbound !== undefined) {
    stale();
    say(`refused: ${unbound}: have a fresh accord-judge read the claims file, then run accord pr ${id}${sliceFlag} --checked <reply> again`);
    return 1;
  }
  const bad = readClaimsReply(reply, claims.length).filter((v) => v.verdict !== 'holds');
  if (bad.length > 0) {
    stale();
    for (const v of bad) say(shown(`refused: claim ${v.n} "${claims[v.n - 1].text}" is ${v.verdict}: fix or remove the sentence in ${at.where.replaceAll('\\', '/')}, then run accord pr ${id}${sliceFlag} --check again`));
    return 1;
  }
  recordCheck(ctx, id, hash);
  opening();
  return 0;
}

/** The product lines (the last slice or a whole ticket shows them) and the slice block (not when one pull request carries the stack) of a pull request body. */
function blockParts(
  ctx: CommandContext,
  snapshot: CommandContext['snapshot'],
  id: string,
  at: { slice: { n: number; of: number } | undefined; part: SlicePart | undefined; facts: PrFacts; collapsed: boolean },
): { productLines: string; slicePart: string } {
  const { slice, part } = at;
  const productLines = slice === undefined || slice.n === slice.of ? productLinesBlock(ctx) : '';
  let slicePart = '';
  if (slice !== undefined && part !== undefined && !at.collapsed) {
    const size = gitSliceSize(ctx.root, snapshot, id, slice.n, renderedFilesOf(ctx.snapshot.config));
    slicePart = sliceBlock(part, at.facts.criteria, size, sliceBudget(snapshot));
  }
  return { productLines, slicePart };
}

/**
 * GitHub #523: accord's marked block of a pull request body made from `head`: the slice block, the earlier slices touched, the deploy order, the product lines, `Outside the criteria` and what the owner accepted. A file outside the
 * criteria or a CI file with no Ruling makes it `{ missing }`, and changed files git cannot read make it `{ unreadable }`; nothing is built in either case. `accord pr` and the commands that keep the block current (`--update`, `pr wait`) build it here, so they cannot differ.
 */
function markedBlock(
  ctx: CommandContext,
  snapshot: CommandContext['snapshot'],
  id: string,
  at: { marked: 'M' | 'L' | 'P' | 'S'; slice: { n: number; of: number } | undefined; collapsed: boolean; head: string; slicePart: string; productLines: string; order: string },
): { block: string } | { missing: { path: string; ci: boolean }[] } | { unreadable: string } {
  const { slice } = at;
  const outside = at.marked === 'S' ? undefined : outsideSection(ctx, snapshot, id, slice?.n);
  if (outside !== undefined && 'unreadable' in outside) return outside;
  if (outside !== undefined && outside.missing.length > 0) return { missing: outside.missing };
  // the accepts are the final review's: the body of the whole ticket and of the last slice carry them, a slice below the last that carries no later work does not
  const accepts = slice === undefined || slice.n === slice.of || at.collapsed ? acceptedByOwner(snapshot, id) : [];
  return { block: renderBlock(at.head, [at.slicePart, earlierSlices(ctx, snapshot, id, slice?.n), at.order, at.productLines, (outside?.lines ?? []).join('\n'), accepts.join('\n')]) };
}

/**
 * The gh fact behind the collapse of a stack: the pull request of slice `n` has the default branch as its base while an earlier slice of this repository is not merged into it, so the pull request carries that slice and the
 * slice text no longer says what it is. Merged is the git proxy of `sliceTouched`: the earlier slice's tip is an ancestor of the default ref. Nothing is known (no default ref, no branch for the slice) is not a collapse.
 */
function carriesStack(ctx: CommandContext, snapshot: CommandContext['snapshot'], id: string, n: number, base: string | undefined): boolean {
  const def = defaultBranch(ctx);
  const ref = gitDefaultRef(ctx.root);
  if (def === undefined || ref === undefined || base !== def) return false;
  return (workOf(snapshot, id)?.plan?.slices ?? []).some((s) => {
    if (s.repo !== undefined || s.n >= n) return false;
    const home = sliceHomeOf(snapshot, id, s.n);
    const tip = home === undefined ? undefined : branchRef(ctx.root, home.branch);
    return tip !== undefined && !gitOk(ctx.root, ['merge-base', '--is-ancestor', tip, ref]);
  });
}

/** The first of `missing` and the number of the others, as the one reason a block was not regenerated. */
const missingWhy = (id: string, missing: readonly { path: string; ci: boolean }[]): string =>
  shown(`${missing[0].path} ${missing[0].ci ? 'is a CI file' : 'is outside the criteria'} and no Ruling in accord/tickets/${id}/ledger.md names it${missing.length > 1 ? ` (and ${missing.length - 1} more)` : ''}`);

/** What a refresh of the block of a live body knows: the pull request's body, its head and its base. */
interface Live {
  body: string;
  head: string;
  base: string | undefined;
}

/** The lane whose pull request body carries accord's block, for the pull request of slice `n` (or the whole ticket) of ticket `id` of this checkout: undefined for any ticket, claim or slice that keeps today's body. */
export function blockLane(ctx: CommandContext, id: string, n: number | undefined): 'M' | 'L' | 'P' | 'S' | undefined {
  const snapshot = ctx.snapshot;
  if (!Object.hasOwn(snapshot.tickets, id) || snapshot.tickets[id].frontmatter === undefined) return undefined;
  const home = n === undefined ? undefined : sliceHomeOf(snapshot, id, n);
  if (n !== undefined && (home === undefined || home.repo !== undefined)) return undefined;
  return blockedLane(ctx, snapshot, id, false);
}

/**
 * GitHub #523 (item 3): the body of an open pull request of ticket `id` (slice `n`, or the whole ticket) with accord's block made again from `live.head` (this checkout's HEAD, the caller checked it is the pull request's head) and
 * every other byte kept (`replaceBlock`), or `{ refused }` with the reason: the ticket's pull request carries no marked block (a ticket the block does not apply to is `{ none }`: `pr wait` says nothing of it and `--update` says `update: none needed`), the body's markers are missing,
 * doubled or malformed, or a file outside the criteria has no Ruling. `facts` and `part` are what the claims of the new body are read with. Reads the repository; calls no `gh`.
 */
export function blockedBody(
  ctx: CommandContext,
  id: string,
  n: number | undefined,
  live: Live,
): { body: string; facts: PrFacts; part: SlicePart | undefined } | { refused: string } | { none: true } {
  const snapshot = ctx.snapshot;
  const marked = blockLane(ctx, id, n);
  if (marked === undefined) return { none: true };
  const whole: PrFacts = prFacts(snapshot.tickets[id], snapshot.verifications[id]);
  const slice = n === undefined ? undefined : sliceOf(snapshot, id, String(n));
  const facts = slice === undefined ? whole : sliceFacts(whole, slice.covers);
  const part: SlicePart | undefined = slice === undefined ? undefined : { n: slice.n, of: slice.of };
  const collapsed = slice !== undefined && (sliceScope(snapshot, id, slice.n)?.widened === true || carriesStack(ctx, snapshot, id, slice.n, live.base));
  const { productLines, slicePart } = blockParts(ctx, snapshot, id, { slice, part, facts, collapsed });
  const order = slice === undefined ? '' : deployOrderBlock(workOf(snapshot, id)?.plan?.slices ?? []);
  const made = markedBlock(ctx, snapshot, id, { marked, slice, collapsed, head: live.head, slicePart, productLines, order });
  if ('unreadable' in made) return { refused: unreadableWhy(ctx, made.unreadable) };
  if ('missing' in made) return { refused: missingWhy(id, made.missing) };
  const replaced = replaceBlock(live.body, made.block);
  return 'refused' in replaced ? replaced : { body: replaced.body, facts, part };
}

/** The head `accord pr --checked` last recorded the prose at, in `<git-path>/accord-pr-<id>.check`, or undefined when there is none. */
export function checkedAt(ctx: CommandContext, id: string): string | undefined {
  try {
    const head = (JSON.parse(readFileSync(gitFileOf(ctx, id, 'check'), 'utf8')) as { head?: unknown }).head;
    return typeof head === 'string' && FULL_SHA.test(head) ? head : undefined;
  } catch {
    return undefined;
  }
}

/** A recorded check of exactly these claims at exactly this head. */
function checkedFor(ctx: CommandContext, id: string, hash: string, head: string): boolean {
  try {
    const rec = JSON.parse(readFileSync(gitFileOf(ctx, id, 'check'), 'utf8')) as { hash?: unknown; head?: unknown };
    return rec.hash === hash && rec.head === head;
  } catch {
    return false;
  }
}

/** The default branch is known, HEAD shares no commit with it, and the clone is shallow: the commit they share may be among those it lacks. */
function cutShort(root: string): boolean {
  const def = gitDefaultRef(root);
  return def !== undefined && !gitOk(root, ['merge-base', def, 'HEAD']) && git(root, ['rev-parse', '--is-shallow-repository']).trim() === 'true';
}

/** What `refused:` says when the changed files cannot be read: the git error and the fix (the history up to the default branch, or else the default branch itself, must be known to git). */
const unreadableWhy = (ctx: CommandContext, error: string): string => {
  const fix = cutShort(ctx.root) ? 'this clone is shallow, so fetch its history: git fetch --unshallow origin' : `make the default branch known: ${KNOW_DEFAULT_BRANCH}`;
  return shown(`the files this pull request changes could not be read (${error}), so the Outside the criteria section cannot be built - fix: ${fix}`);
};

/** One `refused:` line per listed file with no Ruling, with the line to add, exit 1: no `title:`, no `body-file:`, no file written. */
function refuseOutside(ctx: CommandContext, id: string, missing: readonly { path: string; ci: boolean }[]): number {
  for (const m of missing) {
    const what = m.ci ? 'is a CI file' : 'is outside the criteria';
    ctx.stdout.write(shown(`refused: ${m.path} ${what} and no Ruling in accord/tickets/${id}/ledger.md names it; add under ## Rulings: Ruling: \`${m.path}\` <what changed> — <why> — <cost if wrong>`) + '\n');
  }
  return 1;
}

/** What the `create:` line holds beside the title and the body file. */
type Opens = Pick<CreateLineParts, 'draft' | 'head' | 'base'>;

/**
 * A ticket read from a backlog branch (an epic, a queued draft) is opened from that branch onto the default one, ready at once. In this checkout a later slice stands on the branch of the slice before it,
 * and a slice and a lane M, L or P ticket are drafts, which verify marks ready.
 */
function opensAs(
  ctx: CommandContext,
  frontmatter: { type?: string; lane?: string },
  at: { backlog: string | undefined; home: SliceHome | undefined; sliced: boolean },
): Opens {
  if (at.backlog !== undefined) {
    const base = defaultBranch(ctx);
    return { draft: false, head: at.backlog, ...(base === undefined ? {} : { base }) };
  }
  const { type, lane } = frontmatter;
  const draft = type !== 'epic' && (at.sliced || lane === 'M' || lane === 'L' || lane === 'P');
  return { draft, ...(at.home?.previous === undefined ? {} : { base: at.home.previous.branch }) };
}

/**
 * Print `title:`, `body-file:`, the `create:` line, then `template: <path>` (or `script: pr.command`, or `template: none`) and one `remaining:` line per section of the template nobody could fill, in that
 * order, and write the body to `<git-path>/accord-pr-<id>.md` (one per worktree, never tracked, overwritten on each run). Exit 2 for an id that is no ticket here or on a backlog branch,
 * for a title the quoted `gh` argument cannot carry, and for everything `pr.command` and `pr.template` can get wrong.
 * Phase 15 D-06, SC-2: with `--slice <n>` the pull request is slice n's: the title ends `(slice <n> of <m>)`, the body opens with `Slice <n> of <m>`, the criteria that slice delivers and its measured size,
 * and a template's criteria and evidence sections list only that slice's criteria; a plan with no `## Slice` section, or a number it has no slice for, is exit 2. Without the flag nothing changes.
 * Phase 08.9.3: when the plan names another repository the block is followed by the deploy order (D-08), and a slice built in the other repository gets `otherRepositoryPr` (D-03).
 * GitHub #523: in the marked block, a slice from the second on that changes a file an earlier slice delivered gets `Earlier slices touched`; a branch that already carries a later slice's work is one pull request for the
 * stack, so it gets neither the slice title suffix nor the slice block.
 */
export function pr(ctx: CommandContext, id: string, options: { slice?: string; check?: boolean; checked?: string } = {}, cwd?: string): number {
  if (!ID.test(id)) throw new UsageError('not a valid ticket id: ' + id);
  // an epic opens its pull request from a backlog branch, so its ticket is only on that branch: read it as the dashboard does
  const snapshot = Object.hasOwn(ctx.snapshot.tickets, id) ? ctx.snapshot : withQueued(ctx.root, ctx.snapshot);
  if (!Object.hasOwn(snapshot.tickets, id)) throw new UsageError(`no ticket ${id} in accord/tickets/ or on a backlog branch - give the id of a ticket of this checkout or one queued with accord new ticket --queue`);
  const ticket = snapshot.tickets[id];
  // Phase 08.8 D-16 item 8: with no parsed frontmatter the title is unknown, and the pull request would be titled with the id and carry no Intent
  if (ticket.frontmatter === undefined) {
    throw new UsageError(`ticket ${id}: the frontmatter of ${ticket.file} does not parse, so its title is unknown - fix it (accord lint names the problem), then run accord pr again`);
  }
  const whole: PrFacts = prFacts(ticket, snapshot.verifications[id]);
  const slice = options.slice === undefined ? undefined : sliceOf(snapshot, id, options.slice);
  const facts: PrFacts = slice === undefined ? whole : sliceFacts(whole, slice.covers);
  const part: SlicePart | undefined = slice === undefined ? undefined : { n: slice.n, of: slice.of };
  const config = ctx.snapshot.config;
  const where = resolve(ctx.root, git(ctx.root, ['rev-parse', '--git-path', `accord-pr-${id}.md`]).trim());

  // Phase 08.9.3 D-08: a plan that names another repository has every slice pull request state the deploy order; a slice built in another repository is its own kind of pull request (D-03)
  const order = slice === undefined ? '' : deployOrderBlock(workOf(snapshot, id)?.plan?.slices ?? []);
  const home = slice === undefined ? undefined : sliceHomeOf(snapshot, id, slice.n);
  const key = trackerKeyOf(config, ticket.frontmatter.tracker, id);
  // GitHub #523: a branch that carries a later slice's work (sliceScope widened) is one pull request for the stack, so it names no slice; the closing word and a slice built in another repository still read the slice
  const queued = snapshot.queued !== undefined && Object.hasOwn(snapshot.queued, id);
  const marked = home?.repo === undefined ? blockedLane(ctx, snapshot, id, queued) : undefined;
  const collapsed = marked !== undefined && slice !== undefined && sliceScope(snapshot, id, slice.n)?.widened === true;
  const named = collapsed ? undefined : part;
  let title = prTitle(id, facts.title, named, key);
  const opens = opensAs(ctx, ticket.frontmatter, { backlog: queued ? snapshot.queued?.[id]?.branch : undefined, home, sliced: slice !== undefined });
  if (options.check === true && options.checked !== undefined) throw new UsageError('--check and --checked are two steps: run --check, have the judge read the claims file, then run --checked <reply>');
  if (options.check === true || options.checked !== undefined) {
    return claimCheck(ctx, snapshot, id, { part, marked: marked !== undefined, title, where, opens, check: options.check === true, ...(options.checked === undefined ? {} : { reply: options.checked }), ...(cwd === undefined ? {} : { cwd }) });
  }
  if (slice !== undefined && part !== undefined && home?.repo !== undefined) {
    return otherRepositoryPr(ctx, snapshot, id, { slice, part, facts, home: { ...home, repo: home.repo }, title, where, order });
  }
  let body: string;
  let source: string;
  let remaining: string[] = [];
  if (config?.pr?.command !== undefined) {
    // the script replaces the template entirely; it reads the ticket from an absolute file, which for a draft on a backlog branch is a copy written next to the body file
    let ticketFile = resolve(ctx.root, ticket.file);
    const branch = snapshot.queued?.[id]?.branch;
    if (branch !== undefined) {
      const text = queuedText(ctx.root, branch, id);
      if (text !== undefined) {
        ticketFile = resolve(ctx.root, git(ctx.root, ['rev-parse', '--git-path', `accord-pr-${id}-ticket.md`]).trim());
        writeFileSync(ticketFile, text);
      }
    }
    const built = runScript(ctx, config.pr.command, id, ticketFile.replaceAll('\\', '/'));
    const keyed = titleWithKey(built.title, key);
    title = named === undefined ? keyed : sliceTitle(keyed, named);
    body = built.body;
    source = 'script: pr.command';
  } else {
    const used = filledTemplate(ctx, facts);
    if (used !== undefined) {
      const { found, filled } = used;
      body = filled.body;
      remaining = filled.remaining;
      source = `template: ${shown(found.path)}${found.count !== undefined && found.count > 1 ? ` (first of ${found.count}; set pr.template to choose)` : ''}`;
    } else {
      body = ticket.frontmatter?.type === 'epic' ? epicBody(facts.intent) : todaysBody(branchSubjects(ctx.root));
      source = 'template: none';
    }
  }
  const problem = prTitleProblem(title);
  if (problem !== undefined) throw new UsageError(`ticket ${id}: ${problem}`);
  const { productLines, slicePart } = blockParts(ctx, snapshot, id, { slice, part, facts, collapsed });
  // GitHub #523: for a lane M, L, P or S ticket claimed at or after PR_BODY_BLOCK_FROM (`marked`) accord's part of the body is one marked block that carries the head it was made from
  if (marked !== undefined) {
    const made = markedBlock(ctx, snapshot, id, { marked, slice, collapsed, head: git(ctx.root, ['rev-parse', 'HEAD']).trim(), slicePart, productLines, order });
    if ('unreadable' in made) {
      ctx.stdout.write(`refused: ${unreadableWhy(ctx, made.unreadable)}, then run accord pr ${id}${slice === undefined ? '' : ` --slice ${slice.n}`} again\n`);
      return 1;
    }
    if ('missing' in made) return refuseOutside(ctx, id, made.missing);
    body = made.block + '\n\n' + body;
  } else {
    // the product lines the branch changed stand next after the slice block: a sliced ticket shows them on its last slice only
    body = productLines + body;
    // the slice block opens the body whatever made it (template, script or today's list): it is what says which slice this pull request is (D-06)
    body = slicePart + order + body;
  }
  // the closing line is the last line of the body whatever built it; the pull request of an epic or of a queued draft refers to the issue and never closes it
  const word = closingWord(part, { epic: ticket.frontmatter.type === 'epic', queued });
  const closing = trackerLine(config, ticket.frontmatter.tracker, word);
  if (closing !== undefined && 'line' in closing) body = withTrackerLine(body, closing.line);
  else if (closing !== undefined) ctx.stderr.write(shown(`warning: tracker: ${closing.problem} - no closing line was added`) + '\n');
  writeFileSync(where, body);
  // GitHub #523 (item 3): for a ticket whose body carries the block, the sections left to the session hold sentences no judge has checked, so the opening lines wait for `--check` and `--checked`; with no such section
  // there is nothing to check, and the check is recorded at once. A body written again drops the record of the one before.
  const claimed = marked !== undefined && remaining.length > 0;
  if (marked !== undefined) {
    rmSync(gitFileOf(ctx, id, 'claims.md'), { force: true });
    rmSync(gitFileOf(ctx, id, 'check'), { force: true });
  }
  // the body as accord wrote it, kept beside the body file: what the session adds to or edits in it is what the claim check reads
  if (marked !== undefined) writeFileSync(gitFileOf(ctx, id, 'generated.md'), body);
  if (marked !== undefined && !claimed) writeFileSync(gitFileOf(ctx, id, 'check'), JSON.stringify({ hash: claimsHash([]), head: git(ctx.root, ['rev-parse', 'HEAD']).trim() }) + '\n');
  if (!claimed) {
    const bodyFile = where.replaceAll('\\', '/');
    ctx.stdout.write(`title: ${title}\n`);
    ctx.stdout.write(`body-file: ${bodyFile}\n`);
    ctx.stdout.write(createLine({ title, bodyFile, ...opens }, quote) + '\n');
  }
  ctx.stdout.write(source + '\n');
  for (const heading of remaining) ctx.stdout.write(`remaining: ${shown(heading)}\n`);
  if (claimed) ctx.stdout.write(`check: write the remaining sections, then run accord pr ${id}${slice === undefined ? '' : ` --slice ${slice.n}`} --check\n`);
  return 0;
}

/**
 * GitHub #523 (item 3): `accord pr --update <id> [--slice <n>]` makes accord's marked block of the open pull request of the ticket's branch (the slice's with `--slice`) current and sends the body with `gh pr edit --body-file`.
 * It reads the pull request with `gh`, needs this checkout's HEAD to be the pull request's head (else `refused: ... push first`, exit 1), replaces only the span between the markers (every other byte is kept; a body whose
 * markers are missing, doubled or malformed is refused, exit 1) and sends through `syncBody`, which reads the body again just before sending and sends nothing when it changed. The sentences the session wrote in the body
 * (its claims) must have a recorded check for their hash and this HEAD: else it writes the new body file and the claims file, prints `claims:` and `check:` and sends nothing, and `--checked <reply>` sends once every claim holds.
 * Prints `updated: #<n> block at <sha>`, or `update: none needed for <id>` (exit 0) for a ticket the block does not apply to. Exit 2 for an id that is no ticket, a pull request that is not open or not there, and a `gh` that cannot answer.
 */
export function prUpdate(ctx: CommandContext, id: string, options: { slice?: string; checked?: string } = {}, cwd?: string): number {
  if (!ID.test(id)) throw new UsageError('not a valid ticket id: ' + id);
  if (!Object.hasOwn(ctx.snapshot.tickets, id)) throw new UsageError(`no ticket ${id} in accord/tickets/ - give the id of a ticket of this checkout`);
  const snapshot = ctx.snapshot;
  const slice = options.slice === undefined ? undefined : sliceOf(snapshot, id, options.slice);
  const home = slice === undefined ? undefined : sliceHomeOf(snapshot, id, slice.n);
  if (slice !== undefined && home === undefined) throw new UsageError(`${id}: slice ${slice.n} names no branch this command passes to gh`);
  if (home?.repo !== undefined) throw new UsageError(`slice ${slice?.n} of ${id} is built in ${home.repo}, whose pull request body holds no accord block - nothing to update`);
  const branch = home?.branch ?? branchOf(snapshot, id);
  if (!SAFE_BRANCH.test(branch) || branch.startsWith('-')) throw new UsageError(`ticket ${id}: the branch ${branch} is not a name this command passes to gh`);
  const say = (line: string): void => void ctx.stdout.write(line + '\n');
  const sliceFlag = slice === undefined ? '' : ` --slice ${slice.n}`;
  const short = (sha: string): string => sha.slice(0, 7);
  try {
    const found = newestOf(ctx, { branch });
    if (found === undefined) throw new UsageError(`${slice === undefined ? id : `${id} slice ${slice.n}`} has no pull request for ${branch} yet - open it first`);
    const view = JSON.parse(ghRun(ctx.root, ['pr', 'view', String(found.number), '--json', 'number,state,headRefOid,baseRefName'], ctx.env)) as { state?: unknown; headRefOid?: unknown; baseRefName?: unknown };
    if (view.state !== 'OPEN') throw new UsageError(`pull request #${found.number} of ${branch} is ${view.state === 'MERGED' ? 'merged' : 'closed'}, so its body is not updated`);
    const head = git(ctx.root, ['rev-parse', 'HEAD']).trim();
    if (view.headRefOid !== head) {
      say(`refused: the pull request is at ${short(String(view.headRefOid ?? '').replace(/[^0-9a-f]/g, ''))} and this checkout at ${short(head)}: push first`);
      return 1;
    }
    const base = typeof view.baseRefName === 'string' ? view.baseRefName : undefined;
    let code = 0;
    const done = (lines: string[], exit: number): { refused: string } => {
      for (const l of lines) say(l);
      code = exit;
      return { refused: 'told' };
    };
    const where = resolve(ctx.root, git(ctx.root, ['rev-parse', '--git-path', `accord-pr-${id}.md`]).trim());
    const outcome = syncBody(ctx, found.number, undefined, (body) => {
      const fresh = blockedBody(ctx, id, slice?.n, { body, head, base });
      // a ticket the cut-off keeps on today's body has nothing to update: the skill runs this after every push, so it is told so and is not failed
      if ('none' in fresh) return done([`update: none needed for ${id}: no accord block applies to it (an epic, a lane R ticket, one claimed before the block, or a slice of another repository)`], 0);
      if ('refused' in fresh) return done([`refused: the body block was not regenerated: ${fresh.refused}`], 1);
      // only the sections the session writes are judged: a note someone else added above the block or under a heading accord filled is kept and never a reason to refuse
      const claims = sessionClaims(ctx, fresh.body, fresh.facts, fresh.part);
      const hash = claimsHash(claims);
      const claimsPath = gitFileOf(ctx, id, 'claims.md');
      if (claims.length === 0 || checkedFor(ctx, id, hash, head)) return { body: fresh.body };
      const uncommitted = dirtyOutsideAccord(ctx, head);
      if (uncommitted !== undefined) return done([`refused: ${uncommitted}, then run accord pr --update ${id}${sliceFlag} again`], 1);
      if (options.checked === undefined) {
        writeFileSync(where, fresh.body);
        writeFileSync(claimsPath, claimsText(claims, hash, changedPaths(ctx, snapshot, id, slice?.n), head));
        return done([`claims: ${claimsPath.replaceAll('\\', '/')}`, `hash: ${hash}`, `check: have a fresh accord-judge read the claims file, then run accord pr --update ${id}${sliceFlag} --checked <reply>`], 0);
      }
      if (!existsSync(claimsPath)) throw new UsageError(`no claims file for ${id} in this checkout - run accord pr --update ${id}${sliceFlag} first`);
      if (claimsFileHash(readFileSync(claimsPath, 'utf8')) !== hash) return done([`refused: the body changed since accord pr --update ${id}${sliceFlag}: run it again`], 1);
      let reply: string;
      try {
        reply = readFileSync(resolve(cwd ?? ctx.root, options.checked), 'utf8');
      } catch {
        throw new UsageError(`the judge's reply file ${shown(options.checked)} cannot be read - give the path of the file the reply of accord-judge was written to`);
      }
      const unbound = replyRefusal(reply, hash, head);
      if (unbound !== undefined) return done([`refused: ${unbound}: have a fresh accord-judge read the claims file, then run accord pr --update ${id}${sliceFlag} --checked <reply> again`], 1);
      const bad = readClaimsReply(reply, claims.length).filter((v) => v.verdict !== 'holds');
      if (bad.length > 0) {
        return done(bad.map((v) => shown(`refused: claim ${v.n} "${claims[v.n - 1].text}" is ${v.verdict}: fix or remove the sentence on the pull request, then run accord pr --update ${id}${sliceFlag} again`)), 1);
      }
      recordCheck(ctx, id, hash);
      return { body: fresh.body };
    });
    if (outcome.kind === 'sent' || outcome.kind === 'same') {
      say(`updated: #${found.number} block at ${short(head)}${outcome.kind === 'same' ? ' (already)' : ''}`);
      return 0;
    }
    if (outcome.kind === 'failed') {
      say(`refused: the body of #${found.number} was not updated: ${outcome.why}`);
      return 1;
    }
    return code;
  } catch (err) {
    if (err instanceof UsageError) throw err;
    say(`pr-update: unavailable: ${shown(ghFirstLine(err))}`);
    return 2;
  }
}

/**
 * Phase 08.9.3 D-08, Ruling R19: `accord pr ready <id> [--slice <n>]` marks slice n's pull request ready for review (`gh pr ready`, aimed at the other repository by `GH_REPO` for a slice built there) only when every EARLIER slice
 * built in another repository than slice n has a merged pull request: the later pull request stays a draft until `gh` shows the earlier one merged, so the tool server merges and deploys before the service that calls it.
 * Prints `ready: #<n>`, `ready: #<n> (already)` (exit 0), or `held: slice <n> waits for <repository> slice <k> (#<pr> | no pull request yet)` (exit 1, nothing changed). Exit 2 for a slice the plan lacks, a slice with no pull
 * request, a pull request that is merged or closed, a remote that is not github.com, or a `gh` that cannot answer. Without `--slice` the pull request is the claim branch's (the first slice of this repository when the plan has
 * slices). The slices of one repository keep the Phase 15 stack and its base move (`accord pr wait`): they hold nothing here. It never merges, closes or comments (Phase 15 D-21); marking ready is its one write.
 */
export function prReady(ctx: CommandContext, id: string, options: { slice?: string } = {}): number {
  if (!ID.test(id)) throw new UsageError('not a valid ticket id: ' + id);
  if (!Object.hasOwn(ctx.snapshot.tickets, id)) throw new UsageError(`no ticket ${id} in accord/tickets/ - give the id of a ticket of this checkout`);
  const planned = workOf(ctx.snapshot, id)?.plan?.slices ?? [];
  let n: number | undefined;
  if (options.slice !== undefined) n = sliceOf(ctx.snapshot, id, options.slice).n;
  else if (planned.length > 0) {
    n = firstMainSlice(planned);
    if (n === undefined) throw new UsageError(`every slice of ${id} is built in another repository, so there is no claim branch pull request - give --slice <n>`);
  }
  const home = n === undefined ? undefined : sliceHomeOf(ctx.snapshot, id, n);
  if (n !== undefined && home === undefined) throw new UsageError(`${id}: slice ${n} names no branch this command passes to gh`);
  const branch = home?.branch ?? branchOf(ctx.snapshot, id);
  if (!SAFE_BRANCH.test(branch) || branch.startsWith('-')) throw new UsageError(`ticket ${id}: the branch ${branch} is not a name this command passes to gh`);
  const where = (repo: string | undefined): string | undefined => {
    if (repo === undefined) return undefined;
    const slug = ghRepoOfDeclared(ctx.snapshot.config, repo);
    if (slug === undefined) throw new UsageError(`${repo}: its remote is not a github.com repository, so its pull requests cannot be read or marked ready with gh`);
    return slug;
  };
  const say = (line: string): void => void ctx.stdout.write(line + '\n');
  try {
    const slug = where(home?.repo);
    // D-08: the earlier slices built in another repository than this slice, lowest first; the first one whose pull request is not merged holds this one
    for (const earlier of [...new Map(planned.filter((s) => n !== undefined && s.n < n && s.repo !== home?.repo).map((s) => [s.n, s])).values()].sort((a, b) => a.n - b.n)) {
      const at = sliceHomeOf(ctx.snapshot, id, earlier.n);
      if (at === undefined) throw new UsageError(`${id}: slice ${earlier.n} names no branch this command passes to gh`);
      const there = newestOf(ctx, { branch: at.branch, ...(at.repo === undefined ? {} : { ghRepo: where(at.repo) as string }) });
      if (there === undefined || there.state !== 'MERGED') {
        say(`held: slice ${n} waits for ${earlier.repo ?? 'this repository'} slice ${earlier.n} (${there === undefined ? 'no pull request yet' : '#' + there.number})`);
        return 1;
      }
    }
    const mine = newestOf(ctx, { branch, ...(slug === undefined ? {} : { ghRepo: slug }) });
    if (mine === undefined) throw new UsageError(`${n === undefined ? id : `${id} slice ${n}`} has no pull request for ${branch} yet - open it first`);
    if (mine.state === 'MERGED' || mine.state === 'CLOSED') throw new UsageError(`pull request #${mine.number} of ${branch} is ${mine.state === 'MERGED' ? 'merged' : 'closed'}, so it cannot be marked ready`);
    if (mine.isDraft !== true) {
      say(`ready: #${mine.number} (already)`);
      return 0;
    }
    ghRun(ctx.root, ['pr', 'ready', String(mine.number)], ctx.env, slug);
    say(`ready: #${mine.number}`);
    return 0;
  } catch (err) {
    if (err instanceof UsageError) throw err;
    say(`pr-ready: unavailable: ${ghFirstLine(err)}`);
    return 2;
  }
}
