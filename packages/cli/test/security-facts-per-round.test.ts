// A git failure in one recorded round's package is that round's `error` in the security fact, not the whole ticket's: the lens refusal of another round keeps the pair its own package prints, and the failed
// round is refused by the security rule. A getter that cannot render the copies is still the host's failure, an error fact for the whole ticket (security-gate.test.ts).
import { afterEach, expect, it, vi } from 'vitest';
import { loadSnapshot } from '@accord-dev/accord-core';
import type { RepoSnapshot } from '@accord-dev/accord-core';
import { withClaimPins } from '../src/load/claim-facts.js';
import { loadFromFs } from '../src/load/fs.js';
import { withSecurityFacts } from '../src/load/security-facts.js';
import { LANE_S_BODY, PLAN, laneTicket, pinned } from '../../../test/helpers/lane.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

const failing = vi.hoisted(() => ({ head: '' }));
vi.mock('../src/load/package-diff.js', async (orig) => {
  const real = await orig<typeof import('../src/load/package-diff.js')>();
  return {
    ...real,
    packageDiff: (root: string, opts: Parameters<typeof real.packageDiff>[1]) => {
      if (failing.head !== '' && opts.head === failing.head) throw new Error('git cannot show a merge\'s own changes');
      return real.packageDiff(root, opts);
    },
  };
});
vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.34.0' } };
});

const REVIEW = 'accord/tickets/T-1/review.md';
const dirs: string[] = [];
afterEach(() => {
  failing.head = '';
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

it('risk:fail-open a round whose package git cannot read is that round\'s error alone; the other round keeps its triggers', () => {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  writeFiles(repo, { 'accord/config.yml': pinned('0.34.0'), 'accord/tickets/T-1.md': laneTicket('T-1'), 'src/a.ts': 'export const a = 0;\n' });
  const base = commitMsg(repo, 'base');
  gitRun(repo, 'branch', '-M', 'main');
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  commitMsg(repo, 'claim: T-1', undefined, true);
  writeFiles(repo, { 'accord/tickets/T-1/plan.md': PLAN.replace('abc1234', base), 'src/a.ts': 'export const a = 1;\n' });
  const one = commitMsg(repo, 'code one');
  writeFiles(repo, { 'src/a.ts': 'export const a = 2;\n' });
  const two = commitMsg(repo, 'code two');
  writeFiles(repo, { [REVIEW]: `Round record: 2\n\n## Round 1 head ${one}\n\nNo findings\n\n## Round 2 head ${two}\n\nNo findings\n` });
  commitMsg(repo, 'rounds');
  const s: RepoSnapshot = withClaimPins(repo, loadSnapshot(loadFromFs(repo)), 'T-1');

  const whole = withSecurityFacts(repo, s, 'T-1', () => []).securityFacts?.['T-1'];
  expect(whole).toEqual({ rounds: [{ head: one, triggers: [] }, { head: two, triggers: [] }] });

  failing.head = two;
  const broken = withSecurityFacts(repo, s, 'T-1', () => []).securityFacts?.['T-1'];
  expect(broken).toEqual({ rounds: [{ head: one, triggers: [] }, { head: two, triggers: [], error: expect.stringContaining('git failed reading the package of review round 2') }] });
});

const NO_DEFAULT = 'no default branch: none of origin/HEAD, origin/main, origin/master, main or master resolves';
const stagesOff = (...stages: ('plan' | 'review')[]): string => (stages.length === 0 ? '' : 'strictness:\n  stages:\n    M:\n' + stages.map((s) => `      ${s}: "off"\n`).join(''));

/** A claimed ticket with one code commit and one recorded round but no plan, in a repository whose default branch has a name accord does not look for. */
function unbased(off: string, lane: 'M' | 'S' = 'M'): string {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  const ticket = lane === 'S' ? laneTicket('T-1', { lane: 'S', body: LANE_S_BODY }) : laneTicket('T-1');
  writeFiles(repo, { 'accord/config.yml': pinned('0.34.0') + off, 'accord/tickets/T-1.md': ticket, 'src/a.ts': 'export const a = 0;\n' });
  commitMsg(repo, 'base');
  gitRun(repo, 'branch', '-M', 'trunk');
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  commitMsg(repo, 'claim: T-1', undefined, true);
  writeFiles(repo, { 'src/a.ts': 'export const a = 1;\n' });
  const one = commitMsg(repo, 'code');
  writeFiles(repo, { [REVIEW]: `Round record: 2\n\n## Round 1 head ${one}\n\nNo findings\n` });
  commitMsg(repo, 'round');
  return repo;
}
const gated = async (repo: string): Promise<string> => {
  const r = await run(['gate', 'done', 'T-1'], repo);
  return r.out + r.err;
};

it('risk:regression with the plan stage off and no default branch, gate done names the missing default branch for the security review and the slop check, and no plan baseline', async () => {
  const rounds = await gated(unbased(stagesOff('plan')));
  expect(rounds).toContain(`the security review cannot be checked: review round 1 has no base: the plan stage is off, and ${NO_DEFAULT}`);
  expect(rounds).toContain(`the ticket has no round-one base: the plan stage is off, and ${NO_DEFAULT}`);
  expect(rounds).not.toContain('baseline');

  const reviewOff = await gated(unbased(stagesOff('plan', 'review')));
  expect(reviewOff).toContain(`the security review cannot be checked: the ticket has no round-one base: the plan stage is off, and ${NO_DEFAULT}`);
  expect(reviewOff).not.toContain('baseline');
}, 180_000);

it('risk:regression a lane S ticket with no default branch is told that the default branch is missing, and nothing of a plan baseline', async () => {
  const out = await gated(unbased('', 'S'));
  expect(out).toContain(`the security review cannot be checked: review round 1 has no base: ${NO_DEFAULT}`);
  expect(out).not.toContain('baseline');
}, 120_000);

it('risk:regression with the plan stage on and no baseline, gate done still names the plan baseline', async () => {
  const rounds = await gated(unbased(''));
  expect(rounds).toContain('the security review cannot be checked: review round 1 has no base: the plan records no baseline');
  expect(rounds).toContain('the ticket has no round-one base: the plan records no baseline');

  const reviewOff = await gated(unbased(stagesOff('review')));
  expect(reviewOff).toContain('the security review cannot be checked: the ticket has no round-one base: the plan records no baseline');
}, 180_000);
