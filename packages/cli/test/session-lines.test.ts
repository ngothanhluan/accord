// A session should open with what a person must know. What accord handles by itself goes to a log on this machine, what failed is said
// every time, and what waits for a person is said once per state. A typed clean prints every line.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import * as limit from '../src/commands/fetch-limit.js';
import * as proc from '../src/load/proc.js';
import * as cleanLog from '../src/load/clean-log.js';
import { claimWorktree, copy, doneOnRemote, dropOnRemote, has, LIVE, lines, sha, ticketBranch, useSandboxes, withAction, writeHolds } from './helpers/worktree.js';
import { ALIVE, gone, startInput } from './helpers/done.js';
import { cleanup, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';
import type { Clone } from './helpers/worktree.js';

vi.mock('../src/load/proc.js', async (orig) => {
  const real = await orig<typeof import('../src/load/proc.js')>();
  return { ...real, processTable: vi.fn(real.processTable) };
});
vi.mock('../src/commands/fetch-limit.js', async (orig) => {
  const real = await orig<typeof import('../src/commands/fetch-limit.js')>();
  return { ...real, fetchLimitMs: vi.fn(real.fetchLimitMs), cleanBudgetMs: vi.fn(real.cleanBudgetMs) };
});

useSandboxes([{}, { tickets: ['ST-9', 'ST-10', 'ST-11'] }]);
const dirs: string[] = [];
afterEach(() => {
  vi.mocked(limit.cleanBudgetMs).mockReset();
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const logFile = (c: Clone) => `${c.root}/.git/accord/clean.log`;
const toldFile = (c: Clone) => `${c.root}/.git/accord/told.json`;
const logged = (c: Clone): string[] => (existsSync(logFile(c)) ? lines(readFileSync(logFile(c), 'utf8')) : []);

/** A session start in the clone's main checkout; returns what it printed. */
const start = async (c: Clone): Promise<string> => {
  const r = await run(['hook', 'session-start'], c.root, {}, startInput(c));
  expect(r.code).toBe(0);
  expect(r.out.startsWith('# accord rules\n')).toBe(true);
  return r.out;
};

/** The finished ticket ST-9: its worktree is clean, and it is done on origin. */
function finished(): { c: Clone; tip: string } {
  const c = copy();
  claimWorktree(c, 'ST-9');
  const tip = doneOnRemote(c, ['ST-9'], { local: true })['ST-9'];
  return { c, tip };
}

const removals = (c: Clone, tip: string) => [withAction(`removed ${c.sibling('ST-9')}`), withAction(`deleted t/ST-9 (was ${tip})`), withAction(`deleted origin/t/ST-9 (was ${tip})`)];

it('risk:regression a session start says nothing about a finished ticket it cleaned away, and the log holds one line per removal in order', async () => {
  const { c, tip } = finished();
  const out = await start(c);
  for (const word of ['removed', 'deleted', 'pruned', 'tell the owner']) expect(out).not.toContain(word);
  expect(out).toMatch(/accord: \d+ in progress, \d+ ready to pick up · type \/accord\n/);
  expect(gone(c.sibling('ST-9'))).toBe(true);
  expect(has(c.root, 'refs/heads/t/ST-9')).toBe(false);
  expect(has(c.remote, 'refs/heads/t/ST-9')).toBe(false);
  const entries = logged(c).map((l) => l.split('\t'));
  expect(entries.map((e) => e[1])).toEqual(removals(c, tip));
  for (const [at] of entries) expect(at).toBe(new Date(at).toISOString());
}, 120_000);

it('risk:regression a typed clean prints every removal as before and creates no log', async () => {
  const { c, tip } = finished();
  expect(sha(c, 'refs/heads/t/ST-9')).toBe(tip);
  const r = await run(['worktree', 'clean'], c.root);
  expect(r.code).toBe(0);
  const out = lines(r.out);
  for (const line of removals(c, tip)) expect(out).toContain(line);
  expect(existsSync(logFile(c))).toBe(false);
  expect(existsSync(toldFile(c))).toBe(false);
}, 120_000);

it('risk:resource a session start with nothing to clean creates no log and no state file', async () => {
  const c = copy();
  const out = await start(c);
  expect(out).not.toContain('tell the owner');
  expect(existsSync(logFile(c))).toBe(false);
  expect(existsSync(toldFile(c))).toBe(false);
}, 120_000);

const CLOSING = 'tell the owner the lines above';
const DROPPED_UNFETCHED = withAction('kept dropped tickets: fetch from origin failed');

/** The line is printed, and the closing line follows it. */
const says = (out: string, line: string): void => {
  const L = lines(out);
  expect(L).toContain(line);
  expect(L.indexOf(CLOSING)).toBeGreaterThan(L.indexOf(line));
};
/** Nothing of a clean is printed: no closing line and no line the clean writes. */
const silent = (out: string): void => {
  expect(lines(out).filter((l) => l === CLOSING || /^(kept|note|clean|removed|deleted|pruned|released|fetch from|prune of) /.test(l))).toEqual([]);
};
/** The texts of the log's entries. */
const texts = (c: Clone): string[] => logged(c).map((l) => l.slice(l.indexOf('\t') + 1));
/** A further commit in `dir` that changes no file, so the branch stays as safe or unsafe as it was. */
const moved = (dir: string): void => void gitRun(dir, 'commit', '-q', '--allow-empty', '-m', 'more');
const offline = (c: Clone): void => void c.git('remote', 'set-url', 'origin', c.remote + '-missing');
const online = (c: Clone): void => void c.git('remote', 'set-url', 'origin', c.remote);

/** A local branch with one commit origin's default branch lacks, in a worktree of its own or in none. */
function sideBranch(c: Clone, name: string, inWorktree: boolean, files: Record<string, string> = { 'side.txt': name + '\n' }): string {
  const path = c.sibling(name.replace('/', '-'));
  c.git('worktree', 'add', '-q', '--no-track', '-b', name, path, 'origin/main');
  writeFiles(path, files);
  commitMsg(path, name);
  if (!inWorktree) c.git('worktree', 'remove', path);
  return path;
}

/** A dropped ticket ST-9 whose worktree's branch holds one commit origin lacks. */
function droppedUnpushed(): { c: Clone; path: string } {
  const c = copy();
  claimWorktree(c, 'ST-9');
  const path = c.sibling('ST-9');
  writeFiles(path, { 'more.txt': 'more\n' });
  commitMsg(path, 'not pushed');
  dropOnRemote(c, ['ST-9']);
  return { c, path };
}

it('risk:data-loss a finished ticket with an uncommitted file is told once, and again after a new commit', async () => {
  const { c } = finished();
  const p = c.sibling('ST-9');
  writeFiles(p, { 'note.txt': 'mine\n' });
  const line = withAction(`kept ${p}: uncommitted work`);
  const first = await start(c);
  says(first, line);
  expect(lines(first).some((l) => l.startsWith('kept t/ST-9'))).toBe(false);
  expect(texts(c)).toContain(withAction(`kept t/ST-9: checked out in ${p}`));
  silent(await start(c));
  expect(texts(c)).toContain(line);
  moved(p);
  says(await start(c), line);
  expect(existsSync(`${p}/note.txt`)).toBe(true);
}, 120_000);

it('risk:data-loss a dropped ticket with commits not on origin is told once, and again after one more commit', async () => {
  const { c, path } = droppedUnpushed();
  says(await start(c), withAction('kept t/ST-9: 1 commits not on origin'));
  silent(await start(c));
  moved(path);
  says(await start(c), withAction('kept t/ST-9: 2 commits not on origin'));
  expect(has(c.root, 'refs/heads/t/ST-9')).toBe(true);
}, 120_000);

it('risk:data-loss dropped tickets a failed fetch left unjudged are told once per set of tips, and the failed fetch is a log line', async () => {
  const { c, path } = droppedUnpushed();
  c.git('fetch', '-q', 'origin');
  offline(c);
  const first = await start(c);
  says(first, DROPPED_UNFETCHED);
  expect(lines(first).some((l) => l.startsWith('fetch from origin failed'))).toBe(false);
  expect(texts(c).some((l) => l.startsWith('fetch from origin failed, going on with the refs already in this clone: '))).toBe(true);
  silent(await start(c));
  moved(path);
  says(await start(c), DROPPED_UNFETCHED);
}, 120_000);

it('risk:regression a failed, a skipped and a stopped clean are told at every session start', async () => {
  const twice = async (c: Clone, stdin: string, prefix: string): Promise<void> => {
    for (let n = 0; n < 2; n++) {
      const r = await run(['hook', 'session-start'], c.root, {}, stdin);
      expect(r.code).toBe(0);
      const line = lines(r.out).find((l) => l.startsWith(prefix));
      expect(line).toBeDefined();
      says(r.out, line as string);
    }
  };
  const { c } = finished();
  await twice(c, JSON.stringify({ session_id: 'sess-M', cwd: c.root + '/no-such-folder', source: 'startup' }), 'clean failed, nothing more was removed: ');
  mkdirSync(`${c.root}/.git/accord`, { recursive: true });
  writeFileSync(`${c.root}/.git/accord/clean.lock`, String(process.pid));
  await twice(c, startInput(c), 'clean skipped: another accord worktree clean is running');
  rmSync(`${c.root}/.git/accord/clean.lock`);
  const b = copy();
  const cfg = `${b.root}/accord/config.yml`;
  writeFileSync(cfg, readFileSync(cfg, 'utf8').replace(/^accord: .*$/m, 'accord: "9.9.9"'));
  await twice(c, JSON.stringify({ session_id: 'sess-M', cwd: b.root, source: 'startup' }), 'clean skipped: config.yml pins accord 9.9.9');
  vi.mocked(limit.cleanBudgetMs).mockReturnValue(0);
  await twice(c, startInput(c), 'clean stopped: its time budget is spent');
  expect(existsSync(c.sibling('ST-9'))).toBe(true);
}, 120_000);

it('risk:regression a failed fetch with no dropped ticket to judge prints nothing and stands in the log', async () => {
  const c = copy();
  offline(c);
  silent(await start(c));
  expect(texts(c).some((l) => l.startsWith('fetch from origin failed'))).toBe(true);
}, 120_000);

it('risk:regression the clean worktree of a finished ticket that another live session holds is a log line', async () => {
  const { c } = finished();
  const p = c.sibling('ST-9');
  writeHolds(c, { 'ST-9': { ...LIVE, folder: p } });
  vi.mocked(proc.processTable).mockReturnValue(ALIVE);
  silent(await start(c));
  expect(texts(c)).toEqual([withAction(`kept ${p}: held by another session`), withAction(`kept t/ST-9: checked out in ${p}`)]);
  expect(existsSync(p)).toBe(true);
}, 120_000);

it('risk:regression a merged fix branch the main checkout stands on is a log line', async () => {
  const c = copy();
  c.git('switch', '-q', '-c', 'fix/x');
  writeFiles(c.root, { 'side.txt': 'x\n' });
  commitMsg(c.root, 'fix x');
  c.git('push', '-q', 'origin', 'fix/x');
  const o = c.otherClone();
  gitRun(o, 'merge', '-q', '--no-ff', '-m', 'merge fix x', 'origin/fix/x');
  gitRun(o, 'push', '-q', 'origin', 'main');
  silent(await start(c));
  expect(texts(c)).toContain(withAction(`kept fix/x: checked out in ${c.root}`));
}, 120_000);

it.each([
  { where: 'in a worktree', inWorktree: true },
  { where: 'in no worktree', inWorktree: false },
])('risk:data-loss a fix branch $where with a commit the default branch lacks is told once per tip', async ({ inWorktree }) => {
  const c = copy();
  const path = sideBranch(c, 'fix/x', inWorktree);
  const line = withAction('kept fix/x: it has commits origin/main lacks');
  says(await start(c), line);
  silent(await start(c));
  if (inWorktree) moved(path);
  else {
    const tree = c.git('rev-parse', 'fix/x^{tree}').trim();
    c.git('update-ref', 'refs/heads/fix/x', c.git('commit-tree', tree, '-p', 'fix/x', '-m', 'more').trim());
  }
  says(await start(c), line);
}, 120_000);

it('risk:data-loss a release branch whose merge conflicts is told once', async () => {
  const c = copy();
  sideBranch(c, 'release/x', false, { 'setup-step.js': 'mine\n' });
  const o = c.otherClone();
  writeFiles(o, { 'setup-step.js': 'theirs\n' });
  commitMsg(o, 'theirs');
  gitRun(o, 'push', '-q', 'origin', 'main');
  says(await start(c), withAction('kept release/x: merging it into origin/main conflicts'));
  silent(await start(c));
}, 120_000);

it('risk:data-loss a session that stands in the worktree of its finished ticket is told once', async () => {
  const { c } = finished();
  const p = c.sibling('ST-9');
  writeFiles(p, { 'note.txt': 'mine\n' });
  const inside = () => run(['hook', 'session-start'], p, {}, JSON.stringify({ session_id: 'sess-M', cwd: p, source: 'startup' }));
  says((await inside()).out, withAction(`kept ${p}: this session's worktree`));
  silent((await inside()).out);
}, 120_000);

it('risk:data-loss a dropped ticket whose worktree another live session holds is told once, whatever its commits', async () => {
  const { c, path } = droppedUnpushed();
  writeHolds(c, { 'ST-9': { ...LIVE, folder: path } });
  vi.mocked(proc.processTable).mockReturnValue(ALIVE);
  says(await start(c), withAction(`kept ${path}: held by another session`));
  silent(await start(c));
}, 120_000);

it('risk:data-loss a finished ticket branch in the middle of a rebase is told once', async () => {
  const { c } = finished();
  const p = c.sibling('ST-9');
  expect(() => gitRun(p, 'rebase', '-q', '--force-rebase', '--exec', 'false', 'HEAD~1')).toThrow();
  says(await start(c), withAction(`kept t/ST-9: being rebased in ${p}`));
  silent(await start(c));
}, 120_000);

it('risk:data-loss a finished ticket branch the main checkout has checked out is told once', async () => {
  const c = copy();
  ticketBranch(c, 'ST-9');
  doneOnRemote(c, ['ST-9']);
  c.git('switch', '-q', 't/ST-9');
  says(await start(c), withAction(`kept t/ST-9: checked out in ${c.root}`));
  silent(await start(c));
}, 120_000);

it('risk:regression a missing folder, a folder that could not be judged and a refused removal are told once', async () => {
  const c = copy({ tickets: ['ST-9', 'ST-10', 'ST-11'] });
  for (const id of ['ST-9', 'ST-10', 'ST-11']) claimWorktree(c, id);
  doneOnRemote(c, ['ST-9', 'ST-10', 'ST-11'], { local: true });
  const [locked, broken, away] = ['ST-9', 'ST-10', 'ST-11'].map((id) => c.sibling(id));
  c.git('worktree', 'lock', locked);
  writeFileSync(gitRun(broken, 'rev-parse', '--path-format=absolute', '--git-path', 'index').trim(), 'not an index\n');
  renameSync(away, away + '-away');
  const first = lines(await start(c));
  for (const prefix of [`kept ${locked}: git worktree remove failed: `, 'kept t/ST-10: could not be judged: ', `kept ${away}: its folder is missing (`]) {
    expect(first.filter((l) => l.startsWith(prefix))).toHaveLength(1);
  }
  expect(first).toContain(CLOSING);
  silent(await start(c));
  renameSync(away + '-away', away);
}, 120_000);

it('risk:resource a state that no longer holds is dropped after a complete clean, so the same trouble is told again', async () => {
  const c = copy();
  sideBranch(c, 'fix/x', false);
  const tip = sha(c, 'fix/x');
  const line = withAction('kept fix/x: it has commits origin/main lacks');
  says(await start(c), line);
  c.git('update-ref', '-d', 'refs/heads/fix/x');
  silent(await start(c));
  expect(existsSync(toldFile(c))).toBe(false);
  c.git('update-ref', 'refs/heads/fix/x', tip);
  says(await start(c), line);
}, 120_000);

it('risk:resource a skipped or stopped clean and a failed fetch keep what was told', async () => {
  const { c } = droppedUnpushed();
  const line = withAction('kept t/ST-9: 1 commits not on origin');
  says(await start(c), line);
  writeFileSync(`${c.root}/.git/accord/clean.lock`, String(process.pid));
  await start(c);
  rmSync(`${c.root}/.git/accord/clean.lock`);
  silent(await start(c));
  vi.mocked(limit.cleanBudgetMs).mockReturnValue(0);
  await start(c);
  vi.mocked(limit.cleanBudgetMs).mockReset();
  silent(await start(c));
  offline(c);
  says(await start(c), DROPPED_UNFETCHED);
  online(c);
  silent(await start(c));
}, 120_000);

it.each([
  { name: 'broken', text: 'not json' },
  { name: 'empty', text: '' },
  { name: 'a list', text: '["a"]' },
])('risk:parsing a told file that is $name reads as nothing told and is replaced', async ({ text }) => {
  const c = copy();
  sideBranch(c, 'fix/x', false);
  mkdirSync(`${c.root}/.git/accord`, { recursive: true });
  writeFileSync(toldFile(c), text);
  says(await start(c), withAction('kept fix/x: it has commits origin/main lacks'));
  expect(Object.keys(JSON.parse(readFileSync(toldFile(c), 'utf8')) as object)).toEqual(['fix/x']);
  silent(await start(c));
}, 120_000);

it('risk:data-loss a wake that could not write its file leaves a kept line to be told at the next wake', async () => {
  const c = copy();
  sideBranch(c, 'fix/x', false);
  expect((await run(['off'], c.root)).code).toBe(0);
  const typed = JSON.stringify({ cwd: c.root, session_id: 's-w', hook_event_name: 'UserPromptExpansion', command_name: 'accord', command_args: '' });
  // a file where the folder of wake files belongs: the clean runs, and then the wake answers nothing
  writeFileSync(`${c.root}/.git/accord-wake`, 'in the way\n');
  expect((await run(['hook', 'prompt-expansion'], c.root, {}, typed)).out).toBe('{}\n');
  rmSync(`${c.root}/.git/accord-wake`);
  const woke = await run(['hook', 'prompt-expansion'], c.root, {}, typed);
  expect(woke.out).toContain('kept fix/x: it has commits origin/main lacks');
}, 120_000);

it('risk:regression a folder one clean names under two reasons is told each of them once', async () => {
  const c = copy();
  // the recorded worktree of the finished ticket now stands on a merged fix branch and holds a file nobody committed
  const p = c.sibling('ST-9');
  c.git('worktree', 'add', '-q', '--no-track', '-b', 'fix/y', p, 'origin/main');
  writeFiles(c.root, { '.git/accord/worktrees': `ST-9\t${p}\n` });
  writeFiles(p, { 'side.txt': 'y\n' });
  commitMsg(p, 'fix y');
  gitRun(p, 'push', '-q', 'origin', 'fix/y');
  const o = c.otherClone();
  gitRun(o, 'merge', '-q', '--no-ff', '-m', 'merge fix y', 'origin/fix/y');
  gitRun(o, 'push', '-q', 'origin', 'main');
  doneOnRemote(c, ['ST-9']);
  writeFiles(p, { 'note.txt': 'mine\n' });
  const first = await start(c);
  says(first, withAction(`kept ${p}: checked out on fix/y`));
  says(first, withAction(`kept ${p}: uncommitted work`));
  silent(await start(c));
  silent(await start(c));
}, 120_000);

const scratch = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'accord-clean-log-'));
  dirs.push(dir);
  return dir;
};

