// What `accord gate done` says of a business rule that changed after a ticket's review: on real git and through the real command. A rule the ticket names (its plan, its file or a finding resting
// on it) whose hash is no longer the one its review recorded is an error; a changed rule it does not name is a notice. Claimed before the product release, nothing changes.
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { ruleIndex, ruleLineHash } from '@accord-dev/accord-core';
import { cleanupRepos, commitFiles, defaultBranchRepo, landOnMain, repos } from './helpers/default-branch.js';
import { commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';
import { CONFIG, done, PLAN, pinned } from '../../../test/helpers/lane.js';
import type { Files } from '../../../test/helpers/lane.js';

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
  const head = commitFiles(repo, { 'accord/config.yml': CONFIG, 'accord/tickets/T-1/plan.md': PLAN.replace('abc1234', base) + (names ? NAMING : '') + (o.sliced === true ? '\n' + SLICES : '') }, 'plan: T-1', true); // allow-empty: at the running release the config and a plan with no extra lines are already at the base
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

// The base of a pull request as CI has it: a commit that only the remote holds, or one that a shallow checkout does not hold at all.
describe('the base of the pull request when only the remote has it', () => {
  const folder = (): string => {
    const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'accord-clone-')));
    repos.push(dir);
    return dir;
  };

  /** A `file://` clone of the repository's origin, with `args` before the address. */
  function cloneOfOrigin(repo: string, args: string[] = []): string {
    const at = folder();
    const url = pathToFileURL(gitRun(repo, 'remote', 'get-url', 'origin').trim()).href;
    gitRun(at, 'clone', '-q', ...args, url, 'clone');
    return join(at, 'clone');
  }

  /** Another person rewords R.r1 on main and pushes; `repo` has not seen it. Returns the new tip of main. */
  function mateRewordsRule(repo: string): string {
    const mate = cloneOfOrigin(repo);
    writeFiles(mate, { [RULES]: text(V2) });
    const tip = commitMsg(mate, 'main rewords R.r1');
    gitRun(mate, 'push', '-q', 'origin', 'main');
    return tip;
  }

  it('risk:regression a base that only the remote-tracking branch holds is compared with the rules', async () => {
    const repo = reviewed('0.32.0', true);
    const tip = mateRewordsRule(repo);
    gitRun(repo, 'fetch', '-q', 'origin');
    const base = gitRun(repo, 'rev-parse', 'refs/remotes/origin/main').trim();
    expect(base).toBe(tip);
    expect(gitRun(repo, 'branch', '--contains', base).trim()).toBe('');
    // HEAD still holds the text the review recorded, so only the base can show the change
    expect((await judged(repo)).changed).toEqual([]);
    const onBase = await judged(repo, ['--base', base]);
    expect(onBase.changed).toHaveLength(1);
    expect(onBase.changed[0]).toMatchObject({ level: 'error' });
    expect(onBase.changed[0].reason).toContain('R.r1');
    expect(onBase.changed[0].reason).toContain('base');
  }, 240_000);

  it('risk:regression a shallow clone without the base commit warns that the rules at the base were not compared, and the rule gives no error', async () => {
    const repo = reviewed('0.32.0', true);
    const base = mateRewordsRule(repo);
    gitRun(repo, 'push', '-q', 'origin', 't/T-1');
    // the clone goes over a `file://` address, since git ignores a depth for a plain path
    const shallow = cloneOfOrigin(repo, ['--depth', '1', '--branch', 't/T-1']);
    expect(gitRun(shallow, 'rev-parse', '--is-shallow-repository').trim()).toBe('true');
    expect(() => gitRun(shallow, 'cat-file', '-e', `${base}^{commit}`)).toThrow();
    const found = await judged(shallow, ['--base', base]);
    expect(found.err).toContain('so the business rules at the base were not compared');
    expect(found.changed).toEqual([]);
  }, 240_000);
});

