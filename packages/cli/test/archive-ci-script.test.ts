// The archive move through the real `lint and gate` script. The unit tests of the archive commands never run the CI job,
// so a pull request that moves a done ticket into accord/archive/ could be red on its first push and nothing here would
// say so. This file EXECUTES the script, as workflow-script.test.ts does, over a branch built the way the commands build
// it, for both copies of it: the one `accord init` writes and this repository's committed workflow.
//
// A copy that calls `accord gate deletions` gets the built command for that call, so the answer on finished work is the command's; a copy that still holds the
// shell asks `archive --finished`, which the stub answers.
//
// The harness is copied, not imported: workflow-script.test.ts exports none of it. `runScript` takes any repository
// directory and a base sha, so a case can run the script over a branch another command pushed.
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initFiles, setFrontmatterKey } from '@accord-dev/accord-core';
import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import pkg from '../package.json' with { type: 'json' };
import { CONFIG, LANE_S_BODY, laneTicket } from '../../../test/helpers/lane.js';
import { cleanup, commitAll, gitRun, makeEmptyRepo, run as runAccord, writeDoneFolder, writeFiles } from './helpers/repo.js';
import { doneTicket as finishedTicket, makeClone } from './helpers/worktree.js';
import type { Clone } from './helpers/worktree.js';

interface Step {
  name?: string;
  run?: string;
}
interface Workflow {
  jobs: { accord: { steps: Step[] } };
}

/** The `run:` body of the step named `lint and gate`, taken from the document rather than re-typed. */
function scriptOf(yml: string): string {
  const steps = (parse(yml) as unknown as Workflow).jobs.accord.steps.filter((s) => s.name === 'lint and gate');
  expect(steps.length, 'exactly one step is named lint and gate').toBe(1);
  return steps[0].run as string;
}

const GENERATED = scriptOf(
  initFiles({ name: pkg.name, version: pkg.version }).find((f) => f.path === '.github/workflows/accord.yml')?.text ?? '',
);
const OWN = scriptOf(readFileSync(fileURLToPath(new URL('../../../.github/workflows/accord.yml', import.meta.url)), 'utf8'));
const SCRIPTS: Array<[string, string]> = [
  ['generated', GENERATED],
  ['this repository', OWN],
];

const asksCommand = (script: string): boolean => script.includes(' gate deletions --base "$BASE"');

// Read out of the script, never re-typed.
const NOTHING_TO_GATE = (/echo "([^"]*nothing to gate)"/.exec(GENERATED) ?? [])[1] ?? '';

// One environment knob: a Windows host whose PATH resolves `bash` to the WSL shim sees another filesystem.
const BASH = process.env.ACCORD_BASH ?? 'bash';
let noBash = false;
try {
  execFileSync(BASH, ['-c', 'exit 0'], { stdio: 'ignore' });
} catch {
  noBash = true;
}

const repos: string[] = [];
const clones: Clone[] = [];
afterEach(() => {
  for (const repo of repos.splice(0)) cleanup(repo);
  for (const c of clones.splice(0)) c.cleanupAll();
});

type Data = string | Buffer;
type Entry = [path: string, data: Data];

function put(repo: string, path: string, data: Data): void {
  const file = join(repo, ...path.split('/'));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
}
function drop(repo: string, path: string): void {
  rmSync(join(repo, ...path.split('/')));
}

const EVIDENCE = Buffer.from([0, 1, 2, 255, 254, 0, 13, 10, 128]);
const doneTicket = (id: string, extra = ''): string =>
  `---\nid: ${id}\ntitle: ${id}\ntype: story\nstatus: closed\napproved_hash: "fnv1a64:0000000000000000"\nverified: [ac-1]\n${extra}---\n\n## Intent\nold\n`;
/** An approved and verified finished ticket with a record and an evidence binary in its folder. */
const doneFiles = (id: string): Entry[] => [
  [`accord/tickets/${id}.md`, doneTicket(id)],
  [`accord/tickets/${id}/verification.md`, `# Verification\n${id} ok\n`],
  [`accord/tickets/${id}/evidence/shot.bin`, EVIDENCE],
];
const archived = (path: string): string => path.replace('accord/tickets/', 'accord/archive/');

