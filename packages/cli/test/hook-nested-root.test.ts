// A planning folder that is its own git repository must not cost the session its rules: a shell left standing in it, or in any folder below it, still gets the rules, the anchor of the
// ticket in work and its stage line from the repository around it that holds `accord/`. A repository that has its own `accord/` folder is never passed over for an outer one.
// The off switch, quiet mode and the wake file answer for that same repository, and a typed `off` or `on` that no hook there would read refuses and names the folder where it works.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { subagentContext } from '@accord-dev/accord-core';
import { afterEach, expect, it, vi } from 'vitest';
import pkg from '../package.json' with { type: 'json' };
import { QUIET_LINE } from '../src/commands/hook-early.js';
import { contextAt } from '../src/commands/hook.js';
import { OFF_LINE } from '../src/commands/off.js';
import { readCleanLog } from '../src/load/clean-log.js';
import { checkoutOf } from '../src/load/gitdir.js';
import { cliRuleset } from '../src/load/product.js';
import { spawnLog } from './helpers/git-spawns.js';
import { cleanup, commitAll, gitRun, makeEmptyRepo, makeLaneRepo, run, writeFiles } from './helpers/repo.js';
import { claimWorktree, doneOnRemote, makeClone } from './helpers/worktree.js';
import type { Clone } from './helpers/worktree.js';
import type { CommandContext } from '../src/run.js';
import { CONFIG, LANE_S_BODY, laneTicket } from '../../../test/helpers/lane.js';

vi.mock('node:child_process', async (orig) => (await import('./helpers/git-spawns.js')).wrapChildProcess(await orig<typeof import('node:child_process')>()));

