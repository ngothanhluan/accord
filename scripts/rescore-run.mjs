// Runner of the free re-score (Phase 9 plan 07, D-12, D-13): `node scripts/benchmark.mjs --round r2-scout --rescore <transcripts folder> [--graph <file>]`; `--graph` is the code-graph tool the owner installed (plan 08, CG-05, scripts/codegraph.mjs). Exit codes: 0 done, 1 a check failed (printed), 2 usage or environment (stderr).
// It reads the saved replies with `deps.readSessions`, makes one detached git worktree per distinct base under `<bench root>/rescore/<base 12>` (removed again, also when the run fails), scores every reply with scripts/rescore.mjs
// and writes docs/benchmark/round-r2-rescore.md. accord calls no model: nothing here dispatches an agent or starts one.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { R2_EXPECTED, checkR2Counts, r2Replies, r3Replies, reconcile, rescoreReply, rescoreReport, seedsOf } from './rescore.mjs';
import { graphCommand, graphFiles, graphIndex, graphVersion } from './codegraph.mjs';
import { setPin, setRuleset } from './r3-replay.mjs';

const USAGE = 'usage: node scripts/benchmark.mjs --round r2-scout --rescore <transcripts folder> [--graph <file>]\n';
const HEX40 = /^[0-9a-f]{40}$/;
const COPIED = '2026-11-27'; // the date the owner copied the r2-scout transcripts to the folder this run reads
const R3_ROUND = 'docs/benchmark/round-r3.json';
const R3_SAMPLES = 'scripts/benchmark-samples-r3.json';
const slashed = (p) => String(p).replace(/\\/g, '/');
const lines = (z) => z.split('\0').filter((l) => l !== '');
const SNAPSHOT_FILE = /\.(md|yml|yaml|feature|json)$/; // the files core's loadSnapshot reads from `accord/`

class Problem extends Error {}

// Git with no shell, literal pathspecs and a 64 MiB buffer; every `log` and `show` turns the signature display off.
const git = (dir, args) => execFileSync('git', ['--literal-pathspecs', '-c', 'log.showSignature=false', '-c', 'core.autocrlf=false', ...args], { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });

const readJson = (file, what) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new Problem(`${what} does not parse: ${e.message}`, { cause: e }); }
};

// The scout samples of scripts/benchmark-samples.json.
function scoutSamples(repo) {
  const file = path.join(repo, 'scripts', 'benchmark-samples.json');
  if (!fs.existsSync(file)) throw new Problem('scripts/benchmark-samples.json is missing');
  const list = readJson(file, 'scripts/benchmark-samples.json');
  return (Array.isArray(list.samples) ? list.samples : []).filter((s) => s.agent === 'accord-scout');
}

const unsafePath = (p) => typeof p !== 'string' || p === '' || p.startsWith('/') || /^[A-Za-z]:/.test(p) || p.includes('\\') || p.split('/').includes('..');

