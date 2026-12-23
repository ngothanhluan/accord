// The generated CI script reads the paths a pull request changes from `git diff -z`, one NUL-terminated
// entry each. With `core.quotePath=false` git still quotes a path that holds a double quote, a backslash,
// a tab or a newline, so a pattern anchored on `accord/tickets/` never matched such a record and the
// ticket it belongs to went ungated.
//
// The script is lifted out of the emitted document and run verbatim under bash with a stub `npx` first on
// PATH that records its argv. The odd names are written into the repository with git plumbing
// (`hash-object`, `update-index --cacheinfo`, `commit-tree`), so no such file name ever reaches the file
// system of a Windows host.
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { initFiles } from '@accord-dev/accord-core';
import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import pkg from '../package.json' with { type: 'json' };
import { cleanup, commitAll, gitRun, makeEmptyRepo } from './helpers/repo.js';

interface Workflow {
  jobs: { accord: { steps: Array<{ run?: string }> } };
}

const SCRIPT = (() => {
  const yml = initFiles({ name: pkg.name, version: pkg.version }).find((f) => f.path === '.github/workflows/accord.yml')?.text ?? '';
  const steps = (parse(yml) as unknown as Workflow).jobs.accord.steps.filter((s) => s.run !== undefined);
  expect(steps.length, 'exactly one step carries a run: body').toBe(1);
  return steps[0].run as string;
})();

// One environment knob, as the long script test has it: a Windows host whose PATH resolves `bash` to the WSL shim
// sees another file system.
const BASH = process.env.ACCORD_BASH ?? 'bash';
let noBash = false;
try {
  execFileSync(BASH, ['-c', 'exit 0'], { stdio: 'ignore' });
} catch {
  noBash = true;
}

const repos: string[] = [];
afterEach(() => {
  for (const repo of repos.splice(0)) cleanup(repo);
});

const APPROVED = '---\nid: T-1\nstatus: open\napproved_hash: "fnv1a64:0000000000000000"\n---\n\n## Intent\nold\n';

/** Run git in the sandbox with `input` on stdin; the sandbox is a directory this test made. */
function gitIn(repo: string, input: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd: repo, encoding: 'utf8', input }).trim();
}

/** The tree object holding `entries` (mode, type, sha, name), built by `mktree -z`, which takes any name. */
function mktree(repo: string, entries: ReadonlyArray<readonly [string, string, string, string]>): string {
  return gitIn(repo, entries.map(([mode, type, sha, name]) => `${mode} ${type} ${sha}\t${name}\0`).join(''), 'mktree', '-z');
}

/** The entries of tree `tree`, as mktree takes them. */
function entriesOf(repo: string, tree: string): Array<readonly [string, string, string, string]> {
  const raw = execFileSync('git', ['ls-tree', '-z', tree], { cwd: repo, encoding: 'utf8' });
  return raw
    .split('\0')
    .filter((e) => e !== '')
    .map((e) => {
      const tab = e.indexOf('\t');
      const [mode, type, sha] = e.slice(0, tab).split(' ');
      return [mode, type, sha, e.slice(tab + 1)] as const;
    });
}

/**
 * A repository whose base commit holds the approved ticket T-1; `records` are then added to HEAD as files of
 * the folder accord/tickets/T-1/ and `docs` as files under docs/, through tree objects only (git refuses a
 * newline in a path through the index, and a Windows host cannot hold some of these names).
 */
function sandbox(records: readonly string[], docs: readonly string[] = []): { repo: string; base: string } {
  const repo = makeEmptyRepo();
  repos.push(repo);
  mkdirSync(join(repo, 'accord', 'tickets'), { recursive: true });
  writeFileSync(join(repo, 'accord', 'tickets', 'T-1.md'), APPROVED);
  const base = commitAll(repo);
  if (records.length === 0 && docs.length === 0) return { repo, base };
  writeFileSync(join(repo, 'blob.txt'), 'record\n');
  const blob = gitRun(repo, 'hash-object', '-w', 'blob.txt').trim();
  const files = (names: readonly string[]) => names.map((n) => ['100644', 'blob', blob, n] as const);
  let root = entriesOf(repo, `${base}^{tree}`);
  const swap = (entries: typeof root, name: string, sha: string) => [...entries.filter((e) => e[3] !== name), ['040000', 'tree', sha, name] as const];
  if (records.length > 0) {
    const accord = entriesOf(repo, `${base}:accord`);
    const tickets = entriesOf(repo, `${base}:accord/tickets`);
    const folder = mktree(repo, files(records));
    root = swap(root, 'accord', mktree(repo, swap(accord, 'tickets', mktree(repo, swap(tickets, 'T-1', folder)))));
  }
  if (docs.length > 0) root = swap(root, 'docs', mktree(repo, files(docs)));
  const tree = mktree(repo, root);
  const commit = gitRun(
    repo,
    '-c', 'user.email=fixture@example.invalid', '-c', 'user.name=fixture', '-c', 'commit.gpgsign=false',
    'commit-tree', tree, '-p', base, '-m', 'records',
  ).trim();
  gitRun(repo, 'update-ref', 'HEAD', commit);
  return { repo, base };
}

