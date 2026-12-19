// GitHub #549: a repository whose `repos:` declares a sibling that is a web project, with no `ui.screenshots` set, gets one hint that the screens of some tickets may live there and that one
// screenshot command should serve them. `accord init`, `accord config areas` and `accord audit` print it from one detector. Every case uses real git in sandboxes (the helpers/repos.ts pair of
// clones), with no network.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { CONFIG, LANE_BODY, laneTicket } from '../../../test/helpers/lane.js';
import { gitDirsOf } from '../src/load/gitdir.js';
import { siblingUiSuggestion } from '../src/load/detect.js';
import { run } from './helpers/repo.js';
import { REPOS_CONFIG, reposCopy, useRepoSandboxes } from './helpers/repos.js';
import type { Repos } from './helpers/repos.js';

// Every process accord starts through node:child_process is logged by its command, so a case can say that none was npm or npx. The real function still runs.
const spawned = vi.hoisted(() => [] as string[]);
vi.mock('node:child_process', async (orig) => {
  const actual = await orig<typeof import('node:child_process')>();
  const logged =
    <F extends (...a: never[]) => unknown>(fn: F) =>
    (...args: Parameters<F>): ReturnType<F> => {
      const rest: unknown = args[1];
      spawned.push([String(args[0]), ...(Array.isArray(rest) ? rest.map(String) : [])].join(' '));
      return fn(...args) as ReturnType<F>;
    };
  return { ...actual, execFileSync: logged(actual.execFileSync), execSync: logged(actual.execSync), spawnSync: logged(actual.spawnSync), spawn: logged(actual.spawn), execFile: logged(actual.execFile), exec: logged(actual.exec) };
});

useRepoSandboxes();

const SUGGEST = 'suggestion: ui: ';
const lines = (out: string, prefix: string): string[] => out.split('\n').filter((l) => l.startsWith(prefix));
const pkgOf = (deps: Record<string, string>): Record<string, unknown> => ({ name: 'fixture', dependencies: deps });

/** A copy of the pair whose main checkout declares `tools` with `config`, and whose tools clone tracks `pkg` as its package.json at its default tip (committed and pushed to its remote). */
function pair(pkg: Record<string, unknown> | undefined, config: string = REPOS_CONFIG): Repos {
  const r = reposCopy();
  writeFileSync(join(r.svc, 'accord', 'config.yml'), config);
  if (pkg !== undefined) {
    writeFileSync(join(r.tools, 'package.json'), JSON.stringify(pkg) + '\n');
    r.git(r.tools, 'add', '-A');
    r.git(r.tools, 'commit', '-q', '-m', 'web package');
    r.git(r.tools, 'push', '-q', 'origin', 'main');
  }
  return r;
}

// the tracer: a backend repository whose declared sibling is a React project
it('risk:regression init in a repository whose declared sibling lists react prints one ui suggestion naming ui_repo and the manual tier (GitHub #549, UIX-03)', async () => {
  const r = pair(pkgOf({ react: '19.0.0' }));
  const { code, out, err } = await run(['init'], r.svc);
  expect([code, err]).toEqual([0, '']);
  const hint = lines(out, SUGGEST);
  expect(hint).toHaveLength(1);
  expect(hint[0]).toMatch(/\(evidence: tools package\.json lists react\)$/);
  for (const word of ['ui.screenshots', 'ui_repo: tools', "a person's screenshots (tier manual)", "the owner's check"]) expect(hint[0], `the hint says ${word}`).toContain(word);
});

it('risk:regression a sibling whose package.json lists only lodash gives no ui suggestion (GitHub #549, UIX-03)', async () => {
  const r = pair(pkgOf({ lodash: '4.0.0' }));
  const { code, out } = await run(['init'], r.svc);
  expect(code).toBe(0);
  expect(lines(out, SUGGEST)).toEqual([]);
});

// ---- config areas, audit, every negative case, the no-write proof ----

interface Area {
  keys: { key: string; suggestions?: { text: string; evidence: string }[]; proposals?: { key: string; value: unknown; evidence: string }[] }[];
}
const SIBLING_EVIDENCE = /^\(evidence: [a-z][a-z0-9-]+ package\.json lists /;
const hasSibling = (line: string): boolean => /\(evidence: [a-z][a-z0-9-]+ package\.json lists [^)]*\)$/.test(line);