const dirs: string[] = [];
const clones: Clone[] = [];
afterEach(() => {
  spawnLog.on = false;
  spawnLog.calls = [];
  while (clones.length > 0) (clones.pop() as Clone).cleanupAll();
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

/** A lane repository on the branch of its ticket T-1. */
function onTicket(): string {
  const repo = makeLaneRepo();
  dirs.push(repo);
  commitAll(repo);
  gitRun(repo, 'checkout', '-q', '-b', 't/T-1');
  return repo;
}

/** `<repo>/<rel>` made a git repository of its own, with one commit. */
function nest(repo: string, rel = '.planning', files: Record<string, string> = { 'STATE.md': 'state\n' }): string {
  const dir = join(repo, rel);
  writeFiles(dir, files);
  gitRun(dir, 'init', '-q');
  commitAll(dir);
  return dir;
}

const input = (cwd: string, more: Record<string, string> = {}): string => JSON.stringify({ cwd, session_id: 's-1', ...more });
/** One hook run whose session stands in `cwd`: the folder the process runs in and the folder stdin names are the same. */
const hookIn = (event: string, cwd: string, more: Record<string, string> = {}) => run(['hook', event], cwd, {}, input(cwd, more));
const compact = (cwd: string) => hookIn('session-resume', cwd, { source: 'compact' });

/** The nested call answers exactly as the call from the repository's root does. */
async function sameAsFromRoot(repo: string, cwd: string): Promise<void> {
  const atRoot = await compact(repo);
  expect(atRoot.out.startsWith('# accord rules\n')).toBe(true);
  expect(atRoot.out).toContain('# Anchor: T-1');
  expect(atRoot.out).toContain('stage file: ');
  const nested = await compact(cwd);
  expect({ code: nested.code, out: nested.out, err: nested.err }).toEqual({ code: 0, out: atRoot.out, err: atRoot.err });
}

it('risk:regression a compaction in a nested repository keeps the rules, the anchor and the stage line', async () => {
  const repo = onTicket();
  await sameAsFromRoot(repo, nest(repo));
});

it('risk:regression a compaction below the top of a nested repository keeps the rules, the anchor and the stage line', async () => {
  const repo = onTicket();
  const below = join(nest(repo), 'phases', 'x');
  mkdirSync(below, { recursive: true });
  await sameAsFromRoot(repo, below);
});

it('risk:complex-branching an inner repository with its own accord folder is the one a compaction there reads', async () => {
  const repo = onTicket();
  const inner = nest(repo, 'inner', {
    'accord/config.yml': gitRun(repo, 'show', 'HEAD:accord/config.yml'),
    'accord/tickets/T-2.md': laneTicket('T-2'),
  });
  gitRun(inner, 'checkout', '-q', '-b', 't/T-2');
  const r = await compact(inner);
  expect(r.code).toBe(0);
  expect(r.out).toContain('# Anchor: T-2');
  expect(r.out).not.toContain('# Anchor: T-1');
});

/** A story S-1 of epic E-1 in its own linked worktree. */
function story(): { repo: string; wt: string } {
  const epicBody = ['## Intent', 'Group the checkout stories.', '', '## Vetoes', '- No new dependency.', '', '## Decisions', '- D-01 One cart — "one cart per user"', '', '## Corrections', ''].join('\n');
  const epic = laneTicket('E-1', { lane: 'L', body: epicBody }).replace('type: story', 'type: epic');
  const repo = makeLaneRepo({ 'accord/tickets/E-1.md': epic, 'accord/tickets/S-1.md': laneTicket('S-1', { frontmatter: ['parent: "E-1"'] }) });
  dirs.push(repo);
  commitAll(repo);
  const wt = repo + '-s-1';
  dirs.push(wt);
  gitRun(repo, 'worktree', 'add', '-q', '-b', 't/S-1', wt);
  return { repo, wt };
}

/** A git repository with no `accord/` in it or around it. */
function bare(): string {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  writeFiles(repo, { 'a.txt': 'a\n' });
  commitAll(repo);
  return repo;
}

const SUBAGENT_RULES = JSON.stringify({ hookSpecificOutput: { hookEventName: 'SubagentStart', additionalContext: subagentContext(cliRuleset(), undefined) } }) + '\n';

/** The three session events in a folder with no accord repository around it: the rules, exit 0, nothing on stderr. */
async function rulesAlone(cwd: string): Promise<void> {
  const rules = { code: 0, out: cliRuleset() + '\n', err: '' };
  expect(await hookIn('session-start', cwd, { source: 'startup' })).toEqual(rules);
  expect(await compact(cwd)).toEqual(rules);
  expect(await hookIn('subagent-start', cwd, { agent_type: 'accord-scout' })).toEqual({ code: 0, out: SUBAGENT_RULES, err: '' });
}

it('risk:regression a session start in a nested repository prints the rules and the session line of the repository around it', async () => {
  const repo = onTicket();
  const nested = nest(repo);
  const atRoot = await hookIn('session-start', repo, { source: 'startup' });
  expect(atRoot.out).toMatch(/accord: \d+ in progress, \d+ ready to pick up/);
  expect(await hookIn('session-start', nested, { source: 'startup' })).toEqual(atRoot);
});

it('risk:regression a scout in a story worktree with a nested repository inside carries the epic block', async () => {
  const { repo, wt } = story();
  const nested = nest(wt);
  const asked = (cwd: string) => input(cwd, { agent_type: 'accord-scout' });
  const atTop = await run(['hook', 'subagent-start'], wt, {}, asked(wt));
  expect(atTop.out).toContain('## Epic E-1');
  expect(await run(['hook', 'subagent-start'], nested, {}, asked(nested))).toEqual(atTop);
  // launched from the main checkout, the folder stdin names decides
  expect(await run(['hook', 'subagent-start'], repo, {}, asked(nested))).toEqual(atTop);
});

it('risk:regression an executor dispatch from a nested repository is judged against the active ticket around it', async () => {
  const repo = makeLaneRepo({ 'accord/config.yml': CONFIG + 'ui:\n  build: impeccable\n', 'accord/tickets/T-1.md': laneTicket('T-1').replace('ui: false', 'ui: true') });
  dirs.push(repo);
  commitAll(repo);
  gitRun(repo, 'checkout', '-q', '-b', 't/T-1');
  const nested = nest(repo);
  const r = await run(['hook', 'pre-tool-use'], nested, {}, input(nested, { tool_name: 'Agent' }).replace(/}$/, ',"tool_input":{"subagent_type":"accord-executor"}}'));
  expect(r.code).toBe(0);
  expect(r.err).toBe('');
  expect(r.out).toContain('"permissionDecision":"deny"');
  expect(r.out).toContain('T-1 is ui: true and ui.build is set');
});

it('risk:regression a typed continue from a nested repository reads the tickets of the repository around it', async () => {
  const repo = makeLaneRepo({ 'accord/tickets/T-2.md': laneTicket('T-2') });
  dirs.push(repo);
  commitAll(repo);
  const wt = repo + '-t-1';
  dirs.push(wt);
  gitRun(repo, 'worktree', 'add', '-q', '-b', 't/T-1', wt);
  const nested = nest(wt);
  const r = await hookIn('prompt-expansion', nested, { command_name: 'accord', command_args: 'continue T-2' });
  expect(r.code).toBe(0);
  expect(r.err).toBe('');
  expect(r.out).toContain('"decision":"block"');
  expect(r.out).toContain('this session works T-1');
});

it('risk:data-loss a session start in a nested repository cleans the repository around it and nothing of the nested one', async () => {
  const c = makeClone();
  clones.push(c);
  claimWorktree(c, 'ST-9');
  doneOnRemote(c, ['ST-9']);
  const nested = nest(c.root);
  gitRun(nested, 'branch', 'backlog/x');
  const state = () => [gitRun(nested, 'for-each-ref'), gitRun(nested, 'worktree', 'list', '--porcelain')];
  const before = state();
  const r = await hookIn('session-start', nested, { source: 'startup' });
  expect(r.code).toBe(0);
  // the removal is routine, so it is read from the clean log of the repository that was cleaned
  expect(readCleanLog(`${c.root}/.git/accord`).map((l) => l.text).join('\n')).toContain(`removed ${c.sibling('ST-9')}`);
  expect(existsSync(c.sibling('ST-9'))).toBe(false);
  expect(state()).toEqual(before);
  expect(existsSync(join(nested, '.git', 'accord'))).toBe(false);
});

it('risk:data-loss a session start whose folder is in a repository with no accord folder around it cleans nothing there', async () => {
  const repo = onTicket();
  const other = bare();
  gitRun(other, 'branch', 'backlog/x');
  const before = gitRun(other, 'for-each-ref');
  const r = await run(['hook', 'session-start'], repo, {}, input(other, { source: 'startup' }));
  expect(r.code).toBe(0);
  expect(r.out).not.toContain('clean ');
  expect(r.out).not.toContain('tell the owner');
  expect(gitRun(other, 'for-each-ref')).toBe(before);
});

it('risk:regression a repository with no accord folder around it gets the rules and no failure', async () => {
  const repo = bare();
  await rulesAlone(repo);
  const dispatch = await run(['hook', 'pre-tool-use'], repo, {}, input(repo, { tool_name: 'Agent' }).replace(/}$/, ',"tool_input":{"subagent_type":"accord-executor"}}'));
  expect({ code: dispatch.code, out: dispatch.out }).toEqual({ code: 0, out: '{}\n' });
  const typed = await hookIn('prompt-expansion', repo, { command_name: 'accord', command_args: 'continue T-1' });
  expect({ code: typed.code, out: typed.out }).toEqual({ code: 0, out: '{}\n' });
});

