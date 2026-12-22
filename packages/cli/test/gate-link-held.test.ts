// `accord gate done` and the CI gate check, with git alone, that the pull request a slice is linked to holds the slice's recorded start, and never refuse on a head they cannot read. The head is the one the link
// names, read from the cached `refs/accord/pull/<N>` or fetched from origin's `refs/pull/<N>/head` by the one bounded reader; a head that descends from the recorded start and differs from it holds the slice. Real git in a
// bare origin and clones; `gh` is intercepted, gate done must make no call, and only the commands the printed lines name (`pr link`, `repos status`) are given answers.
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { recordSlicePr, recordSliceStart, REPOS_FROM } from '@accord-dev/accord-core';
import { claimedUnder, commitAll, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';
import { reposCopy, useRepoSandboxes, type Repos } from './helpers/repos.js';
import { cleanSlices, deleteBranch, freshClone, LEDGER, pullRef, SLICE_2, twoSlices, type TwoSlices } from './helpers/slice-merge.js';

/** Every `gh` call any code under test makes and the folder of every `git` call. `answer` is what the fake `gh` says: a string is stdout, an Error a failed call; by default every call fails. */
const gh = vi.hoisted(() => ({ calls: [] as string[][], cwds: [] as string[], answer: ((args: string[]) => new Error('gh must not run: ' + args.join(' '))) as (args: string[]) => string | Error }));
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFileSync: (file: string, args: string[], opts: unknown) => {
      if (file === 'git') gh.cwds.push(String((opts as { cwd?: string } | undefined)?.cwd ?? ''));
      if (file !== 'gh') return (actual.execFileSync as unknown as (...a: unknown[]) => unknown)(file, args, opts);
      gh.calls.push(args);
      const out = gh.answer(args);
      if (out instanceof Error) throw out;
      return out;
    },
  };
});

useRepoSandboxes();

afterEach(() => {
  cleanSlices();
  gh.calls.length = 0;
  gh.answer = (args) => new Error('gh must not run: ' + args.join(' '));
});

const PR = 14;
const RENAMED = 'renamed-2';
const CI = { CI: 'true', GITHUB_REF: `refs/pull/${PR}/merge` };

interface Linked extends TwoSlices {
  /** The commit of the pull request line: slice 2's branch tip, which a pull request that holds the slice contains. */
  linkTip: string;
}

/** Slice 2 of ST-9 with `- slice 2 pr #14` committed and pushed, and origin's `refs/pull/14/head` at that commit (`holds`), at a commit sharing no history with the ticket (`unrelated`) or absent (`none`). */
function linkedSlice(pulls: 'holds' | 'unrelated' | 'none', start = true, prs: number[] = [PR]): Linked {
  const box = twoSlices({ start });
  let text = existsSync(join(box.dev, LEDGER)) ? readFileSync(join(box.dev, LEDGER), 'utf8') : undefined;
  for (const pr of prs) text = recordSlicePr(text, 2, pr) ?? text;
  writeFiles(box.dev, { [LEDGER]: text as string });
  const linkTip = commitMsg(box.dev, `accord: ST-9 slice 2 pr #${prs[prs.length - 1]}`);
  gitRun(box.dev, 'push', '-q', 'origin', SLICE_2);
  const linked = { ...box, linkTip };
  if (pulls !== 'none') pullAs(linked, prs[prs.length - 1], pulls);
  return linked;
}

/** Origin's `refs/pull/<n>/head` for pull request `n`: at the slice branch's tip (`holds`) or at a commit sharing no history with the ticket (`unrelated`). */
function pullAs(box: Linked, n: number, kind: 'holds' | 'unrelated'): void {
  if (kind === 'holds') {
    pullRef(box.origin, n, box.linkTip);
    return;
  }
  const other = gitRun(box.dev, 'commit-tree', 'HEAD^{tree}', '-m', 'a pull request of another history').trim();
  gitRun(box.dev, 'push', '-q', 'origin', `${other}:refs/pull/${n}/head`);
}

/** What CI has: a fresh clone of the pull request's branch, detached, with no local slice branch, no local index and no cached pull request head. */
function ciOf(box: Linked): string {
  gitRun(box.dev, 'push', '-q', 'origin', `${SLICE_2}:${RENAMED}`);
  deleteBranch(box.origin, SLICE_2);
  const ci = freshClone(box.origin, RENAMED);
  gitRun(ci, 'checkout', '-q', '--detach');
  gitRun(ci, 'branch', '-q', '-D', RENAMED);
  expect(gitRun(ci, 'for-each-ref', 'refs/accord').trim(), 'no cached pull request head in CI').toBe('');
  return ci;
}

