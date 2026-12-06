// The Linear or Jira key of a ticket in its pull request title and its claim branch name (D-02, D-11, D-16). Real git in tmp sandboxes; `accord pr` and `accord status` never call `gh`.
import { afterEach, expect, it, vi } from 'vitest';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';
import { cleanup, commitAll, commitMsg, gitRun, makeLaneRepo, run, writeFiles } from './helpers/repo.js';
import { copy, has, pushMain, useSandboxes } from './helpers/worktree.js';

vi.mock('../src/load/proc.js', async (orig) => {
  const real = await orig<typeof import('../src/load/proc.js')>();
  return { ...real, processTable: vi.fn(real.processTable) };
});
vi.mock('../src/commands/fetch-limit.js', async (orig) => {
  const real = await orig<typeof import('../src/commands/fetch-limit.js')>();
  return { ...real, fetchLimitMs: vi.fn(real.fetchLimitMs) };
});

useSandboxes([{}]);

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const LINEAR_CONFIG = CONFIG.replace('  adapter: none', '  adapter: linear');
const JIRA_CONFIG = CONFIG.replace('  adapter: none', '  adapter: jira\n  url: https://example.atlassian.net');

/** A sandbox with T-1 holding `frontmatter`, `origin/main` at its fixture commit. */
function sandbox(frontmatter: string[], config = LINEAR_CONFIG, extra: Record<string, string> = {}): string {
  const repo = makeLaneRepo({ 'accord/config.yml': config, 'accord/tickets/T-1.md': laneTicket('T-1', { frontmatter }), ...extra });
  dirs.push(repo);
  gitRun(repo, 'update-ref', 'refs/remotes/origin/main', commitAll(repo));
  return repo;
}

const titleOf = (out: string): string => /^title: (.*)$/m.exec(out)?.[1] ?? '';

it('risk:regression accord pr of a Linear ticket outside tracker mode titles the pull request with its key (D-02, D-11)', async () => {
  const repo = sandbox(['tracker: { linear: "ENG-123" }']);
  const r = await run(['pr', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(titleOf(r.out)).toBe('T-1: Export [ENG-123]');
}, 120_000);

it('risk:regression a Jira ticket gets its key and a ticket with no key, or a key of another adapter, keeps its title (D-02)', async () => {
  const jira = await run(['pr', 'T-1'], sandbox(['tracker: { jira: "abc-1" }'], JIRA_CONFIG));
  expect(titleOf(jira.out), jira.err).toBe('T-1: Export');
  const ok = await run(['pr', 'T-1'], sandbox(['tracker: { jira: "ABC-1" }'], JIRA_CONFIG));
  expect(titleOf(ok.out), ok.err).toBe('T-1: Export [ABC-1]');
  const other = await run(['pr', 'T-1'], sandbox(['tracker: { jira: "ABC-1" }']));
  expect(titleOf(other.out), other.err).toBe('T-1: Export');
  const none = await run(['pr', 'T-1'], sandbox([]));
  expect(titleOf(none.out), none.err).toBe('T-1: Export');
}, 120_000);

it('risk:security a hostile tracker value reaches no pull request title (T-13-11)', async () => {
  const r = await run(['pr', 'T-1'], sandbox(['tracker: { linear: "ENG-123 $(id)" }']));
  expect(r.code, r.out + r.err).toBe(0);
  expect(titleOf(r.out)).toBe('T-1: Export');
}, 120_000);

const TYPED = 'branch: "{type}/{id}-{slug}"\n';
type Row = { id: string; branch?: string; claimedBy?: string };

it('risk:regression accord status shows the key in the branch of an unclaimed Linear ticket under a {slug} template, and not under t/{id} (D-02, D-16)', async () => {
  const typed = sandbox(['change: feat', 'tracker: { linear: "ENG-123" }'], LINEAR_CONFIG + TYPED);
  const r = await run(['status', '--json'], typed);
  expect(r.code, r.err).toBe(0);
  expect((JSON.parse(r.out) as Row[]).find((x) => x.id === 'T-1')?.branch).toBe('feat/T-1-ENG-123-export');

  const plain = sandbox(['change: feat', 'tracker: { linear: "ENG-123" }']);
  const p = await run(['status', '--json'], plain);
  expect(p.code, p.err).toBe(0);
  expect((JSON.parse(p.out) as Row[]).find((x) => x.id === 'T-1')?.branch).toBe('t/T-1');
}, 120_000);

it('risk:regression accord worktree open names the claim branch with the key, and status finds the claim again by that name (D-02, T-13-12)', async () => {
  const c = copy();
  writeFiles(c.root, { 'accord/config.yml': LINEAR_CONFIG + TYPED });
  commitMsg(c.root, 'adopt the Linear adapter and the typed branch');
  c.git('push', '-q', 'origin', 'main');
  pushMain(c, 'accord/tickets/ST-9.md', laneTicket('ST-9', { frontmatter: ['change: fix', 'tracker: { linear: "ENG-123" }'] }));
  const r = await run(['worktree', 'open', 'ST-9'], c.root);
  expect(r.code, r.err).toBe(0);
  expect(has(c.root, 'refs/heads/fix/ST-9-ENG-123-export')).toBe(true);
  const s = await run(['status', '--json'], c.root);
  expect(s.code, s.err).toBe(0);
  const row = (JSON.parse(s.out) as Row[]).find((x) => x.id === 'ST-9');
  expect(row?.branch).toBe('fix/ST-9-ENG-123-export');
  expect(row?.claimedBy).toBe('fixture@example.invalid');
}, 120_000);