it('risk:regression a folder in no git repository gets the rules and no failure', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'accord-cli-'));
  dirs.push(folder);
  await rulesAlone(folder);
});

it('risk:security a typed dashboard in a nested repository still reads its own top level only', async () => {
  const repo = onTicket();
  const r = await run(['dashboard'], nest(repo));
  expect(r.code).toBe(2);
  expect(r.out).toBe('');
  expect(r.err).toContain('no accord/ folder in ');
});

const forward = (p: string): string => p.replace(/\\/g, '/');
const top = (repo: string): string => gitRun(repo, 'rev-parse', '--show-toplevel').trim();
const markerOf = (repo: string): string => join(repo, '.git', 'accord-off');
const startIn = (cwd: string) => hookIn('session-start', cwd, { source: 'startup' });
const SILENT = { code: 0, out: '', err: '' };

/** The refusal of a typed `off` or `on` in a nested repository: one line naming the accord repository around it and the command to run there. */
const refusal = (word: 'off' | 'on', typedIn: string, repo: string): string =>
  `accord ${word}: ${top(typedIn)} is a git repository without accord/, and its hooks follow the accord repository around it, so nothing was changed - run node .claude/accord.mjs ${word} in ${top(repo)}\n`;

/** The source launcher copied to `<repo>/.claude/accord.mjs` and run by node in the folder `cwd`, over a cache of its own whose bundle of the pinned version is the built CLI. */
function launcher(repo: string, cwd: string, argv: string[], stdin = ''): { code: number; out: string; err: string } {
  const source = readFileSync(new URL('../../core/launcher/accord.mjs', import.meta.url), 'utf8');
  writeFiles(repo, { '.claude/accord.mjs': source });
  const cache = mkdtempSync(join(tmpdir(), 'accord-nested-cache-'));
  dirs.push(cache);
  const built = new URL('../dist/cli.js', import.meta.url).href;
  writeFiles(cache, { [`accord/versions/${pkg.version}/node_modules/ACCORD_PACKAGE_NAME/dist/cli.js`]: `import(${JSON.stringify(built)});\n` });
  const r = spawnSync(process.execPath, [join(repo, '.claude', 'accord.mjs'), ...argv], { cwd, input: stdin, encoding: 'utf8', env: { ...process.env, LOCALAPPDATA: cache, XDG_CACHE_HOME: cache } });
  return { code: r.status ?? -1, out: r.stdout, err: r.stderr };
}

