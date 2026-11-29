// BUG-LN-27: the review round cap that `show --json` and `dashboard --json` print is the cap of the ticket's claim pin, the cap `accord round` enforces, not the working tree's pin.
// A lane M ticket claimed under 0.23.2 has five review rounds; the working tree at the running release would give it three.
import { expect, it } from 'vitest';
import { cleanup, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';
import { reviewed, should } from './helpers/review-budget.js';
import { CONFIG } from '../../../test/helpers/lane.js';

interface Detail { review?: { cap?: number } }

/** The pin of the running release: the pin CONFIG carries. */
const RELEASE = /accord: "([^"]*)"/.exec(CONFIG)?.[1] ?? '';
/** A team cap of four review rounds, written after CONFIG as the narrow fixtures write one. */
const TEAM_CAP = CONFIG + 'strictness:\n  rounds:\n    review: "4"\n';

async function showCap(repo: string): Promise<number | undefined> {
  const show = await run(['show', 'T-1', '--json'], repo);
  expect(show.code).toBe(0);
  return (JSON.parse(show.out) as Detail).review?.cap;
}

/** The cap `accord round T-1` enforces in the checkout it runs in: its first line is `Round: <n> of <cap>`. */
async function roundCap(repo: string): Promise<number> {
  const answer = await run(['round', 'T-1'], repo);
  expect(answer.code).toBe(0);
  const m = /^Round: \d+ of (\d+)$/m.exec(answer.out);
  expect(m).not.toBeNull();
  return Number(m?.[1]);
}

it('ac-1 show json prints the review cap of the ticket claim pin', async () => {
  const repo = reviewed('0.23.2', [{ lines: [should(1)] }]);
  try {
    expect(await roundCap(repo)).toBe(5);
    const show = await run(['show', 'T-1', '--json'], repo);
    expect(show.code).toBe(0);
    const detail = JSON.parse(show.out) as Detail;
    expect(detail.review).toBeDefined();
    expect(detail.review?.cap).toBe(5);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('ac-2 dashboard json prints the claim pin review cap as the current detail', async () => {
  const repo = reviewed('0.23.2', [{ lines: [should(1)] }]);
  try {
    expect(await roundCap(repo)).toBe(5);
    const dash = await run(['dashboard', '--json', '--no-fetch'], repo);
    expect(dash.code).toBe(0);
    const out = JSON.parse(dash.out) as { current?: string; currentDetail?: Detail };
    expect(out.current).toBe('T-1');
    expect(out.currentDetail?.review).toBeDefined();
    expect(out.currentDetail?.review?.cap).toBe(5);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('ac-4 show json on the default branch reads the claim at the claimed branch tip', async () => {
  const repo = reviewed('0.23.2', [{ lines: [should(1)] }]);
  try {
    // main moves to the running release; it holds no claim commit of T-1, so only the claimed branch has the claim
    gitRun(repo, 'switch', '-q', 'main');
    writeFiles(repo, { 'accord/config.yml': CONFIG });
    commitMsg(repo, 'pin main to the running release');
    const subjects = gitRun(repo, '-c', 'log.showSignature=false', 'log', '--no-show-signature', '--format=%s', 'main');
    expect(subjects.split('\n')).not.toContain('claim: T-1');
    const show = await run(['show', 'T-1', '--json'], repo);
    expect(show.code).toBe(0);
    const detail = JSON.parse(show.out) as Detail;
    expect(detail.review).toBeDefined();
    expect(detail.review?.cap).toBe(5);
    gitRun(repo, 'switch', '-q', 't/T-1');
    expect(await roundCap(repo)).toBe(5);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('ac-3 a claim at the running release and a team cap keep their review caps', async () => {
  const now = reviewed(RELEASE, [{ lines: [should(1)] }]);
  const old = reviewed('0.23.2', [{ lines: [should(1)] }]);
  try {
    expect(RELEASE).not.toBe('');
    expect(await roundCap(now)).toBe(3);
    expect(await showCap(now)).toBe(3);
    // the team cap is the working tree's, read at HEAD, for a claim under the new rules and for one under the old
    for (const repo of [now, old]) {
      writeFiles(repo, { 'accord/config.yml': TEAM_CAP });
      expect(await roundCap(repo)).toBe(4);
      expect(await showCap(repo)).toBe(4);
    }
  } finally {
    cleanup(now);
    cleanup(old);
  }
}, 120_000);
