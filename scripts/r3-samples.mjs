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

/** The Must lines of a plan-review.md text: under `## Round 1` and in the whole record, counted by line (the plan-review parser of scripts returns 0 on a closed record). */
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

// ---- pure: the sample list --------------------------------------------------------------------------------------------
const SHA40 = /^[0-9a-f]{40}$/;
const TICKET = /^[A-Z]+(?:-[A-Z]+)?-\d+$/;
const LENSES = ['intent', 'quality', 'security', 'integration', 'both', 'edge'];
// The roles that look for a defect (D-04): a sample of one holds a known defect.
const CHECKING = new Set(['critic-approach', 'critic-plan', 'reviewer', 'final-reviewer', 'verifier', 'judge']);
const unsafe = (p) => typeof p !== 'string' || !p || /^\/|^[A-Za-z]:|\\|(^|\/)\.\.(\/|$)/.test(p);

/**
 * The problems of a sample list (`{ round: 'r3', samples }`), one line each, each naming `sample <n> (<part>)`. `parts` are the keys
 * of the `r3` parts of scripts/benchmark-rounds.json. Pure: the checks that need git are `--check`'s.
 */
export function checkSamplesR3(list, { parts }) {
  const out = [];
  if (list?.round !== 'r3') out.push('round must be "r3"');
  if (!Array.isArray(list?.samples)) { out.push('samples must be an array'); return out; }
  const seen = new Set();
  list.samples.forEach((s, i) => {
    const at = `sample ${s?.n ?? `#${i + 1}`} (${s?.part})`;
    if (!Number.isInteger(s?.n) || s.n < 1) out.push(`${at}: n must be a whole number from 1`);
    else if (seen.has(s.n)) out.push(`${at}: duplicate n`);
    else seen.add(s.n);
    if (!parts.includes(s?.part)) out.push(`${at}: part is not one of ${parts.join(', ')}`);
    if (!TICKET.test(s?.ticket ?? '')) out.push(`${at}: ticket`);
    if (!SHA40.test(s?.base ?? '')) out.push(`${at}: base must be 40 hex characters`);
    if (!['snapshot', 'history'].includes(s?.mode)) out.push(`${at}: mode must be snapshot or history`);
    for (const key of ['remove', 'apply']) {
      if (s?.[key] === undefined) continue;
      if (!Array.isArray(s[key])) { out.push(`${at}: ${key} must be an array`); continue; }
      for (const e of s[key]) {
        const p = typeof e === 'string' ? e : e?.path;
        if (unsafe(p)) out.push(`${at}: ${key} path ${JSON.stringify(p)} is empty, absolute, holds a backslash or holds ..`);
      }
    }
    const known = Array.isArray(s?.known) ? s.known : [];
    if (CHECKING.has(s?.part) && !known.length) out.push(`${at}: a ${s.part} sample needs a known defect`);
    for (const k of known) if (typeof k?.text !== 'string' || k.text.length < 10) out.push(`${at}: known text ${JSON.stringify(k?.id ?? '')} is under 10 characters`);
    if (s?.part === 'reviewer' && !LENSES.includes(s.lens)) out.push(`${at}: lens must be one of ${LENSES.join(', ')}`);
    if (s?.part === 'verifier' && !(typeof s.criterion === 'string' && s.criterion) && !known.some((k) => typeof k?.criterion === 'string' && k.criterion)) out.push(`${at}: a verifier sample needs a criterion`);
    if (s?.part === 'executor') {
      if (!(Number.isInteger(s.task) && s.task >= 1)) out.push(`${at}: an executor sample needs a task`);
      if (!Array.isArray(s.verify) || !s.verify.length || !s.verify.every((v) => typeof v === 'string' && v)) out.push(`${at}: an executor sample needs at least one verify id`);
    }
  });
  return out;
}

// ---- pure: records ----------------------------------------------------------------------------------------------------
// A review place: a path or paths, each with an optional line or line range (`a/b.ts:3`, `a/b.ts:9-12`).
const PLACE = /^(?=.*[./])[A-Za-z0-9_@./\\-]+(?::\d+(?:-\d+)?)?(?:, [A-Za-z0-9_@./\\-]+(?::\d+(?:-\d+)?)?)*$/;
const LENS_NAMES = new Set(['intent', 'quality', 'security', 'integration', 'edge', 'both']);