interface Finding {
  rule: string;
  reason: string;
  level: string;
}
interface Done {
  code: number;
  findings: Finding[];
  unheld: Finding[];
  err: string;
}

/** `gate done ST-9 <flags> --json`: the exit code, the findings (the unheld ones apart) and stderr. */
async function done(dir: string, env: NodeJS.ProcessEnv, ...flags: string[]): Promise<Done> {
  const r = await run(['gate', 'done', 'ST-9', ...flags, '--json'], dir, env);
  expect(r.code, r.err).not.toBe(2);
  const findings = (JSON.parse(r.out) as { findings: Finding[] }).findings;
  return { code: r.code, findings, unheld: findings.filter((f) => f.rule === 'gate.slice-link-unheld'), err: r.err };
}

/** The same run after a commit that takes every `- slice <n> pr` line (and, with `starts`, every start line) out of the ledger: what the exit code is when the links are not there. */
async function withoutLink(dir: string, env: NodeJS.ProcessEnv, flags: string[], starts = false): Promise<Done> {
  const drop = starts ? /^- slice [0-9]+ (?:pr #|start )/ : /^- slice [0-9]+ pr #/;
  writeFiles(dir, { [LEDGER]: readFileSync(join(dir, LEDGER), 'utf8').split('\n').filter((l) => !drop.test(l)).join('\n') });
  commitMsg(dir, 'take the links out');
  return done(dir, env, ...flags);
}

/** The `warning: not checked:` lines of stderr. */
const notChecked = (err: string): string[] => err.split('\n').filter((l) => l.startsWith('warning: not checked:'));

/** Origin of `dir` set to a folder that does not exist: git cannot reach it. */
function goOffline(dir: string): void {
  gitRun(dir, 'remote', 'set-url', 'origin', join(mkdtempSync(join(tmpdir(), 'accord-offline-')), 'missing.git'));
}

/** The argv of the `accord` line a finding ends with (`next: accord pr link ST-9 --slice 2 14`), as a person would type it: split on spaces, `accord` dropped. Undefined when the reason ends with no such line. */
const printedArgv = (reason: string): string[] | undefined => /; next: accord ([^;]*)$/.exec(reason)?.[1].split(' ');

/** What `gh pr view <n>` answers for `pr link`: the pull request, open, at `head`. */
const prView = (n: number, head: string): string => JSON.stringify({ number: n, state: 'OPEN', headRefOid: head, headRefName: 'renamed-2', baseRefName: 'main' });

/** The `- slice 2 pr #<N>` lines of the ticket's records: an older ledger.md first (still read), then every record file (`accord pr link` writes the one of its own branch since 22-26). */
const RECORD_DIR = 'accord/tickets/ST-9/slices';
const ledgerPrs = (dir: string): string[] => {
  const files = [join(dir, LEDGER), ...(existsSync(join(dir, RECORD_DIR)) ? readdirSync(join(dir, RECORD_DIR)).sort().map((n) => join(dir, RECORD_DIR, n)) : [])];
  return files.filter((p) => existsSync(p)).flatMap((p) => readFileSync(p, 'utf8').split('\n')).filter((l) => l.startsWith('- slice 2 pr #'));
};

// --- slices of another repository: the clone beside this checkout, as done-repos-gate.test.ts builds it ---

const CLAIM = 't/ST-9';
const TESTS = 'node -e "process.exit(0)"';
const MERGED = 'c'.repeat(40);
const TOOLS_PR = 41;
const posix = (p: string): string => p.replace(/\\/g, '/');
const task = (n: number, files: string): string => `## Task ${n}: Step ${n}\ncovers: @ac-${n}\nfiles: ${files}\nverify: export#step-${n} (@ac-${n})\nafter: none\nDo step ${n}.\n`;
const slice = (n: number, repo?: string): string => `## Slice ${n}: Part ${n}\n${repo === undefined ? '' : `repo: ${repo}\n`}tasks: ${n}\ncovers: @ac-${n}\n`;
const toolsWt = (r: Repos): string => posix(join(r.parent, 'tools-st-9'));

/** ST-9 claimed at REPOS_FROM on t/ST-9 of the svc clone, planned with slice 1 in tools and slice 2 here, the plan committed. */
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

/** Planned, the tools worktree opened on slice 1 with one commit on it, the ledger linking tools slice 1 to #41 from its start, and the verification record of that slice (with its Merged line unless `merged` is false). Returns the commit, tools slice 1's tip. */
async function linkedTools(r: Repos, merged = true): Promise<string> {
  await planned(r);
  const open = await run(['worktree', 'slice', 'ST-9', '1'], r.svc);
  expect(open.code, open.out + open.err).toBe(0);
  writeFiles(toolsWt(r), { 'src/Tools.cs': 'class Tools { int one; }\n' });
  const tip = commitAll(toolsWt(r), 'tools slice one');
  const toolsSha = r.git(r.tools, 'rev-parse', 'refs/remotes/origin/main').trim();
  const file = join(r.svc, LEDGER);
  const before = existsSync(file) ? readFileSync(file, 'utf8') : undefined;
  writeFiles(r.svc, { [LEDGER]: recordSlicePr(recordSliceStart(before, 1, toolsSha, 'tools') ?? before, 1, TOOLS_PR, 'tools') as string });
  const record = ['---', 'ticket: "ST-9"', `commit: "${'e'.repeat(40)}"`, 'reviewed_on: "2026-11-27"', '---', '', '## @ac-1 step one', '', 'Result: pass', '', 'Evidence: the tools case passed.', '', '## Repository tools', `Suite: passed ${TESTS}`, 'Slice: 1', `PR: #${TOOLS_PR}`, `Verified head: ${tip}`, ...(merged ? [`Merged: ${MERGED}`] : []), ''].join('\n');
  writeFiles(r.svc, { 'accord/tickets/ST-9/verification.md': record });
  commitAll(r.svc, 'link tools slice 1');
  return tip;
}

/** What the forge keeps for tools pull request #41: its head ref in the tools remote, at `commit` (pushed from the tools worktree first, so origin has the objects). */
function toolsPull(r: Repos, commit: string): void {
  r.git(toolsWt(r), 'push', '-q', '--force', 'origin', `${commit}:refs/pull/${TOOLS_PR}/head`);
}

const inTools = (r: Repos): string[] => gh.cwds.filter((c) => posix(c).toLowerCase().startsWith(posix(join(r.parent, 'tools')).toLowerCase()));
const TOOLS_LINK = `slice 1 (#${TOOLS_PR} tools)`;

describe('gate done checks with git that a linked pull request holds its slice', () => {
  it('risk:regression CI with no cache: a linked pull request whose head descends from the recorded start passes the link check, and the head is cached from origin', async () => {
    const box = linkedSlice('holds');
    const ci = ciOf(box);
    const res = await done(ci, CI, '--slice', 'auto');
    expect(res.unheld, JSON.stringify(res.findings)).toEqual([]);
    expect(res.err).not.toContain('not checked');
    expect(gitRun(ci, 'rev-parse', `refs/accord/pull/${PR}`).trim()).toBe(box.linkTip);
    expect(gh.calls).toEqual([]);
  }, 120_000);

  it('risk:regression CI with no cache: a linked pull request whose head does not hold the recorded start is refused with the head, the start and a next step', async () => {
    const box = linkedSlice('unrelated');
    const ci = ciOf(box);
    const res = await done(ci, CI, '--slice', 'auto');
    expect(res.code, JSON.stringify(res.findings)).toBe(1);
    expect(res.unheld).toHaveLength(1);
    const head = gitRun(ci, 'rev-parse', `refs/accord/pull/${PR}`).trim();
    expect(res.unheld[0].level).toBe('error');
    expect(res.unheld[0].reason).toContain('slice 2');
    expect(res.unheld[0].reason).toContain(`#${PR}`);
    expect(res.unheld[0].reason).toContain(head.slice(0, 12));
    expect(res.unheld[0].reason).toContain(box.s1.slice(0, 12));
    expect(res.unheld[0].reason).toContain('next: accord repos status ST-9');
    expect(gh.calls).toEqual([]);
  }, 120_000);

  it('risk:regression gate done makes no gh call in either run', async () => {
    const holding = linkedSlice('holds');
    await done(ciOf(holding), CI, '--slice', 'auto');
    const refusing = linkedSlice('unrelated');
    await done(ciOf(refusing), CI, '--slice', 'auto');
    expect(gh.calls).toEqual([]);
  }, 120_000);

  it('risk:regression no refs/pull/<N>/head on origin: one warning line names the slice and the pull request, nothing is refused, and the exit code is the run without the link line', async () => {
    const box = linkedSlice('none');
    const res = await done(box.dev, {}, '--slice', '2');
    expect(res.unheld).toEqual([]);
    expect(notChecked(res.err)).toHaveLength(1);
    expect(notChecked(res.err)[0]).toContain(`slice 2 (#${PR}): no refs/pull/${PR}/head on origin`);
    expect(res.code).toBe((await withoutLink(box.dev, {}, ['--slice', '2'])).code);
    expect(gh.calls).toEqual([]);
  }, 120_000);

  it('risk:regression origin unreachable and no cache: the same one warning line, no refusal, and the exit code of the run without the link line', async () => {
    const box = linkedSlice('holds');
    goOffline(box.dev);
    const res = await done(box.dev, {}, '--slice', '2');
    expect(res.unheld).toEqual([]);
    expect(notChecked(res.err)).toHaveLength(1);
    expect(notChecked(res.err)[0]).toContain(`slice 2 (#${PR}): origin could not be reached`);
    expect(res.code).toBe((await withoutLink(box.dev, {}, ['--slice', '2'])).code);
  }, 120_000);

  it('risk:regression two linked slices that cannot be read give one warning line that names both', async () => {
    const box = linkedSlice('none');
    const plan = join(box.dev, 'accord/tickets/ST-9/plan.md');
    writeFiles(box.dev, {
      'accord/tickets/ST-9/plan.md': readFileSync(plan, 'utf8') + '\n## Slice 3: Extra\ntasks: 2\ncovers: @ac-2\n',
      [LEDGER]: recordSlicePr(recordSliceStart(readFileSync(join(box.dev, LEDGER), 'utf8'), 3, box.s1), 3, 15) as string,
    });
    commitMsg(box.dev, 'slice 3 linked');
    const res = await done(box.dev, {});
    expect(res.unheld).toEqual([]);
    expect(notChecked(res.err)).toHaveLength(1);
    expect(notChecked(res.err)[0]).toContain(`slice 2 (#${PR})`);
    expect(notChecked(res.err)[0]).toContain('slice 3 (#15)');
    expect(res.code).toBe((await withoutLink(box.dev, {}, [])).code);
  }, 120_000);

  it('risk:regression a stale cached head is refreshed once from origin before the verdict, and the cache then equals origin', async () => {
    const box = linkedSlice('holds');
    gitRun(box.dev, 'update-ref', `refs/accord/pull/${PR}`, box.base);
    const res = await done(box.dev, {}, '--slice', '2');
    expect(res.unheld, JSON.stringify(res.findings)).toEqual([]);
    expect(notChecked(res.err)).toEqual([]);
    expect(gitRun(box.dev, 'rev-parse', `refs/accord/pull/${PR}`).trim()).toBe(box.linkTip);
  }, 120_000);

  it('risk:regression a stale cached head with origin unreachable as well stands as the head read, and the run is refused', async () => {
    const box = linkedSlice('holds');
    gitRun(box.dev, 'update-ref', `refs/accord/pull/${PR}`, box.base);
    goOffline(box.dev);
    const res = await done(box.dev, {}, '--slice', '2');
    expect(res.code).toBe(1);
    expect(res.unheld).toHaveLength(1);
    expect(res.unheld[0].reason).toContain(box.base.slice(0, 12));
    expect(notChecked(res.err)).toEqual([]);
  }, 120_000);

  it('risk:regression a cached head that holds is trusted with origin unreachable: no finding and no warning', async () => {
    const box = linkedSlice('holds');
    gitRun(box.dev, 'update-ref', `refs/accord/pull/${PR}`, box.linkTip);
    goOffline(box.dev);
    const res = await done(box.dev, {}, '--slice', '2');
    expect(res.unheld).toEqual([]);
    expect(notChecked(res.err)).toEqual([]);
  }, 120_000);

  it('risk:regression the claim slice has no start line, so its link is not checked and prints nothing', async () => {
    const box = twoSlices();
    writeFiles(box.dev, { [LEDGER]: recordSlicePr(readFileSync(join(box.dev, LEDGER), 'utf8'), 1, 7) as string });
    commitMsg(box.dev, 'slice 1 linked');
    const res = await done(box.dev, {}, '--slice', '2');
    expect(res.unheld).toEqual([]);
    expect(notChecked(res.err)).toEqual([]);
    expect(gitRun(box.dev, 'for-each-ref', 'refs/accord').trim(), 'no pull request head was fetched').toBe('');
  }, 120_000);

  it('risk:regression a slice linked with no recorded start, or with two differing start lines, is named in the warning line and never refused', async () => {
    const bare = linkedSlice('holds', false);
    const none = await done(bare.dev, {}, '--slice', '2');
    expect(none.unheld).toEqual([]);
    expect(notChecked(none.err)).toHaveLength(1);
    expect(notChecked(none.err)[0]).toContain('slice 2 (#14): no recorded start');
    const two = linkedSlice('holds');
    writeFiles(two.dev, { [LEDGER]: readFileSync(join(two.dev, LEDGER), 'utf8').replace(/\n$/, '') + '\n- slice 2 start ' + two.base + '\n' });
    commitMsg(two.dev, 'a second start line');
    const differing = await done(two.dev, {}, '--slice', '2');
    expect(differing.unheld).toEqual([]);
    expect(notChecked(differing.err)[0]).toContain('slice 2 (#14): no recorded start');
  }, 180_000);

  it('risk:regression a repo: slice outside CI is read in the stored clone from its origin: a head that holds passes, one that does not is refused naming the repository', async () => {
    const r = reposCopy();
    const tip = await linkedTools(r);
    toolsPull(r, tip);
    const holds = await done(r.svc, {}, '--slice', '2');
    expect(holds.unheld, JSON.stringify(holds.findings)).toEqual([]);
    expect(notChecked(holds.err)).toEqual([]);
    expect(r.git(r.tools, 'rev-parse', `refs/accord/pull/${TOOLS_PR}`).trim(), 'the head was read in the tools clone').toBe(tip);
    const other = r.git(toolsWt(r), 'commit-tree', 'HEAD^{tree}', '-m', 'a sibling ticket').trim();
    toolsPull(r, other);
    r.git(r.tools, 'update-ref', '-d', `refs/accord/pull/${TOOLS_PR}`);
    const refused = await done(r.svc, {}, '--slice', '2');
    expect(refused.code).toBe(1);
    expect(refused.unheld).toHaveLength(1);
    expect(refused.unheld[0].reason).toContain('tools');
    expect(refused.unheld[0].reason).toContain(`#${TOOLS_PR}`);
    expect(gh.calls).toEqual([]);
  }, 240_000);

  it('risk:regression D-01a exception: a repo: slice link is not checked by gate done in CI, which holds no clone of the sibling: no git process runs there and the warning line names it', async () => {
    const r = reposCopy();
    const tip = await linkedTools(r);
    const other = r.git(toolsWt(r), 'commit-tree', 'HEAD^{tree}', '-m', 'a sibling ticket').trim();
    toolsPull(r, other); // outside CI this link would be refused: the exception is what lets it through
    gh.cwds.length = 0;
    const res = await done(r.svc, { CI: 'true' }, '--slice', '2');
    expect(res.unheld).toEqual([]);
    expect(notChecked(res.err)).toHaveLength(1);
    expect(notChecked(res.err)[0]).toContain(`${TOOLS_LINK}: CI reads no other repository's clone`);
    expect(inTools(r)).toEqual([]);
    expect(r.git(r.tools, 'for-each-ref', 'refs/accord').trim()).toBe('');
    expect(tip).not.toBe(other);
    expect(gh.calls).toEqual([]);
  }, 240_000);

  it('risk:regression D-01a exception and D-07: in CI an earlier repo: slice with no Merged line still refuses, and with it the exit code is the run without the link lines', async () => {
    const r = reposCopy();
    await linkedTools(r, false);
    const open = await done(r.svc, { CI: 'true' }, '--slice', '2');
    expect(open.code).toBe(1);
    const missing = open.findings.filter((f) => f.rule === 'gate.repo-record-incomplete');
    expect(missing.length, JSON.stringify(open.findings)).toBeGreaterThan(0);
    expect(missing.some((f) => f.reason.includes('Merged'))).toBe(true);
    expect(notChecked(open.err)[0]).toContain(`${TOOLS_LINK}: CI reads no other repository's clone`);
    writeFiles(r.svc, { 'accord/tickets/ST-9/verification.md': readFileSync(join(r.svc, 'accord/tickets/ST-9/verification.md'), 'utf8').replace('Verified head:', `Merged: ${MERGED}\nVerified head:`) });
    commitAll(r.svc, 'the merged commit');
    const full = await done(r.svc, { CI: 'true' }, '--slice', '2');
    expect(full.findings.filter((f) => f.rule === 'gate.repo-record-incomplete')).toEqual([]);
    expect(full.unheld).toEqual([]);
    expect(notChecked(full.err)[0]).toContain(`${TOOLS_LINK}: CI reads no other repository's clone`);
    expect(full.code).toBe((await withoutLink(r.svc, { CI: 'true' }, ['--slice', '2'], true)).code);
  }, 240_000);

  it('risk:regression the printed pr link line, run as printed, links the pull request git showed to hold the slice, and gate done then passes the link check', async () => {
    const box = linkedSlice('unrelated', true, [13]);
    pullAs(box, 14, 'holds');
    const ci = await done(ciOf(box), CI, '--slice', '2');
    expect(ci.code, JSON.stringify(ci.findings)).toBe(1);
    expect(ci.unheld).toHaveLength(1);
    expect(printedArgv(ci.unheld[0].reason)?.join(' ')).toBe('pr link ST-9 --slice 2 14');
    // outside CI the same line is what a person runs, with gh answering for the pull request it names
    gh.answer = (args) => (args[0] === 'pr' && args[1] === 'view' && args[2] === '14' ? prView(14, box.linkTip) : new Error('unexpected gh call: ' + args.join(' ')));
    const calls = gh.calls.length;
    const refused = await done(box.dev, { GITHUB_REF: 'refs/pull/14/merge' }, '--slice', '2');
    expect(gh.calls.length, 'gate done made no gh call').toBe(calls);
    const argv = printedArgv(refused.unheld[0].reason);
    expect(argv).toEqual(['pr', 'link', 'ST-9', '--slice', '2', '14']);
    const linked = await run(argv as string[], box.dev);
    expect(linked.code, linked.out + linked.err).toBe(0);
    expect(ledgerPrs(box.dev).pop()).toBe('- slice 2 pr #14');
    const after = await done(box.dev, { GITHUB_REF: 'refs/pull/14/merge' }, '--slice', '2');
    expect(after.unheld, JSON.stringify(after.findings)).toEqual([]);
    expect(notChecked(after.err)).toEqual([]);
  }, 240_000);

  it('risk:regression an earlier link that holds is offered behind the higher line to delete, and the step carried out as printed links it: #22 holds where the linked #30 does not', async () => {
    const box = linkedSlice('none', true, [22, 30]);
    pullAs(box, 22, 'holds');
    pullAs(box, 30, 'unrelated');
    const res = await done(box.dev, {}, '--slice', '2');
    expect(res.code).toBe(1);
    expect(res.unheld).toHaveLength(1);
    const reason = res.unheld[0].reason;
    expect(reason.endsWith('; next: delete each - slice 2 pr #30 line under accord/tickets/ST-9/ and commit that, then run accord pr link ST-9 --slice 2 22'), reason).toBe(true);
    // carried out as a person would: the lines, the folder and the command are read from the reason, and the commit has the person's own message
    const [, lines, folder, command] = /; next: delete each (.+) line under (\S+) and commit that, then run accord (.+)$/.exec(reason) as RegExpExecArray;
    const drop = new Set(lines.split(' and '));
    for (const name of readdirSync(join(box.dev, folder), { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.md'))) {
      const path = join(box.dev, folder, name);
      writeFileSync(path, readFileSync(path, 'utf8').split('\n').filter((l) => !drop.has(l)).join('\n'));
    }
    commitMsg(box.dev, 'drop the link to the newer pull request');
    gh.answer = (args) => (args[0] === 'pr' && args[1] === 'view' && args[2] === '22' ? prView(22, box.linkTip) : new Error('unexpected gh call: ' + args.join(' ')));
    const linked = await run(command.split(' '), box.dev);
    expect(linked.code, linked.out + linked.err).toBe(0);
    expect(ledgerPrs(box.dev)).toEqual(['- slice 2 pr #22']);
    const after = await done(box.dev, {}, '--slice', '2');
    expect(after.unheld, JSON.stringify(after.findings)).toEqual([]);
  }, 240_000);

  it('risk:regression a candidate whose head holds the start but lacks a commit the local slice branch has is not printed', async () => {
    const box = linkedSlice('none', true, [12, 13]);
    pullRef(box.origin, 12, box.tip); // the pull request as it was before the slice's last commits
    pullAs(box, 13, 'unrelated');
    writeFiles(box.dev, { 'src/b.ts': 'more work\n' });
    commitMsg(box.dev, 'slice 2 goes on');
    const res = await done(box.dev, {}, '--slice', '2');
    expect(res.unheld).toHaveLength(1);
    expect(printedArgv(res.unheld[0].reason)?.join(' ')).toBe('repos status ST-9');
    expect(res.unheld[0].reason).not.toContain('accord pr link ST-9');
  }, 120_000);

  it('risk:regression at most three candidate heads are read: with five earlier links that hold nothing, four pull request heads are cached after the run', async () => {
    const box = linkedSlice('none', true, [8, 9, 10, 11, 12, 13]);
    for (const n of [8, 9, 10, 11, 12, 13]) pullAs(box, n, 'unrelated');
    const res = await done(box.dev, {}, '--slice', '2');
    expect(res.unheld).toHaveLength(1);
    const cached = gitRun(box.dev, 'for-each-ref', '--format=%(refname)', 'refs/accord/pull').trim().split('\n').sort();
    expect(cached).toEqual(['refs/accord/pull/10', 'refs/accord/pull/11', 'refs/accord/pull/12', 'refs/accord/pull/13']);
    expect(printedArgv(res.unheld[0].reason)?.join(' ')).toBe('repos status ST-9');
  }, 120_000);

  it('risk:regression no candidate holds: the refusal names the push-or-open step, its repos status line runs and says nothing to link, and once a pull request holds the commits the same line prints the link that lets gate done pass', async () => {
    const box = linkedSlice('unrelated', true, [13]);
    const unrelated = gitRun(box.origin, 'rev-parse', 'refs/pull/13/head').trim();
    const env = { CI: 'true', GITHUB_REF: 'refs/pull/13/merge' };
    const refused = await done(box.dev, env, '--slice', '2');
    expect(refused.code).toBe(1);
    expect(refused.unheld).toHaveLength(1);
    const reason = refused.unheld[0].reason;
    expect(reason).toContain("no pull request this run could read holds slice 2's commits");
    expect(reason).toContain('if no open pull request holds them, push the slice branch or open its pull request');
    expect(reason.endsWith('; next: accord repos status ST-9')).toBe(true);
    // outside CI the line is run as printed: gh says no open pull request holds the slice's tip, so there is nothing to link yet
    const says = (open: unknown[]): void => {
      gh.answer = (args) => {
        if (args[0] === 'pr' && args[1] === 'view' && args[2] === '13') return JSON.stringify({ number: 13, state: 'OPEN', isDraft: false, mergeCommit: null, headRefOid: unrelated });
        if (args[0] === 'pr' && args[1] === 'view' && args[2] === '15') return prView(15, box.linkTip);
        if (args[0] === 'api' && args[1] === `repos/{owner}/{repo}/commits/${box.linkTip}/pulls`) return JSON.stringify(open);
        return new Error('unexpected gh call: ' + args.join(' '));
      };
    };
    says([]);
    const argv = printedArgv(reason) as string[];
    const before = await run(argv, box.dev);
    expect(before.code, before.out + before.err).toBe(0);
    expect(before.out).not.toContain('accord pr link');
    // the slice branch is pushed and its pull request #15 is open: the same printed line now names the link
    pullAs(box, 15, 'holds');
    says([{ number: 15, state: 'open' }]);
    const after = await run(argv, box.dev);
    expect(after.code, after.out + after.err).toBe(0);
    const line = after.out.split('\n').find((l) => l.startsWith('next: accord pr link')) ?? '';
    expect(line).toBe('next: accord pr link ST-9 --slice 2 15');
    const linked = await run(line.slice('next: accord '.length).split(' '), box.dev);
    expect(linked.code, linked.out + linked.err).toBe(0);
    const passed = await done(box.dev, { GITHUB_REF: 'refs/pull/15/merge' }, '--slice', '2');
    expect(passed.unheld, JSON.stringify(passed.findings)).toEqual([]);
  }, 240_000);
});
