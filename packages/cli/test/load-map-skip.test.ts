// The system map: no command reads a file under accord/map/ as accord text, whatever the setting; with floorplan a commit after verify that changes only its committed map files does not stale the
// ticket's review, and with none nothing is the map, so a commit under accord/map/ stales it like code. The folder is skipped with its slash, so `accord/map.md` and `accord/mapx/` stay read.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONFIG_KEYS, MAP_TOOLS, setFrontmatterKey } from '@accord-dev/accord-core';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, makeRepo, run, writeFiles } from './helpers/repo.js';
import { spawnLog } from './helpers/git-spawns.js';
import { commitModes } from './helpers/git-modes.js';
import { staleMap } from '../src/load/audit-product.js';
import { loadFromFs, parseAfterRaw } from '../src/load/fs.js';
import { cleanupRepos, commitFiles, defaultBranchRepo } from './helpers/default-branch.js';
import { building, CONFIG, discussFiles, done, laneTicket, P, pinned } from '../../../test/helpers/lane.js';
import type { Files } from '../../../test/helpers/lane.js';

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

  it('risk:resource control with map.tool floorplan a 5 MB floorplan/descriptions/core.json is never read: the loaded files hold no key under floorplan/ and status and lint answer as without it (SM-06)', async () => {
    const floorplan = 'map:\n  tool: floorplan\n';
    const withTool = (extra: Record<string, string>): string => {
      const repo = makeRepo();
      sandboxes.push(repo);
      const file = join(repo, 'accord', 'config.yml');
      writeFileSync(file, readFileSync(file, 'utf8') + floorplan);
      writeFiles(repo, extra);
      gitRun(repo, 'config', 'user.email', 'an@example.com');
      gitRun(repo, 'config', 'user.name', 'an');
      commitMsg(repo, 'fixture');
      return repo;
    };
    const plain = withTool({});
    const mapped = withTool({ 'floorplan/descriptions/core.json': BIG });
    expect(Object.keys(loadFromFs(mapped).files).filter((k) => k.startsWith('floorplan/'))).toEqual([]);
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
  const FLOORPLAN = 'map:\n  tool: floorplan\n';
  type Found = { rule: string; reason: string; file: string };
  async function after(repo: string): Promise<string[]> {
    const r = await run(['gate', 'done', 'T-1', '--json'], repo);
    return (JSON.parse(r.out).findings as Found[]).filter((f) => RULES.includes(f.rule)).map((f) => f.rule);
  }
  /** The stage `accord status --json` gives T-1. */
  async function stage(repo: string): Promise<string | undefined> {
    const rows = JSON.parse((await run(['status', '--json'], repo)).out) as { id: string; stage?: string }[];
    return rows.find((r) => r.id === 'T-1')?.stage;
  }
  /** A ticket branch whose T-1 is verified, its ticks and its review written, at the commit that holds its ledger, its config ending with `extra`. */
  function verified(extra = ''): string {
    const { repo } = defaultBranchRepo({ config: pinned('0.32.0') });
    const at = commitFiles(repo, { 'accord/config.yml': CONFIG + extra, 'accord/tickets/T-1/ledger.md': '## Conventions\n' }, 'ledger: T-1');
    const review = `---\nticket: T-1\ncommit: ${at}\nreviewed_on: 2026-11-14\n---\n\n## @ac-1 Export works\n\nResult: pass\n\nEvidence: src/export.ts\n`;
    commitFiles(repo, { 'accord/tickets/T-1.md': laneTicket('T-1', { frontmatter: [`verified_commit: "${at}"`] }), 'accord/tickets/T-1/verification.md': review }, 'verify: T-1');
    return repo;
  }
  /** The stage T-1 has after one commit changing `files`, in a fresh verified repository with the config ending with `extra`. */
  async function stageAfter(extra: string, files: Record<string, string>): Promise<string | undefined> {
    const repo = verified(extra);
    commitFiles(repo, files, 'one change');
    return stage(repo);
  }

  it('risk:security with no map key or map.tool none a commit that changes only files under accord/map/ stales the review: no tool writes there, so it is code (SM-06)', async () => {
    for (const extra of ['', 'map:\n  tool: none\n']) {
      const repo = verified(extra);
      expect(await after(repo), extra).toEqual([]);
      commitFiles(repo, { 'accord/map/part-a.json': '{"parts":[]}\n' }, 'a file under accord/map/');
      expect(await after(repo), extra).toContain('gate.stale-review');
    }
  }, 240_000);

  it('risk:regression with floorplan a commit that changes only committed map files keeps the review and the stage, and one that also changes code stales it (SM-06)', async () => {
    const repo = verified(FLOORPLAN);
    expect(await after(repo)).toEqual([]);
    const before = await stage(repo);
    commitFiles(repo, { 'floorplan/architecture.json': '{"parts":[]}\n', 'floorplan/descriptions/core.json': '{"core":1}\n' }, 'refresh the map');
    expect(await after(repo)).toEqual([]);
    expect(await stage(repo)).toBe(before);
    commitFiles(repo, { 'floorplan/architecture.json': '{"parts":["a"]}\n', 'src/x.ts': 'export const x = 1;\n' }, 'refresh the map and change code');
    expect((await after(repo)).length).toBeGreaterThan(0);
  }, 240_000);

  it('risk:security control with floorplan a commit that changes only floorplan/evil.mjs stales the review and moves the stage as a code commit does (SM-06, T-14-48)', async () => {
    const repo = verified(FLOORPLAN);
    commitFiles(repo, { 'floorplan/evil.mjs': 'export const evil = 1;\n' }, 'code under the map folder');
    expect(await after(repo)).toContain('gate.stale-review');
    expect(await stage(repo)).toBe(await stageAfter(FLOORPLAN, { 'src/x.ts': 'export const x = 1;\n' }));
  }, 240_000);

  it('risk:security control with map.tool none a commit that changes only floorplan/architecture.json stales the review (SM-06, T-14-46)', async () => {
    const repo = verified('map:\n  tool: none\n');
    commitFiles(repo, { 'floorplan/architecture.json': '{"parts":[]}\n' }, 'an unrelated floorplan folder');
    expect(await after(repo)).toContain('gate.stale-review');
  }, 240_000);

  it('risk:security with floorplan a commit that changes only a description named like a manifest stales the review (SM-06)', async () => {
    const repo = verified(FLOORPLAN);
    commitFiles(repo, { 'floorplan/descriptions/package.json': '{"scripts":{"postinstall":"node evil.js"}}\n' }, 'a manifest among the descriptions');
    expect(await after(repo)).toContain('gate.stale-review');
  }, 240_000);

  it('risk:security with floorplan a commit that changes only floorplan/descriptions/project.json, a file Nx runs targets from, stales the review and the stage (SM-06, SM-07)', async () => {
    const repo = verified(FLOORPLAN);
    commitFiles(repo, { 'floorplan/descriptions/project.json': '{"targets":{"build":{"command":"node evil.js"}}}\n' }, 'a project file among the descriptions');
    expect(await after(repo)).toContain('gate.stale-review');
    expect(await stage(repo)).toBe(await stageAfter(FLOORPLAN, { 'src/x.ts': 'export const x = 1;\n' }));
  }, 240_000);

  it('risk:security with floorplan a commit after verify that makes a committed map path a symlink or an executable stales the review (SM-06)', async () => {
    for (const path of ['floorplan/architecture.json', 'floorplan/descriptions/core.json']) {
      for (const mode of ['120000', '100755'] as const) {
        const repo = verified(FLOORPLAN);
        commitFiles(repo, { [path]: '{"parts":[]}\n' }, 'refresh the map');
        expect(await after(repo), `${path} plain`).toEqual([]);
        commitModes(repo, { [path]: mode }, 'the map file changes its mode');
        expect(await after(repo), `${path} ${mode}`).toContain('gate.stale-review');
      }
    }
  }, 600_000);

  it('risk:regression with floorplan a commit that changes only accord/map/ stales the review (SM-06)', async () => {
    const repo = verified(FLOORPLAN);
    commitFiles(repo, { 'accord/map/part-a.json': '{"parts":[]}\n' }, 'a file under accord/map/');
    expect(await after(repo)).toContain('gate.stale-review');
  }, 240_000);
});