// A detached worktree of `base` under `<bench>/rescore/<base 12>` and the facts read there (tracked list, file text through a cache, the base's config). The caller removes it in `finally`.
// A round r3 sample is scored on its replay: the base tree plus the sample's `apply` files (each read at its commit of this repository, as scripts/r3-replay.mjs writes them) minus its `remove` list; `baseTracked` is the base tree alone,
// which the ticket's true file list is read against.
function openWorktree(repo, bench, base, made, { apply = [], remove = [], claim } = {}) {
  if (!HEX40.test(base ?? '')) throw new Problem(`a sample's base is not a full commit id: ${base}`);
  const root = `${bench}/rescore`;
  const dir = `${root}/${base.slice(0, 12)}`;
  fs.mkdirSync(root, { recursive: true });
  if (fs.existsSync(dir)) removeWorktree(repo, dir); // the leftover of an earlier run that was stopped
  made.push(dir);
  try {
    git(repo, ['worktree', 'add', '--detach', dir, base]);
  } catch (e) {
    throw new Problem(`could not make a worktree of ${base}: ${String(e.stderr ?? e.message).trim().split('\n')[0]}`, { cause: e });
  }
  const baseTracked = lines(git(dir, ['ls-files', '-z']));
  const tracked = new Set(baseTracked);
  for (const a of apply) {
    if (unsafePath(a?.path) || !HEX40.test(a?.from ?? '')) throw new Problem(`a sample's apply entry is not a safe path and a full commit id: ${JSON.stringify(a)}`);
    let text;
    try { text = git(repo, ['cat-file', 'blob', `${a.from}:${a.path}`]); } catch (e) { throw new Problem(`could not read ${a.path} at ${a.from}: ${String(e.stderr ?? e.message).trim().split('\n')[0]}`, { cause: e }); }
    fs.mkdirSync(path.dirname(path.join(dir, ...a.path.split('/'))), { recursive: true });
    fs.writeFileSync(path.join(dir, ...a.path.split('/')), text);
    tracked.add(a.path);
  }
  for (const p of remove) {
    if (unsafePath(p)) throw new Problem(`a sample's remove entry is not a safe path: ${JSON.stringify(p)}`);
    tracked.delete(p);
    fs.rmSync(path.join(dir, ...p.split('/')), { force: true });
  }
  // the claim commit of a replay pins the config's `accord:` line and the ticket's `ruleset:` line (scripts/r3-replay.mjs), which adds a line to the ticket file a reply may cite
  if (claim) {
    const config = path.join(dir, 'accord', 'config.yml');
    const rel = `accord/tickets/${claim.ticket}.md`;
    const file = path.join(dir, ...rel.split('/'));
    if (fs.existsSync(config) && fs.existsSync(file)) {
      try {
        fs.writeFileSync(config, setPin(fs.readFileSync(config, 'utf8'), claim.version));
        fs.writeFileSync(file, setRuleset(fs.readFileSync(file, 'utf8'), claim.version));
      } catch (e) {
        throw new Problem(`the claim edits of ${rel} failed: ${e.message}`, { cause: e });
      }
    }
  }
  const cache = new Map();
  const read = (paths) => paths.map((p) => {
    if (cache.has(p)) return cache.get(p);
    let text;
    try { text = fs.readFileSync(path.join(dir, ...p.split('/')), 'utf8'); } catch { text = undefined; }
    cache.set(p, text);
    return text;
  });
  const config = tracked.has('accord/config.yml') ? read(['accord/config.yml'])[0] : undefined;
  return { dir, baseTracked, tracked: [...tracked].sort(), read, config };
}

function removeWorktree(repo, dir) {
  try { git(repo, ['worktree', 'remove', '--force', dir]); } catch { /* not registered, or already gone */ }
  fs.rmSync(dir, { recursive: true, force: true });
  try { git(repo, ['worktree', 'prune']); } catch { /* nothing to prune */ }
}

// R9 through core: the first-parent commits of `ref` that touch the ticket's folder, oldest first, each as `{ sha, subject, changes }` (its diff against its first parent). `reconcile` keeps the files the base tree holds and sets them beside truthOf's.
function ticketCommits(core, repo, ref, ticket) {
  let args;
  try { args = core.ticketTruthArgs(ref, ticket); } catch { return []; }
  let shas;
  try { shas = lines(git(repo, args.commits)).reverse(); } catch { return []; }
  const commits = [];
  for (const sha of shas) {
    try {
      const changes = core.parseNameStatus(git(repo, args.diff(sha)));
      const subject = git(repo, ['log', '-1', '--no-show-signature', '--format=%s', '--end-of-options', sha]).trim();
      commits.push({ sha, subject, changes });
    } catch { /* a commit with no first parent is skipped */ }
  }
  return commits;
}

// `--rescore <folder>` and, optionally, `--graph <file>` (the file the owner gave for the code-graph tool, CG-05); null when the arguments are anything else.
function parseArgs(args) {
  const bad = (a) => a === undefined || a === '' || a.startsWith('--');
  if (args[0] !== '--rescore' || bad(args[1])) return null;
  if (args.length === 2) return { folder: args[1] };
  if (args.length === 4 && args[2] === '--graph' && !bad(args[3])) return { folder: args[1], graph: args[3] };
  return null;
}