/** The base commit holds `seed`; each step is one more commit on the branch. */
function branch(seed: Entry[], ...steps: Array<(repo: string) => void>): { repo: string; base: string } {
  const repo = makeEmptyRepo();
  repos.push(repo);
  put(repo, 'docs/readme.md', 'base\n');
  for (const [path, data] of seed) put(repo, path, data);
  const base = commitAll(repo, 'base');
  for (const step of steps) {
    step(repo);
    commitAll(repo, 'step');
  }
  return { repo, base };
}

/** Move entries to accord/archive/ and delete them from accord/tickets/; `edit` may change the content that arrives. */
function move(entries: Entry[], edit: (path: string, data: Data) => Data = (_p, d) => d): (repo: string) => void {
  return (repo) => {
    for (const [path, data] of entries) {
      put(repo, archived(path), edit(path, data));
      drop(repo, path);
    }
  };
}

interface Run {
  code: number;
  out: string;
  err: string;
  /** The `archive --finished` questions the script put to the CLI, with their arguments. */
  checks: string[];
  /** The invocations the stub recorded, the `--base <sha>` of each set aside so both copies compare equal. */
  calls: string[];
}

/** What the stubbed CLI answers to `archive --finished=<id>`: the ids it calls finished, `*` for every id, `!error` for a CLI that cannot answer; `cli` runs the built CLI instead. */
interface Answer {
  finished?: string;
  cli?: boolean;
}

const CLI_BIN = fileURLToPath(new URL('../dist/cli.js', import.meta.url));

function runScript(repo: string, opts: { base: string; script: string } & Answer): Run {
  const bin = join(repo, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(repo, 'script.sh'), opts.script);
  writeFileSync(
    join(bin, 'npx'),
    [
      '#!/bin/sh',
      'if [ "$3 $4" = "gate deletions" ]; then',
      '  printf \'%s\\n\' "$*" >> "$ACCORD_STUB_LOG"',
      '  shift 2; exec node "$ACCORD_CLI" "$@"',
      'fi',
      'if [ "$3" = archive ]; then',
      '  printf \'%s\\n\' "$*" >> "$ACCORD_STUB_CHECKS"',
      '  if [ -n "$ACCORD_STUB_CLI" ]; then shift 3; exec node "$ACCORD_STUB_CLI" archive "$@"; fi',
      '  if [ "$ACCORD_STUB_FINISHED" = "!error" ]; then echo "stub: cannot answer" >&2; exit 2; fi',
      '  case " $ACCORD_STUB_FINISHED " in *" * "*|*" ${4#--finished=} "*) exit 0;; esac',
      '  exit 1',
      'fi',
      'printf \'%s\\n\' "$*" >> "$ACCORD_STUB_LOG"',
      'printf \'npx stub: %s\\n\' "$*"',
      'exit 0',
      '',
    ].join('\n'),
  );
  chmodSync(join(bin, 'npx'), 0o755);
  writeFileSync(join(repo, 'calls.log'), '');
  writeFileSync(join(repo, 'checks.log'), '');
  // PATH is built into this call's env and process.env is never mutated, so a parallel file cannot inherit the stub.
  const env = {
    ...process.env,
    PATH: bin + delimiter + (process.env.PATH ?? ''),
    BASE: opts.base,
    ACCORD_STUB_LOG: 'calls.log',
    ACCORD_STUB_CHECKS: 'checks.log',
    ACCORD_STUB_FINISHED: opts.finished ?? '*',
    ACCORD_STUB_CLI: opts.cli === true ? CLI_BIN : '',
    ACCORD_CLI: CLI_BIN,
  };
  let code = 0;
  let out: string;
  let err = '';
  try {
    out = execFileSync(BASH, ['--noprofile', '--norc', '-eo', 'pipefail', 'script.sh'], { cwd: repo, encoding: 'utf8', env });
  } catch (e) {
    const failure = e as { status?: number; stdout?: string; stderr?: string };
    code = failure.status ?? -1;
    out = String(failure.stdout ?? '');
    err = String(failure.stderr ?? '');
  }
  const recorded = readFileSync(join(repo, 'calls.log'), 'utf8')
    .split('\n')
    .filter((l) => l !== '');
  const deletions = recorded.filter((call) => / gate deletions /.test(call));
  expect(deletions.length, out + err).toBe(asksCommand(opts.script) ? 1 : 0);
  for (const call of deletions) expect(call.endsWith(` gate deletions --base ${opts.base}`), call).toBe(true);
  const calls = recorded.filter((call) => !deletions.includes(call)).map((call) => call.replace(/ --base \S+$/, ''));
  const checks = readFileSync(join(repo, 'checks.log'), 'utf8')
    .split('\n')
    .filter((l) => l !== '');
  return { code, out, err, checks, calls };
}

