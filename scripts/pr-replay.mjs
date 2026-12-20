#!/usr/bin/env node
// Runner of the pull request review replay (Phase 10.1.1 plan 12, D-21): the free tooling that lets a merged pull request of this repository be reviewed again by the new lenses, round by round, and measured against
// the rounds of its ticket's own review.md. accord calls no model here: `--plan` prints the dispatch table, the session dispatches the rows, `--collect` reads the transcripts back, `--pending` lists what still has to run.
// Nothing is posted and no pull request is touched: the only gh call is `gh pr view --json title,body`. Exit codes: 0 done, 1 a check failed (printed), 2 usage or environment (stderr).
//   node scripts/pr-replay.mjs --candidates | --rounds <pr> | --prepare <pr> | --estimate --prs <list> | --approve "<words>" --prs <list> | --plan <pr> --round <k> | --collect <pr> --round <k> | --pending <pr> [--round <k>]
//                              | --score <pr> | --report          options: --bench <dir> (default accord-bench/pr-replay beside the repository), --repo <owner/name> (default: the GitHub origin remote), --cli <absolute path of a built cli.js>
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { leakCheck } from './r3-replay.mjs';
import { mainBench, readSessions, defaultDirs } from './benchmark.mjs';
import { isLoaded } from './r3-run.mjs';
import { contaminated } from './r3-score.mjs';
import { buildReplayRepo, changedBetween, leakInFiles, listCandidates, reviewText, roundHeads, ticketText } from './pr-replay-repo.mjs';
import { areasOf, isCommitList, mergeFindings, packageCoverage, packageLenses, parseOriginal, parseReplay, pendingRows, purposeOf, reportText, rowTag, rowsOfRound, scorePr, securityTriggered, threadsText } from './pr-replay-score.mjs';
import { describe, dispatchTable, matchNamed } from './round.mjs';

const REPO_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url))).replace(/\\/g, '/');
const BENCH_BESIDE = ['accord-bench', 'pr-replay']; // the default bench: this folder beside the repository's own
const REPO_NAME = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;
const AGENT = 'accord-foreign-reviewer';
const SPLIT_LINES = 1500; // review-pr/lenses.md: over about 1500 changed lines the five core lenses run per area
const SPEC = { pr: /^\d+$/, round: /^[1-9]\d*$/ };
const OPTS = { exec: { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] } };

const USAGE = 'usage: node scripts/pr-replay.mjs --candidates\n'
  + '       node scripts/pr-replay.mjs --rounds <pr>\n'
  + '       node scripts/pr-replay.mjs --prepare <pr> [--cli <absolute path of a built cli.js>]\n'
  + '       node scripts/pr-replay.mjs --estimate --prs <pr,pr,...>\n'
  + '       node scripts/pr-replay.mjs --approve "<the owner\'s words>" --prs <pr,pr,...>\n'
  + '       node scripts/pr-replay.mjs --plan <pr> --round <k> [--cli <absolute path of a built cli.js>]\n'
  + '       node scripts/pr-replay.mjs --collect <pr> --round <k> [--cli <absolute path of a built cli.js>]\n'
  + '       node scripts/pr-replay.mjs --pending <pr> [--round <k>]\n'
  + '       node scripts/pr-replay.mjs --score <pr>\n'
  + '       node scripts/pr-replay.mjs --report\n'
  + '       --bench <dir>: the bench root (default accord-bench/pr-replay beside the repository); --repo <owner/name>: the GitHub repository --prepare reads pull requests from (default: the GitHub origin remote); --transcripts <dir,dir>: transcript folders to read in place of this repository\'s own\n';

class Problem extends Error {}
const slashed = (p) => String(p).replace(/\\/g, '/');
const msgOf = (e) => (e instanceof Problem ? e.message : String(e?.message ?? e).split('\n').slice(0, 3).join(' '));

