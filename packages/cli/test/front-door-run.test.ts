// The setup plugin's own launcher, spawned for real: it starts `accord init` at its baked version from a cache that holds the workspace CLI,
// refuses outside a git repository, and refuses a first word that is not a version. No npm is reached, since the version is cached.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it } from 'vitest';
import { RUNNING } from '../../../test/helpers/lane.js';
import { cleanup } from './helpers/repo.js';

const cliDir = fileURLToPath(new URL('../', import.meta.url));
const launcher = fileURLToPath(new URL('../../../plugins/accord-setup/bin/accord.mjs', import.meta.url));
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) cleanup(d);
});

/** A fresh working folder and a cache base under the temp folder; the base holds the workspace CLI at the running version when `cached`. */
function sandbox(cached: boolean): { cwd: string; base: string } {
  const cwd = mkdtempSync(join(tmpdir(), 'accord-front-door-'));
  const base = mkdtempSync(join(tmpdir(), 'accord-front-door-cache-'));
  dirs.push(cwd, base);
  if (cached) {
    const slot = join(base, 'accord', 'versions', RUNNING, 'node_modules', '@accord-dev');
    mkdirSync(slot, { recursive: true });
    symlinkSync(cliDir, join(slot, 'accord'), 'junction');
    expect(existsSync(join(slot, 'accord', 'dist', 'cli.js')), 'run npm run build first').toBe(true);
  }
  return { cwd, base };
}

const spawn = (cwd: string, base: string, args: string[]) =>
  spawnSync(process.execPath, [launcher, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, LOCALAPPDATA: base, XDG_CACHE_HOME: base },
  });

it('risk:regression the plugin launcher runs init outside a git repository as a refusal that writes nothing (D-12)', () => {
  const { cwd, base } = sandbox(true);
  const out = spawn(cwd, base, [RUNNING, 'init']);
  expect(out.status).toBe(2);
  expect(out.stderr).toContain('not a git repository');
  expect(readdirSync(cwd)).toEqual([]);
}, 120_000);

it('risk:regression the plugin launcher runs init at its version in a fresh git repository with no commit and no origin (D-12)', () => {
  const { cwd, base } = sandbox(true);
  execFileSync('git', ['init', '-q'], { cwd });
  const out = spawn(cwd, base, [RUNNING, 'init']);
  expect(out.status, out.stderr).toBe(0);
  expect(readFileSync(join(cwd, 'accord', 'config.yml'), 'utf8')).toContain(`accord: "${RUNNING}"`);
  expect(existsSync(join(cwd, '.claude', 'skills', 'accord-onboard', 'SKILL.md'))).toBe(true);
}, 120_000);

it('risk:security the plugin launcher refuses a first word that is not a version and starts no npm (D-12)', () => {
  const { cwd, base } = sandbox(false);
  const out = spawn(cwd, base, ['1.0', 'init']);
  expect(out.status).toBe(2);
  expect(out.stderr).toContain('is not a version');
  expect(existsSync(join(base, 'accord', 'versions'))).toBe(false);
  expect(readdirSync(cwd)).toEqual([]);
}, 120_000);
