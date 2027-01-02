// Sandbox git repositories for every CLI command test in Phase 5.
//
// The guard is copied verbatim from packages/cli/test/load.test.ts: `execFileSync` defaults to
// `process.cwd()`, which under vitest is the accord repository root, so a single omitted `cwd` would
// run git against the author's working tree inside a green test run. It throws rather than expects, so
// it fires outside a test body too.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { runCli } from '../../src/run.js';
import { setFrontmatterKey } from '@accord-dev/accord-core';
import { CONFIG, junit, laneTicket, PLAN, REPORT } from '../../../../test/helpers/lane.js';

const fixtures = fileURLToPath(new URL('../../../core/test/fixtures/', import.meta.url));

function gitIn(tmp: string, env?: NodeJS.ProcessEnv) {
  // `.native`, not plain `realpathSync`: the plain form leaves a Windows 8.3 short component in place,
  // so `C:\Users\RUNNER~1\...` and `C:\Users\runneradmin\...` compare unequal for one directory. The
  // sibling guard in test/load.test.ts carries the full account.
  const root = realpathSync.native(tmp);
  if (!root.startsWith(realpathSync.native(tmpdir())) || root === realpathSync.native(process.cwd())) {
    throw new Error('refusing to run git outside a temporary sandbox: ' + tmp);
  }
  return (...args: string[]) =>
    execFileSync('git', args, {
      cwd: tmp,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      ...(env === undefined ? {} : { env: { ...process.env, ...env } }),
    });
}

/** A throwaway git repository holding one core fixture; nothing is staged, so ls-files sees it via --others. */
export function makeRepo(fixture = 'valid-build'): string {
  const tmp = mkdtempSync(join(tmpdir(), 'accord-cli-'));
  cpSync(join(fixtures, fixture), tmp, { recursive: true });
  gitIn(tmp)('init', '-q');
  return tmp;
}

/** A copy of a template repository that has no remote (rule 5 excludes it from the origin check). */
export function copyRepo(tpl: string): string {
  const tmp = mkdtempSync(join(tmpdir(), 'accord-cli-'));
  cpSync(tpl, tmp, { recursive: true });
  return tmp;
}

/**
 * A throwaway git repository with nothing in it — no `accord/` folder, no fixture. `accord init` is the one
 * command whose starting state is precisely this, and `makeRepo` always copies a fixture that already
 * carries the folder `init` exists to create.
 *
 * A separate function rather than `makeRepo(fixture?)`: a caller that forgot the argument would then
 * silently get an empty repository, and every other command's test reads a fixture it never named.
 */
export function makeEmptyRepo(): string {
  const tmp = mkdtempSync(join(tmpdir(), 'accord-cli-'));
  gitIn(tmp)('init', '-q');
  return tmp;
}

/**
 * Commit everything in the sandbox and return the HEAD sha. Needed by the Done gate, whose rules read
 * `git.commit` (D-78): without a commit every `gate done` fails on `gate.commit-missing`, so the pass
 * verdict would be unreachable from the CLI. Identity and signing are supplied per invocation so the
 * host's global git config cannot change the result; the `gitIn` guard still applies.
 */
export function commitAll(repo: string, message = 'fixture'): string {
  return commitAllAt(repo, undefined, message);
}

/** `commitAll` with author and committer date set to `when`, so a test can age a commit. */
export function commitAllAt(repo: string, when?: Date, message = 'fixture'): string {
  const stamp = when === undefined ? undefined : `@${Math.floor(when.getTime() / 1000)} +0000`;
  const git = gitIn(repo, stamp === undefined ? undefined : { GIT_COMMITTER_DATE: stamp, GIT_AUTHOR_DATE: stamp });
  git('add', '-A');
  git(
    '-c', 'user.email=fixture@example.invalid',
    '-c', 'user.name=fixture',
    '-c', 'commit.gpgsign=false',
    // --allow-empty: at the running release a claim commit holds the working pin, so a fixture that commits nothing after it still gets its commit
    'commit', '-q', '--allow-empty', '--no-verify', '-m', message,
  );
  return git('rev-parse', 'HEAD').trim();
}

/** git object files are read-only on Windows; retries let rmSync win the race with the index writer. */
export function cleanup(dir: string): void {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}

/**
 * Drive the whole CLI in-process with PassThrough streams and an explicit cwd (STACK Decision 7); no
 * test body ever reads `process.cwd()`. The streams stay paused, so `read()` returns everything
 * written synchronously during the call and the assertions need no stream event.
 */