/** A lane repository with `hook_mode: quiet`, on its default branch. */
function quietRepo(): string {
  const repo = makeLaneRepo({ 'accord/config.yml': CONFIG + 'hook_mode: quiet\n' });
  dirs.push(repo);
  commitAll(repo);
  return repo;
}

it('risk:regression a switched-off person gets nothing from the hooks or the launcher in a nested repository', async () => {
  const repo = onTicket();
  const nested = nest(repo);
  expect((await startIn(nested)).out.startsWith('# accord rules\n')).toBe(true);
  expect((await run(['off'], repo)).code).toBe(0);
  expect(await startIn(nested)).toEqual(SILENT);
  expect(await compact(nested)).toEqual(SILENT);
  expect(await hookIn('subagent-start', nested, { agent_type: 'accord-scout' })).toEqual(SILENT);
  expect(launcher(repo, nested, [pkg.version, 'hook', 'session-start'], input(nested, { source: 'startup' }))).toEqual(SILENT);
});

it('risk:regression a quiet repository stays quiet for a session in a nested repository and starts no git process', async () => {
  const repo = quietRepo();
  const nested = nest(repo);
  spawnLog.on = true;
  const r = await startIn(nested);
  spawnLog.on = false;
  expect(r).toEqual({ code: 0, out: QUIET_LINE + '\n' + OFF_LINE + '\n', err: '' });
  expect(spawnLog.calls).toEqual([]);
  expect(launcher(repo, nested, [pkg.version, 'hook', 'session-start'], input(nested, { source: 'startup' }))).toEqual(r);
});

it('risk:regression a typed accord from a nested repository wakes the session of the quiet repository around it', async () => {
  const repo = quietRepo();
  const nested = nest(repo);
  const woke = await hookIn('prompt-expansion', nested, { command_name: 'accord', command_args: '' });
  expect(woke.code).toBe(0);
  expect(woke.out).toContain('# accord rules');
  expect(existsSync(join(repo, '.git', 'accord-wake', 's-1'))).toBe(true);
  expect(existsSync(join(nested, '.git', 'accord-wake'))).toBe(false);
  const resumed = await compact(nested);
  expect(resumed.out.startsWith('# accord rules\n')).toBe(true);
  expect(resumed.out).not.toContain(QUIET_LINE);
});

