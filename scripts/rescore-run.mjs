// Runner of the free re-score (Phase 9 plan 07, D-12, D-13): `node scripts/benchmark.mjs --round r2-scout --rescore <transcripts folder>`. Exit codes: 0 done, 1 a check failed (printed), 2 usage or environment (stderr).
// It reads the saved replies with `deps.readSessions`, makes one detached git worktree per distinct base under `<bench root>/rescore/<base 12>` (removed again, also when the run fails), scores every reply with scripts/rescore.mjs
// and writes docs/benchmark/round-r2-rescore.md. accord calls no model: nothing here dispatches an agent or starts one.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { R2_EXPECTED, checkR2Counts, r2Replies, r3Replies, reconcile, rescoreReply, rescoreReport } from './rescore.mjs';

const USAGE = 'usage: node scripts/benchmark.mjs --round r2-scout --rescore <transcripts folder>\n';
const HEX40 = /^[0-9a-f]{40}$/;
const COPIED = '2026-11-27'; // the date the owner copied the r2-scout transcripts to the folder this run reads
const R3_ROUND = 'docs/benchmark/round-r3.json';
const R3_SAMPLES = 'scripts/benchmark-samples-r3.json';
const slashed = (p) => String(p).replace(/\\/g, '/');
const lines = (z) => z.split('\0').filter((l) => l !== '');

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

// A detached worktree of `base` under `<bench>/rescore/<base 12>` and the facts read there (tracked list, file text through a cache, the base's config). The caller removes it in `finally`.
function openWorktree(repo, bench, base, made) {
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
  const tracked = lines(git(dir, ['ls-files', '-z']));
  const cache = new Map();
  const read = (paths) => paths.map((p) => {
    if (cache.has(p)) return cache.get(p);
    let text;
    try { text = fs.readFileSync(path.join(dir, ...p.split('/')), 'utf8'); } catch { text = undefined; }
    cache.set(p, text);
    return text;
  });
  const config = tracked.includes('accord/config.yml') ? read(['accord/config.yml'])[0] : undefined;
  return { dir, tracked, read, config };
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

export async function rescoreMain(args, { repo, deps, expected = R2_EXPECTED, out = process.stdout, err = process.stderr }) {
  const fail = (m) => { err.write(m.endsWith('\n') ? m : m + '\n'); return 2; };
  if (args.length !== 2 || args[0] !== '--rescore' || args[1] === '' || args[1].startsWith('--')) return fail(USAGE);
  const folder = path.resolve(args[1]);
  if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) return fail(`${slashed(folder)} is not a folder`);
  const coreFile = fileURLToPath(new URL('../packages/core/dist/index.js', import.meta.url));
  if (!fs.existsSync(coreFile)) return fail('run npm run build first');
  const core = await import(pathToFileURL(coreFile).href);
  const made = [];
  try {
    const samples = scoutSamples(repo);
    const { bench } = deps.mainBench(repo);
    const ref = deps.defaultRef(repo);
    if (!ref) return fail('the repository has no origin/main or main to read the tickets from');
    const { runs } = deps.readSessions([folder]);
    const replies = r2Replies(runs);
    const problems = checkR2Counts(replies, expected);
    if (problems.length) return fail(`the replies found in ${slashed(folder)} do not match the expected counts:\n${problems.join('\n')}`);
    // round r3: the round file and its samples file are read when both are there
    let r3 = { file: R3_ROUND, replies: [], note: `not re-scored: ${R3_ROUND} or ${R3_SAMPLES} is not in this checkout` };
    let r3Samples = [];
    if (fs.existsSync(path.join(repo, R3_ROUND)) && fs.existsSync(path.join(repo, R3_SAMPLES))) {
      const list = readJson(path.join(repo, R3_SAMPLES), R3_SAMPLES);
      r3Samples = (Array.isArray(list.samples) ? list.samples : []).filter((s) => s.part === 'scout');
      r3 = { file: R3_ROUND, replies: r3Replies(readJson(path.join(repo, R3_ROUND), R3_ROUND)) };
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
        const wt = openWorktree(repo, bench, sample.base, made);
        try {
          let old = null;
          try { old = deps.truthOf(repo, sample.ticket, sample.base) ?? null; } catch { old = null; }
          const recon = reconcile({ ticket: sample.ticket, commits: ticketCommits(core, repo, ref, sample.ticket), tracked: wt.tracked, old, core });
          scored.push({ set, n, ticket: sample.ticket, base: sample.base, recon });
          if (recon.source === null) continue;
          const facts = { tracked: wt.tracked, read: wt.read, config: wt.config, ...(sample.ticket && wt.tracked.includes(`accord/tickets/${sample.ticket}.md`) ? { ticket: sample.ticket } : {}) };
          for (const r of all.filter((x) => x.n === n)) rows.push({ ...r, ticket: sample.ticket, ...rescoreReply({ reply: r.reply, facts, truth: recon.truth, core }) });
        } finally {
          removeWorktree(repo, wt.dir);
        }
      }
    }
    const truthRef = { ref, sha: git(repo, ['rev-parse', '--verify', ref + '^{commit}']).trim() };
    const target = path.join(repo, 'docs', 'benchmark', 'round-r2-rescore.md');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, rescoreReport({ source: { folder: slashed(folder), copied: COPIED, expected, replies, r3 }, truthRef, cap: core.CANDIDATE_CAP, samples: scored, rows }));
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
