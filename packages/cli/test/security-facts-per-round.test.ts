// A git failure in one recorded round's package is that round's `error` in the security fact, not the whole ticket's: the lens refusal of another round keeps the pair its own package prints, and the failed
// round is refused by the security rule. A getter that cannot render the copies is still the host's failure, an error fact for the whole ticket (security-gate.test.ts).
import { rmSync } from 'node:fs';
import { join } from 'node:path';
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
/** The reads of accord/product/security.md at commits: the specs of each call, and whether the next one fails. */
const securityReads = vi.hoisted(() => ({ calls: [] as string[][], fail: false }));
vi.mock('../src/load/fs.js', async (orig) => {
  const real = await orig<typeof import('../src/load/fs.js')>();
  return {
    ...real,
    catBatch: (...args: Parameters<typeof real.catBatch>) => {
      if (args[1].some((spec) => spec.endsWith('accord/product/security.md'))) {
        securityReads.calls.push([...args[1]]);
        if (securityReads.fail) throw new Error('git cat-file failed');
      }
      return real.catBatch(...args);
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
  securityReads.calls = [];
  securityReads.fail = false;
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

const SECURITY_MD = 'accord/product/security.md';
const securityFile = (...patterns: string[]): string => ['# Security review', '', '## Patterns', '', ...patterns, '', '## Checklist', '', '## Removed', ''].join('\n');
const OLD_WORD = '- old-word: line /\\boldword\\b/ — an old word';
const NEW_WORD = '- new-word: line /\\bnewword\\b/ — a new word';

/** A claimed ticket with two recorded rounds: the first package adds `first`, the second `second`. `security` is the security file of the base commit (none when undefined). */
function twoRounds(first: string, second: string, security?: string): { repo: string; heads: string[]; facts: () => unknown } {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  writeFiles(repo, { 'accord/config.yml': pinned('0.34.0'), 'accord/tickets/T-1.md': laneTicket('T-1'), 'src/a.ts': 'export const a = 0;\n', ...(security === undefined ? {} : { [SECURITY_MD]: security }) });
  const base = commitMsg(repo, 'base');
  gitRun(repo, 'branch', '-M', 'main');
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  commitMsg(repo, 'claim: T-1', undefined, true);
  writeFiles(repo, { 'accord/tickets/T-1/plan.md': PLAN.replace('abc1234', base), 'src/a.ts': first });
  const one = commitMsg(repo, 'code one');
  writeFiles(repo, { 'src/b.ts': second });
  const two = commitMsg(repo, 'code two');
  writeFiles(repo, { [REVIEW]: `Round record: 2\n\n## Round 1 head ${one}\n\nNo findings\n\n## Round 2 head ${two}\n\nNo findings\n` });
  commitMsg(repo, 'rounds');
  const facts = (): unknown => withSecurityFacts(repo, withClaimPins(repo, loadSnapshot(loadFromFs(repo)), 'T-1'), 'T-1', () => []).securityFacts?.['T-1'];
  return { repo, heads: [one, two], facts };
}
const accept = (repo: string, ...patterns: string[]): void => {
  writeFiles(repo, { [SECURITY_MD]: securityFile(...patterns) });
  commitMsg(repo, 'accept a security pattern');
};

it('risk:regression a round with no trigger costs no read of the security file at its head, and the rounds with one are read in a single batch', () => {
  const quiet = twoRounds('export const a = 1;\n', 'export const b = 2;\n', securityFile(OLD_WORD));
  expect(quiet.facts()).toEqual({ rounds: [{ head: quiet.heads[0], triggers: [] }, { head: quiet.heads[1], triggers: [] }] });
  expect(securityReads.calls).toEqual([]);

  const noisy = twoRounds('export const oldword = 1;\n', 'export const b = 2;\n', securityFile(OLD_WORD));
  noisy.facts();
  expect(securityReads.calls).toHaveLength(1);
  expect(securityReads.calls[0]).toHaveLength(1);
  expect(securityReads.calls[0][0]).toContain(noisy.heads[0]);
});

it('risk:regression only a pattern the file at the round\'s head did not hold is named as newer, never a default one', () => {
  // no security file at either head: the defaults applied, so the default `spawn` is no news and the team's new pattern is
  const t = twoRounds('export const newword = 1;\nspawnSync(\'git\');\n', 'export const newword = 2;\n');
  accept(t.repo, NEW_WORD);
  expect(t.facts()).toMatchObject({ rounds: [{ head: t.heads[0], newer: ['new-word'] }, { head: t.heads[1], newer: ['new-word'] }] });
  expect(securityReads.calls).toHaveLength(1);
  expect(securityReads.calls[0]).toHaveLength(2);

  const held = twoRounds('export const oldword = 1;\n', 'export const b = 2;\n', securityFile(OLD_WORD));
  expect((held.facts() as { rounds: object[] }).rounds[0]).not.toHaveProperty('newer');
});

it('risk:regression when git cannot read the security file at a round\'s head, nothing is said about time', () => {
  const t = twoRounds('export const newword = 1;\n', 'export const b = 2;\n', securityFile(OLD_WORD));
  accept(t.repo, OLD_WORD, NEW_WORD);
  expect((t.facts() as { rounds: object[] }).rounds[0]).toHaveProperty('newer', ['new-word']);

  securityReads.fail = true;
  const failed = t.facts() as { rounds: { triggers: string[] }[] };
  expect(failed.rounds[0]).not.toHaveProperty('newer');
  expect(failed.rounds[0]).not.toHaveProperty('error');
  expect(failed.rounds[0].triggers).toEqual(['src/a.ts:1: new-word (a new word)']);
  securityReads.fail = false;

  // the file is in the round's head and its content is not in this clone, as in a partial clone: that is no read either, not "no file"
  const blob = gitRun(t.repo, 'rev-parse', `${t.heads[0]}:${SECURITY_MD}`).trim();
  rmSync(join(t.repo, '.git', 'objects', blob.slice(0, 2), blob.slice(2)), { force: true });
  expect((t.facts() as { rounds: object[] }).rounds[0]).not.toHaveProperty('newer');
});