/**
 * ST-LN-91's neighbour in plan 08 (CG-05): the done tickets of `ref`, read from git with core's own rules. One `ls-tree` of `accord/` and one `cat-file --batch` of its `.md`, `.yml`, `.yaml`, `.feature` and `.json` files go into core's
 * `loadSnapshot`; a ticket is done when core's `isDone` says so; ticket ids come from the snapshot only, never from file text. For each ticket holding a saved `accord/tickets/<id>/scout.md`: not done is listed as not scored; a done one gets
 * the argument lists of core's `ticketTruthArgs` run here (the CLI's `ticketTruthAt` runs the same), the commits kept by core's `ownCommit`, and `ticketTruth` over the tree just before the commit that added its scout.md.
 * Returns `{ done, withoutScout, scored: [{ id, base, report, truth }], notScored: [{ id, reason }] }`, ids sorted; `base` is the commit that added the scout.md.
 */
export function doneTicketSources(repo, ref, core) {
  const sha = git(repo, ['rev-parse', '--verify', '--end-of-options', ref + '^{commit}']).trim();
  const all = lines(git(repo, ['ls-tree', '-r', '-z', '--name-only', '--end-of-options', sha, '--', 'accord/']));
  const want = all.filter((p) => SNAPSHOT_FILE.test(p) && !p.includes('\n'));
  const files = {};
  if (want.length > 0) {
    const raw = execFileSync('git', ['--literal-pathspecs', 'cat-file', '--batch'], { cwd: repo, input: want.map((p) => `${sha}:${p}`).join('\n') + '\n', maxBuffer: 256 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'] });
    let pos = 0;
    for (const p of want) {
      const nl = raw.indexOf(0x0a, pos);
      if (nl < 0) break;
      const m = /^[0-9a-f]+ (\w+) (\d+)$/.exec(raw.subarray(pos, nl).toString('utf8'));
      if (!m) { pos = nl + 1; continue; } // `<object> missing`: no body follows
      const size = Number(m[2]);
      if (m[1] === 'blob') files[p] = raw.subarray(nl + 1, nl + 1 + size).toString('utf8');
      pos = nl + 1 + size + 1;
    }
  }
  const snapshot = core.loadSnapshot({ files, tree: all });
  const treeSet = new Set(all);
  const ids = Object.keys(snapshot.tickets).sort();
  const done = ids.filter((id) => { try { return core.isDone(snapshot, id); } catch { return false; } });
  const doneSet = new Set(done);
  const scoutPath = (id) => `accord/tickets/${id}/scout.md`;
  const result = { done, withoutScout: done.filter((id) => !treeSet.has(scoutPath(id))), scored: [], notScored: [] };
  const firstLine = (e) => String(e?.stderr ?? e?.message ?? e).trim().split('\n')[0];
  for (const id of ids.filter((x) => treeSet.has(scoutPath(x)))) {
    if (!doneSet.has(id)) { result.notScored.push({ id, reason: `not done on ${ref}` }); continue; }
    try {
      const args = core.ticketTruthArgs(ref, id);
      const shas = lines(git(repo, args.commits)).reverse();
      if (shas.length === 0) { result.notScored.push({ id, reason: `no truth: no first-parent commit of ${ref} touches its folder` }); continue; }
      const scoutCommit = git(repo, args.scoutAdd).trim();
      if (!HEX40.test(scoutCommit)) { result.notScored.push({ id, reason: `git failed: no commit of ${ref} adds its scout.md` }); continue; }
      let tracked;
      try { tracked = lines(git(repo, args.trackedBefore(scoutCommit))); } catch { tracked = lines(git(repo, args.tracked(scoutCommit))); } // a scout commit with no parent
      const changes = [];
      for (const c of shas) {
        try {
          const diff = core.parseNameStatus(git(repo, args.diff(c)));
          if (core.ownCommit(id, diff)) changes.push(diff);
        } catch { /* a commit with no first parent is skipped, as ticketTruthAt skips it */ }
      }
      const truth = core.ticketTruth({ ticket: id, commits: changes, tracked });
      if (truth.length === 0) { result.notScored.push({ id, reason: "no truth: every changed path was created or is the ticket's own" }); continue; }
      result.scored.push({ id, base: scoutCommit, report: files[scoutPath(id)] ?? '', truth });
    } catch (e) {
      result.notScored.push({ id, reason: `git failed: ${firstLine(e)}` });
    }
  }
  return result;
}

export async function rescoreMain(args, { repo, deps, expected = R2_EXPECTED, ref: refOption, out = process.stdout, err = process.stderr }) {
  const fail = (m) => { err.write(m.endsWith('\n') ? m : m + '\n'); return 2; };
  const parsed = parseArgs(args);
  if (parsed === null) return fail(USAGE);
  const folder = path.resolve(parsed.folder);
  if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) return fail(`${slashed(folder)} is not a folder`);
  const coreFile = fileURLToPath(new URL('../packages/core/dist/index.js', import.meta.url));
  if (!fs.existsSync(coreFile)) return fail('run npm run build first');
  const core = await import(pathToFileURL(coreFile).href);
  // CG-05: the file the owner gave is checked before anything is read; a shim that needs a shell, a missing file or a tool that does not answer `--version` stops the run
  let gctx;
  if (parsed.graph !== undefined) {
    const file = slashed(path.resolve(parsed.graph));
    try {
      graphCommand(file);
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return fail(`${file} is not a file`);
      gctx = { graph: file, version: graphVersion({ graph: file }), skipped: new Set() };
    } catch (e) {
      return fail(`the graph file cannot be used: ${e.message}`);
    }
  }
  const made = [];
  try {
    const samples = scoutSamples(repo);
    const { bench } = deps.mainBench(repo);
    const ref = refOption ?? deps.defaultRef(repo);
    if (!ref) return fail('the repository has no origin/main or main to read the tickets from');
    // the graph list of one reply: the worktree is indexed once, on its first reply, and one seed is asked about once per base
    const graphList = (wt, reply, base) => {
      if (gctx === undefined) return undefined;
      try {
        if (wt.graphCache === undefined) {
          graphIndex({ graph: gctx.graph, dir: wt.dir });
          wt.graphCache = new Map();
        }
        const skipped = [];
        const list = graphFiles({ graph: gctx.graph, dir: wt.dir, seeds: seedsOf({ reply, tracked: wt.tracked, core }), tracked: wt.tracked, cache: wt.graphCache, skipped });
        for (const s of skipped) gctx.skipped.add(`${base}\0${s}`);
        return list;
      } catch (e) {
        throw new Problem(`the code graph measurement failed at base ${base.slice(0, 12)}: ${e.message}`, { cause: e });
      }
    };
    const { runs } = deps.readSessions([folder]);
    const replies = r2Replies(runs);
    const problems = checkR2Counts(replies, expected);
    if (problems.length) return fail(`the replies found in ${slashed(folder)} do not match the expected counts:\n${problems.join('\n')}`);
    // round r3: the round file and its samples file are read when both are there
    let r3 = { file: R3_ROUND, replies: [], note: `not re-scored: ${R3_ROUND} or ${R3_SAMPLES} is not in this checkout` };
    let r3Samples = [];
    let r3Version; // the version the round's replays pinned in their claim commits (`accord` in the round file)
    if (fs.existsSync(path.join(repo, R3_ROUND)) && fs.existsSync(path.join(repo, R3_SAMPLES))) {
      const list = readJson(path.join(repo, R3_SAMPLES), R3_SAMPLES);
      r3Samples = (Array.isArray(list.samples) ? list.samples : []).filter((s) => s.part === 'scout');
      const round = readJson(path.join(repo, R3_ROUND), R3_ROUND);
      r3 = { file: R3_ROUND, replies: r3Replies(round) };
      r3Version = typeof round.accord === 'string' ? round.accord : undefined;
      if (r3.replies.length === 0) r3.note = `${R3_ROUND} holds no scout reply`;
    }
    const sets = [
      { set: 'r2', list: samples, replies, file: 'scripts/benchmark-samples.json' },
      { set: 'r3', list: r3Samples, replies: r3.replies, file: R3_SAMPLES },
    ];
    const rows = [];
    const scored = [];
    for (const { set, list, replies: all, file } of sets) {
      for (const n of [...new Set(all.map((r) => r.n))].sort((a, b) => a - b)) {
        const sample = list.find((s) => s.n === n);
        if (!sample) throw new Problem(`the ${set} replies hold sample ${n}, which ${file} has no scout entry for`);
        const wt = openWorktree(repo, bench, sample.base, made, { apply: sample.apply ?? [], remove: sample.remove ?? [], ...(set === 'r3' && r3Version ? { claim: { ticket: sample.ticket, version: r3Version } } : {}) });
        try {
          let old = null;
          try { old = deps.truthOf(repo, sample.ticket, sample.base) ?? null; } catch { old = null; }
          const recon = reconcile({ ticket: sample.ticket, commits: ticketCommits(core, repo, ref, sample.ticket), tracked: wt.baseTracked, old, core });
          scored.push({ set, n, ticket: sample.ticket, base: sample.base, recon });
          if (recon.source === null) continue;
          const facts = { tracked: wt.tracked, read: wt.read, config: wt.config, ...(sample.ticket && wt.tracked.includes(`accord/tickets/${sample.ticket}.md`) ? { ticket: sample.ticket } : {}) };
          for (const r of all.filter((x) => x.n === n)) {
            const graph = graphList(wt, r.reply, sample.base);
            rows.push({ ...r, ticket: sample.ticket, ...rescoreReply({ reply: r.reply, facts, truth: recon.truth, core, ...(graph === undefined ? {} : { graph }) }) });
          }
        } finally {
          removeWorktree(repo, wt.dir);
        }
      }
    }
    // CG-05: the done tickets of this repository, read at `origin/main` (the option `ref` names another, as the tests do; with no origin/main the truth ref above is read), each scored like a saved reply at the commit that added its scout.md
    let ticketRef = refOption ?? ref;
    if (refOption === undefined) { try { git(repo, ['rev-parse', '--verify', '--quiet', 'refs/remotes/origin/main^{commit}']); ticketRef = 'origin/main'; } catch { /* no origin/main: the truth ref is read */ } }
    let sources;
    try {
      sources = doneTicketSources(repo, ticketRef, core);
    } catch (e) {
      throw new Problem(`could not read the done tickets of ${ticketRef}: ${String(e.stderr ?? e.message).trim().split('\n')[0]}`, { cause: e });
    }
    const ticketRows = [];
    for (const tk of sources.scored) {
      const wt = openWorktree(repo, bench, tk.base, made);
      try {
        const facts = { tracked: wt.tracked, read: wt.read, config: wt.config, ...(wt.tracked.includes(`accord/tickets/${tk.id}.md`) ? { ticket: tk.id } : {}) };
        const graph = graphList(wt, tk.report, tk.base);
        ticketRows.push({ id: tk.id, base: tk.base, ...rescoreReply({ reply: tk.report, facts, truth: tk.truth, core, ...(graph === undefined ? {} : { graph }) }) });
      } finally {
        removeWorktree(repo, wt.dir);
      }
    }
    const truthRef = { ref, sha: git(repo, ['rev-parse', '--verify', ref + '^{commit}']).trim() };
    const target = path.join(repo, 'docs', 'benchmark', 'round-r2-rescore.md');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const graphInfo = gctx === undefined ? undefined : { version: gctx.version, notQueried: gctx.skipped.size };
    const tickets = { ref: ticketRef, done: sources.done, withoutScout: sources.withoutScout, rows: ticketRows, notScored: sources.notScored };
    fs.writeFileSync(target, rescoreReport({ source: { folder: slashed(folder), copied: COPIED, expected, replies, r3 }, truthRef, cap: core.CANDIDATE_CAP, samples: scored, rows, graph: graphInfo, tickets }));
    out.write('docs/benchmark/round-r2-rescore.md\n');
    return 0;
  } catch (e) {
    if (e instanceof Problem) return fail(e.message);
    throw e;
  } finally {
    for (const dir of made) removeWorktree(repo, dir);
    try { fs.rmdirSync(`${deps.mainBench(repo).bench}/rescore`); } catch { /* not empty or not there */ }
  }
}
