// Runner of round r3 (Phase 10.1): `node scripts/benchmark.mjs --round r3 ...`. Exit codes: 0 done, 1 a check failed (printed), 2 usage or environment (stderr).
// `--estimate [--size B]` is the dry run: it reads scripts/benchmark-rounds.json and packages/core/dist and nothing else.
// `--plan | --collect | --pending --part <part>` dispatch the parts whose agent only reads (scout, critic-approach, critic-plan, reviewer, final-reviewer, judge).
// accord calls no model: `--plan` prints the dispatch table, the session dispatches the rows, `--collect` reads the transcripts back, `--pending` lists what still has to run.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkR3, estimateR3, estimateText, r3Rows } from './r3-round.mjs';
import { describe, dispatchTable, matchNamed } from './round.mjs';
import { leakCheck, prepareReplay, removeReplay } from './r3-replay.mjs';
import { contaminated } from './r3-score.mjs';
import { READ_ONLY_PARTS, briefFor, itemText } from './r3-briefs.mjs';

const USAGE = 'usage: node scripts/benchmark.mjs --round r3 --estimate [--size A|B]\n'
  + '       node scripts/benchmark.mjs --round r3 --plan --part <part> [--cli <absolute path of a built cli.js>]\n'
  + '       node scripts/benchmark.mjs --round r3 --collect --part <part>\n'
  + '       node scripts/benchmark.mjs --round r3 --pending --part <part>\n'
  + `       <part> is one of ${READ_ONLY_PARTS.join(', ')}\n`;

const NAME = 'r3';
const HEX40 = /^[0-9a-f]{40}$/;
const GIT = { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] };
const slashed = (p) => String(p).replace(/\\/g, '/');
const minutes = (ms) => (ms / 60000).toFixed(1);

class Problem extends Error {}

/** A run is loaded when its wall-clock (first to last timestamp) exceeds its active time by more than half and by more than 2 minutes (the minutes Ruling: re-run, never adjust). */
export const isLoaded = (wallMs, activeMs) => wallMs - activeMs > 2 * 60000 && wallMs > 1.5 * activeMs;

