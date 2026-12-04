// Phase 9 D-08, 9-ac-5 and Ruling R7, R8: `accord scout check <file> --ticket <id> --save` commits, in the one commit it already makes, `accord/tickets/<id>/scout.md` and one record per attempt of that report file under
// `accord/tickets/<id>/scout-runs/`. A lane scout's attempts checked before the ticket existed join it through the same save. Real git with a local bare origin.
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseScoutRun } from '@accord-dev/accord-core';
import { afterEach, expect, it } from 'vitest';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';
import { makeClone } from './helpers/worktree.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const PASSING = '## Files\n- `src/a.ts`\n\n## Facts\n- the export sits at src/a.ts:1\n';
const FAILING = '## Files\n- `src/untracked.ts`\n';
const SCOUT = 'accord/tickets/T-1/scout.md';

function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'accord-scout-'));
  dirs.push(dir);
  return dir;
}

interface Box {
  repo: string;
  bare: string;
  /** The checked reply, outside the repository. */
  reply: string;
}

/** main holds the config, T-1 and src/a.ts and is pushed to a bare origin; the checkout is then on t/T-1. */
function sandbox(): Box {
  const bare = temp();
  gitRun(bare, 'init', '-q', '--bare');
  const repo = makeEmptyRepo();
  dirs.push(repo);
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  gitRun(repo, 'config', 'user.name', 'an');
  gitRun(repo, 'config', 'commit.gpgsign', 'false');
  writeFiles(repo, { 'accord/config.yml': CONFIG, 'accord/tickets/T-1.md': laneTicket('T-1'), 'src/a.ts': 'export const a = 1;\n' });
  commitMsg(repo, 'base');
  gitRun(repo, 'branch', '-M', 'main');
  gitRun(repo, 'remote', 'add', 'origin', bare);
  gitRun(repo, 'push', '-q', '-u', 'origin', 'main');
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  const reply = join(temp(), 'reply.md');
  writeFileSync(reply, FAILING);
  return { repo, bare, reply };
}

const head = (repo: string): string => gitRun(repo, 'rev-parse', 'HEAD').trim();
const committed = (repo: string): string[] => gitRun(repo, 'show', '--name-only', '--format=', 'HEAD').trim().split('\n').filter((l) => l !== '').sort();
/** The pending store's files of a clone (one per report file with attempts waiting). */
const stored = (repo: string): string[] => {
  const folder = join(repo, '.git', 'accord', 'scout-runs');
  return existsSync(folder) ? readdirSync(folder).filter((n) => n.endsWith('.json')) : [];
};
const record = (repo: string, rel: string): unknown => JSON.parse(readFileSync(join(repo, rel), 'utf8'));

it('risk:data-loss a lane scout\'s two attempts checked with no ticket are committed with scout.md by --save, one record each, and the pending key is dropped (9-ac-5, D-08)', async () => {
  const b = sandbox();
  const one = await run(['scout', 'check', b.reply], b.repo);
  expect(one.code, one.out + one.err).toBe(1);
  expect(one.out).toContain('retry 1/3');
  writeFileSync(b.reply, PASSING);
  const two = await run(['scout', 'check', b.reply], b.repo);
  expect(two.code, two.out + two.err).toBe(0);
  expect(stored(b.repo)).toHaveLength(1);

  const r = await run(['scout', 'check', b.reply, '--ticket', 'T-1', '--save'], b.repo);
  expect(r.code, r.out + r.err).toBe(0);
  const files = committed(b.repo);
  expect(files).toHaveLength(3);
  expect(files[2]).toBe(SCOUT); // sorted: scout-runs/ comes before scout.md
  expect(files[0]).toMatch(/^accord\/tickets\/T-1\/scout-runs\/001-[0-9a-f]{8}\.json$/);
  expect(files[1]).toMatch(/^accord\/tickets\/T-1\/scout-runs\/002-[0-9a-f]{8}\.json$/);
  const text1 = readFileSync(join(b.repo, files[0]), 'utf8');
  expect(text1.endsWith('\n') && text1.trim().split('\n').length === 1).toBe(true);
  expect(record(b.repo, files[0])).toEqual({ v: 1, ticket: 'T-1', attempt: 1, kind: 'first', asked: { model: 'haiku', effort: 'low' }, pass: false, kinds: ['files-untracked'], candidates: { listed: 0, confirmed: 0, rejected: 0 } });
  expect(record(b.repo, files[1])).toEqual({ v: 1, ticket: 'T-1', attempt: 2, kind: 'repair', asked: { model: 'haiku', effort: 'high' }, pass: true, kinds: [], candidates: { listed: 0, confirmed: 0, rejected: 0 } });
  expect(stored(b.repo)).toEqual([]);
  expect(gitRun(b.bare, 'rev-parse', 'refs/heads/t/T-1').trim()).toBe(head(b.repo));
  expect(gitRun(b.repo, 'status', '--porcelain').trim()).toBe('');
}, 180_000);


