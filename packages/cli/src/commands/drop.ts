// ST-LN-34 `accord drop <id>`: put the ticket file, set to dropped with its reason, on a new branch (drop/<id>, or the name the team's `branch:`
// template gives it) made from origin's default branch, without a checkout, and push it. The branch holds the ticket file and the
// research records it lists that the default branch lacks (ST-LN-13); the claim branch's code never travels.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isResearchPath, isResearchRecord, lintSnapshot, loadSnapshot, markDropped, renderSubject, sideBranchName } from '@accord-dev/accord-core';
import { droppedOn, gitDefaultRef, gitFilesAt, loadRefInput, UsageError } from '../load/fs.js';
import { shown } from '../load/script-trust.js';
import type { CommandContext } from '../run.js';
import { acceptedAt, branchTip, heldLines, refusedLine } from './conventions.js';
import { utcDate } from './queue.js';
import { branchOf, git, gitNoPrompt, gitOk, heldByDefault, ID, listWorktrees } from './worktree.js';

const NOTHING = ' - nothing was created';

function gitIn(root: string, args: string[], extra: { env?: NodeJS.ProcessEnv; input?: Buffer } = {}): string {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, ...extra });
  } catch (err) {
    throw new UsageError('git ' + args.join(' ') + ' failed\n' + String((err as { stderr?: string }).stderr ?? '').trim() + NOTHING);
  }
}

