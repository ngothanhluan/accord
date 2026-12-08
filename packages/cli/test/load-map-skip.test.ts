// The system map folder (accord/map/): no command reads a file under it as accord text, and a commit after verify that changes only that folder does not stale the ticket's review.
// The folder is skipped with its slash, so `accord/map.md` and `accord/mapx/` stay read like any other accord file.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONFIG_KEYS, MAP_TOOLS } from '@accord-dev/accord-core';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, makeRepo, run, writeFiles } from './helpers/repo.js';
import { spawnLog } from './helpers/git-spawns.js';
import { staleMap } from '../src/load/audit-product.js';
import { loadFromFs } from '../src/load/fs.js';
import { cleanupRepos, commitFiles, defaultBranchRepo } from './helpers/default-branch.js';
import { CONFIG, laneTicket, pinned } from '../../../test/helpers/lane.js';

vi.mock('node:child_process', async (orig) => (await import('./helpers/git-spawns.js')).wrapChildProcess(await orig<typeof import('node:child_process')>()));

const BIG = 'x'.repeat(5 * 1024 * 1024);
const MAP_FILES = { 'accord/map/part-a.json': BIG, 'accord/map/sources.json': '{"parts":["a"]}\n' };

const sandboxes: string[] = [];
afterEach(() => {
  while (sandboxes.length > 0) cleanup(sandboxes.pop() as string);
  cleanupRepos();
  spawnLog.on = false;
  spawnLog.calls = [];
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


describe('the map.tool setting', () => {
  const schemaPath = fileURLToPath(new URL('../../core/schemas/config.schema.json', import.meta.url));
  /** The fixture repository with `extra` appended to its config. */
  function withConfig(extra: string): string {
    const repo = makeRepo();
    sandboxes.push(repo);
    const file = join(repo, 'accord', 'config.yml');
    writeFileSync(file, readFileSync(file, 'utf8') + extra);
    return repo;
  }
  const schemaErrors = (out: string): string[] => out.split('\n').filter((l) => /^accord\/config\.yml:\d+: error schema\./.test(l));

  it('risk:regression a config with no map key and one with map.tool none are valid, and neither prints a word about a map (SM-03)', async () => {
    for (const extra of ['', 'map:\n  tool: none\n']) {
      const repo = withConfig(extra);
      const lint = await run(['lint'], repo);
      expect(schemaErrors(lint.out), extra).toEqual([]);
      for (const argv of [['status'], ['lint'], ['audit']]) {
        const r = await run(argv, repo);
        // the one line allowed is the audit's list of keys a release added, which names every new key whether or not it is set
        const text = (r.out + r.err).split('\n').filter((l) => !l.startsWith('fact: new-key:')).join('\n');
        expect(text, argv.join(' ')).not.toMatch(/\bmap\b/i);
      }
    }
  }, 120_000);

  it('risk:security every tool name is refused until the owner has chosen one, the two candidates included (SM-03)', async () => {
    for (const word of ['floorplan', 'archify', 'Floorplan', 'auto', 'true', '""']) {
      const lint = await run(['lint'], withConfig(`map:\n  tool: ${word}\n`));
      expect(lint.code, word).toBe(1);
      expect(schemaErrors(lint.out).length, word).toBeGreaterThan(0);
    }
    const stray = await run(['lint'], withConfig('map:\n  folder: elsewhere\n'));
    expect(schemaErrors(stray.out).length).toBeGreaterThan(0);
  }, 180_000);

  it('risk:regression MAP_TOOLS is the enum of map.tool in the schema, map is never required, and the key is listed with its release (SM-03)', () => {
    const schema = JSON.parse(readFileSync(schemaPath, 'utf8')) as { required: string[]; properties: { map: { properties: { tool: { enum: string[] } } } } };
    expect([...MAP_TOOLS]).toEqual(schema.properties.map.properties.tool.enum);
    expect(schema.required).not.toContain('map');
    const key = CONFIG_KEYS.find((k) => k.key === 'map.tool');
    expect(key?.since).toBe('0.32.0');
    expect(key?.default).toContain('no system map');
  });
});

describe('the stale-map check', () => {
  /** A sandbox on main holding the config (with `extra`), one source file and, when `committed`, a map file; every file in its own commit with a fixed identity. */
  function history(extra: string, committed: boolean): string {
    const repo = makeEmptyRepo();
    sandboxes.push(repo);
    gitRun(repo, 'symbolic-ref', 'HEAD', 'refs/heads/main');
    gitRun(repo, 'config', 'user.email', 'a@x.io');
    gitRun(repo, 'config', 'user.name', 'a');
    writeFiles(repo, { 'accord/config.yml': CONFIG + extra, 'src/a.ts': 'export const a = 1;\n' });
    commitMsg(repo, 'base');
    if (committed) {
      writeFiles(repo, { 'accord/map/part-a.json': '{"parts":["a"]}\n' });
      commitMsg(repo, 'map');
    }
    return repo;
  }
  const auditSpawns = async (repo: string): Promise<{ argv: string[][]; out: string }> => {
    spawnLog.calls = [];
    spawnLog.on = true;
    try {
      const r = await run(['audit'], repo);
      expect(r.code, r.out + r.err).toBe(0);
      return { argv: spawnLog.calls.map((c) => [...c]), out: r.out };
    } finally {
      spawnLog.on = false;
    }
  };

  it('risk:resource with map.tool none or no key the audit holds no map-stale and starts the git processes it starts with no map folder at all (SM-05)', async () => {
    const bare = await auditSpawns(history('', false));
    for (const extra of ['', 'map:\n  tool: none\n']) {
      const withMap = await auditSpawns(history(extra, true));
      expect(withMap.out, extra).not.toContain('map-stale');
      expect(withMap.argv.length, extra).toBe(bare.argv.length);
      expect(withMap.argv.flat().some((a) => a.includes('accord/map')), extra).toBe(false);
    }
    expect(bare.out).not.toContain('map-stale');
  }, 180_000);

  it('risk:resource a set tool reads the map history with two git processes however many commits follow, and names them (SM-05)', () => {
    const repo = history('', true);
    for (let i = 0; i < 3; i++) {
      writeFiles(repo, { 'src/a.ts': `export const a = ${i + 2};\n` });
      commitMsg(repo, 'change ' + i);
    }
    writeFiles(repo, { 'accord/notes.md': 'a note\n' });
    commitMsg(repo, 'a record');
    spawnLog.calls = [];
    spawnLog.on = true;
    let found: { facts: { name: string }[]; gaps: { id: string; text: string }[] };
    try {
      found = staleMap(repo, 'a-tool');
    } finally {
      spawnLog.on = false;
    }
    expect(spawnLog.calls.length).toBe(2);
    expect(found.gaps.map((g) => g.id)).toEqual(['map-stale']);
    expect(found.gaps[0].text).toContain('3 commits');
    expect(staleMap(repo, 'none')).toEqual({ facts: [], gaps: [] });
    expect(staleMap(repo, undefined)).toEqual({ facts: [], gaps: [] });
  }, 120_000);

  it('risk:regression a set tool with no map committed says so with one git process, and a repository whose map is as new as its code says nothing (SM-05)', () => {
    const none = history('', false);
    spawnLog.calls = [];
    spawnLog.on = true;
    let found: { gaps: { id: string; text: string }[] };
    try {
      found = staleMap(none, 'a-tool');
    } finally {
      spawnLog.on = false;
    }
    expect(spawnLog.calls.length).toBe(1);
    expect(found.gaps[0].text).toContain('no map is committed under accord/map/ yet');
    expect(staleMap(history('', true), 'a-tool').gaps).toEqual([]);
  }, 120_000);
});
