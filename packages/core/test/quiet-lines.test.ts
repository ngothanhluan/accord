// The launcher runs before any accord package is loaded, so it cannot import. Its text is therefore the source of the
// quiet line, the off line and the test of `hook_mode: quiet`, and the CLI takes the copy `npm run gen` makes of them:
// an edit in the launcher needs no second edit.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { afterAll, expect, it } from 'vitest';
import { OFF_LINE, QUIET_LINE, QUIET_MODE } from '../src/index.js';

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

it('risk:regression the three lines the core package exports are the ones the launcher declares', () => {
  expect(QUIET_LINE).toBe(launcherValue('QUIET_LINE'));
  expect(OFF_LINE).toBe(launcherValue('OFF_LINE'));
  const mode = launcherValue('QUIET_MODE') as RegExp;
  expect({ source: QUIET_MODE?.source, flags: QUIET_MODE?.flags }).toEqual({ source: mode.source, flags: mode.flags });
});

it('risk:regression no CLI source file declares any of the three itself', () => {
  const files = readdirSync(at('packages/cli/src'), { recursive: true, encoding: 'utf8' })
    .map((file) => file.replace(/\\/g, '/'))
    .filter((file) => file.endsWith('.ts'));
  expect(files).toContain('commands/off.ts');
  expect(files.filter((file) => /\b(const|let|var) (QUIET_LINE|OFF_LINE|QUIET_MODE)\b/.test(code(`packages/cli/src/${file}`)))).toEqual([]);
});

it('risk:parsing the exported quiet test and the launcher line judge one table of config texts alike', () => {
  const launcherMode = launcherValue('QUIET_MODE') as RegExp;
  const table: [string, boolean][] = [
    ['hook_mode: quiet\n', true],
    ['hook_mode: "quiet"\n', true],
    ["hook_mode: 'quiet'\n", true],
    ['accord: 1.2.3\r\nhook_mode: quiet\r\nbranch: t/{id}\r\n', true],
    ['hook_mode: quiet # only when asked\n', true],
    ['hook_mode: Quiet\n', false],
    ['hook_mode: quietly\n', false],
    ['team:\n  hook_mode: quiet\n', false],
  ];
  const judged = (mode: RegExp): [string, boolean][] => table.map(([text]) => [text, mode.test(text)]);
  expect(judged(QUIET_MODE)).toEqual(table);
  expect(judged(launcherMode)).toEqual(table);
});

it.each(['QUIET_LINE', 'OFF_LINE', 'QUIET_MODE'])('risk:regression the generator stops when %s is missing or declared twice and writes no module', (name) => {
  const line = declaration(name);
  expect(generate(source)).toMatchObject({ status: 0, wrote: true });
  for (const text of [source.replace(`${line}\n`, ''), source.replace(line, () => `${line}\n${line}`)]) {
    const run = generate(text);
    expect(run).toMatchObject({ status: 1, wrote: false });
    expect(run.err).toContain(name);
  }
});