/** Run a freshly built branch through both copies of the script; `asks` says whether that copy takes the answer of `accord gate deletions`. */
function eachScript(build: () => { repo: string; base: string }, check: (r: Run, what: string, repo: string, asks: boolean) => void, answer: Answer = {}): void {
  for (const [what, script] of SCRIPTS) {
    const { repo, base } = build();
    check(runScript(repo, { base, script, ...answer }), what, repo, asksCommand(script));
  }
}

const REFUSAL = (id: string): string =>
  `${id}: an approved or done ticket cannot be deleted before it is dropped - restore the file if this is the ticket's own branch, run accord drop ${id}, merge the pull request of the branch accord drop ${id} pushes, merge the default branch into this branch and push`;

/** The run failed on the deletion check alone: lint ran, nothing was gated, and the refusal for `id` is printed. */
function expectRefused(r: Run, what: string, id: string): void {
  const detail = `${what}: ${r.out}${r.err}`;
  expect(r.code, detail).toBe(1);
  expect(r.out, detail).toContain(REFUSAL(id));
  expect(r.calls.length, detail).toBe(1);
  expect(r.calls[0].endsWith(' lint'), detail).toBe(true);
  expect(r.out, detail).not.toContain(NOTHING_TO_GATE);
}

/** The run passed with lint alone and said there was nothing to gate. */
function expectLintOnlyPass(r: Run, what: string): void {
  const detail = `${what}: ${r.out}${r.err}`;
  expect(r.code, detail).toBe(0);
  expect(r.calls.length, detail).toBe(1);
  expect(r.calls[0].endsWith(' lint'), detail).toBe(true);
  expect(r.out, detail).toContain(NOTHING_TO_GATE);
  expect(r.out, detail).not.toContain('cannot be deleted');
  expect(r.out, detail).not.toContain('finished work and is not changed');
}

describe('the archive move through the real lint and gate script', () => {
  it('risk:regression the CI script is a multi-line script lifted from each copy, and bash resolved', () => {
    for (const [what, script] of SCRIPTS) expect(script.split('\n').length, what).toBeGreaterThan(1);
    expect(NOTHING_TO_GATE.length, 'no echoed line found in the script').toBeGreaterThan(0);
  });

  // A POSIX host always has bash, so the executed cases below can never be skipped there unnoticed; the check is its own test, which the runner skips on Windows.
  it.runIf(process.platform !== 'win32')('risk:regression bash resolved on a POSIX host', () => {
    expect(noBash, `${BASH} did not run on a POSIX host; set ACCORD_BASH`).toBe(false);
  });
});