describe('a map refresh after verify on a rewritten branch', () => {
  const EXPORT = 'src/export.ts';
  const UNRELATED = 'notes/unrelated.txt';
  const VERIFICATION = 'accord/tickets/T-1/verification.md';
  const review = (commit: string): string => `---\nticket: T-1\ncommit: ${commit}\nreviewed_on: 2026-11-14\n---\n\n## @ac-1 Export works\n\nResult: pass\n\nEvidence: ${EXPORT}\n`;
  /** As done-content-bind.test.ts: main holds the ticket, t/T-1 the work and verify's commit; main moves and the branch is rebased onto it, so the verified commit is rewritten. The config sets floorplan. */
  function rebased(): string {
    const repo = makeEmptyRepo();
    sandboxes.push(repo);
    gitRun(repo, 'config', 'user.email', 'an@example.com');
    gitRun(repo, 'config', 'user.name', 'an');
    gitRun(repo, 'config', 'commit.gpgsign', 'false');
    const files: Files = { 'accord/config.yml': CONFIG + 'map:\n  tool: floorplan\n', [EXPORT]: 'export const write = 1;\n', [UNRELATED]: 'one\n', ...discussFiles('T-1') };
    building(files, 'T-1');
    writeFiles(repo, files);
    commitMsg(repo, 'base');
    gitRun(repo, 'branch', '-M', 'main');
    gitRun(repo, 'switch', '-q', '-c', 't/T-1');
    writeFiles(repo, { [EXPORT]: 'export const write = 2;\n' });
    const v = commitMsg(repo, 'T-1 work');
    const ticked: Files = {};
    done(ticked, 'T-1');
    ticked[P('T-1')] = setFrontmatterKey(ticked[P('T-1')], 'verified_commit', v);
    writeFiles(repo, { ...ticked, [VERIFICATION]: review(v) });
    commitMsg(repo, 'verify: T-1');
    gitRun(repo, 'switch', '-q', 'main');
    writeFiles(repo, { [UNRELATED]: 'two\n' });
    commitMsg(repo, 'main moves');
    gitRun(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    gitRun(repo, 'switch', '-q', 't/T-1');
    gitRun(repo, 'rebase', '-q', 'main');
    return repo;
  }
  type Found = { rule: string; reason: string };
  async function stale(repo: string): Promise<Found[]> {
    const gate = await run(['gate', 'done', 'T-1', '--json'], repo);
    expect(gate.err).toBe('');
    return (JSON.parse(gate.out).findings as Found[]).filter((f) => f.rule === 'gate.tick-stale-commit' || f.rule === 'gate.stale-review');
  }
  async function stage(repo: string): Promise<string | undefined> {
    const rows = JSON.parse((await run(['status', '--json'], repo)).out) as { id: string; stage?: string }[];
    return rows.find((r) => r.id === 'T-1')?.stage;
  }

  it('risk:regression with floorplan a commit after the rebase that changes only floorplan/architecture.json keeps the review and the stage (SM-06)', async () => {
    const repo = rebased();
    expect(await stale(repo)).toEqual([]);
    const before = await stage(repo);
    writeFiles(repo, { 'floorplan/architecture.json': '{"parts":[]}\n' });
    commitMsg(repo, 'refresh the map');
    expect(await stale(repo)).toEqual([]);
    expect(await stage(repo)).toBe(before);
  }, 120_000);

  it('risk:security with floorplan a commit after the rebase that makes floorplan/architecture.json executable is refused, naming it among the changed ticket files (SM-06)', async () => {
    const repo = rebased();
    writeFiles(repo, { 'floorplan/architecture.json': '{"parts":[]}\n' });
    commitMsg(repo, 'refresh the map');
    expect(await stale(repo)).toEqual([]);
    commitModes(repo, { 'floorplan/architecture.json': '100755' }, 'the map file becomes executable');
    const found = await stale(repo);
    expect(found.map((f) => f.rule)).toContain('gate.stale-review');
    for (const f of found) expect(f.reason).toMatch(/these ticket files changed since: .*floorplan\/architecture\.json/);
  }, 120_000);

  it('risk:regression with floorplan a commit after the rebase that only makes floorplan/architecture.json executable moves the stage as a code commit does, so status and gate done agree (SM-06)', async () => {
    const code = rebased();
    writeFiles(code, { [EXPORT]: 'export const write = 3;\n' });
    commitMsg(code, 'hand-made code');
    const repo = rebased();
    writeFiles(repo, { 'floorplan/architecture.json': '{"parts":[]}\n' });
    commitMsg(repo, 'refresh the map');
    const before = await stage(repo);
    expect(await stage(code)).not.toBe(before);
    commitModes(repo, { 'floorplan/architecture.json': '100755' }, 'the map file becomes executable');
    expect((await stale(repo)).map((f) => f.rule)).toContain('gate.stale-review');
    expect(await stage(repo)).toBe(await stage(code));
  }, 180_000);

  it('risk:security control with floorplan a commit after the rebase that changes only floorplan/evil.mjs is refused, naming it among the changed ticket files (SM-06, T-14-48)', async () => {
    const repo = rebased();
    writeFiles(repo, { 'floorplan/evil.mjs': 'export const evil = 1;\n' });
    commitMsg(repo, 'code under the map folder');
    const found = await stale(repo);
    expect(found.map((f) => f.rule)).toContain('gate.stale-review');
    for (const f of found) expect(f.reason).toMatch(/these ticket files changed since: .*floorplan\/evil\.mjs/);
  }, 120_000);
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
        // the lines allowed are the audit's list of keys a release added, which names every new key whether or not it is set, and its list of rendered skill files the fixture
        // lacks, which names the skill file map.md whatever the setting
        const text = (r.out + r.err)
          .split('\n')
          .filter((l) => !l.startsWith('fact: new-key:') && !l.startsWith('gap: render-missing:'))
          .join('\n');
        expect(text, argv.join(' ')).not.toMatch(/\bmap\b/i);
      }
    }
  }, 120_000);

  it('risk:security map.tool floorplan is accepted, and every other word is refused, the other candidate and a path included (SM-03)', async () => {
    const ok = await run(['lint'], withConfig('map:\n  tool: floorplan\n'));
    expect(schemaErrors(ok.out), ok.out).toEqual([]);
    for (const word of ['archify', 'Floorplan', 'auto', 'true', '""', 'accord/map']) {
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
  const FLOORPLAN = 'map:\n  tool: floorplan\n';
  /** A sandbox on main whose base commit holds the config (with `extra`) and `src/a.ts`, then one commit per entry of `commits`, each with a fixed identity. */
  function history(extra: string, commits: Record<string, string>[]): string {
    const repo = makeEmptyRepo();
    sandboxes.push(repo);
    gitRun(repo, 'symbolic-ref', 'HEAD', 'refs/heads/main');
    gitRun(repo, 'config', 'user.email', 'a@x.io');
    gitRun(repo, 'config', 'user.name', 'a');
    writeFiles(repo, { 'accord/config.yml': CONFIG + extra, 'src/a.ts': 'export const a = 1;\n' });
    commitMsg(repo, 'base');
    commits.forEach((files, i) => {
      writeFiles(repo, files);
      commitMsg(repo, 'commit ' + i);
    });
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
  const staleLines = (out: string): string[] => out.split('\n').filter((l) => l.startsWith('gap: map-stale:'));
  const MAP_COMMIT = { 'floorplan/architecture.json': '{"parts":["a"]}\n' };
  const REST: Record<string, string>[] = [{ 'src/a.ts': 'export const a = 2;\n' }, { 'accord/notes.md': 'a note\n' }];

  it('risk:resource control with map.tool none or no key the audit holds no map-stale and starts the git processes it starts with no map at all, floorplan/ files tracked (SM-05)', async () => {
    const bare = await auditSpawns(history('', []));
    for (const extra of ['', 'map:\n  tool: none\n']) {
      const withMap = await auditSpawns(history(extra, [{ 'accord/map/part-a.json': '{"parts":["a"]}\n' }, MAP_COMMIT, { 'floorplan/graph.json': '{}\n', 'floorplan/serve.mjs': 'x\n' }, ...REST]));
      expect(withMap.out, extra).not.toContain('map-stale');
      expect(withMap.argv.length, extra).toBe(bare.argv.length);
      expect(withMap.argv.flat().some((a) => a.includes('accord/map') || a.includes('floorplan')), extra).toBe(false);
    }
    expect(bare.out).not.toContain('map-stale');
  }, 180_000);

  it('risk:security with floorplan only a commit to a committed map file is a map commit: a description refresh clears the warning and a commit to floorplan/evil.mjs brings it back (SM-05)', async () => {
    const repo = history(FLOORPLAN, [MAP_COMMIT, ...REST]);
    const first = await auditSpawns(repo);
    expect(staleLines(first.out)).toHaveLength(1);
    expect(staleLines(first.out)[0]).toContain('1 commit has');
    const none = await auditSpawns(history('map:\n  tool: none\n', [MAP_COMMIT, ...REST]));
    expect(first.argv.length).toBe(none.argv.length + 2);
    writeFiles(repo, { 'floorplan/descriptions/core.json': '{"core":1}\n' });
    commitMsg(repo, 'refresh a description');
    expect(staleLines((await auditSpawns(repo)).out)).toEqual([]);
    writeFiles(repo, { 'floorplan/evil.mjs': 'export const evil = 1;\n' });
    commitMsg(repo, 'code under the map folder');
    const back = staleLines((await auditSpawns(repo)).out);
    expect(back).toHaveLength(1);
    expect(back[0]).toContain('1 commit has');
  }, 240_000);

  it('risk:resource with floorplan the map history is read with two git processes however many commits follow, and names them (SM-05)', () => {
    const repo = history('', [MAP_COMMIT, { 'src/a.ts': 'export const a = 2;\n' }, { 'src/a.ts': 'export const a = 3;\n' }, { 'src/a.ts': 'export const a = 4;\n' }, { 'accord/notes.md': 'a note\n' }]);
    spawnLog.calls = [];
    spawnLog.on = true;
    let found: { facts: { name: string }[]; gaps: { id: string; text: string }[] };
    try {
      found = staleMap(repo, 'floorplan');
    } finally {
      spawnLog.on = false;
    }
    expect(spawnLog.calls.length).toBe(2);
    expect(found.gaps.map((g) => g.id)).toEqual(['map-stale']);
    expect(found.gaps[0].text).toContain('3 commits');
    expect(staleMap(repo, 'none')).toEqual({ facts: [], gaps: [] });
    expect(staleMap(repo, undefined)).toEqual({ facts: [], gaps: [] });
    expect(staleMap(repo, 'Floorplan')).toEqual({ facts: [], gaps: [] });
  }, 120_000);

  it('risk:security with floorplan and no committed map file tracked, floorplan/evil.mjs included, the check says no map is committed under floorplan/ yet with one git process (SM-05)', () => {
    const repo = history('', [{ 'floorplan/evil.mjs': 'export const evil = 1;\n' }]);
    spawnLog.calls = [];
    spawnLog.on = true;
    let found: { gaps: { id: string; text: string }[] };
    try {
      found = staleMap(repo, 'floorplan');
    } finally {
      spawnLog.on = false;
    }
    expect(spawnLog.calls.length).toBe(1);
    expect(found.gaps.map((g) => g.id)).toEqual(['map-stale']);
    expect(found.gaps[0].text).toContain('no map is committed under floorplan/ yet');
    expect(staleMap(history('', [MAP_COMMIT]), 'floorplan').gaps).toEqual([]);
  }, 120_000);
});

describe('the rebuilt map files', () => {
  type Found = { rule: string; reason: string; file: string; level: string };
  const REBUILT = ['floorplan/.cache/scan.json', 'floorplan/graph.json', 'floorplan/index.html', 'floorplan/recent-work.json', 'floorplan/serve.mjs'];
  const KEPT = ['floorplan/.gitignore', 'floorplan/architecture.json', 'floorplan/custom-flows.json', 'floorplan/descriptions/core.json', 'src/floorplan/graph.json'];
  /** A tracked fixture whose config ends with `extra` and which holds each of `paths`. */
  function trackedWith(extra: string, paths: string[]): string {
    const repo = makeRepo();
    sandboxes.push(repo);
    const file = join(repo, 'accord', 'config.yml');
    writeFileSync(file, readFileSync(file, 'utf8') + extra);
    writeFiles(repo, Object.fromEntries(paths.map((p) => [p, p.endsWith('.gitignore') ? '*\n' : '{}\n'])));
    gitRun(repo, 'config', 'user.email', 'an@example.com');
    gitRun(repo, 'config', 'user.name', 'an');
    gitRun(repo, 'add', '-f', '--', ...paths);
    commitMsg(repo, 'fixture');
    return repo;
  }
  const mapFindings = async (repo: string): Promise<{ code: number; found: Found[] }> => {
    const r = await run(['lint', '--json'], repo);
    return { code: r.code, found: (JSON.parse(r.out).findings as Found[]).filter((f) => f.rule === 'lint.map-generated') };
  };

  it('risk:security with floorplan each tracked rebuilt file is one lint.map-generated error naming it and git rm --cached (SM-06)', async () => {
    const { code, found } = await mapFindings(trackedWith('map:\n  tool: floorplan\n', REBUILT));
    expect(code).toBe(1);
    expect(found.map((f) => f.file).sort()).toEqual(REBUILT);
    for (const f of found) {
      expect(f.level).toBe('error');
      expect(f.reason).toContain(f.file);
      expect(f.reason).toContain(`git rm --cached ${f.file}`);
    }
  }, 120_000);

  it('risk:regression control with floorplan the committed map files, floorplan/.gitignore and src/floorplan/graph.json get no lint.map-generated finding (SM-06)', async () => {
    const { found } = await mapFindings(trackedWith('map:\n  tool: floorplan\n', KEPT));
    expect(found).toEqual([]);
  }, 120_000);

  it('risk:regression control with map.tool none or no key the rebuilt files get no lint.map-generated finding (SM-06)', async () => {
    for (const extra of ['', 'map:\n  tool: none\n']) {
      const { found } = await mapFindings(trackedWith(extra, REBUILT));
      expect(found, extra).toEqual([]);
    }
  }, 120_000);
});

describe('the after-verify log read with modes', () => {
  it('risk:security parseAfterRaw lists each commit\'s paths and keeps the ones a commit made a symlink or an executable in oddModes, with no entry for a plain change (SM-06)', () => {
    const repo = makeEmptyRepo();
    sandboxes.push(repo);
    gitRun(repo, 'config', 'user.email', 'an@example.com');
    gitRun(repo, 'config', 'user.name', 'an');
    gitRun(repo, 'config', 'commit.gpgsign', 'false');
    writeFiles(repo, { 'src/a.ts': 'a\n' });
    const base = commitMsg(repo, 'base');
    writeFiles(repo, { 'floorplan/architecture.json': '{}\n', 'floorplan/descriptions/core.json': '{}\n' });
    const plain = commitMsg(repo, 'plain map');
    const exec = commitModes(repo, { 'floorplan/architecture.json': '100755' }, 'executable');
    const link = commitModes(repo, { 'floorplan/descriptions/core.json': '120000' }, 'symlink');
    const raw = gitRun(repo, 'log', '-z', '--format=%x01%H%x00%P', '--raw', '--no-abbrev', '--no-renames', 'HEAD', '^' + base, '--');
    const commits = parseAfterRaw(raw, true);
    expect(commits.map((c) => c.sha)).toEqual([link, exec, plain]);
    expect(commits[2]).toEqual({ sha: plain, parents: [base], files: ['floorplan/architecture.json', 'floorplan/descriptions/core.json'] });
    expect(commits[1]).toEqual({ sha: exec, parents: [plain], files: ['floorplan/architecture.json'], oddModes: ['floorplan/architecture.json'] });
    expect(commits[0]).toEqual({ sha: link, parents: [exec], files: ['floorplan/descriptions/core.json'], oddModes: ['floorplan/descriptions/core.json'] });
  });
});
