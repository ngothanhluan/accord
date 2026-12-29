// Runner of round r3 (Phase 10.1): `node scripts/benchmark.mjs --round r3 ...`. Exit codes: 0 done, 1 a check failed (printed), 2 usage or environment (stderr).
// `--estimate [--size B]` is the dry run: it reads scripts/benchmark-rounds.json and packages/core/dist and nothing else.
// `--plan | --collect | --pending --part <part>` dispatch every part: the ones whose agent only reads (scout, critic-approach, critic-plan, reviewer, final-reviewer, judge) share one replay per sample,
// the writers (planner, executor, verifier) get one replay per row and, at `--collect`, the deterministic check D-14 reads (the executor's task tests, `accord gate plan`, the verifier's criterion,
// the scout's check and score). `--step-up --part executor|scout` prints the conditional arms' rows (D-15, D-20) for the samples whose collected check says the arm below failed;
// `--followup --part planner|executor` prints one check row per counted run. `--judge --part <part>` prints three model-judge rows per counted result and known defect (Discretion Ruling).
// accord calls no model: `--plan` prints the dispatch table, the session dispatches the rows, `--collect` reads the transcripts back, `--pending` lists what still has to run.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, execSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { R3_DEFAULTS, checkR3, estimateR3, estimateText, r3Rows, stepUpRows } from './r3-round.mjs';
import { SCOUT_MEASURES, describe, dispatchTable, exitState, matchNamed, scoreScout } from './round.mjs';
import { MARKER, leakCheck, prepareReplay, removeReplay } from './r3-replay.mjs';
import { contaminated, findingsOf, majority, majorityLabel, modelLabelOf, modelVerdictOf, precheck } from './r3-score.mjs';
import { partSection, r3Json, r3Report } from './r3-report.mjs';
import { ALL_PARTS, WRITER_PARTS, briefFor, buildCompareBrief, followupBrief, itemText, labelBrief, modelJudgeBrief } from './r3-briefs.mjs';

const USAGE = 'usage: node scripts/benchmark.mjs --round r3 --estimate [--size A|B]\n'
  + '       node scripts/benchmark.mjs --round r3 --plan --part <part> [--cli <absolute path of a built cli.js>]\n'
  + '       node scripts/benchmark.mjs --round r3 --collect --part <part>\n'
  + '       node scripts/benchmark.mjs --round r3 --pending --part <part>\n'
  + '       node scripts/benchmark.mjs --round r3 --step-up --part executor|scout [--cli <absolute path of a built cli.js>]\n'
  + '       node scripts/benchmark.mjs --round r3 --followup --part planner|executor [--cli <absolute path of a built cli.js>]\n'
  + '       node scripts/benchmark.mjs --round r3 --judge --part <part> [--label]\n'
  + '       node scripts/benchmark.mjs --round r3 --build <ticket> --plan [--cli <absolute path of a built cli.js>] | --collect | --judge\n'
  + '       node scripts/benchmark.mjs --round r3 --reset-replay <tag>    (the replay of a writer row back to its claim commit, before a re-run)\n'
  + '       node scripts/benchmark.mjs --round r3 --score --part <part>   (one part\'s section to stdout, nothing written)\n'
  + '       node scripts/benchmark.mjs --round r3                        (writes docs/benchmark/round-r3.md and round-r3.json)\n'
  + `       <part> is one of ${ALL_PARTS.join(', ')}\n`;

const NAME = 'r3';
const HEX40 = /^[0-9a-f]{40}$/;
const GIT = { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] };
const slashed = (p) => String(p).replace(/\\/g, '/');
const minutes = (ms) => (ms / 60000).toFixed(1);

class Problem extends Error {}

// A row made after the dispatch of its part: a step-up arm, a follow-up check, a model-judge or a labelling row. A re-run of --plan keeps them; the part's own logic ignores them.
const derived = (r) => r.stepUp || r.followup || r.modelJudge || r.labelRow;
// A step-up row is a run of its part like a base row: it is collected and checked the same way (its check is stored; the report keeps it out of the quality comparison as a conditional arm).
const ownCheck = (r) => r.followup || r.modelJudge || r.labelRow;

/** A run is loaded when its wall-clock (first to last timestamp) exceeds its active time by more than half and by more than 2 minutes (the minutes Ruling: re-run, never adjust). */
export const isLoaded = (wallMs, activeMs) => wallMs - activeMs > 2 * 60000 && wallMs > 1.5 * activeMs;

// ---- state: <bench>/round-r3.json -----------------------------------------------------------------------------------------
const emptyState = () => ({ rows: {}, replays: {}, runs: {}, checks: {}, leftOut: {}, verdicts: {}, labels: {}, falseSamples: [], builds: {}, collectNotes: {} });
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

// ---- a re-run of a writer row starts in a clean replay (10.1-23, review CR-01) ---------------------------------------------
// A writer row owns its replay and a re-run of the row (its earlier run was loaded, contaminated or refused) would start on top of the earlier run's commits, files and reports.
// `--reset-replay <tag>` puts the replay back at its claim commit; --plan, --collect and --pending name it for every row that needs it.
const resetCommand = (tag) => `node scripts/benchmark.mjs --round r3 --reset-replay ${tag}`;
function needsReset(state, tag) {
  const rec = state.replays[tag], saved = state.runs[tag];
  if (!rec || !saved || !isWriter(rec.part ?? state.rows[tag]?.part)) return false;
  const bad = saved.loaded || (saved.contaminated ?? []).length > 0 || saved.refused === true;
  return bad && !(rec.resetFor ?? []).includes(saved.id);
}

