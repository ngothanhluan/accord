// A lens file whose `paths` are all `<repo>:` entries is printed for another repository's changes, which a round of this repository cannot see: `accord round` takes its `— lens:` mark as written (P20 WR-02),
// on real git. The CLI here runs as the cut-off release (0.23.0), so a ticket claimed under it is judged.
import { afterEach, expect, it, vi } from 'vitest';
import { loadSnapshot } from '@accord-dev/accord-core';
import { laneTicket, PLAN, pinned } from '../../../test/helpers/lane.js';
import { withClaimPins } from '../src/load/claim-facts.js';
import { loadFromFs } from '../src/load/fs.js';
import { withLensFacts } from '../src/load/lens-facts.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.23.0' } };
});

const REVIEW = 'accord/tickets/T-1/review.md';
const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

/** A lane M ticket claimed under 0.23.0 on its own branch: main holds the config, T-1 and the lens files; the branch has the claim, the plan, one code commit, then review.md headed by that commit. */
function claimed(lenses: Record<string, string>, review: (head: string) => string): string {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  gitRun(repo, 'config', 'user.name', 'an');
  gitRun(repo, 'config', 'commit.gpgsign', 'false');
  writeFiles(repo, {
    'accord/config.yml': pinned('0.23.0'),
    'accord/tickets/T-1.md': laneTicket('T-1'),
    'src/run.ts': 'export const one = 1;\n',
    ...Object.fromEntries(Object.entries(lenses).map(([name, text]) => [`accord/lenses/${name}.md`, text])),
  });
  const base = commitMsg(repo, 'base');
  gitRun(repo, 'branch', '-M', 'main');
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  commitMsg(repo, 'claim: T-1', undefined, true);
  writeFiles(repo, { 'accord/tickets/T-1/plan.md': PLAN.replace('abc1234', base), 'src/db/x.ts': 'export const q = 1;\n' });
  const head = commitMsg(repo, 'code');
  writeFiles(repo, { [REVIEW]: review(head) });
  commitMsg(repo, 'round 1');
  return repo;
}

const FINDING = (lens: string): string => `Must 1: a query is built from a string — src/db/x.ts:3 — open — lens: ${lens}`;
const record = (head: string, lens: string): string => `Round record: 2\n\n## Round 1 head ${head}\n\n${FINDING(lens)}\nSecurity: no pattern matched\n`;
const API = '---\npaths: [api:src/]\non_finding: block\n---\n\n- Every route is versioned.\n';
const DB = '---\npaths: [src/db/]\non_finding: block\n---\n\n- Every query uses parameters.\n';

it('risk:regression accord round prints no record problem for a lens mark naming a lens whose paths are all in another repository, on real git (P20 WR-02)', async () => {
  const repo = claimed({ 'api-check': API }, (h) => record(h, 'api-check'));
  const r = await run(['round', 'T-1'], repo);
  expect(r.err).toBe('');
  expect(r.out).not.toContain('printed no team lens');
  expect(r.out).not.toContain('not api-check');
  expect(r.out).not.toContain('no lens api-check exists');
}, 240_000);

it('risk:regression the same mark on a lens with a local entry keeps its record problem, and a lens with no file is still refused, on real git (P20 WR-02)', async () => {
  const mixed = '---\npaths: [api:src/, docs/]\non_finding: block\n---\n\n- Every route is versioned.\n';
  const repo = claimed({ 'api-check': mixed, db: DB }, (h) => record(h, 'api-check'));
  const kept = await run(['round', 'T-1'], repo);
  expect(kept.out).toMatch(/printed no team lens|not api-check/);
  const gone = claimed({ 'api-check': API }, (h) => record(h, 'perf'));
  const missing = await run(['round', 'T-1'], gone);
  expect(missing.out).toContain('no lens perf exists at the default branch');
}, 240_000);

it('risk:regression the lens facts name a lens as other-repository-only only when its paths are non-empty and all <repository>: entries; a lens with a local entry or no paths is local (P20 WR-02, edge RVT-12 empty)', () => {
  const lenses = { 'api-check': API, mixed: '---\npaths: [api:src/, docs/]\n---\n\n- A check.\n', plain: '- A check with no frontmatter.\n', blank: '---\npaths: []\n---\n\n- A check.\n' };
  const repo = claimed(lenses, (h) => record(h, 'api-check'));
  const snapshot = withClaimPins(repo, loadSnapshot(loadFromFs(repo)), 'T-1');
  const fact = withLensFacts(repo, snapshot, 'T-1').lensFacts?.['T-1'];
  expect(fact).toBeDefined();
  expect(fact).toHaveProperty('otherRepoOnly', ['api-check']);
}, 120_000);