it('risk:resource the log keeps its newest 200 lines, oldest first, each with its control characters as spaces', () => {
  const dir = join(scratch(), 'accord');
  const at = new Date('2026-01-02T03:04:05.006Z');
  cleanLog.appendCleanLog(dir, [], at);
  expect(existsSync(dir)).toBe(false);
  cleanLog.appendCleanLog(dir, Array.from({ length: 199 }, (_, i) => 'line ' + i), at);
  cleanLog.appendCleanLog(dir, ['two\nlines\tand \u001b[31mred'], at);
  const full = cleanLog.readCleanLog(dir);
  expect(full).toHaveLength(200);
  expect(full[0]).toEqual({ at: at.toISOString(), text: 'line 0' });
  expect(full[199].text).toBe('two lines and  [31mred');
  cleanLog.appendCleanLog(dir, ['one more'], at);
  const over = cleanLog.readCleanLog(dir);
  expect(over).toHaveLength(200);
  expect([over[0].text, over[199].text]).toEqual(['line 1', 'one more']);
});

it('risk:data-loss the log cuts no line of the run it is writing, however many that run has', () => {
  const dir = join(scratch(), 'accord');
  const at = new Date('2026-01-02T03:04:05.006Z');
  cleanLog.appendCleanLog(dir, ['from the run before'], at);
  const run = Array.from({ length: 230 }, (_, i) => `deleted release/r${i}: merged into origin/main (was ${i})`);
  expect(cleanLog.appendCleanLog(dir, run, at)).toBe(true);
  expect(cleanLog.readCleanLog(dir).map((e) => e.text)).toEqual(run);
  // a later run cuts back to the 200 newest
  cleanLog.appendCleanLog(dir, ['one more'], at);
  expect(cleanLog.readCleanLog(dir).map((e) => e.text)).toEqual([...run.slice(31), 'one more']);
});