/** The ui key of `accord config areas integrations --json`. */
async function uiKey(r: Repos): Promise<Area['keys'][number] | undefined> {
  const out = await run(['config', 'areas', 'integrations', '--json'], r.svc);
  expect([out.code, out.err]).toEqual([0, '']);
  return (JSON.parse(out.out) as { areas: Area[] }).areas.flatMap((a) => a.keys).find((k) => k.key === 'ui');
}

/** What each of the three commands says about the sibling: the init suggestion lines, the config areas suggestions and the audit gap lines that carry it. */
async function surfaces(r: Repos): Promise<{ init: string[]; areas: string[]; audit: string[]; gaps: number }> {
  const init = await run(['init'], r.svc);
  expect([init.code, init.err]).toEqual([0, '']);
  const key = await uiKey(r);
  const audit = await run(['audit'], r.svc);
  expect(audit.code, audit.out + audit.err).toBe(0);
  const auditLines = audit.out.split('\n').filter((l) => l !== '');
  return {
    init: lines(init.out, 'suggestion:').filter(hasSibling),
    areas: (key?.suggestions ?? []).filter((s) => SIBLING_EVIDENCE.test('(evidence: ' + s.evidence)).map((s) => s.text),
    audit: auditLines.filter((l) => l.startsWith('gap: ui-screenshots-sibling:')),
    gaps: Number((auditLines.at(-1) ?? '').replace('gaps: ', '')),
  };
}

const NONE = { init: [], areas: [], audit: [] };
const silent = (s: Awaited<ReturnType<typeof surfaces>>): unknown => ({ init: s.init, areas: s.areas, audit: s.audit });

/** A tracked package.json in the main checkout, committed, since this repository's own names are read from tracked files only. */
function ownPackage(r: Repos, deps: Record<string, string>, kind: 'dependencies' | 'devDependencies' = 'devDependencies'): void {
  writeFileSync(join(r.svc, 'package.json'), JSON.stringify({ name: 'own', [kind]: deps }) + '\n');
  r.git(r.svc, 'add', '-A');
  r.git(r.svc, 'commit', '-q', '-m', 'own package');
}

it('risk:regression config areas integrations --json lists, under key ui, exactly one suggestion with the sibling evidence (GitHub #549, UIX-03)', async () => {
  const r = pair(pkgOf({ react: '19.0.0' }));
  const key = await uiKey(r);
  expect(key?.suggestions).toHaveLength(1);
  expect(key?.suggestions?.[0].evidence).toBe('tools package.json lists react');
  expect(key?.suggestions?.[0].text).toContain('ui_repo: tools');
  const init = lines((await run(['init'], r.svc)).out, SUGGEST);
  expect(init, 'init and config areas print the same line').toEqual([`${SUGGEST}${key?.suggestions?.[0].text}  (evidence: ${key?.suggestions?.[0].evidence})`]);
});

it('risk:regression audit prints one ui-screenshots-sibling gap with a fix, and the gap count is one more than where the sibling lists only lodash (GitHub #549, UIX-03)', async () => {
  const plain = await surfaces(pair(pkgOf({ lodash: '4.0.0' })));
  expect(plain.audit).toEqual([]);
  const hit = await surfaces(pair(pkgOf({ react: '19.0.0' })));
  expect(hit.audit).toHaveLength(1);
  for (const word of ['gap: ui-screenshots-sibling: ', 'tools', 'ui.screenshots', 'accord config set ui.screenshots', ' - fix: ']) expect(hit.audit[0], `the gap says ${word}`).toContain(word);
  expect(hit.gaps).toBe(plain.gaps + 1);
});

it('risk:regression no hint when the sibling is not cloned, this repository lists react, ui.screenshots is set or repos is absent (GitHub #549, UIX-03)', async () => {
  const away = pair(pkgOf({ react: '19.0.0' }));
  rmSync(away.tools, { recursive: true, force: true });
  expect(silent(await surfaces(away)), 'the tools clone is not on this machine').toEqual(NONE);

  const own = pair(pkgOf({ react: '19.0.0' }));
  ownPackage(own, { react: '19.0.0' }, 'dependencies');
  expect(silent(await surfaces(own)), 'this repository lists a web marker').toEqual(NONE);

  const set = pair(pkgOf({ react: '19.0.0' }), REPOS_CONFIG + 'ui:\n  screenshots: node -e "process.exit(0)"\n');
  expect(silent(await surfaces(set)), 'ui.screenshots is set').toEqual(NONE);

  const none = pair(pkgOf({ react: '19.0.0' }), CONFIG);
  expect(silent(await surfaces(none)), 'no repos key').toEqual(NONE);
});

