// The Linear or Jira key of a ticket in its pull request title and its claim branch name (D-02, D-11, D-16). Real git in tmp sandboxes; `accord pr` and `accord status` never call `gh`.
import { afterEach, expect, it } from 'vitest';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';
import { cleanup, commitAll, gitRun, makeLaneRepo, run } from './helpers/repo.js';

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