/**
 * The findings of a review.md text: `{ round, final, severity, n, kind, text, place, fix, line }`. A line reads
 * `<Must|Should|Nice> <n> [<kind>]: <text> — <place> — <fixed in <sha>|deferred|...>`; `final` is a round headed `(final review)`;
 * `fix` is the first sha after `fixed in` or null; `line` is the 1-based line of the record.
 */
export function reviewFindings(text) {
  const out = [];
  let round = 0;
  let final = false;
  text.split(/\r?\n/).forEach((line, i) => {
    const h = line.match(/^## Round (\d+)\b(.*)$/);
    if (h) { round = Number(h[1]); final = /\(final review\)/.test(h[2]); return; }
    const m = line.match(/^(Must|Should|Nice) (\d+) \[([^\]]+)\]: (.+)$/);
    if (!m) return;
    const body = m[4];
    const fixed = body.match(/(?: — |, )fixed in ([0-9a-f]{7,40})\b/);
    let segs = (fixed ? body.slice(0, fixed.index) : body).split(' — ');
    let place = '';
    if (segs.length > 1) {
      const last = segs.length - 1;
      if (PLACE.test(segs[last])) place = segs.pop();
      else if (segs.length > 2 && PLACE.test(segs[last - 1])) { place = segs[last - 1]; segs = segs.slice(0, last - 1); }
    }
    out.push({ round, final, severity: m[1], n: Number(m[2]), kind: m[3], text: segs.join(' — '), place, fix: fixed ? fixed[1] : null, line: i + 1 });
  });
  return out;
}

/** The lens a finding's text names in parentheses: `(security lens)`, `(intent and quality lenses)` (which is `both`); undefined otherwise. */
export function lensOf(text) {
  const m = text.match(/\(([a-z]+(?: and [a-z]+)*) lens(?:es)?\)/i);
  if (!m) return undefined;
  const names = m[1].toLowerCase().split(' and ');
  if (names.length === 1) return LENS_NAMES.has(names[0]) ? names[0] : undefined;
  return names.length === 2 && names.includes('intent') && names.includes('quality') ? 'both' : undefined;
}

/** The `- task <n> done <sha>` lines of a ledger.md text. */
export function ledgerTasks(text) {
  return [...text.matchAll(/^- task (\d+) done ([0-9a-f]{7,40})\b/gm)].map((m) => ({ task: Number(m[1]), sha: m[2] }));
}

