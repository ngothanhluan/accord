#!/usr/bin/env node
// Runner of the pull request review replay (Phase 10.1.1 plan 12, D-21): the free tooling that lets a merged pull request of this repository be reviewed again by the new lenses, round by round, and measured against
// the rounds of its ticket's own review.md. accord calls no model here: `--plan` prints the dispatch table, the session dispatches the rows, `--collect` reads the transcripts back, `--pending` lists what still has to run.
// Nothing is posted and no pull request is touched: the only gh call is `gh pr view --json title,body`. Exit codes: 0 done, 1 a check failed (printed), 2 usage or environment (stderr).
//   node scripts/pr-replay.mjs --candidates | --rounds <pr> | --prepare <pr> | --estimate | --approve "<words>" --prs <list> | --plan <pr> --round <k> | --collect <pr> --round <k> | --pending <pr> [--round <k>]
//                              | --score <pr> | --report          options: --bench <dir> (default C:/Work/accord-bench/pr-replay), --cli <absolute path of a built cli.js>
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { leakCheck } from './r3-replay.mjs';
import { buildReplayRepo, changedBetween, leakInFiles, listCandidates, reviewText, roundHeads, ticketText } from './pr-replay-repo.mjs';
import { areasOf, isCommitList, packageCoverage, packageLenses, parseOriginal, purposeOf, securityTriggered } from './pr-replay-score.mjs';
import { dispatchTable } from './round.mjs';

const REPO_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url))).replace(/\\/g, '/');
const DEFAULT_BENCH = 'C:/Work/accord-bench/pr-replay';
const GITHUB_REPO = 'ngothanhluan/accord';
const AGENT = 'accord-foreign-reviewer';
const SPLIT_LINES = 1500; // review-pr/lenses.md: over about 1500 changed lines the five core lenses run per area
const SPEC = { pr: /^\d+$/, round: /^[1-9]\d*$/ };
const OPTS = { exec: { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] } };

const USAGE = 'usage: node scripts/pr-replay.mjs --candidates\n'
  + '       node scripts/pr-replay.mjs --rounds <pr>\n'
  + '       node scripts/pr-replay.mjs --prepare <pr> [--cli <absolute path of a built cli.js>]\n'
  + '       node scripts/pr-replay.mjs --estimate\n'
  + '       node scripts/pr-replay.mjs --approve "<the owner\'s words>" --prs <pr,pr,...>\n'
  + '       node scripts/pr-replay.mjs --plan <pr> --round <k> [--cli <absolute path of a built cli.js>]\n'
  + '       node scripts/pr-replay.mjs --collect <pr> --round <k> [--cli <absolute path of a built cli.js>]\n'
  + '       node scripts/pr-replay.mjs --pending <pr> [--round <k>]\n'
  + '       node scripts/pr-replay.mjs --score <pr>\n'
  + '       node scripts/pr-replay.mjs --report\n'
  + '       --bench <dir>: the bench root (default C:/Work/accord-bench/pr-replay)\n';

class Problem extends Error {}
const slashed = (p) => String(p).replace(/\\/g, '/');
const msgOf = (e) => (e instanceof Problem ? e.message : String(e?.message ?? e).split('\n').slice(0, 3).join(' '));

// ---- arguments ---------------------------------------------------------------------------------------------------------------
const VALUE_FLAGS = ['--bench', '--cli', '--round', '--prs', '--approve', '--rounds', '--prepare', '--plan', '--collect', '--pending', '--score'];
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
function roundOf(v) {
  if (typeof v !== 'string' || !SPEC.round.test(v)) throw new Problem(`--round takes a round number from 1: ${JSON.stringify(v)}`);
  return Number(v);
}

// ---- state: <bench>/state.json -------------------------------------------------------------------------------------------------
const emptyState = () => ({ prs: {}, rows: {}, runs: {}, coverage: {} });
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
const tagOf = (row) => `r${row.k} ${row.lens}`;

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

