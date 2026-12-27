// CLI-02, the behavioural half: the `run:` body of the workflow `accord init` emits is EXECUTED here,
// not grepped. Before this file the no-ticket branch (D-138), the `--diff-filter=d` exclusion (A-09),
// the `[^/]+` level bound and the `code` accumulator (A-10) had never run inside `npm test` — a shell
// script asserted by substring is a script nobody has run.
//
// Three properties make the assertions mean what they say:
//   1. The script is lifted out of the emitted document (`initFiles` -> `parse` -> the one step with a
//      `run`), never re-typed. A re-typed copy proves only that the copy works.
//   2. It runs VERBATIM. The two `npx --yes <pkg>@<version>` invocations are intercepted by a stub
//      named `npx` placed first on `PATH` (A-24), so no text is substituted and nothing reaches the
//      network. The stub records its argv, which is how "which invocations were made, in which order"
//      becomes an assertion rather than a hope.
//   3. `BASE` arrives through the environment, exactly as the emitted `env:` mapping supplies it on a
//      runner — T-07-11's mitigation exercised rather than described.
//
// A script that calls `accord gate deletions` gets the built command for that one call, whichever copy of the script it is, since the answer is the command's.
//
// The last two cases go further than the plan's stub (07-03 F-3: a stub proves the shell logic, not
// that the real binary matches the script's assumptions about its arguments and exit codes). There the
// stub forwards to the built `dist/cli.js` under `node`, so the real `accord lint` and the real
// `accord gate done <id>` run — still no `npx`, still no network.
import { execFile, execFileSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { initFiles } from '@accord-dev/accord-core';
import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import pkg from '../package.json' with { type: 'json' };
import { cleanup, commitAll, commitMsg, gitRun, makeEmptyRepo, mergeMsg, writeFiles } from './helpers/repo.js';
import { CONFIG, REPORT, done, junit } from '../../../test/helpers/lane.js';
import type { Files } from '../../../test/helpers/lane.js';

// Narrow local shapes, as in core/test/scaffold.test.ts: the document is data, not a typed API.
interface Step {
  run?: string;
}
interface Workflow {
  jobs: { accord: { steps: Step[] } };
}

/**
 * The script the emitted workflow carries, taken from the document rather than from a literal.
 *
 * `toBe(1)` on the count, not `find`: a future split into two `run:` steps must fail loudly here
 * rather than silently leave half the script untested.
 */
function scriptOf(yml: string): string {
  const steps = (parse(yml) as unknown as Workflow).jobs.accord.steps.filter((s) => s.run !== undefined);
  expect(steps.length, 'exactly one step carries a run: body').toBe(1);
  return steps[0].run as string;
}

const SCRIPT = scriptOf(
  initFiles({ name: pkg.name, version: pkg.version }).find((f) => f.path === '.github/workflows/accord.yml')
    ?.text ?? '',
);

// Read out of the script, never re-typed: the claim is "it prints the line it carries", and 07-03's
// shape test already pins the wording.
const NOTHING_TO_GATE = (/echo "([^"]*nothing to gate)"/.exec(SCRIPT) ?? [])[1] ?? '';

// A-25: one environment knob, because a Windows host whose PATH resolves `bash` to the WSL shim sees a
// different filesystem and would fail for a reason that has nothing to do with the script.
const BASH = process.env.ACCORD_BASH ?? 'bash';
let noBash = false;
try {
  execFileSync(BASH, ['-c', 'exit 0'], { stdio: 'ignore' });
} catch {
  noBash = true;
}

const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));

// The release that ships `accord gate deletions`: this repository's committed workflow holds the shell of the release it pins until that pin reaches this version.
const DELETIONS_FROM = '0.39.0';
const asksCommand = (script: string): boolean => script.includes(' gate deletions --base "$BASE"');
const DELETIONS_CALL = / gate deletions /;
/** The line the command prints when it refuses nothing, which the shell it replaces did not print. */
const NONE_DELETED = 'no approved or done ticket is deleted';

const repos: string[] = [];
afterEach(() => {
  for (const repo of repos.splice(0)) cleanup(repo);
});

// Ticket texts shared by the cases. The draft carries a commented `# approved_hash:` line and no key.
const DRAFT_TICKET = '---\nid: DRAFT-1\nstatus: draft\n# approved_hash:\n# ac_hash:\n---\n\n## Intent\nwhy\n';
const APPROVED_TICKET =
  '---\nid: OLD-1\nstatus: open\napproved_hash: "fnv1a64:0000000000000000"\n---\n\n## Intent\nold\n';
const CODE = 'export const a = 1;\n';
const FLOW_TICKET =
  '---\n{id: OLD-1, status: open, approved_hash: "fnv1a64:0000000000000000"}\n---\n\n## Intent\nold\n';

