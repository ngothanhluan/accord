// #522: the lens package of a recorded round (`review-package --lens <name> --round <k>`) leaves the ticket records out of `## Diff` as the main package does, for a ticket claimed at or after the release that ships it.
// The CLI here runs as that release (0.33.1), so a ticket claimed under it is judged by the new rule and one claimed under 0.33.0 keeps the whole diff.
import { afterEach, expect, it, vi } from 'vitest';
import { laneTicket, PLAN, pinned } from '../../../test/helpers/lane.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.33.1' } };
});

const RUNNING = '0.33.1';
const DB = '---\npaths: [src/db/]\non_finding: block\n---\n\n- Every query uses parameters.\n';
const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

/** A lane M ticket claimed under `claim` on its own branch: main holds the config, T-1 and the db lens; the branch has the claim, the plan, a ledger and one code commit, then review.md headed by that commit. */
function claimed(claim: string): { repo: string; head: string } {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  gitRun(repo, 'config', 'user.name', 'an');
  gitRun(repo, 'config', 'commit.gpgsign', 'false');
  writeFiles(repo, { 'accord/config.yml': pinned(claim), 'accord/tickets/T-1.md': laneTicket('T-1'), 'src/run.ts': 'export const one = 1;\n', 'accord/lenses/db.md': DB });
  const base = commitMsg(repo, 'base');
  gitRun(repo, 'branch', '-M', 'main');
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  commitMsg(repo, 'claim: T-1', undefined, true);
  writeFiles(repo, {
    'accord/config.yml': pinned(RUNNING),
    'accord/tickets/T-1/plan.md': PLAN.replace('abc1234', base),
    'accord/tickets/T-1/ledger.md': '# Ledger\n',
    'src/db/x.ts': 'export const q = 1;\n',
  });
  const head = commitMsg(repo, 'code');
  writeFiles(repo, { 'accord/tickets/T-1/review.md': `Round record: 2\n\n## Round 1 head ${head}\n\nNo findings\nSecurity: no pattern matched\n` });
  commitMsg(repo, 'round 1');
  return { repo, head };
}

const diffOf = (text: string): string => text.slice(text.indexOf('\n## Diff\n'));

it('risk:regression the lens package of a ticket claimed at the package records release leaves the ticket records out of ## Diff and counts them under ## Stat (#522)', async () => {
  const box = claimed(RUNNING);
  const r = await run(['review-package', 'T-1', '--lens', 'db', '--round', '1'], box.repo);
  expect(r.err).toBe('');
  expect(r.code).toBe(0);
  const diff = diffOf(r.out);
  expect(diff).toContain('diff --git a/src/db/x.ts');
  expect(diff).not.toContain('diff --git a/accord/tickets/');
  expect(r.out).toContain('Ticket records left out of ## Diff: 2 files under accord/tickets/');
}, 120_000);

it('risk:regression the lens package of a ticket claimed before the package records release keeps the whole diff (#522)', async () => {
  const box = claimed('0.33.0');
  const r = await run(['review-package', 'T-1', '--lens', 'db', '--round', '1'], box.repo);
  expect(r.err).toBe('');
  expect(r.code).toBe(0);
  expect(diffOf(r.out)).toContain('diff --git a/accord/tickets/T-1/plan.md');
  expect(r.out).not.toContain('Ticket records left out');
}, 120_000);