it('risk:complex-branching the file-only lookup finds the same repository as the hooks', () => {
  const plain = bare();
  const inner = nest(plain, 'inner');
  mkdirSync(join(inner, 'sub'));
  expect(checkoutOf(join(inner, 'sub'))).toBe(resolve(inner));
  const repo = onTicket();
  const nested = nest(repo);
  expect(checkoutOf(nest(nested, 'deeper'))).toBe(resolve(repo));
  const inside = join(repo, 'trees', 'two');
  gitRun(repo, 'worktree', 'add', '-q', '-b', 't/T-2', inside);
  mkdirSync(join(inside, 'src'), { recursive: true });
  expect(checkoutOf(join(inside, 'src'))).toBe(resolve(inside));
});

it('risk:complex-branching a compaction two repositories deep reads the accord repository around both', async () => {
  const repo = onTicket();
  await sameAsFromRoot(repo, nest(nest(repo), 'deeper'));
});

it('risk:complex-branching a compaction in a linked worktree inside the main checkout reads that worktree', async () => {
  const repo = makeLaneRepo({ 'accord/tickets/T-2.md': laneTicket('T-2') });
  dirs.push(repo);
  commitAll(repo);
  const inside = join(repo, 'trees', 'two');
  gitRun(repo, 'worktree', 'add', '-q', '-b', 't/T-2', inside);
  const r = await compact(inside);
  expect(r.out).toContain('# Anchor: T-2');
});

it('risk:regression a typed off in a nested repository refuses and names the folder where it works', async () => {
  const repo = onTicket();
  const nested = nest(repo);
  const below = join(nested, 'phases', 'x');
  mkdirSync(below, { recursive: true });
  for (const folder of [nested, below]) {
    const expected = { code: 2, out: '', err: refusal('off', nested, repo) };
    expect(await run(['off'], folder)).toEqual(expected);
    expect(launcher(repo, folder, ['off'])).toEqual(expected);
  }
  expect(refusal('off', nested, repo)).toContain(forward(top(repo)));
  expect(existsSync(markerOf(repo))).toBe(false);
  expect(existsSync(markerOf(nested))).toBe(false);
  expect((await startIn(nested)).out.startsWith('# accord rules\n')).toBe(true);
  // the named command in the named folder switches off what the nested folder reads
  expect((await run(['off'], top(repo))).code).toBe(0);
  expect(await startIn(nested)).toEqual(SILENT);
});

it('risk:regression a typed on in a nested repository refuses and leaves the marker as it is', async () => {
  const repo = onTicket();
  const nested = nest(repo);
  expect((await run(['off'], repo)).code).toBe(0);
  const marker = readFileSync(markerOf(repo));
  expect(await run(['on'], nested)).toEqual({ code: 2, out: '', err: refusal('on', nested, repo) });
  expect(readFileSync(markerOf(repo))).toEqual(marker);
});

it('risk:regression off typed in a plain subfolder or in a nested repository with its own accord folder writes that clone marker', async () => {
  const repo = onTicket();
  mkdirSync(join(repo, 'packages'));
  expect((await run(['off'], join(repo, 'packages'))).code).toBe(0);
  expect(existsSync(markerOf(repo))).toBe(true);
  expect((await run(['on'], repo)).code).toBe(0);

  const inner = nest(repo, 'inner', { 'accord/config.yml': CONFIG, 'accord/tickets/T-2.md': laneTicket('T-2') });
  expect((await run(['off'], inner)).code).toBe(0);
  expect(existsSync(markerOf(inner))).toBe(true);
  expect(existsSync(markerOf(repo))).toBe(false);
  expect(await startIn(inner)).toEqual(SILENT);
});

it('risk:regression off and on work as before where the hooks read the marker they write', async () => {
  const clone = bare();
  expect((await run(['off'], clone)).code).toBe(0);
  expect(existsSync(markerOf(clone))).toBe(true);
  expect((await run(['on'], clone)).code).toBe(0);
  expect(existsSync(markerOf(clone))).toBe(false);

  const repo = onTicket();
  const inside = join(repo, 'trees', 'bare');
  gitRun(repo, 'worktree', 'add', '-q', '-b', 'notes', inside);
  gitRun(inside, 'rm', '-r', '-q', 'accord');
  commitAll(inside);
  expect((await run(['off'], inside)).code).toBe(0);
  expect(existsSync(markerOf(repo))).toBe(true);
  expect(await startIn(inside)).toEqual(SILENT);
  expect((await run(['on'], inside)).code).toBe(0);
  expect(existsSync(markerOf(repo))).toBe(false);
});

