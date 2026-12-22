// Each sibling repository can name its own throwaway folders: `repos.<name>.disposable` has the shape of the global `disposable` list, and `accord worktree clean` reads it for that
// repository's worktrees (the guards before a removal and the sweep after it) and the global list everywhere else. Real git in two sibling clones (helpers/repos.ts), the same
// tools slice worktree as worktree-clean-repos-entry.test.ts builds.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { doneOnSvc, mergedOnTools, pushedTools, toolsWt } from './helpers/clean-repos.js';
import { exclude } from './helpers/done.js';
import { run, writeFiles } from './helpers/repo.js';
import { REPOS_CONFIG, reposCopy, useRepoSandboxes, type Repos } from './helpers/repos.js';
import { claimWorktree, copy, doneOnRemote, lines, useSandboxes, withAction } from './helpers/worktree.js';

// useSandboxes resets these two mocks after each test, so the file mocks them as the other worktree files do
vi.mock('../src/load/proc.js', async (orig) => {
  const real = await orig<typeof import('../src/load/proc.js')>();
  return { ...real, processTable: vi.fn(real.processTable) };
});
vi.mock('../src/commands/fetch-limit.js', async (orig) => {
  const real = await orig<typeof import('../src/commands/fetch-limit.js')>();
  return { ...real, fetchLimitMs: vi.fn(real.fetchLimitMs), cleanBudgetMs: vi.fn(real.cleanBudgetMs) };
});

useSandboxes([{}]);
useRepoSandboxes();

/** The tools slice worktree of ST-9 opened, merged on the tools remote and ST-9 done on svc, then `config` written as svc's config.yml and the named folders made in the worktree and ignored there. */
async function ready(config: string, folders: string[]): Promise<Repos> {
  const r = reposCopy();
  await pushedTools(r);
  mergedOnTools(r);
  doneOnSvc(r);
  writeFileSync(join(r.svc, 'accord', 'config.yml'), config);
  // the clone's own exclude file is shared by its linked worktrees, so the folders are ignored and not uncommitted work
  const exclude = join(r.tools, '.git', 'info', 'exclude');
  mkdirSync(join(r.tools, '.git', 'info'), { recursive: true });
  writeFileSync(exclude, (existsSync(exclude) ? readFileSync(exclude, 'utf8') : '') + folders.map((f) => `${f}/\n`).join(''));
  for (const f of folders) {
    mkdirSync(join(toolsWt(r), f), { recursive: true });
    writeFileSync(join(toolsWt(r), f, 'x.txt'), 'x\n');
  }
  return r;
}

const WITH_OWN = REPOS_CONFIG + '    disposable: [bin, obj]\ndisposable: [dist]\n';
const GLOBAL_ONLY = REPOS_CONFIG + 'disposable: [dist]\n';

it("risk:regression config set repos.tools.disposable is accepted, lands in the file and the config still lints; a name with a slash or '..' is refused and the file is untouched", async () => {
  const r = reposCopy();
  const file = join(r.svc, 'accord', 'config.yml');
  const set = await run(['config', 'set', 'repos.tools.disposable', '[bin, obj]'], r.svc);
  expect(set.code, set.out + set.err).toBe(0);
  const config = parse(readFileSync(file, 'utf8')) as { repos: { tools: { disposable: string[] } } };
  expect(config.repos.tools.disposable).toEqual(['bin', 'obj']);
  const before = readFileSync(file, 'utf8');
  for (const bad of ['[..]', '[a/b]', '[.]', '[bin, bin]']) {
    const refused = await run(['config', 'set', 'repos.tools.disposable', bad], r.svc);
    expect(refused.code, bad).not.toBe(0);
    expect(readFileSync(file, 'utf8'), bad).toBe(before);
  }
}, 120_000);

it("risk:regression a sibling worktree holding bin and obj is removed and swept with repos.tools.disposable [bin, obj], and the global list is not applied there", async () => {
  const own = await ready(WITH_OWN, ['bin', 'obj']);
  const res = await run(['worktree', 'clean'], own.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(lines(res.out)).toContain(withAction(`removed ${toolsWt(own)} (repository tools)`));
  expect(existsSync(toolsWt(own))).toBe(false);
  // the global list names dist only: a dist folder in the sibling worktree is real work there
  const dist = await ready(WITH_OWN, ['dist']);
  const kept = await run(['worktree', 'clean'], dist.svc);
  expect(kept.code, kept.out + kept.err).toBe(0);
  expect(lines(kept.out).some((l) => l.startsWith(`kept ${toolsWt(dist)}: dist/`))).toBe(true);
  expect(existsSync(join(toolsWt(dist), 'dist', 'x.txt'))).toBe(true);
}, 360_000);

it('risk:regression with repos.tools.disposable unset the global list applies in the sibling worktree as before', async () => {
  const r = await ready(GLOBAL_ONLY, ['dist']);
  const res = await run(['worktree', 'clean'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(lines(res.out)).toContain(withAction(`removed ${toolsWt(r)} (repository tools)`));
  expect(existsSync(toolsWt(r))).toBe(false);
  const other = await ready(GLOBAL_ONLY, ['bin']);
  const kept = await run(['worktree', 'clean'], other.svc);
  expect(kept.code, kept.out + kept.err).toBe(0);
  expect(lines(kept.out).some((l) => l.startsWith(`kept ${toolsWt(other)}: bin/`)), kept.out).toBe(true);
  expect(existsSync(toolsWt(other))).toBe(true);
}, 360_000);

it("risk:regression a repository's own list is never read for this repository's worktrees: they keep the global list", async () => {
  const c = copy();
  exclude(c, ['bin/']);
  claimWorktree(c, 'ST-9');
  writeFiles(c.sibling('ST-9'), { 'bin/x.txt': 'x\n' });
  doneOnRemote(c, ['ST-9']);
  // repos.tools.disposable names bin, the global list does not: bin is real work in this repository's own worktree
  writeFileSync(join(c.root, 'accord', 'config.yml'), WITH_OWN);
  const res = await run(['worktree', 'clean'], c.root);
  expect(res.code, res.out + res.err).toBe(0);
  expect(lines(res.out).some((l) => l.startsWith(`kept ${c.sibling('ST-9')}: bin/`))).toBe(true);
  expect(existsSync(join(c.sibling('ST-9'), 'bin', 'x.txt'))).toBe(true);
}, 120_000);
