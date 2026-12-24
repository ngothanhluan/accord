// An older `accord init` takes nothing back from a repository a newer accord set up: not when its config is there, and not when only the newer hooks are.
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import pkg from '../package.json' with { type: 'json' };
import { cleanup, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

// The newer accord that sets the repository up is this code running under a later version.
const running = vi.hoisted(() => ({ v: undefined as string | undefined }));
vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  const mocked = { ...m.default };
  Object.defineProperty(mocked, 'version', { get: () => running.v ?? m.default.version, enumerable: true });
  return { default: mocked };
});

const NEWER = '999.0.0';
const SETTINGS = '.claude/settings.json';

const repos: string[] = [];
afterEach(() => {
  running.v = undefined;
  while (repos.length > 0) cleanup(repos.pop() as string);
});

function sandbox(): string {
  const repo = makeEmptyRepo();
  repos.push(repo);
  return repo;
}

/** A repository as `accord init` of the newer version leaves it. */
async function setUpByNewer(): Promise<string> {
  const repo = sandbox();
  running.v = NEWER;
  const r = await run(['init'], repo);
  running.v = undefined;
  expect(r.code, r.err).toBe(0);
  expect(readFileSync(join(repo, SETTINGS), 'utf8')).toContain(`"${NEWER}"`);
  return repo;
}

/** Every file of the sandbox outside `.git`, byte for byte. */
function everyFile(repo: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of readdirSync(repo, { recursive: true, withFileTypes: true })) {
    const path = relative(repo, join(e.parentPath, e.name)).split(sep).join('/');
    if (e.isFile() && !path.startsWith('.git/')) out[path] = readFileSync(join(repo, path), 'latin1');
  }
  return out;
}

it('risk:data-loss an older init over a repository a newer accord set up names both versions and changes no byte', async () => {
  const repo = await setUpByNewer();
  const before = everyFile(repo);
  const r = await run(['init'], repo);
  expect(r.code, r.err).toBe(2);
  expect(r.err.trim().split('\n')).toHaveLength(1);
  expect(r.err).toContain(NEWER);
  expect(r.err).toContain(pkg.version);
  expect(everyFile(repo)).toEqual(before);
});

it('risk:data-loss an older init never puts its hooks over newer ones when the config is gone, and writes nothing', async () => {
  const repo = await setUpByNewer();
  rmSync(join(repo, 'accord'), { recursive: true });
  const before = everyFile(repo);
  const r = await run(['init'], repo);
  expect(readFileSync(join(repo, SETTINGS), 'latin1'), 'the newer hooks').toBe(before[SETTINGS]);
  expect(everyFile(repo)).toEqual(before);
  expect(r.code, r.err).toBe(2);
  expect(r.err).toBe(`${SETTINGS} holds accord ${NEWER} hooks, and this is accord ${pkg.version}; nothing was written - run npx --yes ${pkg.name}@${NEWER} init\n`);
  expect(r.out).toBe('');
});

/** A repository set up by the newer version whose config then pins the running one, as a hand edit or a half-resolved merge leaves it. */
async function pinnedBackByHand(): Promise<string> {
  const repo = await setUpByNewer();
  const config = join(repo, 'accord', 'config.yml');
  const text = readFileSync(config, 'utf8');
  expect(text).toContain(NEWER);
  writeFileSync(config, text.replaceAll(NEWER, pkg.version));
  return repo;
}

it('risk:data-loss an older init never puts its hooks over newer ones when the config pins the running version, and says what to change by hand', async () => {
  const repo = await pinnedBackByHand();
  const before = everyFile(repo);
  const r = await run(['init'], repo);
  expect(readFileSync(join(repo, SETTINGS), 'latin1'), 'the newer hooks').toBe(before[SETTINGS]);
  expect(everyFile(repo)).toEqual(before);
  expect(r.code, r.err).toBe(2);
  expect(r.err).toBe(
    `${SETTINGS} holds accord ${NEWER} hooks, and this is accord ${pkg.version}, which accord/config.yml pins; nothing was written - ` +
      `to take the ${pkg.version} hooks, delete the ${NEWER} accord hooks from ${SETTINGS} by hand and run init again; to stay on ${NEWER}, set accord: "${NEWER}" in accord/config.yml\n`,
  );
  expect(r.out).toBe('');

  // what the line says to do for the running version's hooks does it
  writeFileSync(join(repo, SETTINGS), '{}\n');
  const again = await run(['init'], repo);
  expect(again.code, again.err).toBe(0);
  const settings = readFileSync(join(repo, SETTINGS), 'utf8');
  expect(settings).toContain(`"${pkg.version}"`);
  expect(settings).not.toContain(NEWER);
});

it('risk:regression init does not refuse over newer hooks when the config lists no claude runtime, since it writes no hook then', async () => {
  const repo = await pinnedBackByHand();
  const config = join(repo, 'accord', 'config.yml');
  const text = readFileSync(config, 'utf8');
  const without = text.replace(/^runtimes:.*(\r?\n[ \t]+-.*)*/m, 'runtimes: [codex]');
  expect(without).not.toBe(text);
  writeFileSync(config, without);
  const settings = readFileSync(join(repo, SETTINGS), 'latin1');
  const r = await run(['init'], repo);
  expect(r.code, r.err).toBe(0);
  expect(readFileSync(join(repo, SETTINGS), 'latin1')).toBe(settings);
});

it('risk:regression init works as before with no accord file at all and with a settings file that holds only the team hooks', async () => {
  const empty = sandbox();
  const first = await run(['init'], empty);
  expect(first.code, first.err).toBe(0);
  expect(readFileSync(join(empty, SETTINGS), 'utf8')).toContain(`"${pkg.version}"`);

  const team = sandbox();
  const own = { matcher: 'startup', hooks: [{ type: 'command', command: 'node team.js 999.0.0 hook session-start' }] };
  writeFiles(team, { [SETTINGS]: JSON.stringify({ hooks: { SessionStart: [own] } }, null, 2) + '\n' });
  const r = await run(['init'], team);
  expect(r.code, r.err).toBe(0);
  const settings = JSON.parse(readFileSync(join(team, SETTINGS), 'utf8')) as { hooks: { SessionStart: unknown[] } };
  expect(settings.hooks.SessionStart[0]).toEqual(own);
  expect(settings.hooks.SessionStart.length).toBeGreaterThan(1);
});

it('risk:regression older and versionless accord hooks are no reason to refuse', async () => {
  for (const command of [`npx --yes ${pkg.name}@0.0.9 hook session-start`, `npx --yes ${pkg.name} hook session-start`]) {
    const repo = sandbox();
    writeFiles(repo, { [SETTINGS]: JSON.stringify({ hooks: { SessionStart: [{ matcher: 'startup', hooks: [{ type: 'command', command }] }] } }) + '\n' });
    const r = await run(['init'], repo);
    expect(r.code, `${command}: ${r.err}`).toBe(0);
  }
  // a file that is no JSON object keeps the refusal it has today
  const broken = sandbox();
  writeFileSync(join(broken, 'keep.txt'), 'x\n');
  writeFiles(broken, { [SETTINGS]: '[]\n' });
  const r = await run(['init'], broken);
  expect(r.code).toBe(2);
  expect(r.err).toContain('is not a JSON object');
});
