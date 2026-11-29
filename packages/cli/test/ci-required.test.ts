// Phase 10 D-14, 10-ac-23, T-10-25: `accord ci <id> --required` prints the one line verify-ci.md's Required check gives, from the same reads and match rules, and changes no GitHub setting. `gh` is intercepted as in ci.test.ts: a recorded
// argv array, never a spawn; `git` stays real in tmp sandboxes. The tests state behaviour only: the line, the exit code and which `gh` calls were made.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, commitAll, gitRun, makeLaneRepo, run, writeFiles } from './helpers/repo.js';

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
  vi.restoreAllMocks();
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const ACCORD_YML = 'name: accord\non:\n  pull_request:\njobs:\n  check:\n    name: lint and gate the tickets\n    runs-on: ubuntu-latest\n';
const CI_YML = 'name: ci\non:\n  push:\njobs:\n  test:\n    runs-on: ubuntu-latest\n';
const GATE = "- make it a merge gate as the README's 'Make the accord check a merge gate' section or accord init says";

function sandbox(files: Record<string, string> = { '.github/workflows/accord.yml': ACCORD_YML, '.github/workflows/ci.yml': CI_YML }): { repo: string; sha: string } {
  const repo = makeLaneRepo();
  dirs.push(repo);
  writeFiles(repo, files);
  return { repo, sha: commitAll(repo, 'workflows') };
}

const lines = (out: string): string[] => out.trimEnd().split('\n');
const joined = (): string[] => gh.calls.map((c) => c.args.join(' '));
const RULES = 'repos/{owner}/{repo}/rules/branches/main';
const PROTECTION = 'repos/{owner}/{repo}/branches/main';
const STRICT = 'repos/{owner}/{repo}/branches/main/protection';

/** A fake `gh` for a repository whose default branch is `branch`: the accord run (id 11, one job named `jobName`) is listed on the commit, and the three reads answer as given. */
function github(over: { branch?: string; jobs?: string[]; listed?: boolean; rules?: string | Error; protection?: string | Error; strict?: string | Error } = {}): void {
  const branch = over.branch ?? 'main';
  gh.answer = (args) => {
    if (args[0] === 'run' && args[1] === 'list') return over.listed === false ? '[]' : JSON.stringify([{ databaseId: 11, workflowName: 'accord', status: 'completed', conclusion: 'success' }, { databaseId: 12, workflowName: 'ci', status: 'completed', conclusion: 'success' }]);
    if (args[0] === 'run' && args[1] === 'view') return JSON.stringify({ jobs: (over.jobs ?? ['check']).map((name) => ({ name, conclusion: 'success' })) });
    if (args[0] === 'repo' && args[1] === 'view') return branch + '\n';
    if (args[0] === 'api' && args[1] === RULES) return over.rules ?? '[]';
    if (args[0] === 'api' && args[1] === PROTECTION) return over.protection ?? JSON.stringify({ enabled: false, required_status_checks: { enforcement_level: 'off', contexts: [], checks: [] } });
    if (args[0] === 'api' && args[1] === STRICT) return over.strict ?? new Error('gh: Branch not protected (HTTP 404)');
    return new Error('unexpected gh call: ' + args.join(' '));
  };
}
const rule = (job: string, strict: boolean): string => JSON.stringify([{ type: 'required_status_checks', parameters: { strict_required_status_checks_policy: strict, required_status_checks: [{ context: job }] } }]);

