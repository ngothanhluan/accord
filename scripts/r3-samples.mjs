#!/usr/bin/env node
// Samples of round r3 (Phase 10.1 plan 03), computed from git with no model call: the signal table of every ticket with a plan
// record (D-12, D-13), the candidate samples per part with an answer-free cut (D-02, D-04) and the checker of the sample list.
// Pure exports first, the runner below. Runner exit codes: 0 done, 1 a check failed (printed), 2 usage or environment (stderr).
// Usage: node scripts/r3-samples.mjs --signals | --candidates [--part <p>] | --check      (run from the repository root)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { parse as parseYaml } from 'yaml';

// ---- pure: signals ----------------------------------------------------------------------------------------------------
const TEST_FOLDER = new Set(['test', 'tests', '__tests__']);
// check.ts `isTestFile`: a file under a test folder, or a `.test.` or `.spec.` name.
const isTestFile = (p) => {
  const seg = p.split('/');
  const name = seg[seg.length - 1];
  return seg.slice(0, -1).some((s) => TEST_FOLDER.has(s)) || name.includes('.test.') || name.includes('.spec.');
};
// gate/scope.ts `matches`: an entry ending in `/` covers every path below it, any other entry is one exact path.
const matches = (entry, p) => (entry.endsWith('/') ? p.startsWith(entry) : entry === p);
const areaOf = (p) => (p.includes('/') ? p.split('/').slice(0, -1).slice(0, 4).join('/') : '.');
const byCode = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** The sensitive entries of a config: `{ area: [path] }` as `accord/config.yml` holds them, or a plain list. */
const sensitiveEntries = (sensitive) => {
  if (Array.isArray(sensitive)) return sensitive.map((entry) => ({ area: '', entry }));
  if (sensitive && typeof sensitive === 'object') return Object.entries(sensitive).flatMap(([area, list]) => (Array.isArray(list) ? list.filter((e) => typeof e === 'string').map((entry) => ({ area, entry })) : []));
  return [];
};

/**
 * The lane numbers of check.ts `laneOf` over the files a ticket's merges changed (D-12), with the plan's risk marks:
 * `{ sensitive: [{ path, entry, area }], expected: <count>, areas: [<folder>], large, epic, risk: [<kind>], fires }`.
 * Expected files are the files that are neither tests nor generated; an area is a folder cut to 4 segments; large is more
 * than 5 expected files or more than 3 areas; `fires` is any of sensitive, large, epic or a risk mark.
 */
export function signalsOf({ files, sensitive, generated, verifyLines, epic }) {
  const expected = files.filter((p) => !isTestFile(p) && !(generated ?? []).some((e) => matches(e, p)));
  const areas = [...new Set(expected.map(areaOf))].sort(byCode);
  const entries = sensitiveEntries(sensitive);
  const hits = files.flatMap((p) => entries.filter((e) => matches(e.entry, p)).map((e) => ({ path: p, entry: e.entry, area: e.area })));
  const large = expected.length > 5 || areas.length > 3;
  const risk = [...new Set((verifyLines ?? []).flatMap((line) => [...line.matchAll(/risk:(data-loss|complex-branching|[a-z]+)/g)].map((m) => m[1])))].sort(byCode);
  const isEpic = epic === true;
  return { sensitive: hits, expected: expected.length, areas, large, epic: isEpic, risk, fires: hits.length > 0 || large || isEpic || risk.length > 0 };
}

/** The `generated:` and `sensitive:` lists of an `accord/config.yml` text; empty lists for a text that is missing or does not parse. */
export function listsOf(text) {
  let map;
  try { map = text === undefined ? undefined : parseYaml(text); } catch { map = undefined; }
  const sensitive = {};
  if (map && typeof map.sensitive === 'object' && map.sensitive !== null && !Array.isArray(map.sensitive)) {
    for (const [area, list] of Object.entries(map.sensitive)) if (Array.isArray(list)) sensitive[area] = list.filter((e) => typeof e === 'string');
  }
  return { sensitive, generated: Array.isArray(map?.generated) ? map.generated.filter((e) => typeof e === 'string') : [] };
}

