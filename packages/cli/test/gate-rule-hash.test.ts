// What `accord gate done` says of a business rule that changed after a ticket's review: on real git and through the real command. A rule the ticket names (its plan, its file or a finding resting
// on it) whose hash is no longer the one its review recorded is an error; a changed rule it does not name is a notice. Claimed before the product release, nothing changes.
import { afterEach, describe, expect, it } from 'vitest';
import { ruleIndex, ruleLineHash } from '@accord-dev/accord-core';
import { cleanupRepos, commitFiles, defaultBranchRepo, landOnMain } from './helpers/default-branch.js';
import { gitRun, run } from './helpers/repo.js';
import { CONFIG, PLAN, pinned } from '../../../test/helpers/lane.js';

const RULES = 'accord/product/business-rules.md';
const V1 = '- R.r1 money: a refund keeps the rounding of the sale';
const V2 = '- R.r1 money: a refund is rounded half up';
const text = (body: string): string => `# Business rules\n\n${body}\n`;
const RETIRED = '# Business rules\n\n## Retired\n- R.r1 retired by T-9: the rounding is no longer a rule\n';
const NAMING = 'Respects rule R.r1.\n';
const SLICES = ['## Slice 1: Writer', 'tasks: 1', 'covers: @ac-1', '', '## Slice 2: Escaping', 'tasks: 2', 'covers: @ac-2', ''].join('\n');

afterEach(cleanupRepos);

type Found = { rule: string; level: string; reason: string; file: string };
async function judged(repo: string, args: string[] = []): Promise<{ changed: Found[]; notice: Found[]; err: string }> {
  const r = await run(['gate', 'done', 'T-1', '--json', ...args], repo);
  const all = JSON.parse(r.out).findings as Found[];
  return { changed: all.filter((f) => f.rule === 'gate.product-rule-changed'), notice: all.filter((f) => f.rule === 'gate.product-rule-notice'), err: r.err };
}

/**
 * A ticket branch claimed under `pin` whose review recorded `R.r1` as `V1` was (a `Delivered:` line), the plan naming the rule when `names` holds. Main holds `V1`. The running config is committed
 * back so the working pin is the running release; the claim commit keeps the old pin.
 */
function reviewed(pin: string, names: boolean, o: { delivered?: boolean; sliced?: boolean } = {}): string {
  const delivered = o.delivered ?? true;
  const { repo, base } = defaultBranchRepo({ config: pinned(pin), atBase: { [RULES]: text(V1) } });
  const hash = ruleLineHash(ruleIndex(text(V1))[0]);
  const head = commitFiles(repo, { 'accord/config.yml': CONFIG, 'accord/tickets/T-1/plan.md': PLAN.replace('abc1234', base) + (names ? NAMING : '') + (o.sliced === true ? '\n' + SLICES : '') }, 'plan: T-1');
  commitFiles(
    repo,
    { 'accord/tickets/T-1/review.md': `Round record: 2\n\n## Round 1 head ${head}\n\nNo findings\n\n${delivered ? `Delivered: R.r1 ${hash}\n\n` : ''}verdict: converged\n` },
    'review: T-1',
  );
  return repo;
}

describe('a rule changed on the default branch after the ticket was reviewed', () => {
  it('risk:regression a ticket that names the rule fails gate done when it changed or was retired, with the fix a scoped review round (D-20)', async () => {
    const repo = reviewed('0.32.0', true, { sliced: true });
    expect(await judged(repo)).toMatchObject({ changed: [], notice: [] });
    landOnMain(repo, { [RULES]: text(V2) }, 'main rewords R.r1');
    const { changed, notice } = await judged(repo);
    expect(notice).toEqual([]);
    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatchObject({ level: 'error', file: 'accord/tickets/T-1.md' });
    expect(changed[0].reason).toContain('R.r1');
    expect(changed[0].reason).toContain('review round');
    expect(changed[0].reason).toContain('budget of 3');
    // a slice below the last only warns, and the last slice carries the error (a sliced ticket)
    const low = await judged(repo, ['--slice', '1']);
    expect(low.changed).toEqual([]);
    expect(low.notice.map((f) => f.level)).toEqual(['warning']);
    expect((await judged(repo, ['--slice', '2'])).changed).toHaveLength(1);
    // main then retires the rule: the same ticket still fails, now naming the tombstone
    landOnMain(repo, { [RULES]: RETIRED }, 'main retires R.r1');
    const retired = (await judged(repo)).changed;
    expect(retired).toHaveLength(1);
    expect(retired[0].level).toBe('error');
    expect(retired[0].reason).toContain('retired');
  }, 240_000);

  it('risk:regression a ticket that names no rule gets one notice and no error for a rule main changed (D-20)', async () => {
    const repo = reviewed('0.32.0', false);
    landOnMain(repo, { [RULES]: text(V2) }, 'main rewords R.r1');
    const { changed, notice } = await judged(repo);
    expect(changed).toEqual([]);
    expect(notice).toHaveLength(1);
    expect(notice[0].level).toBe('warning');
    expect(notice[0].reason).toContain('R.r1');
  }, 240_000);

  it('risk:regression gate done --base compares the rules with the pull request base and a base that names no commit only warns (D-20)', async () => {
    const repo = reviewed('0.32.0', true);
    // main changes the rule after the branch point and the branch never merges it: HEAD still holds the text the review recorded
    gitRun(repo, 'switch', '-q', 'main');
    commitFiles(repo, { [RULES]: text(V2) }, 'main rewords R.r1');
    gitRun(repo, 'switch', '-q', 't/T-1');
    expect((await judged(repo)).changed).toEqual([]);
    const onBase = await judged(repo, ['--base', 'main']);
    expect(onBase.changed).toHaveLength(1);
    expect(onBase.changed[0].reason).toContain('R.r1');
    expect(onBase.changed[0].reason).toContain('base');
    const missing = await judged(repo, ['--base', 'no-such-branch']);
    expect(missing.changed).toEqual([]);
    expect(missing.err).toContain('no-such-branch');
  }, 240_000);

  it('risk:regression a ticket whose review left no Delivered line is held to the rules at its claim commit (D-20)', async () => {
    const repo = reviewed('0.32.0', true, { delivered: false });
    expect((await judged(repo)).changed).toEqual([]);
    landOnMain(repo, { [RULES]: text(V2) }, 'main rewords R.r1');
    const { changed } = await judged(repo);
    expect(changed).toHaveLength(1);
    expect(changed[0].reason).toContain('R.r1');
  }, 240_000);

  it('risk:regression a ticket claimed before the product release is never judged by the rule (D-22)', async () => {
    const repo = reviewed('0.31.0', true);
    landOnMain(repo, { [RULES]: text(V2) }, 'main rewords R.r1');
    expect(await judged(repo)).toMatchObject({ changed: [], notice: [] });
  }, 240_000);
});
