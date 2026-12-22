// A slice's pull request is read from its link first, and trusted only when it holds the slice: `accord repos status <id>` takes the `- slice <n> pr #<N> <repo>` line of the ledger before it looks up a pull request by
// the name of the slice's branch, and a link or a branch-name hit whose head does not hold the slice's commits (a sibling ticket's same-named branch, a link to another branch's pull request) is never taken for it. When the real
// pull request comes from another head the command prints the `accord pr link` line that records it, and that line must run as printed. The command writes nothing. `gh` is intercepted as in repos-status.test.ts (a recorded
// argv array, never a spawn); `git` stays real in two sibling clones.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { recordSlicePr, REPOS_FROM, sliceRecordFile } from '@accord-dev/accord-core';
import { claimedUnder, commitAll, run, writeFiles } from './helpers/repo.js';
import { reposCopy, useRepoSandboxes, type Repos } from './helpers/repos.js';

/** What the fake `gh` answers: a string is stdout, an Error is a failed call. Set per case. */
const gh = vi.hoisted(() => ({
  calls: [] as { args: string[]; env: Record<string, string | undefined> }[],
  answer: (() => '') as (args: string[]) => string | Error,
}));
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFileSync: (file: string, args: string[], opts: unknown) => {
      if (file !== 'gh') return (actual.execFileSync as unknown as (...a: unknown[]) => unknown)(file, args, opts);
      gh.calls.push({ args, env: (opts as { env?: Record<string, string | undefined> }).env ?? {} });
      const out = gh.answer(args);
      if (out instanceof Error) throw out;
      return out;
    },
  };
});

useRepoSandboxes();

const CLAIM = 't/ST-9';
const LEDGER = 'accord/tickets/ST-9/ledger.md';
const RECORD_DIR = 'accord/tickets/ST-9/slices';
const CLAIM_RECORD = sliceRecordFile('ST-9', 'claim');
const M = 'e'.repeat(40);

/** The ticket's records as written in `dir`: an older ledger.md (still read) and every record file (slice open and `accord pr link` write these since 22-26), one text. */
function recordsText(dir: string): string {
  const files = [join(dir, LEDGER), ...(existsSync(join(dir, RECORD_DIR)) ? readdirSync(join(dir, RECORD_DIR)).sort().map((n) => join(dir, RECORD_DIR, n)) : [])];
  return files.filter((p) => existsSync(p)).map((p) => readFileSync(p, 'utf8')).join('\n--\n');
}
const posix = (p: string): string => p.replace(/\\/g, '/');
const task = (n: number, files: string): string => `## Task ${n}: Step ${n}\ncovers: @ac-${n}\nfiles: ${files}\nverify: export#step-${n} (@ac-${n})\nafter: none\nDo step ${n}.\n`;
const slice = (n: number, repo?: string): string => `## Slice ${n}: Part ${n}\n${repo === undefined ? '' : `repo: ${repo}\n`}tasks: ${n}\ncovers: @ac-${n}\n`;

/** ST-9 claimed on t/ST-9 of the svc clone, planned with slice 1 in tools and slice 2 here, the plan committed. */
async function planned(r: Repos): Promise<void> {
  r.git(r.svc, 'switch', '-q', '-c', CLAIM);
  claimedUnder(r.svc, REPOS_FROM, 'ST-9');
  expect((await run(['approve', 'ST-9'], r.svc)).code).toBe(0);
  writeFiles(r.svc, { 'src/svc.ts': 'export const svc = 1;\n' });
  const base = commitAll(r.svc);
  const toolsSha = r.git(r.tools, 'rev-parse', 'refs/remotes/origin/main').trim();
  const text = ['---', `baseline: ${base}`, `baseline_tools: ${toolsSha}`, '---', '', '# Plan', '', task(1, 'tools:src/Tools.cs'), task(2, 'src/svc.ts'), slice(1, 'tools'), slice(2)].join('\n');
  writeFiles(r.svc, { 'accord/tickets/ST-9/plan.md': text });
  commitAll(r.svc);
}

const toolsWt = (r: Repos): string => posix(join(r.parent, 'tools-st-9'));

