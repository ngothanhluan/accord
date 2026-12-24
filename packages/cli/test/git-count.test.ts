// ST-LN-63: tests that count the git processes accord itself starts, against the baseline in git-counts.before.json.
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { CONFIG, LANE_S_BODY, laneTicket, PLAN, REPORT, junit } from '../../../test/helpers/lane.js';
import { setFrontmatterKey } from '@accord-dev/accord-core';
import type { SnapshotInput } from '@accord-dev/accord-core';
import { defaultRefOf, gitDefaultRef, loadClaimView, loadFromFs } from '../src/load/fs.js';
import { countedSync, spawnLog } from './helpers/git-spawns.js';
import { counted, readGolden, runSample } from './helpers/runs.js';
import { checkItem, expectFewer, ITEMS } from './helpers/items.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, makeLaneRepo, mergeMsg, run, writeFiles } from './helpers/repo.js';
import { buildSample, oneTicketFrom, prepareSamples, SAMPLE_BUILD_LIMIT, samples, TWENTY, TWENTY_BUILD_LIMIT } from './helpers/samples.js';
import type { Sample } from './helpers/samples.js';
import type { Clone } from './helpers/worktree.js';
import { copyClone, makeClone, makeTemplate, withAction } from './helpers/worktree.js';

vi.mock('node:child_process', async (orig) => (await import('./helpers/git-spawns.js')).wrapChildProcess(await orig<typeof import('node:child_process')>()));

beforeAll(() => prepareSamples(), SAMPLE_BUILD_LIMIT);
afterAll(() => {
  const { mixed, side } = samples();
  mixed.cleanup();
  side.cleanup();
});

const isAncestor = (a: string[]) => a[0] === 'merge-base' && a.includes('--is-ancestor');
const isLsTree = (a: string[]) => a.includes('ls-tree');
// the records diff reads modes too (--raw), so a map path that became a symlink or an executable is not the map; it ends at `--`, with no pathspec
const isRecordsDiff = (a: string[]) => a[0] === 'diff' && ['--raw', '-z', '--no-renames', '--no-abbrev', 'HEAD'].every((f) => a.includes(f)) && a[a.length - 1] === '--';
const history = (a: string[]) => isAncestor(a) || isLsTree(a) || isRecordsDiff(a);

type Finding = { rule: string; reason: string };
const rulesOf = (out: string): Finding[] => (JSON.parse(out) as { findings: Finding[] }).findings;
const planFor = (baseline: string, files = 'src/export.ts') => PLAN.replace('abc1234', baseline).replace('files: src/export.ts\nverify: export#escapes', `files: ${files}\nverify: export#escapes`);

// Six times the local time of this test (about 40 s of git work with the sample copy), at least.
const LIMIT = 600_000;