function write(repo: string, path: string, text: string): void {
  const file = join(repo, ...path.split('/'));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/**
 * A sandbox whose base commit holds one ticket and one doc, plus whatever `change` does on top of it,
 * committed. Both shas come from `commitAll`, so no test body calls git itself — the helper's refusal
 * to run git outside a temporary directory is what keeps a missing `cwd` off the author's tree (T-07-31).
 */
function sandbox(
  change: (repo: string) => void,
  seed?: (repo: string) => void,
): { repo: string; base: string } {
  const repo = makeEmptyRepo();
  repos.push(repo);
  write(repo, 'accord/tickets/OLD-1.md', APPROVED_TICKET);
  write(repo, 'docs/readme.md', 'base\n');
  seed?.(repo);
  const base = commitAll(repo);
  change(repo);
  commitAll(repo);
  return { repo, base };
}

// The stub-run fixtures of the gating cases, at module level so the test for the workflow of this
// repository replays the very cases the tests of the emitted script run.
interface Case {
  change: (repo: string) => void;
  seed?: (repo: string) => void;
  fail?: string;
  base?: string;
}
const NO_KEY_TICKET = '---\nid: OLD-1\nstatus: open\n---\n\n## Intent\nold\n';
const addDrafts = (r: string): void => {
  write(r, 'accord/tickets/ST-8.md', DRAFT_TICKET);
  write(r, 'accord/tickets/ST-9.md', DRAFT_TICKET);
};
const UNAPPROVED: Case[] = [
  { change: addDrafts },
  {
    change: (r) => write(r, 'accord/tickets/DRAFT-1.md', DRAFT_TICKET + 'more\n'),
    seed: (r) => write(r, 'accord/tickets/DRAFT-1.md', DRAFT_TICKET),
  },
  { change: addDrafts, fail: 'lint' },
];
const droppedText = (statusLine: string): string =>
  `---\nid: OLD-1\n${statusLine}\napproved_hash: "fnv1a64:0000000000000000"\n---\n\n## Intent\nold\n\n## Dropped\nsuperseded by NEW-2\n`;
// `* -text` keeps the CR byte through `git add -A` under core.autocrlf=true.
const keepCr = (r: string): void => write(r, '.gitattributes', '* -text\n');
const DROPPED: Case[] = ['status: "dropped"   # superseded by NEW-2\r', 'status:\tdropped '].map((line) => ({
  change: (r: string) => write(r, 'accord/tickets/OLD-1.md', droppedText(line)),
  seed: keepCr,
}));
// A nested status under another key is not the ticket's status: the approved ticket is still gated.
const NESTED_STATUS: Case = {
  change: (r) =>
    write(r, 'accord/tickets/OLD-1.md', APPROVED_TICKET.replace('---\n\n', 'notes:\n  status: dropped\n---\n\n')),
};
const GATED: Array<Case & { id: string }> = [
  {
    id: 'ST-8',
    change: (r) => {
      write(r, 'accord/tickets/ST-8.md', DRAFT_TICKET);
      write(r, 'src/app.ts', CODE);
    },
  },
  { id: 'NEW-1', change: (r) => write(r, 'accord/tickets/NEW-1.md', APPROVED_TICKET.replace('OLD-1', 'NEW-1')) },
  { id: 'OLD-1', change: (r) => write(r, 'accord/tickets/OLD-1.md', NO_KEY_TICKET), fail: 'OLD-1' },
];

const rmOld = (r: string): void => rmSync(join(r, 'accord', 'tickets', 'OLD-1.md'));
const DELETED_APPROVED: Case[] = [
  { change: rmOld },
  {
    seed: (r) =>
      write(r, 'accord/tickets/OLD-1.md', '---\nid: OLD-1\nstatus: open\nlane: S\nac_hash: "fnv1a64:0000000000000000"\n---\n\n## Understood\nx\n'),
    change: rmOld,
  },
  {
    change: (r) => {
      rmOld(r);
      // an edited copy is not the archive move (an identical one is, and passes)
      write(r, 'accord/archive/OLD-1.md', APPROVED_TICKET + 'edited\n');
    },
  },
];
const DELETED_FREE: Case[] = [
  { seed: (r) => write(r, 'accord/tickets/OLD-1.md', droppedText('status: dropped')), change: rmOld },
  {
    seed: (r) => {
      write(r, 'accord/tickets/OLD-1.md', NO_KEY_TICKET);
      write(r, 'accord/tickets/OLD-1/plan.md', '# Plan\n');
    },
    change: (r) => {
      rmOld(r);
      rmSync(join(r, 'accord', 'tickets', 'OLD-1'), { recursive: true });
    },
  },
];

const SWAP_CHANGE = (r: string): void => {
  rmOld(r);
  write(r, 'accord/tickets/NEW-3.md', DRAFT_TICKET.replace('DRAFT-1', 'NEW-3'));
};
const SWAP: Case[] = [{ change: SWAP_CHANGE, fail: 'NEW-3' }];
// A deletion that is allowed (the ticket was dropped) still counts as code, so the draft beside it is gated.
const ALLOWED_BESIDE_DRAFT: Case = {
  seed: (r) => write(r, 'accord/tickets/OLD-1.md', droppedText('status: dropped')),
  change: (r) => {
    rmOld(r);
    write(r, 'accord/tickets/ST-8.md', DRAFT_TICKET);
  },
};
// A comment spanning lines is a reason the script's awk cannot settle.
const UNREADABLE_REASON: Case = {
  seed: (r) =>
    write(
      r,
      'accord/tickets/OLD-1.md',
      droppedText('status: dropped').replace('superseded by NEW-2\n', 'superseded by NEW-2\n<!-- note\nspanning lines -->\n'),
    ),
  change: rmOld,
};
// D-23: a pull request that changes only a record under a ticket's folder gates that ticket; the ticket file is approved at the base.
const SIGNUP_APPROVED = APPROVED_TICKET.replace('OLD-1', 'SIGNUP-1');
const seedSignup = (r: string): void => write(r, 'accord/tickets/SIGNUP-1.md', SIGNUP_APPROVED);
const FOLDER: Case[] = [
  { seed: seedSignup, change: (r) => write(r, 'accord/tickets/SIGNUP-1/verification.md', 'v\n') },
  {
    seed: seedSignup,
    change: (r) => {
      write(r, 'accord/tickets/SIGNUP-1.md', SIGNUP_APPROVED + 'more\n');
      write(r, 'accord/tickets/SIGNUP-1/plan.md', 'p\n');
      write(r, 'accord/tickets/SIGNUP-1/ledger.md', 'l\n');
    },
  },
  {
    seed: (r) => {
      seedSignup(r);
      write(r, 'accord/tickets/SIGNUP-1/plan.md', 'p\n');
    },
    change: (r) => rmSync(join(r, 'accord', 'tickets', 'SIGNUP-1', 'plan.md')),
  },
  // a folder whose ticket file is not in HEAD gates nothing
  { change: (r) => write(r, 'accord/tickets/GHOST-1/plan.md', 'p\n') },
  // a name with a space and a non-ASCII letter is one id, never split or evaluated (T-15-04)
  {
    seed: (r) => write(r, 'accord/tickets/ÉTÉ 1.md', APPROVED_TICKET.replace('OLD-1', 'ÉTÉ 1')),
    change: (r) => write(r, 'accord/tickets/ÉTÉ 1/plan.md', 'p\n'),
  },
  {
    seed: (r) => write(r, 'accord/tickets/X-1.md', APPROVED_TICKET.replace('OLD-1', 'X-1')),
    change: (r) => write(r, 'accord/tickets/X-1/$(touch pwned)`id`.md', 'p\n'),
  },
];
const BOTH_FAIL: Case = {
  change: (r) => {
    write(r, 'accord/tickets/SIGNUP-1.md', 'id: SIGNUP-1\n');
    write(r, 'accord/tickets/SIGNUP-2.md', 'id: SIGNUP-2\n');
    write(r, 'src/app.ts', CODE);
  },
  fail: 'lint SIGNUP-1',
};
// A commit the repository does not hold, so every diff against it fails.
const BAD_BASE: Case = { change: (r) => write(r, 'docs/note.md', 'new\n'), base: '0'.repeat(40) };

interface Run {
  code: number;
  out: string;
  err: string;
  /** The invocations the stub recorded, with the `--base <sha>` of the lint call set aside so both copies of the script compare equal. */
  calls: string[];
  /** The same invocations as the stub recorded them. */
  rawCalls: string[];
}

interface RunOpts {
  base: string;
  script?: string;
  fail?: string;
  forward?: boolean;
  headRef?: string;
  /** Make the stub answer the deletion check itself: that nothing is refused, for a case that runs the script many times over a branch that deletes nothing; with exit 2; or as a command that cannot start. */
  deletions?: 'none' | 'exit2' | 'missing';
}

/**
 * Run the script in the sandbox with `npx` shadowed.
 *
 * `fail` names the LAST argument of the invocation the stub should fail — `lint` for the lint call,
 * the ticket id for a `gate done` call. `forward` swaps the recording stub for one that also execs the
 * built CLI, so the case drives the real binary.
 *
 * `PATH` is built into the `env` object passed to `execFileSync` and `process.env` is never mutated, so
 * a parallel test file cannot inherit the stub (T-07-32).
 */
function prepare(
  repo: string,
  opts: RunOpts,
): { cwd: string; encoding: 'utf8'; env: NodeJS.ProcessEnv } {
  const script = opts.script ?? SCRIPT;
  const bin = join(repo, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(repo, 'script.sh'), script);
  writeFileSync(
    join(bin, 'npx'),
    opts.forward === true
      ? '#!/bin/sh\n' +
          'printf \'%s\\n\' "$*" >> "$ACCORD_STUB_LOG"\n' +
          '# Drop `--yes <pkg>@<version>` and hand the rest to the built CLI: the real binary, no registry.\n' +
          'shift 2\n' +
          'exec node "$ACCORD_CLI" "$@"\n'
      : '#!/bin/sh\n' +
          'printf \'%s\\n\' "$*" >> "$ACCORD_STUB_LOG"\n' +
          '# the last argument names the invocation; the `--base <rev>` pair of the lint call is no part of its name\n' +
          'last=\nskip=0\nfor a in "$@"; do if [ "$skip" = 1 ]; then skip=0; continue; fi; if [ "$a" = --base ]; then skip=1; continue; fi; last=$a; done\n' +
          'if [ "$3 $4" = "gate deletions" ]; then\n' +
          '  case "$ACCORD_STUB_DELETIONS" in none) echo "' + NONE_DELETED + '"; exit 0;; exit2) exit 2;; missing) exec accord-no-such-command;; esac\n' +
          '  shift 2\n' +
          '  exec node "$ACCORD_CLI" "$@"\n' +
          'fi\n' +
          'printf \'npx stub: %s\\n\' "$*"\n' +
          'for f in $ACCORD_STUB_FAIL; do if [ "$last" = "$f" ]; then printf \'npx stub failed: %s\\n\' "$*"; exit 1; fi; done\nexit 0\n',
  );
  chmodSync(join(bin, 'npx'), 0o755);
  writeFileSync(join(repo, 'calls.log'), '');

  // Relative paths for the script and the log: the shell resolves both against `cwd`, so no Windows
  // path ever reaches a POSIX redirect.
  const env = {
    ...process.env,
    PATH: bin + delimiter + (process.env.PATH ?? ''),
    BASE: opts.base,
    ...(opts.headRef === undefined ? {} : { HEAD_REF: opts.headRef }),
    ACCORD_STUB_LOG: 'calls.log',
    ACCORD_STUB_FAIL: opts.fail ?? '',
    ACCORD_STUB_DELETIONS: opts.deletions ?? '',
    ACCORD_CLI: CLI,
  };
  return { cwd: repo, encoding: 'utf8' as const, env };
}

function rawCallsOf(repo: string): string[] {
  return readFileSync(join(repo, 'calls.log'), 'utf8')
    .split('\n')
    .filter((l) => l !== '');
}

/** A lint or `gate done` call without its closing `--base <sha>` argument, the form every comparison between the two copies of the script reads. */
const withoutBase = (call: string): string => call.replace(/ --base \S+$/, '');

/**
 * What the run recorded. The script `accord init` writes passes `--base <the BASE it was given>` to every lint call and every `gate done` call it makes, and that is checked here for every run of it;
 * this repository's committed copy runs a pinned older release and passes none until its pin moves, so both are compared with the argument set aside.
 */
function recorded(repo: string, base: string, script: string | undefined): { calls: string[]; rawCalls: string[] } {
  const rawCalls = rawCallsOf(repo);
  // Every copy that asks passes the base it was given.
  for (const call of rawCalls.filter((c) => DELETIONS_CALL.test(c))) expect(call.endsWith(` gate deletions --base ${base}`), call).toBe(true);
  if ((script ?? SCRIPT) === SCRIPT) {
    for (const call of rawCalls) {
      if (/^--yes \S+ lint( |$)/.test(call)) expect(call.endsWith(` lint --base ${base}`), call).toBe(true);
      if (/^--yes \S+ gate done /.test(call)) expect(call.endsWith(` --base ${base}`), call).toBe(true);
    }
  }
  return { calls: rawCalls.filter((c) => !DELETIONS_CALL.test(c)).map(withoutBase), rawCalls };
}

function runScript(repo: string, opts: RunOpts): Run {
  const options = prepare(repo, opts);
  let code = 0;
  let out: string;
  let err = '';
  try {
    out = execFileSync(BASH, ['--noprofile', '--norc', '-eo', 'pipefail', 'script.sh'], options);
  } catch (e) {
    const failure = e as { status?: number; stdout?: string; stderr?: string };
    code = failure.status ?? -1;
    out = String(failure.stdout ?? '');
    err = String(failure.stderr ?? '');
  }
  return { code, out, err, ...recorded(repo, opts.base, opts.script) };
}

const execFileAsync = promisify(execFile);

// A case list starts dozens of scripts at once, and each starts bash, git and node processes. Unbounded, they starved the test file in the
// other fork of a 4-CPU Windows runner for up to 45 s, so at most this many run together and the others wait for their turn.
const SCRIPTS_AT_ONCE = 3;
let free = SCRIPTS_AT_ONCE;
const waiting: Array<() => void> = [];

/** The same run as `runScript`, awaitable, so a case can start its scripts side by side; a run writes only inside its own sandbox. */
async function runScriptAsync(repo: string, opts: RunOpts): Promise<Run> {
  if (free > 0) free--;
  else await new Promise<void>((resolve) => waiting.push(resolve)); // the finished script hands its place over
  try {
    return await startScript(repo, opts);
  } finally {
    const next = waiting.shift();
    if (next === undefined) free++;
    else next();
  }
}

async function startScript(repo: string, opts: RunOpts): Promise<Run> {
  const options = prepare(repo, opts);
  let code = 0;
  let out: string;
  let err = '';
  try {
    out = (await execFileAsync(BASH, ['--noprofile', '--norc', '-eo', 'pipefail', 'script.sh'], options)).stdout;
  } catch (e) {
    // execFile reports the exit status in `code`, not `status`.
    const failure = e as { code?: number; stdout?: string; stderr?: string };
    code = typeof failure.code === 'number' ? failure.code : -1;
    out = String(failure.stdout ?? '');
    err = String(failure.stderr ?? '');
  }
  return { code, out, err, ...recorded(repo, opts.base, opts.script) };
}

// Guard the guard, OUTSIDE the skipped describe (T-07-35): on a POSIX host this case fails rather than
// letting the ubuntu CI leg report green having executed nothing.
describe('the emitted workflow script — what is under test', () => {
  it('is a multi-line script lifted from the emitted document, and bash resolved', () => {
    expect(SCRIPT.length).toBeGreaterThan(0);
    expect(SCRIPT.split('\n').length).toBeGreaterThan(1);
    expect(NOTHING_TO_GATE.length, 'no echoed line found in the script').toBeGreaterThan(0);
  });
});

it.skipIf(process.platform === 'win32')('risk:regression bash runs on a posix host so the executed workflow script cases are not skipped there', () => {
  expect(noBash, `${BASH} did not run on a POSIX host; set ACCORD_BASH`).toBe(false);
});

// 8-ac-18 (D-25): a stuck accord job holds the required check of every pull request until GitHub's six-hour default stops it. Both the workflow `accord init` writes
// and this repository's committed copy carry a job timeout, directly under the job's `runs-on:`.
it("risk:resource the generated accord job and this repository's copy stop after 30 minutes (8-ac-18)", () => {
  const generated = initFiles({ name: pkg.name, version: pkg.version }).find((f) => f.path === '.github/workflows/accord.yml')?.text ?? '';
  const own = readFileSync(fileURLToPath(new URL('../../../.github/workflows/accord.yml', import.meta.url)), 'utf8');
  const job = (yml: string): { 'runs-on': string; 'timeout-minutes'?: number } =>
    (parse(yml) as unknown as { jobs: { accord: { 'runs-on': string; 'timeout-minutes'?: number } } }).jobs.accord;
  for (const [what, yml] of [['generated', generated], ['this repository', own]] as const) {
    expect(job(yml)['timeout-minutes'], what).toBe(30);
    expect(yml, what).toContain('    runs-on: ubuntu-latest\n    timeout-minutes: 30\n');
  }
});

// The release that ships the `--base` flags (`lint` and `gate done`). This repository's committed workflow runs the release it pins, so it carries the flag only once its pin reaches
// this version, which is when `accord upgrade` refreshes its `lint and gate` step; the generated script carries it from the start.
const BASE_FLAG_FROM = '0.32.0';
const atLeast = (version: string, from: string): boolean => {
  const [a, b] = [version, from].map((v) => v.split('.').map(Number));
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
};

it('risk:regression the generated script lints against the pull request base and the committed copy does once its pin reaches the release that ships the flag (D-14)', () => {
  expect(SCRIPT).toContain('lint --base "$BASE" || code=1');
  const own = ownScript();
  const pinned = /@accord-dev\/accord@(\d+\.\d+\.\d+)/.exec(own)?.[1] ?? '';
  expect(pinned, 'the committed script names the release it runs').not.toBe('');
  const line = / lint( --base "\$BASE")? \|\| code=1/.exec(own);
  expect(line, 'the committed script makes the lint call').not.toBeNull();
  expect(line?.[1] !== undefined, `the committed copy at ${pinned}`).toBe(atLeast(pinned, BASE_FLAG_FROM));
});

it('risk:regression the generated script gates each ticket against the pull request base and the committed copy does once its pin reaches the release that ships the flag (D-20)', () => {
  const gateLine = /gate done "\$id"[^\n]*$/m;
  expect(gateLine.exec(SCRIPT)?.[0], 'the generated script makes the gate call').toContain(' --base "$BASE" || code=1');
  const own = ownScript();
  const pinned = /@accord-dev\/accord@(\d+\.\d+\.\d+)/.exec(own)?.[1] ?? '';
  const line = gateLine.exec(own)?.[0];
  expect(line, 'the committed script makes the gate call').toBeDefined();
  expect(line?.includes(' --base "$BASE"'), `the committed copy at ${pinned}`).toBe(atLeast(pinned, BASE_FLAG_FROM));
});

it('risk:regression the generated script calls accord gate deletions and the committed copy does once its pin reaches the release that ships it', () => {
  expect(asksCommand(SCRIPT), 'generated').toBe(true);
  const own = ownScript();
  const pinned = /@accord-dev\/accord@(\d+\.\d+\.\d+)/.exec(own)?.[1] ?? '';
  expect(pinned, 'the committed script names the release it runs').not.toBe('');
  expect(asksCommand(own), `the committed copy at ${pinned}`).toBe(atLeast(pinned, DELETIONS_FROM));
});

// Each case spawns git twice and bash once; on Windows, under a full parallel `npm test`, that
// overruns the 5 s default. The budget is generous on purpose — a timeout here reads as a flake, and a
// flaky case is one someone eventually deletes.
describe.skipIf(noBash)('the emitted workflow script — executed', { timeout: 240_000 }, () => {
  it('docs-only diff: says why there is nothing to gate, exits with lint’s code, gates nothing (D-138)', () => {
    const { repo, base } = sandbox((r) => write(r, 'docs/note.md', 'new\n'));
    const result = runScript(repo, { base });
    expect(result.code, result.err).toBe(0);
    expect(result.out).toContain(NOTHING_TO_GATE);
    expect(result.calls.length, result.calls.join(' | ')).toBe(1);
    expect(result.calls[0].endsWith(' lint')).toBe(true);
  });

  it('ticket-adding diff: gates that ticket by the id in its file name (D-137)', () => {
    const { repo, base } = sandbox((r) => {
      write(r, 'accord/tickets/SIGNUP-1.md', 'id: SIGNUP-1\n');
      write(r, 'src/app.ts', CODE);
    });
    const result = runScript(repo, { base });
    expect(result.code, result.err).toBe(0);
    expect(result.calls.length, result.calls.join(' | ')).toBe(2);
    expect(result.calls[0].endsWith(' lint')).toBe(true);
    expect(result.calls[1].endsWith(' gate done SIGNUP-1')).toBe(true);
    expect(result.out).not.toContain(NOTHING_TO_GATE);
  });

  // 8-ac-17 (D-23): git prints a non-ASCII path quoted and octal-escaped (`"accord/tickets/Caf\303\251.md"`) unless
  // core.quotePath is off, and the ticket list's grep then misses it, so the ticket went ungated. The script of the
  // emitted workflow and this repository's committed copy are both run on a branch that adds `Café.md`.
  it('risk:security the generated CI script gates a ticket file with a non-ASCII name (8-ac-17)', () => {
    const yml = readFileSync(fileURLToPath(new URL('../../../.github/workflows/accord.yml', import.meta.url)), 'utf8');
    const ownScript = (
      (parse(yml) as unknown as { jobs: { accord: { steps: Array<Step & { name?: string }> } } }).jobs.accord.steps.find(
        (s) => s.name === 'lint and gate',
      ) as Step
    ).run as string;
    for (const [what, script] of [['generated', SCRIPT], ['this repository', ownScript]] as const) {
      const { repo, base } = sandbox((r) => {
        write(r, 'accord/tickets/Café.md', 'id: Café\n');
        write(r, 'src/app.ts', CODE);
      });
      const result = runScript(repo, { base, script });
      expect(result.code, what + ': ' + result.out + result.err).toBe(0);
      expect(result.calls.length, what + ': ' + result.calls.join(' | ')).toBe(2);
      expect(result.calls[1].endsWith(' gate done Café'), what + ': ' + result.calls.join(' | ')).toBe(true);
    }
    // The generated script reads the list NUL-separated; this repository's committed copy runs the release it pins and takes that form when `accord upgrade` refreshes its step.
    expect(SCRIPT, 'generated lists tickets with quotePath off').toContain('git -c core.quotePath=false diff -z --name-only --diff-filter=d "$BASE"...HEAD');
    expect(ownScript, 'this repository lists tickets with quotePath off').toMatch(/git -c core\.quotePath=false diff (?:-z )?--name-only --diff-filter=d "\$BASE"\.\.\.HEAD/);
  });

  it('a deleted approved ticket not dropped at the base fails naming the ticket and accord drop', () => {
    for (const c of DELETED_APPROVED) {
      const { repo, base } = sandbox(c.change, c.seed);
      const result = runScript(repo, { base });
      expect(result.code, result.out + result.err).toBe(1);
      expect(result.calls.length, result.calls.join(' | ')).toBe(1);
      expect(result.calls[0].endsWith(' lint')).toBe(true);
      for (const part of [
        'OLD-1: an approved or done ticket cannot be deleted before it is dropped',
        "restore the file if this is the ticket's own branch",
        'accord drop OLD-1',
        'merge the pull request of the branch accord drop OLD-1 pushes',
        'merge the default branch into this branch and push',
      ])
        expect(result.out, part).toContain(part);
      expect(result.out).not.toContain(NOTHING_TO_GATE);
    }
  });

  it('a deleted ticket dropped at the base or not approved there passes without gate done', () => {
    for (const c of DELETED_FREE) {
      const { repo, base } = sandbox(c.change, c.seed);
      const result = runScript(repo, { base });
      expect(result.code, result.out + result.err).toBe(0);
      expect(result.calls.length, result.calls.join(' | ')).toBe(1);
      expect(result.calls[0].endsWith(' lint')).toBe(true);
      expect(result.out).toContain(NOTHING_TO_GATE);
    }
  });

  it('a swap of an approved ticket for an unapproved one fails naming the deleted ticket and still gates the new one', () => {
    for (const c of SWAP) {
      const { repo, base } = sandbox(c.change, c.seed);
      const result = runScript(repo, { base, fail: c.fail });
      expect(result.code, result.out + result.err).toBe(1);
      expect(result.out).toContain('OLD-1: an approved or done ticket cannot be deleted before it is dropped');
      expect(result.out).toContain('accord drop OLD-1');
      expect(result.calls.length, result.calls.join(' | ')).toBe(2);
      expect(result.calls[1].endsWith(' gate done NEW-3')).toBe(true);
      expect(result.out).toContain('npx stub: ' + result.calls[1]);
    }
  });

  it('risk:data-loss a deleted ticket dropped at the base with a reason the script cannot read fails naming the Dropped reason fix', () => {
    const { repo, base } = sandbox(UNREADABLE_REASON.change, UNREADABLE_REASON.seed);
    const result = runScript(repo, { base });
    expect(result.code, result.out + result.err).toBe(1);
    expect(result.out).toContain('OLD-1: dropped at the base but its ## Dropped reason cannot be read');
    expect(result.out).not.toContain('accord drop OLD-1');
    expect(result.out).not.toContain(NOTHING_TO_GATE);
  });

  it('risk:data-loss a deletion check that exits 2 or cannot start fails the job, which then does not say there is nothing to gate', () => {
    for (const deletions of ['exit2', 'missing'] as const) {
      const { repo, base } = sandbox((r) => write(r, 'docs/note.md', 'new\n'));
      const result = runScript(repo, { base, deletions });
      expect(result.code, deletions + ': ' + result.out + result.err).toBe(1);
      expect(result.out, deletions).not.toContain(NOTHING_TO_GATE);
      expect(result.rawCalls.filter((c) => DELETIONS_CALL.test(c)).length, deletions).toBe(1);
    }
  });

  it('risk:regression a deleted approved ticket that may be deleted still makes an accord-only pull request count as one with code', () => {
    const { repo, base } = sandbox(ALLOWED_BESIDE_DRAFT.change, ALLOWED_BESIDE_DRAFT.seed);
    const result = runScript(repo, { base });
    expect(result.code, result.out + result.err).toBe(0);
    expect(result.calls.length, result.calls.join(' | ')).toBe(2);
    expect(result.calls[1].endsWith(' gate done ST-8')).toBe(true);
  });

  it('risk:data-loss a failing listing of deleted files fails the check on a line of its own', () => {
    const { repo } = sandbox(BAD_BASE.change);
    const result = runScript(repo, { base: '0'.repeat(40) });
    expect(result.code, result.out + result.err).toBe(1);
    expect(result.out).toContain('could not list the files this pull request deletes');
    expect(result.out).not.toContain(NOTHING_TO_GATE);
  });

  // D-23 (Phase 15, on purpose in place of the pinned case "a nested path is not a ticket"): the folder of a ticket is part of it, so a diff that touches only a record under accord/tickets/<id>/ gates <id>.
  it('risk:regression nested-path diff: accord/tickets/<id>/verification.md gates its ticket once (D-23)', () => {
    const c = FOLDER[0];
    const { repo, base } = sandbox(c.change, c.seed);
    const result = runScript(repo, { base });
    expect(result.code, result.err).toBe(0);
    expect(result.calls.length, result.calls.join(' | ')).toBe(2);
    expect(result.calls[0].endsWith(' lint')).toBe(true);
    expect(result.calls[1].endsWith(' gate done SIGNUP-1')).toBe(true);
  });

  it('risk:regression a done ticket whose file and folder both changed is gated once, and a deleted record gates its ticket (D-23)', () => {
    for (const c of [FOLDER[1], FOLDER[2]]) {
      const { repo, base } = sandbox(c.change, c.seed);
      const result = runScript(repo, { base });
      expect(result.code, result.out + result.err).toBe(0);
      expect(result.calls.length, result.calls.join(' | ')).toBe(2);
      expect(result.calls[1].endsWith(' gate done SIGNUP-1')).toBe(true);
    }
  });

  it('risk:security a folder whose ticket file is not in HEAD gates nothing, and a done ticket path with odd characters is one quoted id (D-23, T-15-04)', () => {
    const ghost = sandbox(FOLDER[3].change, FOLDER[3].seed);
    const none = runScript(ghost.repo, { base: ghost.base });
    expect(none.code, none.out + none.err).toBe(0);
    expect(none.calls.length, none.calls.join(' | ')).toBe(1);
    const odd = sandbox(FOLDER[4].change, FOLDER[4].seed);
    const spaced = runScript(odd.repo, { base: odd.base });
    expect(spaced.code, spaced.out + spaced.err).toBe(0);
    expect(spaced.calls.length, spaced.calls.join(' | ')).toBe(2);
    expect(spaced.calls[1].endsWith(' gate done ÉTÉ 1')).toBe(true);
    const evil = sandbox(FOLDER[5].change, FOLDER[5].seed);
    const quoted = runScript(evil.repo, { base: evil.base });
    expect(quoted.code, quoted.out + quoted.err).toBe(0);
    expect(quoted.calls[1]?.endsWith(' gate done X-1')).toBe(true);
    expect(existsSync(join(evil.repo, 'pwned'))).toBe(false);
  });

  it('a failing gate exits 1 and lint still ran first (A-10)', () => {
    const { repo, base } = sandbox((r) => {
      write(r, 'accord/tickets/SIGNUP-1.md', 'id: SIGNUP-1\n');
      write(r, 'src/app.ts', CODE);
    });
    const result = runScript(repo, { base, fail: 'SIGNUP-1' });
    expect(result.code).toBe(1);
    expect(result.calls.length, result.calls.join(' | ')).toBe(2);
    expect(result.calls[0].endsWith(' lint')).toBe(true);
  });

  it('a failing lint exits 1 and the gates still ran (A-10, the other direction)', () => {
    const { repo, base } = sandbox((r) => {
      write(r, 'accord/tickets/SIGNUP-1.md', 'id: SIGNUP-1\n');
      write(r, 'src/app.ts', CODE);
    });
    const result = runScript(repo, { base, fail: 'lint' });
    expect(result.code).toBe(1);
    expect(result.calls.length, result.calls.join(' | ')).toBe(2);
    expect(result.calls[1].endsWith(' gate done SIGNUP-1')).toBe(true);
  });

  it('unapproved tickets in an accord-only diff: lint runs and no gate done runs and the exit follows lint', async () => {
    const [add, edit, failing] = UNAPPROVED;
    const added = sandbox(add.change, add.seed);
    const edited = sandbox(edit.change, edit.seed);
    const bad = sandbox(failing.change, failing.seed);
    const [r1, r2, r3] = await Promise.all([
      runScriptAsync(added.repo, { base: added.base }),
      runScriptAsync(edited.repo, { base: edited.base }),
      runScriptAsync(bad.repo, { base: bad.base, fail: failing.fail }),
    ]);
    expect(r1.code, r1.err).toBe(0);
    expect(r1.calls.length, r1.calls.join(' | ')).toBe(1);
    expect(r1.calls[0].endsWith(' lint')).toBe(true);
    expect(r1.calls.join(' ')).not.toContain(' gate done ');

    expect(r2.code, r2.err).toBe(0);
    expect(r2.calls.length, r2.calls.join(' | ')).toBe(1);
    expect(r2.calls[0].endsWith(' lint')).toBe(true);

    expect(r3.code).toBe(1);
    expect(r3.calls.length, r3.calls.join(' | ')).toBe(1);
    expect(r3.calls[0].endsWith(' lint')).toBe(true);
  });

  it('code in the diff or an approved ticket: gate done runs and its failure fails the job', async () => {
    const built = GATED.map((c) => sandbox(c.change, c.seed));
    const runs = await Promise.all(
      GATED.map((c, i) => runScriptAsync(built[i].repo, { base: built[i].base, fail: c.fail })),
    );
    const codes = GATED.map((c, i) => {
      const r = runs[i];
      expect(r.calls.length, r.calls.join(' | ')).toBe(2);
      expect(r.calls[0].endsWith(' lint')).toBe(true);
      expect(r.calls[1].endsWith(` gate done ${c.id}`)).toBe(true);
      return r.code;
    });
    expect(codes[0]).toBe(0);
    expect(codes[codes.length - 1]).toBe(1);
  });

  it('risk:security a ticket approved at the base and lane S at the head fails the job naming the ticket', () => {
    const laneS = '---\nid: OLD-1\nstatus: open\nlane: "S"\nac_hash: "fnv1a64:0000000000000000"\n---\n\n## Understood\nx\n\n## Done when\ny\n';
    const s = sandbox((r) => write(r, 'accord/tickets/OLD-1.md', laneS));
    const r = runScript(s.repo, { base: s.base });
    expect(r.code).toBe(1);
    expect(r.out + r.err).toContain('OLD-1');
    expect(r.out + r.err).toContain('lane cannot drop after approval');
    expect(r.calls.some((c) => c.endsWith(' gate done OLD-1'))).toBe(false);
  });

  it('risk:parsing BOM and CRLF frontmatter and unreadable blocks and large files read as approved', async () => {
    // Each call starts its sandbox's script run at once; every check runs when its run resolves.
    const runs: Array<Promise<void>> = [];
    const expectGated = (id: string, s: { repo: string; base: string }): void => {
      runs.push(
        runScriptAsync(s.repo, { base: s.base }).then((r) => {
          expect(r.calls.length, r.calls.join(' | ')).toBe(2);
          expect(r.calls[1].endsWith(` gate done ${id}`)).toBe(true);
        }),
      );
    };
    const crlf = (t: string): string => '﻿' + t.replace(/\n/g, '\r\n');
    expectGated(
      'OLD-1',
      sandbox(
        (r) => write(r, 'accord/tickets/OLD-1.md', crlf('---\nid: OLD-1\nstatus: open\n---\n\n## Intent\nold\n')),
        (r) => {
          write(r, '.gitattributes', '* -text\n');
          write(r, 'accord/tickets/OLD-1.md', crlf(APPROVED_TICKET));
        },
      ),
    );
    expectGated(
      'OLD-1',
      sandbox(
        (r) => write(r, 'accord/tickets/OLD-1.md', DRAFT_TICKET),
        (r) => write(r, 'accord/tickets/OLD-1.md', '---\nid: OLD-1\nstatus: open\n\n## Intent\nold\n'),
      ),
    );
    expectGated(
      'OLD-1',
      sandbox(
        (r) => write(r, 'accord/tickets/OLD-1.md', FLOW_TICKET + 'edited\n'),
        (r) => write(r, 'accord/tickets/OLD-1.md', FLOW_TICKET),
      ),
    );
    // Approved in YAML spellings the line greps cannot read: a body-only edit stays gated.
    for (const fm of [
      'id: OLD-1\n?\n  approved_hash\n: "x"\n',
      'id: OLD-1\n? approved_hash\n: "x"\n',
      '!!map {id: OLD-1, approved_hash: "x"}\n',
      '  id: OLD-1\n  approved_hash: "x"\n',
    ]) {
      expectGated(
        'OLD-1',
        sandbox(
          (r) => write(r, 'accord/tickets/OLD-1.md', '---\n' + fm + '---\n\n## Intent\nedited\n'),
          (r) => write(r, 'accord/tickets/OLD-1.md', '---\n' + fm + '---\n\n## Intent\nold\n'),
        ),
      );
    }
    expectGated(
      'BIG-1',
      sandbox((r) =>
        write(
          r,
          'accord/tickets/BIG-1.md',
          '---\nid: BIG-1\napproved_hash: "x"\n---\n\n' + 'filler line\n'.repeat(160_000),
        ),
      ),
    );
    await Promise.all(runs);
  });

  it('the workflow of this repository gates the same tickets with the same exit as the emitted one', async () => {
    const yml = readFileSync(fileURLToPath(new URL('../../../.github/workflows/accord.yml', import.meta.url)), 'utf8');
    const named = (parse(yml) as unknown as { jobs: { accord: { steps: Array<Step & { name?: string }> } } }).jobs
      .accord.steps.filter((s) => s.name === 'lint and gate');
    expect(named.length, 'exactly one step is named lint and gate').toBe(1);
    const own = named[0].run as string;
    const gatedIds = (calls: string[]): string[] =>
      calls.filter((c) => c.includes('gate done ')).map((c) => c.slice(c.indexOf('gate done ') + 'gate done '.length));
    const all: Case[] = [...UNAPPROVED, ...DROPPED, NESTED_STATUS, ...GATED, ...DELETED_APPROVED, ...DELETED_FREE, ...SWAP, ALLOWED_BESIDE_DRAFT, UNREADABLE_REASON, BAD_BASE, BOTH_FAIL, ...FOLDER];
    const said = (out: string): string[] => out.split('\n').filter((l) => l !== '' && l !== NONE_DELETED && !l.startsWith('npx stub'));
    // All sandboxes first, then the script runs side by side.
    const built = all.map((c) => [SCRIPT, own].map((script) => ({ script, s: sandbox(c.change, c.seed) })));
    const ran = await Promise.all(
      all.map((c, i) =>
        Promise.all(
          built[i].map(({ script, s }) => runScriptAsync(s.repo, { base: c.base ?? s.base, script, fail: c.fail })),
        ),
      ),
    );
    for (const [i] of all.entries()) {
      const results = ran[i];
      expect(results[1].code, results[1].calls.join(' | ')).toBe(results[0].code);
      expect(gatedIds(results[1].calls)).toEqual(gatedIds(results[0].calls));
      expect(said(results[1].out)).toEqual(said(results[0].out));
    }
    // 24+ sandboxes of git work: its own budget so load cannot time it out.
  }, 600_000);

  // Task 2. Without this, "the test passes" and "the test would fail if the script were wrong" are two
  // different claims, and only the first is evidenced.
  it('lint and a gate failing together under the CI shell flags are both printed and the check fails', () => {
    const s = sandbox(BOTH_FAIL.change);
    const r = runScript(s.repo, { base: s.base, fail: BOTH_FAIL.fail });
    expect(r.code, r.out + r.err).toBe(1);
    expect(r.calls.length, r.calls.join(' | ')).toBe(3);
    expect(r.calls[0].endsWith(' lint')).toBe(true);
    expect(r.calls[1].endsWith(' gate done SIGNUP-1')).toBe(true);
    expect(r.calls[2].endsWith(' gate done SIGNUP-2')).toBe(true);
    expect(r.out).toContain('npx stub failed: ' + r.rawCalls[0]);
    expect(r.out).toContain('npx stub failed: ' + r.calls[1]);
    expect(r.out).toContain('npx stub: ' + r.calls[2]);
    // runScript and runScriptAsync pass the same flags, so this probe shows the flags every case runs under.
    const p = sandbox((repo) => write(repo, 'docs/note.md', 'x\n'));
    const flags = runScript(p.repo, {
      base: p.base,
      script: '[[ $- == *e* ]] && echo errexit-on\n[[ -o pipefail ]] && echo pipefail-on\nexit 0\n',
    });
    expect(flags.out).toContain('errexit-on');
    expect(flags.out).toContain('pipefail-on');
  });

  it('risk:regression set +e is what keeps lint and the gates running after a bare false under the errexit flag', () => {
    const withFalse = SCRIPT.replace('set -uo pipefail\n', 'set -uo pipefail\nfalse\n');
    expect(withFalse).not.toBe(SCRIPT);
    const noUndo = withFalse.replace(/^set \+e$/m, '');
    expect(noUndo).not.toBe(withFalse);
    const a = sandbox(BOTH_FAIL.change);
    const kept = runScript(a.repo, { base: a.base, script: withFalse });
    expect(kept.code, kept.out + kept.err).toBe(0);
    expect(kept.calls.length, kept.calls.join(' | ')).toBe(3);
    const b = sandbox(BOTH_FAIL.change);
    const lost = runScript(b.repo, { base: b.base, script: noUndo });
    expect(lost.code).not.toBe(0);
    expect(lost.calls.length, lost.calls.join(' | ')).toBe(0);
  });

  it('mutation probe: the deletion filter and the level bound are what cause those two results', () => {
    // Both fragments are named in the script's own comments, and `replace` takes the FIRST match — so
    // each pattern below carries enough of the command around it to be unique to the command line. A
    // mutation that lands in a comment changes the text and changes no behaviour, which would make the
    // "it changed" guard pass for the wrong reason (F-1).
    const noFilter = SCRIPT.replace('--name-only --diff-filter=d ', '--name-only ');
    expect(noFilter, 'the --diff-filter=d flag was not found on the git diff line').not.toBe(SCRIPT);
    const deleted = sandbox((r) => rmSync(join(r, 'accord', 'tickets', 'OLD-1.md')));
    const withoutFilter = runScript(deleted.repo, { base: deleted.base, script: noFilter });
    expect(withoutFilter.calls.length, withoutFilter.calls.join(' | ')).toBe(2);
    expect(withoutFilter.calls[1].endsWith(' gate done OLD-1')).toBe(true);

    // The ticket file list skips a path with a second level before it takes any `<id>.md`; without that arm a record of a folder reads as a ticket file.
    const anyDepth = SCRIPT.replace(/^ *\(accord\/tickets\/\*\/\*\) ;;\n/m, () => '');
    expect(anyDepth, 'the one-level bound was not found in the ticket file list').not.toBe(SCRIPT);
    const nested = sandbox((r) => write(r, 'accord/tickets/SIGNUP-1/verification.md', 'v\n'));
    const withoutBound = runScript(nested.repo, { base: nested.base, script: anyDepth });
    expect(withoutBound.calls.length, withoutBound.calls.join(' | ')).toBe(2);
  });
});

it.skipIf(noBash)('risk:security a lane S ticket that passed gate ready is gated in an accord-only diff and a queued one is not', async () => {
  const READY_S = '---\nid: LS-1\nstatus: open\nlane: S   # S: one small change\nac_hash: "fnv1a64:0000000000000000"\n---\n\n## Understood\nx\n';
  const QUOTED_S = READY_S.replace('lane: S   # S: one small change', 'lane: "S"');
  const QUEUED_S = READY_S.replace('ac_hash: "fnv1a64:0000000000000000"', '# ac_hash:');
  const M_HASH = READY_S.replace('lane: S   # S: one small change', 'lane: M');
  const yml = readFileSync(fileURLToPath(new URL('../../../.github/workflows/accord.yml', import.meta.url)), 'utf8');
  const named = (parse(yml) as unknown as { jobs: { accord: { steps: Array<Step & { name?: string }> } } }).jobs
    .accord.steps.filter((s) => s.name === 'lint and gate');
  const own = named[0].run as string;
  // Both scripts over all four texts: every sandbox first, then the eight runs at once.
  const texts: Array<[string, boolean]> = [[READY_S, true], [QUOTED_S, true], [QUEUED_S, false], [M_HASH, false]];
  const jobs = [SCRIPT, own].flatMap((script) =>
    texts.map(([text, gated]) => ({ script, gated, s: sandbox((r) => write(r, 'accord/tickets/LS-1.md', text)) })),
  );
  const runs = await Promise.all(jobs.map(({ script, s }) => runScriptAsync(s.repo, { base: s.base, script })));
  for (const [i, { gated }] of jobs.entries()) {
    const r = runs[i];
    if (gated) {
      expect(r.calls.length, r.calls.join(' | ')).toBe(2);
      expect(r.calls[1].endsWith(' gate done LS-1')).toBe(true);
    } else {
      expect(r.calls.length, r.calls.join(' | ')).toBe(1);
      expect(r.out).toContain('not gating LS-1');
    }
  }
}, 300_000);

// ST-LN-58 D-05 part 3 and D-06: a lane M ticket may move to lane S in place until its intent is approved, at the base
// or in any commit the pull request adds. `history` builds a base commit, then one commit per step.
const LM_ID = 'LM-1';
const lmText = (extra = ''): string =>
  `---\nid: LM-1\nstatus: draft\nlane: M\n# approved_hash:\n${extra}---\n\n## Intent\nwhy\n`;
const LM_UNAPPROVED = lmText();
const LM_APPROVED = lmText('approved_hash: "abc"\n');
const LM_EMPTY_KEY = lmText('approved_hash:\n');
const LL_UNAPPROVED = LM_UNAPPROVED.replace('lane: M', 'lane: L');
const LS_TEXT =
  '---\nid: LM-1\nstatus: draft\nlane: "S"\n# approved_hash:\n---\n\n## Understood\nx\n\n## Done when\ny\n\n## Vetoes\n- none\n';
const putTicket =
  (text: string) =>
  (r: string): void =>
    write(r, `accord/tickets/${LM_ID}.md`, text);

function history(
  steps: Array<(repo: string) => void>,
  seed?: (repo: string) => void,
): { repo: string; base: string } {
  const repo = makeEmptyRepo();
  repos.push(repo);
  gitRun(repo, 'config', 'user.email', 'fixture@example.invalid');
  gitRun(repo, 'config', 'user.name', 'fixture');
  gitRun(repo, 'config', 'commit.gpgsign', 'false');
  write(repo, 'docs/readme.md', 'base\n');
  seed?.(repo);
  const base = commitMsg(repo, 'base');
  for (const step of steps) {
    step(repo);
    if (gitRun(repo, 'status', '--porcelain') !== '') commitMsg(repo, 'step');
  }
  return { repo, base };
}

/** The `lint and gate` script of this repository's own workflow. */
function ownScript(): string {
  const yml = readFileSync(fileURLToPath(new URL('../../../.github/workflows/accord.yml', import.meta.url)), 'utf8');
  const named = (parse(yml) as unknown as { jobs: { accord: { steps: Array<Step & { name?: string }> } } }).jobs.accord
    .steps.filter((s) => s.name === 'lint and gate');
  return named[0].run as string;
}
const LANE_REFUSAL = `${LM_ID}: its lane cannot drop after approval`;

/** One sandbox per (case, script) pair, since a run writes script.sh and calls.log into its sandbox; every run at once. */
async function laneRuns<T extends { make: () => { repo: string; base: string } }>(
  cases: T[],
): Promise<Array<{ c: T; r: Run }>> {
  const jobs = [SCRIPT, ownScript()].flatMap((script) => cases.map((c) => ({ c, script, s: c.make() })));
  const runs = await Promise.all(jobs.map(({ script, s }) => runScriptAsync(s.repo, { base: s.base, script })));
  return jobs.map((j, i) => ({ c: j.c, r: runs[i] }));
}

it.skipIf(noBash)('ac-5 both CI scripts refuse a move to lane S only once intent was approved at the base or in a commit the pull request adds', async () => {
  const toS = putTicket(LS_TEXT);
  // The approval exists only in a commit on the merged side, and the merge result equals both parents.
  const side = (r: string): void => {
    gitRun(r, 'checkout', '-q', '-b', 'side');
    putTicket(LM_APPROVED)(r);
    commitMsg(r, 'approve on the side');
    putTicket(LM_UNAPPROVED)(r);
    commitMsg(r, 'unapprove on the side');
    gitRun(r, 'checkout', '-q', '-');
    mergeMsg(r, 'side', 'merge side');
  };
  const cases = [
    { name: 'pass, base unapproved', fails: false, make: () => history([toS], putTicket(LM_UNAPPROVED)) },
    { name: 'pass, absent at the base', fails: false, make: () => history([putTicket(LM_UNAPPROVED), toS]) },
    { name: 'fail, approved at the base', fails: true, make: () => history([toS], putTicket(LM_APPROVED)) },
    {
      name: 'fail, approved only on the branch',
      fails: true,
      make: () => history([putTicket(LM_UNAPPROVED), putTicket(LM_APPROVED), toS]),
    },
    {
      name: 'fail, any value',
      fails: true,
      make: () => history([putTicket(LM_EMPTY_KEY), toS], putTicket(LM_UNAPPROVED)),
    },
    { name: 'fail, merge side', fails: true, make: () => history([putTicket(LM_UNAPPROVED), side, toS]) },
  ];
  for (const { c, r } of await laneRuns(cases)) {
    const said = r.out + r.err;
    if (c.fails) {
      expect(r.code, `${c.name}: ${said}`).toBe(1);
      expect(said, c.name).toContain(LANE_REFUSAL);
      expect(r.calls.some((call) => call.endsWith(` gate done ${LM_ID}`)), c.name).toBe(false);
    } else {
      expect(r.code, `${c.name}: ${said}`).toBe(0);
      expect(said, c.name).not.toContain('lane cannot drop after approval');
    }
  }
}, 300_000);

it.skipIf(noBash)('risk:security a commit of the pull request whose ticket frontmatter cannot be read fails the lane check closed in both scripts', async () => {
  // Beyond the literal first Then of ac-5 (ledger Ruling): an unreadable frontmatter counts as possibly approved.
  const unreadable = putTicket('---\n{id: LM-1, lane: M}\n---\n\n## Intent\nwhy\n');
  const cases = [{ make: () => history([unreadable, putTicket(LS_TEXT)]) }];
  for (const { r } of await laneRuns(cases)) {
    expect(r.code, r.out + r.err).toBe(1);
    expect(r.out + r.err).toContain(LANE_REFUSAL);
  }
}, 300_000);

it.skipIf(noBash)('risk:security the lane check reads a lane S value written off its key line and refuses a lane L ticket at the base in both scripts', async () => {
  const offLine = LS_TEXT.replace('lane: "S"\n', 'lane:\n  S\n');
  const tagged = LS_TEXT.replace('lane: "S"', 'lane: !!str S');
  const cases = [
    { name: 'fail, value off its key line', fails: true, make: () => history([putTicket(offLine)], putTicket(LM_APPROVED)) },
    { name: 'fail, tagged value', fails: true, make: () => history([putTicket(tagged)], putTicket(LM_APPROVED)) },
    { name: 'fail, lane L at the base', fails: true, make: () => history([putTicket(LS_TEXT)], putTicket(LL_UNAPPROVED)) },
    {
      name: 'pass, guard against an over-wide check',
      fails: false,
      make: () =>
        history([putTicket(LM_APPROVED.replace('## Intent\nwhy\n', '## Intent\nwhy\nedited\n'))], putTicket(LM_APPROVED)),
    },
  ];
  for (const { c, r } of await laneRuns(cases)) {
    const said = r.out + r.err;
    const gated = r.calls.some((call) => call.endsWith(` gate done ${LM_ID}`));
    if (c.fails) {
      expect(r.code, `${c.name}: ${said}`).toBe(1);
      expect(said, c.name).toContain(LANE_REFUSAL);
      expect(gated, c.name).toBe(false);
    } else {
      expect(r.code, `${c.name}: ${said}`).toBe(0);
      expect(said, c.name).not.toContain('lane cannot drop after approval');
      expect(gated, c.name).toBe(true);
    }
  }
}, 300_000);

// 07-03 F-3: the stub proves the shell logic, not that the real binary takes the arguments the script
// gives it or returns the exit codes the script assumes. These two run the built CLI.
describe.skipIf(noBash)('the emitted workflow script — against the real CLI', { timeout: 60_000 }, () => {
  const example = fileURLToPath(new URL('../../../examples/build/', import.meta.url));

  /** A sandbox holding the shipped example, so the real `lint` has a real repository to read. */
  function exampleRepo(change: (repo: string) => void): { repo: string; base: string } {
    const repo = makeEmptyRepo();
    repos.push(repo);
    cpSync(example, repo, { recursive: true });
    const base = commitAll(repo);
    change(repo);
    commitAll(repo);
    return { repo, base };
  }

  it('is built', () => {
    expect(existsSync(CLI), 'run npm run build first').toBe(true);
  });

  it('docs-only diff, real accord lint: the job goes green and reports why it gated nothing', () => {
    const { repo, base } = exampleRepo((r) => write(r, 'docs/note.md', 'new\n'));
    const result = runScript(repo, { base, forward: true });
    expect(result.code, result.out + result.err).toBe(0);
    expect(result.out).toContain('0 errors, 0 warnings');
    expect(result.out).toContain(NOTHING_TO_GATE);
    expect(result.calls.length, result.calls.join(' | ')).toBe(1);
  });

  // BUG-LN-18 18-ac-2 (Phase 5, D-04): the pull request moves the test the done ticket SIGNUP-1 names and leaves the ticket alone, with `lint.test-id-unknown` raised to error.
  // Before the fix the real `accord lint` exits 1 on the done ticket's tags; now the job is green and gates nothing.
  it('risk:regression a pull request that moves a test a done ticket names passes the accord check (BUG-LN-18 18-ac-2)', () => {
    const repo = makeEmptyRepo();
    repos.push(repo);
    cpSync(example, repo, { recursive: true });
    const config = join(repo, 'accord', 'config.yml');
    writeFileSync(config, readFileSync(config, 'utf8') + '\nstrictness:\n  levels:\n    lint.test-id-unknown: error\n');
    const base = commitAll(repo);
    // the test moves: its file is renamed and the report names it under the new file, while SIGNUP-1 still names the old id
    const moved = readFileSync(join(repo, 'test', 'signup.spec.ts'), 'utf8');
    rmSync(join(repo, 'test', 'signup.spec.ts'));
    write(repo, 'test/registration.spec.ts', moved);
    const report = join(repo, 'reports', 'junit.xml');
    writeFileSync(report, readFileSync(report, 'utf8').replaceAll('test/signup.spec.ts', 'test/registration.spec.ts'));
    commitAll(repo);
    const result = runScript(repo, { base, forward: true });
    expect(result.code, result.out + result.err).toBe(0);
    expect(result.out).not.toContain('lint.test-id-unknown');
    expect(result.out).toContain(NOTHING_TO_GATE);
    expect(result.calls.length, result.calls.join(' | ')).toBe(1);
  });

  // Phase 15 G1 (D-23, D-24, D-25): T-1 is done on main (its folder holds a plan, a ledger, a review and a verification that cites test/export.spec.ts); the pull request is the branch `work`.
  const VERIFICATION = [
    '---', 'ticket: T-1', 'commit: abc1234', 'reviewed_on: 2026-09-10', '---', '',
    '## @ac-1 Export writes a csv', '', 'Result: pass', '', 'Evidence: test/export.spec.ts#writes-csv', '',
    '## @ac-2 Commas are escaped', '', 'Result: pass', '', 'Evidence: test/export.spec.ts#escapes-commas', '',
  ].join('\n');
  function doneTicketPr(change: (repo: string) => void): { repo: string; base: string } {
    const repo = makeEmptyRepo();
    repos.push(repo);
    const files: Files = {
      'accord/config.yml': CONFIG,
      [REPORT]: junit({ 'export#writes-csv': 'passed', 'export#escapes-commas': 'passed' }),
      'test/export.spec.ts': 'export {};\n',
      'accord/tickets/T-1/verification.md': VERIFICATION,
    };
    done(files, 'T-1');
    writeFiles(repo, files);
    const base = commitAll(repo, 'base: T-1 done');
    gitRun(repo, 'branch', '-M', 'main');
    gitRun(repo, 'switch', '-q', '-c', 'work');
    change(repo);
    commitMsg(repo, 'the pull request');
    return { repo, base };
  }

  it('risk:regression a pull request that edits only the plan of a done ticket fails the real CI script with the plain message (D-23)', () => {
    const { repo, base } = doneTicketPr((r) => writeFileSync(join(r, 'accord', 'tickets', 'T-1', 'plan.md'), readFileSync(join(r, 'accord', 'tickets', 'T-1', 'plan.md'), 'utf8') + '\nA late thought.\n'));
    const result = runScript(repo, { base, forward: true });
    expect(result.code, result.out + result.err).toBe(1);
    expect(result.out + result.err).toContain('a done ticket is not edited');
    expect(result.out + result.err).not.toContain('gate.tick-stale-commit');
    expect(result.calls.length, result.calls.join(' | ')).toBe(2);
    expect(result.calls[1].endsWith(' gate done T-1')).toBe(true);
  });

  it('risk:regression a pull request that moves the tests a done ticket names and leaves the ticket alone passes the real CI script (D-24)', () => {
    const { repo, base } = doneTicketPr((r) => {
      rmSync(join(r, 'test', 'export.spec.ts'));
      write(r, 'test/csv.spec.ts', 'export {};\n');
      write(r, REPORT, junit({ 'csv#writes-csv': 'passed', 'csv#escapes-commas': 'passed' }));
    });
    const result = runScript(repo, { base, forward: true });
    expect(result.code, result.out + result.err).toBe(0);
    expect(result.calls.length, result.calls.join(' | ')).toBe(1);
  });

  it('risk:regression a pull request that deletes a file the verification of a done ticket cites passes the real CI script with no edit of the ticket (D-24)', () => {
    const { repo, base } = doneTicketPr((r) => rmSync(join(r, 'test', 'export.spec.ts')));
    const result = runScript(repo, { base, forward: true });
    expect(result.code, result.out + result.err).toBe(0);
    expect(result.calls.length, result.calls.join(' | ')).toBe(1);
  });

  it('ticket-touching diff, real accord gate done: the id is one the binary knows, its failure is the job’s', () => {
    const ticket = 'accord/tickets/SIGNUP-1.md';
    const { repo, base } = exampleRepo((r) => write(r, 'docs/note.md', 'new\n'));
    // Touch the ticket in a second commit so the diff carries it, changing nothing lint reads. The gate
    // then fails on the example's placeholder tick sha, which is the point: a real non-zero exit from the
    // real binary reaching the accumulator, with lint still clean beside it.
    write(repo, ticket, readFileSync(join(repo, ...ticket.split('/')), 'utf8') + '\n');
    commitAll(repo);
    const result = runScript(repo, { base, forward: true });
    expect(result.code).toBe(1);
    expect(result.out, 'lint was clean; only the gate failed').toContain('0 errors, 0 warnings');
    expect(result.calls.length, result.calls.join(' | ')).toBe(2);
    expect(result.calls[1].endsWith(' gate done SIGNUP-1')).toBe(true);
    // The id came from the file name and the binary recognised it: an id it did not know would be
    // reported as gate.ticket-unknown instead.
    expect(result.out + result.err).not.toContain('gate.ticket-unknown');
  });

  it('dropped ticket in an accord-only diff: no gate done on it and a missing Dropped reason fails through lint', async () => {
    const ticket = 'accord/tickets/SIGNUP-1.md';
    const reason = 'a dropped ticket needs a "## Dropped" section saying why';
    const drop = (r: string, approved: boolean, section: string): void => {
      const text = readFileSync(join(r, ...ticket.split('/')), 'utf8');
      const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text);
      const lines = (fm?.[1] ?? '').split(/\r?\n/).filter((l) => !/^(status|approved_hash)\s*:/.test(l));
      lines.push('status: dropped');
      if (approved) lines.push('approved_hash: "fnv1a64:0000000000000000"');
      write(r, ticket, `---\n${lines.join('\n')}\n---\n${fm?.[2] ?? ''}${section}`);
    };
    // Every sandbox first, then the six runs at once.
    const droppedBuilt = DROPPED.map((c) => sandbox(c.change, c.seed));
    const nested = sandbox(NESTED_STATUS.change);
    const withReason = exampleRepo((r) => drop(r, true, '\n## Dropped\nsuperseded by another ticket\n'));
    const sections = ['', '\n## Dropped\n<!-- why -->\n'];
    const badBuilt = sections.map((section) => exampleRepo((r) => drop(r, false, section)));
    const [droppedRuns, rn, ok, badRuns] = await Promise.all([
      Promise.all(droppedBuilt.map(({ repo, base }) => runScriptAsync(repo, { base }))),
      runScriptAsync(nested.repo, { base: nested.base }),
      runScriptAsync(withReason.repo, { base: withReason.base, forward: true }),
      Promise.all(badBuilt.map((bad) => runScriptAsync(bad.repo, { base: bad.base, forward: true }))),
    ]);

    for (const [i] of DROPPED.entries()) {
      const r = droppedRuns[i];
      expect(r.code, r.err).toBe(0);
      expect(r.calls.length, r.calls.join(' | ')).toBe(1);
      expect(r.calls.join(' ')).not.toContain(' gate done ');
    }

    expect(rn.calls.length, rn.calls.join(' | ')).toBe(2);
    expect(rn.calls[1].endsWith(' gate done OLD-1')).toBe(true);

    expect(ok.code, ok.out + ok.err).toBe(0);
    expect(ok.calls.length, ok.calls.join(' | ')).toBe(1);
    expect(ok.out + ok.err).not.toContain(reason);

    for (const [i] of sections.entries()) {
      const res = badRuns[i];
      expect(res.code, res.out + res.err).toBe(1);
      expect(res.calls.length, res.calls.join(' | ')).toBe(1);
      expect(res.out + res.err).toContain(reason);
    }
  });
});