it('risk:regression --required prints the one line, yes and yes, from run view, repo view and three plain gh api reads in order (10-ac-23, D-14)', async () => {
  const { repo, sha } = sandbox();
  github({ jobs: ['check'], rules: rule('check', true) });
  const r = await run(['ci', 'T-1', '--required'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(lines(r.out)).toEqual(['accord check required: yes; branches must be up to date: yes']);
  // the job name comes from the run of the accord workflow on the commit
  expect(joined()).toContain('run view 11 --json jobs');
  expect(joined().some((l) => l.startsWith('run list') && l.includes(`--commit ${sha}`))).toBe(true);
  // the default branch, then the three reads in the order verify-ci.md gives, each a plain read of the one branch
  expect(joined()).toContain('repo view --json defaultBranchRef --jq .defaultBranchRef.name');
  const api = gh.calls.filter((c) => c.args[0] === 'api').map((c) => c.args);
  expect(api).toEqual([['api', RULES], ['api', PROTECTION, '--jq', '.protection'], ['api', STRICT, '--jq', '.required_status_checks.strict']]);
  // nothing outside the five read verbs, and no api call that writes
  expect(gh.calls.every((c) => ['run', 'repo', 'api'].includes(c.args[0]))).toBe(true);
  for (const c of gh.calls) {
    expect(c.args.some((a) => /^(-X|--method|-f|-F|--field|--raw-field|--input)/.test(a))).toBe(false);
    expect(JSON.stringify(c.opts)).not.toMatch(/"shell":\s*true/);
  }
  expect(gitRun(repo, 'status', '--porcelain').trim()).toBe('');
});

it('risk:regression with no accord run on the commit the job name is the one in accord.yml, its name: before its key (10-ac-23, D-14)', async () => {
  const { repo } = sandbox();
  github({ listed: false, rules: rule('lint and gate the tickets', true) });
  const named = await run(['ci', 'T-1', '--required'], repo);
  expect(lines(named.out)).toEqual(['accord check required: yes; branches must be up to date: yes']);
  expect(joined().some((l) => l.startsWith('run view'))).toBe(false);

  gh.calls.length = 0;
  github({ listed: false, rules: rule('check', true) });
  const byKey = await run(['ci', 'T-1', '--required'], repo);
  expect(lines(byKey.out)).toEqual([`accord check required: no; branches must be up to date: yes ${GATE}`]);
});

it('risk:regression a context of the form workflow / job is not the check and both answers are given when either is no (10-ac-23, D-14)', async () => {
  const { repo } = sandbox();
  github({ rules: rule('accord / check', false) });
  const r = await run(['ci', 'T-1', '--required'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(lines(r.out)).toEqual([`accord check required: no; branches must be up to date: no ${GATE}`]);
});

it('risk:security a default branch name that is not of safe characters is never passed to gh and both answers are not checked (10-ac-23, T-10-25)', async () => {
  const { repo } = sandbox();
  github({ branch: 'main; rm -rf' });
  const r = await run(['ci', 'T-1', '--required'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(lines(r.out)).toEqual(['accord check required: not checked (default branch name not usable); branches must be up to date: not checked (default branch name not usable)']);
  expect(gh.calls.filter((c) => c.args[0] === 'api')).toHaveLength(0);
  expect(joined().some((l) => l.includes('rm -rf'))).toBe(false);
});

it('risk:regression a failed read is not checked with the message of gh and never no, and a protected branch whose last read is a 404 needs admin rights (10-ac-23, D-14)', async () => {
  const { repo } = sandbox();
  github({ rules: new Error('gh: HTTP 401: Bad credentials'), protection: new Error('gh: HTTP 401: Bad credentials'), strict: new Error('gh: HTTP 401: Bad credentials') });
  const down = await run(['ci', 'T-1', '--required'], repo);
  expect(down.code, down.out + down.err).toBe(0);
  const line = lines(down.out);
  expect(line).toHaveLength(1);
  expect(line[0]).toMatch(/^accord check required: not checked \(.*401.*\); branches must be up to date: not checked \(.*401.*\)$/);
  expect(line[0]).not.toContain(GATE);

  gh.calls.length = 0;
  github({ protection: JSON.stringify({ enabled: true, required_status_checks: { enforcement_level: 'non_admins', contexts: ['check'], checks: [] } }) });
  const noAdmin = await run(['ci', 'T-1', '--required'], repo);
  expect(lines(noAdmin.out)[0]).toMatch(/^accord check required: yes; branches must be up to date: not checked \(.*admin rights.*\)$/);
});

it('risk:regression gh missing gives the line with not checked and the message, never a no, and exit 0 (10-ac-23, D-14)', async () => {
  const { repo } = sandbox();
  gh.answer = () => Object.assign(new Error('spawnSync gh ENOENT'), { code: 'ENOENT' });
  const r = await run(['ci', 'T-1', '--required'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(lines(r.out)).toHaveLength(1);
  expect(lines(r.out)[0]).toMatch(/^accord check required: not checked \(.*ENOENT.*\); branches must be up to date: not checked \(.*ENOENT.*\)$/);
});

it('risk:regression the accord run with more than one job names no check, so required is not checked and says why (10-ac-23, D-14)', async () => {
  const { repo } = sandbox();
  github({ jobs: ['check', 'extra'], rules: rule('check', true) });
  const r = await run(['ci', 'T-1', '--required'], repo);
  expect(lines(r.out)[0]).toMatch(/^accord check required: not checked \(.*more than one job.*\); branches must be up to date: yes$/);
});