export async function run(
  argv: string[],
  cwd: string,
  env: NodeJS.ProcessEnv = {},
  stdin?: string,
): Promise<{ code: number; out: string; err: string }> {
  // H8: a copy with an unset or wrong path must never run accord (clean, drop) in a real checkout. The
  // folder may not exist yet, so the check is made on its nearest existing ancestor, as `gitIn` does.
  let existing = resolve(cwd);
  while (!existsSync(existing) && dirname(existing) !== existing) existing = dirname(existing);
  const root = realpathSync.native(existing);
  if (!root.startsWith(realpathSync.native(tmpdir())) || root === realpathSync.native(process.cwd())) {
    throw new Error('refusing to run accord outside a temporary sandbox: ' + cwd);
  }
  // one read() returns no more than a stream's buffer holds, so the buffer is made to hold any output of a command
  const stdout = new PassThrough({ highWaterMark: 64 * 1024 * 1024 });
  const stderr = new PassThrough({ highWaterMark: 64 * 1024 * 1024 });
  const code = await runCli(argv, { cwd, stdout, stderr, env, ...(stdin === undefined ? {} : { stdin }) });
  return { code, out: String(stdout.read() ?? ''), err: String(stderr.read() ?? '') };
}

/** Run git in a sandbox; the same guard as every other spawn in this file. */
/**
 * The person's `accord trust` in `cwd` (round 4 WR-04): `accord trust` shows each script with a digest, then `accord trust <kind>@<digest>` allows the kinds
 * named with the digest the preview printed. A kind the preview does not show is passed bare, so the refusal is what the test sees.
 */
export async function trustAllow(cwd: string, kinds: readonly string[], env: NodeJS.ProcessEnv = {}): Promise<{ code: number; out: string; err: string }> {
  const preview = await run(['trust'], cwd, env);
  const named = kinds.map((k) => {
    const m = new RegExp(`^${k.replace('.', '\\.')} ".*\\(digest ([0-9a-f]{16})\\)$`, 'm').exec(preview.out);
    return m === null ? k : `${k}@${m[1]}`;
  });
  return run(['trust', ...named], cwd, env);
}

export function gitRun(repo: string, ...args: string[]): string {
  return gitIn(repo)(...args);
}

/**
 * `-c` flags for a commit made by `commitMsg` or `mergeMsg`: signing is always off, and a fixture identity is
 * supplied only for the half the repository does not already have. A caller that set its own `user.email` or
 * `user.name` (or exports GIT_AUTHOR_* / GIT_COMMITTER_*, which beat `-c`) keeps exactly that author, so the
 * dashboard's "yours", the HEAD-author reads and the goldens see what the test chose. A host with no global
 * identity, such as a CI runner, would otherwise refuse the commit during setup.
 */
function commitFlags(dir: string): string[] {
  const has = (key: string): boolean => {
    try {
      return gitRun(dir, 'config', '--get', key).trim() !== '';
    } catch {
      return false; // exit 1: the key is unset
    }
  };
  return [
    '-c', 'commit.gpgsign=false',
    ...(has('user.email') ? [] : ['-c', 'user.email=fixture@example.invalid']),
    ...(has('user.name') ? [] : ['-c', 'user.name=fixture']),
  ];
}

/**
 * Commit everything with `-F <file> --cleanup=verbatim` (conventions.md), never `-m`; returns the new HEAD sha. `when` sets the author and
 * committer date, so a test can age a commit. `empty` commits with no change, as a claim commit does.
 */
export function commitMsg(dir: string, text: string, when?: Date, empty = false): string {
  const folder = mkdtempSync(join(tmpdir(), 'accord-msg-'));
  try {
    const file = join(folder, 'msg.txt');
    writeFileSync(file, text + '\n');
    gitRun(dir, 'add', '-A');
    const stamp = when === undefined ? undefined : `@${Math.floor(when.getTime() / 1000)} +0000`;
    gitIn(dir, stamp === undefined ? undefined : { GIT_COMMITTER_DATE: stamp, GIT_AUTHOR_DATE: stamp })(
      ...commitFlags(dir), 'commit', '-q', ...(empty ? ['--allow-empty'] : []), '-F', file, '--cleanup=verbatim',
    );
    return gitRun(dir, 'rev-parse', 'HEAD').trim();
  } finally {
    cleanup(folder);
  }
}

/** Merge `ref` with `--no-ff` using `-F <file> --cleanup=verbatim`, never `-m`; returns the new HEAD sha. */
export function mergeMsg(dir: string, ref: string, text: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'accord-msg-'));
  try {
    const file = join(folder, 'msg.txt');
    writeFileSync(file, text + '\n');
    gitRun(dir, ...commitFlags(dir), 'merge', '-q', '--no-ff', '-F', file, '--cleanup=verbatim', ref);
    return gitRun(dir, 'rev-parse', 'HEAD').trim();
  } finally {
    cleanup(folder);
  }
}

/** Write repo-relative posix paths into the sandbox, creating folders. */
export function writeFiles(repo: string, files: Record<string, string>): void {
  for (const [rel, text] of Object.entries(files)) {
    const abs = join(repo, ...rel.split('/'));
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text);
  }
}

/** A sandbox holding one unapproved lane ticket T-1, its two-task plan, and a green report. */
export function makeLaneRepo(extra: Record<string, string> = {}): string {
  const repo = makeEmptyRepo();
  writeFiles(repo, {
    'accord/config.yml': CONFIG,
    'accord/tickets/T-1.md': laneTicket('T-1'),
    'accord/tickets/T-1/plan.md': PLAN,
    'src/export.ts': 'export const write = 1;\n', // the file the plan's tasks name, so it exists at baseline
    [REPORT]: junit({ 'export#writes-csv': 'passed', 'export#escapes-commas': 'passed' }),
    ...extra,
  });
  seedScoutReports(repo, extra);
  return repo;
}

