// D-01 of Phase 18 (mechanism M1): this repository's accord job runs no test suite. It waits for the
// Node 24 test job of the ci workflow on the same head commit, downloads that job's junit report to
// `tests.report`, and lets `gate done` read it. Two kinds of case live here:
//   1. shape cases: the real workflow files are parsed, never re-typed (a copy proves only that the
//      copy is right), and the pieces that must stay equal across the two files are compared with each other;
//   2. executed cases: the `run:` body of the report step is lifted out of the real accord.yml by the
//      step's name and run VERBATIM under bash, with a stub named `gh` first on PATH, so no text is
//      substituted and nothing reaches the network. The stub records its argv in calls.log, which is how
//      "which runs were asked about, which artifact was downloaded" become assertions.
// Every expression of the workflow reaches the script through the step's `env:`; the executed cases
// replace only those values (token, repository, head sha) with test values, as a runner would supply them.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

// Narrow local shapes: the documents are data, not a typed API.
interface Step {
  name?: string;
  if?: string;
  shell?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  env?: Record<string, unknown>;
}
interface Job {
  name?: string;
  'timeout-minutes'?: number;
  permissions?: unknown;
  steps: Step[];
}
interface Workflow {
  permissions?: Record<string, string>;
  concurrency?: { group?: string; 'cancel-in-progress'?: boolean };
  jobs: Record<string, Job>;
}

function fileOf(path: string): string {
  return fileURLToPath(new URL(`../../../${path}`, import.meta.url));
}
function load(path: string): Workflow {
  return parse(readFileSync(fileOf(path), 'utf8')) as Workflow;
}

const accord = load('.github/workflows/accord.yml');
const config = parse(readFileSync(fileOf('accord/config.yml'), 'utf8')) as { tests: { report: string } };

const STEP_NAME = 'report of the ci test job (tests.report)';
const accordSteps = accord.jobs.accord.steps;
const reportSteps = accordSteps.filter((s) => s.name === STEP_NAME);
const REPORT_STEP: Step = reportSteps[0] ?? { env: {}, run: '' };

const SHA = 'a'.repeat(40);
const OTHER_SHA = 'b'.repeat(40);
const CI_JOB = 'test (ubuntu-latest, 24, 1/1)';
const JUNIT3 =
  '<?xml version="1.0" encoding="UTF-8" ?>\n<testsuites>\n<testsuite name="a" tests="3">\n' +
  '<testcase classname="a" name="one"></testcase>\n<testcase classname="a" name="two"></testcase>\n' +
  '<testcase classname="a" name="three"></testcase>\n</testsuite>\n</testsuites>\n';

describe('the accord job reads the ci test job report (D-01, M1)', () => {
  it('risk:regression the report step sits after npm rebuild and before lint and gate, and no step of accord.yml runs a suite', () => {
    expect(reportSteps, 'exactly one report step').toHaveLength(1);
    const rebuild = accordSteps.findIndex((s) => s.run === 'npm rebuild');
    const gate = accordSteps.findIndex((s) => s.name === 'lint and gate');
    const at = accordSteps.indexOf(REPORT_STEP);
    expect(rebuild).toBeGreaterThanOrEqual(0);
    expect(at).toBeGreaterThan(rebuild);
    expect(gate).toBeGreaterThan(at);
    expect(accordSteps.filter((s) => s.name === 'lint and gate')).toHaveLength(1);
    for (const step of accordSteps) {
      expect(step.run ?? '', `step ${step.name ?? step.run}`).not.toMatch(/vitest|npm test/);
    }
    expect(REPORT_STEP.shell).toBe('bash');
  });

  it('risk:security the report step takes every expression through env and its run body holds none', () => {
    expect(REPORT_STEP.run ?? '').not.toContain('${{');
    expect(REPORT_STEP.env).toEqual({
      GH_TOKEN: '${{ github.token }}',
      REPO: '${{ github.repository }}',
      HEAD_SHA: '${{ github.event.pull_request.head.sha }}',
      CI_JOB,
      ARTIFACT: 'junit-node24',
      REPORT: config.tests.report,
      WAIT_SECONDS: expect.anything(),
      POLL_SECONDS: expect.anything(),
      GH_TIMEOUT: expect.anything(),
    });
    expect(config.tests.report).toBe('node_modules/.cache/accord/junit.xml');
  });

  it('risk:resource the wait plus one poll plus the setup and gate allowance fits the job limit (edge CI-01 precision)', () => {
    const env = REPORT_STEP.env ?? {};
    const wait = Number(env.WAIT_SECONDS);
    const poll = Number(env.POLL_SECONDS);
    const limit = (accord.jobs.accord['timeout-minutes'] ?? 0) * 60;
    expect(wait).toBeGreaterThan(0);
    expect(poll).toBeGreaterThan(0);
    // 300 s: checkout, setup-node, npm ci, build and rebuild before the step (about 45 s measured), then the
    // download, lint and gate after it. The sum bounds the whole job, not only this step.
    expect(wait + poll + 300).toBeLessThanOrEqual(limit);
    // A gh call that hangs is cut at GH_TIMEOUT. The last call can start just before the deadline and be cut, then
    // one poll sleep follows: the wait can overshoot by that much, and setup (45 s measured) and the download, lint
    // and gate after it still fit.
    const ghTimeout = Number(env.GH_TIMEOUT);
    expect(ghTimeout).toBeGreaterThan(0);
    expect(wait + 1 + ghTimeout + poll + 120).toBeLessThanOrEqual(limit);
  });

  it('risk:resource a new push to a pull request cancels the accord run of its previous push (edge CI-01 concurrency)', () => {
    expect(accord.concurrency).toEqual({ group: 'accord-${{ github.workflow }}-${{ github.ref }}', 'cancel-in-progress': true });
  });
});

