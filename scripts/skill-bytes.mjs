#!/usr/bin/env node
// Phase 10 release B (10-ac-16, D-14 as amended by D-15): the bytes of every skill and agent file before and after, and the Must-stay check.
//
//   node scripts/skill-bytes.mjs --base <sha> [--paths <a,b,...>] [--must-stay scripts/must-stay.json]
//
// Prints a Markdown table `file | before | after | change` for every file under packages/core/skills/ and packages/core/agents/ at <sha> or in the
// working tree now (a file gone now has after `deleted`, a file new now has before `new`; both count in the total row), sorted by code point.
// There is no floor: the table only reports, and the exit code is 0 whatever the change. `--paths` limits the rows (and the Must-stay items) to
// those files. `--must-stay` adds a `## Must stay` list (item, file, present) from the JSON and exits 1 only when an item is missing.
// Paths are read from the top level of the repository, whatever folder the script runs in, and printed relative to it. Exit 2: a usage or git error, or a crash inside the script; exit 1 is only
// `a Must-stay item is missing`. Node built-ins only; git runs through execFileSync.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const DIRS = ['packages/core/skills', 'packages/core/agents'];
const MAX_BUFFER = 64 * 1024 * 1024;

const fail = (message) => {
  process.stderr.write(`skill-bytes: ${message}\n`);
  process.exit(2);
};

function parseArgs(argv) {
  const out = { base: undefined, paths: undefined, mustStay: undefined };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (flag !== '--base' && flag !== '--paths' && flag !== '--must-stay') fail(`unknown argument ${flag}`);
    if (value === undefined || value.startsWith('--')) fail(`${flag} needs a value`);
    i++;
    if (flag === '--base') out.base = value;
    else if (flag === '--paths') out.paths = value.split(',').map((p) => p.trim().replace(/\\/g, '/')).filter((p) => p !== '');
    else out.mustStay = value;
  }
  if (out.base === undefined) fail('--base <sha> is required');
  return out;
}

/** The top level of the repository the script runs in; every git call and every path below starts there. */
const top = (() => {
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch {
    return fail('not inside a git repository');
  }
})();

const git = (args) => execFileSync('git', ['-c', 'core.quotepath=off', '-c', 'log.showSignature=false', ...args], { cwd: top, encoding: 'utf8', maxBuffer: MAX_BUFFER, stdio: ['ignore', 'pipe', 'pipe'] });

/** path -> bytes of every file under DIRS at the base commit. */
function baseSizes(base) {
  if (base.startsWith('-')) fail(`${base} is not a commit`);
  let sha;
  try {
    sha = git(['rev-parse', '--verify', '--quiet', `${base}^{commit}`]).trim();
  } catch {
    return fail(`${base} is not a commit of this repository`);
  }
  const sizes = new Map();
  for (const entry of git(['ls-tree', '-r', '-l', '-z', sha, '--', ...DIRS]).split('\0')) {
    if (entry === '') continue;
    const tab = entry.indexOf('\t');
    const fields = entry.slice(0, tab).split(/\s+/);
    if (fields[1] === 'blob') sizes.set(entry.slice(tab + 1), Number(fields[3]));
  }
  return sizes;
}

/** path -> bytes of every file under DIRS in the working tree. */
function nowSizes() {
  const sizes = new Map();
  const walk = (dir) => {
    for (const name of readdirSync(join(top, dir))) {
      const path = `${dir}/${name}`;
      if (statSync(join(top, path)).isDirectory()) walk(path);
      else sizes.set(path, statSync(join(top, path)).size);
    }
  };
  for (const dir of DIRS) if (existsSync(join(top, dir))) walk(dir);
  return sizes;
}

const percent = (before, after) => (before === 0 ? 'n/a' : `${after >= before ? '+' : ''}${(((after - before) / before) * 100).toFixed(1)}%`);

const args = parseArgs(process.argv.slice(2));
try {
  const before = baseSizes(args.base);
  const after = nowSizes();
  const keep = args.paths === undefined ? undefined : new Set(args.paths);
  const paths = [...new Set([...before.keys(), ...after.keys()])].filter((p) => keep === undefined || keep.has(p)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const lines = ['| file | before | after | change |', '| --- | ---: | ---: | ---: |'];
  let totalBefore = 0;
  let totalAfter = 0;
  for (const path of paths) {
    const b = before.get(path);
    const a = after.get(path);
    totalBefore += b ?? 0;
    totalAfter += a ?? 0;
    if (b === undefined) lines.push(`| ${path} | new | ${a} | n/a |`);
    else if (a === undefined) lines.push(`| ${path} | ${b} | deleted | n/a |`);
    else lines.push(`| ${path} | ${b} | ${a} | ${percent(b, a)} |`);
  }
  lines.push(`| total | ${totalBefore} | ${totalAfter} | ${percent(totalBefore, totalAfter)} |`);

  let missing = 0;
  if (args.mustStay !== undefined) {
    let items;
    try {
      items = JSON.parse(readFileSync(args.mustStay, 'utf8'));
    } catch (error) {
      fail(`cannot read ${args.mustStay}: ${error.message}`);
    }
    if (!Array.isArray(items)) fail(`${args.mustStay} is not a list`);
    lines.push('', '## Must stay', '', '| item | file | present |', '| --- | --- | --- |');
    for (const { item, file, phrase, sha256 } of items) {
      if (keep !== undefined && !keep.has(file)) continue;
      let present = false;
      if (existsSync(join(top, file)) && statSync(join(top, file)).isFile()) {
        const text = readFileSync(join(top, file), 'utf8').replace(/\r\n/g, '\n');
        if (typeof sha256 === 'string') present = createHash('sha256').update(text).digest('hex') === sha256;
        else if (typeof phrase === 'string' && phrase !== '') present = text.replace(/\s+/g, ' ').includes(phrase.replace(/\s+/g, ' '));
      }
      if (!present) missing++;
      lines.push(`| ${item} | ${file} | ${present ? 'yes' : 'MISSING'} |`);
    }
  }
  process.stdout.write(`${lines.join('\n')}\n`);
  process.exit(missing > 0 ? 1 : 0);
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