// A case runs both copies over several branches, and a copy that asks the command starts the CLI: the bound holds on a loaded host.
describe.skipIf(noBash)('the archive move through the real lint and gate script - executed', { timeout: 240_000 }, () => {
  it('risk:security a byte-identical move of an approved and verified ticket and its folder to accord/archive/ passes with lint only', () => {
    const files = doneFiles('OLD-1');
    eachScript(() => branch(files, move(files)), expectLintOnlyPass);
    // The branch really holds the move: nothing left under tickets, the three files under archive.
    const { repo } = branch(files, move(files));
    expect(existsSync(join(repo, 'accord', 'tickets', 'OLD-1.md'))).toBe(false);
    expect(gitRun(repo, 'ls-tree', '-r', '--name-only', 'HEAD', '--', 'accord/archive/').trim().split('\n').length).toBe(3);
  });

  const OLD = doneFiles('OLD-1');
  const FROZEN = (path: string): string => `${path}: a file in accord/archive/ is finished work and is not changed - restore it`;
  const DROPPED_DRAFT: Entry[] = [
    ['accord/tickets/OLD-3.md', '---\nid: OLD-3\nstatus: dropped\n---\n\n## Intent\nx\n\n## Dropped\nsuperseded\n'],
  ];

  it('risk:security moving the ticket file with one byte changed fails with the deletion refusal', () => {
    eachScript(
      () => branch(OLD, move(OLD, (path, data) => (path.endsWith('OLD-1.md') ? String(data) + 'x' : data))),
      (r, what) => expectRefused(r, what, 'OLD-1'),
    );
  });

  it('risk:security moving the ticket file intact but editing a folder record fails with the deletion refusal', () => {
    eachScript(
      () => branch(OLD, move(OLD, (path, data) => (path.endsWith('verification.md') ? String(data) + 'forged\n' : data))),
      (r, what) => expectRefused(r, what, 'OLD-1'),
    );
  });

  it('risk:security moving the ticket file intact but editing an evidence binary fails with the deletion refusal', () => {
    eachScript(
      () => branch(OLD, move(OLD, (path, data) => (path.endsWith('shot.bin') ? Buffer.concat([data as Buffer, Buffer.from([7])]) : data))),
      (r, what) => expectRefused(r, what, 'OLD-1'),
    );
  });

  it('risk:security leaving a folder file behind in accord/tickets/ fails with the deletion refusal', () => {
    eachScript(
      () => branch(OLD, move(OLD.filter(([path]) => !path.endsWith('verification.md')))),
      (r, what) => expectRefused(r, what, 'OLD-1'),
    );
  });

  it('risk:security adding a file to the archived folder fails with the deletion refusal', () => {
    eachScript(
      () => branch(OLD, move(OLD), (repo) => put(repo, 'accord/archive/OLD-1/extra.md', 'added\n')),
      (r, what) => expectRefused(r, what, 'OLD-1'),
    );
  });

  it('risk:security a file created in accord/tickets/<id>/ after the move fails with the deletion refusal', () => {
    eachScript(
      () => branch(OLD, move(OLD), (repo) => put(repo, 'accord/tickets/OLD-1/extra.md', 'left\n')),
      (r, what) => expectRefused(r, what, 'OLD-1'),
    );
  });

  it('risk:security an archive copy of a folder file that differs in file mode only fails', () => {
    eachScript(
      () =>
        branch(OLD, move(OLD), (repo) => {
          const path = 'accord/archive/OLD-1/verification.md';
          // Where the file system keeps the mode bit, the index follows it; where it does not, the index entry is changed directly.
          chmodSync(join(repo, ...path.split('/')), 0o755);
          gitRun(repo, 'update-index', '--cacheinfo', `100755,${gitRun(repo, 'rev-parse', `HEAD:${path}`).trim()},${path}`);
        }),
      (r, what) => expectRefused(r, what, 'OLD-1'),
    );
  });

  it('risk:regression deleting the ticket with no archive copy fails exactly as before', () => {
    eachScript(
      () => branch(OLD, (repo) => drop(repo, 'accord/tickets/OLD-1.md')),
      (r, what) => expectRefused(r, what, 'OLD-1'),
    );
  });

  it('risk:regression a dropped, unapproved draft moved to accord/archive/ passes', () => {
    eachScript(() => branch(DROPPED_DRAFT, move(DROPPED_DRAFT)), expectLintOnlyPass);
  });

  // One test per name: each runs four branches through two scripts, and a slow host should not read the sum as a stall.
  for (const id of ['ÉTÉ 1', 'X $(touch pwned) 1']) {
    it(`risk:security the name ${JSON.stringify(id)} is one id and never evaluated`, () => {
      const files = doneFiles(id);
      // `accord archive` never moves such a name, so the command finds no finished ticket in it and refuses the move; the shell takes the stub's yes.
      eachScript(
        () => branch(files, move(files)),
        (r, what, repo, asks) => {
          if (asks) expectRefused(r, what, id);
          else expectLintOnlyPass(r, what);
          expect(existsSync(join(repo, 'pwned')), what).toBe(false);
        },
      );
      eachScript(
        () => branch(files, move(files, (path, data) => (path.endsWith('verification.md') ? String(data) + 'x' : data))),
        (r, what) => expectRefused(r, what, id),
      );
    });
  }

  it('risk:security editing or deleting a file that is in accord/archive/ at the base fails naming the file, adding a new one passes', () => {
    const frozen: Entry[] = [['accord/archive/OLD-2.md', doneTicket('OLD-2')]];
    const failsFor = (r: Run, what: string, path: string): void => {
      const detail = `${what}: ${r.out}${r.err}`;
      expect(r.code, detail).toBe(1);
      expect(r.out, detail).toContain(FROZEN(path));
      expect(r.calls.length, detail).toBe(1);
      expect(r.out, detail).not.toContain(NOTHING_TO_GATE);
    };
    eachScript(
      () => branch(frozen, (repo) => put(repo, 'accord/archive/OLD-2.md', doneTicket('OLD-2') + 'edited\n')),
      (r, what) => failsFor(r, what, 'accord/archive/OLD-2.md'),
    );
    eachScript(
      () => branch(frozen, (repo) => drop(repo, 'accord/archive/OLD-2.md')),
      (r, what) => failsFor(r, what, 'accord/archive/OLD-2.md'),
    );
    eachScript(
      () => branch([...frozen, ['accord/archive/OLD-2/verification.md', 'v\n']], (repo) => put(repo, 'accord/archive/OLD-2/verification.md', 'forged\n')),
      (r, what) => failsFor(r, what, 'accord/archive/OLD-2/verification.md'),
    );
  });

  // A file turned into a symlink keeps its path but not its content. Where symlinks are not made, git reads a file holding the target as the link,
  // so the two ways of making the link are two tests and the runner skips the one that does not fit the host.
  const symlinkFails = (turn: (repo: string, path: string) => void): void => {
    const frozen: Entry[] = [['accord/archive/OLD-2.md', doneTicket('OLD-2')]];
    const failsFor = (r: Run, what: string, path: string): void => {
      const detail = `${what}: ${r.out}${r.err}`;
      expect(r.code, detail).toBe(1);
      expect(r.out, detail).toContain(FROZEN(path));
    };
    eachScript(() => branch(frozen, (repo) => turn(repo, 'accord/archive/OLD-2.md')), (r, what) => failsFor(r, what, 'accord/archive/OLD-2.md'));
  };

  it.runIf(process.platform === 'win32')('risk:security turning a file that is in accord/archive/ at the base into a symlink entry fails naming the file', () => {
    symlinkFails((repo, path) => {
      put(repo, path, 'docs/readme.md');
      gitRun(repo, 'update-index', '--cacheinfo', `120000,${gitRun(repo, 'hash-object', '-w', path).trim()},${path}`);
    });
  });

  it.skipIf(process.platform === 'win32')('risk:security turning a file that is in accord/archive/ at the base into a symlink fails naming the file', () => {
    symlinkFails((repo, path) => {
      drop(repo, path);
      symlinkSync('../../docs/readme.md', join(repo, ...path.split('/')));
    });
  });

  it('risk:regression adding a dropped draft to accord/archive/ beside a file already there passes', () => {
    const frozen: Entry[] = [['accord/archive/OLD-2.md', doneTicket('OLD-2')]];
    eachScript(() => branch([...frozen, ...DROPPED_DRAFT], move(DROPPED_DRAFT)), expectLintOnlyPass);
  });

  // An epic goal that was never approved, verified or ac-hashed may be edited and moved in one pull request; one that carries approved_hash may not.
  const epic = (extra: string, status: string): string => `---\nid: E-1\ntype: epic\nstatus: ${status}\n${extra}---\n\n## Intent\ngoal\n`;
  const CHILD = doneFiles('S-1');
  const cycleClose = (extra: string) => () =>
    branch(
      [['accord/tickets/E-1.md', epic(extra, 'draft')], ...CHILD],
      (repo) => put(repo, 'accord/tickets/E-1.md', epic(extra, 'closed')),
      (repo) => {
        put(repo, 'accord/archive/E-1.md', readFileSync(join(repo, 'accord', 'tickets', 'E-1.md')));
        drop(repo, 'accord/tickets/E-1.md');
        move(CHILD)(repo);
      },
    );

  it('risk:security an unprotected goal epic edited to closed in one commit and moved with its done children in the next passes with lint only', () => {
    eachScript(cycleClose(''), expectLintOnlyPass);
  });

  it('risk:security the same two-commit branch fails for an epic that carries approved_hash at the base', () => {
    eachScript(cycleClose('approved_hash: "fnv1a64:0000000000000000"\n'), (r, what) => {
      expectRefused(r, what, 'E-1');
      expect(r.out, what).not.toContain('S-1: an approved or done ticket');
    });
  });

  it('risk:security the branch accord cycle close really pushes passes both copies of the script with lint only', async () => {
    const c = makeClone({ tickets: [] });
    clones.push(c);
    const goal = laneTicket('E-1', { lane: 'S', frontmatter: ['status: draft'], body: LANE_S_BODY }).replace('type: story', 'type: epic');
    writeFiles(c.root, {
      'accord/cycles/w50.md': '---\nname: w50\nstart: 2026-12-07\nend: 2026-12-18\ngoals: [E-1]\n---\n\nShip the export.\n',
      'accord/tickets/E-1.md': goal,
    });
    writeDoneFolder(c.root, 'S-1', (id) => finishedTicket(id, 'abc1234'), { parent: 'E-1' });
    commitAll(c.root, 'cycle fixture');
    c.git('push', '-q', 'origin', 'main');
    const base = c.git('rev-parse', 'origin/main').trim();
    const closed = await runAccord(['cycle', 'close', 'w50', '--done', 'E-1'], c.root);
    expect(closed.code, closed.out + closed.err).toBe(0);
    for (const [what, script] of SCRIPTS) {
      const dir = c.otherClone();
      gitRun(dir, 'checkout', '-q', 'cycle/w50-close');
      expect(gitRun(dir, 'rev-parse', 'origin/main').trim(), what).toBe(base);
      expectLintOnlyPass(runScript(dir, { base, script }), what);
    }
  }, 120_000);

  // The CI exception is for finished work: the script asks the CLI whether the ticket at the base was finished and fails closed on any answer but yes.
  const UNFINISHED: Entry[] = [
    ['accord/tickets/OPEN-1.md', '---\nid: OPEN-1\nstatus: open\napproved_hash: "fnv1a64:0000000000000000"\nverified: []\n---\n\n## Intent\nnot done\n'],
    ['src/a.js', 'ok();\n'],
  ];
  const evil = (repo: string): void => put(repo, 'src/a.js', 'evil();\n');

  it('risk:security a byte-identical move of an approved ticket that is not finished fails with the deletion refusal and the code is never gated away', () => {
    eachScript(
      () => branch(UNFINISHED, move(UNFINISHED.slice(0, 1)), evil),
      (r, what, _repo, asks) => {
        expectRefused(r, what, 'OPEN-1');
        expect(r.checks.length, what).toBe(asks ? 0 : 1);
        if (!asks) expect(r.checks[0], what).toContain('archive --finished=OPEN-1');
      },
      { finished: '' },
    );
  });

  it('risk:security a move of an approved ticket fails closed when the CLI cannot say whether it is finished', () => {
    const files = doneFiles('OLD-1');
    // The command asks no other process, so the stub's error never reaches it: it reads the same ticket as finished.
    eachScript(() => branch(files, move(files)), (r, what, _repo, asks) => (asks ? expectLintOnlyPass(r, what) : expectRefused(r, what, 'OLD-1')), { finished: '!error' });
    // What the command itself cannot read is not finished either.
    const unreadable: Entry[] = [['accord/tickets/OLD-1.md', '---\nstatus: closed\napproved_hash: "x"\n: : :\n---\n']];
    eachScript(() => branch(unreadable, move(unreadable)), (r, what) => expectRefused(r, what, 'OLD-1'), { finished: '!error' });
  });

  it('risk:security the finished question names the ticket at the base, and an unprotected ticket is never asked about', () => {
    const files = doneFiles('OLD-1');
    eachScript(
      () => branch(files, move(files)),
      (r, what, _repo, asks) => {
        expectLintOnlyPass(r, what);
        expect(r.checks.length, what).toBe(asks ? 0 : 1);
        if (!asks) expect(r.checks[0], what).toMatch(/archive --finished=OLD-1 --base [0-9a-f]{40}$/);
      },
    );
    eachScript(
      () => branch(DROPPED_DRAFT, move(DROPPED_DRAFT)),
      (r, what) => {
        expectLintOnlyPass(r, what);
        expect(r.checks, what).toEqual([]);
      },
    );
  });

  // The two tickets are real ones in a real repository and the stub hands the question to the built CLI, so the script and the verb meet.
  const realBranch = (moved: string): { repo: string; base: string } => {
    const repo = makeEmptyRepo();
    repos.push(repo);
    put(repo, 'accord/config.yml', CONFIG);
    writeDoneFolder(repo, 'A-1', (id) => finishedTicket(id, 'abc1234'));
    put(repo, 'accord/tickets/B-1.md', setFrontmatterKey(laneTicket('B-1'), 'approved_hash', 'fnv1a64:0000000000000000'));
    const base = commitAll(repo, 'base');
    const files = gitRun(repo, 'ls-files', '-z', '--', `accord/tickets/${moved}.md`, `accord/tickets/${moved}`).split('\0').filter((f) => f !== '');
    for (const f of files) {
      mkdirSync(dirname(join(repo, ...archived(f).split('/'))), { recursive: true });
      gitRun(repo, 'mv', f, archived(f));
    }
    commitAll(repo, 'move');
    return { repo, base };
  };

  // each run starts the built CLI, so the two cases are two tests with a wider bound than the stubbed ones
  it('risk:security with the built CLI a finished ticket moves out of accord/tickets/ through both scripts', () => {
    eachScript(() => realBranch('A-1'), expectLintOnlyPass, { cli: true });
  }, 120_000);

  it('risk:security with the built CLI an approved ticket that never finished does not move through either script', () => {
    eachScript(() => realBranch('B-1'), (r, what) => expectRefused(r, what, 'B-1'), { cli: true });
  }, 120_000);

  it('risk:security files added to accord/archive/ that no moved ticket explains fail naming each path', () => {
    const frozen: Entry[] = [
      ['accord/archive/OLD-2.md', doneTicket('OLD-2')],
      ['accord/archive/OLD-2/verification.md', 'v\n'],
    ];
    const ADDED = (path: string): string => `${path}: a file added to accord/archive/ is not a ticket this pull request moves from accord/tickets/ - remove it`;
    eachScript(
      () =>
        branch(frozen, (repo) => {
          put(repo, 'accord/archive/OLD-2/review.md', 'new\n');
          put(repo, 'accord/archive/FAKE-9.md', doneTicket('FAKE-9'));
          put(repo, 'accord/archive/notes.txt', 'stray\n');
          put(repo, 'src/a.js', 'evil();\n');
        }),
      (r, what) => {
        const detail = `${what}: ${r.out}${r.err}`;
        expect(r.code, detail).toBe(1);
        for (const path of ['accord/archive/OLD-2/review.md', 'accord/archive/FAKE-9.md', 'accord/archive/notes.txt']) expect(r.out, detail).toContain(ADDED(path));
        expect(r.out, detail).not.toContain(NOTHING_TO_GATE);
      },
    );
  });

  it('risk:security an archive copy of a ticket that is still in accord/tickets/ fails as an added file', () => {
    const live: Entry[] = [['accord/tickets/OLD-4.md', '---\nid: OLD-4\nstatus: open\n---\n\n## Intent\nx\n']];
    eachScript(
      () => branch(live, (repo) => put(repo, 'accord/archive/OLD-4.md', 'copy\n')),
      (r, what) => {
        expect(r.code, what).toBe(1);
        expect(r.out, what).toContain('accord/archive/OLD-4.md: a file added to accord/archive/ is not a ticket this pull request moves');
      },
    );
  });
});