// `git reset --hard <claim commit>` and `git clean -fdx` (ignored files such as .accord-reports included, `node_modules` kept: the setup is not run again) in the replay of `tag`,
// only when the replay's own `.git/accord-bench-r3` names that folder and the folder is itself the root of its repository.
function resetPart({ tag, deps, repo }) {
  const { bench } = deps.mainBench(repo);
  const stateFile = `${bench}/round-r3.json`;
  const state = readState(stateFile);
  const rec = state.replays[tag];
  if (!rec) throw new Problem(`no replay is recorded for ${tag}: it is a row tag of --plan --part <writer part>`);
  const part = rec.part ?? state.rows[tag]?.part;
  if (!isWriter(part)) throw new Problem(`${tag} is a row of ${part ?? 'a part'} whose replay is shared and read-only: only the replay of a writer row (${WRITER_PARTS.join(', ')}) is reset`);
  if (!HEX40.test(rec.head ?? '')) throw new Problem(`the state holds no claim commit for the replay of ${tag}`);
  const dir = slashed(path.resolve(rec.dir));
  let named;
  try { named = fs.readFileSync(path.join(dir, '.git', MARKER), 'utf8'); } catch { /* no marker */ }
  if (named !== dir) throw new Problem(`${dir} holds no bench marker (${MARKER}) naming it; nothing was reset`);
  let top = '';
  try { top = slashed(path.resolve(gitIn(dir, ['rev-parse', '--show-toplevel']).trim())); } catch { /* not a repository */ }
  if (top.toLowerCase() !== dir.toLowerCase()) throw new Problem(`${dir} is not the root of its own repository; nothing was reset`);
  gitIn(dir, ['reset', '--hard', '-q', rec.head]);
  gitIn(dir, ['clean', '-fdxq', '-e', 'node_modules']);
  const saved = state.runs[tag];
  rec.resetFor = [...new Set([...(rec.resetFor ?? []), ...(saved ? [saved.id, ...(saved.superseded ?? []).map((x) => x.id)] : [])])];
  rec.resets = (rec.resets ?? 0) + 1;
  rec.resetAt = new Date().toISOString();
  saveState(stateFile, state);
  process.stdout.write(`bench root: ${bench}\nreset: ${tag}: ${dir} is at ${rec.head}; untracked and ignored files are removed (node_modules is kept)\n`);
  return 0;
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
  const problems = checkR3(rounds.r3, R3_DEFAULTS);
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

// ---- shared by every mode: the sample list, the CLI, a replay, a brief's inputs --------------------------------------------
const isWriter = (part) => WRITER_PARTS.includes(part);
// The parts whose agent runs the repository's tests or builds it: their replay runs the `setup:` commands of its own config.
const needsSetup = (part) => part === 'reviewer' || part === 'final-reviewer' || part === 'executor' || part === 'verifier';
const armKey = (a) => `${a.model} ${a.effort}`;
const msgOf = (e) => (e instanceof Problem ? e.message : String(e?.message ?? e).split('\n').slice(0, 3).join(' '));
// The commits of the record that hold the answer: a writer run that names one in a command is contaminated (the replay holds none of them).
const laterOf = (sample) => [sample.done, sample.firstPlan, sample.fix].filter((x) => HEX40.test(x ?? '') && x !== sample.base);

function loadSamples(repo) {
  const listFile = path.join(repo, 'scripts', 'benchmark-samples-r3.json');
  if (!fs.existsSync(listFile)) throw new Problem('scripts/benchmark-samples-r3.json is missing');
  try { return JSON.parse(fs.readFileSync(listFile, 'utf8')).samples ?? []; } catch (e) { throw new Problem(`scripts/benchmark-samples-r3.json does not parse: ${e.message}`, { cause: e }); }
}
function cliPath(cliArg) {
  const cli = cliArg ?? fileURLToPath(new URL('../packages/cli/dist/cli.js', import.meta.url));
  if (!fs.existsSync(cli)) throw new Problem(`${slashed(cli)} is missing; run npm run build first`);
  return cli;
}
const configOf = (dir) => { try { return parseYaml(fs.readFileSync(path.join(dir, 'accord', 'config.yml'), 'utf8')) ?? {}; } catch { return {}; } };

// A replay's spec is checked before anything is made: outside the main checkout, a 40-hex base, a mode.
function checkSpec(sample, dir, main) {
  const inside = path.relative(path.resolve(main), path.resolve(dir));
  if (inside === '' || (!inside.startsWith('..') && !path.isAbsolute(inside))) throw new Problem(`replay ${dir} would sit inside ${main}`);
  if (!HEX40.test(sample.base ?? '')) throw new Problem(`base ${JSON.stringify(sample.base)} is not 40 hex characters`);
  if (!['snapshot', 'history'].includes(sample.mode)) throw new Problem(`mode ${JSON.stringify(sample.mode)} is not snapshot or history`);
}

// The replay of `key` (made, or the one the state already holds) and whether it was already there. A replay that holds a known text is removed and refused.
function makeReplay({ sample, key, dir, extra = [], setup, main, cli, state, stateFile, meta = {} }) {
  let rec = state.replays[key];
  if (rec && !fs.existsSync(rec.dir)) { delete state.replays[key]; rec = undefined; }
  if (rec) return { rec, reused: true };
  if (fs.existsSync(dir)) throw new Problem(`${dir} exists and the state holds no record of it; remove it with removeReplay or choose another bench root`);
  const remove = [...new Set([...(sample.remove ?? []), ...extra])];
  const made = prepareReplay(main, { dir, ticket: sample.ticket, base: sample.base, mode: sample.mode, remove, apply: sample.apply ?? [], cli, setup, sync: false });
  const found = leakCheck(made.dir, (sample.known ?? []).map((k) => String(k.text ?? '').slice(0, 60)).filter((t) => t !== ''));
  if (found.length) {
    removeReplay(made.dir);
    throw new Problem(`the replay holds the known text: ${found.map((t) => JSON.stringify(t)).join('; ')}`);
  }
  rec = { dir: made.dir, base: made.base, head: made.head, mode: made.mode, preparedAt: new Date().toISOString(), ...meta };
  state.replays[key] = rec;
  saveState(stateFile, state);
  return { rec, reused: false };
}

// The input file `accord related <id> --for <whom> --out <whom>-input.md` writes for the agent, as the skill's dispatch gives it; a command that fails leaves it out of the brief, and the state says why.
function relatedInput({ rec, cli, replay, id, whom, state, stateFile }) {
  if (rec.inputs === undefined) {
    const r = cliRun(cli, replay, ['related', id, '--for', whom, '--out', `${whom}-input.md`]);
    const file = r.ok ? /^file:\s*(.+)$/m.exec(r.out)?.[1]?.trim() : undefined;
    rec.inputs = file ? { related: slashed(path.resolve(replay, file)) } : { related: null, why: r.ok ? 'no file: line printed' : r.why };
    saveState(stateFile, state);
  }
  return rec.inputs.related ?? undefined;
}

// ---- --plan ---------------------------------------------------------------------------------------------------------------
async function planPart({ repo, def, part, cliArg, deps }) {
  const approved = def.approved;
  if (approved === undefined || approved === null || typeof approved !== 'object') throw new Problem('the r3 entry has no approved: the owner approves the estimate and the sample list at plan 08 before any run is planned');
  const { main, bench } = deps.mainBench(repo);
  process.stdout.write(`bench root: ${bench}\n`);
  const p = def.parts[part];
  if (!p) throw new Problem(`part ${part} is not in the r3 entry`);
  const cli = cliPath(cliArg);
  let numbers = part === 'reviewer' && approved.size === 'B' && Array.isArray(p.samplesB) ? p.samplesB : p.samples;
  if (!Array.isArray(numbers) || !numbers.length) throw new Problem(`part ${part} lists no samples`);
  let list = loadSamples(repo);

  const stateFile = `${bench}/round-r3.json`;
  const state = readState(stateFile);
  state.leftOut[part] = {};
  // D-17: the judge also gets, as samples, reviewer findings this benchmark's own runs showed false.
  if (part === 'judge' && p.sizeFalse !== undefined) {
    const made = planFalseSamples(p, state, list);
    numbers = [...numbers, ...made.map((x) => x.n)];
    list = [...list, ...made];
  }
  const leave = (n, why) => {
    state.leftOut[part][n] = state.leftOut[part][n] ? `${state.leftOut[part][n]}; ${why}` : why;
    process.stdout.write(`left out: ${part} ${n}: ${why}\n`);
  };
  const writer = isWriter(part);
  const side = new Map(); // a reader part: by sample number; a writer part: by row tag (each row has its own replay)
  const kept = [];
  const rows = [];
  for (const n of [...numbers].sort((a, b) => a - b)) {
    const sample = list.find((s) => s.part === part && s.n === n);
    if (!sample) { leave(n, `no sample ${n} of part ${part}`); continue; }
    if (writer) {
      let any = false;
      for (const r of r3Rows(def, part, [{ n, ticket: sample.ticket }])) {
        try {
          const own = prepareWriter({ sample, part, row: r, main, bench, cli, state, stateFile });
          side.set(r.tag, own);
          if (needsReset(state, r.tag)) process.stdout.write(`reset: ${r.tag}: the replay holds the work of its earlier run (${whyNot(state.runs[r.tag]).join('; ')}); run ${resetCommand(r.tag)} before it is dispatched again\n`);
          rows.push({ ...r, replay: own.replay, cli, later: laterOf(sample) });
          any = true;
        } catch (e) { leave(n, `${r.tag}: ${msgOf(e)}`); }
      }
      if (any) kept.push(sample);
      continue;
    }
    try {
      side.set(n, prepareSample({ sample, part, main, bench, cli, state, stateFile }));
      kept.push(sample);
    } catch (e) { leave(n, msgOf(e)); }
  }
  if (!kept.length) { saveState(stateFile, state); throw new Problem('no sample left'); }

  // A reader part: one row per sample and arm (r3Rows), and under V2-03 one more of the default arm under lens both for each intent sample marked v203.
  if (!writer) {
    const dflt = p.arms.find((a) => a.default === true);
    const base = r3Rows(def, part, kept.map((s) => ({ n: s.n, ticket: s.ticket })));
    for (const r of base) {
      const sample = kept.find((s) => s.n === r.n);
      const own = side.get(r.n);
      const lens = part === 'reviewer' ? sample.lens : part === 'final-reviewer' ? own.finalLens : undefined;
      rows.push({ ...r, ...(lens ? { lens } : {}), replay: own.replay });
      if (part === 'reviewer' && approved.v203 === true && sample.v203 === true && r.model === dflt.model && r.effort === dflt.effort) {
        rows.push({ ...r, tag: `${r.tag}-both`, lens: 'both', v203: true, replay: own.replay });
      }
    }
  }
  fs.mkdirSync(`${bench}/briefs/r3`, { recursive: true });
  for (const r of rows) {
    const sample = kept.find((s) => s.n === r.n);
    const own = side.get(writer ? r.tag : r.n);
    r.prompt = `${bench}/briefs/r3/${r.tag}.md`;
    fs.writeFileSync(r.prompt, briefFor(part, sample, { ...own, lens: r.lens, cli }));
    r.prepared = own.prepared;
  }
  // The conditional rows and the follow-up checks of the part stay: they were made from collected runs, and --step-up and --followup make them again.
  for (const [tag, r] of Object.entries(state.rows)) if (r.part === part && !derived(r)) delete state.rows[tag];
  for (const r of rows) state.rows[r.tag] = r;
  saveState(stateFile, state);
  process.stdout.write(dispatchTable(rows, NAME));
  process.stdout.write("Dispatch every row: description, subagent_type, model and effort as shown, and the prompt file's text as the prompt.\n");
  return 0;
}

// D-17: judge samples made from the reviewer's findings whose three labels say false (`--judge --part reviewer --label`, collected). Numbered from 1000, `truth: false`, expected answer `does not hold`, on a snapshot
// replay of the reviewer sample's base; at most `sizeFalse`, spread over the reviewer samples (the first false finding of each sample, then the second of each, and so on). A sample once made keeps its number. Nothing is made up:
// with fewer than 4 the report cannot measure the judge's benefit, and the line says so.
const FALSE_MIN = 4;
function planFalseSamples(p, state, list) {
  const planned = state.falseSamples;
  const have = new Set(planned.map((x) => `${x.source.tag}#${x.source.finding}`));
  const bySample = new Map();
  for (const r of resultRows(state, 'reviewer').filter((x) => !x.v203)) {
    const reply = findingsOf(state.runs[r.tag].reply ?? '').findings;
    for (const [key, labels] of Object.entries(state.labels[r.tag] ?? {})) {
      const n = Number(key.slice(1));
      const found = reply.find((x) => x.n === n);
      if (majorityLabel(labels) !== 'false' || !found || have.has(`${r.tag}#${n}`)) continue;
      if (!bySample.has(r.n)) bySample.set(r.n, []);
      bySample.get(r.n).push({ row: r, finding: found });
    }
  }
  const queues = [...bySample.entries()].sort((a, b) => a[0] - b[0]).map(([, q]) => q.sort((a, b) => (a.row.tag < b.row.tag ? -1 : a.row.tag > b.row.tag ? 1 : a.finding.n - b.finding.n)));
  const chosen = [];
  while (planned.length + chosen.length < p.sizeFalse && queues.some((q) => q.length)) {
    for (const q of queues) if (q.length && planned.length + chosen.length < p.sizeFalse) chosen.push(q.shift());
  }
  chosen.sort((a, b) => a.row.n - b.row.n || (a.row.tag < b.row.tag ? -1 : a.row.tag > b.row.tag ? 1 : a.finding.n - b.finding.n));
  let next = Math.max(999, ...planned.map((x) => x.n)) + 1;
  for (const { row, finding: x } of chosen) {
    const base = list.find((s) => s.part === 'reviewer' && s.n === row.n);
    if (!base) continue;
    planned.push({
      n: next++, part: 'judge', ticket: base.ticket, base: base.base, mode: 'snapshot', remove: base.remove ?? [], apply: base.apply ?? [],
      known: [{ id: `${row.tag}:x${x.n}`, text: x.text, place: x.place, from: 'bench-reviewer', kind: 'false', truth: false, ...(x.failing ? { failing: x.failing } : {}), ...(x.restsOn ? { restsOn: x.restsOn } : {}) }],
      truth: false, expect: 'does not hold', severity: x.severity, kind: 'false', source: { tag: row.tag, finding: x.n },
    });
  }
  process.stdout.write(`false findings: ${planned.length}${planned.length < FALSE_MIN ? " (fewer than 4: the judge's benefit cannot be measured)" : ''}
`);
  return planned;
}

// One sample of a reader part: its replay (made, or the one the state already holds), the leak check, and the files its brief names outside the replay.
// Returns what the brief and the rows need; throws a Problem with the reason when the sample is left out.
function prepareSample({ sample, part, main, bench, cli, state, stateFile }) {
  const id = sample.ticket;
  const key = `${part}-${sample.n}`;
  const dir = `${bench}/r3/${key}`;
  checkSpec(sample, dir, main);
  // The part's own removals: an approach critic never holds the plan, a plan critic never holds its own record.
  const extra = part === 'critic-approach' ? [`accord/tickets/${id}/plan.md`, `accord/tickets/${id}/plan-review.md`] : part === 'critic-plan' ? [`accord/tickets/${id}/plan-review.md`] : [];
  const { rec, reused } = makeReplay({ sample, key, dir, extra, setup: needsSetup(part), main, cli, state, stateFile });
  const replay = rec.dir;
  const own = { replay, prepared: Date.parse(rec.preparedAt) };
  const ledger = path.join(replay, 'accord', 'tickets', id, 'ledger.md');
  if (fs.existsSync(ledger)) own.ledgerPath = slashed(ledger);

  const filesDir = `${bench}/files/r3/${key}`;
  if (part === 'scout' || part === 'critic-approach' || part === 'critic-plan') {
    const inputPath = relatedInput({ rec, cli, replay, id, whom: part === 'scout' ? 'scout' : 'critic', state, stateFile });
    if (inputPath) own.inputPath = inputPath;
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

// One row of a writer part: its own history replay under `<bench>/r3/<tag>`, at the sample's base with the claim commit on top, and what its brief holds besides the replay.
// The executor's brief is the output of `accord brief <id> <n>` in the replay, taken once and kept in the state; the verifier's replay holds the report of one run of the replay's `tests.full`.
function prepareWriter({ sample, part, row, main, bench, cli, state, stateFile }) {
  const id = sample.ticket;
  const key = row.tag;
  const dir = `${bench}/r3/${key}`;
  checkSpec(sample, dir, main);
  const { rec } = makeReplay({ sample, key, dir, setup: needsSetup(part), main, cli, state, stateFile, meta: { part, n: sample.n } });
  const replay = rec.dir;
  const own = { replay, prepared: Date.parse(rec.preparedAt), head: rec.head };
  if (part === 'executor') {
    if (rec.brief === undefined) {
      if (!Number.isInteger(sample.task) || sample.task < 1) throw new Problem(`the sample has no task number (${JSON.stringify(sample.task)})`);
      const r = cliRun(cli, replay, ['brief', id, String(sample.task)]);
      if (!r.ok) throw new Problem(`brief ${id} ${sample.task} failed: ${r.why}`);
      rec.brief = r.out;
      saveState(stateFile, state);
    }
    own.briefText = rec.brief;
  } else if (part === 'planner') {
    const inputPath = relatedInput({ rec, cli, replay, id, whom: 'planner', state, stateFile });
    if (inputPath) own.inputPath = inputPath;
    const direction = path.join(replay, 'accord', 'tickets', id, 'direction.md');
    if (fs.existsSync(direction)) own.directionPath = slashed(direction);
  } else if (part === 'verifier') {
    leaveReport({ rec, replay, sample, state, stateFile });
  }
  return own;
}

// A verifier's original ran after the verify stage's tests.full and read the report it wrote (benchmark.mjs verifierReport): the replay's own tests.full runs once per sample,
// and the report it left is copied into the sample's other rows. A red suite leaves a report too, so its exit is not read here.
function leaveReport({ rec, replay, sample, state, stateFile }) {
  const tests = configOf(replay).tests ?? {};
  if (typeof tests.report !== 'string' || typeof tests.full !== 'string') throw new Problem("the replay's config has no tests.full and tests.report, which the verifier needs");
  const file = path.join(replay, tests.report);
  if (!fs.existsSync(file)) {
    const first = Object.values(state.replays).find((x) => x !== rec && x.part === 'verifier' && x.n === sample.n && typeof x.report === 'string' && fs.existsSync(x.report));
    if (first) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.copyFileSync(first.report, file); }
    else { try { execSync(tests.full, { cwd: replay, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 }); } catch { /* the original saw a red suite's report too */ } }
  }
  if (!fs.existsSync(file)) throw new Problem(`tests.full left no report at ${slashed(file)}`);
  rec.report = slashed(file);
  saveState(stateFile, state);
}

// ---- the deterministic checks of a writer run (D-14) ----------------------------------------------------------------------
const XML = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const unxml = (s) => s.replace(/&(lt|gt|amp|quot|apos);/g, (_, k) => XML[k]);

// The id accord builds from a JUnit testcase (executor.md): the classname, then `#`, then the name, each trimmed with every run of whitespace turned into `-`; the name alone when the classname is missing or empty.
export function verifyIdOf(classname, name) {
  const part = (s) => String(s).trim().replace(/\s+/g, '-');
  return classname === undefined || classname === '' ? part(name ?? '') : `${part(classname)}#${part(name ?? '')}`;
}

// `pass | fail | skipped` of each testcase of a JUnit report, by verify id; a failure or an error beats a skip, a skip beats a pass when an id repeats.
export function junitResults(xml) {
  const out = new Map();
  const order = { pass: 0, skipped: 1, fail: 2 };
  for (const m of String(xml).matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const attrs = Object.fromEntries([...m[1].matchAll(/([\w:-]+)="([^"]*)"/g)].map((a) => [a[1], unxml(a[2])]));
    const body = m[2] ?? '';
    const status = /<(failure|error)\b/.test(body) ? 'fail' : /<skipped\b/.test(body) ? 'skipped' : 'pass';
    const id = verifyIdOf(attrs.classname, attrs.name);
    if (!out.has(id) || order[status] > order[out.get(id)]) out.set(id, status);
  }
  return out;
}

// The `## @ac-n` block of one criterion in a verification.md, or undefined.
export function criterionBlock(text, criterion) {
  const id = String(criterion ?? '').replace(/^@/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (id === '') return undefined;
  return String(text ?? '').split(/^(?=## @ac-\d+)/m).find((b) => new RegExp(`^## @${id}(?![\\w-])`).test(b));
}

// The result of one criterion in a verification.md: the `Result:` line of its `## @ac-n` block, or `missing`.
export function criterionResult(text, criterion) {
  const block = criterionBlock(text, criterion);
  const m = block === undefined ? null : /^\s*Result:\s*(pass|fail|blocked)\b/im.exec(block);
  return m ? m[1].toLowerCase() : 'missing';
}

// An executor's report closes BLOCKED when its first or its last line says so.
export function closesBlocked(reply) {
  const lines = String(reply ?? '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '');
  return [lines[0], lines[lines.length - 1]].some((l) => l !== undefined && /^\**BLOCKED\b/.test(l));
}

// The replay's own `tests.affected` over the files its verify ids name, then the JUnit report id by id. An exit other than 0 or 1 is the environment (exitState), never a failed run.
function taskTests(replay, sample) {
  const ids = Array.isArray(sample.verify) ? sample.verify : [];
  if (!ids.length) return { tests: 'env', reason: 'the sample lists no verify ids' };
  const tests = configOf(replay).tests ?? {};
  if (typeof tests.affected !== 'string' || !tests.affected.includes('{files}')) return { tests: 'env', reason: "the replay's accord/config.yml has no tests.affected with {files}" };
  if (typeof tests.report !== 'string') return { tests: 'env', reason: "the replay's accord/config.yml has no tests.report" };
  const report = path.join(replay, tests.report);
  fs.rmSync(report, { force: true }); // a leftover report is not this run's
  const files = [...new Set(ids.map((id) => id.split('#')[0]))];
  const command = tests.affected.replace('{files}', () => files.map((f) => `"${f}"`).join(' '));
  let err = null;
  try { execSync(command, { cwd: replay, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 }); } catch (e) { err = e; }
  const state = exitState(err, 'tests.affected');
  if (state.env) return { tests: 'env', reason: state.env };
  let results = null;
  try { results = junitResults(fs.readFileSync(report, 'utf8')); } catch { /* no report */ }
  if (!results) return state.ok ? { tests: 'env', reason: `tests.affected exited 0 and left no report at ${slashed(report)}` } : { tests: 'fail', reason: `tests.affected exited 1 and left no report at ${slashed(report)}` };
  const bad = ids.filter((id) => results.get(id) !== 'pass');
  return bad.length ? { tests: 'fail', reason: `not passing in the report: ${bad.join('; ')}` } : { tests: 'pass', reason: '' };
}

// The scout's score on its replay's files: `accord scout check` and the three measures. scoreScoutRun of benchmark.mjs asks HEAD to be the sample's base, which no replay is (its HEAD is the claim commit), so the
// facts are read from the replay directly and scoreScout, which scoreScoutRun calls, scores them.
function scoutScore(replay, { reply, ticket, truth }, core) {
  const tracked = gitIn(replay, ['ls-files', '-z']).split('\0').filter(Boolean);
  const read = (paths) => paths.map((p) => { try { return fs.readFileSync(path.join(replay, ...p.split('/')), 'utf8'); } catch { return undefined; } });
  return scoreScout(reply, { tracked, read, ticket: ticket && tracked.includes(`accord/tickets/${ticket}.md`) ? ticket : undefined, truth }, core);
}

const coreUrl = () => pathToFileURL(fileURLToPath(new URL('../packages/core/dist/index.js', import.meta.url))).href;

// The check of one counted run of a writer part, or of the scout part.
async function checkOf({ part, row, rec, sample, state, main, deps }) {
  const replay = row.replay;
  if (part === 'executor') {
    const claim = state.replays[row.tag]?.head;
    let committed = false;
    try { committed = Number(gitIn(replay, ['rev-list', '--count', `${claim}..HEAD`]).trim()) > 0; } catch { /* no claim commit to count from */ }
    const t = taskTests(replay, sample);
    // A task may end with no change when its test is already under the line (the perf tasks of samples 801 and 802): finished is no BLOCKED closing report and either a commit or the task's verify tests passing.
    // `committed` stays its own stored fact.
    return { tests: t.tests, committed, finished: !closesBlocked(rec.reply) && (committed || t.tests === 'pass'), reason: t.reason };
  }
  if (part === 'planner') {
    const s = exitState(cliStatus(row.cli, replay, ['gate', 'plan', row.ticket]), 'accord gate plan');
    return { gate: s.ok === true ? 'pass' : s.ok === false ? 'fail' : 'env', reason: s.env ?? '' };
  }
  if (part === 'verifier') {
    let text = '';
    try { text = fs.readFileSync(path.join(replay, 'accord', 'tickets', row.ticket, 'verification.md'), 'utf8'); } catch { /* the run wrote none */ }
    return { criterion: criterionResult(text, sample.criterion), reason: '' };
  }
  // scout
  if (typeof deps.truthOf !== 'function') throw new Problem('the runner was given no truthOf');
  const truth = deps.truthOf(main, sample.ticket, sample.base);
  if (!truth?.length) return { scout: null, reason: `sample ${row.n} has no true file list` };
  const core = await import(coreUrl());
  const measures = scoutScore(replay, { reply: rec.reply ?? '', ticket: sample.ticket, truth }, core);
  return { scout: { check: measures.check, measures }, reason: '' };
}

// The error of a CLI run, or null: what exitState reads.
function cliStatus(cli, cwd, args) {
  try { execFileSync(process.execPath, [cli, ...args], { cwd, ...GIT }); return null; } catch (e) { return e; }
}

// ---- --collect ------------------------------------------------------------------------------------------------------------
// A writer runs accord as `node <cli>`: the folder of that CLI is the one place outside its replay it may name. A follow-up row has its own files folder.
const allowedOf = (row, bench) => [`${bench}/files/r3/${row.filesKey ?? `${row.part}-${row.n}`}`, `${bench}/briefs/r3`, ...(row.cli ? [path.dirname(slashed(row.cli))] : [])];

// The record kept of one run: its reply, usage, first and last timestamp, active time, turns, and every read, edit, search and command.
function recordOf(run, row, bench) {
  const wall = run.start != null && run.end != null ? run.end - run.start : 0;
  const paths = (list) => (list ?? []).map((x) => ({ path: x.path }));
  const reads = paths(run.reads), edits = paths(run.edits), searches = paths(run.searches);
  const commands = (run.commands ?? []).map((c) => ({ command: c.command, ts: c.ts }));
  const allowed = allowedOf(row, bench);
  // A model judge answers in one fixed form; a reply the parser refuses is not counted (its row stays pending and a later run of the description is considered).
  const asked = row.modelJudge ? modelVerdictOf(run.lastText) : row.labelRow ? modelLabelOf(run.lastText) : undefined;
  return {
    ...(row.modelJudge || row.labelRow ? { parsed: asked ?? undefined, refused: asked === null } : {}),
    id: run.id, start: run.start, end: run.end, ms: run.ms, wall, loaded: isLoaded(wall, run.ms), usage: run.usage, reply: run.lastText, turns: run.turns.length,
    reads, edits, searches, commands,
    contaminated: contaminated({ reads, edits, searches, commands }, { root: row.replay, allowed, later: row.later ?? [] }),
  };
}
const clean = (rec) => rec !== undefined && !rec.loaded && rec.contaminated.length === 0 && rec.refused !== true;
const REFUSED = 'refused: the reply is not in the one answer form the brief asked for (each answer line exactly once, in the first column)';
// Why a saved run does not count, as one string per reason.
const whyNot = (rec) => [
  ...(rec.loaded ? [`loaded: ${minutes(rec.wall)} min wall-clock against ${minutes(rec.ms)} min active`] : []),
  ...(rec.contaminated.length ? [`contaminated: ${rec.contaminated.join('; ')}`] : []),
  ...(rec.refused ? [REFUSED] : []),
];

// A saved clean run is read against the scan as it is now, from what was saved and from its transcript when the pool still holds it (a collect before the scan saw a relative or missing search path
// saved such a run as clean). One that fails is saved again with its reasons, so its row is open; a saved contaminated run is never matched again, so a later collect does not count it back.
function reread({ rows, store, pool, bench }) {
  for (const row of rows) {
    const rec = store[row.tag];
    if (!clean(rec)) continue;
    const opts = { root: row.replay, allowed: allowedOf(row, bench), later: row.later ?? [] };
    const fresh = pool.find((x) => x.id === rec.id);
    const reasons = [...new Set([...contaminated(rec, opts), ...(fresh ? recordOf(fresh, row, bench).contaminated : [])])];
    if (!reasons.length) continue;
    store[row.tag] = { ...rec, contaminated: reasons };
  }
}

// Match the saved rows to the finished runs of the sessions and keep each row's record in `store` (by tag); returns the lines that say why a run does not count.
// A row whose saved run is clean stays as it is: its counted run is never replaced by a better match.
function settleRows({ rows, store, pool, bench }) {
  reread({ rows, store, pool, bench });
  // A saved contaminated run is known bad: it leaves the pool, so re-reading its transcript cannot count it again.
  const known = new Set(rows.flatMap((r) => (store[r.tag]?.contaminated?.length ? [store[r.tag].id] : [])));
  pool = pool.filter((x) => !known.has(x.id));
  const open = rows.filter((r) => !clean(store[r.tag]));
  const slurp = (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : undefined);
  const bad = new Map(open.map((r) => [r.tag, []]));
  const rowOf = new Map(open.map((r) => [r.tag, r]));
  let match;
  // A loaded, contaminated or refused run does not count: it leaves the pool and the next run of its description is considered (a re-run).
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
    const prev = store[row.tag];
    const run = match.counted.get(row.tag);
    const found = [...bad.get(row.tag)];
    // Earlier records of this row stay: the bad ones found now, the ones a previous collect saved, and a saved bad run a clean one now replaces.
    const kept = [...(prev?.superseded ?? []), ...(prev && !clean(prev) ? [{ ...prev, superseded: undefined }] : [])];
    const seen = new Set();
    const earlier = [...kept, ...found].filter((x) => (seen.has(x.id) ? false : (seen.add(x.id), true)));
    let current;
    if (run) current = recordOf(run, row, bench);
    else if (found.length) current = found.sort((a, b) => (b.start ?? 0) - (a.start ?? 0))[0];
    if (!current) {
      // A saved contaminated run no longer in the pool is still not counted: the line says so on every collect.
      if (prev?.contaminated?.length) lines.push(`  ${row.tag}: run ${prev.id} is not counted (${whyNot(prev).join('; ')})`);
      continue;
    }
    store[row.tag] = { ...current, superseded: earlier.filter((x) => x.id !== current.id) };
    if (!clean(current)) lines.push(`  ${row.tag}: run ${current.id} is not counted (${whyNot(current).join('; ')})`);
  }
  const reasons = match.notCounted.filter((x) => !/^no run described/.test(x.reason));
  for (const x of reasons) lines.push(`  ${x.tag}: ${x.reason}`);
  return lines;
}

async function collectPart({ repo, part, deps }) {
  const { main, bench } = deps.mainBench(repo);
  process.stdout.write(`bench root: ${bench}\n`);
  const stateFile = `${bench}/round-r3.json`;
  const state = readState(stateFile);
  const all = Object.values(state.rows).filter((r) => r.part === part);
  if (!all.length) throw new Problem(`run --round r3 --plan --part ${part} first`);
  const lines = settleRows({ rows: all, store: state.runs, pool: deps.readSessions(deps.transcriptDirs(main)).runs, bench });

  // The parsed verdict of each counted model-judge run is kept under the result it judges: verdicts[<tag>].k<i> is [v1, v2, v3], a slot null until its run is counted.
  for (const row of all) { if (row.modelJudge) storeVerdict(state, row); if (row.labelRow) storeLabel(state, row); }

  // D-14: each counted run of a writer part, and of the scout, gets its deterministic check once (again when a later run replaces it).
  if (isWriter(part) || part === 'scout') {
    let list;
    for (const row of all) {
      const rec = state.runs[row.tag];
      if (ownCheck(row) || !clean(rec) || state.checks[row.tag]?.runId === rec.id) continue;
      list ??= loadSamples(repo);
      const sample = list.find((s) => s.part === part && s.n === row.n);
      state.checks[row.tag] = { runId: rec.id, ...(sample ? await checkOf({ part, row, rec, sample, state, main, deps }) : { reason: `no sample ${row.n} in the sample list` }) };
    }
  }
  // The reasons printed below are kept, so the report can list why a run of this part does not count.
  state.collectNotes[part] = lines;
  saveState(stateFile, state);
  const counted = all.filter((r) => clean(state.runs[r.tag])).length;
  if (lines.length) process.stdout.write(lines.join('\n') + '\n');
  process.stdout.write(`counted: ${counted} of ${all.length}; not counted: ${lines.length}\n`);
  return 0;
}

function storeVerdict(state, row) {
  const slot = ((state.verdicts[row.of] ??= {})[`k${row.known}`] ??= [null, null, null]);
  if (Array.isArray(slot)) slot[row.j - 1] = clean(state.runs[row.tag]) ? (state.runs[row.tag].parsed ?? null) : null;
}

function storeLabel(state, row) {
  const slot = ((state.labels[row.of] ??= {})[`x${row.finding}`] ??= [null, null, null]);
  slot[row.j - 1] = clean(state.runs[row.tag]) ? (state.runs[row.tag].parsed ?? null) : null;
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
    return [whyNot(rec).join('; ') || '-', ...(needsReset(state, r.tag) ? [`before the re-run: ${resetCommand(r.tag)}`] : [])].join('; ');
  };
  const header = dispatchTable([], NAME).split('\n').slice(0, 2);
  const table = [...header, ...open.map((r) => `| ${describe(r.tag, NAME)} | ${r.agent} | ${r.model} | ${r.effort} | ${r.prompt} | ${quiet(reason(r))} |`)];
  process.stdout.write(table.join('\n') + '\n');
  process.stdout.write(`pending rows: ${open.length}\n`);
  return 0;
}

// ---- --step-up: the arms that run only where the arm below failed (D-15, D-20) --------------------------------------------
const EPS = 1e-9;
const worse = (got, ref, higher) => (higher ? got < ref - EPS : got > ref + EPS);

// Did the collected run of `row` fail? { failed, why } | { env } | { wait }. The executor fails when its task tests did not pass or it did not finish (D-15); the scout fails when its reply fails
// `accord scout check` or scores below the default arm's run on any measure of scoreScoutRun (D-20). The environment is not a failed run: a check that could not run earns no row.
function judgeStepUp(part, row, dfltRow, state) {
  const chk = state.checks[row.tag];
  if (!clean(state.runs[row.tag]) || !chk) return { wait: `the ${armKey(row)} run is not collected` };
  if (part === 'executor') {
    if (chk.finished === false) return { failed: true, why: 'it did not finish' };
    if (chk.tests === 'fail') return { failed: true, why: 'its task tests failed' };
    if (chk.tests !== 'pass') return { env: `the task tests could not run (${chk.reason})` };
    return { failed: false };
  }
  if (!chk.scout) return { wait: `the ${armKey(row)} run is not scored (${chk.reason || 'no score'})` };
  const d = dfltRow ? state.checks[dfltRow.tag] : undefined;
  if (!dfltRow || !clean(state.runs[dfltRow.tag]) || !d?.scout) return { wait: `the default ${dfltRow ? armKey(dfltRow) : ''} run is not collected and scored` };
  if (chk.scout.check === 0) return { failed: true, why: 'its reply fails accord scout check' };
  for (const m of SCOUT_MEASURES) {
    const got = chk.scout.measures[m.key], ref = d.scout.measures[m.key];
    if (worse(got, ref, m.higher)) return { failed: true, why: `${m.label}: ${got} against ${ref} for the default ${armKey(dfltRow)}` };
  }
  return { failed: false };
}

async function stepUpPart({ repo, def, part, cliArg, deps }) {
  const p = def.parts[part];
  if (!p) throw new Problem(`part ${part} is not in the r3 entry`);
  const whens = p.arms.filter((a) => a.when !== undefined);
  if (!whens.length) throw new Problem(`part ${part} has no arm with a when`);
  const { main, bench } = deps.mainBench(repo);
  process.stdout.write(`bench root: ${bench}\n`);
  const stateFile = `${bench}/round-r3.json`;
  const state = readState(stateFile);
  const base = Object.values(state.rows).filter((r) => r.part === part && !derived(r));
  if (!base.length) throw new Problem(`run --round r3 --plan --part ${part} first`);
  const cli = cliPath(cliArg);
  const list = loadSamples(repo);
  const dflt = p.arms.find((a) => a.default === true);
  const lines = [];
  let judged = 0;
  const samples = [...new Map(base.map((r) => [r.n, { n: r.n, ticket: r.ticket }])).values()];
  for (const arm of whens) {
    const target = p.arms.find((a) => armKey(a) === arm.when);
    const failed = new Map();
    for (const r of base.filter((x) => x.model === target.model && x.effort === target.effort).sort((a, b) => a.n - b.n)) {
      const v = judgeStepUp(part, r, base.find((x) => x.n === r.n && x.k === r.k && x.model === dflt.model && x.effort === dflt.effort), state);
      if (v.wait) { lines.push(`waiting: ${part} ${r.n}: ${v.wait}`); continue; }
      judged += 1;
      if (v.env) lines.push(`env: ${part} ${r.n}: ${v.env}; no step-up row for it`);
      else if (v.failed) failed.set(r.n, { tag: r.tag, why: v.why });
    }
    for (const r of stepUpRows(def, part, samples, [...failed.keys()]).filter((x) => armKey(x) === armKey(arm))) {
      if (state.rows[r.tag]) continue;
      const sample = list.find((s) => s.part === part && s.n === r.n);
      const why = failed.get(r.n);
      try {
        if (!sample) throw new Problem(`no sample ${r.n} of part ${part}`);
        const own = isWriter(part) ? prepareWriter({ sample, part, row: r, main, bench, cli, state, stateFile }) : prepareSample({ sample, part, main, bench, cli, state, stateFile });
        const note = part === 'executor'
          ? `the replay is cut at the task start ${state.replays[r.tag].base}, the same as ${why.tag}, not at the failed attempt's commits (${why.why})`
          : `run because ${why.tag}: ${why.why}`;
        fs.mkdirSync(`${bench}/briefs/r3`, { recursive: true });
        const prompt = `${bench}/briefs/r3/${r.tag}.md`;
        fs.writeFileSync(prompt, briefFor(part, sample, { ...own, cli }));
        state.rows[r.tag] = { ...r, replay: own.replay, prompt, prepared: own.prepared, stepUp: true, when: arm.when, of: why.tag, note, ...(isWriter(part) ? { cli, later: laterOf(sample) } : {}) };
        saveState(stateFile, state);
      } catch (e) { lines.push(`left out: ${r.tag}: ${msgOf(e)}`); }
    }
  }
  if (judged === 0 && !Object.values(state.rows).some((r) => r.part === part && r.stepUp)) {
    if (lines.length) process.stdout.write(lines.join('\n') + '\n');
    throw new Problem(`no step-up row exists before the default arm's runs are collected: run --collect --part ${part} first`);
  }
  if (lines.length) process.stdout.write(lines.join('\n') + '\n');
  const own = Object.values(state.rows).filter((r) => r.part === part && r.stepUp);
  const open = own.filter((r) => !clean(state.runs[r.tag]));
  if (!own.length) { process.stdout.write('no step-up row: no sample failed\n'); return 0; }
  if (!open.length) { process.stdout.write('no step-up row left to dispatch: every one has its run\n'); return 0; }
  process.stdout.write(dispatchTable(open, NAME));
  for (const r of open) process.stdout.write(`note: ${r.tag}: ${r.note}\n`);
  process.stdout.write("Dispatch every row: description, subagent_type, model and effort as shown, and the prompt file's text as the prompt.\n");
  return 0;
}

// ---- --followup: one check row per counted run (Discretion: quality not worse) --------------------------------------------
// The planner's plan gets an accord-critic in plan mode and the executor's build an accord-reviewer under lens both; a row is tagged `<tag>-check`, takes the part's `followup` model and effort,
// and is a row of the part for --collect and --pending. The package of a build is written from the run's own replay, from its task start to its head.
async function followupPart({ repo, def, part, cliArg, deps }) {
  const p = def.parts[part];
  const f = p?.followup;
  if (!f) throw new Problem(`part ${part} has no followup in the r3 entry`);
  const { bench } = deps.mainBench(repo);
  process.stdout.write(`bench root: ${bench}\n`);
  const stateFile = `${bench}/round-r3.json`;
  const state = readState(stateFile);
  const parents = Object.values(state.rows).filter((r) => r.part === part && !ownCheck(r));
  if (!parents.length) throw new Problem(`run --round r3 --plan --part ${part} first`);
  const counted = parents.filter((r) => clean(state.runs[r.tag])).sort((a, b) => a.n - b.n || (a.tag < b.tag ? -1 : 1));
  if (!counted.length) throw new Problem(`no run of ${part} is collected and counted: run --collect --part ${part} first`);
  const cli = cliPath(cliArg);
  fs.mkdirSync(`${bench}/briefs/r3`, { recursive: true });
  for (const r of counted) {
    const tag = `${r.tag}-check`;
    const old = state.rows[tag];
    if (old && clean(state.runs[tag])) continue;
    const ctx = { replay: r.replay };
    const ledger = path.join(r.replay, 'accord', 'tickets', r.ticket, 'ledger.md');
    if (fs.existsSync(ledger)) ctx.ledgerPath = slashed(ledger);
    try {
      if (part === 'planner') {
        if (!fs.existsSync(path.join(r.replay, 'accord', 'tickets', r.ticket, 'plan.md'))) throw new Problem(`the run left no accord/tickets/${r.ticket}/plan.md in its replay`);
      } else {
        const start = state.replays[r.tag]?.base;
        if (!HEX40.test(start ?? '')) throw new Problem('the state holds no task start for the replay');
        const built = cliRun(cli, r.replay, ['review-package', r.ticket, '--base', start]);
        if (!built.ok) throw new Problem(`review-package ${r.ticket} --base ${start} failed: ${built.why}`);
        ctx.packagePath = `${bench}/files/r3/${tag}/package.md`;
        fs.mkdirSync(path.dirname(ctx.packagePath), { recursive: true });
        fs.writeFileSync(ctx.packagePath, built.out);
        ctx.start = start;
        ctx.head = gitIn(r.replay, ['rev-parse', 'HEAD']).trim();
      }
      const prompt = `${bench}/briefs/r3/${tag}.md`;
      fs.writeFileSync(prompt, followupBrief(part, r, ctx));
      state.rows[tag] = {
        tag, agent: f.agent, part, n: r.n, ticket: r.ticket, model: f.model, effort: f.effort, k: r.k, judge: null, followup: true, of: r.tag, replay: r.replay, filesKey: tag,
        ...(f.mode ? { mode: f.mode } : {}), ...(f.lens ? { lens: f.lens } : {}), prompt, prepared: old?.prepared ?? Date.now(),
      };
      saveState(stateFile, state);
    } catch (e) { process.stdout.write(`left out: ${tag}: ${msgOf(e)}\n`); }
  }
  const open = Object.values(state.rows).filter((r) => r.part === part && r.followup && !clean(state.runs[r.tag]));
  if (!open.length) { process.stdout.write('no follow-up row left to dispatch\n'); return 0; }
  process.stdout.write(dispatchTable(open, NAME));
  process.stdout.write("Dispatch every row: description, subagent_type, model and effort as shown, and the prompt file's text as the prompt.\n");
  return 0;
}

// ---- --judge: three independent model-judge rows per counted result and known defect (Discretion Ruling) ------------------------
const DISPATCH_ENDING = "Dispatch every row: description, subagent_type, model and effort as shown, and the prompt file's text as the prompt.\n";
const byTag = (a, b) => a.n - b.n || (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0);

// The counted runs of the base rows of a part: the results a model judge reads.
const resultRows = (state, part) => Object.values(state.rows).filter((r) => r.part === part && !derived(r) && clean(state.runs[r.tag])).sort(byTag);

// What the judge reads as the result's reply: the reply of a reviewer or a critic; for the verifier the block of its criterion in the verification.md its run left in its replay.
function replyOf(part, row, sample, state) {
  if (part !== 'verifier') return state.runs[row.tag].reply ?? '';
  let text = '';
  try { text = fs.readFileSync(path.join(row.replay, 'accord', 'tickets', row.ticket, 'verification.md'), 'utf8'); } catch { /* the run wrote none */ }
  return criterionBlock(text, sample.criterion) ?? `(the run left no block for criterion ${sample.criterion ?? '(none)'} in its verification.md)\n`;
}

// Rows made from a result that a later run replaced no longer describe it: they and the runs collected for them go.
function dropRows(state, test) {
  for (const [tag, r] of Object.entries(state.rows)) if (test(r)) { delete state.rows[tag]; delete state.runs[tag]; }
}

// One row of `mj` (the model judge's agent, model and effort), its brief written as a file; a row already made for the same result keeps its preparation time.
function judgeRow({ state, bench, mj, tag, base, extra, text }) {
  const prompt = `${bench}/briefs/r3/${tag}.md`;
  fs.writeFileSync(prompt, text);
  const old = state.rows[tag];
  const row = { tag, agent: mj.agent, model: mj.model, effort: mj.effort, ...base, judge: null, ...extra, prompt, prepared: old?.prepared ?? Date.now() };
  state.rows[tag] = row;
  return row;
}

async function judgePart({ repo, def, part, label, deps }) {
  const p = def.parts[part];
  if (!p) throw new Problem(`part ${part} is not in the r3 entry`);
  if (p.judged !== true) throw new Problem(`part ${part} is not judged by a model: it is scored by script and its follow-ups, so no model-judge row is made for it`);
  const mj = def.modelJudge;
  const { bench } = deps.mainBench(repo);
  process.stdout.write(`bench root: ${bench}\n`);
  const stateFile = `${bench}/round-r3.json`;
  const state = readState(stateFile);
  if (!Object.values(state.rows).some((r) => r.part === part && !derived(r))) throw new Problem(`run --round r3 --plan --part ${part} first`);
  const results = resultRows(state, part);
  if (!results.length) throw new Problem(`no run of ${part} is collected and counted: run --collect --part ${part} first`);
  const list = loadSamples(repo);
  fs.mkdirSync(`${bench}/briefs/r3`, { recursive: true });
  if (label) return labelPart({ part, mj, bench, state, stateFile, results, list });
  // The owner's choice at plan 08 (approved.precheck): when true, a result whose Must or Should names the known place (within 3 lines) or the known test is settled found without a model judge.
  const usePrecheck = def.approved?.precheck === true;
  const lines = [];
  let pairs = 0, settled = 0;
  for (const r of results) {
    const sample = list.find((s) => s.part === part && s.n === r.n);
    if (!sample) { lines.push(`left out: ${r.tag}: no sample ${r.n} of part ${part}`); continue; }
    const runId = state.runs[r.tag].id;
    const dir = `${bench}/files/r3/${r.tag}`;
    fs.mkdirSync(dir, { recursive: true });
    const replyPath = `${dir}/reply.md`;
    const replyText = replyOf(part, r, sample, state);
    fs.writeFileSync(replyPath, replyText);
    (sample.known ?? []).forEach((known, idx) => {
      const i = idx + 1;
      pairs += 1;
      // A result a later run replaced: the rows and the verdicts made for the earlier run go.
      const stale = Object.values(state.rows).filter((x) => x.modelJudge && x.of === r.tag && x.known === i && x.ofRun !== runId);
      if (stale.length) { dropRows(state, (x) => stale.includes(x)); delete state.verdicts[r.tag]?.[`k${i}`]; }
      const hit = usePrecheck ? findingsOf(replyText).findings.find((x) => precheck([x], known) === 'found') : undefined;
      if (hit) {
        // Settled by the script: recorded found, no judge row; rows an earlier run of this command made for it go.
        dropRows(state, (x) => x.modelJudge && x.of === r.tag && x.known === i);
        (state.verdicts[r.tag] ??= {})[`k${i}`] = { verdict: 'found', finding: hit.n, evidence: 'pre-check', settledBy: 'precheck', runId };
        settled += 1;
        return;
      }
      // A result settled by the pre-check earlier but not now (the choice changed): the settled verdict goes and the judges decide.
      if (state.verdicts[r.tag]?.[`k${i}`] && !Array.isArray(state.verdicts[r.tag][`k${i}`])) delete state.verdicts[r.tag][`k${i}`];
      for (let j = 1; j <= mj.runs; j++) {
        const tag = `${r.tag}-k${i}-j${j}`;
        judgeRow({
          state, bench, mj, tag, text: modelJudgeBrief({ known, replyPath, replay: r.replay, part }),
          base: { part, n: r.n, ticket: r.ticket, k: j }, extra: { modelJudge: true, of: r.tag, ofRun: runId, known: i, j, replay: r.replay, filesKey: r.tag },
        });
      }
    });
  }
  saveState(stateFile, state);
  process.stdout.write(`settled by pre-check: ${settled} of ${pairs}\n`);
  const open = Object.values(state.rows).filter((r) => r.part === part && r.modelJudge && !clean(state.runs[r.tag]));
  if (lines.length) process.stdout.write(lines.join('\n') + '\n');
  if (!open.length) { process.stdout.write('no model-judge row left to dispatch\n'); return 0; }
  process.stdout.write(dispatchTable(open, NAME));
  process.stdout.write(DISPATCH_ENDING);
  return 0;
}

// ---- --judge --label: three labelling rows per finding no known defect explains (D-17, D-06) ----------------------------------------------------
// A critic's Must, a reviewer's Must or Should, that the majority of the model judges did not match to a known defect: is it a real defect at the replay's commit? The verifier has no finding list and gets no row.
const LABELLED = (part) => (part.startsWith('critic-') ? ['Must'] : ['Must', 'Should']);

// The text of one finding as the file the labelling judge reads: its line, then its failing case, reproduction and ground.
function findingFile(x) {
  return [`${x.n}. ${x.severity} — ${x.lens ? x.lens + ' — ' : ''}${x.text}${x.place ? ' — ' + x.place : ''}`, ...(x.failing ? [`   failing case: ${x.failing}`] : []), ...(x.reproduce ? [`   reproduce: ${x.reproduce}`] : []), ...(x.restsOn ? [`   rests on: ${x.restsOn}`] : [])].join('\n') + '\n';
}

function labelPart({ part, mj, bench, state, stateFile, results, list }) {
  if (part === 'verifier') throw new Problem('the verifier has no finding list to label');
  const lines = [];
  for (const r of results) {
    const sample = list.find((s) => s.part === part && s.n === r.n);
    if (!sample) { lines.push(`left out: ${r.tag}: no sample ${r.n} of part ${part}`); continue; }
    const runId = state.runs[r.tag].id;
    // The findings the majority matched to a known defect are explained; with a verdict missing the majority is not known and nothing of this result is labelled yet.
    const named = new Set();
    let waiting = false;
    (sample.known ?? []).forEach((_, idx) => {
      const v = state.verdicts[r.tag]?.[`k${idx + 1}`];
      if (v && !Array.isArray(v) && v.settledBy === 'precheck') { if (v.finding != null) named.add(v.finding); return; }
      const m = Array.isArray(v) ? majority(v) : null;
      if (!m) waiting = true;
      else if (m.verdict === 'found' && m.finding !== null) named.add(m.finding);
    });
    if (waiting) { lines.push(`waiting: ${r.tag}: the model judges' verdicts are not all collected (run --collect --part ${part})`); continue; }
    const seen = new Set();
    const todo = findingsOf(state.runs[r.tag].reply ?? '').findings.filter((x) => LABELLED(part).includes(x.severity) && !named.has(x.n) && !seen.has(x.n) && seen.add(x.n));
    const dir = `${bench}/files/r3/${r.tag}`;
    for (const x of todo) {
      const stale = Object.values(state.rows).filter((y) => y.labelRow && y.of === r.tag && y.finding === x.n && y.ofRun !== runId);
      if (stale.length) { dropRows(state, (y) => stale.includes(y)); delete state.labels[r.tag]?.[`x${x.n}`]; }
      fs.mkdirSync(dir, { recursive: true });
      const findingPath = `${dir}/x${x.n}.md`;
      fs.writeFileSync(findingPath, findingFile(x));
      for (let j = 1; j <= mj.runs; j++) {
        judgeRow({
          state, bench, mj, tag: `${r.tag}-x${x.n}-l${j}`, text: labelBrief({ findingPath, replay: r.replay }),
          base: { part, n: r.n, ticket: r.ticket, k: j }, extra: { labelRow: true, of: r.tag, ofRun: runId, finding: x.n, j, replay: r.replay, filesKey: r.tag },
        });
      }
    }
  }
  saveState(stateFile, state);
  if (lines.length) process.stdout.write(lines.join('\n') + '\n');
  const open = Object.values(state.rows).filter((r) => r.part === part && r.labelRow && !clean(state.runs[r.tag]));
  if (!open.length) { process.stdout.write('no labelling row left to dispatch\n'); return 0; }
  process.stdout.write(dispatchTable(open, NAME));
  process.stdout.write(DISPATCH_ENDING);
  return 0;
}

// ---- --build <ticket>: the plan-critic-out builds (D-09) ------------------------------------------------------------------------------------
// A build is a whole pipeline run by the session in one replay: the plan of round 1 as first drafted, no plan critic, then build, review, final review and verify. --plan prepares the replay,
// --collect sums the minutes of the runs the session described `bench r3 build-<ticket>-<stage>-<k>`, --judge prints the rows that compare the build's records with the Musts the critic reported.
const STAGES = ['plan', 'build', 'review', 'fix', 'final', 'verify'];
const CITES_CRITIC = /\bplan \d+\.\d+\b|\bround \d+\.\d+\b|\bcritic\b/i; // a ledger line that cites a plan-review finding (plan 1.1, round 1.1) or the critic
const buildKey = (ticket) => `build-${ticket}`;

function buildEntry(def, ticket) {
  const builds = Array.isArray(def.builds) ? def.builds : [];
  const entry = builds.find((b) => b.ticket === ticket);
  if (!entry) throw new Problem(`ticket ${ticket} is not in r3.builds (${builds.map((b) => b.ticket).join(', ') || 'none'})`);
  return entry;
}

// The newest commit after the claim whose subject says the plan is ready, else the claim commit itself: where the build's own work starts.
function buildStartOf(replay, ticket, claim) {
  try {
    const sha = gitIn(replay, ['log', '--no-show-signature', '-1', '--format=%H', '--extended-regexp', `--grep=^plan: ${ticket} ready`, `${claim}..HEAD`]).trim();
    if (sha) return sha;
  } catch { /* no history to search */ }
  return claim;
}

function buildPlan({ entry, ticket, main, bench, cli, state, stateFile, list }) {
  const prev = state.builds[ticket];
  const say = (b) => {
    process.stdout.write(`replay: ${b.replay}\n`);
    for (const line of b.removed) process.stdout.write(`removed from the ledger: ${line}\n`);
    process.stdout.write(`description of every dispatch of this build: bench r3 build-${ticket}-<stage>-<k> (stage is one of ${STAGES.join(', ')}; k counts from 1 within a stage)\n`);
    process.stdout.write("Run today's plan stage in the replay without dispatching the plan critic, then build, review, final review and verify; the plan is already in the replay as first drafted.\n");
  };
  if (prev && fs.existsSync(prev.replay)) { say(prev); return 0; }
  if (!HEX40.test(entry.roundOne ?? '')) throw new Problem(`r3.builds ${ticket} has no 40-hex roundOne commit`);
  const dir = `${bench}/r3/${buildKey(ticket)}`;
  let base;
  try { base = gitIn(main, ['rev-parse', '--verify', `${entry.roundOne}^`]).trim(); } catch (e) { throw new Problem(`${entry.roundOne} has no parent commit in ${main}: ${msgOf(e)}`, { cause: e }); }
  checkSpec({ base, mode: 'history' }, dir, main);
  const planPath = `accord/tickets/${ticket}/plan.md`, ledgerPath = `accord/tickets/${ticket}/ledger.md`, recordPath = `accord/tickets/${ticket}/plan-review.md`;
  try { gitIn(main, ['cat-file', '-e', `${entry.roundOne}:${planPath}`]); } catch { throw new Problem(`the round-1 commit ${entry.roundOne} holds no ${planPath}`); }
  // The ledger as the round-1 commit left it, without the lines that cite a plan-review finding or the critic: each removed line is listed. A plan-review.md never enters (A2: no stub record is needed).
  let ledger = null;
  try { ledger = gitIn(main, ['show', `${entry.roundOne}:${ledgerPath}`]); } catch { /* the ticket has no ledger at round 1 */ }
  const removed = [];
  let text = null;
  if (ledger !== null) {
    text = ledger.split(/(?<=\n)/).filter((l) => { if (CITES_CRITIC.test(l)) { removed.push(l.trim()); return false; } return true; }).join('');
  }
  const made = prepareReplay(main, {
    dir, ticket, base, mode: 'history', remove: [recordPath], apply: [{ path: planPath, from: entry.roundOne }], write: text === null ? [] : [{ path: ledgerPath, text }], cli, setup: true, sync: false,
  });
  // The critic's Musts (the critic-plan sample of the ticket) are searched for in the replay's files and history, as for every replay; the record itself must not be tracked.
  const sample = list.find((s) => s.part === 'critic-plan' && s.n === entry.critic);
  const texts = (sample?.known ?? []).map((k) => String(k.text ?? '').slice(0, 60)).filter((x) => x !== '');
  const found = [...leakCheck(made.dir, texts), ...(gitIn(made.dir, ['ls-files', '--', recordPath]).trim() ? [recordPath] : [])];
  if (found.length) {
    removeReplay(made.dir);
    throw new Problem(`the build replay holds what the critic wrote: ${found.map((x) => JSON.stringify(x)).join('; ')}`);
  }
  state.builds[ticket] = { replay: made.dir, base: made.base, head: made.head, roundOne: entry.roundOne, preparedAt: new Date().toISOString(), removed, runs: [], minutes: {} };
  saveState(stateFile, state);
  say(state.builds[ticket]);
  return 0;
}

// The Musts a build left open (D-11): a `Must <n> ...` line of its review.md whose status, the last ` — ` segment, is neither `fixed in <sha>` nor `deferred`, and a `## @ac-<n>` block of its
// verification.md whose `Result:` is fail or blocked. { record, line, text } each, line numbers from 1.
export function openMustsOf(review, verification) {
  const out = [];
  String(review ?? '').split(/\r?\n/).forEach((text, i) => {
    if (/^Must \d+\b/.test(text) && !/ — (?:fixed in \S+|deferred)\s*$/.test(text)) out.push({ record: 'review.md', line: i + 1, text: text.trim() });
  });
  let ac = null;
  String(verification ?? '').split(/\r?\n/).forEach((text, i) => {
    const head = /^## (@ac-\d+)\b/.exec(text);
    if (head) { ac = head[1]; return; }
    const r = ac === null ? null : /^\s*Result:\s*(fail|blocked)\b/i.exec(text);
    if (r) { out.push({ record: 'verification.md', line: i + 1, text: `${ac}: Result: ${r[1].toLowerCase()}` }); ac = null; }
  });
  return out;
}

// The runs described `bench r3 build-<ticket>-<stage>-<k>`, kept whatever happened to them, and their wall-clock and active minutes by stage; then the compare rows, when --judge made them.
function buildCollect({ ticket, main, bench, state, stateFile, deps }) {
  const b = state.builds[ticket];
  const prefix = `bench r3 build-${ticket}-`;
  const pool = deps.readSessions(deps.transcriptDirs(main)).runs;
  const other = [];
  b.runs = pool.filter((r) => typeof r.desc === 'string' && r.desc.startsWith(prefix)).map((r) => {
    const m = /^([a-z]+)-(\d+)$/.exec(r.desc.slice(prefix.length));
    const stage = m && STAGES.includes(m[1]) ? m[1] : 'other';
    if (stage === 'other') other.push(r.desc);
    const wall = r.start != null && r.end != null ? r.end - r.start : 0;
    return { id: r.id, desc: r.desc, stage, k: m ? Number(m[2]) : null, agent: r.agent, start: r.start, end: r.end, wall, ms: r.ms, usage: r.usage };
  }).sort((x, y) => (x.start ?? 0) - (y.start ?? 0) || (x.id < y.id ? -1 : 1));
  b.minutes = {};
  for (const stage of [...STAGES, 'other']) {
    const own = b.runs.filter((r) => r.stage === stage);
    b.minutes[stage] = { runs: own.length, wall: own.reduce((t, r) => t + r.wall, 0) / 60000, active: own.reduce((t, r) => t + r.ms, 0) / 60000 };
  }
  for (const stage of [...STAGES, ...(other.length ? ['other'] : [])]) {
    const m = b.minutes[stage];
    process.stdout.write(`stage ${stage}: ${m.runs} runs, ${m.wall.toFixed(1)} wall minutes, ${m.active.toFixed(1)} active minutes\n`);
  }
  for (const d of other) process.stdout.write(`other: ${d}: the description names no stage of ${STAGES.join(', ')}\n`);
  // D-11: the Musts and failed criteria the build's own records still hold open at its end.
  const recordOf = (name) => { try { return fs.readFileSync(path.join(b.replay, 'accord', 'tickets', ticket, name), 'utf8'); } catch { return ''; } };
  if (fs.existsSync(path.join(b.replay, 'accord', 'tickets', ticket))) {
    b.openMusts = openMustsOf(recordOf('review.md'), recordOf('verification.md'));
    process.stdout.write(`open at the end: ${b.openMusts.length}\n`);
  }
  const lines = [];
  const c = b.compare;
  if (c) {
    const rows = Object.values(c.rows);
    lines.push(...settleRows({ rows, store: c.runs, pool, bench }));
    for (const row of rows) {
      const slot = (c.verdicts[`m${row.must}`] ??= [null, null, null]);
      slot[row.j - 1] = clean(c.runs[row.tag]) ? (c.runs[row.tag].parsed ?? null) : null;
    }
  }
  saveState(stateFile, state);
  if (lines.length) process.stdout.write(lines.join('\n') + '\n');
  if (c) {
    const rows = Object.values(c.rows);
    process.stdout.write(`compare: ${rows.filter((r) => clean(c.runs[r.tag])).length} of ${rows.length} verdicts for ${c.musts.length} Musts\n`);
  }
  return 0;
}

// Three model-judge rows per round-1 critic Must of the ticket (the Musts of its critic-plan sample): did the build's review or verify catch it, is it absent from the build's final diff, or did it reach the end?
function buildJudge({ def, entry, ticket, bench, state, stateFile, list }) {
  const b = state.builds[ticket];
  const mj = def.modelJudge;
  const sample = list.find((s) => s.part === 'critic-plan' && s.n === entry.critic);
  const musts = (sample?.known ?? []).map((k, i) => ({ i: i + 1, text: String(k.text ?? '') })).filter((m) => m.text !== '');
  if (!musts.length) throw new Problem(`critic-plan sample ${entry.critic} of ${ticket} lists no Must`);
  const start = buildStartOf(b.replay, ticket, b.head);
  const dir = `${bench}/files/r3/${buildKey(ticket)}`;
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(`${bench}/briefs/r3`, { recursive: true });
  const diffPath = `${dir}/final-diff.patch`;
  fs.writeFileSync(diffPath, gitIn(b.replay, ['diff', '--no-ext-diff', '--no-color', start, 'HEAD', '--']));
  const records = ['review.md', 'verification.md'].map((n) => path.join(b.replay, 'accord', 'tickets', ticket, n)).filter((p) => fs.existsSync(p)).map(slashed);
  const c = (b.compare ??= { musts: [], rows: {}, runs: {}, verdicts: {} });
  c.musts = musts;
  for (const m of musts) {
    for (let j = 1; j <= mj.runs; j++) {
      const tag = `buildcmp-${ticket}-m${m.i}-j${j}`;
      judgeRow({
        state: { rows: c.rows }, bench, mj, tag, text: buildCompareBrief({ must: m, replay: b.replay, start, diffPath, records }),
        base: { part: 'build', n: entry.critic, ticket, k: j }, extra: { modelJudge: true, of: buildKey(ticket), must: m.i, j, replay: b.replay, filesKey: buildKey(ticket) },
      });
    }
  }
  saveState(stateFile, state);
  const open = Object.values(c.rows).filter((r) => !clean(c.runs[r.tag]));
  if (!open.length) { process.stdout.write('no compare row left to dispatch\n'); return 0; }
  process.stdout.write(dispatchTable(open, NAME));
  process.stdout.write(DISPATCH_ENDING);
  return 0;
}

async function buildPart({ repo, def, ticket, action, cliArg, deps }) {
  const entry = buildEntry(def, ticket);
  const { main, bench } = deps.mainBench(repo);
  process.stdout.write(`bench root: ${bench}\n`);
  const stateFile = `${bench}/round-r3.json`;
  const state = readState(stateFile);
  if (action === '--plan') return buildPlan({ entry, ticket, main, bench, cli: cliPath(cliArg), state, stateFile, list: loadSamples(repo) });
  if (!state.builds[ticket]) throw new Problem(`run --round r3 --build ${ticket} --plan first`);
  if (action === '--collect') return buildCollect({ ticket, main, bench, state, stateFile, deps });
  return buildJudge({ def, entry, ticket, bench, state, stateFile, list: loadSamples(repo) });
}

// ---- the report: --score --part <p> prints one part's section, no further flag writes docs/benchmark/round-r3.md and round-r3.json -------------------------------
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const readText = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };

// Minutes between the commit that recorded a real judge sample's finding and the commit that fixed it, from git (commit times; not agent minutes). The recording commit is the sample's own `recorded`,
// else the `recorded` of another sample of the same finding, else the sample's base. `{ <n>: minutes | null }`.
function fixMinutesOf(main, all) {
  const timeOf = (sha) => { try { return Number(gitIn(main, ['show', '-s', '--no-show-signature', '--format=%ct', sha]).trim()) * 1000; } catch { return null; } };
  const recorded = new Map();
  for (const s of all) if (HEX40.test(s.recorded ?? '')) for (const k of s.known ?? []) recorded.set(k.id, s.recorded);
  const out = {};
  for (const s of all.filter((x) => x.part === 'judge' && x.truth === 'real' && HEX40.test(x.fix ?? ''))) {
    const from = timeOf(s.recorded ?? recorded.get(s.known?.[0]?.id) ?? s.base), to = timeOf(s.fix);
    out[s.n] = from !== null && to !== null && to >= from ? (to - from) / 60000 : null;
  }
  return out;
}

// The bullets of the `## Controls` section of the replay report, or null.
function controlsOf(repo) {
  const text = readText(path.join(repo, 'docs', 'benchmark', 'round-r3-replay.md'));
  const m = text === null ? null : /^## Controls\r?\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(text);
  return m ? m[1].trim() : null;
}

// Everything the report reads besides the bench state: the sample list, the signal table, the fix times from git, the hand checks and answers and notes of the bench, and the paths to keep out of the public text.
function reportContext({ repo, def, deps }) {
  const { main, bench } = deps.mainBench(repo);
  const stateFile = `${bench}/round-r3.json`;
  if (!fs.existsSync(stateFile)) throw new Problem(`${stateFile} does not exist: run --round r3 --plan --part <part> first`);
  const state = readState(stateFile);
  const accord = configOf(repo).accord;
  const samples = loadSamples(repo);
  return {
    state,
    ctx: {
      def, samples, accord: accord === undefined ? undefined : String(accord),
      signals: readJson(path.join(repo, 'scripts', 'benchmark-signals-r3.json')), handcheck: readJson(`${bench}/round-r3-handcheck.json`), answers: readJson(`${bench}/round-r3-answers.json`),
      notes: readText(`${bench}/round-r3-notes.md`), controls: controlsOf(repo), fixMinutes: fixMinutesOf(main, [...samples, ...state.falseSamples]),
      // Replies quote a replay ticket's owner words from before ST-LN-48 translated them; the public report carries ST-LN-48's English.
      redact: [[bench, '<bench>'], [main, '<repo>'], [slashed(os.homedir()), '<home>'],
        ['ko dc th\u00eam r\u01b0\u1eddm r\u00e0 cho user', 'must not add clutter for the user'], ['t\u1ea1m th\u1eddi ch\u1ec9 support cho claude th\u00f4i', 'for now only support claude']],
    },
  };
}

function scorePart({ repo, def, part, deps }) {
  if (!def.parts[part]) throw new Problem(`part ${part} is not in the r3 entry`);
  const { state, ctx } = reportContext({ repo, def, deps });
  process.stdout.write(partSection(part, { ...ctx, state }) + '\n');
  return 0;
}

// The `## Corrections` section of round-r3.md is written by hand: from its heading to the next `## ` one.
const CORRECTIONS = /^## Corrections\r?\n(?:(?!## ).*(?:\r?\n|$))*/m;

function writeReport({ repo, def, deps }) {
  const { state, ctx } = reportContext({ repo, def, deps });
  const dir = path.join(repo, 'docs', 'benchmark');
  fs.mkdirSync(dir, { recursive: true });
  const page = path.join(dir, 'round-r3.md');
  const kept = CORRECTIONS.exec(readText(page) ?? '')?.[0] ?? '';
  // A new report keeps that section, before its first section.
  fs.writeFileSync(page, r3Report(state, ctx).replace(/^## /m, (heading) => kept + heading));
  fs.writeFileSync(path.join(dir, 'round-r3.json'), JSON.stringify(r3Json(state, ctx), null, 2) + '\n');
  process.stdout.write('docs/benchmark/round-r3.md\ndocs/benchmark/round-r3.json\n');
  return 0;
}

// ---- entry ----------------------------------------------------------------------------------------------------------------
const MODES = ['--plan', '--collect', '--pending', '--step-up', '--followup', '--judge', '--score'];
const TAKES_CLI = ['--plan', '--step-up', '--followup'];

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
    if (args.length === 0) return writeReport({ repo, def: await loadDef(repo), deps });
    if (args[0] === '--build') {
      const [, ticket, action, ...more] = args;
      if (typeof ticket !== 'string' || ticket === '' || ticket.startsWith('--') || !['--plan', '--collect', '--judge'].includes(action)) return err(USAGE);
      let cli;
      if (more.length) {
        if (action !== '--plan' || more.length !== 2 || more[0] !== '--cli' || !path.isAbsolute(more[1])) return err(USAGE);
        cli = slashed(more[1]);
      }
      return await buildPart({ repo, def: await loadDef(repo), ticket, action, cliArg: cli, deps });
    }
    if (args[0] === '--reset-replay') {
      if (args.length !== 2 || args[1] === '' || args[1].startsWith('--')) return err(USAGE);
      return resetPart({ repo, tag: args[1], deps });
    }
    if (!MODES.includes(args[0])) return err(USAGE);
    let part, cliArg, label = false;
    const rest = args.slice(1);
    for (let i = 0; i < rest.length;) {
      if (rest[i] === '--label' && args[0] === '--judge' && !label) { label = true; i += 1; continue; }
      if (rest[i] === '--part' && rest[i + 1] !== undefined && part === undefined) part = rest[i + 1];
      else if (TAKES_CLI.includes(args[0]) && rest[i] === '--cli' && rest[i + 1] !== undefined && cliArg === undefined) cliArg = rest[i + 1];
      else return err(USAGE);
      i += 2;
    }
    if (!ALL_PARTS.includes(part)) return err(`part ${part ?? '(none)'} is not one of ${ALL_PARTS.join(', ')}\n${USAGE}`);
    if (cliArg !== undefined && !path.isAbsolute(cliArg)) return err('--cli must be an absolute path');
    if (args[0] === '--step-up' && !['executor', 'scout'].includes(part)) return err(`--step-up takes the part executor or scout, not ${part}\n${USAGE}`);
    if (args[0] === '--followup' && !['planner', 'executor'].includes(part)) return err(`--followup takes the part planner or executor, not ${part}\n${USAGE}`);
    const cliOf = cliArg === undefined ? undefined : slashed(cliArg);
    if (args[0] === '--plan') return await planPart({ repo, def: await loadDef(repo), part, cliArg: cliOf, deps });
    if (args[0] === '--step-up') return await stepUpPart({ repo, def: await loadDef(repo), part, cliArg: cliOf, deps });
    if (args[0] === '--followup') return await followupPart({ repo, def: await loadDef(repo), part, cliArg: cliOf, deps });
    if (args[0] === '--score') return scorePart({ repo, def: await loadDef(repo), part, deps });
    if (args[0] === '--judge') return await judgePart({ repo, def: await loadDef(repo), part, label, deps });
    return await (args[0] === '--collect' ? collectPart : pendingPart)({ repo, part, deps });
  } catch (e) {
    if (e instanceof Problem) return err(e.message);
    throw e;
  }
}
