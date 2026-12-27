// The CLI tests import the built core, and nothing else checks the build's age: after an edit under
// packages/core/src or packages/core/schemas (the sources import the schemas, so the build holds a copy) a run would
// test the old build and fail, or pass, for reasons the sources do not show. The root config runs this as its second
// globalSetup, so `npm test` and `npx vitest run` both get the check, and it runs under the machine-wide lock of
// test/lock.ts, so two runs never build the same folder at once. File times only approximate what changed (a checkout
// can date every source after the build), so the check errs one way: an extra build costs a few seconds, a missed one
// tests old code.
import { execSync } from 'node:child_process';
import { existsSync, readdirSync, statSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BUILD = 'packages/core/dist/index.js';

interface Options {
  /** The repository; default the one this file is in. */
  root?: string;
  /** Builds core; throws when it cannot. */
  build?: () => void;
  /** Prints the one line. */
  log?: (line: string) => void;
}

/** `dir` and every file and folder below it, relative to `root` with forward slashes. */
function tree(root: string, dir: string): string[] {
  const entries = readdirSync(join(root, dir), { withFileTypes: true });
  return [dir, ...entries.flatMap((e) => (e.isDirectory() ? tree(root, `${dir}/${e.name}`) : [`${dir}/${e.name}`]))];
}

/** Why the core build cannot be trusted, or undefined when it is newer than everything it is built from. */
export function staleCore(root: string): string | undefined {
  if (!existsSync(join(root, BUILD))) return `${BUILD} is missing`;
  // The folders count too: deleting a source moves only its folder's time.
  const sources = ['packages/core/tsdown.config.ts', 'packages/core/package.json', ...tree(root, 'packages/core/src'), ...tree(root, 'packages/core/schemas')];
  const time = (path: string) => statSync(join(root, path)).mtimeMs;
  const built = time(BUILD);
  // An equal time counts as old: a file system with coarse times cannot tell which of the two came last.
  const newer = sources.find((path) => time(path) >= built);
  return newer === undefined ? undefined : `${newer} is not older than the core build`;
}

/** The command line is a constant; a shell is needed because npm cannot be spawned without one on Windows. */
function npmBuild(root: string): void {
  try {
    execSync('npm run build -w packages/core', { cwd: root, stdio: 'pipe' });
  } catch (e) {
    const { stdout, stderr } = e as { stdout?: Buffer; stderr?: Buffer };
    process.stderr.write(`${stdout ?? ''}${stderr ?? ''}`);
    throw e;
  }
}

/** vitest globalSetup; builds core when its build is old, and a build that fails stops the run. */
export default async function setup(_project?: unknown, options: Options = {}): Promise<void> {
  const root = options.root ?? fileURLToPath(new URL('..', import.meta.url));
  const reason = staleCore(root);
  if (reason === undefined) return;
  const log = options.log ?? ((line: string) => process.stderr.write(line + '\n'));
  log(`accord: ${reason}; building core before the tests`);
  // The output is written after the sources were read, so one saved in between would look older than the build. The
  // output is therefore dated with the start of the build. A hand-run `npm run build` is not covered: its output
  // keeps the time it was written, and a source saved while it ran is not noticed.
  const started = new Date();
  (options.build ?? (() => npmBuild(root)))();
  utimesSync(join(root, BUILD), started, started);
}
