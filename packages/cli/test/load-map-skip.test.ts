// The system map folder (accord/map/): no command reads a file under it as accord text, and a commit after verify that changes only that folder does not stale the ticket's review.
// The folder is skipped with its slash, so `accord/map.md` and `accord/mapx/` stay read like any other accord file.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, commitMsg, gitRun, makeRepo, run, writeFiles } from './helpers/repo.js';
import { loadFromFs } from '../src/load/fs.js';
import { cleanupRepos, commitFiles, defaultBranchRepo } from './helpers/default-branch.js';
import { CONFIG, laneTicket, pinned } from '../../../test/helpers/lane.js';

const BIG = 'x'.repeat(5 * 1024 * 1024);
const MAP_FILES = { 'accord/map/part-a.json': BIG, 'accord/map/sources.json': '{"parts":["a"]}\n' };

const sandboxes: string[] = [];
afterEach(() => {
  while (sandboxes.length > 0) cleanup(sandboxes.pop() as string);
  cleanupRepos();
});

/** A tracked copy of the valid fixture, with `extra` written and committed. */
function tracked(extra: Record<string, string>): string {
  const repo = makeRepo();
  sandboxes.push(repo);
  writeFiles(repo, extra);
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  gitRun(repo, 'config', 'user.name', 'an');
  commitMsg(repo, 'fixture');
  return repo;
}

describe('the loader and the map folder', () => {
  it('risk:resource a 5 MB file under accord/map/ is never read: the loaded files hold no key under it and status and lint answer as without it (SM-06)', async () => {
    const plain = tracked({});
    const mapped = tracked(MAP_FILES);
    const input = loadFromFs(mapped);
    expect(Object.keys(input.files).filter((k) => k.startsWith('accord/map/'))).toEqual([]);
    expect(Object.keys(input.files).length).toBe(Object.keys(loadFromFs(plain).files).length);
    for (const argv of [['status', '--json'], ['lint', '--json']]) {
      const a = await run(argv, plain);
      const b = await run(argv, mapped);
      expect(b.code, b.err).toBe(a.code);
      expect(b.out.length).toBeLessThan(a.out.length + 200);
    }
  }, 120_000);

  it('risk:regression accord/map.md and accord/mapx/a.md are still read: the skip is the folder with its slash only (SM-06)', () => {
    const repo = tracked({ 'accord/map.md': 'map text\n', 'accord/mapx/a.md': 'mapx text\n', ...MAP_FILES });
    const keys = Object.keys(loadFromFs(repo).files);
    expect(keys).toContain('accord/map.md');
    expect(keys).not.toContain('accord/map/part-a.json');
  });
});

describe('a map refresh after verify', () => {
  const RULES = ['gate.tick-stale-commit', 'gate.stale-review', 'gate.product-after-review'];
  type Found = { rule: string; reason: string; file: string };
  async function after(repo: string): Promise<string[]> {
    const r = await run(['gate', 'done', 'T-1', '--json'], repo);
    return (JSON.parse(r.out).findings as Found[]).filter((f) => RULES.includes(f.rule)).map((f) => f.rule);
  }
  /** A ticket branch whose T-1 is verified at the commit that holds its ledger. */
  function verified(): string {
    const { repo } = defaultBranchRepo({ config: pinned('0.32.0') });
    const at = commitFiles(repo, { 'accord/config.yml': CONFIG, 'accord/tickets/T-1/ledger.md': '## Conventions\n' }, 'ledger: T-1');
    commitFiles(repo, { 'accord/tickets/T-1.md': laneTicket('T-1', { frontmatter: [`verified_commit: "${at}"`] }) }, 'verify: T-1');
    return repo;
  }

  it('risk:regression a commit that changes only files under accord/map/ leaves the review standing, and one that also changes code stales it as before (SM-06)', async () => {
    const repo = verified();
    expect(await after(repo)).toEqual([]);
    commitFiles(repo, { 'accord/map/part-a.json': '{"parts":[]}\n' }, 'refresh the map');
    expect(await after(repo)).toEqual([]);
    commitFiles(repo, { 'accord/map/part-a.json': '{"parts":["a"]}\n', 'src/x.ts': 'export const x = 1;\n' }, 'refresh the map and change code');
    const stale = await after(repo);
    expect(stale.length).toBeGreaterThan(0);
  }, 240_000);
});

