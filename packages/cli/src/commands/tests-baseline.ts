// Spec §9 `accord tests baseline`: lists the untraced cases that exist when a project adopts the test
// policy, once. It refuses when the file exists — by hand the baseline only shrinks, so it can never become a
// way past gate.test-untraced. It refuses a report older than HEAD, as `accord task-done` does.
//
// #466: `--from-default-branch` adds the untraced cases that came with the default branch (R5-R7, R15, R16, R21). It prints three groups first and writes nothing
// without `--yes`; the ticket's own cases (the files the branch changes) are never appended, and the cases that map to no file need `--include-unmapped`.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { baselineMarker, normaliseKey, parseBaseline, splitUntraced, untracedTests } from '@accord-dev/accord-core';
import { gitDefaultRef, gitFilesAt, UsageError } from '../load/fs.js';
import { branchTouched } from '../load/untraced-facts.js';
import type { CommandContext } from '../run.js';
import { staleReport } from './task-done.js';
import { git, gitNoPrompt, gitOk } from './worktree.js';

const REL = 'accord/tests-baseline.txt';
const HEADER =
  '# Test cases that existed before the test policy applied. One report case id per line.\n' +
  '# By hand this file only shrinks: a case removed from the suite or traced to a criterion comes off. Only accord tests baseline --from-default-branch adds lines, under a "# from the default branch at <commit>" line; under tests.baseline: strict they are added on a branch of the default branch and count at accord gate done only once they are on it.\n';

export interface BaselineOptions {
  fromDefaultBranch?: boolean;
  includeUnmapped?: boolean;
  yes?: boolean;
}

export function testsBaseline(ctx: CommandContext, o: BaselineOptions = {}): number {
  if (o.fromDefaultBranch !== true && (o.yes === true || o.includeUnmapped === true)) {
    throw new UsageError('--yes and --include-unmapped go with --from-default-branch');
  }
  const report = ctx.snapshot.config?.tests?.report;
  if (report === undefined) throw new UsageError('no tests.report in accord/config.yml; the baseline is read from the report');
  if (ctx.snapshot.tests === undefined) {
    throw new UsageError(`tests.report "${normaliseKey(report)}" was not found; run the tests first`);
  }
  if (ctx.snapshot.git?.commit !== undefined) {
    const stale = staleReport(ctx);
    if (stale !== undefined) throw new UsageError(stale);
  }
  if (o.fromDefaultBranch === true) return fromDefaultBranch(ctx, o);
  const file = join(ctx.root, 'accord', 'tests-baseline.txt');
  const all = untracedTests(ctx.snapshot);
  const ids = all.filter((i) => i !== ''); // an empty id would be a blank line, which parseBaseline skips
  if (ids.length < all.length) ctx.stderr.write(`skipped ${all.length - ids.length} case(s) with an empty name\n`);
  try {
    // 'wx' makes the existence check and the write one step, so a racing run cannot overwrite the file.
    writeFileSync(file, HEADER + ids.map((i) => i + '\n').join(''), { flag: 'wx' });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new UsageError(REL + ' already exists - by hand the baseline only shrinks; remove lines by hand, or add the cases that came with the default branch with accord tests baseline --from-default-branch');
    }
    throw new UsageError(`cannot write ${REL}: ${(e as NodeJS.ErrnoException).code ?? 'write failed'}`);
  }
  ctx.stdout.write(`wrote ${ids.length} case id${ids.length === 1 ? '' : 's'} to ${REL}\n`);
  return 0;
}

const NOTHING = ' - nothing was created';

/** `git` with a literal argument array; a failure is a UsageError naming the command. */
function gitIn(root: string, args: string[], extra: { env?: NodeJS.ProcessEnv; input?: Buffer } = {}): string {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, ...extra });
  } catch (err) {
    throw new UsageError('git ' + args.join(' ') + ' failed\n' + String((err as { stderr?: string }).stderr ?? '').trim() + NOTHING);
  }
}

/** The default tip's facts under tests.baseline: strict (R7, R15): what the lists are measured against. */
interface Tip {
  sha: string;
  short: string;
  text: string;
  ssh: Map<string, string>;
}

function readTip(root: string): Tip {
  const ssh = new Map<string, string>(); // core.sshCommand, read once for this command's network calls
  if (!gitOk(root, ['remote', 'get-url', 'origin'])) {
    throw new UsageError('no origin remote - under tests.baseline: strict accord tests baseline --from-default-branch reads and writes the default branch there' + NOTHING);
  }
  try {
    gitNoPrompt(root, ['fetch', '--no-prune', 'origin'], undefined, ssh);
  } catch (err) {
    throw new UsageError('fetch from origin failed: ' + String((err as { stderr?: string }).stderr ?? err).trim().split('\n')[0] + NOTHING);
  }
  const ref = gitDefaultRef(root);
  if (ref === undefined) throw new UsageError('no origin/main in this clone - run git fetch origin, then try again' + NOTHING);
  const short = ref.replace('refs/remotes/origin/', '');
  const sha = git(root, ['rev-parse', ref]).trim();
  const text = gitFilesAt(root, sha, [REL])[REL];
  if (text === undefined) {
    throw new UsageError(`${REL} does not exist on ${short}; --from-default-branch only appends to it: the plan stage asks the owner to write it with accord tests baseline` + NOTHING);
  }
  return { sha, short, text, ssh };
}