/**
 * `repo` as a ticket claimed under accord `pin`: a `claim: <id>` commit whose config pins `pin`, then the config as it was. A test about the rules or the brief of an older release uses it
 * to keep them (the claim pin, not the working-tree pin, decides: plan 02-10 pattern); the working tree keeps its own config, uncommitted.
 */
export function claimedUnder(repo: string, pin: string, id = 'T-1'): void {
  const file = join(repo, 'accord', 'config.yml');
  const head = readFileSync(file, 'utf8');
  writeFiles(repo, { 'accord/config.yml': head.replace(/accord: "[^"]*"/, `accord: "${pin}"`) });
  commitMsg(repo, `claim: ${id}`, undefined, true); // allow-empty: at the running release the claim pin equals the working pin, so the config does not change
  writeFiles(repo, { 'accord/config.yml': head });
}

/**
 * `makeLaneRepo` claimed under `pin` (0.23.2, the last release before Phase 10's rules): a test about the plan, task, review or hook rules that 0.24.0 changed for a ticket claimed at or after it
 * (the red-first plan task and its proof, the review budget of three, the judge before a review fix, the one critique round) keeps the ticket on the older rules here. The claim sits on the default
 * branch, so its merge base is itself and the pin it holds is the ticket's claim pin.
 */
export function makeLegacyLaneRepo(extra: Record<string, string> = {}, pin = '0.23.2'): string {
  const repo = makeLaneRepo(extra);
  claimedUnder(repo, pin);
  return repo;
}

/** ST-LN-81: a lane M ticket the sandbox holds gets a skipped scout report, so its approve reaches the code under test. */
function seedScoutReports(repo: string, extra: Record<string, string>): void {
  const seeded: Record<string, string> = {};
  for (const [key, text] of Object.entries({ 'accord/tickets/T-1.md': laneTicket('T-1'), ...extra })) {
    const m = /^accord\/tickets\/([^/]+)\.md$/.exec(key);
    if (m === null || !/^lane: M\s*$/m.test(text)) continue;
    const report = 'accord/tickets/' + m[1] + '/scout.md';
    if (!(report in extra)) seeded[report] = 'skipped: seeded by the test helper\n';
  }
  writeFiles(repo, seeded);
}

/** A PNG signature followed by a NUL and 0xFF: bytes that are not valid UTF-8, so a move that decodes or re-encodes the file changes its blob. */
export const BINARY_SHOT = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]);

/** A finished lane M ticket `id`: its plan, ledger and review records, a verification.md and a binary evidence file under its folder, so its records read done and `accord archive` has a folder to move. */
export function writeDoneFolder(repo: string, id: string, doneText: (id: string) => string, extra: { parent?: string } = {}): void {
  const text = extra.parent === undefined ? doneText(id) : setFrontmatterKey(doneText(id), 'parent', extra.parent);
  writeFiles(repo, {
    [`accord/tickets/${id}.md`]: text,
    [`accord/tickets/${id}/plan.md`]: PLAN,
    [`accord/tickets/${id}/ledger.md`]: '## Tasks\n- task 1 done abc1234\n- task 2 done abc1234\n',
    [`accord/tickets/${id}/review.md`]: 'verdict: converged\n',
    [`accord/tickets/${id}/verification.md`]: `# Verification ${id}\n`,
  });
  const shot = join(repo, 'accord', 'tickets', id, 'evidence', 'shot.png');
  mkdirSync(dirname(shot), { recursive: true });
  writeFileSync(shot, BINARY_SHOT);
}

/**
 * The tickets `accord archive` is run against, written (not committed) into `repo`: the done lane M ticket A-1 with its folder and a binary evidence file, a legacy `status: archived` ticket L-1,
 * an epic E-1 with `status: closed` and two done children E-2 and E-3 under it, and an open child E-4. It takes a path and a function, not a clone, so this file imports nothing from worktree.ts:
 * the caller passes `(id) => doneTicket(id, v)`, the text of a ticket as verify leaves it.
 */
export function archiveFixture(repo: string, doneText: (id: string) => string): void {
  writeDoneFolder(repo, 'A-1', doneText);
  writeDoneFolder(repo, 'E-2', doneText, { parent: 'E-1' });
  writeDoneFolder(repo, 'E-3', doneText, { parent: 'E-1' });
  writeFiles(repo, {
    'accord/tickets/L-1.md': laneTicket('L-1', { frontmatter: ['status: archived'] }),
    'accord/tickets/E-1.md': laneTicket('E-1', { lane: '', frontmatter: ['status: closed'] }).replace('type: story', 'type: epic'),
    'accord/tickets/E-4.md': laneTicket('E-4', { frontmatter: ['parent: "E-1"'] }),
  });
}

