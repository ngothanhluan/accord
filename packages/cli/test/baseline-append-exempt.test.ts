// #466 R18: an exact marked append to accord/tests-baseline.txt (what `accord tests baseline --from-default-branch --yes` writes) is not a code change for the tick
// (gate.tick-stale-commit), for the commit walk, or for the slop check. Each block asserts its control first: an unmarked line, or a marked append with another edit,
// keeps today's behaviour.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readWalk } from '../src/load/walk.js';
import { run } from './helpers/repo.js';
import { cleanupRepos, commitFiles, defaultBranchRepo, MARK, OLD_BASELINE } from './helpers/default-branch.js';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';

const T = 120_000;
const BASELINE = 'accord/tests-baseline.txt';

afterEach(cleanupRepos);

const baselineOf = (repo: string): string => readFileSync(join(repo, 'accord', 'tests-baseline.txt'), 'utf8');
type Found = { rule: string; reason: string };
async function found(repo: string, rule: string): Promise<Found[]> {
  const r = await run(['gate', 'done', 'T-1', '--json'], repo);
  return (JSON.parse(r.out).findings as Found[]).filter((f) => f.rule === rule);
}

/** A fixture whose ticket records `verified_commit` = the merge commit, in its own commit, so only later commits can make the tick stale. */
function verified(): { repo: string; head: string } {
  const { repo, head } = defaultBranchRepo();
  commitFiles(repo, { 'accord/tickets/T-1.md': laneTicket('T-1', { frontmatter: [`verified_commit: "${head}"`] }) }, 'verify: T-1');
  return { repo, head };
}

describe('the tick (#466)', () => {
  const STALE = 'gate.tick-stale-commit';

  it('risk:regression control: an unmarked hand-added baseline line makes the tick stale (#466)', async () => {
    const { repo } = verified();
    commitFiles(repo, { [BASELINE]: baselineOf(repo) + 'hand#added\n' }, 'baseline by hand');
    expect(await found(repo, STALE)).toHaveLength(1);
  }, T);

  it('risk:regression control: a marked append plus a deleted line makes the tick stale (#466)', async () => {
    const { repo, head } = verified();
    commitFiles(repo, { [BASELINE]: OLD_BASELINE.replace('legacy#kept\n', '') + MARK(head) + '\ntest/main.test.ts#from-main\n' }, 'baseline and a deletion');
    expect(await found(repo, STALE)).toHaveLength(1);
  }, T);

  it('risk:regression an exact marked append leaves the tick fresh (#466)', async () => {
    const { repo, head } = verified();
    commitFiles(repo, { [BASELINE]: baselineOf(repo) + MARK(head) + '\ntest/main.test.ts#from-main\n' }, 'baseline from the default branch');
    expect(await found(repo, STALE)).toEqual([]);
  }, T);
});

describe('the commit walk (#466)', () => {
  it('risk:regression an unmarked line is a change of the file and an exact marked append is not (#466)', () => {
    const { repo, head } = defaultBranchRepo();
    const hand = commitFiles(repo, { [BASELINE]: baselineOf(repo) + 'hand#added\n' }, 'baseline by hand');
    const marked = commitFiles(repo, { [BASELINE]: baselineOf(repo) + MARK(head) + '\ntest/main.test.ts#from-main\n' }, 'baseline from the default branch');
    const walk = readWalk(repo, { laneS: false, def: 'origin/main', baseline: undefined });
    if ('error' in walk) throw new Error(walk.error);
    expect(walk.commits.get(hand)?.files).toContain(BASELINE); // control
    expect(walk.commits.get(marked)?.files).toBeDefined();
    expect(walk.commits.get(marked)?.files).not.toContain(BASELINE);
  }, T);
});

describe('the slop check (#466)', () => {
  const TEAM = '# Slop patterns\n\n## Patterns\n\n- pr-case: line /from-pr/ — a case id from another pull request\n\n## Removed\n';
  const slopRepo = (): { repo: string; head: string } => {
    const { repo, head } = defaultBranchRepo({ config: CONFIG + 'slop:\n  max_file_lines: "5"\n', atBase: { 'accord/product/slop.md': TEAM } });
    commitFiles(repo, { 'accord/tickets/T-1/review.md': `Round record: 2\n\n## Round 1 head ${head}\n\nNo findings\n` }, 'review');
    return { repo, head };
  };
  const hitsOnBaseline = async (repo: string): Promise<string[]> =>
    (await found(repo, 'gate.slop-unresolved')).map((f) => f.reason).filter((r) => r.includes(BASELINE));

  it('risk:regression control: unmarked lines are a file-growth hit and a team pattern hit (#466)', async () => {
    const { repo } = slopRepo();
    commitFiles(repo, { [BASELINE]: baselineOf(repo) + 'x#1\ny#2\nz#from-pr\n' }, 'baseline by hand');
    const hits = await hitsOnBaseline(repo);
    expect(hits.some((r) => r.includes('slop:file-growth ' + BASELINE))).toBe(true);
    expect(hits.some((r) => r.includes('slop:pr-case ' + BASELINE))).toBe(true);
  }, T);

  it('risk:regression an exact marked append adds no slop finding (#466)', async () => {
    const { repo, head } = slopRepo();
    commitFiles(repo, { [BASELINE]: baselineOf(repo) + MARK(head) + '\nx#1\ny#2\nz#from-pr\n' }, 'baseline from the default branch');
    expect(await hitsOnBaseline(repo)).toEqual([]);
  }, T);
});