it('risk:regression a desktop repository gets its own suggestions and then the sibling line last, and audit prints the gap (GitHub #549, UIX-03)', async () => {
  const r = pair(pkgOf({ react: '19.0.0' }));
  ownPackage(r, { electron: '33.0.0' });
  const init = await run(['init'], r.svc);
  const all = lines(init.out, SUGGEST);
  expect(all.length, 'the desktop line, the manual fallback and the sibling line').toBe(3);
  expect(all[0]).toContain('agent-desktop');
  expect(all[1]).toContain('with no command that takes screenshots here');
  expect(all[2]).toMatch(/\(evidence: tools package\.json lists react\)$/);
  expect(all.filter(hasSibling), 'the sibling line is the last one and the only one').toEqual([all[2]]);
  expect((await surfaces(r)).audit).toHaveLength(1);
});

it('risk:regression a repository with a browser test tool gets its proposal and then one sibling line that reads right beside it (GitHub #549, UIX-03)', async () => {
  const r = pair(pkgOf({ react: '19.0.0' }));
  ownPackage(r, { '@playwright/test': '1.50.0' });
  const init = await run(['init'], r.svc);
  const rows = init.out.split('\n');
  const proposal = rows.findIndex((l) => l.startsWith('proposal: ui.screenshots = '));
  const hint = rows.findIndex((l) => l.startsWith(SUGGEST));
  expect(proposal, 'the proposal is printed').toBeGreaterThan(-1);
  expect(hint, 'the one suggestion comes after it').toBeGreaterThan(proposal);
  expect(lines(init.out, SUGGEST)).toHaveLength(1);
  expect(rows[hint]).toContain("takes that screen's screenshots too");
  expect(rows[hint]).toContain('ui_repo: tools');
  expect(rows[hint]).not.toContain('is not set');
  const key = await uiKey(r);
  expect(key?.proposals?.map((p) => p.key)).toEqual(['ui.screenshots']);
  expect(key?.suggestions).toHaveLength(1);
  expect((await surfaces(r)).audit).toHaveLength(1);
});

it('risk:regression with two declared repositories one line names the first that qualifies by sorted name (GitHub #549, UIX-03)', async () => {
  const config = REPOS_CONFIG + ['  api:', '    remote: https://github.com/acme/api.git', ''].join('\n');
  const r = pair(pkgOf({ react: '19.0.0' }), config);
  const only = await surfaces(r);
  expect(only.init, 'api has no clone here, so tools is named').toHaveLength(1);
  expect(only.init[0]).toContain('ui_repo: tools');
  // a second clone of the same remote, set to the declared URL of `api`, so both repositories qualify
  r.git(r.parent, 'clone', '-q', r.toolsRemote, 'api');
  r.git(join(r.parent, 'api'), 'remote', 'set-url', 'origin', 'https://github.com/acme/api.git');
  const both = await surfaces(r);
  expect(both.init).toHaveLength(1);
  expect(both.init[0]).toContain('ui_repo: api');
  expect(both.init[0]).not.toContain('tools');
  expect(both.audit).toHaveLength(1);
});

it('risk:security init, config areas and audit write nothing and start no npm or npx process (GitHub #549, UIX-03)', async () => {
  const r = pair(pkgOf({ react: '19.0.0' }));
  const store = join((gitDirsOf(r.svc) as NonNullable<ReturnType<typeof gitDirsOf>>).commonDir, 'accord', 'repos');
  const refs = r.git(r.tools, 'for-each-ref');
  const config = readFileSync(join(r.svc, 'accord', 'config.yml'));
  spawned.length = 0;
  const s = await surfaces(r);
  expect([s.init.length, s.areas.length, s.audit.length], 'the hint is live in all three').toEqual([1, 1, 1]);
  expect(existsSync(store), 'no repos store entry').toBe(false);
  expect(r.git(r.tools, 'status', '--porcelain')).toBe('');
  expect(r.git(r.tools, 'for-each-ref')).toBe(refs);
  expect(readFileSync(join(r.svc, 'accord', 'config.yml')).equals(config)).toBe(true);
  const commands = spawned.map((c) => basename(c.split(' ')[0]).toLowerCase().replace(/\.(cmd|exe|bat|ps1)$/, ''));
  expect(commands, 'the command log is live: git ran').toContain('git');
  expect(commands.filter((c) => ['npm', 'npx', 'pnpm', 'yarn', 'bun'].includes(c))).toEqual([]);
});