// ---- arguments ---------------------------------------------------------------------------------------------------------------
const VALUE_FLAGS = ['--bench', '--repo', '--cli', '--round', '--prs', '--approve', '--transcripts', '--rounds', '--prepare', '--plan', '--collect', '--pending', '--score'];
const BOOL_FLAGS = ['--estimate', '--report', '--candidates'];
function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (BOOL_FLAGS.includes(a)) { opts[a.slice(2)] = true; continue; }
    if (!VALUE_FLAGS.includes(a)) throw new Problem(`unknown argument ${JSON.stringify(a)}\n${USAGE}`);
    const v = argv[i + 1];
    if (v === undefined || (v.startsWith('--') && v.length > 2)) throw new Problem(`${a} needs a value\n${USAGE}`);
    opts[a.slice(2)] = v;
    i++;
  }
  return opts;
}
function prOf(v, flag) {
  if (typeof v !== 'string' || !SPEC.pr.test(v)) throw new Problem(`${flag} takes a pull request number, digits only: ${JSON.stringify(v)}`);
  return Number(v);
}
// The pull request numbers of a comma-separated --prs value, in the order given, a repeat dropped.
export function prListOf(arg) {
  const parts = String(arg ?? '').split(',').map((x) => x.trim());
  if (typeof arg !== 'string' || !parts.every((x) => SPEC.pr.test(x))) throw new Problem(`--prs takes pull request numbers separated by commas: ${JSON.stringify(arg)}`);
  return [...new Set(parts.map(Number))];
}
// owner/name of a GitHub remote url in its https, scp-like and ssh spellings; undefined for any other host or text.
export function repoOfRemote(url) {
  const m = /^(?:https?:\/\/(?:[^@/\s]+@)?|ssh:\/\/git@|git@)github\.com[/:]([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/.exec(String(url ?? '').trim());
  return m ? `${m[1]}/${m[2]}` : undefined;
}
// The repository `gh` reads pull requests from: --repo, else the GitHub origin remote of this checkout.
function githubRepo(arg) {
  if (arg !== undefined) {
    if (!REPO_NAME.test(arg)) throw new Problem(`--repo takes owner/name: ${JSON.stringify(arg)}`);
    return arg;
  }
  let url = '';
  try { url = execFileSync('git', ['-C', REPO_ROOT, 'remote', 'get-url', 'origin'], OPTS.exec); } catch { /* no origin: named below */ }
  const named = repoOfRemote(url);
  if (named === undefined) throw new Problem('the GitHub repository is not known: pass --repo <owner/name>, or give this checkout a GitHub remote named origin');
  return named;
}
function roundOf(v) {
  if (typeof v !== 'string' || !SPEC.round.test(v)) throw new Problem(`--round takes a round number from 1: ${JSON.stringify(v)}`);
  return Number(v);
}

// ---- state: <bench>/state.json -------------------------------------------------------------------------------------------------
const emptyState = () => ({ prs: {}, plans: {}, rows: {}, runs: {}, coverage: {} });
function readState(bench) {
  const file = `${bench}/state.json`;
  if (!fs.existsSync(file)) return emptyState();
  try { return { ...emptyState(), ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch (e) { throw new Problem(`${file} does not parse: ${e.message}; restore it or remove it`, { cause: e }); }
}
// Written beside the file and renamed onto it, so a stop in the middle leaves the earlier state whole.
function saveState(bench, state) {
  fs.mkdirSync(bench, { recursive: true });
  const file = `${bench}/state.json`;
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

// ---- the CLI and the rendered reviewer -------------------------------------------------------------------------------------------
function cliPath(arg) {
  const cli = slashed(arg ?? path.join(REPO_ROOT, 'packages', 'cli', 'dist', 'cli.js'));
  if (!path.isAbsolute(cli) || !fs.existsSync(cli)) throw new Problem(`${cli} is not the absolute path of a built cli.js; run npm run build first or pass --cli`);
  return cli;
}
function cliVersion(cli) {
  const v = execFileSync(process.execPath, [cli, '--version'], OPTS.exec).trim();
  if (!/^\d+\.\d+\.\d+$/.test(v)) throw new Problem(`${cli} --version printed ${JSON.stringify(v)}, not x.y.z`);
  return v;
}
// The CLI inside a replay repository, through `process.execPath` (never a shim); { ok, out } or { ok: false, status, out, err }.
function cliRun(cli, cwd, args) {
  try { return { ok: true, status: 0, out: execFileSync(process.execPath, [cli, ...args], { cwd, ...OPTS.exec }) }; } catch (e) {
    return { ok: false, status: typeof e.status === 'number' ? e.status : 2, out: String(e.stdout ?? ''), err: String(e.stderr || e.message || e).trim() };
  }
}
// model and effort of the rendered reviewer of this repository (.claude/agents/accord-foreign-reviewer.md): what the session's own dispatch would use.
function reviewerSettings() {
  const file = path.join(REPO_ROOT, '.claude', 'agents', `${AGENT}.md`);
  if (!fs.existsSync(file)) throw new Problem(`${slashed(file)} is missing; run accord skills sync in this repository first`);
  const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(fs.readFileSync(file, 'utf8'))?.[1] ?? '';
  const get = (key) => new RegExp(`^${key}:\\s*"?([A-Za-z0-9._-]+)"?\\s*$`, 'm').exec(head)?.[1];
  const model = get('model'), effort = get('effort');
  if (!model || !effort) throw new Problem(`${slashed(file)} names no model or effort`);
  return { model, effort };
}

// ---- the description of every row: bench pr<pr> r<k> <lens> (the Dispatch description grammar) --------------------------------------
const nameOf = (pr) => `pr${pr}`;
const slugOf = (tag) => tag.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');

// ---- --candidates, --rounds -----------------------------------------------------------------------------------------------------
function candidatesMode() {
  const list = listCandidates(REPO_ROOT);
  process.stdout.write('pr | ticket | rounds | changed lines\n');
  for (const c of list.filter((x) => x.rounds >= 3)) process.stdout.write(`#${c.pr} | ${c.ticket} | ${c.rounds} | ${c.lines ?? '-'}\n`);
  process.stdout.write(`${list.filter((x) => x.rounds >= 3).length} merged ticket pull requests with three review rounds or more (of ${list.length} with a review record)\n`);
  return 0;
}

function roundsMode(pr) {
  const spec = roundHeads(REPO_ROOT, pr);
  const out = [`pr: ${pr}`, `merge: ${spec.merge}`, `base: ${spec.base}`, `ticket: ${spec.ticket}`, `method: ${spec.method}`];
  for (const r of spec.rounds) out.push(`round ${r.k}: ${r.head}`);
  const same = spec.rounds.filter((r, i) => i > 0 && r.head === spec.rounds[i - 1].head).map((r) => r.k);
  if (same.length) out.push(`note: round ${same.join(', ')} reviewed the same commit as the round before (no code changed between them)`);
  process.stdout.write(out.join('\n') + '\n');
  return 0;
}

// ---- --prepare --------------------------------------------------------------------------------------------------------------------
const FIRST_CHARS = 60;
// The texts a leak scan looks for: the first 60 characters of each original finding (a text under 20 characters would match by chance and is left out).
const findingTexts = (rounds) => [...new Set(rounds.flatMap((r) => r.findings.map((f) => f.text.slice(0, FIRST_CHARS))).filter((t) => t.length >= 20))];

// What the change is for: the ticket's title and Intent. The pull request's own body goes after it only when it is prose: a ticket pull request's body lists its branch's commit subjects, the fixes of later rounds among them (T-10.1.1-32).
function descriptionOf(purpose, described) {
  const out = [`# ${purpose.title || described.title || 'The change'}`, '', purpose.text || '(the ticket states no intent)', ''];
  const body = String(described.body ?? '').trim();
  if (body !== '' && !isCommitList(body)) out.push('## Pull request', '', `${described.title ?? ''}`, '', body, '');
  return out.join('\n');
}

function prepareMode(pr, { bench, cliArg, repoArg }) {
  const state = readState(bench);
  if (state.prs[pr]) throw new Problem(`pull request #${pr} is already prepared under ${bench}/${pr}; remove that folder and its state entry to prepare it again`);
  const repoName = githubRepo(repoArg);
  const cli = cliPath(cliArg);
  const version = cliVersion(cli);
  const spec = roundHeads(REPO_ROOT, pr);
  const original = parseOriginal(reviewText(REPO_ROOT, spec));
  let described;
  try {
    described = JSON.parse(execFileSync('gh', ['pr', 'view', String(pr), '--repo', repoName, '--json', 'title,body'], OPTS.exec));
  } catch (e) { throw new Problem(`gh pr view ${pr} failed: ${String(e.stderr || e.message).trim().split('\n').slice(-1)[0]}`, { cause: e }); }
  const root = `${bench}/${pr}`;
  const dir = `${root}/repo`;
  // review IN-07: the ticket is read before the replay repository is built, so a ticket that cannot be read leaves nothing behind
  const purpose = purposeOf(ticketText(REPO_ROOT, spec));
  const built = buildReplayRepo(REPO_ROOT, spec, dir, version);
  const description = `${root}/description.md`;
  fs.writeFileSync(description, descriptionOf(purpose, described));
  // The replay repository and the description must hold no original finding: a hit removes what this call made and fails the check.
  const texts = findingTexts(original);
  const leaks = [...(texts.length ? leakCheck(built.dir, texts) : []), ...(texts.length ? leakInFiles([description], texts) : [])];
  if (leaks.length) {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    process.stdout.write(`leak: the replay or the description holds an original finding text: ${[...new Set(leaks)].map((t) => JSON.stringify(t)).join('; ')}\n`);
    return 1;
  }
  const heads = built.rounds;
  const changed = {};
  heads.forEach((r, i) => { changed[r.k] = changedBetween(built.dir, i === 0 ? built.base : heads[i - 1].head, r.head); });
  state.prs[pr] = {
    pr, ticket: spec.ticket, merge: spec.merge, method: spec.method, version, repo: built.dir, description, baseOriginal: spec.base, base: built.base, rounds: heads, changed, original,
  };
  saveState(bench, state);
  process.stdout.write([`bench root: ${bench}`, `prepared: #${pr} ${spec.ticket}: ${built.dir}`, `rounds: ${heads.map((r) => r.k).join(', ')} (heads by ${spec.method})`, `pin: ${version}`, `leak scan: ${texts.length} original finding texts, none found`, `description: ${description}`].join('\n') + '\n');
  return 0;
}

// ---- --approve ------------------------------------------------------------------------------------------------------------------------
// The total the estimate prints and --approve checks: one expression, so the figure shown and the figure checked cannot drift.
export function estimateTotalMtok(prs) {
  return prs.length * TOKENS_EACH;
}
// Whether what the person typed is the total in millions: the number, with the trailing M the estimate line prints allowed.
export function retypeMatches(typed, mtok) {
  const bare = String(typed ?? '').trim().replace(/[Mm]$/, '');
  return /^[0-9]+(\.[0-9]+)?$/.test(bare) && Number(bare) === mtok;
}
const nextLine = (input) => new Promise((resolve) => {
  const rl = readline.createInterface({ input });
  let got = false;
  rl.once('line', (line) => { got = true; rl.close(); resolve(line); });
  rl.once('close', () => { if (!got) resolve(''); });
});
// An approval stands for the owner's money, so only a person at a terminal gives one: the total estimated tokens, in millions, is retyped. A refusal here is a failed check (1), not a usage error (2).
export async function approveMode(words, prsArg, { bench, input = process.stdin }) {
  try {
    if (input.isTTY !== true) {
      process.stderr.write('--approve needs a person at a terminal: run it yourself in a terminal and retype the total estimated tokens, in millions, that --estimate printed\n');
      return 1;
    }
    if (typeof words !== 'string' || words.trim() === '') throw new Problem('--approve needs the owner\'s words, in English (marked "(translated from Vietnamese)" when translated)');
    const prs = prListOf(prsArg);
    const total = estimateTotalMtok(prs);
    process.stdout.write(`total: ${prs.length} pull requests, about ${total}M tokens; type that number of millions to approve: `);
    const typed = await nextLine(input);
    process.stdout.write('\n');
    if (!retypeMatches(typed, total)) {
      process.stderr.write(`not approved: the total is ${total} (million tokens) and ${JSON.stringify(String(typed).trim().slice(0, 40))} is not that number; nothing was written\n`);
      return 1;
    }
    const state = readState(bench);
    state.approved = { at: new Date().toISOString(), words: words.trim(), prs };
    saveState(bench, state);
    process.stdout.write(`approved: pull requests ${prs.map((p) => `#${p}`).join(', ')}\n`);
    return 0;
  } catch (e) {
    process.stderr.write(msgOf(e) + '\n');
    return 2;
  }
}

// A paid dispatch needs the owner's yes: nothing is planned for a pull request the state holds no approval for (T-10.1.1-33).
function requireApproval(state, pr) {
  const a = state.approved;
  if (!a || !Array.isArray(a.prs)) throw new Problem(`no approval in the state: the owner's yes comes first (node scripts/pr-replay.mjs --approve "<words>" --prs ${pr}); nothing is planned or dispatched before it`);
  if (!a.prs.includes(pr)) throw new Problem(`pull request #${pr} is not among the approved ones (${a.prs.map((p) => `#${p}`).join(', ')}); nothing is planned for it`);
}

// ---- rows, records and the transcript pool -------------------------------------------------------------------------------------------
// A row is saved under its full description (`bench pr<pr> r<k> <lens>[ <area>][ retry]`), built only as describe(rowTag(row), 'pr<pr>'): --collect matches runs by it and --pending lists the rows without one.
const keyOf = (pr, row) => describe(row.tag, nameOf(pr));
const rowsOf = (state, pr, k) => Object.values(state.rows).filter((r) => r.pr === pr && (k === undefined || r.k === k)).sort((a, b) => a.k - b.k);
const clean = (run) => run !== undefined && !run.loaded && run.contaminated.length === 0;
const minutes = (ms) => (ms / 60000).toFixed(1);
const slurp = (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : undefined);
const whyNot = (run) => [
  ...(run.loaded ? [`loaded: ${minutes(run.wall)} min wall-clock against ${minutes(run.ms)} min active`] : []),
  ...(run.contaminated.length ? [`contaminated: ${run.contaminated.join('; ')}`] : []),
];

// The finished runs of this repository's sessions (the same readers the r3 round uses), or of the folders `--transcripts` lists; no transcript folder is an empty pool.
function transcriptPool(listed) {
  if (listed !== undefined) return readSessions(listed.split(',').map((d) => path.resolve(d.trim())).filter((d) => fs.existsSync(d))).runs;
  const { main } = mainBench(REPO_ROOT);
  let dirs = [];
  try { dirs = defaultDirs(main); } catch { /* no ~/.claude/projects here */ }
  return readSessions(dirs).runs;
}

// The record kept of one run: reply, usage, times, and what it read, edited, searched and ran. A reviewer may read the replay repository, its description, its brief and its threads file, and nothing else.
function recordOf(run, { rec, bench, pr }) {
  const wall = run.start != null && run.end != null ? run.end - run.start : 0;
  const paths = (list) => (list ?? []).map((x) => ({ path: x.path }));
  const reads = paths(run.reads), edits = paths(run.edits), searches = paths(run.searches);
  const commands = (run.commands ?? []).map((c) => ({ command: c.command, ts: c.ts }));
  const root = `${bench}/${pr}`;
  const allowed = [`${root}/briefs`, `${root}/threads`, rec.description];
  const later = [rec.merge, rec.baseOriginal, ...rec.rounds.map((r) => r.original)];
  return {
    id: run.id, start: run.start, end: run.end, ms: run.ms, wall, loaded: isLoaded(wall, run.ms), usage: run.usage, reply: run.lastText, turns: run.turns.length,
    reads, edits, searches, commands,
    contaminated: contaminated({ reads, edits, searches, commands }, { root: rec.repo, allowed, later }),
  };
}

// The pool of transcripts without the runs already stored as loaded or contaminated (they never count again; a re-run of the same description is the next run of it), then match what is left to the open rows:
// a loaded or contaminated match leaves the pool and the next run of its description is considered. Returns the open rows' counted runs, their bad runs and the lines that say why a run does not count.
function matchOpen({ pr, rows, store, pool, rec, bench }) {
  const known = new Set(Object.values(store).filter((x) => !clean(x)).map((x) => x.id));
  pool = pool.filter((x) => !known.has(x.id));
  const open = rows.filter((r) => !clean(store[keyOf(pr, r)]));
  const bad = new Map(open.map((r) => [r.tag, []]));
  const byTag = new Map(open.map((r) => [r.tag, r]));
  let match;
  for (;;) {
    match = matchNamed(open, pool, nameOf(pr), slurp);
    let removed = false;
    for (const [tag, run] of match.counted) {
      const made = recordOf(run, { rec, bench, pr });
      if (clean(made)) continue;
      bad.get(tag).push(made);
      pool = pool.filter((x) => x.id !== run.id);
      removed = true;
    }
    if (!removed) break;
  }
  return { open, match, bad, byTag, pool };
}

// Match the saved rows to the finished runs and keep each row's record in `store` (by description); returns the lines that say why a run does not count. A row whose stored run is clean is not looked at again.
function settleRows({ pr, rows, store, pool, rec, bench }) {
  const { open, match, bad } = matchOpen({ pr, rows, store, pool, rec, bench });
  const lines = [];
  for (const row of open) {
    const key = keyOf(pr, row);
    const prev = store[key];
    const run = match.counted.get(row.tag);
    const found = [...bad.get(row.tag)];
    const seen = new Set();
    const earlier = [...(prev?.superseded ?? []), ...(prev && !clean(prev) ? [{ ...prev, superseded: undefined }] : []), ...found].filter((x) => (seen.has(x.id) ? false : (seen.add(x.id), true)));
    let current;
    if (run) current = recordOf(run, { rec, bench, pr });
    else if (found.length) current = found.sort((a, b) => (b.start ?? 0) - (a.start ?? 0))[0];
    if (!current) {
      if (prev && !clean(prev)) lines.push(`  ${row.tag}: run ${prev.id} is not counted (${whyNot(prev).join('; ')})`);
      continue;
    }
    store[key] = { ...current, superseded: earlier.filter((x) => x.id !== current.id) };
    if (!clean(current)) lines.push(`  ${row.tag}: run ${current.id} is not counted (${whyNot(current).join('; ')})`);
  }
  for (const x of match.notCounted.filter((n) => !/^no run described/.test(n.reason))) lines.push(`  ${x.tag}: ${x.reason}`);
  return lines;
}

// ---- --plan ----------------------------------------------------------------------------------------------------------------------
function briefText(row, ctx) {
  const lines = [`Lens: ${row.lens}${row.kind ? ` (${row.kind})` : ''}`, `Description file: ${ctx.description}`];
  lines.push(row.lens === 'security' ? `Security package: ${ctx.securityFile}` : `Package: ${ctx.packageFile}`);
  if (row.area) lines.push(`Area: ${row.area} (report on, and list under Coverage:, only the files under this prefix)`);
  if (row.lens === 'threads') lines.push(`Threads file: ${ctx.threadsFile}`);
  if (ctx.closing) lines.push('This is a closing round: report findings only inside the package\'s diff; anything outside it goes under Deferred: with its failing case, except a risk: security or risk: data-loss finding, which is a numbered finding in every round.');
  if (row.retry) {
    lines.push(row.noBlock || !row.missing?.length
      ? 'Your earlier reply did not start with the Coverage: block. Read every file the package lists under ## Coverage whole in the export folder and start your reply with that block.'
      : `Your earlier reply did not cover these files: ${row.missing.join(', ')}. Read each whole in the export folder and start your reply with the Coverage: block naming every file you read.`);
  }
  lines.push(row.lens === 'threads'
    ? 'Answer each earlier finding of the threads file, one line each: ADDRESSED <path>:<line> or NOT ADDRESSED <path>:<line> — <what still fails>. You read only the files named here and the export folder; you run nothing and post nothing.'
    : 'Start your reply with the Coverage: block. You read only the files named here and the export folder; you run nothing and post nothing.');
  return lines.join('\n') + '\n';
}

function makePackage({ cli, dir, pr, k, base, head, security }) {
  const name = `${nameOf(pr)}-r${k}${security ? '-security' : ''}.md`;
  const r = cliRun(cli, dir, ['diff-package', base, head, ...(security ? ['--security'] : []), '--out', name]);
  if (!r.ok) throw new Problem(`accord diff-package ${security ? '--security ' : ''}failed (exit ${r.status}): ${r.err}`);
  const file = /^file:\s*(.+)$/m.exec(r.out)?.[1]?.trim();
  const lines = Number(/^Changed lines:\s*(\d+)/m.exec(r.out)?.[1]);
  if (!file || !Number.isFinite(lines)) throw new Problem(`accord diff-package printed no file: or Changed lines: line: ${r.out.trim()}`);
  return { file: slashed(file), lines, text: fs.readFileSync(file, 'utf8') };
}

// The findings of every counted reply of the rounds before `k`, merged: what the `threads` reviewer of a closing round answers.
function earlierFindings(state, pr, k) {
  const out = [];
  for (const row of rowsOf(state, pr).filter((r) => r.k < k)) {
    const run = state.runs[keyOf(pr, row)];
    if (clean(run)) out.push(...parseReplay(run.reply).findings);
  }
  return mergeFindings(out);
}

function planMode(pr, k, { bench, cliArg }) {
  const state = readState(bench);
  requireApproval(state, pr);
  const rec = state.prs[pr];
  if (!rec) throw new Problem(`pull request #${pr} is not prepared: run --prepare ${pr} first`);
  if (k > rec.rounds.length) throw new Problem(`pull request #${pr} has ${rec.rounds.length} rounds, not ${k}`);
  if (k >= 2) {
    const before = rowsOf(state, pr, k - 1);
    const open = before.filter((r) => !clean(state.runs[keyOf(pr, r)]));
    if (!before.length || open.length) {
      process.stdout.write(before.length ? `round ${k - 1} still has pending rows; collect them first (--collect ${pr} --round ${k - 1}):\n${dispatchTable(open, nameOf(pr))}pending rows: ${open.length}\n` : `round ${k - 1} was not planned; plan and collect it first\n`);
      return 1;
    }
  }
  const cli = cliPath(cliArg);
  const settings = reviewerSettings();
  const base = k === 1 ? rec.base : rec.rounds[k - 2].head;
  const head = rec.rounds[k - 1].head;
  const main = makePackage({ cli, dir: rec.repo, pr, k, base, head, security: false });
  const sec = makePackage({ cli, dir: rec.repo, pr, k, base, head, security: true });
  const leaks = leakInFiles([main.file, sec.file, rec.description], findingTexts(rec.original));
  if (leaks.length) throw new Problem(`a package or the description holds an original finding text: ${leaks.map((t) => JSON.stringify(t)).join('; ')}`);
  const covered = packageCoverage(main.text);
  const areas = main.lines > SPLIT_LINES ? areasOf(covered) : [];
  if (areas.length) {
    const proof = cliRun(cli, rec.repo, ['coverage', 'areas', ...areas, '--package', main.file]);
    if (!proof.ok) throw new Problem(`accord coverage areas did not prove the areas ${areas.join(' ')} (exit ${proof.status}): ${`${proof.out}\n${proof.err}`.trim()}`);
  }
  const lenses = packageLenses(main.text);
  if (!lenses.length) throw new Problem(`${main.file} prints no ### Lens block`);
  const plan = { base, head, packageFile: main.file, securityFile: sec.file, lines: main.lines, areas, triggered: securityTriggered(sec.text) };
  const threadsFile = `${bench}/${pr}/threads/r${k}.md`;
  if (k >= 2) {
    fs.mkdirSync(path.dirname(threadsFile), { recursive: true });
    fs.writeFileSync(threadsFile, threadsText(earlierFindings(state, pr, k)));
  }
  const ctx = { description: rec.description, packageFile: main.file, securityFile: sec.file, threadsFile, closing: k >= 2 };
  const planned = [];
  const prepared = Date.now();
  fs.mkdirSync(`${bench}/${pr}/briefs`, { recursive: true });
  for (const row of rowsOfRound({ k, lenses, areas, triggered: plan.triggered })) {
    const tag = rowTag(row);
    const key = describe(tag, nameOf(pr));
    const prompt = `${bench}/${pr}/briefs/${slugOf(tag)}.md`;
    fs.writeFileSync(prompt, briefText(row, ctx));
    const saved = { ...row, pr, tag, agent: AGENT, model: settings.model, effort: settings.effort, prompt, prepared: state.rows[key]?.prepared ?? prepared, replay: rec.repo };
    state.rows[key] = saved;
    planned.push(saved);
  }
  (state.plans[pr] ??= {})[k] = plan;
  saveState(bench, state);
  process.stdout.write(`bench root: ${bench}\n`);
  process.stdout.write(`round ${k}: ${main.lines} changed lines, ${covered.length} files to cover${areas.length ? `, ${areas.length} areas (proven by accord coverage areas): ${areas.join(' ')}` : ''}${plan.triggered ? ', security trigger' : ''}\n`);
  if (!covered.length) process.stdout.write(`note: round ${k} changed no file since the earlier reviewed head; its reviewers have nothing new to read\n`);
  process.stdout.write(dispatchTable(planned, nameOf(pr)));
  process.stdout.write("Dispatch every row: description, subagent_type, model and effort as shown, and the prompt file's text as the prompt.\n");
  return 0;
}

// ---- --collect -----------------------------------------------------------------------------------------------------------------------
// The outcome of accord coverage check (D-03) from its run `{ ok, status, out, err }`: { status: 'pass', skipped } | { status: 'read with skips', skipped } | { status: 'miss', missing, noBlock, skipped }
// | { status: 'error', message }. Review WR-05: exit 0 is `pass` only when no file was skipped; a skipped file is never read, so a reply with skips is `read with skips`, never full coverage.
export function coverageStatus(r) {
  const text = `${r.out}\n${r.err ?? ''}`;
  const skipped = [...text.matchAll(/^skipped:\s*(.+)$/gm)].map((m) => m[1].trim());
  if (r.ok) return { status: skipped.length === 0 ? 'pass' : 'read with skips', skipped };
  if (r.status !== 1) return { status: 'error', message: text.trim() };
  const missing = (/^fail: missing coverage:\s*(.+)$/m.exec(text)?.[1] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return { status: 'miss', missing, noBlock: /^fail: the reply does not start with a Coverage: block/m.test(text), skipped };
}
// accord coverage check on a stored reply: coverageStatus of its run.
function coverageCheck({ cli, rec, plan, row, file }) {
  return coverageStatus(cliRun(cli, rec.repo, ['coverage', 'check', file, '--package', row.lens === 'security' ? plan.securityFile : plan.packageFile, ...(row.area ? ['--area', row.area] : [])]));
}

function collectMode(pr, k, { bench, cliArg, transcripts }) {
  const state = readState(bench);
  const rec = state.prs[pr];
  if (!rec) throw new Problem(`pull request #${pr} is not prepared: run --prepare ${pr} first`);
  const plan = state.plans[pr]?.[k];
  if (!plan) throw new Problem(`round ${k} of #${pr} is not planned: run --plan ${pr} --round ${k} first`);
  const cli = cliPath(cliArg);
  const rows = rowsOf(state, pr, k);
  const lines = settleRows({ pr, rows, store: state.runs, pool: transcriptPool(transcripts), rec, bench });
  fs.mkdirSync(`${bench}/${pr}/replies`, { recursive: true });
  const retries = [];
  for (const row of rows) {
    const key = keyOf(pr, row);
    const run = state.runs[key];
    if (!clean(run) || state.coverage[key]?.runId === run.id) continue;
    const file = `${bench}/${pr}/replies/${slugOf(row.tag)}.md`;
    fs.writeFileSync(file, run.reply ?? '');
    if (row.lens === 'threads') { state.coverage[key] = { runId: run.id, status: 'n/a' }; continue; }
    const c = coverageCheck({ cli, rec, plan, row, file });
    if (c.status === 'error') { saveState(bench, state); process.stdout.write(`coverage check exit 2 on ${row.tag}: ${c.message}\n`); return 2; }
    if (c.status === 'pass' || c.status === 'read with skips') { state.coverage[key] = { runId: run.id, status: c.status, skipped: c.skipped }; continue; }
    // D-04: a first miss gets one more run of the same lens naming the missing files; a second miss is kept as `did not read`, never as full coverage.
    if (row.retry) {
      state.coverage[key] = { runId: run.id, status: 'did not read', missing: c.missing, noBlock: c.noBlock, skipped: c.skipped };
      lines.push(`  lens ${row.lens}${row.area ? ` ${row.area}` : ''} did not read: ${c.noBlock ? 'no Coverage: block' : c.missing.join(', ')}`);
      continue;
    }
    state.coverage[key] = { runId: run.id, status: 'missed', missing: c.missing, noBlock: c.noBlock, skipped: c.skipped };
    const retry = { ...row, retry: true, missing: c.missing, noBlock: c.noBlock };
    retry.tag = rowTag(retry);
    const retryKey = keyOf(pr, retry);
    if (state.rows[retryKey]) continue;
    retry.prompt = `${bench}/${pr}/briefs/${slugOf(retry.tag)}.md`;
    retry.prepared = Date.now();
    fs.writeFileSync(retry.prompt, briefText(retry, { description: rec.description, packageFile: plan.packageFile, securityFile: plan.securityFile, threadsFile: '', closing: k >= 2 }));
    state.rows[retryKey] = retry;
    retries.push(retry);
  }
  saveState(bench, state);
  process.stdout.write(`bench root: ${bench}\n`);
  const all = rowsOf(state, pr, k);
  const counted = all.filter((r) => clean(state.runs[keyOf(pr, r)])).length;
  if (lines.length) process.stdout.write(lines.join('\n') + '\n');
  if (retries.length) process.stdout.write(`coverage retry (dispatch once more, then collect again):\n${dispatchTable(retries, nameOf(pr))}`);
  process.stdout.write(`counted: ${counted} of ${all.length}; not counted: ${lines.length}; retry rows added: ${retries.length}\n`);
  return 0;
}

// ---- --pending ---------------------------------------------------------------------------------------------------------------------
function pendingMode(pr, k, { bench, transcripts }) {
  const state = readState(bench);
  const rec = state.prs[pr];
  if (!rec) throw new Problem(`pull request #${pr} is not prepared: run --prepare ${pr} first`);
  const rows = rowsOf(state, pr, k);
  process.stdout.write(`bench root: ${bench}\n`);
  if (!rows.length) throw new Problem(`${k === undefined ? `pull request #${pr}` : `round ${k} of #${pr}`} has no planned row: run --plan first`);
  const open = rows.filter((r) => !clean(state.runs[keyOf(pr, r)]));
  // A run in the transcripts that matches an open row counts for it once it is clean; a bad one leaves the pool, as --collect treats it.
  const { pool } = matchOpen({ pr, rows, store: state.runs, pool: transcriptPool(transcripts), rec, bench });
  const pending = pendingRows(open, pool, nameOf(pr), slurp);
  process.stdout.write(dispatchTable(pending, nameOf(pr)));
  process.stdout.write(`pending rows: ${pending.length}\n`);
  return 0;
}

// ---- --estimate, --score, --report -----------------------------------------------------------------------------------------------
const TOKENS_EACH = 1; // millions: D-21's accepted figure, about 1M tokens a pull request

// The dry run: what the replay would dispatch and cost, from git alone. Nothing is dispatched.
function estimateMode(prs) {
  const out = [];
  for (const pr of prs) {
    try {
      const spec = roundHeads(REPO_ROOT, pr);
      const n = spec.rounds.length;
      out.push(`#${pr} (${spec.ticket}): ${n} rounds, at least ${n * 5 + (n - 1)} rows (five lenses a round and threads from round 2; areas, integration and security add more), about ${TOKENS_EACH}M tokens (D-21)`);
    } catch (e) { out.push(`#${pr}: rounds not resolved (${msgOf(e)}), about ${TOKENS_EACH}M tokens (D-21)`); }
  }
  out.push(`total: ${prs.length} pull requests, about ${estimateTotalMtok(prs)}M tokens; nothing is planned until the owner approves (--approve "<words>" --prs <list>)`);
  process.stdout.write(out.join('\n') + '\n');
  return 0;
}

// The counted runs of a pull request, by round, in the shape scorePr reads.
function scoreStateOf(state, pr) {
  const rec = state.prs[pr];
  const byRound = new Map();
  for (const row of rowsOf(state, pr)) {
    const key = keyOf(pr, row);
    const run = state.runs[key];
    if (!clean(run)) continue;
    if (!byRound.has(row.k)) byRound.set(row.k, []);
    byRound.get(row.k).push({ tag: row.tag, lens: row.lens, retry: row.retry === true, reply: run.reply, usage: run.usage, ms: run.ms, coverage: state.coverage[key] });
  }
  return { pr, ticket: rec.ticket, original: rec.original, changed: rec.changed, rounds: [...byRound].sort((a, b) => a[0] - b[0]).map(([k, runs]) => ({ k, runs })) };
}

function scoreMode(pr, { bench }) {
  const state = readState(bench);
  if (!state.prs[pr]) throw new Problem(`pull request #${pr} is not prepared: run --prepare ${pr} first`);
  const s = scorePr(scoreStateOf(state, pr));
  const text = (c) => `${c.Must}/${c.Should}/${c.Nice}`;
  const out = [`bench root: ${bench}`, `#${pr} ${s.ticket}`, 'round | replay Must/Should/Nice | deferred | ADDRESSED | NOT ADDRESSED | coverage misses | retries | did not read | tokens | minutes | original Must/Should/Nice'];
  for (const r of s.rounds) {
    const p = r.replay;
    out.push(`${r.k} | ${text(p.findings)} | ${p.deferred} | ${p.addressed} | ${p.notAddressed} | ${p.coverageMisses} | ${p.retries} | ${p.didNotRead} | ${p.tokens} | ${p.minutes} | ${r.original ? text(r.original.findings) : '-'}`);
  }
  out.push(`unchanged-path share: replay ${s.replayShare.unchanged}/${s.replayShare.total}, original ${s.originalShare.unchanged}/${s.originalShare.total}`);
  process.stdout.write(out.join('\n') + '\n');
  return 0;
}

// The report text to stdout; plan 18 commits it.
function reportMode({ bench }) {
  const state = readState(bench);
  const scores = Object.keys(state.prs).map(Number).sort((a, b) => a - b).map((pr) => scorePr(scoreStateOf(state, pr)));
  process.stdout.write(reportText(scores));
  return 0;
}

// ---- main ----------------------------------------------------------------------------------------------------------------------------
// The exit code; --approve waits for a person, so it answers with a promise of one.
export function main(argv) {
  let opts;
  try { opts = parseArgs(argv); } catch (e) { process.stderr.write(msgOf(e) + '\n'); return 2; }
  const bench = slashed(path.resolve(opts.bench ?? path.resolve(REPO_ROOT, '..', ...BENCH_BESIDE)));
  try {
    if (opts.candidates) return candidatesMode();
    if (opts.rounds !== undefined) return roundsMode(prOf(opts.rounds, '--rounds'));
    if (opts.prepare !== undefined) return prepareMode(prOf(opts.prepare, '--prepare'), { bench, cliArg: opts.cli, repoArg: opts.repo });
    if (opts.approve !== undefined) return approveMode(opts.approve, opts.prs, { bench });
    if (opts.plan !== undefined) return planMode(prOf(opts.plan, '--plan'), roundOf(opts.round), { bench, cliArg: opts.cli });
    if (opts.collect !== undefined) return collectMode(prOf(opts.collect, '--collect'), roundOf(opts.round), { bench, cliArg: opts.cli, transcripts: opts.transcripts });
    if (opts.estimate) return estimateMode(prListOf(opts.prs));
    if (opts.score !== undefined) return scoreMode(prOf(opts.score, '--score'), { bench });
    if (opts.report) return reportMode({ bench });
    if (opts.pending !== undefined) return pendingMode(prOf(opts.pending, '--pending'), opts.round === undefined ? undefined : roundOf(opts.round), { bench, transcripts: opts.transcripts });
    process.stderr.write(USAGE);
    return 2;
  } catch (e) {
    process.stderr.write(msgOf(e) + '\n');
    return 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) Promise.resolve(main(process.argv.slice(2))).then((code) => { process.exitCode = code; });
