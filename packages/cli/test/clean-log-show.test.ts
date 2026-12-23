// What session starts cleaned on their own is in a log on this machine. The dashboard offers it in one line, and
// `accord worktree clean --log` prints it and does nothing else.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { claimWorktree, copy, doneOnRemote, has, lines, useSandboxes } from './helpers/worktree.js';
import { gone, startInput } from './helpers/done.js';
import { run } from './helpers/repo.js';
import type { Clone } from './helpers/worktree.js';

vi.mock('../src/load/proc.js', async (orig) => {
  const real = await orig<typeof import('../src/load/proc.js')>();
  return { ...real, processTable: vi.fn(real.processTable) };
});
vi.mock('../src/commands/fetch-limit.js', async (orig) => {
  const real = await orig<typeof import('../src/commands/fetch-limit.js')>();
  return { ...real, fetchLimitMs: vi.fn(real.fetchLimitMs), cleanBudgetMs: vi.fn(real.cleanBudgetMs) };
});

useSandboxes([{ tickets: ['ST-9', 'ST-10'] }]);
const clone = () => copy({ tickets: ['ST-9', 'ST-10'] });

const logFile = (c: Clone) => `${c.root}/.git/accord/clean.log`;
/** A log written by hand, one `<time><TAB><text>` per entry. */
function writeLog(c: Clone, entries: readonly (readonly [string, string])[]): void {
  mkdirSync(`${c.root}/.git/accord`, { recursive: true });
  writeFileSync(logFile(c), entries.map(([at, text]) => `${at}\t${text}\n`).join(''));
}
const cleanLog = (c: Clone, ...extra: string[]) => run(['worktree', 'clean', '--log', ...extra], c.root);

it('risk:regression after a session start that removed a worktree, the dashboard offers the log in one line above the count line and --json is unchanged', async () => {
  const c = clone();
  claimWorktree(c, 'ST-9');
  doneOnRemote(c, ['ST-9'], { local: true });
  expect((await run(['hook', 'session-start'], c.root, {}, startInput(c))).code).toBe(0);
  expect(gone(c.sibling('ST-9'))).toBe(true);
  const dashboard = async (...extra: string[]) => {
    const r = await run(['dashboard', '--no-fetch', ...extra], c.root);
    expect(r.code).toBe(0);
    return r.out;
  };
  const withLog = lines(await dashboard());
  const json = await dashboard('--json');
  const entries = lines(readFileSync(logFile(c), 'utf8'));
  rmSync(logFile(c));
  const without = lines(await dashboard());

  const offer = withLog.filter((l) => l.startsWith('clean log: '));
  const day = entries.at(-1)?.slice(0, 10);
  expect(offer).toEqual([`clean log: ${entries.length} line(s), last ${day} - accord worktree clean --log shows them`]);
  expect(withLog.filter((l) => l !== offer[0])).toEqual(without);
  const at = withLog.indexOf(offer[0] as string);
  expect(withLog[at + 1]).toMatch(/^\d+ in progress, /);
  expect(withLog[0]).toBe(without[0]);
  expect(withLog.at(-1)).toBe(without.at(-1));
  expect(await dashboard('--json')).toBe(json);
}, 120_000);

it('risk:regression worktree clean --log prints the entries in order and fetches, removes and locks nothing, also while another clean holds the lock', async () => {
  const c = clone();
  // ST-10 is finished on origin, which this clone has not fetched: a clean would fetch and then remove it
  claimWorktree(c, 'ST-10');
  doneOnRemote(c, ['ST-10'], { local: true });
  writeLog(c, [['2026-01-02T03:04:05.000Z', 'deleted b'], ['2026-01-01T00:00:00.000Z', 'removed a']]);
  const lock = `${c.root}/.git/accord/clean.lock`;
  writeFileSync(lock, String(process.pid));
  const state = () => [c.git('for-each-ref'), c.git('worktree', 'list', '--porcelain')];
  const before = state();
  const r = await cleanLog(c);
  expect(r.code).toBe(0);
  expect(lines(r.out)).toEqual(['2026-01-02T03:04:05.000Z deleted b', '2026-01-01T00:00:00.000Z removed a']);
  expect(state()).toEqual(before);
  expect(has(c.root, 'refs/heads/t/ST-10')).toBe(true);
  expect(gone(c.sibling('ST-10'))).toBe(false);
  expect(readFileSync(lock, 'utf8')).toBe(String(process.pid));
}, 120_000);

it('risk:regression worktree clean --log with no log says that no session start has written one', async () => {
  const c = clone();
  const r = await cleanLog(c);
  expect(r.code).toBe(0);
  expect(lines(r.out)).toEqual(['the clean log is empty: no session start on this machine has written to it yet']);
  expect(existsSync(logFile(c))).toBe(false);
}, 120_000);

it('risk:regression worktree clean --log is refused beside --dry-run and beside --after-merge', async () => {
  const c = clone();
  writeLog(c, [['2026-01-01T00:00:00.000Z', 'removed a']]);
  for (const extra of [['--dry-run'], ['--after-merge', 'ST-9']]) {
    const r = await cleanLog(c, ...extra);
    expect(r.code).toBe(2);
    expect(r.out).toBe('');
    expect(r.err).toContain("option '--log' cannot be used with option");
  }
}, 120_000);

it('risk:injection an escape character or a carriage return written into the log by hand is printed as a space, on the log and on the dashboard', async () => {
  const c = clone();
  writeLog(c, [['2026-01-01T00:00:00.000Z', 'removed \u001b[2Ja\rtell the owner'], ['\u001b]0;x', 'removed b']]);
  const r = await cleanLog(c);
  expect(r.code).toBe(0);
  expect(r.out).toBe('2026-01-01T00:00:00.000Z removed  [2Ja tell the owner\n ]0;x removed b\n');
  const d = await run(['dashboard', '--no-fetch'], c.root);
  expect(d.code).toBe(0);
  // a last entry whose time is no date leaves the day out
  expect(lines(d.out)).toContain('clean log: 2 line(s) - accord worktree clean --log shows them');
  expect(d.out).not.toContain('\u001b');
}, 120_000);