/** #466 R5-R7, R15, R16, R21: the lists, then the write: in the working tree (flexible) or on a new branch of origin's default branch (strict). */
function fromDefaultBranch(ctx: CommandContext, o: BaselineOptions): number {
  const strict = ctx.snapshot.config?.tests?.baseline === 'strict';
  const file = join(ctx.root, 'accord', 'tests-baseline.txt');
  let tip: Tip | undefined;
  if (strict) tip = readTip(ctx.root);
  else if (!existsSync(file)) {
    throw new UsageError(`${REL} does not exist; --from-default-branch only appends to it: the plan stage asks the owner to write it with accord tests baseline`);
  }
  // R15: flexible lists against the working-tree baseline, as the flexible gate counts it; strict against the default tip's file, so a line the branch added is ignored, as the strict gate ignores it.
  const candidates = untracedTests(tip === undefined ? ctx.snapshot : { ...ctx.snapshot, testsBaseline: parseBaseline(tip.text) }).filter((i) => i !== '');
  const { base, touched } = branchTouched(ctx.root);
  const split = splitUntraced(candidates, new Set(ctx.snapshot.tree), new Set(touched));
  const lines: string[] = [];
  const group = (heading: string, ids: readonly string[]): void => {
    lines.push(`${heading}: ${ids.length}`, ...ids.map((i) => '  ' + i));
  };
  group('came with the default branch, in test files this branch does not change', split.fromDefault);
  group('map to no file of this repository', split.unmapped);
  if (split.unmapped.length > 0) {
    const tests = touched.filter((p) => p.toLowerCase().includes('test'));
    lines.push(`files this branch changes whose path holds "test": ${tests.length === 0 ? 'none' : tests.join(', ')}`);
  }
  group('in test files this branch changes, never appended (trace each with @test: or risk:)', split.own);
  ctx.stdout.write(lines.map((l) => l + '\n').join(''));
  if (o.yes !== true) {
    ctx.stdout.write(
      "nothing written; show the owner these lists, and only on the owner's yes run accord tests baseline --from-default-branch --yes" +
        (split.unmapped.length > 0 ? ', adding --include-unmapped to also append the cases that map to no file once the owner has checked that none is a test this branch added' : '') +
        '\n',
    );
    return 0;
  }
  // Own ids are never written; unmapped ones only with --include-unmapped.
  const ids = [...split.fromDefault, ...(o.includeUnmapped === true ? split.unmapped : [])];
  if (ids.length === 0) {
    ctx.stdout.write('nothing to append\n');
    return 0;
  }
  const plural = `${ids.length} case id${ids.length === 1 ? '' : 's'}`;
  if (tip === undefined) {
    // R7, R16, R21: flexible appends in the working tree under a marker naming the merge base, keeps the file's line ending, and leaves committing to the session as the plain command does.
    const old = readFileSync(file, 'utf8');
    writeFileSync(file, appended(old, base, ids));
    ctx.stdout.write(`appended ${plural} to ${REL} under "# from the default branch at ${base}"; commit the file\n`);
    return 0;
  }
  // R7: strict never writes the ticket branch or the checkout: one commit on origin's default tip, pushed as a new branch (no force), as accord upgrade does. R21: the marker names the tip.
  const root = ctx.root;
  const tip12 = tip.sha.slice(0, 12);
  const branch = 'tests-baseline/' + tip12;
  if (gitNoPrompt(root, ['ls-remote', 'origin', 'refs/heads/' + branch], undefined, tip.ssh).trim() !== '') {
    throw new UsageError(`${branch} already exists on origin - merge or close its pull request, run git fetch origin, then run accord tests baseline --from-default-branch again` + NOTHING);
  }
  const sha = commitOnTip(root, tip.sha, appended(tip.text, tip.sha, ids));
  try {
    gitNoPrompt(root, ['push', 'origin', sha + ':refs/heads/' + branch], undefined, tip.ssh);
  } catch (err) {
    throw new UsageError(
      `the baseline commit ${sha} was made but the push failed: ${String((err as { stderr?: string }).stderr ?? err).trim().split('\n')[0]} - push it with git push origin ${sha}:refs/heads/${branch}`,
    );
  }
  ctx.stdout.write(
    `branch: ${branch}\nbase: ${tip.short}\ntitle: baseline: test cases that came with the default branch\n` +
      `appended ${plural} to ${REL} on ${branch}; open its pull request into ${tip.short} and have the owner merge it, then merge ${tip.short} into this branch: under tests.baseline: strict a baseline line counts at accord gate done only once it is on the merge base\n`,
  );
  return 0;
}

/** R16: `text` plus a line break when it lacks one, the marker for `commit` and the ids, every line ended with the file's own line ending (CRLF when its first line ends in one). */
function appended(text: string, commit: string, ids: readonly string[]): string {
  const eol = /^[^\n]*\r\n/.test(text) ? '\r\n' : '\n';
  const lead = text === '' || text.endsWith('\n') ? '' : eol;
  return text + lead + baselineMarker(commit) + eol + ids.map((i) => i + eol).join('');
}

/** One commit on `tip` that sets accord/tests-baseline.txt to `text`, made as accord upgrade makes its commit: a temporary index, one blob, write-tree, commit-tree. Returns its sha. */
function commitOnTip(root: string, tip: string, text: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'accord-baseline-'));
  try {
    const env = { ...process.env, GIT_INDEX_FILE: join(folder, 'index') };
    gitIn(root, ['read-tree', tip], { env });
    const blobFile = join(folder, 'blob');
    writeFileSync(blobFile, text, 'utf8');
    const blob = gitIn(root, ['hash-object', '-w', '--no-filters', '--stdin-paths'], { input: Buffer.from(blobFile + '\n', 'utf8') }).trim();
    gitIn(root, ['update-index', '--index-info'], { env, input: Buffer.from(`100644 ${blob}\t${REL}\n`, 'utf8') });
    const tree = gitIn(root, ['write-tree'], { env }).trim();
    return gitIn(root, ['commit-tree', tree, '-p', tip], { input: Buffer.from('baseline: test cases that came with the default branch\n', 'utf8') }).trim();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
