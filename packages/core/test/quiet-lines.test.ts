// The launcher runs before any accord package is loaded, so it cannot import. Its text is therefore the source of the
// quiet line, and the CLI takes the copy `npm run gen` makes of it: an edit in the launcher needs no second edit.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { afterAll, expect, it } from 'vitest';
import { QUIET_LINE } from '../src/index.js';

const at = (path: string): string => fileURLToPath(new URL(`../../../${path}`, import.meta.url));
const read = (path: string): string => readFileSync(at(path), 'utf8').replace(/\r\n/g, '\n');
const source = read('packages/core/launcher/accord.mjs');

/** The one line of the launcher source that declares `name`. */
function declaration(name: string): string {
  const found = source.match(new RegExp(`^const ${name} = .*;$`, 'gm')) ?? [];
  expect(found, `declarations of ${name} in the launcher`).toHaveLength(1);
  return found[0] as string;
}
const launcherValue = (name: string): unknown => runInNewContext(`${declaration(name)} ${name};`);

/** A source file without its whole-line comments, so a name in prose is not read as a declaration. */
const code = (path: string): string =>
  read(path)
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line))
    .join('\n');

const folders: string[] = [];
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

/** The generator run over a temporary package folder that holds `launcherText` as its launcher. */
function generate(launcherText: string): { status: number | null; err: string; wrote: boolean } {
  const folder = mkdtempSync(join(tmpdir(), 'accord-lines-'));
  folders.push(folder);
  mkdirSync(join(folder, 'launcher'));
  writeFileSync(join(folder, 'launcher', 'accord.mjs'), launcherText, 'utf8');
  const run = spawnSync(process.execPath, [at('packages/core/scripts/gen-launcher.mjs'), folder], { encoding: 'utf8' });
  return { status: run.status, err: run.stderr, wrote: existsSync(join(folder, 'src', 'generated', 'launcher-lines.ts')) };
}

it('risk:regression the quiet line the core package exports is the one the launcher declares', () => {
  expect(QUIET_LINE).toBe(launcherValue('QUIET_LINE'));
});

it('risk:regression the quiet session start declares no quiet line of its own', () => {
  expect(code('packages/cli/src/commands/hook-early.ts')).not.toMatch(/\b(const|let|var) QUIET_LINE\b/);
});

it('risk:regression the generator stops when the quiet line is missing or declared twice and writes no module', () => {
  const line = declaration('QUIET_LINE');
  expect(generate(source)).toMatchObject({ status: 0, wrote: true });
  for (const text of [source.replace(`${line}\n`, ''), source.replace(line, () => `${line}\n${line}`)]) {
    const run = generate(text);
    expect(run).toMatchObject({ status: 1, wrote: false });
    expect(run.err).toContain('QUIET_LINE');
  }
});