const resolve = (root: string, ref: string): string | undefined => {
  try {
    return execFileSync('git', ['rev-parse', '--verify', '-q', ref], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch {
    return undefined;
  }
};

const CONVENTIONS = 'accord/product/conventions.md';

/** The first line of text under `## Dropped` outside HTML comments, joined with a space: the reason a ticket file already carries. */
function droppedReasonOf(text: string): string {
  const lines = text.replace(/^\u{FEFF}/u, '').split(/\r?\n/);
  const at = lines.findIndex((l) => /^##\s+dropped\s*$/i.test(l));
  if (at < 0) return '';
  const out: string[] = [];
  let inComment = false;
  for (const l of lines.slice(at + 1)) {
    if (!inComment && /^##\s/.test(l)) break;
    const bare = l.replace(/<!--.*?-->/g, '');
    if (inComment) {
      if (bare.includes('-->')) inComment = false;
      continue;
    }
    if (bare.includes('<!--')) {
      inComment = true;
      continue;
    }
    if (bare.trim() !== '') out.push(bare.trim());
  }
  return out.join(' ');
}

export function drop(ctx: CommandContext, id: string, opts: { reason?: string; rejected?: boolean }): number {
  const root = ctx.root;
  const ssh = new Map<string, string>(); // core.sshCommand, read once for this command's network calls
  if (!ID.test(id)) throw new UsageError('not a valid ticket id: ' + id + NOTHING);
  const reason = opts.reason?.trim();
  if (reason !== undefined && (reason === '' || /[\r\n]/.test(reason))) throw new UsageError('--reason must be one line of text' + NOTHING);
  if (!gitOk(root, ['remote', 'get-url', 'origin'])) throw new UsageError('no origin remote - accord drop pushes the record there' + NOTHING);
  const b = branchOf(ctx.snapshot, id);
  const named = sideBranchName('drop', { id, date: utcDate() }, ctx.snapshot.claimTemplate, ctx.snapshot.config);
  const dropBranch = named.name; // the one name the check, every message, the push and the printed line use
  if (named.warning !== undefined) ctx.stderr.write('warning: ' + shown(named.warning) + '\n');
  const path = 'accord/tickets/' + id + '.md';
  const held = listWorktrees(root).find((w) => w.branch === b);
  if (held !== undefined && git(held.path, ['status', '--porcelain', '--untracked-files=all', '--', path]).trim() !== '') {
    throw new UsageError(`${path} has uncommitted changes in ${held.path} - commit and push them on ${b} first` + NOTHING);
  }
  try {
    gitNoPrompt(root, ['fetch', '--no-prune', 'origin'], undefined, ssh);
  } catch (err) {
    throw new UsageError('fetch from origin failed: ' + String((err as { stderr?: string }).stderr ?? err).trim().split('\n')[0] + NOTHING);
  }
  const ref = gitDefaultRef(root);
  if (ref === undefined) throw new UsageError('no origin/main in this clone - run git fetch origin, then try again' + NOTHING);
  const short = ref.replace('refs/remotes/origin/', '');
  const base = git(root, ['rev-parse', ref]).trim();

  if (droppedOn(root, ref, [id]).has(id)) throw new UsageError(`${id} is already dropped on ${short}` + NOTHING);
  const taken = gitNoPrompt(root, ['ls-remote', 'origin', 'refs/heads/' + dropBranch], undefined, ssh).trim();
  if (taken !== '') {
    const way = heldByDefault(root, taken, dropBranch, ref)
      ? ` - delete it with git push origin --delete ${dropBranch}, then run accord drop again`
      : ' and the default branch does not hold it - merge its pull request, or ask whoever pushed it, then run accord drop again';
    throw new UsageError(`${dropBranch} already exists on origin` + way + NOTHING);
  }
  const tip = branchTip(root, b, 'drop', NOTHING) ?? base;

  if (!gitOk(root, ['cat-file', '-e', tip + ':' + path])) {
    throw new UsageError(`no ${path} on ${tip === base ? short : b} - nothing to drop` + NOTHING);
  }
  const text = git(root, ['-c', 'log.showSignature=false', 'show', '--no-show-signature', tip + ':' + path]);
  let next: string | undefined;
  try {
    next = markDropped(text, reason);
  } catch (err) {
    throw new UsageError(`${path}: ${(err as Error).message}` + NOTHING);
  }
  if (next === undefined) throw new UsageError(`${path} has no "## Dropped" reason - pass --reason "<why>"` + NOTHING);

  // The research records the ticket lists (ST-LN-13): the drop branch holds the ones the default branch lacks.
  const listed = [...new Set(loadSnapshot({ files: { [path]: next }, tree: [] }).tickets[id]?.frontmatter?.research ?? [])].filter(isResearchPath);
  const records = listed.filter(isResearchRecord);
  // Only Markdown travels (the drop writes nothing else to the default branch): refuse a listed other file only the claim branch holds, before anything is written.
  for (const p of listed.filter((q) => !isResearchRecord(q))) {
    if (resolve(root, tip + ':' + p) !== undefined && resolve(root, base + ':' + p) === undefined) {
      throw new UsageError(
        `${p} is listed under research: and only ${b} holds it, but only .md research records travel with a drop - rename it to .md on ${b} (and update the research: key), or put it on ${short} first, then run accord drop again` + NOTHING,
      );
    }
  }
  if (held !== undefined) {
    for (const p of records) {
      if (git(held.path, ['status', '--porcelain', '--untracked-files=all', '--', p]).trim() !== '') {
        throw new UsageError(`${p} has uncommitted changes in ${held.path} - commit and push them on ${b} first` + NOTHING);
      }
    }
  }
  const carried: Record<string, string> = {};
  for (const p of records) {
    const atBase = resolve(root, base + ':' + p);
    const atTip = resolve(root, tip + ':' + p);
    if (atTip === undefined) continue;
    if (atBase === undefined) carried[p] = atTip;
    else if (atBase !== atTip) {
      throw new UsageError(
        `${p} on ${b} differs from the copy on ${short}; a drop never replaces a research record the default branch holds - make the two equal on ${b}, or list a new record instead, then run accord drop again` +
          NOTHING,
      );
    }
  }

  // ST-LN-84 D-10: with --rejected the drop commit also appends `- Rejected: <title> - <reason>` to conventions.md.
  let conventions: { text: string; line: string } | undefined;
  if (opts.rejected === true) {
    const title = loadSnapshot({ files: { [path]: next }, tree: [] }).tickets[id]?.frontmatter?.title?.trim() ?? '';
    const why = reason ?? droppedReasonOf(next);
    if (title === '' || why === '') throw new UsageError(`--rejected needs the ticket's title and a reason; ${path} has ${title === '' ? 'no title' : 'no reason'}` + NOTHING);
    if (/[\r\n]/.test(title) || /[\r\n]/.test(why)) throw new UsageError('--rejected needs a one-line title and a one-line reason' + NOTHING);
    const old = gitFilesAt(root, base, [CONVENTIONS])[CONVENTIONS];
    const line = `- Rejected: ${title} — ${why}`;
    const eol = old?.includes('\r\n') === true ? '\r\n' : '\n';
    const head = old === undefined ? '# Conventions' + eol + eol : old === '' || old.endsWith('\n') ? old : old + eol;
    conventions = { text: head + line + eol, line };
  }

  const input = loadRefInput(root, ref);
  input.files[path] = next;
  if (conventions !== undefined) {
    input.files[CONVENTIONS] = conventions.text;
    if (!input.tree.includes(CONVENTIONS)) input.tree.push(CONVENTIONS);
  }
  if (!input.tree.includes(path)) input.tree.push(path);
  const extra = {
    ...gitFilesAt(root, tip, Object.keys(carried)),
    ...gitFilesAt(root, ref, listed.filter((p) => !Object.hasOwn(carried, p) && !Object.hasOwn(input.files, p))),
  };
  for (const [p, text] of Object.entries(extra)) {
    input.files[p] = text;
    if (!input.tree.includes(p)) input.tree.push(p);
  }
  const errors = lintSnapshot(loadSnapshot(input)).findings.filter((f) => f.level === 'error');
  if (errors.length > 0) {
    throw new UsageError(
      `the drop record would fail lint on ${short}:\n` + errors.map((f) => `${f.file}: ${f.rule}: ${f.reason}`).join('\n') + `\nfix these on ${short} first` + NOTHING,
    );
  }

  // The rules the owner accepted in the ticket that conventions.md will still lack once this drop is merged: they go when the ticket's branch goes, so they are named here.
  const accepted = acceptedAt(root, id, tip);
  const written = heldLines(conventions?.text ?? gitFilesAt(root, base, [CONVENTIONS])[CONVENTIONS] ?? '');
  const missing = accepted.good.filter((l) => !written.has(l));
  const ledger = 'accord/tickets/' + id + '/ledger.md';
  const unsaved = held !== undefined && git(held.path, ['status', '--porcelain', '--untracked-files=all', '--', ledger]).trim() !== '';

  const subject = renderSubject(ctx.snapshot.config, 'drop', id); // ST-LN-50 D-06: the team's template, else `drop: <id>`
  const folder = mkdtempSync(join(tmpdir(), 'accord-drop-'));
  let sha: string;
  try {
    const env = { ...process.env, GIT_INDEX_FILE: join(folder, 'index') };
    const blob = gitIn(root, ['hash-object', '-w', '--stdin'], { input: Buffer.from(next, 'utf8') }).trim();
    gitIn(root, ['read-tree', base], { env });
    gitIn(root, ['update-index', '--add', '--cacheinfo', `100644,${blob},${path}`], { env });
    for (const [p, b2] of Object.entries(carried)) gitIn(root, ['update-index', '--add', '--cacheinfo', `100644,${b2},${p}`], { env });
    if (conventions !== undefined) {
      const cblob = gitIn(root, ['hash-object', '-w', '--stdin'], { input: Buffer.from(conventions.text, 'utf8') }).trim();
      gitIn(root, ['update-index', '--add', '--cacheinfo', `100644,${cblob},${CONVENTIONS}`], { env });
    }
    const tree = gitIn(root, ['write-tree'], { env }).trim();
    sha = gitIn(root, ['commit-tree', tree, '-p', base], { input: Buffer.from(subject + '\n', 'utf8') }).trim();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  try {
    gitNoPrompt(root, ['push', 'origin', sha + ':refs/heads/' + dropBranch], undefined, ssh);
  } catch (err) {
    throw new UsageError(
      `the drop commit ${sha} was made but the push failed: ${String((err as { stderr?: string }).stderr ?? err).trim().split('\n')[0]} - push it with git push origin ${sha}:refs/heads/${dropBranch}`,
    );
  }
  ctx.stdout.write(`branch: ${dropBranch}\nbase: ${short}\ntitle: ${subject}\n` + (conventions === undefined ? '' : `rejected: ${conventions.line}\n`));
  if (unsaved) {
    ctx.stderr.write(`note: ${ledger} has uncommitted changes in ${held.path}; a rule accepted there is not listed - commit it on ${b}, then run accord conventions write --ticket ${id}\n`);
  }
  for (const line of missing) ctx.stdout.write(`not written: ${shown(line)}\n`);
  for (const r of accepted.refused) ctx.stdout.write(refusedLine(r, accepted.total));
  // the command stands alone on its line, so that it can be pasted into any shell as it is
  if (missing.length > 0) ctx.stdout.write(`write them: accord conventions write --ticket ${id}\n(run it before the drop is merged: the ticket's branch is deleted after that)\n`);
  return 0;
}