/** `n` distinct failing replies, each listing a file git does not track. */
const failing = (n: number): string => `## Files\n- \`src/u${n}.ts\`\n`;
const runsDir = (repo: string): string => join(repo, 'accord', 'tickets', 'T-1', 'scout-runs');
const hash8 = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 8);

it('risk:regression a ticket created after its lane scout: the attempts checked with no ticket join it with --save --into the worktree new ticket made (9-ac-5, D-08)', async () => {
  const c = makeClone({ tickets: [] });
  try {
    const reply = join(temp(), 'reply.md');
    writeFileSync(reply, failing(1));
    const one = await run(['scout', 'check', reply], c.root);
    expect(one.code, one.out + one.err).toBe(1);
    expect(one.out).toContain('retry 1/3');
    writeFileSync(reply, '## Files\n- `setup-step.js`\n\n## Facts\n- the first line is at setup-step.js:1\n');
    const two = await run(['scout', 'check', reply], c.root);
    expect(two.code, two.out + two.err).toBe(0);

    const made = await run(['new', 'ticket', 'ST-LN-20', '--lane', 'M', '--worktree', '--title', 'Order total is null', '--no-dup-check'], c.root);
    expect(made.code, made.out + made.err).toBe(0);
    const wt = c.sibling('ST-LN-20');
    expect(existsSync(join(wt, 'accord', 'tickets', 'ST-LN-20.md'))).toBe(true);

    const saved = await run(['scout', 'check', reply, '--ticket', 'ST-LN-20', '--save', '--into', wt], c.root);
    expect(saved.code, saved.out + saved.err).toBe(0);
    const files = gitRun(wt, 'show', '--name-only', '--format=', 'HEAD').trim().split('\n').sort();
    expect(files).toHaveLength(3);
    expect(files[2]).toBe('accord/tickets/ST-LN-20/scout.md');
    const records = files.slice(0, 2).map((f) => JSON.parse(readFileSync(join(wt, f), 'utf8')) as { ticket: string; attempt: number; pass: boolean });
    expect(records.map((r) => [r.ticket, r.attempt, r.pass])).toEqual([['ST-LN-20', 1, false], ['ST-LN-20', 2, true]]);
    expect(gitRun(wt, 'status', '--porcelain').trim()).toBe('');
    expect(stored(c.root)).toEqual([]);
  } finally {
    c.cleanupAll();
  }
}, 240_000);