function prepareMode(pr, { bench, cliArg }) {
  const state = readState(bench);
  if (state.prs[pr]) throw new Problem(`pull request #${pr} is already prepared under ${bench}/${pr}; remove that folder and its state entry to prepare it again`);
  const cli = cliPath(cliArg);
  const version = cliVersion(cli);
  const spec = roundHeads(REPO_ROOT, pr);
  const original = parseOriginal(reviewText(REPO_ROOT, spec));
  let described;
  try {
    described = JSON.parse(execFileSync('gh', ['pr', 'view', String(pr), '--repo', GITHUB_REPO, '--json', 'title,body'], OPTS.exec));
  } catch (e) { throw new Problem(`gh pr view ${pr} failed: ${String(e.stderr || e.message).trim().split('\n').slice(-1)[0]}`, { cause: e }); }
  const root = `${bench}/${pr}`;
  const dir = `${root}/repo`;
  const built = buildReplayRepo(REPO_ROOT, spec, dir, version);
  const description = `${root}/description.md`;
  fs.writeFileSync(description, descriptionOf(purposeOf(ticketText(REPO_ROOT, spec)), described));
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
function approveMode(words, prsArg, { bench }) {
  if (typeof words !== 'string' || words.trim() === '') throw new Problem('--approve needs the owner\'s words, in English (marked "(translated from Vietnamese)" when translated)');
  const prs = String(prsArg ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!prs.length || !prs.every((p) => SPEC.pr.test(p))) throw new Problem(`--prs takes pull request numbers separated by commas: ${JSON.stringify(prsArg)}`);
  const state = readState(bench);
  state.approved = { at: new Date().toISOString(), words: words.trim(), prs: [...new Set(prs.map(Number))] };
  saveState(bench, state);
  process.stdout.write(`approved: pull requests ${state.approved.prs.map((p) => `#${p}`).join(', ')}\n`);
  return 0;
}

// A paid dispatch needs the owner's yes: nothing is planned for a pull request the state holds no approval for (T-10.1.1-33).
function requireApproval(state, pr) {
  const a = state.approved;
  if (!a || !Array.isArray(a.prs)) throw new Problem(`no approval in the state: the owner's yes comes first (node scripts/pr-replay.mjs --approve "<words>" --prs ${pr}); nothing is planned or dispatched before it`);
  if (!a.prs.includes(pr)) throw new Problem(`pull request #${pr} is not among the approved ones (${a.prs.map((p) => `#${p}`).join(', ')}); nothing is planned for it`);
}

// ---- --plan ----------------------------------------------------------------------------------------------------------------------
function briefText(row, ctx) {
  const lines = [`Lens: ${row.lens}${row.kind ? ` (${row.kind})` : ''}`, `Description file: ${ctx.description}`, `${row.lens === 'security' ? 'Security package' : 'Package'}: ${row.lens === 'security' ? ctx.securityFile : ctx.packageFile}`];
  if (row.area) lines.push(`Area: ${row.area.join(' ')} (report on and list under Coverage: only the files under these prefixes)`);
  if (row.lens === 'threads') lines.push(`Threads file: ${ctx.threadsFile}`);
  if (ctx.closing) lines.push('This is a closing round: report findings only inside the package\'s diff; anything outside it goes under Deferred: with its failing case, except a risk: security or risk: data-loss finding, which is a numbered finding in every round.');
  if (row.retry) lines.push(`Your earlier reply did not cover these files: ${row.retry.join(', ')}. Read each whole in the export folder and start your reply with the Coverage: block naming every file.`);
  lines.push('Start your reply with the Coverage: block (lens threads: with your answers). You read only the files named here and the export folder; you run nothing and post nothing.');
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

function planMode(pr, k, { bench, cliArg }) {
  const state = readState(bench);
  requireApproval(state, pr);
  const rec = state.prs[pr];
  if (!rec) throw new Problem(`pull request #${pr} is not prepared: run --prepare ${pr} first`);
  if (k !== 1) throw new Problem('only round 1 is planned here');
  const cli = cliPath(cliArg);
  const settings = reviewerSettings();
  const main = makePackage({ cli, dir: rec.repo, pr, k, base: rec.base, head: rec.rounds[0].head, security: false });
  const sec = makePackage({ cli, dir: rec.repo, pr, k, base: rec.base, head: rec.rounds[0].head, security: true });
  const texts = findingTexts(rec.original);
  const leaks = leakInFiles([main.file, sec.file, rec.description], texts);
  if (leaks.length) throw new Problem(`a package or the description holds an original finding text: ${leaks.map((t) => JSON.stringify(t)).join('; ')}`);
  const ctx = { description: rec.description, packageFile: main.file, securityFile: sec.file, closing: false };
  const rows = packageLenses(main.text).map((l) => ({ k, lens: l.name, kind: l.kind }));
  if (securityTriggered(sec.text)) rows.push({ k, lens: 'security' });
  const planned = [];
  const prepared = Date.now();
  fs.mkdirSync(`${bench}/${pr}/briefs`, { recursive: true });
  for (const row of rows) {
    const tag = tagOf(row);
    const prompt = `${bench}/${pr}/briefs/${slugOf(`r${k}-${tag}`)}.md`;
    fs.writeFileSync(prompt, briefText(row, ctx));
    const saved = { ...row, tag, agent: AGENT, model: settings.model, effort: settings.effort, prompt, prepared: state.rows[`${nameOf(pr)} ${tag}`]?.prepared ?? prepared, replay: rec.repo };
    state.rows[`${nameOf(pr)} ${tag}`] = saved;
    planned.push(saved);
  }
  saveState(bench, state);
  process.stdout.write(`bench root: ${bench}\n`);
  process.stdout.write(`round ${k}: ${main.lines} changed lines, ${packageCoverage(main.text).length} files to cover${main.lines > SPLIT_LINES ? `, areas ${areasOf(packageCoverage(main.text)).join(' ')}` : ''}\n`);
  process.stdout.write(dispatchTable(planned, nameOf(pr)));
  process.stdout.write("Dispatch every row: description, subagent_type, model and effort as shown, and the prompt file's text as the prompt.\n");
  return 0;
}

// ---- main ----------------------------------------------------------------------------------------------------------------------------
export function main(argv) {
  let opts;
  try { opts = parseArgs(argv); } catch (e) { process.stderr.write(msgOf(e) + '\n'); return 2; }
  const bench = slashed(path.resolve(opts.bench ?? DEFAULT_BENCH));
  try {
    if (opts.candidates) return candidatesMode();
    if (opts.rounds !== undefined) return roundsMode(prOf(opts.rounds, '--rounds'));
    if (opts.prepare !== undefined) return prepareMode(prOf(opts.prepare, '--prepare'), { bench, cliArg: opts.cli });
    if (opts.approve !== undefined) return approveMode(opts.approve, opts.prs, { bench });
    if (opts.plan !== undefined) return planMode(prOf(opts.plan, '--plan'), roundOf(opts.round), { bench, cliArg: opts.cli });
    process.stderr.write(USAGE);
    return 2;
  } catch (e) {
    process.stderr.write(msgOf(e) + '\n');
    return 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