// A ticket that changes or retires a rule it names, through the product writer after the owner said yes, is not a change under its review.
describe('a rule the ticket changed or retired itself', () => {
  const LEDGER = 'accord/tickets/T-1/ledger.md';
  const CHANGE = `Proposed: rules change R.r1: ${V2.slice('- R.r1 '.length)}`;
  const RETIRE = 'Proposed: rules retire R.r1: the rounding is no longer a rule';
  const answered = (proposal: string): string => `## Product\n\n- yes: ${proposal}\n`;
  const OWN_RETIRED = '# Business rules\n\n## Retired\n- R.r1 retired by T-1: the rounding is no longer a rule\n';

  it('risk:regression the ticket\'s own accepted change passes gate done, another person\'s change after the review still fails, and so does an edit that is not the accepted text (CR-01)', async () => {
    const repo = reviewed('0.32.0', true);
    commitFiles(repo, { [RULES]: text(V2), [LEDGER]: answered(CHANGE) }, 'T-1 rewords R.r1 as the owner accepted');
    expect(await judged(repo)).toMatchObject({ changed: [], notice: [] });
    // the default branch rewords the same rule after the review: the base shows it, the ticket's own line does not hide it
    gitRun(repo, 'switch', '-q', 'main');
    commitFiles(repo, { [RULES]: text('- R.r1 money: a refund is rounded down') }, 'main rewords R.r1');
    gitRun(repo, 'switch', '-q', 't/T-1');
    const onBase = await judged(repo, ['--base', 'main']);
    expect(onBase.changed).toHaveLength(1);
    expect(onBase.changed[0].reason).toContain('the base of the pull request');
    // a line that is not the accepted text is a change
    commitFiles(repo, { [RULES]: text('- R.r1 money: a refund is rounded up') }, 'someone edits R.r1');
    const edited = await judged(repo);
    expect(edited.changed).toHaveLength(1);
    expect(edited.changed[0].reason).toContain('R.r1');
  }, 240_000);

  it('risk:regression a rule the ticket retired itself passes gate done and a tombstone of another origin fails (CR-01)', async () => {
    const repo = reviewed('0.32.0', true);
    commitFiles(repo, { [RULES]: OWN_RETIRED, [LEDGER]: answered(RETIRE) }, 'T-1 retires R.r1 as the owner accepted');
    expect(await judged(repo)).toMatchObject({ changed: [], notice: [] });
    commitFiles(repo, { [RULES]: RETIRED }, 'someone else retires R.r1');
    const other = await judged(repo);
    expect(other.changed).toHaveLength(1);
    expect(other.changed[0].reason).toContain('retired');
  }, 240_000);
});

// A ticket done on the default branch, then a rule it names changed there: a line of `accord status` and a gap of `accord audit`, never a gate error.
describe('a rule changed after the ticket merged', () => {
  /** One branch, main: T-1 finished with its review recording R.r1 as V1 (the plan names it), then a second commit that changes the rule to `after`. */
  function merged(after: string, yes?: string): string {
    const repo = makeEmptyRepo();
    repos.push(repo);
    gitRun(repo, 'symbolic-ref', 'HEAD', 'refs/heads/main');
    for (const [k, v] of [['user.email', 'an@example.com'], ['user.name', 'an'], ['commit.gpgsign', 'false']]) gitRun(repo, 'config', k, v);
    const files: Files = { 'accord/config.yml': CONFIG, [RULES]: text(V1) };
    done(files, 'T-1');
    files['accord/tickets/T-1/plan.md'] = PLAN + NAMING;
    if (yes !== undefined) files['accord/tickets/T-1/ledger.md'] += `\n## Product\n\n- yes: ${yes}\n`;
    const hash = ruleLineHash(ruleIndex(text(V1))[0]);
    files['accord/tickets/T-1/review.md'] = `Round record: 2\n\n## Round 1 head ${'a'.repeat(40)}\n\nNo findings\n\nDelivered: R.r1 ${hash}\n\nverdict: converged\n`;
    writeFiles(repo, files);
    commitMsg(repo, 'T-1 done', new Date(Date.now() - 3 * 24 * 3600 * 1000));
    writeFiles(repo, { [RULES]: after });
    commitMsg(repo, 'main rewords R.r1', undefined, true);
    return repo;
  }

  it('risk:regression status prints one line, audit one warning, and gate done is not failed by it (D-20)', async () => {
    const repo = merged(text(V2));
    const status = await run(['status'], repo);
    expect(status.out).toContain('rule changed after merge: T-1 names R.r1');
    // the table of --json stays the bare array: the line goes to stderr
    const json = await run(['status', '--json'], repo);
    expect(Array.isArray(JSON.parse(json.out))).toBe(true);
    expect(json.err).toContain('rule changed after merge: T-1 names R.r1');
    const audit = await run(['audit'], repo);
    expect(audit.out).toContain('gap: rule-changed-after-merge: T-1 names rule R.r1');
    const gate = JSON.parse((await run(['gate', 'done', 'T-1', '--json'], repo)).out).findings as Found[];
    expect(gate.filter((f) => f.rule.startsWith('gate.product-rule-'))).toEqual([]);
    // the same repository with the rule untouched says nothing
    const quiet = merged(text(V1));
    expect((await run(['status'], quiet)).out).not.toContain('rule changed after merge');
    expect((await run(['audit'], quiet)).out).not.toContain('rule-changed-after-merge');
  }, 240_000);

  it('risk:regression the ticket own accepted change is no drift after merge, and a later change by someone else is (CR-01)', async () => {
    const change = `Proposed: rules change R.r1: ${V2.slice('- R.r1 '.length)}`;
    const own = merged(text(V2), change);
    expect((await run(['status'], own)).out).not.toContain('rule changed after merge');
    expect((await run(['audit'], own)).out).not.toContain('rule-changed-after-merge');
    const later = merged(text('- R.r1 money: a refund is rounded down'), change);
    expect((await run(['status'], later)).out).toContain('rule changed after merge: T-1 names R.r1');
  }, 240_000);
});