/** The tools worktree of ST-9 opened on slice 1 with one commit on it; returns the commit, slice 1's tip. */
async function toolsOneCommitted(r: Repos): Promise<string> {
  const res = await run(['worktree', 'slice', 'ST-9', '1'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  writeFiles(toolsWt(r), { 'src/Tools.cs': 'class Tools { int one; }\n' });
  return commitAll(toolsWt(r), 'tools slice one');
}

/** A commit of the tools clone that shares no history with the slice: what a sibling ticket's same-named branch holds. */
const unrelated = (r: Repos): string => r.git(r.tools, 'commit-tree', 'HEAD^{tree}', '-m', 'sibling ticket').trim();

/** `repos status` leaves no trace: every ref of both clones and the ledger of the checkout. */
const traces = (r: Repos): string => [r.git(r.svc, 'for-each-ref', '--format=%(refname) %(objectname)'), r.git(r.tools, 'for-each-ref', '--format=%(refname) %(objectname)'), recordsText(r.svc)].join('\n--\n');

interface Said {
  /** `gh pr list --head <branch>`: the rows by branch. */
  list?: Record<string, unknown[]>;
  /** `gh pr view <n>`: the view by number. */
  view?: Record<number, unknown>;
  /** `gh api .../commits/<sha>/pulls`: the answer, or a failed call. */
  pulls?: unknown;
}

/** Route the fake `gh`: any call not named here fails, so a call the command should not make shows. */
function says(s: Said): void {
  gh.calls.length = 0;
  gh.answer = (args) => {
    if (args[0] === 'pr' && args[1] === 'list') return JSON.stringify(s.list?.[args[args.indexOf('--head') + 1]] ?? []);
    if (args[0] === 'pr' && args[1] === 'view') {
      const view = s.view?.[Number(args[2])];
      return view === undefined ? new Error(`no pull request ${args[2]}`) : JSON.stringify(view);
    }
    if (args[0] === 'api' && /^repos\/\{owner\}\/\{repo\}\/commits\/[0-9a-f]{40}\/pulls$/.test(args[1])) return s.pulls === undefined ? new Error('api failed') : JSON.stringify(s.pulls);
    return new Error('unexpected gh call: ' + args.join(' '));
  };
}

/** Commit the pull request line of a slice (slice 1, in tools, when not told) to the claim branch's record file of ST-9, as `accord pr link` does on that branch. */
function linked(r: Repos, n: number, at: { slice: number; repo?: string } = { slice: 1, repo: 'tools' }): void {
  const file = join(r.svc, CLAIM_RECORD);
  writeFiles(r.svc, { [CLAIM_RECORD]: recordSlicePr(existsSync(file) ? readFileSync(file, 'utf8') : undefined, at.slice, n, at.repo) as string });
  commitAll(r.svc, `accord: ST-9 slice ${at.slice} pr #${n}`);
}

/** Do what a printed delete step says, reading the lines, the folder and the command from the line itself; the commit has a person's own message. Returns the command's result. */
async function carriedOut(r: Repos, hint: string): Promise<{ code: number; out: string; err: string }> {
  const [, named, folder, command] = /^next: delete each (.+) line under (\S+) and commit that, then run accord (.+)$/.exec(hint) as RegExpExecArray;
  const drop = new Set(named.split(' and '));
  for (const name of readdirSync(join(r.svc, folder), { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.md'))) {
    const path = join(r.svc, folder, name);
    writeFileSync(path, readFileSync(path, 'utf8').split('\n').filter((l) => !drop.has(l)).join('\n'));
  }
  commitAll(r.svc, 'drop the link to the newer pull request');
  return run(command.split(' '), r.svc);
}

const lines = (out: string): string[] => out.trimEnd().split('\n');

it('risk:regression a slice whose ledger links #9 reads #9 through gh pr view, not by branch name, and copies its PR and Merged lines', async () => {
  const r = reposCopy();
  await planned(r);
  const tip = await toolsOneCommitted(r);
  linked(r, 9);
  says({ view: { 9: { number: 9, state: 'MERGED', isDraft: false, mergeCommit: { oid: M }, headRefOid: tip } } });
  const before = traces(r);
  const res = await run(['repos', 'status', 'ST-9'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  const out = lines(res.out);
  expect(out).toContain(`slice 1: pr #9 merged ${M}`);
  expect(out).toContain('record: PR: #9');
  expect(out).toContain(`record: Merged: ${M}`);
  expect(gh.calls.map((c) => c.args.slice(0, 3))).toEqual([['pr', 'view', '9']]);
  expect(gh.calls[0].env.GH_REPO).toBe('acme/tools');
  expect(traces(r)).toBe(before);
}, 120_000);

it('risk:regression a pull request that is only closed by branch name, with an open one from another head holding the slice tip, prints the link command and changes nothing', async () => {
  const r = reposCopy();
  await planned(r);
  const tip = await toolsOneCommitted(r);
  says({ list: { 'slice/ST-9/1': [{ number: 7, state: 'CLOSED', isDraft: false, mergeCommit: null }] }, pulls: [{ number: 8, state: 'closed' }, { number: 9, state: 'open' }] });
  const before = traces(r);
  const res = await run(['repos', 'status', 'ST-9'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(lines(res.out)).toContain('slice 1: pr #7 closed');
  expect(lines(res.out)).toContain('next: accord pr link ST-9 --slice 1 9');
  const asked = gh.calls.find((c) => c.args[0] === 'api');
  expect(asked?.args[1]).toBe(`repos/{owner}/{repo}/commits/${tip}/pulls`);
  expect(asked?.env.GH_REPO).toBe('acme/tools');
  expect(traces(r)).toBe(before);
}, 120_000);

it('risk:regression a slice with no pull request by branch name gets the same hint when an open pull request from another head holds its tip (a branch that is renamed)', async () => {
  const r = reposCopy();
  await planned(r);
  await toolsOneCommitted(r);
  says({ pulls: [{ number: 9, state: 'open' }] });
  const before = traces(r);
  const res = await run(['repos', 'status', 'ST-9'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(lines(res.out)).toContain('slice 1: pr none');
  expect(lines(res.out)).toContain('next: accord pr link ST-9 --slice 1 9');
  expect(traces(r)).toBe(before);
}, 120_000);

it('risk:regression M15: the printed hint, run as printed, exits 0 and links the slice', async () => {
  const r = reposCopy();
  await planned(r);
  const tip = await toolsOneCommitted(r);
  says({ pulls: [{ number: 9, state: 'open' }], view: { 9: { number: 9, state: 'OPEN', headRefOid: tip, headRefName: 'renamed/by-hand', baseRefName: 'main' } } });
  const before = traces(r);
  const first = await run(['repos', 'status', 'ST-9'], r.svc);
  expect(traces(r), 'repos status itself wrote nothing').toBe(before);
  const hint = lines(first.out).find((l) => l.startsWith('next: '));
  expect(hint, first.out).toBe('next: accord pr link ST-9 --slice 1 9');
  const printed = (hint as string).slice('next: '.length).split(' ');
  expect(printed[0]).toBe('accord');
  const res = await run(printed.slice(1), r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(res.out).toContain('linked: slice 1 of ST-9 -> #9');
  expect(recordsText(r.svc)).toContain('- slice 1 pr #9 tools\n');
}, 120_000);

it("risk:regression a head-name hit whose head is a sibling ticket's unrelated history is not the slice's pull request and is said so", async () => {
  const r = reposCopy();
  await planned(r);
  await toolsOneCommitted(r);
  const sibling = unrelated(r);
  says({ list: { 'slice/ST-9/1': [{ number: 7, state: 'OPEN', isDraft: false, mergeCommit: null, headRefOid: sibling }] } });
  const before = traces(r);
  const res = await run(['repos', 'status', 'ST-9'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  const out = lines(res.out);
  expect(out).toContain("slice 1: pr none (#7 on slice/ST-9/1 does not hold this slice's commits)");
  expect(out.some((l) => l.startsWith('record: PR:'))).toBe(false);
  expect(out.some((l) => l.startsWith('next:'))).toBe(false);
  expect(traces(r)).toBe(before);
}, 120_000);

it("risk:regression a link whose head does not hold the slice is said so, copies no PR line for it, and the hint names the open pull request that holds the tip", async () => {
  const r = reposCopy();
  await planned(r);
  await toolsOneCommitted(r);
  const sibling = unrelated(r);
  linked(r, 9);
  says({ view: { 9: { number: 9, state: 'OPEN', isDraft: false, mergeCommit: null, headRefOid: sibling } }, pulls: [{ number: 11, state: 'open' }] });
  const before = traces(r);
  const res = await run(['repos', 'status', 'ST-9'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  const out = lines(res.out);
  expect(out).toContain("slice 1: pr #9 (linked; does not hold this slice's commits)");
  expect(out.filter((l) => l.includes('record: PR: #9'))).toHaveLength(0);
  expect(out).toContain('next: accord pr link ST-9 --slice 1 11');
  expect(traces(r)).toBe(before);
}, 120_000);

it('risk:regression a link with a higher number than the pull request that holds the slice: the printed step names the line to delete first, and carried out as printed it links it', async () => {
  const r = reposCopy();
  await planned(r);
  const tip = await toolsOneCommitted(r);
  const sibling = unrelated(r);
  linked(r, 20);
  says({ view: { 20: { number: 20, state: 'OPEN', isDraft: false, mergeCommit: null, headRefOid: sibling }, 11: { number: 11, state: 'OPEN', headRefOid: tip } }, pulls: [{ number: 11, state: 'open' }] });
  const before = traces(r);
  const res = await run(['repos', 'status', 'ST-9'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(traces(r), 'repos status itself wrote nothing').toBe(before);
  const hint = lines(res.out).find((l) => l.startsWith('next: '));
  expect(hint, res.out).toBe('next: delete each - slice 1 pr #20 tools line under accord/tickets/ST-9/ and commit that, then run accord pr link ST-9 --slice 1 11');
  const done = await carriedOut(r, hint as string);
  expect(done.code, done.out + done.err).toBe(0);
  expect(done.out).toContain('linked: slice 1 of ST-9 -> #11');
  expect(recordsText(r.svc)).not.toContain('pr #20');
}, 120_000);

it('risk:regression the same step for a slice of this repository: the higher line first, then the command', async () => {
  const r = reposCopy();
  await planned(r);
  r.git(r.svc, 'switch', '-q', '-c', 'slice/ST-9/2');
  writeFiles(r.svc, { 'src/svc.ts': 'export const svc = 2;\n' });
  const tip = commitAll(r.svc, 'svc slice two');
  r.git(r.svc, 'switch', '-q', CLAIM);
  const sibling = r.git(r.svc, 'commit-tree', 'HEAD^{tree}', '-m', 'sibling ticket').trim();
  linked(r, 20, { slice: 2 });
  says({ view: { 20: { number: 20, state: 'OPEN', isDraft: false, mergeCommit: null, headRefOid: sibling }, 11: { number: 11, state: 'OPEN', headRefOid: tip } }, pulls: [{ number: 11, state: 'open' }] });
  const before = traces(r);
  const res = await run(['repos', 'status', 'ST-9'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(traces(r), 'repos status itself wrote nothing').toBe(before);
  expect(lines(res.out)).toContain("slice 2: pr #20 (linked; does not hold this slice's commits)");
  const hint = lines(res.out).find((l) => l.startsWith('next: '));
  expect(hint, res.out).toBe('next: delete each - slice 2 pr #20 line under accord/tickets/ST-9/ and commit that, then run accord pr link ST-9 --slice 2 11');
  const done = await carriedOut(r, hint as string);
  expect(done.code, done.out + done.err).toBe(0);
  expect(done.out).toContain('linked: slice 2 of ST-9 -> #11');
  expect(recordsText(r.svc)).not.toContain('pr #20');
}, 120_000);

it('risk:regression a link whose head is not in the clone cannot be shown not to hold the slice, so it is trusted without a fetch', async () => {
  const r = reposCopy();
  await planned(r);
  await toolsOneCommitted(r);
  linked(r, 9);
  says({ view: { 9: { number: 9, state: 'OPEN', isDraft: false, mergeCommit: null, headRefOid: 'a'.repeat(40) } } });
  const before = traces(r);
  const res = await run(['repos', 'status', 'ST-9'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(lines(res.out)).toContain('slice 1: pr #9 open');
  expect(lines(res.out)).toContain('record: PR: #9');
  expect(traces(r)).toBe(before);
}, 120_000);