it('risk:security with no repos key the detector starts no process at all (GitHub #549, UIX-03)', () => {
  const r = reposCopy();
  spawned.length = 0;
  expect(siblingUiSuggestion(r.svc, undefined)).toBeUndefined();
  expect(siblingUiSuggestion(r.svc, {})).toBeUndefined();
  expect(siblingUiSuggestion(r.svc, { ui: {} })).toBeUndefined();
  expect(spawned).toEqual([]);
});

it('risk:security a sibling package.json of 2 MiB or one that is not JSON gives no hint and no error (GitHub #549, UIX-03)', async () => {
  const huge = pair({ dependencies: { react: '19.0.0' }, pad: 'x'.repeat(2 * 1024 * 1024) });
  expect(silent(await surfaces(huge)), 'a blob over the read cap').toEqual(NONE);
  const r = reposCopy();
  writeFileSync(join(r.svc, 'accord', 'config.yml'), REPOS_CONFIG);
  writeFileSync(join(r.tools, 'package.json'), '{ "dependencies": { "react": ');
  r.git(r.tools, 'add', '-A');
  r.git(r.tools, 'commit', '-q', '-m', 'broken package');
  r.git(r.tools, 'push', '-q', 'origin', 'main');
  expect(silent(await surfaces(r)), 'text that is not JSON').toEqual(NONE);
});

it('risk:regression only the committed blob at the default ref is read: a working tree or unpushed dependency gives no hint until it is pushed (GitHub #549, UIX-03)', async () => {
  const r = pair(undefined);
  r.git(r.tools, 'rev-parse', '--verify', 'refs/remotes/origin/main'); // the clone has an origin ref, so the unpushed step below is judged against it
  writeFileSync(join(r.tools, 'package.json'), JSON.stringify(pkgOf({ react: '19.0.0' })) + '\n');
  expect(silent(await surfaces(r)), 'written in the working tree only').toEqual(NONE);
  r.git(r.tools, 'add', '-A');
  r.git(r.tools, 'commit', '-q', '-m', 'web package');
  expect(silent(await surfaces(r)), 'committed in the clone, not pushed').toEqual(NONE);
  r.git(r.tools, 'push', '-q', 'origin', 'main');
  const pushed = await surfaces(r);
  expect([pushed.init.length, pushed.areas.length, pushed.audit.length], 'once pushed the hint appears').toEqual([1, 1, 1]);
});

it('ac-5 the screen warning fix says to drop the test tag and the sibling audit gap does not offer to leave it', async () => {
  const r = pair(pkgOf({ react: '19.0.0' }));
  const body = LANE_BODY.replace(
    /```gherkin[\s\S]*?```/,
    ['```gherkin', 'Feature: Rows', '', '  @ac-1 @test:rows#shows-three', '  Scenario: rows', '    Given rows', '    When it loads', '    Then the list shows three rows', '```'].join('\n'),
  );
  const ticket = join(r.svc, 'accord', 'tickets', 'ST-9.md');
  for (const frontmatter of [[], ['ui_repo: tools']]) {
    writeFileSync(ticket, laneTicket('ST-9', { body, frontmatter }));
    const gate = await run(['gate', 'ready', 'ST-9'], r.svc);
    expect(gate.code, gate.out + gate.err).toBeLessThan(2);
    const hit = (gate.out + gate.err).split('\n').filter((l) => l.includes('gate.screen-unmarked'));
    expect(hit, frontmatter.join(' ') || 'no marker').toHaveLength(1);
    expect(hit[0]).toContain('drop its @test: tag');
  }
  const gap = (await surfaces(r)).audit;
  expect(gap).toHaveLength(1);
  expect(gap[0]).toContain('accord config set ui.screenshots');
  expect(gap[0]).not.toContain('leave it');
});