const ci = load('.github/workflows/ci.yml');
const ciTestJob = ci.jobs.test;
const ciSteps = ciTestJob.steps;
const ciRunStep = ciSteps.find((s) => (s.run ?? '').startsWith('npm test')) ?? { run: '' };
const ciUpload = ciSteps.at(-1) ?? { run: '' };

/** The name template of ci's test job, rendered for Node 24 and its one matrix target. */
function renderedJobName(): string {
  const template = ciTestJob.name ?? '';
  const matrix = (ciTestJob as unknown as { strategy: { matrix: { node: number[]; target: Array<Record<string, unknown>> } } }).strategy.matrix;
  expect(matrix.target, 'one target, so the rendered name is one name').toHaveLength(1);
  const values: Record<string, unknown> = { node: 24, ...Object.fromEntries(Object.entries(matrix.target[0]).map(([k, v]) => [`target.${k}`, v])) };
  return template.replace(/\$\{\{\s*matrix\.([a-z.]+)\s*\}\}/g, (_all, key: string) => String(values[key]));
}

describe('ci uploads the Node 24 report the accord job downloads (D-01, F4, F6)', () => {
  it('risk:regression ci tests the head commit, writes the junit report and uploads it for Node 24 on pull requests, also when tests fail', () => {
    expect(ciSteps[0].uses).toBe('actions/checkout@v7');
    expect(ciSteps[0].with).toEqual({ ref: '${{ github.event.pull_request.head.sha || github.sha }}' });
    expect(ciRunStep.env).toEqual({ SHARD: '${{ matrix.target.shard }}/${{ matrix.target.of }}' });
    expect(ciRunStep.run).toBe(
      `npm test -- --shard="$SHARD" --reporter=default --reporter=junit --outputFile.junit=${config.tests.report}`,
    );
    expect(ciSteps.at(-2)).toBe(ciRunStep);
    expect(ciUpload.uses).toBe('actions/upload-artifact@v7');
    const condition = ciUpload.if ?? '';
    expect(condition).toContain('!cancelled()');
    expect(condition).toContain('matrix.node == 24');
    expect(condition).toContain("github.event_name == 'pull_request'");
    expect(condition, 'always() would upload a partial report from a cancelled run').not.toContain('always()');
    expect(ciUpload.with).toEqual({
      name: 'junit-node24',
      path: config.tests.report,
      'include-hidden-files': true,
      'if-no-files-found': 'warn',
      'retention-days': 7,
    });
  });

  it('risk:security the accord token is contents read and actions read only, and no run body of accord.yml or of ci test job holds an expression', () => {
    expect(accord.permissions).toEqual({ contents: 'read', actions: 'read' });
    for (const job of Object.values(accord.jobs)) expect(job.permissions).toBeUndefined();
    for (const step of accordSteps) {
      expect(step.run ?? '', `accord step ${step.name ?? step.run}`).not.toMatch(/vitest|npm test|\$\{\{/);
    }
    for (const step of ciSteps) expect(step.run ?? '', `ci test step ${step.name ?? step.run}`).not.toContain('${{');
    const checkout = accordSteps.find((s) => (s.uses ?? '').startsWith('actions/checkout@'));
    expect(checkout?.with).toMatchObject({ 'fetch-depth': 0, ref: '${{ github.event.pull_request.head.sha }}' });
  });

  it('risk:regression the report step and the ci test job agree on the job name, the artifact name and the report path', () => {
    const env = REPORT_STEP.env ?? {};
    expect(env.CI_JOB).toBe(renderedJobName());
    expect(env.ARTIFACT).toBe((ciUpload.with as Record<string, unknown>).name);
    expect(env.REPORT).toBe((ciUpload.with as Record<string, unknown>).path);
    expect(ciRunStep.run).toContain(`--outputFile.junit=${String(env.REPORT)}`);
    expect(env.REPORT).toBe(config.tests.report);
  });
});

// A-25: one environment knob, because a Windows host whose PATH resolves `bash` to the WSL shim sees a
// different filesystem and would fail for a reason that has nothing to do with the script.
const BASH = process.env.ACCORD_BASH ?? 'bash';
let noBash = false;
try {
  execFileSync(BASH, ['-c', 'exit 0'], { stdio: 'ignore' });
} catch {
  noBash = true;
}

const GH_STUB = [
  '#!/bin/sh',
  "printf '%s\\n' \"$*\" >> calls.log",
  'sub=$2',
  'case "$sub" in',
  '  download)',
  '    rc=0; [ -f gh-download.rc ] && rc=$(cat gh-download.rc)',
  '    if [ "$rc" = 0 ]; then',
  '      dir=; prev=',
  '      for a in "$@"; do [ "$prev" = --dir ] && dir=$a; prev=$a; done',
  '      [ -f gh-download.src ] && cp gh-download.src "$dir/junit.xml"',
  '    fi',
  '    exit "$rc";;',
  '  *)',
  '    # exec: the timeout kills this very process, so no orphan sleep keeps the output pipe open',
  '    [ -f "gh-$sub.sleep" ] && exec sleep "$(cat "gh-$sub.sleep")"',
  '    [ -f "gh-$sub.out" ] && cat "gh-$sub.out"',
  '    rc=0; [ -f "gh-$sub.rc" ] && rc=$(cat "gh-$sub.rc")',
  '    exit "$rc";;',
  'esac',
  '',
].join('\n');

// The step calls `timeout`, a GNU coreutils command the ubuntu runner has and macOS does not. Where the host lacks
// it, a minimal stand-in goes first on PATH: it runs the command, kills it after the given seconds, and exits with
// the command's status (or 143 when it killed it; the step only tests for non-zero). Where the host has the real
// one, nothing is added, so ubuntu keeps exercising the real command. The watcher's output goes to /dev/null so a
// `$(...)` capture ends with the command, not with the watcher's sleep.
const HOST_HAS_TIMEOUT = !noBash && spawnSync(BASH, ['-c', 'command -v timeout'], { stdio: 'ignore' }).status === 0;
const TIMEOUT_SHIM = [
  '#!/bin/sh',
  'secs=$1; shift',
  '"$@" &',
  'pid=$!',
  '( sleep "$secs"; kill "$pid" ) >/dev/null 2>&1 &',
  'watcher=$!',
  'wait "$pid"; rc=$?',
  'kill "$watcher" >/dev/null 2>&1',
  'exit "$rc"',
  '',
].join('\n');

const TEST_VALUES: Record<string, string> = { GH_TOKEN: 'test-token', REPO: 'owner/repo', HEAD_SHA: SHA };

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

interface Result {
  code: number;
  out: string;
  err: string;
  last: string;
  calls: string[];
  dir: string;
  report: string;
  ms: number;
}

/**
 * Run the step's real `run:` body under bash in a fresh folder. `files` are the stub's answers (`gh-list.out`,
 * `gh-view.out`, `gh-view.rc`, `gh-download.rc`, `gh-download.src`) and any file the case wants in place before the
 * run; `env` overrides the step's env values (the wait and poll seconds, mostly). `process.env` is never mutated.
 */
function runStep(files: Record<string, string>, env: Record<string, string> = {}): Result {
  const dir = mkdtempSync(join(tmpdir(), 'ci-report-'));
  folders.push(dir);
  const bin = join(dir, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'gh'), GH_STUB);
  chmodSync(join(bin, 'gh'), 0o755);
  if (!HOST_HAS_TIMEOUT) {
    writeFileSync(join(bin, 'timeout'), TIMEOUT_SHIM);
    chmodSync(join(bin, 'timeout'), 0o755);
  }
  writeFileSync(join(dir, 'script.sh'), REPORT_STEP.run ?? '');
  writeFileSync(join(dir, 'calls.log'), '');
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  const stepEnv: Record<string, string> = {};
  for (const [key, value] of Object.entries(REPORT_STEP.env ?? {})) {
    const text = String(value);
    if (text.includes('${{')) {
      const test = TEST_VALUES[key];
      if (test === undefined) throw new Error(`no test value for ${key}`);
      stepEnv[key] = test;
    } else {
      stepEnv[key] = text;
    }
  }
  const options = {
    cwd: dir,
    encoding: 'utf8' as const,
    env: {
      ...process.env,
      ...stepEnv,
      ...env,
      PATH: [bin, dirname(process.execPath), process.env.PATH ?? ''].join(delimiter),
    },
  };
  let code = 0;
  let out: string;
  let err = '';
  const started = Date.now();
  try {
    out = execFileSync(BASH, ['--noprofile', '--norc', '-eo', 'pipefail', 'script.sh'], options);
  } catch (e) {
    const failure = e as { status?: number; stdout?: string; stderr?: string };
    code = failure.status ?? -1;
    out = String(failure.stdout ?? '');
    err = String(failure.stderr ?? '');
  }
  const ms = Date.now() - started;
  const reportPath = String(stepEnv.REPORT);
  return {
    code,
    out,
    err,
    last: out.trim().split('\n').at(-1) ?? '',
    calls: readFileSync(join(dir, 'calls.log'), 'utf8').split('\n').filter((l) => l !== ''),
    dir,
    report: join(dir, ...reportPath.split('/')),
    ms,
  };
}

const run = (id: number, createdAt: string, headSha = SHA): { databaseId: number; headSha: string; createdAt: string } => ({
  databaseId: id,
  headSha,
  createdAt,
});
const view = (conclusion: string, status = 'completed'): string =>
  JSON.stringify({
    jobs: [
      { name: 'test (ubuntu-latest, 22, 1/1)', status: 'completed', conclusion: 'success' },
      { name: CI_JOB, status, conclusion },
    ],
  });

describe.skipIf(noBash)('the report step, executed against a gh stub (D-01, T-18-08, T-18-12, T-18-13)', { timeout: 120_000 }, () => {
  it('risk:integrity two runs for the head sha: the newest run artifact lands at the report path and the last line counts its test cases', () => {
    const r = runStep({
      'gh-list.out': JSON.stringify([run(111, '2026-12-13T10:00:00Z'), run(222, '2026-12-13T11:00:00Z')]),
      'gh-view.out': view('success'),
      'gh-download.src': JUNIT3,
    });
    expect(r.code, r.out + r.err).toBe(0);
    expect(r.last).toBe(`tests.report: 3 test cases from ci run 222 (${SHA})`);
    expect(existsSync(r.report)).toBe(true);
    expect(readFileSync(r.report, 'utf8')).toBe(JUNIT3);
    const downloads = r.calls.filter((c) => c.startsWith('run download'));
    expect(downloads).toHaveLength(1);
    expect(downloads[0]).toContain('run download 222 ');
    expect(downloads[0]).toContain('--name junit-node24');
    expect(r.out + r.err, 'the token is never printed').not.toContain('test-token');
  });

  it('risk:regression a ci test job that concluded failure is fetched the same way (a failing suite still reaches the gate)', () => {
    const r = runStep({
      'gh-list.out': JSON.stringify([run(333, '2026-12-13T10:00:00Z')]),
      'gh-view.out': view('failure'),
      'gh-download.src': JUNIT3,
    });
    expect(r.code, r.out + r.err).toBe(0);
    expect(r.last).toBe(`tests.report: 3 test cases from ci run 333 (${SHA})`);
    expect(existsSync(r.report)).toBe(true);
  });

  it('risk:security a stale report and only a run of another commit: nothing is downloaded, the stale file is gone, the step still exits 0', () => {
    const r = runStep(
      {
        'gh-list.out': JSON.stringify([run(444, '2026-12-13T10:00:00Z', OTHER_SHA)]),
        'gh-view.out': view('success'),
        'gh-download.src': JUNIT3,
        'node_modules/.cache/accord/junit.xml': JUNIT3.replace(/three/g, 'stale'),
      },
      { WAIT_SECONDS: '2', POLL_SECONDS: '1' },
    );
    expect(r.code, r.out + r.err).toBe(0);
    expect(r.calls.filter((c) => c.startsWith('run download'))).toEqual([]);
    expect(r.calls.filter((c) => c.startsWith('run view'))).toEqual([]);
    expect(existsSync(r.report)).toBe(false);
    expect(r.last).toMatch(/^tests\.report: not fetched \(.+\); gate done reports the report missing$/);
  });

  it('risk:resource a ci test job that concluded cancelled ends the wait on the first poll with no file (edge CI-01 concurrency)', () => {
    const r = runStep({
      'gh-list.out': JSON.stringify([run(555, '2026-12-13T10:00:00Z')]),
      'gh-view.out': view('cancelled'),
      'gh-download.src': JUNIT3,
    });
    expect(r.code, r.out + r.err).toBe(0);
    expect(r.last).toBe('tests.report: not fetched (ci test job cancelled); gate done reports the report missing');
    expect(r.calls.filter((c) => c.startsWith('run list'))).toHaveLength(1);
    expect(r.calls.filter((c) => c.startsWith('run download'))).toEqual([]);
    expect(existsSync(r.report)).toBe(false);
  });

  it('risk:resource a job that stays in_progress ends at the deadline, not after a count of polls (edge CI-01 precision)', () => {
    const r = runStep(
      {
        'gh-list.out': JSON.stringify([run(666, '2026-12-13T10:00:00Z')]),
        'gh-view.out': view('', 'in_progress'),
        'gh-download.src': JUNIT3,
      },
      { WAIT_SECONDS: '3', POLL_SECONDS: '1' },
    );
    expect(r.code, r.out + r.err).toBe(0);
    expect(r.last).toMatch(/^tests\.report: not fetched \(.+\); gate done reports the report missing$/);
    expect(r.ms).toBeGreaterThanOrEqual(2800);
    expect(r.ms).toBeLessThan(30_000);
    expect(r.calls.filter((c) => c.startsWith('run download'))).toEqual([]);
    expect(existsSync(r.report)).toBe(false);
  });

  it('risk:resource a gh call that hangs is cut at GH_TIMEOUT and counts as a failure, so five hung calls end the wait in seconds', () => {
    const r = runStep({ 'gh-list.sleep': '60' }, { WAIT_SECONDS: '120', POLL_SECONDS: '1', GH_TIMEOUT: '1' });
    expect(r.code, r.out + r.err).toBe(0);
    expect(r.calls.filter((c) => c.startsWith('run list'))).toHaveLength(5);
    expect(r.last).toBe('tests.report: not fetched (gh failed 5 times in a row); gate done reports the report missing');
    expect(r.ms).toBeLessThan(40_000);
    expect(existsSync(r.report)).toBe(false);
  });

  it('risk:resource five gh calls failing in a row end the wait early, after exactly five list calls', () => {
    const r = runStep(
      { 'gh-list.rc': '1', 'gh-view.rc': '1', 'gh-download.rc': '1' },
      { WAIT_SECONDS: '60', POLL_SECONDS: '1' },
    );
    expect(r.code, r.out + r.err).toBe(0);
    expect(r.calls.filter((c) => c.startsWith('run list'))).toHaveLength(5);
    expect(r.last).toMatch(/^tests\.report: not fetched \(.+\); gate done reports the report missing$/);
    expect(r.ms).toBeLessThan(30_000);
    expect(existsSync(r.report)).toBe(false);
  });
});