/** Run the script verbatim; returns the stub's recorded calls, one per line, and the exit code. */
function runScript(repo: string, base: string): { code: number; out: string; calls: string[] } {
  const bin = join(repo, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(repo, 'script.sh'), SCRIPT);
  writeFileSync(join(bin, 'npx'), '#!/bin/sh\nprintf \'%s\\n\' "$*" >> calls.log\nexit 0\n');
  chmodSync(join(bin, 'npx'), 0o755);
  writeFileSync(join(repo, 'calls.log'), '');
  const env = { ...process.env, PATH: bin + delimiter + (process.env.PATH ?? ''), BASE: base };
  let code = 0;
  let out: string;
  try {
    out = execFileSync(BASH, ['--noprofile', '--norc', '-eo', 'pipefail', 'script.sh'], { cwd: repo, encoding: 'utf8', env });
  } catch (e) {
    const failure = e as { status?: number; stdout?: string };
    code = failure.status ?? -1;
    out = String(failure.stdout ?? '');
  }
  const calls = readFileSync(join(repo, 'calls.log'), 'utf8')
    .split('\n')
    .filter((l) => l !== '')
    .map((l) => l.replace(/ --base \S+$/, ''));
  return { code, out, calls };
}

const gated = (calls: string[]): string[] => calls.filter((c) => / gate done /.test(c)).map((c) => c.replace(/^.* gate done /, ''));

describe('risk:security the CI script reads its ticket path lists NUL-separated', () => {
  it('risk:security a record whose name holds a double quote gates its ticket', { timeout: 60_000 }, ({ skip }) => {
    if (noBash) skip();
    const { repo, base } = sandbox(['a"b.md']);
    const result = runScript(repo, base);
    expect(result.code, result.out).toBe(0);
    expect(gated(result.calls), result.calls.join(' | ')).toEqual(['T-1']);
  });

  it('risk:regression a newline and a backslash in names under one folder gate the ticket once', { timeout: 60_000 }, ({ skip }) => {
    if (noBash) skip();
    const { repo, base } = sandbox(['a\nb.md', 'c\\d.md', 'e\tf.md']);
    const result = runScript(repo, base);
    expect(result.code, result.out).toBe(0);
    expect(gated(result.calls), result.calls.join(' | ')).toEqual(['T-1']);
  });

  it('risk:regression a plain folder record still gates its ticket and a docs-only change still gates nothing', { timeout: 60_000 }, ({ skip }) => {
    if (noBash) skip();
    const plain = sandbox(['plan.md']);
    expect(gated(runScript(plain.repo, plain.base).calls)).toEqual(['T-1']);
    const docs = sandbox([], ['note.md']);
    const none = runScript(docs.repo, docs.base);
    expect(none.code, none.out).toBe(0);
    expect(gated(none.calls)).toEqual([]);
  });

  it('risk:regression the emitted script reads both lists with diff -z and no longer pipes --name-only into grep', () => {
    expect(SCRIPT.match(/diff -z --name-only/g)?.length).toBe(2);
    expect(SCRIPT).not.toMatch(/--name-only[^\n]*\| grep -E '\^accord\/tickets\//);
  });
});

it('risk:regression every case pattern inside a $( ) of the CI script opens with a parenthesis, since bash 3.2 (macOS) ends the $( ) at a lone one', () => {
  const bodies = [...SCRIPT.matchAll(/=\$\(while [\s\S]*?\ndone < /g)].map((m) => m[0]);
  expect(bodies.length, 'the two path lists are read in a $( )').toBe(2);
  const lone = bodies.flatMap((b) => b.split('\n')).filter((l) => /^\s*[^\s(][^\s(]*\)(\s|$)/.test(l));
  expect(lone).toEqual([]);
});