// ST-LN-94 94-ac-3, research Pitfall 8: a lane R ticket has no approval, so ac_hash (written by gate ready) is what makes it ready, as on
// lane S. The generated script gates a ready R ticket in an accord-only pull request, protects it from deletion, and never reports a plain R
// that was never approved as a dropped lane; an approved ticket moved to R is refused like one moved to S (03-19 Ruling). The generated
// script only: this repository's own workflow takes the change at the release's accord upgrade.
it.skipIf(noBash)('risk:complex-branching the CI workflow gates a lane R pull request once it holds ac_hash (ST-LN-94 94-ac-3)', async () => {
  const RECORD = 'accord/research/2026-11-20-critic-rounds.md';
  const rText = (lane: string, hash: boolean, id = 'R-1'): string =>
    `---\nid: ${id}\nstatus: open\nlane: ${lane}\n${hash ? '' : '# '}ac_hash: "fnv1a64:0000000000000000"\nresearch: ["${RECORD}"]\n---\n\n## Question\nq\n`;
  const withRecord = (text: string) => (r: string): void => {
    write(r, 'accord/tickets/R-1.md', text);
    write(r, RECORD, '# Critic rounds\n');
  };
  const cases: Array<{ name: string; s: { repo: string; base: string }; gated: boolean; code: number; says?: string }> = [
    { name: 'ready R, accord-only', s: sandbox(withRecord(rText('R   # R: a research question', true))), gated: true, code: 0 },
    { name: 'ready R, quoted lane', s: sandbox(withRecord(rText('"R"', true))), gated: true, code: 0 },
    { name: 'queued R', s: sandbox(withRecord(rText('R', false))), gated: false, code: 0, says: 'not gating R-1 - not approved' },
    {
      name: 'ready R at the base, lane S at HEAD',
      s: sandbox((r) => write(r, 'accord/tickets/R-1.md', LS_TEXT.replace('LM-1', 'R-1')), withRecord(rText('R', true))),
      gated: true,
      code: 0,
    },
    {
      name: 'ready R at the base, deleted',
      s: sandbox((r) => rmSync(join(r, 'accord', 'tickets', 'R-1.md')), withRecord(rText('R', true))),
      gated: false,
      code: 1,
      says: 'R-1: an approved or done ticket cannot be deleted before it is dropped',
    },
    { name: 'unapproved M at the base, ready R', s: history([putTicket(rText('R', true, LM_ID))], putTicket(LM_UNAPPROVED)), gated: true, code: 0 },
    { name: 'approved M at the base, R', s: history([putTicket(rText('R', true, LM_ID))], putTicket(LM_APPROVED)), gated: false, code: 1, says: LANE_REFUSAL },
  ];
  const runs = await Promise.all(cases.map(({ s }) => runScriptAsync(s.repo, { base: s.base })));
  for (const [i, c] of cases.entries()) {
    const r = runs[i];
    const said = r.out + r.err;
    const id = c.name.includes(' M at the base') ? LM_ID : 'R-1';
    expect(r.code, `${c.name}: ${said}`).toBe(c.code);
    expect(r.calls.some((call) => call.endsWith(` gate done ${id}`)), `${c.name}: ${r.calls.join(' | ')}`).toBe(c.gated);
    if (c.says !== undefined) expect(said, c.name).toContain(c.says);
    if (c.says !== LANE_REFUSAL) expect(said, c.name).not.toContain('lane cannot drop after approval');
  }
}, 300_000);

