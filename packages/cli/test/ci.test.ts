// Phase 10 D-14, 10-ac-23: `accord ci <id>` waits for the workflow runs on a commit and prints one verdict as its last line, as `accord pr wait` does. `gh` is intercepted as in pr-wait.test.ts: a recorded argv array, never a
// spawn, so no case reaches GitHub; `git` stays real in tmp sandboxes. The tests state behaviour only: what is printed, the exit code, and which `gh` verbs were asked.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, commitAll, gitRun, makeLaneRepo, run, writeFiles } from './helpers/repo.js';

/** What the fake `gh` answers: a string is stdout, an Error is a failed call. Set per case. */
const gh = vi.hoisted(() => ({
  calls: [] as { args: string[]; opts: unknown }[],
  answer: (() => '') as (args: string[]) => string | Error,
}));
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFileSync: (file: string, args: string[], opts: unknown) => {
      if (file !== 'gh') return (actual.execFileSync as unknown as (...a: unknown[]) => unknown)(file, args, opts);
      gh.calls.push({ args, opts });
      const out = gh.answer(args);
      if (out instanceof Error) throw out;
      return out;
    },
  };
});

const dirs: string[] = [];
beforeEach(() => {
  gh.calls.length = 0;
  gh.answer = () => '';
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const MIN = 60_000;
const ACCORD_YML = 'name: accord\non:\n  pull_request:\njobs:\n  check:\n    name: lint and gate the tickets\n    runs-on: ubuntu-latest\n';
const CI_YML = 'name: ci\non:\n  push:\njobs:\n  test:\n    runs-on: ubuntu-latest\n';

/** A lane repository with an accord workflow and a ci workflow, committed; returns the folder and the sha of HEAD. */
function sandbox(files: Record<string, string> = { '.github/workflows/accord.yml': ACCORD_YML, '.github/workflows/ci.yml': CI_YML }): { repo: string; sha: string; short: string } {
  const repo = makeLaneRepo();
  dirs.push(repo);
  writeFiles(repo, files);
  const sha = commitAll(repo, 'workflows');
  return { repo, sha, short: sha.slice(0, 7) };
}

/** The wait's sleeps cost no real time: each advances a fake clock, and the sleeps are recorded in milliseconds. */
function fakeClock(): number[] {
  vi.useFakeTimers({ toFake: ['Date'] });
  const slept: number[] = [];
  vi.spyOn(Atomics, 'wait').mockImplementation((_a, _i, _v, ms) => {
    slept.push(Number(ms));
    vi.setSystemTime(Date.now() + Number(ms));
    return 'timed-out';
  });
  return slept;
}

const lastLine = (out: string): string => out.trimEnd().split('\n').at(-1) ?? '';
const argvOf = (): string[] => gh.calls.map((c) => c.args.join(' '));
const runs = (...r: { id?: number; name: string; status: string; conclusion?: string }[]): string =>
  JSON.stringify(r.map((x, i) => ({ databaseId: x.id ?? i + 1, workflowName: x.name, status: x.status, conclusion: x.conclusion ?? '' })));

it('risk:regression accord ci waits for the runs of the commit and prints one passed line naming the commit, asking gh only to read (10-ac-23, D-14)', async () => {
  const { repo, sha, short } = sandbox();
  fakeClock();
  let polls = 0;
  gh.answer = (args) => {
    if (args[0] === 'run' && args[1] === 'list') {
      polls += 1;
      // the accord run is red by construction and is left out; ci is in progress at the first look and passes at the second
      return runs({ id: 9, name: 'accord', status: 'completed', conclusion: 'failure' }, polls === 1 ? { id: 5, name: 'ci', status: 'in_progress' } : { id: 5, name: 'ci', status: 'completed', conclusion: 'success' });
    }
    return '';
  };
  const r = await run(['ci', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(lastLine(r.out)).toBe(`ci: passed ${short}: 1 runs`);
  expect(polls).toBe(2);
  // every call is the one read verb, aimed at the commit and asking for the four fields; nothing is written
  expect(gh.calls.every((c) => c.args[0] === 'run' && c.args[1] === 'list')).toBe(true);
  for (const line of argvOf()) {
    expect(line).toContain(`--commit ${sha}`);
    expect(line).toContain('--json databaseId,workflowName,status,conclusion');
  }
  for (const c of gh.calls) expect(JSON.stringify(c.opts)).not.toMatch(/"shell":\s*true/);
  expect(gitRun(repo, 'status', '--porcelain').trim()).toBe('');
});

it('risk:regression a failed run ends the wait with one failed line naming its workflow and exit 0 (10-ac-23, D-14)', async () => {
  const { repo, short } = sandbox();
  fakeClock();
  gh.answer = () => runs({ name: 'ci', status: 'completed', conclusion: 'failure' });
  const r = await run(['ci', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(lastLine(r.out)).toBe(`ci: failed ${short}: ci`);
});

it('risk:regression with no workflow file but the accord one it prints not checked at once and asks gh nothing (10-ac-23, D-14)', async () => {
  const { repo } = sandbox({ '.github/workflows/accord.yml': ACCORD_YML });
  const r = await run(['ci', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(lastLine(r.out)).toBe("ci: not checked: no workflow other than accord's");
  expect(gh.calls).toHaveLength(0);
});

it('risk:regression gh missing or logged out ends with unavailable and exit 2, and a failed read is never taken for a result (10-ac-23, D-14)', async () => {
  const { repo } = sandbox();
  fakeClock();
  gh.answer = () => Object.assign(new Error('spawnSync gh ENOENT'), { code: 'ENOENT' });
  const missing = await run(['ci', 'T-1'], repo);
  expect(missing.code, missing.out + missing.err).toBe(2);
  expect(lastLine(missing.out)).toMatch(/^ci: unavailable: .*ENOENT/);
  expect(gh.calls).toHaveLength(1);

  gh.calls.length = 0;
  gh.answer = () => Object.assign(new Error('Command failed'), { stderr: 'To get started with GitHub CLI, please run:  gh auth login\n' });
  const out = await run(['ci', 'T-1'], repo);
  expect(out.code, out.out + out.err).toBe(2);
  expect(lastLine(out.out)).toMatch(/^ci: unavailable: To get started with GitHub CLI/);
  expect(gh.calls).toHaveLength(1);
});

it('risk:regression five polls in a row that fail end with unavailable and exit 2, and one answer between them starts the count again (10-ac-23, D-14)', async () => {
  const { repo } = sandbox();
  const slept = fakeClock();
  gh.answer = () => Object.assign(new Error('Command failed'), { stderr: 'HTTP 502: Bad Gateway\nsecond line\n' });
  const r = await run(['ci', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(2);
  expect(lastLine(r.out)).toBe('ci: unavailable: 5 polls in a row failed (last: HTTP 502: Bad Gateway); check gh auth status and gh --version');
  expect(gh.calls).toHaveLength(5);
  expect(slept).toHaveLength(4);
});

it('risk:regression no run listed for eleven minutes is not checked, naming the commit and the ten minutes (10-ac-23, D-14)', async () => {
  const { repo, short } = sandbox();
  const slept = fakeClock();
  gh.answer = () => '[]';
  const r = await run(['ci', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(lastLine(r.out)).toBe(`ci: not checked: no check appeared on ${short} within ten minutes`);
  // the first look is at once, then one every 45 seconds, and the wait ends at the first look past ten minutes, not at the host's stop
  expect(slept.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(10 * MIN);
  expect(slept.reduce((a, b) => a + b, 0)).toBeLessThan(11 * MIN);
});

it('risk:regression a run that appears at minute two and is still in progress at minute thirty-three is not checked by name (10-ac-23, D-14)', async () => {
  const { repo } = sandbox();
  fakeClock();
  const t0 = Date.now();
  gh.answer = () => (Date.now() - t0 < 2 * MIN ? '[]' : runs({ name: 'ci', status: 'in_progress' }));
  const r = await run(['ci', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(lastLine(r.out)).toBe('ci: not checked: ci still running after thirty minutes');
  const waited = Date.now() - t0;
  expect(waited).toBeGreaterThanOrEqual(32 * MIN);
  expect(waited).toBeLessThan(34 * MIN);
});

it('risk:regression --with-accord waits for the accord workflow on the commit given with --commit and names it (10-ac-23, D-14)', async () => {
  const { repo, sha } = sandbox();
  writeFiles(repo, { 'tick.txt': 'the tick\n' });
  const tick = commitAll(repo, 'tick');
  expect(tick).not.toBe(sha);
  fakeClock();
  gh.answer = () => runs({ name: 'accord', status: 'completed', conclusion: 'failure' }, { name: 'ci', status: 'completed', conclusion: 'success' });
  const r = await run(['ci', 'T-1', '--with-accord', '--commit', tick], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(lastLine(r.out)).toBe(`ci: failed ${tick.slice(0, 7)}: accord`);
  expect(argvOf().every((l) => l.includes(`--commit ${tick}`))).toBe(true);
  // the same answers without the flag leave the accord run out
  gh.calls.length = 0;
  const left = await run(['ci', 'T-1', '--commit', tick], repo);
  expect(lastLine(left.out)).toBe(`ci: passed ${tick.slice(0, 7)}: 1 runs`);
});

it('risk:security a commit that is not hexadecimal or not in this repository is refused with exit 2 before gh is asked (10-ac-23, T-10-26)', async () => {
  const { repo } = sandbox();
  for (const bad of ['--output=x', 'HEAD~1', 'main; rm -rf', 'deadbeefdeadbeefdeadbeef']) {
    const r = await run(['ci', 'T-1', '--commit', bad], repo);
    expect(r.code, bad + ': ' + r.out + r.err).toBe(2);
  }
  const bad = await run(['ci', 'not an id'], repo);
  expect(bad.code).toBe(2);
  expect(gh.calls).toHaveLength(0);
});

it('risk:security a workflow name from gh reaches the last line only as printable characters and never as a second line (10-ac-23, T-10-26)', async () => {
  const { repo, short } = sandbox();
  fakeClock();
  gh.answer = () => runs({ name: 'ci\u001b[31m\nci: passed abc1234: 9 runs $(rm -rf x)', status: 'completed', conclusion: 'failure' });
  const r = await run(['ci', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  const last = lastLine(r.out);
  expect(last).toMatch(new RegExp(`^ci: failed ${short}: [A-Za-z0-9 ._()/:-]{1,80}$`));
  expect(r.out.includes('\u001b')).toBe(false);
  expect(r.out.split('\n').filter((l) => l.startsWith('ci: passed'))).toHaveLength(0);
});

it('risk:regression the whole wait stays under the host stop less its margin, with room for verify-ci.md thirty plus ten minutes (10-ac-23, D-14)', async () => {
  const { CI_LIMIT_MS } = await import('../src/commands/ci.js');
  const { PR_WAIT_HOST_STOP_MINUTES, PR_WAIT_MARGIN_MINUTES } = await import('../src/commands/pr-wait.js');
  expect(CI_LIMIT_MS).toBeLessThanOrEqual((PR_WAIT_HOST_STOP_MINUTES - PR_WAIT_MARGIN_MINUTES) * MIN);
  expect(CI_LIMIT_MS).toBeGreaterThan(41 * MIN);
});
