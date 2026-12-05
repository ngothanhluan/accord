// Phase 9 plan 08 (CG-05, 9-ac-10, Ruling R14): the one adapter that starts the code-graph tool. Nothing under packages/ names or runs it (packages/core/test/graph-containment.test.ts proves it); the owner installs the tool once and gives
// the file to run with `--graph <file>`. The commands and the JSON shape come from docs/benchmark/round-r2-rescore-graph-spike.md, recorded from real runs before this file was written:
//   `init -y .`                                              builds the index in `<dir>/.codegraph/` (the temporary worktree's own folder, removed with the worktree)
//   `affected <seed> -p . -d 1 --json -f <complement glob>`  prints `{ changedFiles, affectedTests, totalDependentsTraversed }`; with a glob that matches every path except the seed, `affectedTests` holds every file that
//                                                            directly imports (or calls into) the seed
// The tool is started with an argument array and no shell (R14), with `CODEGRAPH_TELEMETRY=0`, `DO_NOT_TRACK=1` and `CODEGRAPH_NO_DAEMON=1`, and every command has a time limit.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

/** The environment every run of the tool gets (R14, T-09-21): no telemetry, no background server for a one-shot index. */
export const GRAPH_ENV = { CODEGRAPH_TELEMETRY: '0', DO_NOT_TRACK: '1', CODEGRAPH_NO_DAEMON: '1' };

const INDEX_LIMIT_MS = 15 * 60 * 1000; // the authors' own number is about 100 s for 27k files; this repository has 1,758 tracked files
const QUERY_LIMIT_MS = 2 * 60 * 1000;
const SCRIPT = ['.js', '.mjs', '.cjs'];
const REFUSED = ['.cmd', '.bat', '.ps1'];
const PLAIN = /^[A-Za-z0-9._/-]+$/; // a path that cannot change a glob's meaning or start like an option
const slashed = (p) => String(p).replace(/\\/g, '/');
const byCodePoint = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const firstLine = (s) => String(s ?? '').trim().split('\n')[0];

/**
 * How to start the tool from the file the owner gave: a `.js`, `.mjs` or `.cjs` file runs as `process.execPath <file>` (the npm install's `npm-shim.js`; the path may hold a space, so it is one argument); a native executable runs as itself.
 * A `.cmd`, `.bat` or `.ps1` shim is refused: starting one needs a shell. Returns `{ exe, pre }`, `pre` being the arguments that come before the tool's own.
 */
export function graphCommand(file) {
  if (typeof file !== 'string' || file === '') throw new Error('the graph file is empty');
  const ext = path.extname(file).toLowerCase();
  if (REFUSED.includes(ext)) throw new Error(`the graph file ${file} is a ${ext} shim, which needs a shell to start; give the .js file or the native executable it starts`);
  if (SCRIPT.includes(ext)) return { exe: process.execPath, pre: [file] };
  return { exe: file, pre: [] };
}

const defaultRun = (exe, args, { cwd, timeout, env }) => execFileSync(exe, args, { cwd, env, timeout, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });

function call({ graph, cwd, args, timeout, run }) {
  const { exe, pre } = graphCommand(graph);
  try {
    return (run ?? defaultRun)(exe, [...pre, ...args], { cwd, timeout, env: { ...process.env, ...GRAPH_ENV } });
  } catch (e) {
    const code = e.status ?? e.code ?? e.signal ?? 'unknown';
    throw new Error(`the graph command \`${args.join(' ')}\` failed (exit ${code}): ${firstLine(e.stderr) || firstLine(e.stdout) || firstLine(e.message)}`, { cause: e });
  }
}

/** The tool's version text, for the report. */
export function graphVersion({ graph, run }) {
  return call({ graph, cwd: process.cwd(), args: ['--version'], timeout: QUERY_LIMIT_MS, run }).trim().split('\n')[0];
}

