// A git.sync is a repository script: `accord worktree sync` runs it only once `accord trust` allowed its command text, and a change to the script file alone does not
// take the allow away. Against real git in tmp sandboxes with a bare remote.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it, vi } from 'vitest';
import { nextLine } from '../src/commands/next-action.js';
import { gitRun, run, trustAllow, writeFiles } from './helpers/repo.js';
import { copy, type Clone, lines, pushMain, ticketWorktree, useSandboxes, verifyStage } from './helpers/worktree.js';

vi.mock('../src/load/proc.js', async (orig) => {
  const real = await orig<typeof import('../src/load/proc.js')>();
  return { ...real, processTable: vi.fn(real.processTable) };
});
vi.mock('../src/commands/fetch-limit.js', async (orig) => {
  const real = await orig<typeof import('../src/commands/fetch-limit.js')>();
  return { ...real, fetchLimitMs: vi.fn(real.fetchLimitMs) };
});

useSandboxes([{}]);

const fx = mkdtempSync(join(tmpdir(), 'accord-trust-sync-'));
afterAll(() => rmSync(fx, { recursive: true, force: true }));

const COMMAND = 'node scripts/sync.mjs';

/** A sync script that is a committed file of the repository: it records its tag in the file named by SYNC_MARKER, then merges the fetched main. */
const inRepo = (tag: string): string => `import { appendFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
appendFileSync(process.env.SYNC_MARKER, '${tag}\\n');
execFileSync('git', ['merge', '--no-ff', '--no-edit', process.env.ACCORD_BASE_REF], { stdio: 'pipe' });
`;

const tags = (marker: string): string[] => (existsSync(marker) ? readFileSync(marker, 'utf8').split('\n').filter((l) => l !== '') : []);

/** A ticket ST-9 at verify in its sibling worktree whose config carries the git.sync command; the branch is pushed. */
function atVerify(c: Clone): string {
  ticketWorktree(c, 'ST-9', 'scripts/sync.mjs');
  const sib = c.sibling('ST-9');
  const path = sib + '/accord/config.yml';
  writeFiles(sib, { 'accord/config.yml': readFileSync(path, 'utf8').replace(/\r\n/g, '\n') + `git:\n  sync: ${JSON.stringify(COMMAND)}\n` });
  gitRun(sib, 'add', '-A');
  gitRun(sib, 'commit', '-q', '-m', 'config: git sync');
  verifyStage(sib, 'ST-9');
  gitRun(sib, 'push', '-q', 'origin', 't/ST-9');
  return sib;
}

it('risk:security git.sync is not run until accord trust allowed it, keeps running when only its script file changed, and stops when its command text changed (12-ac-1, D-01, D-03)', async () => {
  const c = copy();
  const marker = join(fx, 'trust.log').replaceAll('\\', '/');
  vi.stubEnv('SYNC_MARKER', marker);
  const sib = atVerify(c);
  // each change is committed with a new review verdict line, so the ticket stays at verify and `worktree sync` is what decides
  const commit = (tag: string, files: Record<string, string>): void => {
    writeFiles(sib, { ...files, 'accord/tickets/ST-9/review.md': `verdict: converged\n<!-- ${tag} -->\n` });
    gitRun(sib, 'add', '-A');
    gitRun(sib, 'commit', '-q', '-m', 'change ' + tag);
    gitRun(sib, 'push', '-q', 'origin', 't/ST-9');
  };
  commit('A', { 'scripts/sync.mjs': inRepo('A') });
  pushMain(c, 'next.txt', 'next\n');
  const head = gitRun(sib, 'rev-parse', 'HEAD').trim();

  // never allowed: refused with a line that names the command and the way to allow it; nothing ran, nothing moved
  const never = await run(['worktree', 'sync', 'ST-9'], sib);
  expect(never.code).toBe(2);
  expect(never.err).toContain(`git.sync "${COMMAND}"`);
  expect(never.err).toContain('accord trust');
  expect(tags(marker)).toEqual([]);
  expect(gitRun(sib, 'rev-parse', 'HEAD').trim()).toBe(head);

  // allowed, then a commit that changes only the script file: it still runs, and it is the changed script that ran
  expect((await trustAllow(sib, ['git.sync'])).code).toBe(0);
  commit('B', { 'scripts/sync.mjs': inRepo('B') });
  const ok = await run(['worktree', 'sync', 'ST-9'], sib);
  expect([ok.code, ok.err]).toEqual([0, '']);
  expect(lines(ok.out)).toContain('synced: t/ST-9 by git.sync - ' + nextLine('synced'));
  expect(tags(marker)).toEqual(['B']);

  // a commit that changes the command text: refused with the new command and the way to allow it, and the script never runs
  const quiet = `${COMMAND} --quiet`;
  const config = readFileSync(sib + '/accord/config.yml', 'utf8').replace(/\r\n/g, '\n');
  expect(config).toContain(JSON.stringify(COMMAND));
  commit('C', { 'accord/config.yml': config.replace(JSON.stringify(COMMAND), JSON.stringify(quiet)) });
  pushMain(c, 'next-two.txt', 'next two\n');
  const changed = await run(['worktree', 'sync', 'ST-9'], sib);
  expect(changed.code).toBe(2);
  expect(changed.err).toContain(`git.sync "${quiet}"`);
  expect(changed.err).toContain('accord trust');
  expect(tags(marker)).toEqual(['B']);
}, 240_000);
