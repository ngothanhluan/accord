// `accord ci <id> --only-accord` waits for the accord workflow's run alone, judges it by its jobs and ends with the one line verify copies into its report. `gh` is intercepted as in ci.test.ts, so no case reaches
// GitHub; `git` stays real in tmp sandboxes.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, commitAll, makeLaneRepo, run, writeFiles } from './helpers/repo.js';

/** What the fake `gh` answers: a string is stdout, an Error is a failed call. Set per case. */
const gh = vi.hoisted(() => ({
  calls: [] as string[][],
  answer: (() => '') as (args: string[]) => string | Error,
}));
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFileSync: (file: string, args: string[], opts: unknown) => {
      if (file !== 'gh') return (actual.execFileSync as unknown as (...a: unknown[]) => unknown)(file, args, opts);
      gh.calls.push(args);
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
const ACCORD_YML = 'name: accord\non:\n  pull_request:\njobs:\n  check:\n    runs-on: ubuntu-latest\n';
const CI_YML = 'name: ci\non:\n  push:\njobs:\n  test:\n    runs-on: ubuntu-latest\n';

function sandbox(files: Record<string, string> = { '.github/workflows/accord.yml': ACCORD_YML, '.github/workflows/ci.yml': CI_YML }): { repo: string; short: string } {
  const repo = makeLaneRepo();
  dirs.push(repo);
  writeFiles(repo, files);
  return { repo, short: commitAll(repo, 'workflows').slice(0, 7) };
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

const lines = (out: string): string[] => out.trimEnd().split('\n');
const lastLine = (out: string): string => lines(out).at(-1) ?? '';
const waited = (slept: number[]): number => slept.reduce((a, b) => a + b, 0);

interface Listed {
  id?: number;
  name?: string;
  status?: string;
  conclusion?: string;
}
const listed = (...r: Listed[]): string => JSON.stringify(r.map((x) => ({ databaseId: x.id ?? 7, workflowName: x.name ?? 'accord', status: x.status ?? 'completed', conclusion: x.conclusion ?? 'success' })));
const jobs = (...conclusions: string[]): string => JSON.stringify({ jobs: conclusions.map((c) => ({ name: 'check', status: 'completed', conclusion: c })) });
const LOG = (...text: string[]): string => text.map((t) => `check\tlint and gate\t2026-12-24T05:27:14.3475804Z ${t}`).join('\n') + '\n';

/** A `gh` with one answer per read: the run list, the jobs of a run and its failed log. */
function answers(a: { list?: string | Error; jobs?: string | Error; log?: string | Error }): void {
  gh.answer = (args) => {
    if (args[0] === 'run' && args[1] === 'list') return a.list ?? listed({});
    if (args[0] === 'run' && args[1] === 'view' && args.includes('--log-failed')) return a.log ?? LOG('accord/tickets/T-1.md: error ac.missing no criteria');
    if (args[0] === 'run' && args[1] === 'view') return a.jobs ?? jobs('success');
    return new Error('unexpected gh call: ' + args.join(' '));
  };
}

it('risk:regression a passed accord run ends with the passed line, asking gh for the list and the jobs only, and waiting for no other workflow', async () => {
  const { repo, short } = sandbox();
  fakeClock();
  answers({ list: listed({ name: 'ci', id: 3, status: 'in_progress', conclusion: '' }, { id: 7 }) });
  const r = await run(['ci', 'T-1', '--only-accord'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(lastLine(r.out)).toBe(`accord check on ${short}: passed`);
  expect(r.out).not.toContain('run: ');
  expect(gh.calls.map((c) => c.join(' ').replace(/[0-9a-f]{40}/, '<sha>'))).toEqual(['run list --commit <sha> --limit 100 --json databaseId,workflowName,status,conclusion', 'run view 7 --json jobs']);
});

it('risk:regression the wait goes on while the run is not listed or not completed, and takes the newest accord run', async () => {
  const { repo, short } = sandbox({ '.github/workflows/accord.yml': ACCORD_YML });
  const slept = fakeClock();
  let polls = 0;
  answers({});
  const rest = gh.answer;
  gh.answer = (args) => {
    if (args[1] !== 'list') return rest(args);
    polls += 1;
    if (polls === 1) return '[]';
    if (polls === 2) return listed({ id: 5, conclusion: 'cancelled' }, { id: 8, status: 'in_progress', conclusion: '' });
    return listed({ id: 5, conclusion: 'cancelled' }, { id: 8 });
  };
  const r = await run(['ci', 'T-1', '--only-accord'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(lastLine(r.out)).toBe(`accord check on ${short}: passed`);
  expect(slept).toHaveLength(2);
  expect(gh.calls.at(-1)).toEqual(['run', 'view', '8', '--json', 'jobs']);
});

it('risk:regression a failed run prints its id and then the rule ids of the log, each once in log order', async () => {
  const { repo, short } = sandbox();
  fakeClock();
  answers({ list: listed({ id: 42, conclusion: 'failure' }), jobs: jobs('failure'), log: LOG('a.md:1: error ac.missing x', 'a.md: warning lint.sentinel y', 'b.md: error gate.ac-untraced z', 'c.md: error ac.missing again', '##[error]Process completed with exit code 1.') });
  const r = await run(['ci', 'T-1', '--only-accord'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(lines(r.out).slice(-2)).toEqual(['run: 42', `accord check on ${short}: failed: ac.missing, gate.ac-untraced`]);
  expect(gh.calls.at(-1)).toEqual(['run', 'view', '42', '--log-failed']);
});

it('risk:regression a failed log without a rule id gives its failing line, quoted', async () => {
  const { repo, short } = sandbox();
  fakeClock();
  const refusal = 'T-1: an approved or done ticket cannot be deleted before it is dropped - restore the file';
  answers({ jobs: jobs('failure'), log: LOG(refusal, '##[error]Process completed with exit code 1.') });
  const r = await run(['ci', 'T-1', '--only-accord'], repo);
  expect(lines(r.out).slice(-2)).toEqual(['run: 7', `accord check on ${short}: failed: "${refusal}"`]);
});

it('risk:regression a failed log with rule ids and a refusal that has none gives both', async () => {
  const { repo, short } = sandbox();
  fakeClock();
  const refusal = 'accord/archive/T-9.md: a file in accord/archive/ is finished work and is not changed - restore it';
  answers({ jobs: jobs('failure'), log: LOG('a.md:1: error ac.missing x', refusal, '0 errors, 0 warnings', '##[error]Process completed with exit code 1.') });
  const r = await run(['ci', 'T-1', '--only-accord'], repo);
  expect(lines(r.out).slice(-2)).toEqual(['run: 7', `accord check on ${short}: failed: ac.missing; "${refusal}"`]);
});

it.each([
  ['skipped', 'check concluded skipped'],
  ['cancelled', 'check concluded cancelled'],
])('risk:regression a job concluded %s is not checked, naming it, and prints no run id', async (conclusion, reason) => {
  const { repo, short } = sandbox();
  fakeClock();
  answers({ jobs: jobs(conclusion) });
  const r = await run(['ci', 'T-1', '--only-accord'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(lastLine(r.out)).toBe(`accord check on ${short}: not checked: ${reason}`);
  expect(r.out).not.toContain('run: ');
});

it('risk:regression without accord.yml the line says not checked and gh is not asked', async () => {
  const { repo, short } = sandbox({ '.github/workflows/ci.yml': CI_YML });
  const r = await run(['ci', 'T-1', '--only-accord'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toBe(`accord check on ${short}: not checked: no accord workflow\n`);
  expect(gh.calls).toEqual([]);
});

it('risk:regression no accord run within ten minutes is not checked, another workflow run or not', async () => {
  const { repo, short } = sandbox();
  const slept = fakeClock();
  answers({ list: listed({ name: 'ci' }) });
  const r = await run(['ci', 'T-1', '--only-accord'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(lastLine(r.out)).toBe(`accord check on ${short}: not checked: no accord run on ${short} within ten minutes`);
  expect(waited(slept)).toBeGreaterThanOrEqual(10 * MIN);
  expect(waited(slept)).toBeLessThan(12 * MIN);
});

it('risk:regression a run not completed thirty minutes after it was first seen is not checked', async () => {
  const { repo, short } = sandbox();
  const slept = fakeClock();
  answers({ list: listed({ status: 'queued', conclusion: '' }) });
  const r = await run(['ci', 'T-1', '--only-accord'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(lastLine(r.out)).toBe(`accord check on ${short}: not checked: still running after thirty minutes`);
  expect(waited(slept)).toBeGreaterThanOrEqual(30 * MIN);
  expect(waited(slept)).toBeLessThan(32 * MIN);
});

it('risk:data-loss a job list that cannot be read is not checked, never passed', async () => {
  const { repo, short } = sandbox();
  fakeClock();
  for (const bad of [new Error('HTTP 502: bad gateway'), 'not json', '{}']) {
    answers({ jobs: bad });
    const r = await run(['ci', 'T-1', '--only-accord'], repo);
    expect(r.code, r.out + r.err).toBe(0);
    expect(lastLine(r.out).startsWith(`accord check on ${short}: not checked: `), r.out).toBe(true);
    expect(r.out).not.toContain('passed');
  }
});

it('risk:data-loss a failed run whose log cannot be read is failed with a note, never passed', async () => {
  const { repo, short } = sandbox();
  fakeClock();
  answers({ jobs: jobs('failure'), log: new Error('log not found') });
  const r = await run(['ci', 'T-1', '--only-accord'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(lines(r.out).slice(-2)).toEqual(['run: 7', `accord check on ${short}: failed: (the log could not be read)`]);
});

it('risk:security no control character or escape sequence of the log reaches the terminal', async () => {
  const { repo, short } = sandbox();
  fakeClock();
  answers({ jobs: jobs('failure'), log: LOG('\u001b]0;owned\u0007\u001b[2J\u009b31mred\u202e text', '##[error]Process completed with exit code 1.') });
  const r = await run(['ci', 'T-1', '--only-accord'], repo);
  expect(lastLine(r.out)).toBe(`accord check on ${short}: failed: "red text"`);
  expect(/[^\P{Cc}\n]|\p{Cf}/u.test(r.out)).toBe(false);
});

it.each(['--with-accord', '--required'])('risk:regression %s beside --only-accord is a usage error before gh is asked', async (flag) => {
  const { repo } = sandbox();
  const r = await run(['ci', 'T-1', '--only-accord', flag], repo);
  expect(r.code, r.out + r.err).toBe(2);
  expect(r.err).toContain('--only-accord');
  expect(r.err).toContain(flag);
  expect(gh.calls).toEqual([]);
});

it.each([
  ['gh is missing', Object.assign(new Error('spawn gh ENOENT'), { code: 'ENOENT' }), 'spawn gh ENOENT'],
  ['gh is logged out', Object.assign(new Error('Command failed'), { stderr: 'To get started with GitHub CLI, please run:  gh auth login\n' }), 'To get started with GitHub CLI, please run:  gh auth login'],
])('risk:regression when %s the line is ci: unavailable with exit 2', async (_name, error, said) => {
  const { repo } = sandbox();
  answers({ list: error });
  const r = await run(['ci', 'T-1', '--only-accord'], repo);
  expect(r.code, r.out + r.err).toBe(2);
  expect(lastLine(r.out)).toBe(`ci: unavailable: ${said}`);
});
