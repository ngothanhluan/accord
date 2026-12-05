// A stand-in for the code-graph tool, for tests only (Phase 9 plan 08, CG-05): it prints the shapes docs/benchmark/round-r2-rescore-graph-spike.md recorded from real runs of the commands the adapter uses, so no test needs the tool.
//  - `--version`                                                     prints `1.6.7`
//  - `init -y .`                                                     makes `.codegraph/codegraph.db` in the working folder, saves the three environment variables the adapter sets in `.codegraph/env.json`, prints text
//  - `affected <seed> -p . -d 1 --json -f <glob>`                    prints `{ changedFiles, affectedTests, totalDependentsTraversed }`, `affectedTests` being the files of the working folder whose relative import names the seed
// The arguments of every `affected` call are appended to `.codegraph/calls.jsonl`. Any other command line, or an `affected` call without the flags the spike recorded, exits 2 with a message on stderr, so a test fails when the adapter drifts.
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const fail = (m) => { process.stderr.write(m + '\n'); process.exit(2); };
const cwd = process.cwd();

if (args.length === 1 && args[0] === '--version') {
  process.stdout.write('1.6.7\n');
} else if (args[0] === 'init') {
  if (args.join(' ') !== 'init -y .') fail(`graph-stub: unexpected init arguments: ${args.join(' ')}`);
  fs.mkdirSync(path.join(cwd, '.codegraph'), { recursive: true });
  fs.writeFileSync(path.join(cwd, '.codegraph', 'codegraph.db'), 'stub');
  fs.writeFileSync(path.join(cwd, '.codegraph', 'env.json'), JSON.stringify({ CODEGRAPH_TELEMETRY: process.env.CODEGRAPH_TELEMETRY, DO_NOT_TRACK: process.env.DO_NOT_TRACK, CODEGRAPH_NO_DAEMON: process.env.CODEGRAPH_NO_DAEMON }));
  process.stdout.write('Initialized\nIndexed 3 files\n');
} else if (args[0] === 'affected') {
  const seed = args[1];
  const rest = args.slice(2);
  const want = ['-p', '.', '-d', '1', '--json', '-f'];
  if (typeof seed !== 'string' || seed.startsWith('-') || rest.length !== 7 || want.some((w, i) => rest[i] !== w)) fail(`graph-stub: unexpected affected arguments: ${args.join(' ')}`);
  const glob = rest[6];
  if (!fs.existsSync(path.join(cwd, '.codegraph', 'codegraph.db'))) fail('graph-stub: no index here; run init first');
  fs.appendFileSync(path.join(cwd, '.codegraph', 'calls.jsonl'), JSON.stringify({ seed, glob }) + '\n');
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (['.git', '.codegraph', 'node_modules'].includes(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { walk(full); continue; }
      if (!/\.(ts|mjs|js)$/.test(e.name)) continue;
      const rel = path.relative(cwd, full).split(path.sep).join('/');
      if (rel === seed) continue;
      for (const m of fs.readFileSync(full, 'utf8').matchAll(/from '(\.[^']*)'/g)) {
        const target = path.posix.join(path.posix.dirname(rel), m[1]).replace(/\.js$/, '.ts');
        if (target === seed) { out.push(rel); break; }
      }
    }
  };
  walk(cwd);
  out.sort();
  process.stdout.write(JSON.stringify({ changedFiles: [seed], affectedTests: out, totalDependentsTraversed: out.length }, null, 2) + '\n');
} else {
  fail(`graph-stub: unexpected command: ${args.join(' ')}`);
}