// ---- state: <bench>/round-r3.json -----------------------------------------------------------------------------------------
const emptyState = () => ({ rows: {}, replays: {}, runs: {}, leftOut: {} });
function readState(file) {
  if (!fs.existsSync(file)) return emptyState();
  try { return { ...emptyState(), ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch (e) { throw new Problem(`${slashed(file)} does not parse: ${e.message}; restore it or remove it`, { cause: e }); }
}
// Written beside the file and renamed onto it, so a stop in the middle leaves the earlier state whole.
function saveState(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

// ---- the definition ---------------------------------------------------------------------------------------------------------
async function loadDef(repo) {
  const roundsFile = path.join(repo, 'scripts', 'benchmark-rounds.json');
  let rounds = {};
  if (fs.existsSync(roundsFile)) {
    try { rounds = JSON.parse(fs.readFileSync(roundsFile, 'utf8')).rounds ?? {}; } catch (e) { throw new Problem(`scripts/benchmark-rounds.json does not parse: ${e.message}`, { cause: e }); }
  }
  if (!Object.hasOwn(rounds, 'r3')) throw new Problem('no round r3 in scripts/benchmark-rounds.json');
  const coreFile = fileURLToPath(new URL('../packages/core/dist/index.js', import.meta.url));
  if (!fs.existsSync(coreFile)) throw new Problem('run npm run build first');
  const { AGENT_DEFAULTS } = await import(pathToFileURL(coreFile).href);
  const problems = checkR3(rounds.r3, AGENT_DEFAULTS);
  if (problems.length) throw new Problem(problems.join('\n'));
  return rounds.r3;
}

// ---- git and the accord CLI inside a replay -----------------------------------------------------------------------------
const gitIn = (dir, args) => execFileSync('git', ['-c', 'log.showSignature=false', '-c', 'core.autocrlf=false', ...args], { cwd: dir, ...GIT });
function cliRun(cli, cwd, args) {
  try { return { ok: true, out: execFileSync(process.execPath, [cli, ...args], { cwd, ...GIT }) }; } catch (e) { return { ok: false, why: String(e.stderr || e.stdout || e.message).trim() }; }
}
const commitExists = (dir, sha) => { try { gitIn(dir, ['cat-file', '-e', `${sha}^{commit}`]); return true; } catch { return false; } };

// Where the built work of a ticket starts in its replay: the sample's own `start`, else the `baseline:` of its plan (the one `--base` a version 2 review record accepts),
// else the newest commit whose subject says the plan is ready or the approach approved.
function buildStart(replay, sample) {
  if (HEX40.test(sample.start ?? '') && commitExists(replay, sample.start)) return sample.start;
  const planFile = path.join(replay, 'accord', 'tickets', sample.ticket, 'plan.md');
  if (fs.existsSync(planFile)) {
    const m = /^baseline:\s*["']?([0-9a-f]{7,40})/m.exec(fs.readFileSync(planFile, 'utf8'));
    if (m && commitExists(replay, m[1])) return m[1];
  }
  try {
    const sha = gitIn(replay, ['log', '--no-show-signature', '-1', '--format=%H', '--extended-regexp', `--grep=^(plan: ${sample.ticket} ready|approach: ${sample.ticket} (re-)?approved)`]).trim();
    if (sha) return sha;
  } catch { /* no history to search */ }
  return null;
}

// Changed lines (added plus removed) between `base` and HEAD of the replay.
function changedLines(replay, base) {
  let total = 0;
  for (const line of gitIn(replay, ['diff', '--numstat', '-z', '--no-renames', `${base}...HEAD`, '--']).split('\0')) {
    const m = /^(\d+|-)\t(\d+|-)\t/.exec(line);
    if (m) total += (m[1] === '-' ? 0 : Number(m[1])) + (m[2] === '-' ? 0 : Number(m[2]));
  }
  return total;
}
const FINAL_SPLIT = 1500; // review.md step 7: over about 1500 changed lines the final review is dispatched with lens integration

// ---- --plan ---------------------------------------------------------------------------------------------------------------
const needsHistory = (part) => part === 'reviewer' || part === 'final-reviewer';

async function planPart({ repo, def, part, cliArg, deps }) {
  const approved = def.approved;
  if (approved === undefined || approved === null || typeof approved !== 'object') throw new Problem('the r3 entry has no approved: the owner approves the estimate and the sample list at plan 08 before any run is planned');
  const { main, bench } = deps.mainBench(repo);
  process.stdout.write(`bench root: ${bench}\n`);
  const p = def.parts[part];
  if (!p) throw new Problem(`part ${part} is not in the r3 entry`);
  const cli = cliArg ?? fileURLToPath(new URL('../packages/cli/dist/cli.js', import.meta.url));
  if (!fs.existsSync(cli)) throw new Problem(`${slashed(cli)} is missing; run npm run build first`);
  const numbers = part === 'reviewer' && approved.size === 'B' && Array.isArray(p.samplesB) ? p.samplesB : p.samples;
  if (!Array.isArray(numbers) || !numbers.length) throw new Problem(`part ${part} lists no samples`);
  const listFile = path.join(repo, 'scripts', 'benchmark-samples-r3.json');
  if (!fs.existsSync(listFile)) throw new Problem('scripts/benchmark-samples-r3.json is missing');
  let list;
  try { list = JSON.parse(fs.readFileSync(listFile, 'utf8')).samples ?? []; } catch (e) { throw new Problem(`scripts/benchmark-samples-r3.json does not parse: ${e.message}`, { cause: e }); }

  const stateFile = `${bench}/round-r3.json`;
  const state = readState(stateFile);
  state.leftOut[part] = {};
  const leave = (n, why) => { state.leftOut[part][n] = why; process.stdout.write(`left out: ${part} ${n}: ${why}\n`); };
  const side = new Map();
  const kept = [];
  for (const n of [...numbers].sort((a, b) => a - b)) {
    const sample = list.find((s) => s.part === part && s.n === n);
    if (!sample) { leave(n, `no sample ${n} of part ${part}`); continue; }
    try {
      side.set(n, prepareSample({ sample, part, main, bench, cli, state, stateFile }));
      kept.push(sample);
    } catch (e) {
      leave(n, e instanceof Problem ? e.message : String(e?.message ?? e).split('\n').slice(0, 3).join(' '));
    }
  }
  if (!kept.length) { saveState(stateFile, state); throw new Problem('no sample left'); }

  // The rows: one per sample and arm (r3Rows), and under V2-03 one more of the default arm under lens both for each intent sample marked v203.
  const dflt = p.arms.find((a) => a.default === true);
  const base = r3Rows(def, part, kept.map((s) => ({ n: s.n, ticket: s.ticket })));
  const rows = [];
  for (const r of base) {
    const sample = kept.find((s) => s.n === r.n);
    const own = side.get(r.n);
    const lens = part === 'reviewer' ? sample.lens : part === 'final-reviewer' ? own.finalLens : undefined;
    rows.push({ ...r, ...(lens ? { lens } : {}), replay: own.replay });
    if (part === 'reviewer' && approved.v203 === true && sample.v203 === true && r.model === dflt.model && r.effort === dflt.effort) {
      rows.push({ ...r, tag: `${r.tag}-both`, lens: 'both', v203: true, replay: own.replay });
    }
  }
  fs.mkdirSync(`${bench}/briefs/r3`, { recursive: true });
  for (const r of rows) {
    const sample = kept.find((s) => s.n === r.n);
    const own = side.get(r.n);
    const text = briefFor(part, sample, { replay: own.replay, lens: r.lens, inputPath: own.inputPath, packagePath: own.packagePath, itemPath: own.itemPath, ledgerPath: own.ledgerPath, conventionsPath: own.conventionsPath });
    r.prompt = `${bench}/briefs/r3/${r.tag}.md`;
    fs.writeFileSync(r.prompt, text);
    r.prepared = own.prepared;
  }
  for (const [tag, r] of Object.entries(state.rows)) if (r.part === part) delete state.rows[tag];
  for (const r of rows) state.rows[r.tag] = r;
  saveState(stateFile, state);
  process.stdout.write(dispatchTable(rows, NAME));
  process.stdout.write("Dispatch every row: description, subagent_type, model and effort as shown, and the prompt file's text as the prompt.\n");
  return 0;
}

// One sample: its replay (made, or the one the state already holds), the leak check, and the files its brief names outside the replay.
// Returns what the brief and the rows need; throws a Problem with the reason when the sample is left out.
function prepareSample({ sample, part, main, bench, cli, state, stateFile }) {
  const id = sample.ticket;
  const key = `${part}-${sample.n}`;
  const dir = `${bench}/r3/${key}`;
  const inside = path.relative(path.resolve(main), path.resolve(dir));
  if (inside === '' || (!inside.startsWith('..') && !path.isAbsolute(inside))) throw new Problem(`replay ${dir} would sit inside ${main}`);
  if (!HEX40.test(sample.base ?? '')) throw new Problem(`base ${JSON.stringify(sample.base)} is not 40 hex characters`);
  if (!['snapshot', 'history'].includes(sample.mode)) throw new Problem(`mode ${JSON.stringify(sample.mode)} is not snapshot or history`);

  let rec = state.replays[key];
  if (rec && !fs.existsSync(rec.dir)) { delete state.replays[key]; rec = undefined; }
  const reused = rec !== undefined;
  if (!reused) {
    if (fs.existsSync(dir)) throw new Problem(`${dir} exists and the state holds no record of it; remove it with removeReplay or choose another bench root`);
    // The part's own removals: an approach critic never holds the plan, a plan critic never holds its own record.
    const extra = part === 'critic-approach' ? [`accord/tickets/${id}/plan.md`, `accord/tickets/${id}/plan-review.md`] : part === 'critic-plan' ? [`accord/tickets/${id}/plan-review.md`] : [];
    const remove = [...new Set([...(sample.remove ?? []), ...extra])];
    const made = prepareReplay(main, { dir, ticket: id, base: sample.base, mode: sample.mode, remove, apply: sample.apply ?? [], cli, setup: needsHistory(part), sync: false });
    const found = leakCheck(made.dir, (sample.known ?? []).map((k) => String(k.text ?? '').slice(0, 60)).filter((t) => t !== ''));
    if (found.length) {
      removeReplay(made.dir);
      throw new Problem(`the replay holds the known text: ${found.map((t) => JSON.stringify(t)).join('; ')}`);
    }
    rec = { dir: made.dir, base: made.base, head: made.head, mode: made.mode, preparedAt: new Date().toISOString() };
    state.replays[key] = rec;
    saveState(stateFile, state);
  }
  const replay = rec.dir;
  const own = { replay, prepared: Date.parse(rec.preparedAt) };
  const ledger = path.join(replay, 'accord', 'tickets', id, 'ledger.md');
  if (fs.existsSync(ledger)) own.ledgerPath = slashed(ledger);

  const filesDir = `${bench}/files/r3/${key}`;
  if (part === 'scout' || part === 'critic-approach' || part === 'critic-plan') {
    // The input file `accord related` writes for the agent, as the skill's dispatch gives it; a command that fails leaves it out of the brief, and the state says why.
    const forWhom = part === 'scout' ? 'scout' : 'critic';
    if (rec.inputs === undefined) {
      const r = cliRun(cli, replay, ['related', id, '--for', forWhom, '--out', `${forWhom}-input.md`]);
      const file = r.ok ? /^file:\s*(.+)$/m.exec(r.out)?.[1]?.trim() : undefined;
      rec.inputs = file ? { related: slashed(path.resolve(replay, file)) } : { related: null, why: r.ok ? 'no file: line printed' : r.why };
      saveState(stateFile, state);
    }
    if (rec.inputs.related) own.inputPath = rec.inputs.related;
  } else if (part === 'reviewer' || part === 'final-reviewer') {
    const start = buildStart(replay, sample);
    if (!start) throw new Problem('no build start found: the sample has no start, its plan no baseline and its history no plan-ready commit');
    const packagePath = `${filesDir}/package.md`;
    if (!reused || !fs.existsSync(packagePath)) {
      const r = cliRun(cli, replay, ['review-package', id, '--base', start]);
      if (!r.ok) throw new Problem(`review-package ${id} --base ${start} failed: ${r.why}`);
      fs.mkdirSync(filesDir, { recursive: true });
      fs.writeFileSync(packagePath, r.out);
    }
    own.packagePath = packagePath;
    if (part === 'final-reviewer') own.finalLens = changedLines(replay, start) > FINAL_SPLIT ? 'integration' : 'both';
  } else if (part === 'judge') {
    fs.mkdirSync(filesDir, { recursive: true });
    own.itemPath = `${filesDir}/item.md`;
    fs.writeFileSync(own.itemPath, itemText(sample));
    const conventions = path.join(replay, 'accord', 'product', 'conventions.md');
    if (fs.existsSync(conventions)) own.conventionsPath = slashed(conventions);
  }
  return own;
}

// ---- --collect ------------------------------------------------------------------------------------------------------------
// The record kept of one run: its reply, usage, first and last timestamp, active time, turns, and every read, edit, search and command.
function recordOf(run, row, bench) {
  const wall = run.start != null && run.end != null ? run.end - run.start : 0;
  const paths = (list) => (list ?? []).map((x) => ({ path: x.path }));
  const reads = paths(run.reads), edits = paths(run.edits), searches = paths(run.searches);
  const commands = (run.commands ?? []).map((c) => ({ command: c.command, ts: c.ts }));
  return {
    id: run.id, start: run.start, end: run.end, ms: run.ms, wall, loaded: isLoaded(wall, run.ms), usage: run.usage, reply: run.lastText, turns: run.turns.length,
    reads, edits, searches, commands,
    contaminated: contaminated({ reads, edits, searches, commands }, { root: row.replay, allowed: [`${bench}/files/r3/${row.part}-${row.n}`, `${bench}/briefs/r3`], later: [] }),
  };
}
const clean = (rec) => rec !== undefined && !rec.loaded && rec.contaminated.length === 0;

function collectPart({ repo, part, deps }) {
  const { main, bench } = deps.mainBench(repo);
  process.stdout.write(`bench root: ${bench}\n`);
  const stateFile = `${bench}/round-r3.json`;
  const state = readState(stateFile);
  const all = Object.values(state.rows).filter((r) => r.part === part);
  if (!all.length) throw new Problem(`run --round r3 --plan --part ${part} first`);
  // A row whose saved run is clean stays as it is: its counted run is never replaced by a better match.
  const open = all.filter((r) => !clean(state.runs[r.tag]));
  const slurp = (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : undefined);
  let pool = deps.readSessions(deps.transcriptDirs(main)).runs;
  const bad = new Map(open.map((r) => [r.tag, []]));
  const rowOf = new Map(open.map((r) => [r.tag, r]));
  let match;
  // A loaded or contaminated run does not count: it leaves the pool and the next run of its description is considered (a re-run).
  for (;;) {
    match = matchNamed(open, pool, NAME, slurp);
    let removed = false;
    for (const [tag, run] of match.counted) {
      const rec = recordOf(run, rowOf.get(tag), bench);
      if (clean(rec)) continue;
      bad.get(tag).push(rec);
      pool = pool.filter((x) => x.id !== run.id);
      removed = true;
    }
    if (!removed) break;
  }
  const lines = [];
  for (const row of open) {
    const prev = state.runs[row.tag];
    const run = match.counted.get(row.tag);
    const found = [...bad.get(row.tag)];
    // Earlier records of this row stay: the bad ones found now, the ones a previous collect saved, and a saved bad run a clean one now replaces.
    const kept = [...(prev?.superseded ?? []), ...(prev && !clean(prev) ? [{ ...prev, superseded: undefined }] : [])];
    const seen = new Set();
    const earlier = [...kept, ...found].filter((x) => (seen.has(x.id) ? false : (seen.add(x.id), true)));
    let current;
    if (run) current = recordOf(run, row, bench);
    else if (found.length) current = found.sort((a, b) => (b.start ?? 0) - (a.start ?? 0))[0];
    if (!current) continue;
    state.runs[row.tag] = { ...current, superseded: earlier.filter((x) => x.id !== current.id) };
    if (!clean(current)) {
      const why = [...(current.loaded ? [`loaded: ${minutes(current.wall)} min wall-clock against ${minutes(current.ms)} min active`] : []), ...(current.contaminated.length ? [`contaminated: ${current.contaminated.join('; ')}`] : [])];
      lines.push(`  ${row.tag}: run ${current.id} is not counted (${why.join('; ')})`);
    }
  }
  const reasons = match.notCounted.filter((x) => !/^no run described/.test(x.reason));
  for (const x of reasons) lines.push(`  ${x.tag}: ${x.reason}`);
  saveState(stateFile, state);
  const counted = all.filter((r) => clean(state.runs[r.tag])).length;
  if (lines.length) process.stdout.write(lines.join('\n') + '\n');
  process.stdout.write(`counted: ${counted} of ${all.length}; not counted: ${lines.length}\n`);
  return 0;
}

// ---- --pending ------------------------------------------------------------------------------------------------------------
function pendingPart({ repo, part, deps }) {
  const { bench } = deps.mainBench(repo);
  process.stdout.write(`bench root: ${bench}\n`);
  const state = readState(`${bench}/round-r3.json`);
  const rows = Object.values(state.rows).filter((r) => r.part === part);
  if (!rows.length) throw new Problem(`run --round r3 --plan --part ${part} first`);
  const open = rows.filter((r) => !clean(state.runs[r.tag]));
  const quiet = (s) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
  const reason = (r) => {
    const rec = state.runs[r.tag];
    if (!rec) return '-';
    return [...(rec.loaded ? [`loaded: ${minutes(rec.wall)} min wall-clock against ${minutes(rec.ms)} min active`] : []), ...(rec.contaminated.length ? [`contaminated: ${rec.contaminated.join('; ')}`] : [])].join('; ') || '-';
  };
  const header = dispatchTable([], NAME).split('\n').slice(0, 2);
  const table = [...header, ...open.map((r) => `| ${describe(r.tag, NAME)} | ${r.agent} | ${r.model} | ${r.effort} | ${r.prompt} | ${quiet(reason(r))} |`)];
  process.stdout.write(table.join('\n') + '\n');
  process.stdout.write(`pending rows: ${open.length}\n`);
  return 0;
}

// ---- entry ----------------------------------------------------------------------------------------------------------------
export async function r3Main(args, { repo, deps }) {
  const err = (m) => { process.stderr.write(m.endsWith('\n') ? m : m + '\n'); return 2; };
  try {
    if (args[0] === '--estimate') {
      let size = 'A';
      const rest = args.slice(1);
      if (rest.length) {
        if (rest.length !== 2 || rest[0] !== '--size' || !['A', 'B'].includes(rest[1])) return err(USAGE);
        size = rest[1];
      }
      const def = await loadDef(repo);
      process.stdout.write(estimateText(estimateR3(def, { size })));
      return 0;
    }
    if (!['--plan', '--collect', '--pending'].includes(args[0])) return err(USAGE);
    let part, cliArg;
    const rest = args.slice(1);
    for (let i = 0; i < rest.length; i += 2) {
      if (rest[i] === '--part' && rest[i + 1] !== undefined && part === undefined) part = rest[i + 1];
      else if (args[0] === '--plan' && rest[i] === '--cli' && rest[i + 1] !== undefined && cliArg === undefined) cliArg = rest[i + 1];
      else return err(USAGE);
    }
    if (!READ_ONLY_PARTS.includes(part)) return err(`part ${part ?? '(none)'} is not one of ${READ_ONLY_PARTS.join(', ')}\n${USAGE}`);
    if (cliArg !== undefined && !path.isAbsolute(cliArg)) return err('--cli must be an absolute path');
    if (args[0] === '--plan') return await planPart({ repo, def: await loadDef(repo), part, cliArg: cliArg === undefined ? undefined : slashed(cliArg), deps });
    return (args[0] === '--collect' ? collectPart : pendingPart)({ repo, part, deps });
  } catch (e) {
    if (e instanceof Problem) return err(e.message);
    throw e;
  }
}