/** The task count and the `verify:` line of each task of a plan.md text (the `## Task <n>` split of benchmark.mjs `planTasks`). */
export function planOf(text) {
  const parts = text.split(/^## Task /m).slice(1).filter((p) => /^\d+/.test(p));
  return { tasks: parts.length, verify: parts.map((p) => p.match(/^verify:(.*)$/m)?.[1] ?? '') };
}

/** The Must lines of a plan-review.md text: under `## Round 1` and in the whole record, counted by line, never by `parsePlanReview`. */
export function mustCounts(text) {
  let all = 0;
  let roundOne = 0;
  for (const section of text.split(/^(?=## Round )/m)) {
    const n = (section.match(/^\d+\. Must\b/gm) ?? []).length;
    all += n;
    if (/^## Round 1\b/.test(section)) roundOne += n;
  }
  return { roundOne, all };
}

/** An epic ticket records `type: epic` or a `parent:` in its frontmatter. */
export function epicOf(text) {
  const front = text?.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? '';
  return /^type:\s*["']?epic\b/m.test(front) || /^parent:\s*\S/m.test(front);
}

// ---- runner: git ------------------------------------------------------------------------------------------------------
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const gitIn = (repo, args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
const LOG = ['-c', 'log.showSignature=false'];
const show = (repo, ref, file) => { try { return gitIn(repo, [...LOG, 'show', '--no-show-signature', `${ref}:${file}`]); } catch { return undefined; } };
const resolves = (repo, ref) => { try { gitIn(repo, ['rev-parse', '--verify', '-q', ref]); return true; } catch { return false; } };
const defaultRef = (repo) => ['refs/remotes/origin/HEAD', 'refs/remotes/origin/main', 'refs/heads/main', 'refs/heads/master'].find((r) => resolves(repo, r));

/** Every commit reachable from HEAD, oldest first: `{ sha, subject }`. */
function subjectsOf(repo) {
  return gitIn(repo, [...LOG, 'log', '--no-show-signature', '--reverse', '-z', '--format=%H%x1f%s', 'HEAD', '--'])
    .split('\0').filter(Boolean).map((r) => { const [sha, subject] = r.split('\x1f'); return { sha, subject }; });
}

/** Every first-parent merge into the default ref, oldest first: `{ sha, subject }`. */
function mergesOf(repo, ref) {
  if (!ref) return [];
  return gitIn(repo, [...LOG, 'log', '--no-show-signature', '--first-parent', '--merges', '--reverse', '-z', '--format=%H%x1f%s', ref, '--'])
    .split('\0').filter(Boolean).map((r) => { const [sha, subject] = r.split('\x1f'); return { sha, subject }; });
}

/** The ticket's `t/<id>` merges (the id ends there: `t/ST-LN-8` is not `t/ST-LN-81`), as benchmark.mjs `truthOf` finds them. */
const mergesNamed = (merges, id) => {
  const named = new RegExp(`(?<![A-Za-z0-9_-])t/${esc(id)}(?![A-Za-z0-9_-])`);
  return merges.filter((m) => named.test(m.subject));
};

/** The files the ticket's merges added, modified or deleted (merge base to branch tip, renames off), and the first merge's merge base. */
function mergedFilesOf(repo, merges) {
  const files = new Set();
  let base = null;
  for (const { sha } of merges) {
    let names;
    let from;
    try {
      const tip = `${sha}^2`;
      from = gitIn(repo, ['merge-base', `${sha}^1`, tip]).trim();
      names = gitIn(repo, ['diff', '--name-only', '-z', '--no-renames', '--diff-filter=AMD', from, tip, '--']).split('\0').filter(Boolean);
    } catch { continue; }
    base ??= from;
    for (const f of names) files.add(f);
  }
  return { files: [...files].sort(byCode), base };
}

const TICKET_PLAN_REVIEW = /^accord\/tickets\/([^/]+)\/plan-review\.md$/;

/** The D-13 table: one row per ticket with `accord/tickets/<id>/plan-review.md` at HEAD, from git only. */
export function signalTable(repo) {
  const head = gitIn(repo, ['rev-parse', 'HEAD']).trim();
  const ids = gitIn(repo, ['ls-tree', '-r', '-z', '--name-only', 'HEAD', 'accord/tickets/']).split('\0').map((p) => p.match(TICKET_PLAN_REVIEW)?.[1]).filter(Boolean).sort(byCode);
  const subjects = subjectsOf(repo);
  const merges = mergesOf(repo, defaultRef(repo));
  const tickets = ids.map((ticket) => {
    const roundOne = subjects.find((c) => new RegExp(`^plan: ${esc(ticket)} round 1([^0-9]|$)`).test(c.subject))?.sha ?? null;
    const plan = roundOne ? show(repo, roundOne, `accord/tickets/${ticket}/plan.md`) : undefined;
    const planned = plan === undefined ? null : planOf(plan);
    const must = mustCounts(show(repo, 'HEAD', `accord/tickets/${ticket}/plan-review.md`) ?? '');
    const named = mergesNamed(merges, ticket);
    const merged = mergedFilesOf(repo, named);
    // The ticket's own record files are the ticket's, not a scout's list (gate/scope.ts exempts them the same way).
    const own = (f) => f === `accord/tickets/${ticket}.md` || f.startsWith(`accord/tickets/${ticket}/`);
    const files = merged.files.filter((f) => !own(f));
    const lists = listsOf(merged.base ? show(repo, merged.base, 'accord/config.yml') : undefined);
    const epic = epicOf(show(repo, 'HEAD', `accord/tickets/${ticket}.md`));
    const signals = signalsOf({ files, sensitive: lists.sensitive, generated: lists.generated, verifyLines: planned?.verify ?? [], epic });
    return {
      ticket,
      roundOneCommit: roundOne,
      roundOneMusts: must.roundOne,
      musts: must.all,
      roundOneTasks: planned ? planned.tasks : null,
      small: planned ? planned.tasks <= 4 : null,
      merged: named.length > 0,
      base: merged.base,
      mergedFiles: files.length,
      signals,
      fires: signals.fires,
      // Risk marks exist only once a plan is written and almost every plan has one, so this is the same test without them.
      firesWithoutRisk: signals.sensitive.length > 0 || signals.large || signals.epic,
    };
  });
  const sum = (key) => tickets.reduce((n, t) => n + t[key], 0);
  const epics = tickets.filter((t) => t.signals.epic).length;
  return {
    computedAt: head,
    notComputable: [{ signal: 'open questions at intent', why: 'no record keeps the open questions of an intent in a countable form, so no row carries it' }],
    proxies: [
      { signal: 'scout count of code areas and large', proxy: "the files of the ticket's merged diff (its `t/<id>` merges, added, modified or deleted, renames off) minus test files, the generated paths of the base config and the ticket's own record files, since scout.md exists for few tickets; paths accord skills sync renders are not removed" },
      { signal: 'sensitive path', proxy: "the same merged diff against the `sensitive:` list of accord/config.yml at the ticket's merge base, not today's list" },
      { signal: 'generated paths', proxy: "the `generated:` list of accord/config.yml at the ticket's merge base" },
      { signal: 'risk marks', proxy: 'the `risk:<kind>` marks on the verify: lines of plan.md at the round-1 plan commit (the first commit whose subject is `plan: <id> round 1`)' },
    ],
    epicNote: epics === 0 ? 'no ticket records an epic (no `type: epic` and no `parent:` in the ticket file at HEAD), so the epic signal has no data here and is false on every row' : `${epics} tickets record an epic`,
    totals: {
      tickets: tickets.length,
      musts: sum('musts'),
      roundOneMusts: sum('roundOneMusts'),
      small: tickets.filter((t) => t.small === true).length,
      firing: tickets.filter((t) => t.fires).length,
      firingWithoutRisk: tickets.filter((t) => t.firesWithoutRisk).length,
    },
    tickets,
  };
}

// RESEARCH § Re-count against main 24585a7f; a different count at run time is printed and kept, never forced.
const RECOUNT = { tickets: 39, musts: 44, roundOneMusts: 34 };

export function signalsText(table) {
  const t = table.totals;
  const lines = [`tickets ${t.tickets}, plan Musts ${t.musts}, round-1 Musts ${t.roundOneMusts}, small tickets ${t.small}, tickets where a signal fires ${t.firing} (${t.firingWithoutRisk} without the risk marks)`];
  const same = Object.keys(RECOUNT).every((k) => RECOUNT[k] === t[k]);
  lines.push(same ? 'matches the re-count at research (39, 44, 34)' : `differs from the re-count at research (tickets ${RECOUNT.tickets}, Musts ${RECOUNT.musts}, round-1 Musts ${RECOUNT.roundOneMusts}); the run's numbers are kept`);
  const small = table.tickets.filter((x) => x.small === true && x.roundOneMusts > 0);
  lines.push(`small tickets with a round-1 Must: ${small.length ? small.map((x) => `${x.ticket} (signal ${x.fires ? 'fires' : 'none'}, without risk marks ${x.firesWithoutRisk ? 'fires' : 'none'})`).join(', ') : 'none'}`);
  return lines.join('\n') + '\n';
}

// ---- runner: modes ----------------------------------------------------------------------------------------------------
const USAGE = 'usage: node scripts/r3-samples.mjs --signals | --candidates [--part <p>] | --check\n';

export async function main(args, { repo }) {
  const err = (m) => { process.stderr.write(m.endsWith('\n') ? m : m + '\n'); return 2; };
  if (args[0] === '--signals' && args.length === 1) {
    let table;
    try { table = signalTable(repo); } catch (e) { return err(`not a git repository with a commit: ${String(e.stderr ?? e.message).trim()}`); }
    const file = path.join(repo, 'scripts', 'benchmark-signals-r3.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(table, null, 2) + '\n');
    process.stdout.write(signalsText(table));
    return 0;
  }
  return err(USAGE);
}

// Last: the entry runs only once every top-level declaration above has been evaluated.
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) process.exitCode = await main(process.argv.slice(2), { repo: process.cwd() });