it('risk:resource the told file holds at most 2000 entries, and a larger or mistyped one reads as nothing told', () => {
  const dir = scratch();
  const many = Object.fromEntries(Array.from({ length: 2001 }, (_, i) => ['k' + i, 'v']));
  writeFileSync(join(dir, 'told.json'), JSON.stringify(many));
  expect(cleanLog.readTold(dir)).toEqual({});
  writeFileSync(join(dir, 'told.json'), JSON.stringify({ a: 'x', b: 1 }));
  expect(cleanLog.readTold(dir)).toEqual({});
  cleanLog.writeTold(dir, many);
  expect(Object.keys(cleanLog.readTold(dir))).toHaveLength(2000);
  cleanLog.writeTold(dir, {});
  expect(existsSync(join(dir, 'told.json'))).toBe(false);
});

/** A session start of the session that stands in the folder `dir`. */
const startIn = async (dir: string): Promise<string> => (await run(['hook', 'session-start'], dir, {}, JSON.stringify({ session_id: 'sess-M', cwd: dir, source: 'startup' }))).out;

it('risk:data-loss what was removed and deleted is printed when the log cannot take it, so no commit is named nowhere', async () => {
  const { c, tip } = finished();
  c.git('push', '-q', 'origin', 'main:refs/heads/gone-soon');
  c.git('fetch', '-q', 'origin');
  const gone = sha(c, 'refs/remotes/origin/gone-soon');
  gitRun(c.remote, 'update-ref', '-d', 'refs/heads/gone-soon');
  // a folder where the log belongs: it can be neither read nor written
  mkdirSync(logFile(c), { recursive: true });
  const out = await start(c);
  for (const line of [...removals(c, tip), `pruned refs/remotes/origin/gone-soon (was ${gone})`]) says(out, line);
}, 120_000);