/** `.worktrees/rel`: a worktree of the same clone, inside it, on a branch cut before accord was there and merged into main through a second parent. */
function nestedOld(c: Clone): string {
  c.git('switch', '-q', '-c', 'release/0.1', 'main');
  c.git('rm', '-r', '-q', 'accord');
  writeFiles(c.root, { 'src/keep.txt': 'keep\n' });
  c.git('add', '-A');
  c.git('commit', '-q', '-m', 'before accord');
  c.git('switch', '-q', 'main');
  c.git('merge', '-q', '-s', 'ours', '--no-ff', '-m', 'merge release/0.1', 'release/0.1');
  c.git('push', '-q', 'origin', 'main', 'release/0.1');
  const rel = `${c.root}/.worktrees/rel`;
  c.git('worktree', 'add', '-q', rel, 'release/0.1');
  return rel;
}

it.each(['', '/src'])('risk:data-loss a session standing in a nested worktree without accord/%s keeps that worktree and its branch', async (below) => {
  const c = makeClone();
  clones.push(c);
  const rel = nestedOld(c);
  const r = await hookIn('session-start', rel + below, { source: 'startup' });
  expect(r.code).toBe(0);
  expect(r.out).toContain(`kept ${rel}: this session's worktree`);
  expect(existsSync(`${rel}/src/keep.txt`)).toBe(true);
  expect(c.git('worktree', 'list', '--porcelain')).toContain(`worktree ${rel}\n`);
  expect(c.git('rev-parse', '--verify', 'refs/heads/release/0.1').trim()).not.toBe('');
}, 120_000);

it('risk:data-loss a session standing in a folder git forgot, inside the main checkout, keeps that folder', async () => {
  const c = makeClone();
  clones.push(c);
  doneOnRemote(c, ['ST-9']);
  const left = `${c.root}/.worktrees/left`;
  mkdirSync(`${left}/empty`, { recursive: true });
  mkdirSync(`${c.root}/.git/accord`, { recursive: true });
  writeFileSync(`${c.root}/.git/accord/worktrees`, `ST-9\t${left}\n`);
  const r = await hookIn('session-start', left, { source: 'startup' });
  expect(r.code).toBe(0);
  expect(r.out).toContain(`kept ${left}: this session's worktree`);
  expect(existsSync(`${left}/empty`)).toBe(true);
}, 120_000);

it.each(['session-start', 'subagent-start'])('risk:complex-branching a %s hook ends when GIT_DIR and GIT_WORK_TREE make git give one top level from every folder', (event) => {
  const repo = bare();
  // a real process: the walk is synchronous, so one that never ends cannot be stopped from inside the test
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('../dist/cli.js', import.meta.url)), 'hook', event], {
    cwd: repo,
    input: input(repo, { source: 'startup', agent_type: 'accord-scout' }),
    env: { ...process.env, GIT_DIR: join(repo, '.git'), GIT_WORK_TREE: repo },
    encoding: 'utf8',
    timeout: 60_000,
  });
  expect({ signal: r.signal, status: r.status, out: r.stdout }).toEqual({ signal: null, status: 0, out: event === 'subagent-start' ? SUBAGENT_RULES : cliRuleset() + '\n' });
}, 90_000);

const MAIN_TITLE = 'Invoices in the main checkout';
const WORKTREE_TITLE = 'Reports in the worktree';

/**
 * The main checkout on the branch of its ticket T-2, and T-1's linked worktree. There T-1 has another title and another lane than the copy the main checkout holds, so its anchor and its
 * stage line are its own.
 */