it('risk:complex-branching gate plan and gate done read baseline history for the gated ticket alone and the read commands read none', async () => {
  const repo = makeEmptyRepo();
  try {
    writeFiles(repo, {
      'accord/config.yml': CONFIG,
      [REPORT]: junit({ 'export#writes-csv': 'passed', 'export#escapes-commas': 'passed' }),
      'src/export.ts': 'export const write = 1;\n',
      'accord/tickets/T-1.md': laneTicket('T-1'),
      'accord/tickets/T-2.md': laneTicket('T-2'),
      'accord/tickets/T-3.md': laneTicket('T-3'),
      'accord/tickets/T-4.md': laneTicket('T-4'),
    });
    const base = commitMsg(repo, 'base');
    // A commit on a side branch: a real commit that is not an ancestor of HEAD.
    const main = gitRun(repo, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
    gitRun(repo, 'checkout', '-q', '-b', 'side');
    writeFiles(repo, { 'side.txt': 'side\n' });
    const orphan = commitMsg(repo, 'side');
    gitRun(repo, 'checkout', '-q', main);
    writeFiles(repo, {
      'accord/tickets/T-1/plan.md': planFor(base),
      'accord/tickets/T-2/plan.md': planFor(base, 'src/export.ts, src/missing.ts'),
      'accord/tickets/T-3/plan.md': planFor(orphan),
    });
    const recorded = commitMsg(repo, 'plans');
    // T-4's ticks were made against the commit before HEAD, and HEAD changes only T-4's own records.
    writeFiles(repo, { 'accord/tickets/T-4.md': laneTicket('T-4', { frontmatter: [`verified_commit: "${recorded}"`] }) });
    commitMsg(repo, 'T-4 ticks');

    const plan1 = await counted(['gate', 'plan', 'T-1', '--json'], repo);
    expect(rulesOf(plan1.out).filter((f) => f.rule === 'gate.task-file-unknown')).toEqual([]);
    expect(plan1.argv.filter(isAncestor)).toHaveLength(1);
    expect(plan1.argv.filter(isLsTree)).toHaveLength(1);

    const plan2 = await counted(['gate', 'plan', 'T-2', '--json'], repo);
    const missing = rulesOf(plan2.out).filter((f) => f.rule === 'gate.task-file-unknown');
    expect(missing).toHaveLength(1);
    expect(missing[0].reason).toContain('src/missing.ts');

    const plan3 = await counted(['gate', 'plan', 'T-3', '--json'], repo);
    expect(rulesOf(plan3.out).map((f) => f.rule)).toContain('gate.plan-baseline-unknown');

    const done = await counted(['gate', 'done', 'T-4', '--json'], repo);
    expect(rulesOf(done.out).map((f) => f.rule)).not.toContain('gate.tick-stale-commit');
    expect(done.argv.filter(isRecordsDiff)).toHaveLength(1);

    for (const argv of [['status'], ['lint'], ['dashboard'], ['show', 'T-1'], ['anchor', 'T-1']]) {
      const r = await counted(argv, repo);
      expect(r.argv.filter(history), argv.join(' ')).toEqual([]);
    }
  } finally {
    cleanup(repo);
  }
  await expectFewer('main status', history);
}, LIMIT);

/** `git commit -F <file> --cleanup=verbatim` with the given author and extra `-c` settings; returns the new HEAD sha. */
function commitAs(dir: string, text: string, email: string, config: string[] = []): string {
  const folder = mkdtempSync(join(tmpdir(), 'accord-msg-'));
  try {
    const file = join(folder, 'msg.txt');
    writeFileSync(file, text + '\n');
    gitRun(dir, 'add', '-A');
    gitRun(dir, '-c', `user.email=${email}`, '-c', 'user.name=head', '-c', 'commit.gpgsign=false', ...config.flatMap((c) => ['-c', c]), 'commit', '-q', '-F', file, '--cleanup=verbatim');
    return gitRun(dir, 'rev-parse', 'HEAD').trim();
  } finally {
    cleanup(folder);
  }
}

const isShow = (a: string[]) => a.includes('show');
const item = (name: string) =>
  ITEMS.find((i) => i.item === name) ??
  (() => {
    throw new Error('no such item: ' + name);
  })();

it('risk:parsing the head author comes from the commit object and from git show when the commit names an encoding', async () => {
  const repos: string[] = [];
  try {
    const seed = () => {
      const repo = makeEmptyRepo();
      repos.push(repo);
      writeFiles(repo, { 'accord/config.yml': CONFIG, 'accord/tickets/T-1.md': laneTicket('T-1') });
      return repo;
    };
    const expected = (repo: string, sha: string, email: string) => ({
      commit: sha,
      authors: { 'accord/tickets/T-1.md': email, [sha]: gitRun(repo, 'show', '-s', '--format=%ae', 'HEAD').trim() },
    });

    const plain = seed();
    const plainSha = commitAs(plain, 'plain', 'plain.author@example.test');
    const a = countedSync(() => loadFromFs(plain));
    expect(a.value.git).toEqual(expected(plain, plainSha, 'plain.author@example.test'));
    expect(a.argv.some((x) => x.includes('cat-file') && x.includes('--batch'))).toBe(true);
    expect(a.argv.filter(isShow)).toEqual([]);

    const encoded = seed();
    const encodedSha = commitAs(encoded, 'encoded', 'encoded.author@example.test', ['i18n.commitEncoding=ISO-8859-1']);
    expect(gitRun(encoded, 'cat-file', '-p', 'HEAD')).toContain('\nencoding ISO-8859-1\n');
    const b = countedSync(() => loadFromFs(encoded));
    expect(b.value.git).toEqual(expected(encoded, encodedSha, 'encoded.author@example.test'));
    expect(b.argv.filter(isShow)).toHaveLength(1);

    const unborn = seed();
    const c = countedSync(() => loadFromFs(unborn));
    expect(c.value.git).toBeUndefined();
    expect(Object.hasOwn(c.value, 'git')).toBe(false);

    await checkItem(item('HEAD author'));
  } finally {
    repos.forEach(cleanup);
  }
}, LIMIT);

let claimed: { c: Clone; shas: Record<string, string[]> } | undefined;

beforeAll(() => {
  const c = makeClone({ tickets: ['A-1', 'A-2', 'A-3', 'A-4'] });
  c.git('config', 'gc.auto', '0');
  c.git('config', 'maintenance.auto', 'false');
  writeFiles(c.root, { 'accord/config.yml': CONFIG + 'branch: "feature/{id}"\n' });
  commitMsg(c.root, 'branch template');
  c.git('push', '-q', 'origin', 'main');
  const starts: Record<string, string> = {};
  const ticks: Record<string, string> = {};
  const branch = (id: string, name: string) => {
    c.git('switch', '-q', '-c', name, 'main');
    writeFiles(c.root, { [`src/${id}.ts`]: id + '\n' });
    starts[id] = commitMsg(c.root, 'work ' + id);
    writeFiles(c.root, { [`accord/tickets/${id}/ledger.md`]: '## Tasks\n' });
    ticks[id] = commitMsg(c.root, 'tick ' + id);
    c.git('push', '-q', 'origin', name);
  };
  branch('A-1', 't/A-1');
  branch('A-2', 't/A-2');
  branch('A-3', 't/A-3');
  branch('A-4', 'feature/A-4');
  // A-2's local branch is one own-records commit ahead of its pushed one.
  c.git('switch', '-q', 't/A-2');
  writeFiles(c.root, { 'accord/tickets/A-2/ledger.md': '## Tasks\n- task 1 done abc1234\n' });
  const ahead = commitMsg(c.root, 'ahead');
  c.git('switch', '-q', 'main');
  // A-3 keeps only its remote-tracking branch.
  c.git('update-ref', '-d', 'refs/heads/t/A-3', ticks['A-3']);
  const files: Record<string, string> = {};
  for (const id of Object.keys(starts)) files[`accord/tickets/${id}.md`] = laneTicket(id, { frontmatter: [`verified_commit: "${starts[id]}"`] });
  writeFiles(c.root, files);
  commitMsg(c.root, 'record the start commits');
  claimed = { c, shas: { 'A-1': [ticks['A-1']], 'A-2': [ticks['A-2'], ahead], 'A-3': [ticks['A-3']], 'A-4': [ticks['A-4']] } };
}, 180_000);

afterAll(() => claimed?.c.cleanupAll());

it('risk:complex-branching a claim tip adds the local branch only when the claim listing holds it', async () => {
  const { c, shas } = claimed as NonNullable<typeof claimed>;
  const { value, argv } = countedSync(() => loadFromFs(c.root));
  const got = Object.fromEntries(Object.entries(value.afterVerify ?? {}).map(([id, list]) => [id, list.map((x) => x.sha)]));
  expect(got).toEqual(shas);
  expect(argv.some((a) => a[0] === 'for-each-ref')).toBe(true);
  expect(argv.filter((a) => a[0] === 'rev-parse' && a.some((x) => x.startsWith('refs/heads/t/') || x.startsWith('refs/heads/feature/')))).toEqual([]);
  await checkItem(item('claim tips'));
}, LIMIT);

type AfterList = NonNullable<SnapshotInput['afterVerify']>[string];

/** What fs.ts reads from `log -z --format=%x01%H%x00%P --name-only`: `\x01sha NUL parents NUL`, then `\n` + first path NUL and the others NUL-ended. */
function parseAfter(raw: string, remerged: boolean): AfterList {
  const tokens = raw.split('\0');
  const commits: AfterList = [];
  for (let i = 0; i < tokens.length; i++) {
    if (!tokens[i].startsWith('\x01')) continue;
    const sha = tokens[i].slice(1);
    const parents = (tokens[i + 1] ?? '').split(' ').filter((p) => p !== '');
    const files: string[] = [];
    i += 2;
    if ((tokens[i] ?? '').startsWith('\n')) {
      files.push(tokens[i].slice(1));
      while (i + 1 < tokens.length && tokens[i + 1] !== '' && !tokens[i + 1].startsWith('\x01')) files.push(tokens[++i]);
    } else i -= 1;
    commits.push({ sha, parents, ...(parents.length > 1 && !remerged ? {} : { files }) });
  }
  return commits;
}

/** Today's per-ticket pipeline, run by the test itself outside any counted call: the review start, the `rev-list` filter, the `log`. */
function oracleAfter(root: string, def: string, id: string, start: string | undefined, tips: string[]): AfterList | undefined {
  let commit = start;
  if (commit === undefined) {
    try {
      const sha = gitRun(root, '-c', 'log.showSignature=false', 'log', '--no-show-signature', '-1', '--format=%H', ...tips, '--', `accord/tickets/${id}/review.md`).trim();
      commit = /^[0-9a-f]{40}$/.test(sha) ? sha : undefined;
    } catch {
      commit = undefined;
    }
  }
  if (commit === undefined) return undefined;
  const wanted = commit.toLowerCase();
  const listed = gitRun(root, 'rev-list', '--ignore-missing', commit, '^' + def, '--').split('\n').filter((l) => l !== '');
  if (!listed.some((sha) => sha.startsWith(wanted))) return undefined;
  // BUG-LN-19: oldest first in code, not with --reverse, which git 2.36 to 2.47 get wrong together with --remerge-diff.
  const args = [
    '-c', 'core.quotePath=false', '-c', 'log.showSignature=false', 'log', '--no-show-signature', '-z', '--topo-order', '--format=%x01%H%x00%P', '--name-only', '--no-renames',
    '--remerge-diff', ...tips, '^' + commit, '^' + def, '--',
  ];
  return parseAfter(gitRun(root, ...args), true).reverse();
}

let walked: { c: Clone; expected: Record<string, AfterList>; tips: Record<string, string[]> } | undefined;

beforeAll(() => {
  const ids = ['W-1', 'W-2', 'W-3', 'W-4', 'W-5', 'W-6', 'W-7'];
  const c = makeClone({ tickets: ids });
  c.git('config', 'gc.auto', '0');
  c.git('config', 'maintenance.auto', 'false');
  const base = c.git('rev-parse', 'HEAD').trim();
  const commitOn = (files: Record<string, string>, text: string) => {
    writeFiles(c.root, files);
    return commitMsg(c.root, text);
  };
  const open = (id: string) => c.git('switch', '-q', '-c', 't/' + id, base);
  const publish = (id: string) => {
    c.git('push', '-q', 'origin', 't/' + id);
    c.git('switch', '-q', 'main');
  };
  // W-1: straight after its start commit, the local branch one commit ahead of the pushed one.
  open('W-1');
  const start1 = commitOn({ 'src/W-1.ts': '1\n' }, 'work W-1');
  commitOn({ 'accord/tickets/W-1/ledger.md': '## Tasks\n' }, 'tick W-1');
  c.git('push', '-q', 'origin', 't/W-1');
  commitOn({ 'src/W-1b.ts': '2\n' }, 'ahead W-1');
  c.git('switch', '-q', 'main');
  // W-2: the review round, then work, then main merged into the branch; W-3: main merged, then the review round.
  open('W-2');
  commitOn({ 'accord/tickets/W-2/review.md': '## Round 1\n' }, 'review W-2');
  commitOn({ 'src/W-2.ts': '1\n' }, 'work W-2');
  c.git('switch', '-q', 'main');
  // Main moves on, and holds W-6's review round.
  const moved = commitOn({ 'src/main-x.ts': 'x\n', 'accord/tickets/W-6/review.md': '## Round 1\n' }, 'main moves');
  c.git('push', '-q', 'origin', 'main');
  c.git('switch', '-q', 't/W-2');
  mergeMsg(c.root, 'origin/main', 'merge main into W-2');
  publish('W-2');
  open('W-3');
  commitOn({ 'src/W-3.ts': '1\n' }, 'work W-3');
  mergeMsg(c.root, 'origin/main', 'merge main into W-3');
  commitOn({ 'accord/tickets/W-3/review.md': '## Round 1\n' }, 'review W-3');
  commitOn({ 'src/W-3b.ts': '2\n' }, 'tick W-3');
  publish('W-3');
  // W-4: its start commit is on main. W-5: its start commit is on a branch its tip does not contain.
  open('W-4');
  commitOn({ 'src/W-4.ts': '1\n' }, 'work W-4');
  publish('W-4');
  c.git('switch', '-q', '-c', 'side-d', base);
  const off = commitOn({ 'src/side-d.ts': 'd\n' }, 'side branch commit');
  c.git('switch', '-q', 'main');
  open('W-5');
  commitOn({ 'src/W-5.ts': '1\n' }, 'work W-5');
  commitOn({ 'src/W-5b.ts': '2\n' }, 'more W-5');
  publish('W-5');
  // W-6: every tip is on main. W-7: a lane M ticket with an open task and a merge after its start.
  c.git('branch', 't/W-6', moved);
  c.git('push', '-q', 'origin', 't/W-6');
  open('W-7');
  const start7 = commitOn({ 'src/W-7.ts': '1\n' }, 'work W-7');
  mergeMsg(c.root, 'origin/main', 'merge main into W-7');
  publish('W-7');
  writeFiles(c.root, {
    'accord/tickets/W-1.md': laneTicket('W-1', { frontmatter: [`verified_commit: "${start1}"`] }),
    'accord/tickets/W-2/review.md': '## Round 1\n',
    'accord/tickets/W-3/review.md': '## Round 1\n',
    'accord/tickets/W-4.md': laneTicket('W-4', { frontmatter: [`verified_commit: "${moved}"`] }),
    'accord/tickets/W-5.md': laneTicket('W-5', { frontmatter: [`verified_commit: "${off}"`] }),
    'accord/tickets/W-7.md': laneTicket('W-7', { frontmatter: [`verified_commit: "${start7}"`] }),
    'accord/tickets/W-7/plan.md': PLAN,
    'accord/tickets/W-7/ledger.md': '## Tasks\n- task 1 done abc1234\n',
  });
  commitMsg(c.root, 'record the start commits and the review rounds');
  const def = gitDefaultRef(c.root) as string;
  const starts: Record<string, string | undefined> = { 'W-1': start1, 'W-4': moved, 'W-5': off };
  const expected: Record<string, AfterList> = {};
  const tips: Record<string, string[]> = {};
  // W-7 is not read: its plan has an open task, so core never reads its afterVerify.
  for (const id of ['W-1', 'W-2', 'W-3', 'W-4', 'W-5', 'W-6']) {
    tips[id] = ['refs/remotes/origin/t/' + id, 'refs/heads/t/' + id];
    const list = oracleAfter(c.root, def, id, starts[id], tips[id]);
    if (list !== undefined) expected[id] = list;
  }
  // ST-LN-96 t1-ac-4: W-5's start is in no tip's history, as after a rewrite, so its answer is gate done's content verdict, not its whole branch:
  // one entry at the tip commit with no parent, naming the ticket files that differ from the start (its branch's and the start's own paths).
  expect(expected['W-5']?.length).toBeGreaterThan(1);
  expected['W-5'] = [{ sha: gitRun(c.root, 'rev-parse', tips['W-5'][0]).trim(), parents: [], files: ['src/W-5.ts', 'src/W-5b.ts', 'src/side-d.ts'] }];
  walked = { c, expected, tips };
}, 180_000);

afterAll(() => walked?.c.cleanupAll());

const isStdin = (a: string[]) => a.includes('log') && a.includes('--stdin');
// The per-ticket after-verify log: --reverse in git-counts.before.json, dropped by BUG-LN-19, so --topo-order alone names it in both.
const isTopo = (a: string[]) => a.includes('log') && a.includes('--topo-order');
const isReviewStart = (a: string[]) => a.includes('log') && a.includes('-1') && a.includes('--format=%H') && (a[a.length - 1] ?? '').endsWith('/review.md');
const isRevList = (a: string[]) => a.includes('rev-list') && a.includes('--ignore-missing');
const afterReads = (a: string[]) => isTopo(a) || isReviewStart(a) || isRevList(a) || isStdin(a);

it('risk:complex-branching the shared walk gives each ticket what its own git log gives straight merged or unresolvable', async () => {
  const { c, expected, tips } = walked as NonNullable<typeof walked>;
  // Not every ticket has an entry: the start on main, the tips on main and the open task have none.
  expect(Object.keys(expected).sort()).toEqual(['W-1', 'W-2', 'W-3', 'W-5']);
  expect(expected['W-2'].some((x) => x.parents.length > 1)).toBe(true);
  expect(expected['W-3'].some((x) => x.parents.length > 1)).toBe(false);

  const a = countedSync(() => loadFromFs(c.root, { stage: true }));
  expect(a.value.afterVerify).toEqual(expected);
  expect(a.argv.filter(isStdin)).toHaveLength(1);
  const reviews = a.argv.filter(isReviewStart);
  expect(reviews).toHaveLength(1);
  expect(reviews[0]).toEqual(expect.arrayContaining(tips['W-2']));
  const topo = a.argv.filter(isTopo);
  expect(topo).toHaveLength(1);
  expect(topo.some((x) => tips['W-2'].every((t) => x.includes(t)))).toBe(true);
  expect(topo.some((x) => tips['W-5'].every((t) => x.includes(t)))).toBe(false);
  expect(a.argv.filter(isRevList)).toEqual([]);

  // The walk fails: every ticket is read by today's calls and the answers are the same.
  spawnLog.fail = (args) => args.includes('--stdin');
  let b: { value: SnapshotInput; argv: string[][] };
  try {
    b = countedSync(() => loadFromFs(c.root, { stage: true }));
  } finally {
    spawnLog.fail = undefined;
  }
  expect(b.value.afterVerify).toEqual(expected);
  const stdinAt = b.argv.findIndex(isStdin);
  expect(stdinAt).toBeGreaterThanOrEqual(0);
  expect(b.argv.findIndex(isRevList)).toBeGreaterThan(stdinAt);
  expect(b.argv.findIndex(isTopo)).toBeGreaterThan(stdinAt);
  expect(b.argv.filter(isReviewStart).length).toBeGreaterThanOrEqual(3);
  expect(b.argv.filter(isRevList)).toHaveLength(1);
  expect(b.argv.filter(isTopo)).toHaveLength(3);

  await expectFewer('wt-A-7 anchor', afterReads);
  await expectFewer('main lint', afterReads);
}, LIMIT);

let viewed: { root: string; cleanup: () => void } | undefined;

beforeAll(() => {
  const s = buildSample([
    { id: 'C-1', kind: 'build-missing-file' },
    { id: 'C-2', kind: 'build-missing-file' },
    { id: 'C-3', kind: 'verify-merged' },
    { id: 'C-4', kind: 'verify-merged-before' },
    { id: 'C-5', kind: 'build-missing-file' },
  ]);
  const { root } = s;
  // Main moves on once more; C-2 then merges it after its plan commit, and C-5 adds its review round and merges it after that.
  gitRun(root, 'switch', '-q', 'main');
  writeFiles(root, { 'main/claim-view.txt': 'main moves again\n' });
  commitMsg(root, 'main: change for the claim view');
  gitRun(root, 'switch', '-q', 't/C-2');
  mergeMsg(root, 'main', "Merge branch 'main' into t/C-2");
  gitRun(root, 'switch', '-q', 't/C-5');
  writeFiles(root, { 'accord/tickets/C-5/review.md': '## Round 1\nverdict: converged\n' });
  commitMsg(root, 'review: C-5 converged');
  mergeMsg(root, 'main', "Merge branch 'main' into t/C-5");
  gitRun(root, 'push', '-q', 'origin', 'main', 't/C-2', 't/C-5');
  gitRun(root, 'switch', '-q', 'main');
  gitRun(root, 'reset', '-q', '--hard');
  viewed = { root, cleanup: () => s.cleanup() };
}, SAMPLE_BUILD_LIMIT);

afterAll(() => viewed?.cleanup());

const isSubject = (a: string[]) => a.includes('log') && a.includes('-1') && a.includes('--format=%s');
const mentions = (id: string) => (a: string[]) => a.some((x) => x.includes('t/' + id) || x.includes(`tickets/${id}/`));

it('risk:complex-branching the claim view reads plan subjects and review starts from the shared walk and leaves each merge to at most two git reads', async () => {
  const { root } = viewed as NonNullable<typeof viewed>;
  const r = await counted(['status', '--json'], root);
  expect(r.code).toBe(0);
  const stages = Object.fromEntries((JSON.parse(r.out) as { id: string; stage: string }[]).map((row) => [row.id, row.stage]));
  expect(stages).toMatchObject({ 'C-1': 'build', 'C-2': 'build', 'C-3': 'verify', 'C-4': 'verify', 'C-5': 'build' });
  const own = (id: string) => ({
    subject: r.argv.filter(isSubject).filter(mentions(id)).length,
    review: r.argv.filter(isReviewStart).filter(mentions(id)).length,
    after: r.argv.filter(isTopo).filter(mentions(id)).length,
  });
  // (a) a straight branch, (b) a merge after the plan commit, (c) a merge after the review, (d) a merge before it, (e) an open task with a merge after the review.
  expect(own('C-1')).toEqual({ subject: 0, review: 0, after: 0 });
  expect(own('C-2')).toEqual({ subject: 1, review: 0, after: 0 });
  expect(own('C-3')).toEqual({ subject: 0, review: 1, after: 1 });
  expect(own('C-4')).toEqual({ subject: 0, review: 0, after: 0 });
  expect(own('C-5')).toEqual({ subject: 1, review: 0, after: 0 });

  const { value } = countedSync(() => loadClaimView(root));
  for (const id of ['C-1', 'C-2', 'C-5']) {
    const ref = gitRun(root, 'for-each-ref', '--format=%(refname)', `refs/remotes/origin/t/${id}`).trim();
    const want = gitRun(root, '-c', 'log.showSignature=false', 'log', '--no-show-signature', '-1', '--format=%s', ref, '--', `accord/tickets/${id}/plan.md`).replace(/\r?\n$/, '');
    expect(want, id).toBe(`plan: ${id} ready`);
    expect(value.view.planFacts?.[id], id).toEqual({ subject: want, clean: true });
  }
  await expectFewer('main status', (a) => isSubject(a) || a.includes('--stdin'));
}, LIMIT);

let twenty: { sample: Sample; ones: Record<'B-6' | 'B-7', Sample> } | undefined;

beforeAll(() => {
  const sample = buildSample(TWENTY);
  twenty = { sample, ones: { 'B-6': oneTicketFrom(sample, 'B-6'), 'B-7': oneTicketFrom(sample, 'B-7') } };
}, TWENTY_BUILD_LIMIT);

afterAll(() => {
  twenty?.ones['B-6'].cleanup();
  twenty?.ones['B-7'].cleanup();
  twenty?.sample.cleanup();
});

// About 14 to 19 s locally on Windows; this is over thirty times that, since the limit guards no stall.
const AC1_LIMIT = 600_000;

it('ac-1 a read command starts as many git processes with 20 tickets as with 1', async () => {
  const { sample, ones } = twenty as NonNullable<typeof twenty>;
  expect(sample.withMerge).toEqual(['B-6', 'B-8', 'B-17', 'B-19']);
  const stages = async (root: string) => {
    const r = await run(['status', '--json'], root);
    return Object.fromEntries((JSON.parse(r.out) as { id: string; stage: string }[]).map((row) => [row.id, row.stage]));
  };
  const stagesOfTwenty = await stages(sample.root);
  const twentyCounts = new Map<string, number>();
  for (const id of ['B-6', 'B-7'] as const) {
    const one = ones[id];
    // D-09: the one-ticket repository holds the same branch with the same history, a merge commit included.
    expect(one.withMerge).toEqual(id === 'B-6' ? ['B-6'] : []);
    for (const root of [sample.root, one.root]) {
      expect(gitRun(root, 'rev-parse', `refs/remotes/origin/t/${id}`).trim(), `${root}: the local and the remote branch of ${id}`).toBe(gitRun(root, 'rev-parse', `refs/heads/t/${id}`).trim());
    }
    expect(gitRun(one.root, 'rev-parse', `refs/heads/t/${id}`).trim()).toBe(gitRun(sample.root, 'rev-parse', `refs/heads/t/${id}`).trim());
    expect(stagesOfTwenty[id], `${id} in the 20-ticket repository`).toBeDefined();
    expect((await stages(one.root))[id], `${id} in its one-ticket repository`).toBe(stagesOfTwenty[id]);
    const parents = gitRun(one.root, 'rev-list', '--min-parents=2', `refs/heads/t/${id}`, '^refs/heads/main').split('\n').filter((l) => l !== '');
    expect(parents.length > 0, `${id}: a merge commit on its branch`).toBe(id === 'B-6');

    const others = sample.withMerge.filter((x) => x !== id);
    for (const argv of [['status'], ['anchor', id], ['lint'], ['dashboard'], ['show', id]]) {
      const key = argv.join(' ');
      let many = twentyCounts.get(key);
      if (many === undefined) {
        const r = await counted(argv, sample.root);
        expect(r.code, `${key} in the 20-ticket repository: ${r.err}`).not.toBe(2);
        many = r.argv.length;
        twentyCounts.set(key, many);
        // The shared walk ran: a failed walk sends every ticket to its own reads, which would make the bound pass or fail for the wrong reason.
        if (key === 'status') expect(r.argv.some(isStdin), 'status in the 20-ticket repository reads the commits after each start with one shared walk').toBe(true);
      }
      const r1 = await counted(argv, one.root);
      expect(r1.code, `${key} in the one-ticket repository of ${id}: ${r1.err}`).not.toBe(2);
      const bound = r1.argv.length + 2 * others.length;
      expect(many, `${key} (one ticket ${id}, merge: ${one.withMerge.length > 0}): ${many} git processes with 20 tickets, ${r1.argv.length} with 1, bound ${bound}`).toBeLessThanOrEqual(bound);
      process.stdout.write(`ac-1 ${id} ${key}: 20 tickets ${many}, 1 ticket ${r1.argv.length}, bound ${bound}\n`);
    }
  }
}, AC1_LIMIT);

// Phase 8.5 D-16, D-25: outside Claude Code `accord anchor` prints the ruleset first; the two cases below that expect an empty output run as a Claude Code session (its hooks print the ruleset).
const CLAUDE_ENV = { CLAUDE_CODE_SESSION_ID: 'sess-anchor', CLAUDE_PID: '4242' };
const isBranchRead = (a: string[]) => a[0] === 'symbolic-ref' && a.includes('--short') && a.includes('HEAD');
const isReviewLog = (a: string[]) => a.includes('log') && a.includes('-G') && a.includes('^## Round ');

it('risk:complex-branching anchor hook and worktree merge read the current branch once detached or unreadable included', async () => {
  const { mixed } = samples();
  const copy = mixed.copy();
  try {
    const wt = copy.worktree('A-7');
    const branchReads = (argv: string[][]) => argv.filter(isBranchRead);

    const onBranch = await counted(['anchor'], wt);
    expect(onBranch.code).toBe(0);
    expect(onBranch.out).toContain('A-7');
    expect(branchReads(onBranch.argv)).toHaveLength(1);

    // The hook reads the branch for the anchor, the record and the hold; the session-resume path asks for all three.
    const resumed = await counted(['hook', 'session-resume'], wt);
    expect(resumed.code).toBe(0);
    expect(resumed.out).toContain('A-7');
    expect(branchReads(resumed.argv)).toHaveLength(1);

    // The branch is unreadable: the same stderr line and exit 0 as before, from the one read.
    spawnLog.fail = isBranchRead;
    let unreadable: Awaited<ReturnType<typeof counted>>;
    try {
      unreadable = await counted(['anchor'], wt, CLAUDE_ENV);
    } finally {
      spawnLog.fail = undefined;
    }
    expect(unreadable.code).toBe(0);
    expect(unreadable.out).toBe('');
    expect(unreadable.err).toBe('could not read the current branch; nothing to anchor\n');
    expect(branchReads(unreadable.argv)).toHaveLength(1);

    // worktree merge from another checkout refuses as it did, from the one read.
    const other = await counted(['worktree', 'merge', 'A-7'], copy.root);
    expect(other.code).toBe(2);
    expect(other.err).toContain('is merged on its branch t/A-7, and this checkout is on main');
    expect(branchReads(other.argv)).toHaveLength(1);

    // A detached HEAD says nothing and exits 0.
    gitRun(wt, 'switch', '-q', '--detach');
    const detached = await counted(['anchor'], wt, CLAUDE_ENV);
    expect(detached.code).toBe(0);
    expect(detached.out).toBe('');
    expect(detached.err).toBe('');
    expect(branchReads(detached.argv)).toHaveLength(1);
    const detachedMerge = await counted(['worktree', 'merge', 'A-7'], wt);
    expect(detachedMerge.code).toBe(2);
    expect(detachedMerge.err).toContain('a detached HEAD');
    expect(branchReads(detachedMerge.argv)).toHaveLength(1);
  } finally {
    spawnLog.fail = undefined;
    copy.cleanup();
  }
  await checkItem(item('current branch'));
}, LIMIT);

it('risk:complex-branching lane S gate done reads the review commit once and fails closed without one', async () => {
  const key = 'wt-S-1 gate done S-1 --json';
  const got = (await runSample([key]))[key];
  const want = readGolden<Record<string, { code: number; out: string; err: string }>>('goldens.json')[key];
  expect(got.code).toBe(want.code);
  expect(got.out).toBe(want.out);
  expect(got.err).toBe(want.err);
  expect(got.argv.filter(isReviewLog)).toHaveLength(1);

  // A lane S ticket whose review.md holds no `## Round ` commit: Done fails, from one review log and no show of a review commit.
  const repo = makeEmptyRepo();
  try {
    writeFiles(repo, { 'accord/config.yml': CONFIG, 'accord/tickets/S-1.md': laneTicket('S-1', { lane: 'S', body: LANE_S_BODY }) });
    commitMsg(repo, 'base');
    const r = await counted(['gate', 'done', 'S-1', '--json'], repo);
    expect(r.code).toBe(1);
    expect(r.argv.filter(isReviewLog)).toHaveLength(1);
    expect(r.argv.filter(isShow)).toEqual([]);
  } finally {
    cleanup(repo);
  }
  await checkItem(item('review commit'));
}, LIMIT);

it('risk:complex-branching the default ref resolves in one git process from a symbolic plain or dangling origin HEAD and falls back to the local main', async () => {
  const repos: string[] = [];
  try {
    // One repository per case, with one commit on a branch named `branch`; `refs` are then made at that commit.
    const seed = (branch: string, refs: string[] = [], symbolic: Record<string, string> = {}) => {
      const repo = makeEmptyRepo();
      repos.push(repo);
      writeFiles(repo, { 'a.txt': 'a\n' });
      const sha = commitMsg(repo, 'base');
      gitRun(repo, 'branch', '-q', '-M', branch);
      for (const ref of refs) gitRun(repo, 'update-ref', ref, sha);
      for (const [ref, target] of Object.entries(symbolic)) gitRun(repo, 'symbolic-ref', ref, target);
      return repo;
    };
    const both = (repo: string) => {
      const origin = countedSync(() => gitDefaultRef(repo));
      const either = countedSync(() => defaultRefOf(repo));
      expect(origin.argv, 'gitDefaultRef starts one git process').toHaveLength(1);
      expect(either.argv, 'defaultRefOf starts one git process').toHaveLength(1);
      return { origin: origin.value, either: either.value };
    };

    // origin/HEAD symbolic to origin/main.
    expect(both(seed('work', ['refs/remotes/origin/main'], { 'refs/remotes/origin/HEAD': 'refs/remotes/origin/main' }))).toEqual({
      origin: 'refs/remotes/origin/main',
      either: 'refs/remotes/origin/main',
    });
    // origin/HEAD a plain ref, which `symbolic-ref -q` refuses: only origin/master counts.
    expect(both(seed('work', ['refs/remotes/origin/HEAD', 'refs/remotes/origin/master']))).toEqual({
      origin: 'refs/remotes/origin/master',
      either: 'refs/remotes/origin/master',
    });
    // origin/HEAD symbolic to a ref that does not exist: origin/main is used.
    expect(both(seed('work', ['refs/remotes/origin/main'], { 'refs/remotes/origin/HEAD': 'refs/remotes/origin/gone' }))).toEqual({
      origin: 'refs/remotes/origin/main',
      either: 'refs/remotes/origin/main',
    });
    // No origin refs: only the local master is a default ref, and only for defaultRefOf.
    expect(both(seed('master'))).toEqual({ origin: undefined, either: 'refs/heads/master' });
    // A ref below origin/main is not origin/main.
    expect(both(seed('main', ['refs/remotes/origin/main/x']))).toEqual({ origin: undefined, either: 'refs/heads/main' });
  } finally {
    for (const repo of repos) cleanup(repo);
  }
  await checkItem(item('default ref'));
}, LIMIT);

let cleaned: { sample: Sample } | undefined;

beforeAll(() => {
  cleaned = {
    sample: buildSample([
      { id: 'D-1', kind: 'done-merged' },
      { id: 'D-2', kind: 'done-merged' },
      { id: 'D-3', kind: 'done-squash' },
      { id: 'D-4', kind: 'dropped' },
    ]),
  };
}, SAMPLE_BUILD_LIMIT);

afterAll(() => cleaned?.sample.cleanup());

const same = (a: string, b: string) => {
  const real = (p: string) => {
    try {
      return realpathSync.native(p);
    } catch {
      return p;
    }
  };
  const x = real(a).replaceAll('\\', '/');
  const y = real(b).replaceAll('\\', '/');
  return x.toLowerCase() === y.toLowerCase();
};

it('risk:data-loss clean answers ancestry from one sha-keyed merged set and sends every miss and every re-read tip to the content checks', async () => {
  const { sample } = cleaned as NonNullable<typeof cleaned>;
  const isMergedQuery = (a: string[]) => a[0] === 'for-each-ref' && a.includes('--merged');

  // One clean run on one copy: (a) merged into main, (b) squash-merged, (c) a dropped branch whose tip is on main, and (d) a merged branch with a linked
  // worktree that gets a commit while the guards run, so the tip re-read after them must be judged in full.
  const one = sample.copy();
  try {
    const tip = (b: string) => gitRun(one.root, 'rev-parse', 'refs/heads/' + b).trim();
    const merged = tip('t/D-1');
    const squash = tip('t/D-3');
    const dropped = gitRun(one.root, 'rev-parse', 'refs/remotes/origin/main').trim();
    gitRun(one.root, 'update-ref', 'refs/heads/t/D-4', dropped);
    const w = one.worktree('D-2');
    const before = tip('t/D-2');
    let late: string | undefined;
    spawnLog.after = (args, options) => {
      if (late !== undefined || options?.cwd === undefined || !same(options.cwd, w)) return;
      if (!(args.filter((a) => a !== '--no-optional-locks')[0] === 'status' && args.includes('--porcelain') && args.includes('--untracked-files=normal') && args.includes('--ignore-submodules=none'))) return;
      writeFiles(w, { 'src/late.ts': 'export const late = 1;\n' });
      late = commitMsg(w, 'late commit during the guards');
    };
    let r: Awaited<ReturnType<typeof counted>>;
    try {
      r = await counted(['worktree', 'clean'], one.root);
    } finally {
      spawnLog.after = undefined;
    }
    expect(r.code).toBe(0);
    expect(r.out).toContain(`deleted t/D-1 (was ${merged})`);
    expect(r.out).toContain(`deleted origin/t/D-1 (was ${merged})`);
    expect(r.out).toContain(`deleted t/D-3 (was ${squash})`);
    expect(r.argv.filter(isMergedQuery)).toHaveLength(1);
    // (a) answered from the set at the first judgement of the local tip and at the one of the origin tip: the only ancestry check naming its tip is the re-read after the guards.
    expect(r.argv.filter((a) => isAncestor(a) && a.includes(merged))).toHaveLength(1);
    // (b) a miss: the content checks run, its ancestry check among them, and the squash-merged branch goes as at the baseline.
    expect(r.argv.filter((a) => isAncestor(a) && a.includes(squash)).length).toBeGreaterThan(0);
    expect(r.argv.some((a) => a.includes('diff') && a.includes('--name-only') && a.includes(squash))).toBe(true);
    // (c) a dropped branch merged into main stays on the merged path: untouched, and no ancestry check for its tip.
    expect(tip('t/D-4')).toBe(dropped);
    expect(r.out).not.toContain('t/D-4');
    expect(r.argv.filter((a) => isAncestor(a) && a[2] === dropped)).toEqual([]);
    // (d) the worktree is removed, the commit made during the guards is outside the set, so the full checks keep the branch at that commit.
    expect(late, 'the late commit was made').toBeDefined();
    expect(r.out).toContain(`removed ${w}`);
    expect(r.out).toContain('kept t/D-2: it has commits after its verified commit');
    expect(r.out).not.toContain('deleted t/D-2');
    expect(tip('t/D-2')).toBe(late);
    expect(late).not.toBe(before);
  } finally {
    spawnLog.after = undefined;
    one.cleanup();
  }
  await checkItem(item('clean merged set'));
}, LIMIT);

const isConfigRead = (a: string[]) => a[0] === 'config' && a.includes('--get') && a.includes('core.sshCommand');
const isListRead = (a: string[]) => a[0] === 'worktree' && a[1] === 'list' && a.includes('--porcelain');
const isGetUrl = (a: string[]) => a[0] === 'remote' && a[1] === 'get-url' && a.includes('origin');
const slashes = (s: string) => s.replaceAll('\\', '/');

it('risk:security every network git call keeps prompts off while core.sshCommand is read once per folder', async () => {
  const { sample } = cleaned as NonNullable<typeof cleaned>;
  const one = sample.copy();
  const saved = { command: process.env.GIT_SSH_COMMAND, program: process.env.GIT_SSH };
  delete process.env.GIT_SSH_COMMAND;
  delete process.env.GIT_SSH;
  try {
    gitRun(one.root, 'config', 'core.sshCommand', 'ssh -o ConnectTimeout=5');
    const r = await counted(['worktree', 'clean'], one.root);
    expect(r.code).toBe(0);
    expect(r.out).toContain('deleted origin/t/D-1');
    const prefix = ['-c', 'credential.interactive=never', '-c', 'core.sshCommand=ssh -o ConnectTimeout=5 -o BatchMode=yes'];
    // Phase 15 D-15: a fetch carries one more `-c remote.origin.fetch=...` after the two the prompt guard adds, so every leading `-c <setting>` pair is skipped
    const sub = (a: string[]) => {
      let i = 0;
      while (a[i] === '-c') i += 2;
      return a.slice(i);
    };
    const network = r.argv.filter((a) => ['fetch', 'push'].includes(sub(a)[0]) || (sub(a)[0] === 'remote' && sub(a)[1] === 'prune'));
    // a fetch, a prune and at least one push, each with the prompts off and the user's own ssh options kept
    expect(network.map((a) => sub(a)[0] + (sub(a)[0] === 'remote' ? ' prune' : ''))).toEqual(expect.arrayContaining(['fetch', 'remote prune', 'push']));
    for (const a of network) expect(a.slice(0, 4), a.join(' ')).toEqual(prefix);
    expect(r.argv.filter(isConfigRead)).toHaveLength(1);
  } finally {
    if (saved.command === undefined) delete process.env.GIT_SSH_COMMAND;
    else process.env.GIT_SSH_COMMAND = saved.command;
    if (saved.program === undefined) delete process.env.GIT_SSH;
    else process.env.GIT_SSH = saved.program;
    one.cleanup();
  }
  await checkItem(item('ssh config'));
}, LIMIT);

it('risk:complex-branching pick-up and new ticket worktree reuse the worktree list clean read and read it again after clean removed one', async () => {
  const { mixed } = samples();
  // (a) clean removed no worktree: both commands print what they printed at the baseline.
  const got = await runSample(['main worktree open A-1', 'main new ticket N-1 --lane M --worktree --no-dup-check']);
  const golden = readGolden<Record<string, { code: number; out: string }>>('goldens.json');
  for (const key of ['main worktree open A-1', 'main new ticket N-1 --lane M --worktree --no-dup-check']) {
    expect(got[key].code, key).toBe(golden[key].code);
    expect(got[key].out, key).toBe(golden[key].out);
  }
  // (b) clean removes the dropped ticket's worktree: the list read after that removal is a fresh one, and the stop lines name the new worktree.
  const copy = mixed.copy();
  try {
    const w = copy.worktree('A-12');
    const r = await counted(['worktree', 'open', 'A-1'], copy.root);
    expect(r.code).toBe(0);
    expect(slashes(r.out)).toContain(`${withAction(`removed ${slashes(w)}`)}\n`);
    expect(slashes(r.out)).toContain(`stop: open a session in this folder and type the line below it\n${slashes(copy.root)}-a-1\n/accord continue A-1\n`);
    const removed = r.argv.findIndex((a) => a[0] === 'worktree' && a[1] === 'remove');
    const lists = r.argv.map((a, i) => (isListRead(a) ? i : -1)).filter((i) => i >= 0);
    expect(removed, 'clean removed the worktree').toBeGreaterThanOrEqual(0);
    expect(Math.max(...lists), 'a list read follows the removal').toBeGreaterThan(removed);
  } finally {
    copy.cleanup();
  }
  // the runs of (a) already hold both keys' git calls
  for (const key of item('worktree list').keys) await expectFewer(key, item('worktree list').p, got[key].argv);
}, LIMIT);

it('risk:complex-branching a command that proved the origin remote asks for it once and with no origin nothing is fetched', async () => {
  const { mixed } = samples();
  // worktree merge with an origin asks once.
  const merged: { argv: string[][] } = { argv: [] };
  const withOrigin = mixed.copy();
  try {
    const w = withOrigin.worktree('A-7');
    const r = await counted(['worktree', 'merge', 'A-7'], w);
    expect(r.code).toBe(0);
    expect(r.argv.filter(isGetUrl)).toHaveLength(1);
    expect(r.argv.some((a) => a.includes('fetch'))).toBe(true);
    merged.argv = r.argv;
  } finally {
    withOrigin.cleanup();
  }
  // worktree merge with no origin returns 0 and fetches nothing.
  const none = mixed.copy();
  try {
    const w = none.worktree('A-7');
    gitRun(none.root, 'remote', 'remove', 'origin');
    const r = await counted(['worktree', 'merge', 'A-7'], w);
    expect(r.code).toBe(0);
    expect(r.out).toBe('');
    expect(r.argv.filter(isGetUrl)).toHaveLength(1);
    expect(r.argv.some((a) => a.includes('fetch'))).toBe(false);
  } finally {
    none.cleanup();
  }
  // pick-up with no origin creates the worktree from the remote-tracking default branch, with no fetch.
  const local = mixed.copy();
  try {
    gitRun(local.root, 'config', '--remove-section', 'remote.origin');
    const r = await counted(['worktree', 'open', 'A-1'], local.root);
    expect(r.code).toBe(0);
    expect(slashes(r.out)).toContain(`${slashes(local.root)}-a-1\n/accord continue A-1\n`);
    expect(r.argv.some((a) => a.includes('fetch'))).toBe(false);
  } finally {
    local.cleanup();
  }
  // the merge run above is the run of key 'wt-A-7 worktree merge A-7'; the other two keys run fresh
  for (const key of item('get-url').keys) await expectFewer(key, item('get-url').p, key.startsWith('wt-A-7 ') ? merged.argv : undefined);
}, LIMIT);

const WORKTREE_COMMANDS = ['main worktree open A-1', 'main worktree clean', 'wt-A-7 worktree merge A-7', 'main new ticket N-1 --lane M --worktree --no-dup-check'];

it('ac-3 each worktree command starts fewer git processes than before the change and clean keeps and removes the same branches', async () => {
  const got = await runSample(WORKTREE_COMMANDS);
  const baseline = readGolden<Record<string, string[][]>>('git-counts.before.json');
  const golden = readGolden<Record<string, { code: number; out: string; err: string; refs?: string[] }>>('goldens.json');
  for (const key of WORKTREE_COMMANDS) {
    const after = got[key].argv.length;
    expect(after, `${key}: ${after} git processes after, ${baseline[key].length} before`).toBeLessThan(baseline[key].length);
    // each Part 2 item that touches this command shows fewer than its own recorded count (D-05, D-11, D-12)
    for (const entry of ITEMS) if (entry.keys.includes(key)) await expectFewer(key, entry.p, got[key].argv);
    expect(got[key].code, key).toBe(golden[key].code);
    expect(got[key].out, key).toBe(golden[key].out);
  }
  // clean removes and keeps the same branches, the squash-merged A-9 and the rebased A-10 included
  const clean = got['main worktree clean'];
  expect(clean.out).toContain('deleted t/A-9 ');
  expect(clean.out).toContain('deleted t/A-10 ');
  expect(clean.refs).toEqual(golden['main worktree clean'].refs);
}, 600_000);

const isLsFiles = (a: string[]) => a.join(' ') === 'ls-files --cached --others --exclude-standard -z';
const isDefaultBranchRead = (a: string[]) => a.join(' ') === '-c credential.interactive=never cat-file --batch';

let lightTemplate: Clone | undefined;

beforeAll(() => {
  const t = makeTemplate({ tickets: ['A-1', 'ST-LN-1'] });
  lightTemplate = t;
  // the claim branch template and the people table are in config.yml, so only the full snapshot knows a claim's branch and the numbers taken
  writeFiles(t.root, { 'accord/config.yml': CONFIG + 'branch: "feature/{id}"\npeople:\n  "fixture@example.invalid": LN\n' });
  commitMsg(t.root, 'branch template and people');
  t.git('push', '-q', 'origin', 'main');
  const claim = (branch: string, id: string, email: string) => {
    t.git('switch', '-q', '-c', branch, 'main');
    const folder = mkdtempSync(join(tmpdir(), 'accord-msg-'));
    try {
      const file = join(folder, 'msg.txt');
      writeFileSync(file, 'claim: ' + id + '\n');
      t.git('-c', 'user.email=' + email, '-c', 'user.name=other', 'commit', '--allow-empty', '-q', '-F', file, '--cleanup=verbatim');
    } finally {
      cleanup(folder);
    }
    t.git('switch', '-q', 'main');
  };
  // another email claimed A-1 on a feature/ branch, present here; ST-LN-1 has a branch holding only an empty claim commit
  claim('feature/A-1', 'A-1', 'other@example.invalid');
  claim('feature/ST-LN-1', 'ST-LN-1', 'fixture@example.invalid');
}, 180_000);

afterAll(() => lightTemplate?.cleanupAll());

it('risk:complex-branching pick-up and new ticket worktree load the full snapshot after a failed or absent fetch', async () => {
  const t = lightTemplate as NonNullable<typeof lightTemplate>;
  const variants = [
    { name: 'no origin', reads: 1, setup: (c: Clone) => c.git('config', '--remove-section', 'remote.origin') },
    { name: 'failed fetch', reads: 1, setup: (c: Clone) => c.git('remote', 'set-url', 'origin', join(tmpdir(), 'accord-no-such-remote-' + process.pid)) },
    { name: 'reachable origin', reads: 2, setup: () => '' },
  ];
  const facts = item('light preflight').p;
  const runs: Record<string, string[][]> = {};
  for (const v of variants) {
    const c = copyClone(t);
    try {
      v.setup(c);
      const pick = await counted(['worktree', 'open', 'A-1'], c.root);
      // the claim branch comes from the full snapshot: A-1 is claimed by another email on feature/A-1, so nothing is made on t/A-1
      expect(pick.err, `${v.name}: ${pick.out}`).toContain('claimed: A-1 by other@example.invalid');
      expect(pick.code, v.name).toBe(2);
      expect(() => c.git('rev-parse', '--verify', '-q', 'refs/heads/t/A-1'), v.name).toThrow();
      expect(pick.argv.filter(isLsFiles), `${v.name} pick-up: light reads`).toHaveLength(v.reads);
      expect(pick.argv.filter(isDefaultBranchRead), `${v.name} pick-up: default branch reads`).toHaveLength(v.reads);
      expect(pick.argv.filter(facts), `${v.name} pick-up: git facts`).toHaveLength(1);
      if (v.name === 'reachable origin') runs['main worktree open A-1'] = pick.argv;

      const made = await counted(['new', 'ticket', '--lane', 'M', '--worktree', '--no-dup-check'], c.root);
      // ST-LN-1 has a branch with only an empty claim commit: the number after it is the next one, never ST-LN-1 again
      expect(made.out + made.err, `${v.name}: new ticket`).not.toContain('ST-LN-1.md');
      expect(made.argv.filter(isLsFiles), `${v.name} new ticket: light reads`).toHaveLength(v.reads);
      expect(made.argv.filter(isDefaultBranchRead), `${v.name} new ticket: default branch reads`).toHaveLength(v.reads);
      expect(made.argv.filter(facts), `${v.name} new ticket: git facts`).toHaveLength(1);
      if (v.name !== 'no origin') expect(made.out + made.err, `${v.name}: new ticket`).toContain('ST-LN-2');
      if (v.name === 'reachable origin') runs['main new ticket N-1 --lane M --worktree --no-dup-check'] = made.argv;
    } finally {
      c.cleanupAll();
    }
  }
  // the reachable runs hold the git calls of the two keys: the facts log runs once where the baseline ran it twice
  for (const key of item('light preflight').keys) {
    expect(runs[key], key).toBeDefined();
    await expectFewer(key, facts, runs[key]);
  }
}, 600_000);

let broken: { sample: Sample; intact: Awaited<ReturnType<typeof counted>>; id: string } | undefined;

beforeAll(async () => {
  const ids = ['M-1', 'M-2', 'M-3', 'M-4', 'M-5', 'M-6', 'M-7', 'M-8'];
  const sample = buildSample(ids.map((id) => ({ id, kind: 'verify-straight' as const })));
  const intact = await counted(['status', '--json'], sample.root);
  // M-3's branch then records a start commit this repository does not hold (rewritten away after verify, or never fetched).
  const id = 'M-3';
  const file = join(sample.root, 'accord', 'tickets', `${id}.md`);
  gitRun(sample.root, 'switch', '-q', 't/' + id);
  writeFileSync(file, setFrontmatterKey(readFileSync(file, 'utf8'), 'verified_commit', '1234567890abcdef1234567890abcdef12345678'));
  commitMsg(sample.root, `verify: ${id} rewritten`);
  gitRun(sample.root, 'push', '-q', 'origin', 't/' + id);
  gitRun(sample.root, 'switch', '-q', 'main');
  gitRun(sample.root, 'reset', '-q', '--hard');
  broken = { sample, intact, id };
}, SAMPLE_BUILD_LIMIT);

afterAll(() => broken?.sample.cleanup());

it('risk:complex-branching a start commit this repository does not hold costs a constant number of git processes and changes no output', async () => {
  const { sample, intact } = broken as NonNullable<typeof broken>;
  expect(intact.argv.some(isStdin), 'the intact status reads the commits after each start with one shared walk').toBe(true);

  const one = await counted(['status', '--json'], sample.root);
  expect(one.code, one.err).toBe(0);
  process.stdout.write(`missing start: ${intact.argv.length} git processes intact, ${one.argv.length} with one start missing\n`);
  // One more `cat-file --batch-check` and one more walk for each of the two snapshots status loads, whatever the number of tickets.
  expect(one.argv.length, 'one missing start must not send the other seven tickets to their own reads').toBeLessThanOrEqual(intact.argv.length + 4);

  // What each ticket's own reads give is the answer.
  spawnLog.fail = (args) => args.includes('--stdin');
  let own: Awaited<ReturnType<typeof counted>>;
  try {
    own = await counted(['status', '--json'], sample.root);
  } finally {
    spawnLog.fail = undefined;
  }
  expect(own.argv.length, 'without the shared walk every ticket is read on its own').toBeGreaterThan(one.argv.length);
  expect(one.out).toBe(own.out);
}, 120_000);

// ST-LN-91 91p-ac-3: gate plan reads the plan record's pin (a `git log -G'^## Round '` of plan-review.md) when a stop is possible: from round 2 for a ticket whose
// claim pin gives the plan cap of three, from round 3 otherwise, so a ticket claimed under 0.4.0 starts exactly the git processes it started at 0.4.0.
const isRecordPinRead = (a: string[]) => a.includes('log') && a.includes('-G^## Round ');

it('risk:complex-branching gate plan reads the plan record pin from round 2 only when the ticket claim gives the plan cap of three (ST-LN-91 91p-ac-3)', async () => {
  const plan = (k: number, rounds: number): string =>
    'Round record: 1\n\n' +
    Array.from({ length: rounds }, (_, i) => `## Round ${i + 1} (${i === 0 ? 'whole' : 'diff'})\n\n${Array.from({ length: k }, (_, j) => `${j + 1}. Should — task ${j + 1} drops a header — fixed`).join('\n')}\n\n`).join('');
  const pinned = (v: string): string => CONFIG.replace(/accord: "[^"]*"/, `accord: "${v}"`);
  const file = 'accord/tickets/T-1/plan-review.md';
  const reads = async (claimPin: string, text: string): Promise<number> => {
    const repo = makeLaneRepo();
    try {
      writeFiles(repo, { 'accord/config.yml': pinned(claimPin) });
      commitMsg(repo, 'claim: T-1');
      writeFiles(repo, { 'accord/config.yml': CONFIG, [file]: text });
      commitMsg(repo, 'T-1 plan critique');
      const r = await counted(['gate', 'plan', 'T-1', '--json'], repo);
      return r.argv.filter(isRecordPinRead).length;
    } finally {
      cleanup(repo);
    }
  };
  // The ticket claimed under 0.4.0: no read for two rounds (the count at 0.4.0), one for three.
  expect(await reads('0.4.0', plan(2, 2))).toBe(0);
  expect(await reads('0.4.0', plan(1, 3))).toBe(1);
  // The ticket claimed at the cut-off: one read from round 2, none for one round.
  expect(await reads('0.4.1', plan(2, 2))).toBe(1);
  expect(await reads('0.4.1', plan(2, 1))).toBe(0);
}, LIMIT);

// The stage times of a ticket cost its JSON forms at most two git logs. Each base below is the count of the same run before the stage times were read, measured on 2026-12-24.
// `claimed` adds an empty `claim: A-7` commit, the case in which both logs run; the sample itself has no claim commit, so only the first one does.
// A run above its ceiling is brought down in the reader. A base here is raised only with the owner's note, which names the command, both numbers and the reason.
const isStageLog = (a: string[]) => a.includes('--format=%H%x09%at%x09%s') || a.includes('--format=%x01%at');

it('risk:resource the JSON forms of show and dashboard start at most two more git processes for the stage times and none without a ticket in flight', async () => {
  const { mixed } = samples();
  const bases = [
    { claimed: false, logs: 1, show: 19, dashboard: 36, showText: 12, dashboardText: 28, mainShow: 23, mainDashboard: 27 },
    { claimed: true, logs: 2, show: 18, dashboard: 35, showText: 12, dashboardText: 28, mainShow: 23, mainDashboard: 27 },
  ];
  for (const base of bases) {
    const copy = mixed.copy();
    try {
      const wt = copy.worktree('A-7');
      if (base.claimed) commitMsg(wt, 'claim: A-7', undefined, true);
      const forms: [string[], number][] = [[['show', 'A-7', '--json'], base.show], [['dashboard', '--json'], base.dashboard]];
      for (const [argv, started] of forms) {
        const r = await counted(argv, wt);
        const name = `${argv.join(' ')}, claimed ${base.claimed}`;
        expect(r.code, name).toBe(0);
        expect(r.argv.length, name).toBeLessThanOrEqual(started + 2);
        // the reader's own logs make the whole difference
        expect(r.argv.filter(isStageLog), name).toHaveLength(base.logs);
        expect(r.argv.length - base.logs, name).toBeLessThanOrEqual(started);
      }
      expect((await counted(['show', 'A-7'], wt)).argv.length, 'show A-7').toBeLessThanOrEqual(base.showText);
      expect((await counted(['dashboard'], wt)).argv.length, 'dashboard').toBeLessThanOrEqual(base.dashboardText);
      expect((await counted(['show', 'A-6', '--json'], copy.root)).argv.length, 'main show A-6 --json').toBeLessThanOrEqual(base.mainShow + 2);
      const main = await counted(['dashboard', '--json'], copy.root);
      expect(main.argv.length, 'main dashboard --json').toBeLessThanOrEqual(base.mainDashboard);
      expect(main.argv.filter(isStageLog), 'main dashboard --json').toEqual([]);
    } finally {
      copy.cleanup();
    }
  }
}, LIMIT);