it('risk:data-loss a line that stands at every session start is held once by the log, so it pushes no deletion out', async () => {
  const { c, tip } = finished();
  sideBranch(c, 'fix/x', false);
  c.git('worktree', 'add', '-q', '-b', 'release/1', c.sibling('release-1'), 'origin/main');
  for (let i = 0; i < 4; i += 1) await start(c);
  const t = texts(c);
  expect(t.filter((l) => l === withAction('kept fix/x: it has commits origin/main lacks'))).toHaveLength(1);
  expect(t.filter((l) => l === withAction('kept release/1: it has no commit of its own'))).toHaveLength(1);
  expect(t).toEqual(expect.arrayContaining(removals(c, tip)));
}, 120_000);

it('risk:regression sessions that alternate between the main checkout and a worktree are told each line once', async () => {
  const { c } = finished();
  const p = c.sibling('ST-9');
  writeFiles(p, { 'note.txt': 'mine\n' });
  says(await start(c), withAction(`kept ${p}: uncommitted work`));
  silent(await start(c));
  says(await startIn(p), withAction(`kept ${p}: this session's worktree`));
  silent(await start(c));
  silent(await startIn(p));
  silent(await start(c));
}, 120_000);

it('risk:regression a session inside a worktree does not make the line of its branch new again', async () => {
  const { c, path } = droppedUnpushed();
  const line = withAction('kept t/ST-9: 1 commits not on origin');
  says(await start(c), line);
  says(await startIn(path), withAction(`kept ${path}: this session's worktree`));
  silent(await start(c));
  silent(await startIn(path));
}, 120_000);

it('risk:resource a line the log already holds moves to the newest place, and a log that cannot be written is reported', () => {
  const dir = join(scratch(), 'accord');
  const [first, later] = [new Date('2026-01-02T00:00:00.000Z'), new Date('2026-01-03T00:00:00.000Z')];
  expect(cleanLog.appendCleanLog(dir, ['deleted a (was 1)', 'kept b: x'], first)).toBe(true);
  expect(cleanLog.appendCleanLog(dir, ['kept b: x'], later)).toBe(true);
  for (let i = 0; i < 300; i += 1) cleanLog.appendCleanLog(dir, ['kept b: x'], later);
  expect(cleanLog.readCleanLog(dir)).toEqual([
    { at: first.toISOString(), text: 'deleted a (was 1)' },
    { at: later.toISOString(), text: 'kept b: x' },
  ]);
  const blocked = scratch();
  mkdirSync(join(blocked, 'clean.log'));
  expect(cleanLog.appendCleanLog(blocked, ['deleted a (was 1)'], first)).toBe(false);
  expect(cleanLog.appendCleanLog(blocked, [], first)).toBe(true);
});