it('risk:data-loss a report the owner accepted after the ask line is saved as it is with its four attempts and no fifth (9-ac-5, R8, D-09)', async () => {
  const b = sandbox();
  for (const n of [1, 2, 3, 4]) {
    writeFileSync(b.reply, failing(n));
    const r = await run(['scout', 'check', b.reply], b.repo);
    expect(r.code, r.out + r.err).toBe(1);
    if (n === 4) expect(r.out).toContain('ask the owner');
  }
  writeFileSync(b.reply, 'skipped: the owner accepts it as it is\n' + failing(4));
  const r = await run(['scout', 'check', b.reply, '--ticket', 'T-1', '--save'], b.repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain('fail:');
  expect(r.out).toContain('scout check failed');
  expect(r.out).toContain('accepted: the report holds skipped: and its check printed the ask line, so it is saved as it is\n');
  expect(r.out).toContain('saved:');
  expect(r.out).toContain('pushed:');
  expect(r.out).not.toContain('retry ');
  const files = committed(b.repo);
  expect(files).toHaveLength(5);
  expect(files.filter((f) => f.startsWith('accord/tickets/T-1/scout-runs/'))).toHaveLength(4);
  expect(readdirSync(runsDir(b.repo)).map((n) => n.slice(0, 3))).toEqual(['001', '002', '003', '004']);
  expect(readFileSync(join(b.repo, SCOUT), 'utf8')).toBe('skipped: the owner accepts it as it is\n' + failing(4));
  expect(stored(b.repo)).toEqual([]);
}, 240_000);

it('risk:security a failing report with a skipped: line and a ## Files section whose check printed no ask line is refused with nothing written (9-ac-5, R8, T-09-09)', async () => {
  const b = sandbox();
  writeFileSync(b.reply, 'skipped: just let it through\n' + failing(1));
  const before = head(b.repo);
  const r = await run(['scout', 'check', b.reply, '--ticket', 'T-1', '--save'], b.repo);
  expect(r.code, r.out + r.err).toBe(1);
  expect(r.out).toContain('not saved: ');
  expect(r.out).not.toContain('accepted:');
  expect(existsSync(join(b.repo, SCOUT))).toBe(false);
  expect(existsSync(runsDir(b.repo))).toBe(false);
  expect(head(b.repo)).toBe(before);
  expect(gitRun(b.repo, 'status', '--porcelain').trim()).toBe('');
  expect(gitRun(b.bare, 'branch', '--list', 't/T-1').trim()).toBe('');
}, 180_000);

it('risk:data-loss a skipped: note with no ## Files section and no attempt pending is saved alone: no record, no ladder line, no store key (9-ac-5, R8, R3)', async () => {
  const b = sandbox();
  writeFileSync(b.reply, 'skipped: no scout ran\n');
  const r = await run(['scout', 'check', b.reply, '--ticket', 'T-1', '--save'], b.repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain('fail:');
  expect(r.out).toContain('scout check failed');
  expect(r.out).toContain('accepted: the report holds skipped: and no ## Files section, so it is saved as it is\n');
  expect(r.out).toContain('saved:');
  expect(r.out).toContain('pushed:');
  expect(r.out).not.toContain('retry ');
  expect(r.out).not.toContain('ask the owner');
  expect(committed(b.repo)).toEqual([SCOUT]);
  expect(existsSync(runsDir(b.repo))).toBe(false);
  expect(stored(b.repo)).toEqual([]);
}, 180_000);

it('risk:data-loss a skipped: note with no ## Files section commits the one attempt pending for its file and no record for the save run (9-ac-5, R8, R3)', async () => {
  const b = sandbox();
  const one = await run(['scout', 'check', b.reply], b.repo);
  expect(one.code, one.out + one.err).toBe(1);
  expect(one.out).toContain('retry 1/3');
  expect(stored(b.repo)).toHaveLength(1);
  writeFileSync(b.reply, 'skipped: the owner sets this reply aside\n');
  const r = await run(['scout', 'check', b.reply, '--ticket', 'T-1', '--save'], b.repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).not.toContain('retry ');
  expect(r.out).toContain('accepted: the report holds skipped: and no ## Files section');
  const files = committed(b.repo);
  expect(files).toHaveLength(2);
  expect(files[0]).toMatch(/^accord\/tickets\/T-1\/scout-runs\/001-[0-9a-f]{8}\.json$/);
  expect(files[1]).toBe(SCOUT);
  expect(record(b.repo, files[0])).toEqual({ v: 1, ticket: 'T-1', attempt: 1, kind: 'first', asked: { model: 'haiku', effort: 'low' }, pass: false, kinds: ['files-untracked'], candidates: { listed: 0, confirmed: 0, rejected: 0 } });
  expect(readdirSync(runsDir(b.repo))).toHaveLength(1);
  expect(stored(b.repo)).toEqual([]);
}, 180_000);

it('risk:data-loss a commit that fails (a pre-commit hook) leaves no scout.md and no record in the tree or the index, keeps the pending attempts, and a later --save commits them (9-ac-5, T-09-10)', async () => {
  const b = sandbox();
  const one = await run(['scout', 'check', b.reply], b.repo);
  expect(one.code).toBe(1);
  writeFileSync(b.reply, PASSING);
  expect((await run(['scout', 'check', b.reply], b.repo)).code).toBe(0);
  const hook = join(b.repo, '.git', 'hooks', 'pre-commit');
  mkdirSync(join(b.repo, '.git', 'hooks'), { recursive: true });
  writeFileSync(hook, '#!/bin/sh\nexit 1\n');
  chmodSync(hook, 0o755);
  const before = head(b.repo);
  const r = await run(['scout', 'check', b.reply, '--ticket', 'T-1', '--save'], b.repo);
  expect(r.code, r.out + r.err).toBe(1);
  expect(r.out).toContain('not saved: ');
  expect(head(b.repo)).toBe(before);
  expect(existsSync(join(b.repo, SCOUT))).toBe(false);
  expect(existsSync(runsDir(b.repo))).toBe(false);
  expect(gitRun(b.repo, 'status', '--porcelain').trim()).toBe('');
  expect(gitRun(b.repo, 'diff', '--cached', '--name-only').trim()).toBe('');
  expect(stored(b.repo)).toHaveLength(1);

  rmSync(hook, { force: true });
  const again = await run(['scout', 'check', b.reply, '--ticket', 'T-1', '--save'], b.repo);
  expect(again.code, again.out + again.err).toBe(0);
  expect(committed(b.repo)).toHaveLength(3);
  expect(stored(b.repo)).toEqual([]);
}, 240_000);

it('risk:data-loss a file already at the first record path makes --save exit 1 naming it, with nothing written and nothing committed (9-ac-5, T-09-07)', async () => {
  const b = sandbox();
  expect((await run(['scout', 'check', b.reply], b.repo)).code).toBe(1);
  writeFileSync(b.reply, PASSING);
  expect((await run(['scout', 'check', b.reply], b.repo)).code).toBe(0);
  const first = `accord/tickets/T-1/scout-runs/001-${hash8(FAILING)}.json`;
  mkdirSync(runsDir(b.repo), { recursive: true });
  writeFileSync(join(b.repo, first), "someone else's file\n");
  const before = head(b.repo);
  const r = await run(['scout', 'check', b.reply, '--ticket', 'T-1', '--save'], b.repo);
  expect(r.code, r.out + r.err).toBe(1);
  expect(r.out).toContain(first);
  expect(r.out).toContain('nothing was written');
  expect(readFileSync(join(b.repo, first), 'utf8')).toBe("someone else's file\n");
  expect(readdirSync(runsDir(b.repo))).toHaveLength(1);
  expect(existsSync(join(b.repo, SCOUT))).toBe(false);
  expect(head(b.repo)).toBe(before);
  expect(stored(b.repo)).toHaveLength(1);
}, 180_000);

it('risk:data-loss a save refused because scout.md exists leaves the pending attempts in the store (9-ac-5, D-08)', async () => {
  const b = sandbox();
  expect((await run(['scout', 'check', b.reply], b.repo)).code).toBe(1);
  writeFileSync(b.reply, PASSING);
  expect((await run(['scout', 'check', b.reply], b.repo)).code).toBe(0);
  writeFiles(b.repo, { [SCOUT]: 'skipped: no scout ran\n' });
  commitMsg(b.repo, 'saved report');
  const before = head(b.repo);
  const r = await run(['scout', 'check', b.reply, '--ticket', 'T-1', '--save'], b.repo);
  expect(r.code, r.out + r.err).toBe(1);
  expect(r.out).toContain('never replaced');
  expect(head(b.repo)).toBe(before);
  expect(existsSync(runsDir(b.repo))).toBe(false);
  expect(stored(b.repo)).toHaveLength(1);
}, 180_000);

it('risk:regression two slice branches that each save a different reply for one ticket conflict only on scout.md, never under scout-runs/ (9-ac-5, R7)', async () => {
  const b = sandbox();
  const reply = (extra: string): string => PASSING + extra;
  writeFileSync(b.reply, reply('- one more fact at src/a.ts:1\n'));
  const first = await run(['scout', 'check', b.reply, '--ticket', 'T-1', '--save'], b.repo);
  expect(first.code, first.out + first.err).toBe(0);
  gitRun(b.repo, 'switch', '-q', '-c', 'slice/T-1/2', 'main');
  writeFileSync(b.reply, reply('- another fact at src/a.ts:1\n'));
  const second = await run(['scout', 'check', b.reply, '--ticket', 'T-1', '--save'], b.repo);
  expect(second.code, second.out + second.err).toBe(0);
  const under = (branch: string): string[] => gitRun(b.repo, 'ls-tree', '-r', '--name-only', branch, '--', 'accord/tickets/T-1/scout-runs').trim().split('\n');
  expect(new Set([...under('slice/T-1/2'), ...under('t/T-1')]).size).toBe(2); // two different record paths, one per branch
  let conflicted = '';
  try {
    gitRun(b.repo, 'merge', '--no-edit', 't/T-1');
  } catch {
    conflicted = gitRun(b.repo, 'diff', '--name-only', '--diff-filter=U').trim();
  }
  expect(conflicted).toBe(SCOUT);
}, 240_000);

it('risk:security a junction or symbolic link at scout-runs is refused before anything is written (9-ac-5, T-09-07)', async () => {
  const b = sandbox();
  const elsewhere = temp();
  mkdirSync(join(b.repo, 'accord', 'tickets', 'T-1'), { recursive: true });
  symlinkSync(elsewhere, runsDir(b.repo), 'junction');
  writeFileSync(b.reply, PASSING);
  const before = head(b.repo);
  const r = await run(['scout', 'check', b.reply, '--ticket', 'T-1', '--save'], b.repo);
  expect(r.code, r.out + r.err).toBe(2);
  expect(r.err + r.out).toContain('scout-runs');
  expect(readdirSync(elsewhere)).toEqual([]);
  expect(existsSync(join(b.repo, SCOUT))).toBe(false);
  expect(head(b.repo)).toBe(before);
}, 180_000);

// Review WR-02: the pending store is keyed by the report file alone, so each reader compares what it holds with the ticket and the clock before it uses an attempt.
const OTHER = 'accord/tickets/T-2.md';
/** A second ticket that exists on disk (not committed), so `--ticket T-2` is accepted while the checkout stays on T-1's branch. */
const withOther = (repo: string): void => writeFiles(repo, { [OTHER]: laneTicket('T-2') });
/** Moves every stored attempt `ms` into the past. */
function ageStore(repo: string, ms: number): void {
  const folder = join(repo, '.git', 'accord', 'scout-runs');
  for (const name of readdirSync(folder).filter((n) => n.endsWith('.json'))) {
    const file = join(folder, name);
    const json = JSON.parse(readFileSync(file, 'utf8')) as { attempts: { at: string }[] };
    json.attempts.forEach((a) => (a.at = new Date(Date.now() - ms).toISOString()));
    writeFileSync(file, JSON.stringify(json) + '\n');
  }
}

it('risk:data-loss a skipped: save does not commit attempts that sat idle for more than 24 hours as the ticket\'s records (WR-02, 9-ac-5, R2)', async () => {
  const b = sandbox();
  expect((await run(['scout', 'check', b.reply], b.repo)).code).toBe(1);
  writeFileSync(b.reply, failing(2));
  expect((await run(['scout', 'check', b.reply], b.repo)).code).toBe(1);
  ageStore(b.repo, 10 * 24 * 3600 * 1000);
  writeFileSync(b.reply, 'skipped: no scout ran\n');
  const r = await run(['scout', 'check', b.reply, '--ticket', 'T-1', '--save'], b.repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(committed(b.repo)).toEqual([SCOUT]);
  expect(existsSync(runsDir(b.repo))).toBe(false);
}, 180_000);

it('risk:data-loss a skipped: save does not commit another ticket\'s attempts at the same report file as this ticket\'s records (WR-02, 9-ac-5)', async () => {
  const b = sandbox();
  withOther(b.repo);
  expect((await run(['scout', 'check', b.reply, '--ticket', 'T-2'], b.repo)).code).toBe(1);
  writeFileSync(b.reply, failing(2));
  expect((await run(['scout', 'check', b.reply, '--ticket', 'T-2'], b.repo)).code).toBe(1);
  expect(stored(b.repo)).toHaveLength(1);
  writeFileSync(b.reply, 'skipped: no scout ran\n');
  const r = await run(['scout', 'check', b.reply, '--ticket', 'T-1', '--save'], b.repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(committed(b.repo)).toEqual([SCOUT]);
  expect(existsSync(runsDir(b.repo))).toBe(false);
}, 180_000);

it('risk:data-loss another ticket\'s open ladder at the same report file is not continued: this ticket\'s first reply is retry 1/3 and holds only its own attempt (WR-02, 9-ac-1, R2)', async () => {
  const b = sandbox();
  withOther(b.repo);
  const a = await run(['scout', 'check', b.reply, '--ticket', 'T-2'], b.repo);
  expect(a.out).toContain('retry 1/3');
  writeFileSync(b.reply, failing(2));
  const r = await run(['scout', 'check', b.reply, '--ticket', 'T-1'], b.repo);
  expect(r.code, r.out + r.err).toBe(1);
  expect(r.out.trimEnd().split('\n').pop()).toBe('retry 1/3: dispatch accord-scout model=haiku effort=high');
  const folder = join(b.repo, '.git', 'accord', 'scout-runs');
  const json = JSON.parse(readFileSync(join(folder, stored(b.repo)[0]), 'utf8')) as { attempts: { n: number; ticket: string }[] };
  expect(json.attempts.map((x) => [x.n, x.ticket])).toEqual([[1, 'T-1']]);
}, 180_000);

it('risk:regression a ladder started with no ticket joins the ticket named later, and the same ticket continues its own ladder (WR-02, R2, D-08)', async () => {
  const b = sandbox();
  expect((await run(['scout', 'check', b.reply], b.repo)).out).toContain('retry 1/3');
  writeFileSync(b.reply, failing(2));
  expect((await run(['scout', 'check', b.reply, '--ticket', 'T-1'], b.repo)).out).toContain('retry 2/3');
  writeFileSync(b.reply, failing(3));
  expect((await run(['scout', 'check', b.reply, '--ticket', 'T-1'], b.repo)).out).toContain('retry 3/3');
}, 180_000);

it('risk:data-loss a reply with 120 untracked bullets is committed as a record the reader accepts, with its failure kind once (WR-03, 9-ac-5, D-08)', async () => {
  const b = sandbox();
  writeFileSync(b.reply, '## Files\n' + Array.from({ length: 120 }, (_, i) => '- `src/ghost' + i + '.ts`\n').join(''));
  const one = await run(['scout', 'check', b.reply], b.repo);
  expect(one.code, one.out + one.err).toBe(1);
  writeFileSync(b.reply, PASSING);
  expect((await run(['scout', 'check', b.reply], b.repo)).code).toBe(0);
  const r = await run(['scout', 'check', b.reply, '--ticket', 'T-1', '--save'], b.repo);
  expect(r.code, r.out + r.err).toBe(0);
  const files = committed(b.repo).filter((f) => f.startsWith('accord/tickets/T-1/scout-runs/'));
  expect(files).toHaveLength(2);
  const first = parseScoutRun(readFileSync(join(b.repo, files[0]), 'utf8'));
  expect(first, 'the reader accepts the record').toBeDefined();
  expect(first?.kinds).toEqual(['files-untracked']);
}, 180_000);