function twoCheckouts(): { repo: string; wt: string } {
  const repo = makeLaneRepo({ 'accord/tickets/T-2.md': laneTicket('T-2').replace('title: "Export"', 'title: "' + MAIN_TITLE + '"') });
  dirs.push(repo);
  commitAll(repo);
  const wt = repo + '-t-1';
  dirs.push(wt);
  gitRun(repo, 'worktree', 'add', '-q', '-b', 't/T-1', wt);
  gitRun(repo, 'checkout', '-q', '-b', 't/T-2');
  writeFiles(wt, { 'accord/tickets/T-1.md': laneTicket('T-1', { lane: 'S', body: LANE_S_BODY }).replace('title: "Export"', 'title: "' + WORKTREE_TITLE + '"') });
  return { repo, wt };
}

/** A hook whose process stands in `process` while stdin names `named`. */
const hookFrom = (processDir: string, event: string, named: string, more: Record<string, string>) => run(['hook', event], processDir, {}, input(named, more));
/** An answer from its anchor on: the anchor and the stage line. */
const fromAnchor = (text: string): string => text.slice(text.indexOf('# Anchor: '));
/** The session line, which gives counts and names no ticket. An anchor takes its place. */
const SESSION_LINE = /^accord: \d+ in progress, \d+ ready to pick up · type \/accord$/m;

/** The answer holds the worktree's ticket, and neither the id nor the title of the main checkout's one. */
function onlyTheWorktree(text: string): void {
  expect(text).toContain('# Anchor: T-1');
  expect(text).toContain(WORKTREE_TITLE);
  expect(text).toContain('stage file: ');
  expect(text).not.toContain('T-2');
  expect(text).not.toContain(MAIN_TITLE);
}

it('risk:regression a compaction whose input names a linked worktree prints that worktree\'s anchor and stage line, though the process stands in the main checkout', async () => {
  const { repo, wt } = twoCheckouts();
  const there = await compact(wt);
  const r = await hookFrom(repo, 'session-resume', wt, { source: 'compact' });
  expect({ code: r.code, err: r.err }).toEqual({ code: 0, err: '' });
  onlyTheWorktree(r.out);
  // the anchor stands in place of the session line, so nothing of the main checkout's tickets is left in the answer
  expect(r.out).not.toMatch(SESSION_LINE);
  expect(fromAnchor(r.out)).toBe(fromAnchor(there.out));
});

it('risk:regression a waking prompt whose input names a linked worktree prints that worktree\'s anchor and stage line', async () => {
  const { repo, wt } = twoCheckouts();
  // a session on a ticket branch is never quiet, so a prompt wakes a worktree for a person who switched accord off
  expect((await run(['off'], repo)).code).toBe(0);
  const wake = async (from: string, session: string): Promise<{ code: number; text: string }> => {
    const r = await hookFrom(from, 'prompt-expansion', wt, { session_id: session, command_name: 'accord', command_args: '' });
    return { code: r.code, text: (JSON.parse(r.out) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext };
  };
  const there = await wake(wt, 's-there');
  const r = await wake(repo, 's-main');
  expect(r.code).toBe(0);
  onlyTheWorktree(r.text);
  expect(fromAnchor(r.text)).toBe(fromAnchor(there.text));
});

it('risk:regression a compaction from the main checkout whose input names a nested repository reads the repository around it', async () => {
  const repo = onTicket();
  const nested = nest(repo);
  expect(await hookFrom(repo, 'session-resume', nested, { source: 'compact' })).toEqual(await compact(repo));
});

it('risk:regression a compaction whose input names a folder that cannot be loaded gives the session line, one stderr line and exit 0', async () => {
  const repo = onTicket();
  const r = await hookFrom(repo, 'session-resume', bare(), { source: 'compact' });
  expect(r.code).toBe(0);
  expect(r.out).toMatch(SESSION_LINE);
  expect(r.out).not.toContain('# Anchor');
  expect(r.err.split('\n').filter((l) => l !== '')).toHaveLength(1);
});

it('risk:complex-branching the checkout the launch loaded is not loaded again', () => {
  const ctx = { root: 'C:/no-such-folder', snapshot: {} } as unknown as CommandContext;
  expect(contextAt(ctx, ctx.root, true)).toBe(ctx);
});