// Phase 15 D-31: a slice pull request is gated on its own slice. The script reads the head branch only through the step's `env:` (`HEAD_REF`), matches it with one anchored pattern, and compares the id the
// pattern captures with the ticket's own before it passes `--slice <n>`; on a claim branch it passes `--slice auto` when the ticket's plan.md at HEAD holds a heading that starts `## Slice`, and the CLI
// reads the plan (review C-WR-07): the script counts no heading, so the two cannot disagree on what a slice is.
describe.skipIf(noBash)('the workflow script — slice pull requests (D-31)', { timeout: 240_000 }, () => {
  const SLICED = '# Plan\n\n## Task 1: a\n\n## Task 2: b\n\n## Slice 1: first\ntasks: 1\ncovers: @ac-1\n\n## Slice 2: second\ntasks: 2\ncovers: @ac-2\n';
  const ONE_SLICE = '# Plan\n\n## Task 1: a\n\n## Slice 1: only\ntasks: 1\ncovers: @ac-1\n';
  const UNSLICED = '# Plan\n\n## Task 1: a\n\n## Task 2: b\n';
  const ownScript = (): string => {
    const yml = readFileSync(fileURLToPath(new URL('../../../.github/workflows/accord.yml', import.meta.url)), 'utf8');
    const named = (parse(yml) as unknown as { jobs: { accord: { steps: Array<Step & { name?: string }> } } }).jobs.accord.steps.filter((s) => s.name === 'lint and gate');
    expect(named.length, 'exactly one step is named lint and gate').toBe(1);
    return named[0].run as string;
  };
  const SCRIPTS: Array<[string, string]> = [['generated', SCRIPT], ['this repository', ownScript()]];
  /** T-1 changed together with code, its plan.md at HEAD holding `plan` (none when undefined). */
  const gated = (plan: string | undefined): { repo: string; base: string } =>
    sandbox((r) => {
      write(r, 'accord/tickets/T-1.md', 'id: T-1\n');
      write(r, 'src/app.ts', CODE);
      if (plan !== undefined) write(r, 'accord/tickets/T-1/plan.md', plan);
    });
  const gateCalls = (calls: string[]): string[] => calls.filter((c) => c.includes(' gate done ')).map((c) => c.slice(c.indexOf(' gate done ') + 1));

  it('risk:regression a slice branch of the gated ticket passes --slice with its number (D-31)', () => {
    for (const [what, script] of SCRIPTS) {
      for (const [head, flag] of [['slice/T-1/2', ' --slice 2'], ['slice/T-1/3', ' --slice 3'], ['slice/T-1/12', ' --slice 12']] as const) {
        const { repo, base } = gated(SLICED);
        const r = runScript(repo, { base, script, headRef: head, deletions: 'none' });
        expect(r.code, what + ': ' + r.out + r.err).toBe(0);
        expect(gateCalls(r.calls), what + ' ' + head).toEqual(['gate done T-1' + flag]);
      }
    }
  });

  it('risk:regression slice 1 stays on the claim branch: a plan with slice headings passes --slice auto, and the CLI picks the slice (D-31, C-WR-07)', () => {
    for (const [what, script] of SCRIPTS) {
      const { repo, base } = gated(SLICED);
      const r = runScript(repo, { base, script, headRef: 't/T-1', deletions: 'none' });
      expect(r.code, what + ': ' + r.out + r.err).toBe(0);
      expect(gateCalls(r.calls), what).toEqual(['gate done T-1 --slice auto']);
    }
  });

  it('risk:parsing the script counts no slice heading: any spelling that starts "## Slice" asks the CLI, a plan without one passes no flag (C-WR-07)', () => {
    const spaced = '# Plan\n\n## Task 1: a\n\n##  Slice  1 : first\ntasks: 1\ncovers: @ac-1\n\n## Slice 2 : second\ntasks: 2\ncovers: @ac-2\n';
    const fenced = '# Plan\n\n```\n## Slice 1: a\n## Slice 2: b\n```\n';
    for (const [what, script] of SCRIPTS) {
      for (const plan of [spaced, fenced, ONE_SLICE]) {
        const { repo, base } = gated(plan);
        expect(gateCalls(runScript(repo, { base, script, headRef: 't/T-1', deletions: 'none' }).calls), what).toEqual(['gate done T-1 --slice auto']);
      }
      const { repo, base } = gated('# Plan\n\nSlices are discussed in prose, not as a heading.\n\n### Slice 1: a level-three heading\n');
      expect(gateCalls(runScript(repo, { base, script, headRef: 't/T-1', deletions: 'none' }).calls), what).toEqual(['gate done T-1']);
    }
  });

  it('risk:regression a plan with no slice heading or no plan at all passes no flag, so a repository pinned to an older release never sees --slice (D-31)', () => {
    for (const [what, script] of SCRIPTS) {
      for (const plan of [UNSLICED, undefined]) {
        const { repo, base } = gated(plan);
        const r = runScript(repo, { base, script, headRef: 't/T-1', deletions: 'none' });
        expect(r.code, what + ': ' + r.out + r.err).toBe(0);
        expect(gateCalls(r.calls), what).toEqual(['gate done T-1']);
      }
      // no head branch at all (the variable unset or empty, as on any event that is not a pull request) reads the plan the same way
      const { repo, base } = gated(UNSLICED);
      expect(gateCalls(runScript(repo, { base, script, deletions: 'none' }).calls), what).toEqual(['gate done T-1']);
      const sliced = gated(SLICED);
      expect(gateCalls(runScript(sliced.repo, { base: sliced.base, script, headRef: '' }).calls), what).toEqual(['gate done T-1 --slice auto']);
    }
  });

  it('risk:security the slice branch of another ticket gives the gated ticket no flag, and a slice head names its own ticket only (T-15-35)', () => {
    for (const [what, script] of SCRIPTS) {
      const { repo, base } = gated(SLICED);
      const r = runScript(repo, { base, script, headRef: 'slice/T-2/2', deletions: 'none' });
      expect(gateCalls(r.calls), what).toEqual(['gate done T-1']);
    }
  });

  it('risk:security a head branch name that is not exactly a slice branch passes no flag and runs nothing (T-15-34)', async () => {
    const heads = [
      'slice/T-1/2;touch pwned',
      'slice/T-1/2$(touch pwned)',
      'slice/T-1/2`touch pwned`',
      'slice/T-1/2 && touch pwned',
      'slice/T-1/$(touch pwned)',
      'slice/$(touch pwned)/2',
      'slice/T-1/2\ntouch pwned',
      'slice/T-1/2\nslice/T-1/3',
      'slice/T-1/0',
      'slice/T-1/02',
      'slice/T-1/100',
      'slice/T-1/-1',
      'slice/T-1/2/3',
      'slice/T-1/two',
      'xslice/T-1/2',
      'slice/T-1/2 --json',
      'slice/ T-1/2',
      '--slice 9',
    ];
    // each script has its own sandbox and runs its heads one after the other there (a run rewrites script.sh and calls.log in its sandbox); the two scripts run at the same time
    // the script reads git only and `prepare` rewrites script.sh, the npx stub and calls.log on every run, so the only file a broken script could leave is `pwned`
    const settled = await Promise.allSettled(
      SCRIPTS.map(async ([what, script]) => {
        const { repo, base } = gated(UNSLICED);
        for (const head of heads) {
          expect(existsSync(join(repo, 'pwned')), `${what}: a file is left in the shared sandbox before ${JSON.stringify(head)} ran`).toBe(false);
          const r = await runScriptAsync(repo, { base, script, headRef: head, deletions: 'none' });
          expect(existsSync(join(repo, 'pwned')), `${what}: ${JSON.stringify(head)} created a file`).toBe(false);
          expect(r.code, `${what}: ${JSON.stringify(head)}: ${r.out}${r.err}`).toBe(0);
          expect(gateCalls(r.calls), `${what}: ${JSON.stringify(head)}`).toEqual(['gate done T-1']);
        }
      }),
    );
    for (const s of settled) if (s.status === 'rejected') throw s.reason;
  });

  it('risk:security a head name that is no slice branch falls back to the plan on the claim branch, never to the name (D-31)', () => {
    for (const [what, script] of SCRIPTS) {
      const { repo, base } = gated(SLICED);
      const r = runScript(repo, { base, script, headRef: 'slice/T-1/2;touch pwned', deletions: 'none' });
      expect(existsSync(join(repo, 'pwned')), what).toBe(false);
      expect(gateCalls(r.calls), what).toEqual(['gate done T-1 --slice auto']);
    }
  });

  it('risk:regression the head branch reaches the script only through the step env, and no expression sits in the run body (T-15-34)', () => {
    for (const [what, script] of SCRIPTS) {
      expect(script, what).not.toContain('${{');
      expect(script, what).toContain('HEAD_REF');
    }
    const generated = initFiles({ name: pkg.name, version: pkg.version }).find((f) => f.path === '.github/workflows/accord.yml')?.text ?? '';
    const own = readFileSync(fileURLToPath(new URL('../../../.github/workflows/accord.yml', import.meta.url)), 'utf8');
    for (const [what, yml] of [['generated', generated], ['this repository', own]] as const) {
      const step = (parse(yml) as unknown as { jobs: { accord: { steps: Array<Step & { name?: string; env?: Record<string, string> }> } } }).jobs.accord.steps.find((s) => s.name === 'lint and gate');
      expect(step?.env?.HEAD_REF, what).toBe('${{ github.head_ref }}');
      expect(step?.env?.BASE, what).toBe('${{ github.event.pull_request.base.sha }}');
    }
  });

  it('risk:regression both copies make the same calls for every slice case (D-25, D-31)', () => {
    const cases: Array<[string | undefined, string]> = [
      [SLICED, 'slice/T-1/2'],
      [SLICED, 't/T-1'],
      [SLICED, 'slice/T-2/2'],
      [UNSLICED, 't/T-1'],
      [ONE_SLICE, 't/T-1'],
      [UNSLICED, 'slice/T-1/2;touch pwned'],
      [undefined, 'slice/T-1/3'],
    ];
    for (const [plan, head] of cases) {
      const results = SCRIPTS.map(([, script]) => {
        const { repo, base } = gated(plan);
        return runScript(repo, { base, script, headRef: head, deletions: 'none' });
      });
      expect(results[1].code, `${head}: ${results.map((r) => r.out + r.err).join(' | ')}`).toBe(results[0].code);
      // the committed copy stays pinned to the previous release until the pin PR, so the pinned version is not part of the comparison
      const same = (calls: string[]): string[] => calls.map((c) => c.slice(c.indexOf(' ') + 1).replace(/@\d+\.\d+\.\d+(?= )/, '@<version>'));
      expect(same(results[1].calls), head).toEqual(same(results[0].calls));
    }
  });
});
