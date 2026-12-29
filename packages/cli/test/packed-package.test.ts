// The npm package as a user gets it: packed by npm, unpacked in a temporary folder and run from there. Every other test runs the sources or `dist/` in place, where a
// file that `files` of package.json leaves out is still found. npm is started through node, with no shell, and everything this test writes stays under one temporary folder.
import { execFile, execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { changelogEntries, tarEntries } from '@accord-dev/accord-core';
import { afterAll, beforeAll, expect, it } from 'vitest';
import pkg from '../package.json' with { type: 'json' };
import { newer } from '../src/commands/notice.js';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const cliDir = join(root, 'packages', 'cli');
/** A command of this test takes about ten seconds; these leave room for a loaded machine and still end a hang. */
const CHILD_MS = 240_000;
const LIMIT_MS = 300_000;

/** npm's own script, to be run by node: npm itself is a `.cmd` file on Windows, which no process starts without a shell. A missing one fails the test, it never skips it. */
function npmCli(): string {
  const named = process.env.npm_execpath;
  const beside = dirname(process.execPath);
  const tried = [
    ...(named !== undefined && basename(named) === 'npm-cli.js' ? [named] : []),
    // the Windows installer's place, then the one of a posix install: the first that exists is taken
    join(beside, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(beside, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ];
  const found = tried.find((path) => existsSync(path));
  if (found === undefined) throw new Error(`npm-cli.js was not found; tried: ${tried.join(', ')}`);
  return found;
}

/** `path`, and when it is a folder every file and folder below it. */
const withBelow = (path: string): string[] => (statSync(path).isDirectory() ? [path, ...readdirSync(path).flatMap((name) => withBelow(join(path, name)))] : [path]);

/** npm packs whatever `dist/cli.js` holds, and the tests rebuild only core by themselves; so an old command file fails here instead of being tested. */
function assertBuilt(): void {
  const bin = join(cliDir, 'dist', 'cli.js');
  const built = existsSync(bin) ? statSync(bin).mtimeMs : 0;
  const sources = ['cli/src', 'cli/package.json', 'cli/tsdown.config.ts', 'core/src', 'core/schemas', 'core/package.json', 'core/tsdown.config.ts'];
  const late = sources.flatMap((s) => withBelow(join(root, 'packages', s))).find((path) => statSync(path).mtimeMs >= built);
  if (late !== undefined) throw new Error(`run npm run build first: ${late} is not older than packages/cli/dist/cli.js`);
}

/** The status of this repository's working tree; `--no-optional-locks` so that reading it writes nothing. */
const treeStatus = (): string => execFileSync('git', ['--no-optional-locks', 'status', '--porcelain', '-z', '--untracked-files=all'], { cwd: root, encoding: 'utf8' });

let tmp: string;
let env: NodeJS.ProcessEnv;
let statusBefore: string;
let packed: string[];
let bin: string;

/** Runs `file` with the environment of the sandbox and its input closed; a failure carries what the command wrote to stderr. */
async function run(file: string, args: string[], cwd: string): Promise<string> {
  const running = promisify(execFile)(file, args, { cwd, env, encoding: 'utf8', timeout: CHILD_MS, maxBuffer: 64 * 1024 * 1024 });
  running.child.stdin?.end();
  return (await running).stdout;
}

/** Home, caches, temporary files and git's config all lie under `tmp`, and nothing of the caller's git or npm settings is read, so two runs at once never meet. */
function sandboxEnv(): NodeJS.ProcessEnv {
  const home = join(tmp, 'home');
  const temp = join(tmp, 'temp');
  mkdirSync(home);
  mkdirSync(temp);
  const gitconfig = join(tmp, 'gitconfig');
  writeFileSync(gitconfig, '[user]\n\temail = fixture@example.invalid\n\tname = fixture\n[commit]\n\tgpgsign = false\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n');
  return {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(git_|npm_)/i.test(key))),
    HOME: home,
    USERPROFILE: home,
    APPDATA: join(home, 'appdata'),
    LOCALAPPDATA: join(home, 'localappdata'),
    XDG_CACHE_HOME: join(home, 'cache'),
    XDG_CONFIG_HOME: join(home, 'config'),
    XDG_STATE_HOME: join(home, 'state'),
    TMPDIR: temp,
    TEMP: temp,
    TMP: temp,
    GIT_CONFIG_GLOBAL: gitconfig,
    GIT_CONFIG_NOSYSTEM: '1',
    NO_COLOR: '1',
  };
}

beforeAll(async () => {
  statusBefore = treeStatus();
  assertBuilt();
  const npm = npmCli();
  tmp = mkdtempSync(join(tmpdir(), 'accord-packed-'));
  env = sandboxEnv();
  // --ignore-scripts: packing runs no script of the repository; --offline: nothing is asked of the registry
  await run(process.execPath, [npm, 'pack', '--ignore-scripts', '--no-update-notifier', '--offline', '--logs-max=0', '--cache', join(tmp, 'npm-cache'), '--pack-destination', tmp], cliDir);
  const archives = readdirSync(tmp).filter((name) => name.endsWith('.tgz'));
  expect(archives).toHaveLength(1);
  // unpacked here and not by `tar`, which reads the drive letter of a Windows path as the name of a host
  const { entries, problem } = tarEntries(gunzipSync(readFileSync(join(tmp, archives[0]!))));
  expect(problem).toBeUndefined();
  packed = entries.map((e) => e.path).sort();
  const installed = join(tmp, 'node_modules', '@accord-dev', 'accord');
  for (const entry of entries) {
    const target = join(installed, ...entry.path.replace(/^package\//, '').split('/'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, entry.data!);
  }
  // the one dependency of the package, as an install would place it
  cpSync(dirname(createRequire(join(cliDir, 'package.json')).resolve('commander')), join(tmp, 'node_modules', 'commander'), { recursive: true });
  bin = join(installed, 'dist', 'cli.js');
}, LIMIT_MS);

afterAll(() => {
  if (tmp !== undefined) rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
});

it('risk:regression the packed archive holds the licence, the release notes, the readme, the command and the manifest, and nothing else', () => {
  expect(packed).toEqual(['package/CHANGELOG.md', 'package/LICENSE', 'package/README.md', 'package/dist/cli.js', 'package/package.json']);
});

it('risk:regression the unpacked command prints the version of the package', async () => {
  expect((await run(process.execPath, [bin, '--version'], tmp)).trim()).toBe(pkg.version);
}, LIMIT_MS);

it('risk:regression the packed upgrade of a repository one release behind prints the changes from the packed release notes', async () => {
  // the newest release before this one, read as `accord upgrade` reads the notes: the newest heading may be that of this version
  const previous = changelogEntries(readFileSync(join(root, 'CHANGELOG.md'), 'utf8')).find((e) => newer(pkg.version, e.version))!.version;
  const origin = join(tmp, 'origin.git');
  const work = join(tmp, 'work');
  await run('git', ['init', '-q', '--bare', origin], tmp);
  await run('git', ['init', '-q', work], tmp);
  await run('git', ['remote', 'add', 'origin', origin], work);
  await run(process.execPath, [bin, 'init'], work);
  const config = join(work, 'accord', 'config.yml');
  const text = readFileSync(config, 'utf8');
  const pinnedBack = text.replace(/^accord: .*$/m, `accord: "${previous}"`);
  expect(pinnedBack).not.toBe(text);
  writeFileSync(config, pinnedBack);
  await run('git', ['add', '-A'], work);
  await run('git', ['-c', 'user.email=fixture@example.invalid', '-c', 'user.name=fixture', 'commit', '-q', '-m', 'pinned one release back'], work);
  await run('git', ['push', '-q', 'origin', 'main'], work);
  await run('git', ['remote', 'set-head', 'origin', 'main'], work);
  // `upgrade` asks no registry: its one network call is to origin, which is the folder above
  const out = await run(process.execPath, [bin, 'upgrade'], work);
  expect(out.split('\n')).toContain(`changes: accord ${previous} -> ${pkg.version} (1 release)`);
}, LIMIT_MS);

it('risk:concurrency packing and running the package leaves the working tree as it was', () => {
  expect(treeStatus()).toBe(statusBefore);
});
