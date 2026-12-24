// Phase 08.9.2 Ruling-narrow, Ruling-structural: a command for one ticket opens the same number of files under accord/tickets/ in a repository with 5 extra tickets and in one with 50.
// The proof is a count of `readFileSync` calls (helpers/fs-opens.ts), never a stopwatch.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, expect, it, vi } from 'vitest';
import { countedOpens } from './helpers/fs-opens.js';
import { cleanup, commitMsg, copyRepo, gitRun, run, writeFiles } from './helpers/repo.js';
import { EPIC, narrowFixture, STORY, TRACED_ONLY_HERE, UNTRACED_CASE } from './helpers/narrow-fixture.js';
import { building, laneTicket, P, PLAN, REPORT } from '../../../test/helpers/lane.js';
import type { Files } from '../../../test/helpers/lane.js';
import { v2Review } from '../../../test/helpers/review-v2.js';

vi.mock('node:fs', async (orig) => (await import('./helpers/fs-opens.js')).wrapFs(await orig()));

const repos: string[] = [];
const folders: string[] = [];
afterEach(() => {
  for (const f of folders.splice(0)) rmSync(f, { recursive: true, force: true, maxRetries: 5 });
  for (const r of repos.splice(0)) cleanup(r);
});

// One fixture per size for the whole file, built the first time a measurement needs it: building one runs about sixty git processes, and every measurement below only needs an untouched copy of it.
// A template is never a run's cwd and never gets a worktree, so it stays as built; the fixture holds no path of its own (no remote, no worktree, no absolute path under .git), so a directory copy is the same repository.
const templates = new Map<number, string>();
const templateOf = (size: number): string => {
  let tpl = templates.get(size);
  if (tpl === undefined) {
    tpl = narrowFixture(size);
    templates.set(size, tpl);
  }
  return tpl;
};
afterAll(() => {
  for (const t of templates.values()) cleanup(t);
  templates.clear();
});

/** The ticket files, record files and folders a run read, as paths under accord/tickets/. */
const ticketOpens = (paths: readonly string[]): string[] => paths.filter((p) => p.includes('/accord/tickets/'));

/** Where a run starts: the repository itself, or a worktree of it on the story's claim branch. */
type Where = 'repository' | 'story worktree';

/** `prepare` changes the copy before anything runs in it. */
async function opensOf(extra: number, argv: string[], where: Where = 'repository', stdin?: (cwd: string) => string, prepare?: (repo: string) => void): Promise<{ count: number; paths: string[]; code: number; repo: string }> {
  const repo = copyRepo(templateOf(extra)); // every measurement starts from an untouched repository
  repos.push(repo);
  prepare?.(repo);
  let cwd = repo;
  if (where === 'story worktree') {
    const folder = mkdtempSync(join(tmpdir(), 'accord-opens-wt-'));
    folders.push(folder);
    cwd = join(folder, 'wt');
    gitRun(repo, 'worktree', 'add', '-q', cwd, 't/' + STORY);
  }
  // one settling run, so a key the first passing gate writes into the ticket is written before the count
  await run(argv, cwd, { CI: '1' }, stdin?.(cwd));
  const { value, paths } = await countedOpens(() => run(argv, cwd, { CI: '1' }, stdin?.(cwd)));
  const opened = ticketOpens(paths);
  return { count: opened.length, paths: opened, code: value.code, repo };
}

/** The count at 5 and at 50 extra tickets, which must be one number, and small. */
async function sameAt5And50(argv: string[], where: Where = 'repository', stdin?: (cwd: string) => string, prepare?: (repo: string) => void): Promise<number> {
  const few = await opensOf(5, argv, where, stdin, prepare);
  const many = await opensOf(50, argv, where, stdin, prepare);
  expect(few.code, argv.join(' ') + ' at 5 extra tickets did not fail to start').toBeLessThan(2);
  expect(many.code, argv.join(' ') + ' at 50 extra tickets did not fail to start').toBeLessThan(2);
  expect({ at5: few.count, at50: many.count }, `${argv.join(' ')} opened at 5: ${few.count}, at 50: ${many.count}`).toEqual({ at5: many.count, at50: many.count });
  expect(many.count, argv.join(' ') + ' opens a number that does not grow, and small').toBeLessThan(20);
  return many.count;
}

// Phase 08.9.2 Ruling-structural: the ticket files `gate ready` opens do not grow with the number of other tickets.
it('risk:resource gate ready opens as many ticket files at 5 and at 50 extra tickets (Ruling-structural)', async () => {
  await sameAt5And50(['gate', 'ready', STORY, '--json']);
}, 300_000);

