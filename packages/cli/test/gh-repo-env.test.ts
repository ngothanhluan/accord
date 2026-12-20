// `gh` takes the repository from `GH_REPO`. A call about a declared repository sets it; a call about this repository carries none, whatever the process inherited, so a variable a parent process set never aims this
// repository's calls at another one. `gh` is intercepted (a recorded argv and environment, never a spawn); git stays real in tmp sandboxes. The running release is mocked as 0.34.0.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fakePull, headOf } from './helpers/pr-body.js';
import { opened, withoutDescription } from './helpers/pr-fills.js';
import type { Pull } from './helpers/pr-body.js';
import { cleanup, run } from './helpers/repo.js';
import { ghRun } from '../src/load/gh.js';

vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.34.0' } };
});

interface Opts {
  env?: Record<string, string | undefined>;
}
const gh = vi.hoisted(() => ({
  calls: [] as { args: string[]; opts: Opts }[],
  answer: (() => '') as (args: string[]) => string | Error,
}));
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFileSync: (file: string, args: string[], opts: unknown) => {
      if (file !== 'gh') return (actual.execFileSync as unknown as (...a: unknown[]) => unknown)(file, args, opts);
      gh.calls.push({ args, opts: opts as Opts });
      const out = gh.answer(args);
      if (out instanceof Error) throw out;
      return out;
    },
  };
});

const dirs: string[] = [];
const MERGED = { state: 'MERGED', mergedAt: '2026-11-25T14:40:16Z' };
const was = process.env.GH_REPO;
beforeEach(() => {
  gh.calls.length = 0;
  gh.answer = () => '';
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  if (was === undefined) delete process.env.GH_REPO;
  else process.env.GH_REPO = was;
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

it('risk:security a gh call about this repository runs with no GH_REPO, inherited or passed, and a call about a declared repository runs with that one', () => {
  process.env.GH_REPO = 'other/repo';
  ghRun('.', ['pr', 'view', '1'], {});
  ghRun('.', ['pr', 'view', '2'], { GH_REPO: 'also/elsewhere', gh_repo: 'lower/case' });
  ghRun('.', ['pr', 'view', '3'], {}, 'o/r');
  const names = gh.calls.map((c) => Object.keys(c.opts.env ?? {}).filter((k) => k.toUpperCase() === 'GH_REPO'));
  expect(names).toEqual([[], [], ['GH_REPO']]);
  expect(gh.calls[2].opts.env?.GH_REPO).toBe('o/r');
  expect(gh.calls[2].opts.env?.GH_PROMPT_DISABLED).toBe('1');
});

it('risk:regression accord pr wait on a body written before verify reads no claim from accord\'s own creation-time line, and says only that the block was regenerated', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.spyOn(Atomics, 'wait').mockImplementation((_a, _i, _v, ms) => {
    vi.setSystemTime(Date.now() + Number(ms));
    return 'timed-out';
  });
  const { repo, created } = await opened(dirs, undefined, 'pass');
  const head = headOf(repo);
  const p: Pull = { head, bodies: [withoutDescription(created)], views: [{}, {}, MERGED] };
  const fake = fakePull(p);
  gh.answer = fake.answer;
  const r = await run(['pr', 'wait', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(fake.edits()).toHaveLength(1);
  expect(r.out.split('\n').filter((l) => l.startsWith('pr-wait: body block'))).toEqual([`pr-wait: body block regenerated at ${head.slice(0, 12)}`]);
});