/** Builds the index of `dir` (the temporary worktree) in `<dir>/.codegraph/`; throws when the tool fails or leaves no index folder, since an empty answer later would read as "no importers". */
export function graphIndex({ graph, dir, run }) {
  call({ graph, cwd: dir, args: ['init', '-y', '.'], timeout: INDEX_LIMIT_MS, run });
  if (run === undefined && !fs.existsSync(path.join(dir, '.codegraph'))) throw new Error(`the graph command \`init -y .\` exited 0 but left no .codegraph folder in ${slashed(dir)}`);
}

// The glob that matches every path from the project root except `seed`, as the spike recorded it: for `a/b/c.ts`, `/{!(a)/**,!(a),a/!(b)/**,a/!(b),a/b/!(c.ts)}`; a one-segment seed gives `/!(c.ts)` (a brace with one item is not a brace).
function complementGlob(segments) {
  const parts = [];
  segments.forEach((segment, i) => {
    const before = segments.slice(0, i).map((s) => s + '/').join('');
    if (i < segments.length - 1) parts.push(`${before}!(${segment})/**`);
    parts.push(`${before}!(${segment})`);
  });
  return parts.length === 1 ? `/${parts[0]}` : `/{${parts.join(',')}}`;
}

const plainSeed = (seed) => PLAIN.test(seed) && !seed.startsWith('-') && !seed.startsWith('/') && seed.split('/').every((s) => s !== '' && s !== '.' && s !== '..');

function parseAffected(text, seed) {
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    const from = text.indexOf('{');
    const to = text.lastIndexOf('}');
    try { json = from >= 0 && to > from ? JSON.parse(text.slice(from, to + 1)) : undefined; } catch { json = undefined; }
  }
  if (json === undefined || json === null || typeof json !== 'object') throw new Error(`the graph command \`affected ${seed}\` printed no JSON: ${firstLine(text) || 'nothing'}`);
  if (!Array.isArray(json.affectedTests) || json.affectedTests.some((p) => typeof p !== 'string')) throw new Error(`the graph command \`affected ${seed}\` printed JSON with no affectedTests list`);
  return json.affectedTests;
}

/**
 * The files that import or call into `seeds`, from the index in `dir`: one `affected` call per seed, each path turned to `/` form, made relative to `dir`, kept only when it is in `tracked` (default: what git tracks in `dir`) and not a seed,
 * united and sorted. `cache` (a Map) keeps one seed's answer for the next call at the same base. A seed that is not tracked is ignored; a seed that is not a plain path (letters, digits and `._-/`) is pushed to `skipped` and never put in a glob.
 * Throws, naming the command, when the tool fails or prints something that is not the recorded shape.
 */
export function graphFiles({ graph, dir, seeds, tracked, run, cache, skipped }) {
  const list = tracked ?? execFileSync('git', ['--literal-pathspecs', '-c', 'core.quotepath=false', 'ls-files', '-z'], { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }).split('\0').filter((p) => p !== '');
  const trackedSet = new Set(list);
  const seedSet = new Set(seeds);
  const root = slashed(dir).replace(/\/+$/, '') + '/';
  const found = new Set();
  for (const seed of seedSet) {
    if (!trackedSet.has(seed)) continue;
    if (!plainSeed(seed)) {
      skipped?.push(seed);
      continue;
    }
    let paths = cache?.get(seed);
    if (paths === undefined) {
      const text = call({ graph, cwd: dir, args: ['affected', seed, '-p', '.', '-d', '1', '--json', '-f', complementGlob(seed.split('/'))], timeout: QUERY_LIMIT_MS, run });
      paths = parseAffected(text, seed);
      cache?.set(seed, paths);
    }
    for (const raw of paths) {
      let p = slashed(raw);
      if (p.startsWith(root)) p = p.slice(root.length);
      while (p.startsWith('./')) p = p.slice(2);
      if (trackedSet.has(p) && !seedSet.has(p)) found.add(p);
    }
  }
  return [...found].sort(byCodePoint);
}