// Phase 08.9.2 Ruling-structural: Plan and the anchor of a story under an epic open the same ticket files at 5 and at 50 extra tickets, and the anchor on the default branch opens none.
// Done is here for a repository whose test report is missing: with a report it reads the `@test:` tags of every other ticket, which the case below holds.
it('risk:resource gate plan gate done without a report and anchor open as many ticket files at 5 and at 50 extra tickets', async () => {
  await sameAt5And50(['gate', 'done', STORY, '--json'], 'repository', undefined, (repo) => rmSync(join(repo, REPORT)));
  await sameAt5And50(['gate', 'plan', STORY, '--json']);
  await sameAt5And50(['anchor', STORY]);
  await sameAt5And50(['anchor'], 'story worktree');
  expect(await sameAt5And50(['anchor']), 'the anchor on the default branch names no ticket, so it opens no ticket file').toBe(0);
}, 600_000);

/** The ticket ids of `repo`, from the names of accord/tickets/. */
const idsOf = (repo: string): string[] =>
  readdirSync(join(repo, 'accord/tickets'))
    .filter((f) => f.endsWith('.md'))
    .map((f) => f.slice(0, -3))
    .sort();

// With a report that was read, Done opens the file of every ticket outside the story's neighbourhood once, for its `@test:` tags, and no record of it.
it('risk:resource with a test report gate done opens each other ticket file once and no file of another ticket folder', async () => {
  const near = [EPIC, STORY];
  for (const extra of [5, 50]) {
    const done = await opensOf(extra, ['gate', 'done', STORY, '--json']);
    expect(done.code).toBeLessThan(2);
    const opened = done.paths.map((p) => p.slice(p.indexOf('/accord/tickets/') + '/accord/tickets/'.length));
    const others = idsOf(done.repo).filter((id) => !near.includes(id));
    expect(others.length, 'the fixture holds tickets outside the neighbourhood').toBeGreaterThan(extra);
    expect(
      others.map((id) => [id, opened.filter((p) => p === id + '.md').length]),
      'each other ticket file is opened once',
    ).toEqual(others.map((id) => [id, 1]));
    expect(
      opened.filter((p) => p.includes('/') && !near.includes(p.split('/')[0])),
      'no record of another ticket is opened',
    ).toEqual([]);
  }
}, 600_000);

/** What `gate done <id> --json` said: the exit code and the findings as `rule: reason`. */
async function doneFindings(repo: string, id: string): Promise<{ code: number; findings: string[] }> {
  const r = await run(['gate', 'done', id, '--json'], repo, { CI: '1' });
  const found = JSON.parse(r.out) as { findings: { rule: string; reason: string }[] };
  return { code: r.code, findings: found.findings.map((f) => f.rule + ': ' + f.reason) };
}

/** A copy of the report fixture with `files` written over it, for a case that changes the repository. */
function reportCopy(): string {
  reportTemplate ??= narrowFixture(0, true);
  const repo = copyRepo(reportTemplate);
  repos.push(repo);
  return repo;
}
let reportTemplate: string | undefined;
afterAll(() => {
  if (reportTemplate !== undefined) cleanup(reportTemplate);
});

it('risk:regression a report case only another ticket names is not reported as untraced by gate done', async () => {
  const { findings } = await doneFindings(reportCopy(), STORY);
  const untraced = findings.filter((f) => f.startsWith('gate.test-untraced'));
  expect(untraced.join('\n'), 'the case nothing traces is reported, so the rule ran').toContain(UNTRACED_CASE);
  expect(untraced.filter((f) => f.includes(TRACED_ONLY_HERE))).toEqual([]);
}, 300_000);