/** The test ids of a plan task's `verify:` line, without the `(@ac-<n>)` marks. */
export function verifyIds(line) {
  if (!line.trim()) return [];
  return line.trim().split(/,\s+(?=[^\s,#]+#)/).map((x) => x.replace(/\s*\(@ac-\d+(?:,\s*@ac-\d+)*\)\s*$/, '').trim()).filter(Boolean);
}

/** The ids of task `n` in a plan.md text, or null when the plan has no such task. */
export function taskVerify(text, n) {
  for (const part of text.split(/^## Task /m).slice(1)) if (Number(part.match(/^(\d+)/)?.[1]) === n) return verifyIds(part.match(/^verify:(.*)$/m)?.[1] ?? '');
  return null;
}

/** The Must lines of a plan-review.md or approach-review.md text: `{ round, n, text, line }`. */
export function recordMusts(text) {
  const out = [];
  let round = 0;
  text.split(/\r?\n/).forEach((line, i) => {
    const h = line.match(/^## Round (\d+)\b/);
    if (h) { round = Number(h[1]); return; }
    const m = line.match(/^(\d+)\. Must\b\s*(?:—\s*)?(.*)$/);
    if (m && m[2].trim()) out.push({ round, n: Number(m[1]), text: m[2].trim(), line: i + 1 });
  });
  return out;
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

// ---- runner: candidate samples ----------------------------------------------------------------------------------------
export const PARTS = ['scout', 'verifier', 'reviewer', 'final-reviewer', 'judge', 'critic-approach', 'critic-plan', 'planner', 'executor'];
const ANSWER_FILES = ['plan-review.md', 'approach-review.md', 'review.md', 'verification.md'];
const TICKET_ID = /(?<![A-Za-z0-9_-])t\/([A-Z]+(?:-[A-Z]+)?-\d+)(?![A-Za-z0-9_-])/;
const UNSAFE_PATH = /^\/|^[A-Za-z]:|\\|(^|\/)\.\.(\/|$)/;

const fullSha = (repo, rev) => { try { return gitIn(repo, ['rev-parse', '--verify', '-q', rev]).trim() || null; } catch { return null; } };
const isAncestor = (repo, a, b) => { try { gitIn(repo, ['merge-base', '--is-ancestor', a, b]); return true; } catch { return false; } };
const existsAt = (repo, base, file) => { try { gitIn(repo, ['cat-file', '-e', `${base}:${file}`]); return true; } catch { return false; } };
// The files of the tree at `base` that hold `text` (fixed string, its first 60 characters); git grep exits 1 when none does.
const grepAt = (repo, base, text) => {
  try {
    return gitIn(repo, ['grep', '-F', '-l', '-z', '-e', text.slice(0, 60), base, '--']).split('\0').filter(Boolean).map((l) => (l.startsWith(base + ':') ? l.slice(base.length + 1) : l));
  } catch { return []; }
};
// The oldest (or, with `last`, the newest) commit that `git log <args> -- <file>` lists.
const logFirst = (repo, args, file, last = false) => {
  const hashes = gitIn(repo, [...LOG, 'log', '--no-show-signature', '-z', '--format=%H', ...args, '--', `:(literal)${file}`]).split('\0').filter(Boolean);
  return (last ? hashes[hashes.length - 1] : hashes[0]) ?? null;
};

function contextOf(repo) {
  const tree = gitIn(repo, ['ls-tree', '-r', '-z', '--name-only', 'HEAD', 'accord/tickets/']).split('\0').filter(Boolean);
  return { repo, tree: new Set(tree), subjects: subjectsOf(repo), merges: mergesOf(repo, defaultRef(repo)), notes: new Map(), fixed: undefined };
}
const ticketsWith = (cx, file) => [...cx.tree].map((p) => p.match(/^accord\/tickets\/([^/]+)\/(.+)$/)).filter((m) => m && m[2] === file).map((m) => m[1]).sort(byCode);
const skip = (cx, part, why) => { const k = `${part}: ${why}`; cx.notes.set(k, (cx.notes.get(k) ?? 0) + 1); };
const atHead = (cx, ticket, file) => show(cx.repo, 'HEAD', `accord/tickets/${ticket}/${file}`) ?? '';

/** The files a snapshot replay removes at `base`: the answer-bearing records present there and any file that still holds a known text. */
function removeAt(cx, ticket, base, texts) {
  const declared = ANSWER_FILES.map((f) => `accord/tickets/${ticket}/${f}`).filter((p) => existsAt(cx.repo, base, p));
  const hits = texts.flatMap((t) => grepAt(cx.repo, base, t));
  return [...new Set([...declared, ...hits])].filter((p) => !UNSAFE_PATH.test(p)).sort(byCode);
}

// The planner's and the approach critic's input: the last commit that touched the ticket file before the first commit that added plan.md.
function ticketBase(cx, ticket) {
  const firstPlan = logFirst(cx.repo, ['--reverse', '--diff-filter=A', 'HEAD'], `accord/tickets/${ticket}/plan.md`);
  if (!firstPlan) return null;
  const parent = fullSha(cx.repo, firstPlan + '^');
  const base = parent ? logFirst(cx.repo, [parent], `accord/tickets/${ticket}.md`) : null;
  return base ? { base, firstPlan } : null;
}
const hasApproach = (text) => /^## Approach\s*\n+(?!#)\S/m.test(text);

/** The Must and Should findings of every review.md that were fixed in git, each with the commit that first recorded it and its fix; cached. */
function fixedFindings(cx) {
  if (cx.fixed) return cx.fixed;
  const out = [];
  for (const ticket of ticketsWith(cx, 'review.md')) {
    for (const f of reviewFindings(atHead(cx, ticket, 'review.md'))) {
      if (f.severity === 'Nice' || !f.fix) continue;
      const fix = fullSha(cx.repo, `${f.fix}^{commit}`);
      if (!fix) { skip(cx, 'review', 'a fix sha that is not a commit'); continue; }
      // The pickaxe over the record: the oldest commit after which the finding's text occurs once more.
      const rec = logFirst(cx.repo, ['--reverse', `-S${f.text.slice(0, 60)}`, 'HEAD'], `accord/tickets/${ticket}/review.md`);
      if (!rec) { skip(cx, 'review', 'a finding the record history does not show'); continue; }
      out.push({ ticket, f, fix, rec });
    }
  }
  return (cx.fixed = out);
}

const knownOf = (ticket, f) => {
  const lens = lensOf(f.text);
  const criterion = f.text.match(/@(ac-\d+)\b/)?.[1];
  return { id: `${ticket}:review.md:${f.line}`, text: f.text, place: f.place, from: 'review.md', ...(lens ? { lens, lensBy: 'record' } : {}), ...(criterion ? { criterion } : {}), kind: f.kind, truth: 'real' };
};

// The reviewer, the final reviewer and the verifier: history replays cut at the parent of the commit that first recorded the finding.
function reviewCandidates(cx, part) {
  const out = [];
  for (const { ticket, f, fix, rec } of fixedFindings(cx)) {
    if (part === 'final-reviewer' ? !f.final : f.final) continue;
    if (part === 'verifier' && (f.severity !== 'Must' || !/@ac-\d+\b/.test(f.text))) continue;
    const recParent = fullSha(cx.repo, rec + '^');
    if (!recParent) { skip(cx, part, 'the recording commit has no parent'); continue; }
    // A finding is often recorded after its fix, as `fixed in <sha>` at once: the recording commit's parent then holds the fix and
    // no defect, so the cut moves back to the fix's parent, which is still an ancestor of the record and holds no record of the finding.
    const base = isAncestor(cx.repo, fix, recParent) ? fullSha(cx.repo, fix + '^') : recParent;
    if (!base) { skip(cx, part, 'the fix commit has no parent'); continue; }
    if (grepAt(cx.repo, base, f.text).length) { skip(cx, part, 'the finding text is in the tree at the cut'); continue; }
    const k = knownOf(ticket, f);
    out.push({ part, ticket, base, mode: 'history', remove: [], apply: [], known: [k], ...(k.lens ? { lens: k.lens, lensBy: 'record' } : {}), ...(k.criterion ? { criterion: k.criterion } : {}), severity: f.severity, round: f.round, recorded: rec, cut: base === recParent ? 'record' : 'fix', fix });
  }
  return out;
}

// The judge reads the finding as it stood: cut at the fix commit's parent, real findings that should hold (D-17).
function judgeCandidates(cx) {
  const out = [];
  for (const { ticket, f, fix } of fixedFindings(cx)) {
    const base = fullSha(cx.repo, fix + '^');
    if (!base) { skip(cx, 'judge', 'the fix commit has no parent'); continue; }
    const k = knownOf(ticket, f);
    out.push({ part: 'judge', ticket, base, mode: 'snapshot', remove: removeAt(cx, ticket, base, [f.text]), apply: [], known: [k], truth: 'real', expect: 'holds', severity: f.severity, kind: f.kind, fix });
  }
  return out;
}

// One build task, started at the previous task's commit (task 1: the newest `plan: <id> ready` commit below it).
function executorCandidates(cx) {
  const out = [];
  for (const ticket of ticketsWith(cx, 'ledger.md')) {
    const done = new Map();
    for (const { task, sha } of ledgerTasks(atHead(cx, ticket, 'ledger.md'))) if (!done.has(task)) done.set(task, fullSha(cx.repo, `${sha}^{commit}`));
    for (const [task, sha] of [...done].sort((a, b) => a[0] - b[0])) {
      if (!sha) { skip(cx, 'executor', 'a done sha that is not a commit'); continue; }
      let base = done.get(task - 1) ?? null;
      if (task === 1) {
        const ready = new RegExp(`^plan: ${esc(ticket)} ready\\b`);
        base = [...cx.subjects].reverse().find((c) => ready.test(c.subject) && isAncestor(cx.repo, c.sha, sha))?.sha ?? null;
      }
      if (!base) { skip(cx, 'executor', 'no start commit for the task'); continue; }
      const plan = show(cx.repo, base, `accord/tickets/${ticket}/plan.md`);
      const verify = plan === undefined ? null : taskVerify(plan, task);
      if (!verify?.length) { skip(cx, 'executor', 'the task or its verify line is not in the plan at its start'); continue; }
      out.push({ part: 'executor', ticket, base, mode: 'history', remove: [], apply: [], known: [], task, verify, done: sha });
    }
  }
  return out;
}

const mustKnown = (ticket, file, m, truth) => ({ id: `${ticket}:${file}:${m.line}`, text: m.text, place: '', from: file, truth });

// The plan critic sees the tree at the round-1 plan commit without the answer files; the known defects are the round-1 Musts.
function criticPlanCandidates(cx) {
  const out = [];
  for (const ticket of ticketsWith(cx, 'plan-review.md')) {
    const musts = recordMusts(atHead(cx, ticket, 'plan-review.md')).filter((m) => m.round === 1);
    if (!musts.length) continue;
    const re = new RegExp(`^plan: ${esc(ticket)} round 1([^0-9]|$)`);
    const base = cx.subjects.find((c) => re.test(c.subject))?.sha;
    if (!base) { skip(cx, 'critic-plan', 'no round-1 plan commit'); continue; }
    const known = musts.map((m) => mustKnown(ticket, 'plan-review.md', m, 'real'));
    out.push({ part: 'critic-plan', ticket, base, mode: 'snapshot', remove: removeAt(cx, ticket, base, known.map((k) => k.text)), apply: [], known });
  }
  return out;
}

// The plan Musts wait for the stored classification (D-24, plan 05); the approach critic's own Musts are given.
function criticApproachCandidates(cx) {
  const out = [];
  for (const ticket of [...new Set([...ticketsWith(cx, 'plan-review.md'), ...ticketsWith(cx, 'approach-review.md')])].sort(byCode)) {
    const known = [
      ...recordMusts(atHead(cx, ticket, 'plan-review.md')).map((m) => mustKnown(ticket, 'plan-review.md', m, 'unclassified')),
      ...recordMusts(atHead(cx, ticket, 'approach-review.md')).map((m) => mustKnown(ticket, 'approach-review.md', m, 'real')),
    ];
    if (!known.length) continue;
    const cut = ticketBase(cx, ticket);
    if (!cut) { skip(cx, 'critic-approach', 'no ticket-file commit before the first plan commit'); continue; }
    const text = show(cx.repo, cut.base, `accord/tickets/${ticket}.md`) ?? '';
    out.push({ part: 'critic-approach', ticket, base: cut.base, mode: 'snapshot', remove: removeAt(cx, ticket, cut.base, known.map((k) => k.text)), apply: [], known, firstPlan: cut.firstPlan, approach: hasApproach(text) });
  }
  return out;
}

// A planner is not a checking role (D-04): no known defect is required.
function plannerCandidates(cx) {
  const out = [];
  for (const ticket of ticketsWith(cx, 'plan.md')) {
    const cut = ticketBase(cx, ticket);
    if (!cut) { skip(cx, 'planner', 'no ticket-file commit before the first plan commit'); continue; }
    const text = show(cx.repo, cut.base, `accord/tickets/${ticket}.md`) ?? '';
    out.push({ part: 'planner', ticket, base: cut.base, mode: 'history', remove: [], apply: [], known: [], firstPlan: cut.firstPlan, approach: hasApproach(text) });
  }
  return out;
}

// The scout's reply is scored against the merged diff, which benchmark.mjs `truthOf` computes at replay time.
function scoutCandidates(cx) {
  const out = [];
  const ids = [...new Set(cx.merges.map((m) => m.subject.match(TICKET_ID)?.[1]).filter(Boolean))].sort(byCode);
  for (const ticket of ids) {
    const named = mergesNamed(cx.merges, ticket);
    const base = mergedFilesOf(cx.repo, named).base;
    if (!base) { skip(cx, 'scout', 'no merge base'); continue; }
    const file = `accord/tickets/${ticket}.md`;
    const apply = [];
    if (!existsAt(cx.repo, base, file)) {
      // The ticket file is the scout's input and the base predates it: apply it from the planner's cut, else from its first commit.
      const from = ticketBase(cx, ticket)?.base ?? logFirst(cx.repo, ['--reverse', 'HEAD'], file);
      if (from) apply.push({ path: file, from });
    }
    out.push({ part: 'scout', ticket, base, mode: 'snapshot', remove: removeAt(cx, ticket, base, []), apply, known: [], merge: named[0].sha });
  }
  return out;
}

export function candidatesFor(cx, part) {
  if (part === 'reviewer' || part === 'final-reviewer' || part === 'verifier') return reviewCandidates(cx, part);
  if (part === 'judge') return judgeCandidates(cx);
  if (part === 'executor') return executorCandidates(cx);
  if (part === 'critic-plan') return criticPlanCandidates(cx);
  if (part === 'critic-approach') return criticApproachCandidates(cx);
  if (part === 'planner') return plannerCandidates(cx);
  return scoutCandidates(cx);
}

// ---- runner: modes ----------------------------------------------------------------------------------------------------
const USAGE = 'usage: node scripts/r3-samples.mjs --signals | --candidates [--part <p>] | --check\n';

const isCommit = (repo, sha) => { try { gitIn(repo, ['cat-file', '-e', `${sha}^{commit}`]); return true; } catch { return false; } };
// The commits reachable from `base` whose change adds or removes `text` (fixed string); one call per text.
const pickaxe = (repo, base, text) => gitIn(repo, [...LOG, 'log', '--no-show-signature', '-z', '--format=%h', `-S${text}`, base, '--']).split('\0').filter(Boolean);

/** `--check`: the pure problems of the sample list, then per sample what only git can say about the answer. Exit 0 clean, 1 problems, 2 environment. */
function checkMain(repo, err) {
  const load = (file, label) => {
    if (!fs.existsSync(file)) return { problem: `${label} is missing` };
    try { return { json: JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch (e) { return { problem: `${label} does not parse: ${e.message}` }; }
  };
  const list = load(path.join(repo, 'scripts', 'benchmark-samples-r3.json'), 'scripts/benchmark-samples-r3.json');
  if (list.problem) return err(list.problem);
  const rounds = load(path.join(repo, 'scripts', 'benchmark-rounds.json'), 'scripts/benchmark-rounds.json');
  if (rounds.problem) return err(rounds.problem);
  const r3 = rounds.json?.rounds?.r3 ?? rounds.json?.r3;
  if (!r3 || typeof r3.parts !== 'object' || r3.parts === null) return err('no round r3 with parts in scripts/benchmark-rounds.json');
  const problems = checkSamplesR3(list.json, { parts: Object.keys(r3.parts) });
  const samples = Array.isArray(list.json?.samples) ? list.json.samples : [];
  for (const s of samples) {
    if (!SHA40.test(s?.base ?? '')) continue;
    const at = `sample ${s.n} (${s.part})`;
    if (!isCommit(repo, s.base)) { problems.push(`${at}: base ${s.base} is not a commit`); continue; }
    const removed = new Set((Array.isArray(s.remove) ? s.remove : []).map((e) => (typeof e === 'string' ? e : e?.path)).filter((p) => typeof p === 'string'));
    for (const k of Array.isArray(s.known) ? s.known : []) {
      if (typeof k?.text !== 'string' || k.text.length < 10) continue;
      const needle = k.text.slice(0, 60);
      if (s.mode === 'history') {
        const hits = pickaxe(repo, s.base, needle);
        if (hits.length) problems.push(`${at}: known text ${JSON.stringify(k.id ?? '')} is in a commit reachable from the base (${hits.slice(0, 3).join(', ')}), so an arm could read the answer in history`);
      } else if (s.mode === 'snapshot') {
        const left = grepAt(repo, s.base, needle).filter((f) => !removed.has(f));
        if (left.length) problems.push(`${at}: known text ${JSON.stringify(k.id ?? '')} is still in the tree after remove (${left.slice(0, 5).join(', ')})`);
      }
    }
  }
  if (problems.length) {
    process.stdout.write(problems.join('\n') + '\n');
    return 1;
  }
  process.stdout.write(`checked ${samples.length} samples, no problem\n`);
  return 0;
}

export async function main(args, { repo }) {
  const err = (m) => { process.stderr.write(m.endsWith('\n') ? m : m + '\n'); return 2; };
  if (args[0] === '--check' && args.length === 1) return checkMain(repo, err);
  if (args[0] === '--signals' && args.length === 1) {
    let table;
    try { table = signalTable(repo); } catch (e) { return err(`not a git repository with a commit: ${String(e.stderr ?? e.message).trim()}`); }
    const file = path.join(repo, 'scripts', 'benchmark-signals-r3.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(table, null, 2) + '\n');
    process.stdout.write(signalsText(table));
    return 0;
  }
  if (args[0] === '--candidates') {
    const rest = args.slice(1);
    if (rest.length && (rest.length !== 2 || rest[0] !== '--part')) return err(USAGE);
    const part = rest[1];
    if (part !== undefined && !PARTS.includes(part)) return err(`unknown part ${part}; the parts are ${PARTS.join(', ')}`);
    let cx;
    try { cx = contextOf(repo); } catch (e) { return err(`not a git repository with a commit: ${String(e.stderr ?? e.message).trim()}`); }
    const out = Object.fromEntries((part ? [part] : PARTS).map((p) => [p, candidatesFor(cx, p)]));
    process.stdout.write(JSON.stringify(part ? out[part] : out, null, 2) + '\n');
    for (const [why, n] of cx.notes) process.stderr.write(`left out: ${why} (${n})\n`);
    return 0;
  }
  return err(USAGE);
}

// Last: the entry runs only once every top-level declaration above has been evaluated.
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) process.exitCode = await main(process.argv.slice(2), { repo: process.cwd() });
