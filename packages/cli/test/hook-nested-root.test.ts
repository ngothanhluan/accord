// A planning folder that is its own git repository must not cost the session its rules: a shell left standing in it, or in any folder below it, still gets the rules, the anchor of the
// ticket in work and its stage line from the repository around it that holds `accord/`. A repository that has its own `accord/` folder is never passed over for an outer one.
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { subagentContext } from '@accord-dev/accord-core';
import { afterEach, expect, it } from 'vitest';
import { cliRuleset } from '../src/load/product.js';
import { cleanup, commitAll, gitRun, makeEmptyRepo, makeLaneRepo, run, writeFiles } from './helpers/repo.js';
import { claimWorktree, doneOnRemote, makeClone } from './helpers/worktree.js';
import type { Clone } from './helpers/worktree.js';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';

const dirs: string[] = [];
const clones: Clone[] = [];
afterEach(() => {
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
  expect(r.out).toContain(`removed ${c.sibling('ST-9')}`);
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