// F-1 is done at the merge base and C-2 is no part of its neighbourhood. A first mark is let through; a second mark behind `→ C-2` is refused, which needs to know that C-2 is a ticket.
it('risk:regression a done ticket takes a first mark naming a far ticket and refuses a second mark behind one', async () => {
  const repo = reportCopy();
  const ledger = 'accord/tickets/F-1/ledger.md';
  const text = (first: string, second: string): string => `## Tasks\n- task 1 done abc1234\n- task 2 done abc1234\n\n## Deferred\n- (Must) name the file${first}\n- (Should) quote the header → C-2${second}\n`;
  gitRun(repo, 'switch', '-q', 'main');
  writeFiles(repo, { [ledger]: text('', '') });
  commitMsg(repo, 'deferred items of F-1');
  gitRun(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  gitRun(repo, 'switch', '-q', '-c', 'marks');
  writeFiles(repo, { [ledger]: text(' → C-2', '') });
  commitMsg(repo, 'a first mark');
  expect(await doneFindings(repo, 'F-1')).toEqual({ code: 0, findings: [] });
  writeFiles(repo, { [ledger]: text(' → C-2', ' → declined') });
  commitMsg(repo, 'a second mark on a decided line');
  const refused = await doneFindings(repo, 'F-1');
  expect(refused.code).toBe(1);
  expect(refused.findings.join('\n')).toContain('a done ticket is not edited');
}, 300_000);

// A `{slug}` template reads one branch name as several ids, the first known one of them. `feature/SL-1-2-work` names SL-1 before SL-1-2, so for Done of SL-1-2 the checkout works no slice of it,
// and the question of round 1 of a slice is not asked. A load that knows SL-1-2 alone would read the branch as its own and ask it.
it('risk:regression gate done reads a slug branch as naming the far ticket the full load names', async () => {
  const repo = reportCopy();
  const slice = (n: number): string => `\n## Slice ${n}: Part ${n}\ntasks: ${n}\ncovers: @ac-${n}\nPart ${n} of the work.\n`;
  const files: Files = {};
  files[P('SL-1')] = laneTicket('SL-1', { frontmatter: ['status: draft'] });
  building(files, 'SL-1-2');
  files['accord/tickets/SL-1-2/plan.md'] = PLAN + slice(1) + slice(2);
  writeFiles(repo, files);
  gitRun(repo, 'switch', '-q', 'main');
  writeFiles(repo, { 'accord/config.yml': readFileSync(join(repo, 'accord/config.yml'), 'utf8') + 'branch: "feature/{id}-{slug}"\n' });
  commitMsg(repo, 'a sliced ticket');
  gitRun(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  gitRun(repo, 'switch', '-q', '-c', 'feature/SL-1-2-work');
  const head = gitRun(repo, 'rev-parse', 'HEAD').trim();
  writeFiles(repo, { 'accord/tickets/SL-1-2/review.md': v2Review([[{ head, lines: [] }]]) });
  commitMsg(repo, 'a review round');
  const { findings } = await doneFindings(repo, 'SL-1-2');
  expect(findings.filter((f) => f.startsWith('gate.safe-alone-missing'))).toEqual([]);
  // the control: with the far ticket gone the branch is SL-1-2's own, and the question is asked
  rmSync(join(repo, P('SL-1')));
  expect((await doneFindings(repo, 'SL-1-2')).findings.join('\n')).toContain('gate.safe-alone-missing');
}, 300_000);

// Phase 08.9.2 Ruling-structural: the ticket files `show --json` and `show` open do not grow with the number of other tickets, for a story under an epic, for the epic and for a ticket with claimed dependencies.
it('risk:resource show json opens as many ticket files at 5 and at 50 extra tickets (Ruling-structural)', async () => {
  await sameAt5And50(['show', STORY, '--json']);
  await sameAt5And50(['show', STORY]);
  await sameAt5And50(['show', 'E-1', '--json']);
  await sameAt5And50(['show', 'V-1', '--json']);
}, 600_000);

// Phase 08.9.2 Ruling-structural: the executor dispatch check (pre-tool-use) and the epic role's SubagentStart open the same ticket files at 5 and at 50 extra tickets, in the story's worktree and on the default branch.
it('risk:resource the executor dispatch check and the epic role start open as many ticket files at 5 and at 50 extra tickets (Ruling-structural)', async () => {
  const dispatch = (cwd: string): string =>
    JSON.stringify({ session_id: 's-1', cwd, hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: { subagent_type: 'accord-executor', model: 'sonnet', description: 'fix', prompt: 'Brief: b.md' } });
  const scout = (cwd: string): string => JSON.stringify({ session_id: 's-1', cwd, hook_event_name: 'SubagentStart', agent_type: 'accord-scout' });
  await sameAt5And50(['hook', 'pre-tool-use'], 'story worktree', dispatch);
  await sameAt5And50(['hook', 'subagent-start'], 'story worktree', scout);
  expect(await sameAt5And50(['hook', 'pre-tool-use'], 'repository', dispatch), 'the default branch names no ticket, so the dispatch check opens no ticket file').toBe(0);
  expect(await sameAt5And50(['hook', 'subagent-start'], 'repository', scout), 'and neither does the epic role start').toBe(0);
}, 900_000);
