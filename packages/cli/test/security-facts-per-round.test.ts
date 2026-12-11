// A git failure in one recorded round's package is that round's `error` in the security fact, not the whole ticket's: the lens refusal of another round keeps the pair its own package prints, and the failed
// round is refused by the security rule. A getter that cannot render the copies is still the host's failure, an error fact for the whole ticket (security-gate.test.ts).
import { afterEach, expect, it, vi } from 'vitest';
import { loadSnapshot } from '@accord-dev/accord-core';
import type { RepoSnapshot } from '@accord-dev/accord-core';
import { withClaimPins } from '../src/load/claim-facts.js';
import { loadFromFs } from '../src/load/fs.js';
import { withSecurityFacts } from '../src/load/security-facts.js';
import { PLAN, laneTicket, pinned } from '../../../test/helpers/lane.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, writeFiles } from './helpers/repo.js';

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
