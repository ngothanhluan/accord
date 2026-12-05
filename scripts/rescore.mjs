// Phase 9 plan 07 (D-12, D-13, 9-ac-8): the free re-score of saved scout replies with path expansion (part B, Phase 8) and the wiring candidate list (part A, plan 02). Pure: it reads nothing, writes nothing and
// spawns nothing; scripts/rescore-run.mjs reads the transcripts and git and hands the facts in. No model is called: a reply is scored as text by core, never executed or followed (T-09-18).
// `core` is the whole core module (packages/core/dist or src), passed in.

// The reply counts of round r2-scout, per sample, taken from the transcripts by the planner on 2026-12-04 (a read-only count of every `<session>/subagents/*.meta.json` whose description holds `r2-scout`, under the owner's copy of
// 2026-11-27, `C:/Work/accord-data/st-ln-46-transcripts`): for each of samples 1, 2, 4 and 5, 18 first replies (haiku and sonnet at low, medium and high, 3 runs each) and 9 repairs (`-fix`, the three haiku arms, 3 runs each).
// No sonnet arm has a repair run. The run re-counts at run time and stops when a sample differs from its own entry here.
export const R2_EXPECTED = {
  1: { first: 18, fix: 9 },
  2: { first: 18, fix: 9 },
  4: { first: 18, fix: 9 },
  5: { first: 18, fix: 9 },
};

const EFFORT_ORDER = ['low', 'medium', 'high', 'xhigh', 'max'];
const DESCRIPTION = /^bench r2-scout scout-(\d+)-([a-z]+)-([a-z]+)-(\d+)(-fix)?$/;

const effortRank = (e) => { const i = EFFORT_ORDER.indexOf(e); return i < 0 ? EFFORT_ORDER.length : i; };
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The replies of round r2-scout in `runs` (what `readSessions` returns): a run described `bench r2-scout scout-<n>-<model>-<effort>-<k>`, with `-fix` for a repair. The reply is the run's last hand-back text.
 * Sorted by sample, first replies before repairs, model, effort, run number.
 */
export function r2Replies(runs) {
  const out = [];
  for (const run of runs) {
    const m = DESCRIPTION.exec(String(run.desc ?? ''));
    if (!m) continue;
    out.push({
      tag: `scout-${m[1]}-${m[2]}-${m[3]}-${m[4]}${m[5] ? '-fix' : ''}`,
      set: 'r2', n: Number(m[1]), model: m[2], effort: m[3], k: Number(m[4]), fix: m[5] !== undefined,
      reply: typeof run.lastText === 'string' ? run.lastText : '', id: run.id,
    });
  }
  return out.sort((a, b) => a.n - b.n || Number(a.fix) - Number(b.fix) || byText(a.model, b.model) || effortRank(a.effort) - effortRank(b.effort) || a.k - b.k);
}

/** The scout replies of a round r3 file shaped like docs/benchmark/round-r3.json (`parts.scout.runs`): each run that holds a reply, as `{ tag, set: 'r3', kind, n, ticket, model, effort, k, fix: false, reply }`. */
export function r3Replies(round) {
  const runs = round?.parts?.scout?.runs;
  if (!Array.isArray(runs)) return [];
  return runs
    .filter((r) => typeof r?.reply === 'string')
    .map((r) => ({ tag: String(r.tag), set: 'r3', kind: String(r.kind ?? 'arm'), n: Number(r.n), ticket: String(r.ticket ?? ''), model: String(r.model), effort: String(r.effort), k: Number(r.k ?? 1), fix: false, reply: r.reply, stored: r.check?.scout?.check ?? null }));
}

/** The replies counted per sample: `{ <n>: { first, fix } }`. */
export function countReplies(replies) {
  const counts = {};
  for (const r of replies) {
    const c = (counts[r.n] ??= { first: 0, fix: 0 });
    if (r.fix) c.fix++;
    else c.first++;
  }
  return counts;
}

/**
 * The count check (CONTEXT re-check of D-13): one problem per sample whose first replies or repairs differ from that sample's own entry in `expected`, naming the counts found and the counts expected; a sample the replies hold that
 * `expected` has no entry for is a problem, and so is an expected sample with no reply. Empty when every count matches.
 */
export function checkR2Counts(replies, expected) {
  const found = countReplies(replies);
  const problems = [];
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const samples = [...new Set([...Object.keys(found), ...Object.keys(expected)].map(Number))].sort((a, b) => a - b);
  for (const n of samples) {
    const f = found[n] ?? { first: 0, fix: 0 };
    const e = expected[n];
    const got = `${plural(f.first, 'first reply', 'first replies')} and ${plural(f.fix, 'repair', 'repairs')}`;
    if (e === undefined) problems.push(`sample ${n}: found ${got}, and the expected counts have no entry for it`);
    else if (f.first !== e.first || f.fix !== e.fix) problems.push(`sample ${n}: found ${got}, expected ${plural(e.first, 'first reply', 'first replies')} and ${plural(e.fix, 'repair', 'repairs')}`);
  }
  return problems;
}

const mean = (xs) => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);
const share = (num, den) => (den === 0 ? 1 : num / den);

/**
 * A graph list in D-05's order, so that its first `CANDIDATE_CAP` files are comparable with D-05's capped list: a test first (core's `isTestFile`), then the rest, each group in code point order of the path. Core's own comparator sorts
 * tests, importers and name users in that order inside `buildCandidates` and is not exported; the graph list holds importers only, so the two rules agree, and the test file of this script's cases checks the order against `buildCandidates`.
 */
export function orderLikeD05(paths, core) {
  return [...paths].sort((a, b) => {
    const ta = core.isTestFile(a);
    const tb = core.isTestFile(b);
    return ta === tb ? byCodePoint(a, b) : ta ? -1 : 1;
  });
}

/** The seeds of a reply: its own-repository `## Files` entries as the check expands them against `tracked` (the files a candidate list and a graph list are both built from). */
export function seedsOf({ reply, tracked, core }) {
  const trackedSet = new Set(tracked);
  return (core.parseScoutReport(reply, { repos: true }).files ?? []).map((p) => (trackedSet.has(p) ? p : (core.expandPath(p, tracked) ?? p)));
}

/**
 * One saved reply scored at its base. `facts` is `{ tracked, read, config?, ticket? }` read at the sample's base (the tracked list, a read callback, the base's accord/config.yml text, the ticket id when its file is tracked there);
 * `truth` is the files the ticket's diff changed that the base held, never empty; `core` is the core module.
 *  - B: `passWithB` is a pass of `scoutCheck` now; `removedByB` is the failure lines path expansion removes (each `## Files` entry and each citation whose path the check expanded); `passWithoutB` is a pass with none removed.
 *  - A: `buildCandidates` seeded with the reply's own-repository `## Files` entries as the check expands them, counted against the files the reply missed whatever its other failures, so the number is an upper bound: the candidate dispatch needs a
 *    model and was not run. `shownByA` counts the missed files the list shows at `CANDIDATE_CAP`, `shownByAUncapped` with no cap.
 *  - recall in two scopes (R10): `recall` over the expanded `## Files` entries (D-10), `recallReply` over the whole reply (the published r2 definition).
 *  - CG-05: `graph` is the list a code-graph tool built at the same base from the same seeds (files that import or call them), or undefined for a run with no graph. `shownByGraph` counts the files the reply missed (`## Files` scope)
 *    that list shows, `shownByBoth` those that D-05's capped list or the graph list shows; both are null with no graph.
 */
export function rescoreReply({ reply, facts, truth, core, graph }) {
  const { tracked, read } = facts;
  const check = core.scoutCheck({ text: reply, tracked, read, ...(facts.ticket ? { ticket: facts.ticket } : {}) });
  const parsed = core.parseScoutReport(reply, { repos: true });
  const expandedFrom = new Set(check.expanded.map((e) => e.from));
  const files = parsed.files ?? [];
  const removedByB = files.filter((p) => expandedFrom.has(p)).length + parsed.citations.filter((c) => expandedFrom.has(c.path)).length;
  const score = core.scoutScore({ report: reply, truth, tracked, ...(facts.config === undefined ? {} : { config: facts.config }) });
  const seeds = seedsOf({ reply, tracked, core });
  const input = { seeds, tracked, read, ...(facts.config === undefined ? {} : { config: facts.config }) };
  const capped = core.buildCandidates(input);
  const uncapped = core.buildCandidates({ ...input, cap: Infinity });
  const shown = new Set(capped.listed.map((c) => c.path));
  const shownAll = new Set(uncapped.listed.map((c) => c.path));
  const missed = score.missed;
  const missedReply = truth.filter((p) => !core.namesPath(reply, p));
  const shownByA = missed.filter((m) => shown.has(m.path)).length;
  const shownByAUncapped = missed.filter((m) => shownAll.has(m.path)).length;
  const shownByAReply = missedReply.filter((p) => shown.has(p)).length;
  const graphSet = graph === undefined ? undefined : new Set(graph);
  const shownByGraph = graphSet === undefined ? null : missed.filter((m) => graphSet.has(m.path)).length;
  const shownByBoth = graphSet === undefined ? null : missed.filter((m) => shown.has(m.path) || graphSet.has(m.path)).length;
  // the follow-up to plan 08's review: the graph list at D-05's length (its ordering, its cap), and the set differences against D-05's uncapped list and against its capped one
  const graph12 = graphSet === undefined ? undefined : new Set(orderLikeD05([...graphSet], core).slice(0, core.CANDIDATE_CAP));
  const graphOnlyPaths = graphSet === undefined ? [] : missed.filter((m) => graphSet.has(m.path) && !shownAll.has(m.path)).map((m) => m.path);
  const d05OnlyPaths = graphSet === undefined ? [] : missed.filter((m) => shownAll.has(m.path) && !graphSet.has(m.path)).map((m) => m.path);
  return {
    passWithB: check.failures.length === 0,
    passWithoutB: check.failures.length === 0 && removedByB === 0,
    removedByB,
    failures: check.failures.length,
    hasFiles: parsed.files !== undefined,
    truthCount: truth.length,
    recall: score.recall,
    recallReply: score.recallReply,
    missed,
    missedReply,
    otherRows: score.otherRows,
    listed: capped.listed.length,
    left: capped.left,
    listedUncapped: uncapped.listed.length,
    shownByA,
    shownByAUncapped,
    shownByAReply,
    shownByGraph,
    shownByBoth,
    shownByGraphPaths: graphSet === undefined ? [] : missed.filter((m) => graphSet.has(m.path)).map((m) => m.path),
    graphListed: graphSet === undefined ? null : graphSet.size,
    seeds,
    shownByAUncappedPaths: missed.filter((m) => shownAll.has(m.path)).map((m) => m.path),
    graph12: graph12 === undefined ? null : [...graph12],
    shownByGraph12: graph12 === undefined ? null : missed.filter((m) => graph12.has(m.path)).length,
    graphOnlyPaths,
    d05OnlyPaths,
    graph12Only: graph12 === undefined ? null : missed.filter((m) => graph12.has(m.path) && !shown.has(m.path)).length,
    d05Only12: graph12 === undefined ? null : missed.filter((m) => shown.has(m.path) && !graph12.has(m.path)).length,
    shownPaths: missed.filter((m) => shown.has(m.path)).map((m) => m.path),
    recallUpperA: share(truth.length - missed.length + shownByA, truth.length),
    recallUpperAUncapped: share(truth.length - missed.length + shownByAUncapped, truth.length),
    recallUpperAReply: share(truth.length - missedReply.length + shownByAReply, truth.length),
  };
}

export const REASON_UNTRACKED = 'not tracked at the base';
const WORD = /[A-Za-z0-9_-]/;

// Whether a commit subject names the branch `t/<ticket>` (the id ends there: `t/ST-LN-8` is not `t/ST-LN-81`), as truthOf reads it; no pattern is built from the id.
function namesBranch(subject, ticket) {
  const needle = `t/${ticket}`;
  for (let i = subject.indexOf(needle); i >= 0; i = subject.indexOf(needle, i + 1)) {
    const before = i === 0 ? '' : subject[i - 1];
    const after = subject[i + needle.length] ?? '';
    if (!WORD.test(before) && !WORD.test(after)) return true;
  }
  return false;
}

const byCodePoint = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * R13: the ticket's true file list by core's rule beside truthOf's, every path that differs named with its reason. `allCommits` holds the first-parent commits of the default branch that touch the ticket's folder, oldest first, as
 * `{ sha, subject, changes: [{ status, path }] }`; `tracked` is the base tree; `old` is truthOf's list, or null when it found no `t/<ticket>` merge; `core` is the core module.
 * Core's `ticketTruth` is fed the ticket's own commits only: those that add a file under its folder (its pull request, and a follow-up that adds a record). A commit that touches the folder without adding to it is an edit of the ticket's
 * records by another change (a repository-wide edit of every ticket folder is one), and its diff is not the ticket's work; with such commits the list of 7 of the 12 saved samples grew, for six of them to several times the size
 * of the ticket's own diff, and the report names each commit. Those commits
 * are returned in `excluded`, each with its subject and the number of files it changed, and named in the report.
 * The truth the rows are scored against is core's list; when core's rule found no file and truthOf did, it is truthOf's list (`source` says which); when neither found a file there is none and the sample is not scored, never scored against an empty list.
 * `differing` holds `{ path, in: 'core' | 'truthOf' | 'neither', reason }`: a path only core's list holds, a path only truthOf's holds, and a path the ticket's commits changed that both leave out because the base tree does not hold it.
 */
export function reconcile({ ticket, commits: allCommits, tracked, old, core }) {
  const folder = `accord/tickets/${ticket}/`;
  const file = `accord/tickets/${ticket}.md`;
  const isOwn = (c) => core.ownCommit(ticket, c.changes); // the one rule, in core (D-09): the live path uses it too
  const commits = allCommits.filter(isOwn);
  const excluded = allCommits.filter((c) => !isOwn(c)).map((c) => ({ sha: c.sha, subject: c.subject, files: c.changes.length }));
  const coreList = core.ticketTruth({ ticket, commits: commits.map((c) => c.changes), tracked });
  const oldList = old === null || old === undefined ? null : [...old].sort(byCodePoint);
  const coreSet = new Set(coreList);
  const oldSet = new Set(oldList ?? []);
  const trackedSet = new Set(tracked);
  const differing = [];
  for (const path of coreList) {
    if (oldSet.has(path)) continue;
    const by = commits.filter((c) => c.changes.some((ch) => ch.path === path && ['M', 'D', 'T'].includes(ch.status)));
    const named = by.slice(0, 3).map((c) => `${c.sha.slice(0, 7)} (${c.subject})`);
    let reason;
    if (oldList === null) reason = `truthOf found no t/${ticket} merge; core reads ${named.join(', ')}`;
    else if (by.some((c) => namesBranch(c.subject, ticket))) reason = `in the first-parent diff of ${named.join(', ')}, a t/${ticket} merge, but not in its merge-base to tip diff`;
    else reason = `changed by ${named.join(', ')}, a first-parent commit that touches the ticket's folder and is not a t/${ticket} merge`;
    differing.push({ path, in: 'core', reason });
  }
  for (const path of oldList ?? []) {
    if (coreSet.has(path)) continue;
    let reason;
    if (path === file) reason = `the ticket's own file, which core's rule leaves out`;
    else if (path.startsWith(folder)) reason = `in the ticket's own folder, which core's rule leaves out`;
    else if (commits.length === 0) reason = `no first-parent commit adds a file to ${folder}, so core's rule found nothing`;
    else reason = `in the branch diff of a t/${ticket} merge (merge base to tip), but in none of the first-parent diffs core reads`;
    differing.push({ path, in: 'truthOf', reason });
  }
  const changed = new Set();
  for (const c of commits) for (const ch of c.changes) if (['M', 'D', 'T'].includes(ch.status) && ch.path !== file && !ch.path.startsWith(folder)) changed.add(ch.path);
  for (const path of [...changed].sort(byCodePoint)) {
    if (trackedSet.has(path) || coreSet.has(path) || oldSet.has(path)) continue;
    differing.push({ path, in: 'neither', reason: `${REASON_UNTRACKED}; changed by the ticket's commits, left out of both lists, which keep only files the base tree holds` });
  }
  const source = coreList.length > 0 ? 'core' : (oldList ?? []).length > 0 ? 'truthOf' : null;
  return {
    coreList, oldList, source, excluded,
    truth: source === 'core' ? coreList : source === 'truthOf' ? oldList : [],
    differing: differing.sort((a, b) => byCodePoint(a.path, b.path) || byCodePoint(a.in, b.in)),
  };
}

const fmt = (x) => String(Math.round(x * 1000) / 1000);
const sum = (rows, pick) => rows.reduce((a, r) => a + pick(r), 0);
const yes = (b) => (b ? 'yes' : 'no');
const armOf = (r) => `${r.model} ${r.effort}`;
const labelOf = (s) => (s.set === 'r3' ? `r3-${s.n} (${s.ticket})` : `${s.n} (${s.ticket})`);
const kindOf = (r) => (r.fix ? 'repair' : 'first');
const code = (p) => '`' + p + '`';
const numeric = (v) => typeof v === 'number' || /^-?[0-9.]+$/.test(String(v));
const table = (head, rows) => [`| ${head.join(' | ')} |`, `| ${head.map((h, i) => (rows.length > 0 && rows.every((r) => numeric(r[i])) ? '---:' : '---')).join(' | ')} |`, ...rows.map((r) => `| ${r.join(' | ')} |`)];
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// The rows of one reply in the per-reply tables (sample 4, round r3).
const replyRow = (withGraph) => (r) => [code(r.tag), r.set === 'r3' ? r.kind : kindOf(r), armOf(r), yes(r.passWithB), yes(r.passWithoutB), r.removedByB, fmt(r.recall), fmt(r.recallReply), r.missed.length, r.shownByA, ...(withGraph ? [r.shownByGraph, r.shownByBoth] : []), fmt(r.recallUpperA)];
const replyHead = (withGraph) => ['reply', 'kind', 'arm', 'passes now', 'passes without B', 'lines removed by B', 'recall (`## Files`)', 'recall (whole reply)', 'missed (`## Files`)', 'shown by A', ...(withGraph ? ['shown by graph', 'shown by both'] : []), 'upper bound (`## Files`)'];

const SOURCE_ORDER = ['r2', 'r3', 'done'];
const BARREL_SEED = /(^|\/)index\.[A-Za-z0-9]+$/;
const union = (rows, pick) => new Set(rows.flatMap(pick));

/**
 * The follow-up to plan 08's review (CG-05, 9-ac-10): the graph list and D-05's list at equal length and uncapped, the files one shows and the other does not, and a per-ticket view that counts each ticket's missed files once.
 * `r2Rows`, `r3Rows` and `doneRows` are scored rows (`doneRows` carry `id`, the others `ticket`, `n`, `fix`); every number is counted from them. Returns the lines of the section.
 */
function equalLengthSection({ cap, r2Rows, r3Rows, doneRows }) {
  const out = [];
  const items = [
    ...r2Rows.map((r) => ({ source: 'r2', ticket: r.ticket, label: `${r.n} (${r.ticket})`, kind: kindOf(r), n: r.n, row: r })),
    ...r3Rows.map((r) => ({ source: 'r3', ticket: r.ticket, label: `r3-${r.n} (${r.ticket})`, kind: 'reply', n: r.n, row: r })),
    ...doneRows.map((r) => ({ source: 'done', ticket: r.id, label: r.id, kind: 'done', n: 0, row: r })),
  ];
  out.push('## Graph and D-05 at equal length (follow-up to the review of plan 08)', '');
  out.push(`**How to read this.** An independent review found the first comparison unfair: D-05's list is capped at ${cap} files and the graph list is not, so "shown by graph" beside "shown by D-05" compared lists of different length. Here the two are compared at equal length (\`graph@${cap}\` is the graph list put in D-05's order, tests first and then code point order of the path, cut at ${cap}) and uncapped beside uncapped, and the difference is counted both ways: "graph only" is a missed file the graph list shows and D-05's uncapped list does not, "D-05 only" is the reverse. The decision rule: the graph is worth a live scout run only if graph only is clearly non-zero on at least 3 distinct tickets (the last table counts each ticket's missed files once, not once per reply). If graph only is near zero, the graph is D-05 without a cap, and the fix is D-05's ranking or cap, not a graph setting.`, '');
  out.push(`In the tables: "D-05@${cap}" is D-05's capped list, "D-05 uncapped" its list with no cap, "graph" the graph list with no cap, "graph@${cap}" its first ${cap} files; "graph@${cap} only" and "D-05@${cap} only" are the same difference taken between the two capped lists. Every count is a count of missed files (\`## Files\` scope) the list shows, and an upper bound: no scout was asked to confirm any listed file. Weighted cost 0: no model was run.`, '');

  out.push('### Per sample, per ticket and in total', '');
  const group = (label, kind, g) => {
    const rs = g.map((x) => x.row);
    return [label, kind, rs.length, sum(rs, (r) => r.missed.length), sum(rs, (r) => r.shownByA), sum(rs, (r) => r.shownByAUncapped), sum(rs, (r) => r.shownByGraph), sum(rs, (r) => r.shownByGraph12), sum(rs, (r) => r.graphOnlyPaths.length), sum(rs, (r) => r.d05OnlyPaths.length), sum(rs, (r) => r.graph12Only), sum(rs, (r) => r.d05Only12), fmt(mean(rs.map((r) => r.listedUncapped))), fmt(mean(rs.map((r) => r.graphListed)))];
  };
  const rowsOut = [];
  const labelsOf = (src) => [...new Map(items.filter((x) => x.source === src).map((x) => [x.label, x])).values()].sort((a, b) => (src === 'done' ? byText(a.label, b.label) : a.n - b.n));
  for (const x of labelsOf('r2')) for (const kind of ['first', 'repair']) { const g = items.filter((i) => i.source === 'r2' && i.label === x.label && i.kind === kind); if (g.length) rowsOut.push(group(x.label, kind, g)); }
  for (const kind of ['first', 'repair']) { const g = items.filter((i) => i.source === 'r2' && i.kind === kind); if (g.length) rowsOut.push(group('all r2', kind, g)); }
  for (const x of labelsOf('r3')) rowsOut.push(group(x.label, 'reply', items.filter((i) => i.source === 'r3' && i.label === x.label)));
  if (r3Rows.length) rowsOut.push(group('all r3', 'reply', items.filter((i) => i.source === 'r3')));
  for (const x of labelsOf('done')) rowsOut.push(group(x.label, 'done', items.filter((i) => i.source === 'done' && i.label === x.label)));
  if (doneRows.length) rowsOut.push(group('all done', 'done', items.filter((i) => i.source === 'done')));
  out.push(...table(['sample', 'kind', 'replies', 'missed', `D-05@${cap}`, 'D-05 uncapped', 'graph', `graph@${cap}`, 'graph only', 'D-05 only', `graph@${cap} only`, `D-05@${cap} only`, 'D-05 uncapped list (mean)', 'graph list (mean)'], rowsOut), '');

  out.push('### Per ticket, distinct missed files', '');
  const byTicket = new Map();
  for (const it of items) { if (!byTicket.has(it.ticket)) byTicket.set(it.ticket, []); byTicket.get(it.ticket).push(it); }
  const tickets = [...byTicket.entries()].sort((a, b) => byText(a[0], b[0])).map(([id, g]) => {
    const rs = g.map((x) => x.row);
    const missed = union(rs, (r) => r.missed.map((m) => m.path));
    const d05 = union(rs, (r) => r.shownByAUncappedPaths);
    const graph = union(rs, (r) => r.shownByGraphPaths);
    const graphOnly = union(rs, (r) => r.graphOnlyPaths);
    const d05Only = union(rs, (r) => r.d05OnlyPaths);
    const pooled = [...graph].filter((p) => !d05.has(p)).length;
    const barrel = [...union(rs, (r) => r.seeds.filter((s) => BARREL_SEED.test(s)))].sort(byCodePoint);
    return { id, sources: SOURCE_ORDER.filter((s) => g.some((x) => x.source === s)), replies: rs.length, missed: missed.size, d05: d05.size, graph: graph.size, graphOnly: graphOnly.size, d05Only: d05Only.size, pooled, barrel };
  });
  out.push(...table(['ticket', 'sources', 'replies', 'distinct missed', 'D-05 uncapped shows', 'graph shows', 'graph only', 'D-05 only', 'graph only (pooled)', 'barrel seed'],
    [...tickets.map((t) => [t.id, t.sources.join(', '), t.replies, t.missed, t.d05, t.graph, t.graphOnly, t.d05Only, t.pooled, t.barrel.length ? 'yes: ' + t.barrel.join(', ') : 'no']),
      ['all', '', sum(tickets, (t) => t.replies), sum(tickets, (t) => t.missed), sum(tickets, (t) => t.d05), sum(tickets, (t) => t.graph), sum(tickets, (t) => t.graphOnly), sum(tickets, (t) => t.d05Only), sum(tickets, (t) => t.pooled), '']]), '');
  const merged = tickets.filter((t) => t.sources.length > 1);
  out.push(merged.length ? `Tickets seen in more than one source, merged into one row: ${merged.map((t) => `${t.id} (${t.sources.join(', ')})`).join('; ')}.` : 'No ticket was seen in more than one source.', '');
  out.push('Per ticket: "distinct missed" is the union of the files its replies missed (a done ticket and a round r3 sample of the same ticket count as replies of that ticket); "D-05 uncapped shows" and "graph shows" are the distinct missed files some reply\'s list shows; "graph only" is the distinct missed files that, in at least one reply, the graph list showed and that reply\'s own uncapped D-05 list did not; "graph only (pooled)" is the distinct files some reply\'s graph list shows and no reply\'s D-05 list shows.', '');
  out.push('A barrel seed is a `## Files` entry named `index.<extension>`: it is imported by every file that imports anything from its folder, so its graph list is wide by construction.', '');
  const barrelIds = tickets.filter((t) => t.barrel.length);
  const plain = tickets.filter((t) => !t.barrel.length);
  out.push(`tickets with graph-only files > 0: ${tickets.filter((t) => t.graphOnly > 0).length} of ${tickets.length}`, '');
  out.push(`tickets with graph-only files > 0, excluding barrel-seed tickets (${barrelIds.length ? barrelIds.map((t) => t.id).join(', ') : 'none'}): ${plain.filter((t) => t.graphOnly > 0).length} of ${plain.length}`, '');
  out.push(`tickets with pooled graph-only files > 0: ${tickets.filter((t) => t.pooled > 0).length} of ${tickets.length}`, '');
  return out;
}

/**
 * The report text. `source`: `{ folder, copied, expected, replies, r3: { file, replies, note? } }` (the folder the replies came from and its copy date, the expected counts, every r2 reply found, the r3 file and its replies); `truthRef`: `{ ref, sha }`;
 * `graph`: undefined for a run with no `--graph`, else `{ version, notQueried }`; `tickets`: undefined, or `{ ref, done, withoutScout, rows, notScored }` (the done tickets of the repository, `rows` one record per scored ticket, `{ id, base, ...rescoreReply result }`);
 * `cap`: `CANDIDATE_CAP`; `samples`: `{ set, n, ticket, base, recon }` per sample (`recon` from `reconcile`); `rows`: one record per scored reply, `{ set, n, ticket, tag, kind?, model, effort, fix, ...rescoreReply result }`.
 * Every number in the text is counted from these inputs, none is typed.
 */
export function rescoreReport({ source, truthRef, cap, samples, rows, graph, tickets }) {
  const out = [];
  const withGraph = graph !== undefined;
  const r2Samples = samples.filter((s) => s.set === 'r2');
  const r2Rows = rows.filter((r) => r.set === 'r2');
  const r3Rows = rows.filter((r) => r.set === 'r3');
  const scoredR2 = r2Samples.filter((s) => s.recon.source !== null);
  out.push('# Round r2-scout re-scored with path expansion and the candidate list', '');
  out.push('The saved scout replies of round r2-scout, and the saved scout replies of round r3, scored again by script with part B (path expansion, Phase 8) and part A (the wiring candidate list, Phase 9), against each ticket\'s true file list read from git.', '');

  out.push('## What was re-scored, and from where', '');
  out.push(`- r2-scout replies: read from \`${source.folder}\`, the owner's copy of ${source.copied} of the round's transcripts; a reply is the run's last hand-back. ${plural(source.replies.length, 'reply', 'replies')} found.`);
  const found = countReplies(source.replies);
  const labels = new Map(samples.filter((s) => s.set === 'r2').map((s) => [s.n, labelOf(s)]));
  const numbers = [...new Set([...Object.keys(found), ...Object.keys(source.expected)].map(Number))].sort((a, b) => a - b);
  out.push('', ...table(['sample', 'first replies found', 'first replies expected', 'repairs found', 'repairs expected'], numbers.map((n) => [labels.get(n) ?? String(n), found[n]?.first ?? 0, source.expected[n]?.first ?? 'none', found[n]?.fix ?? 0, source.expected[n]?.fix ?? 'none'])), '');
  const armsOf = (replies) => [...new Set(replies.map(armOf))];
  const repaired = armsOf(source.replies.filter((r) => r.fix));
  const unrepaired = armsOf(source.replies.filter((r) => !r.fix)).filter((a) => !repaired.includes(a));
  out.push(`- Repairs: ${repaired.length ? 'arms with a repair run: ' + repaired.join(', ') : 'no repair run'}${unrepaired.length ? '; arms with first replies and no repair run: ' + unrepaired.join(', ') : ''} (round-r2-scout.md lists the missing ones as "no counted repair run").`);
  out.push(`- Round r3: ${source.r3.replies.length === 0 ? (source.r3.note ?? 'no reply found') : `${plural(source.r3.replies.length, 'reply', 'replies')} of \`${source.r3.file}\` (\`parts.scout.runs\`), scored at their sample's base from scripts/benchmark-samples-r3.json`}.`, '');

  out.push('## Cost', '');
  out.push('weighted cost: 0', '');
  out.push('No model was run. The replies were paid for in their own rounds; this report reads them back, runs `accord scout check`\'s rules and the candidate builder over them at each sample\'s base commit, and reads the true file lists from git. Nothing was dispatched.', '');

  out.push('## Ground truth per sample', '');
  out.push(`The report's truth is core's rule (R9): the files modified or deleted by the first-parent commits of \`${truthRef.ref}\` (at \`${String(truthRef.sha).slice(0, 12)}\`) that touch \`accord/tickets/<id>/\` and add a file there (the ticket's own pull requests), kept where the sample's base tree holds them, the ticket's own file and folder left out. truthOf's list (\`scripts/benchmark.mjs\`: each \`t/<id>\` merge, merge base to branch tip, kept where the base holds them) is shown beside it. Every path that differs is named below with its reason.`, '');
  out.push(...table(['sample', 'base', "core's rule", 'truthOf', 'scored against'], samples.map((s) => [labelOf(s), code(s.base.slice(0, 12)), s.recon.coreList.length, s.recon.oldList === null ? 'none' : s.recon.oldList.length, s.recon.source === 'core' ? "core's rule" : s.recon.source === 'truthOf' ? "truthOf (core's rule found none)" : 'not scored'])), '');
  const excludedRows = samples.flatMap((s) => s.recon.excluded.map((c) => [labelOf(s), code(c.sha.slice(0, 7)), c.subject, c.files]));
  if (excludedRows.length) out.push("Commits that touch a ticket's folder without adding a file to it are not the ticket's own work (they edit its records, as a repository-wide edit of every ticket does) and are left out of core's list:", '', ...table(['sample', 'commit', 'subject', 'files it changed'], excludedRows), '');
  const differing = samples.flatMap((s) => s.recon.differing.map((d) => [labelOf(s), code(d.path), d.in, d.reason]));
  if (differing.length) out.push('Paths that differ:', '', ...table(['sample', 'path', 'only in', 'reason'], differing), '');
  else out.push('No path differs between the two finders.', '');
  for (const s of samples.filter((x) => x.recon.source === null)) out.push(`- Sample ${labelOf(s)}: not scored. Neither core's rule nor truthOf found a file the ticket changed, and a reply is never scored against an empty list.`);
  if (samples.some((x) => x.recon.source === null)) out.push('');

  out.push('## B: path expansion, per sample and arm', '');
  out.push('A shortened path that ends exactly one tracked file reads as that file (Phase 8). "passes now" is a pass of the check with B; "passes without B" is a pass with no failure line removed by expansion; "lines removed" counts the `## Files` entries and the citations whose path expansion resolved. First replies and repairs are apart.', '');
  const bRows = [];
  for (const s of scoredR2) {
    const own = r2Rows.filter((r) => r.n === s.n);
    for (const fix of [false, true]) {
      for (const arm of armsOf(own.filter((r) => r.fix === fix))) {
        const g = own.filter((r) => r.fix === fix && armOf(r) === arm);
        bRows.push([labelOf(s), arm, fix ? 'repair' : 'first', g.length, g.filter((r) => r.passWithB).length, g.filter((r) => r.passWithoutB).length, sum(g, (r) => r.removedByB)]);
      }
    }
  }
  for (const fix of [false, true]) {
    const g = r2Rows.filter((r) => r.fix === fix);
    if (g.length) bRows.push(['all', 'all arms', fix ? 'repair' : 'first', g.length, g.filter((r) => r.passWithB).length, g.filter((r) => r.passWithoutB).length, sum(g, (r) => r.removedByB)]);
  }
  out.push(...table(['sample', 'arm', 'kind', 'replies', 'pass now (with B)', 'pass without B', 'failure lines removed by B'], bRows), '');

  out.push('## A: the candidate list, per sample', '');
  out.push(`The list is built at the sample's base from the reply's own-repository \`## Files\` entries as the check expands them (tests that import a seed, files that import a seed, files that use a name a seed exports), at most ${cap} listed, and counted against the files the reply missed, whatever its other failures. The candidate dispatch needs a model and was not run, so every "upper bound" assumes the scout would confirm each missed file the list shows.`, '');
  const aGroups = [];
  for (const s of scoredR2) for (const fix of [false, true]) { const g = r2Rows.filter((r) => r.n === s.n && r.fix === fix); if (g.length) aGroups.push([labelOf(s), fix ? 'repair' : 'first', g]); }
  for (const fix of [false, true]) { const g = r2Rows.filter((r) => r.fix === fix); if (g.length) aGroups.push(['all', fix ? 'repair' : 'first', g]); }
  out.push('### `## Files` scope (D-10)', '');
  out.push(...table(['sample', 'kind', 'replies', 'truth files', 'missed', `shown by A (cap ${cap})`, 'shown by A (uncapped)', 'recall now', 'upper bound (cap)', 'upper bound (uncapped)', 'candidates listed (mean)', 'left out by the cap'], aGroups.map(([label, kind, g]) => [label, kind, g.length, sum(g, (r) => r.truthCount), sum(g, (r) => r.missed.length), sum(g, (r) => r.shownByA), sum(g, (r) => r.shownByAUncapped), fmt(mean(g.map((r) => r.recall))), fmt(mean(g.map((r) => r.recallUpperA))), fmt(mean(g.map((r) => r.recallUpperAUncapped))), fmt(mean(g.map((r) => r.listed))), sum(g, (r) => r.left)])), '');
  out.push('### Whole-reply scope (the published r2 definition)', '');
  out.push(...table(['sample', 'kind', 'replies', 'missed', `shown by A (cap ${cap})`, 'recall now', 'upper bound (cap)'], aGroups.map(([label, kind, g]) => [label, kind, g.length, sum(g, (r) => r.missedReply.length), sum(g, (r) => r.shownByAReply), fmt(mean(g.map((r) => r.recallReply))), fmt(mean(g.map((r) => r.recallUpperAReply)))])), '');

  out.push('### Code graph list (CG-05)', '');
  if (!withGraph) out.push(`graph measurement: not run (${graph === undefined ? 'no --graph file was given' : graph.reason})`, '');
  else {
    out.push(`A code-graph tool (${graph.version}) was run once per base commit, indexing a temporary worktree of it, and asked for the files that directly import or call into each of the reply's own-repository \`## Files\` entries (one \`affected\` call per entry, depth 1, recorded in docs/benchmark/round-r2-rescore-graph-spike.md). The list is counted against the same missed files as D-05's capped list: "shown by D-05" is that list, "shown by graph" the graph's, "shown by both" the files either shows. "graph adds to D-05" is shown by both minus shown by D-05, "D-05 adds to graph" is shown by both minus shown by graph. No model ran: the graph list, like D-05's, is a list of files to look at, so every count is an upper bound on what a scout would then confirm.`, '');
    const r3Groups = [];
    for (const s of samples.filter((x) => x.set === 'r3' && x.recon.source !== null)) { const g = r3Rows.filter((r) => r.n === s.n); if (g.length) r3Groups.push([labelOf(s), 'reply', g]); }
    if (r3Rows.length) r3Groups.push(['all r3', 'reply', r3Rows]);
    const graphRow = ([label, kind, g]) => [label, kind, g.length, sum(g, (r) => r.truthCount), sum(g, (r) => r.missed.length), sum(g, (r) => r.shownByA), sum(g, (r) => r.shownByGraph), sum(g, (r) => r.shownByBoth), sum(g, (r) => r.shownByBoth - r.shownByA), sum(g, (r) => r.shownByBoth - r.shownByGraph), fmt(mean(g.map((r) => r.listed))), fmt(mean(g.map((r) => r.graphListed)))];
    out.push(...table(['sample', 'kind', 'replies', 'truth files', 'missed', 'shown by D-05', 'shown by graph', 'shown by both', 'graph adds to D-05', 'D-05 adds to graph', 'D-05 list size (mean)', 'graph list size (mean)'], [...aGroups, ...r3Groups].map(graphRow)), '');
    out.push(`The two lists are not the same size: D-05's is capped at ${cap} files, the graph's is not capped (every direct importer of every seed), so "graph list size" is the number of files a scout would have to look at.`, '');
    if (graph.notQueried > 0) out.push(`Seeds the graph was not asked about because their path is not plain letters, digits and \`._-/\`: ${graph.notQueried}.`, '');
  }

  const four = r2Samples.find((s) => s.n === 4);
  const fourRows = r2Rows.filter((r) => r.n === 4);
  out.push(`## Sample 4${four ? ` (${four.ticket})` : ''}, its saved replies on their own`, '');
  if (fourRows.length === 0) out.push('Sample 4 has no scored reply.', '');
  else {
    out.push(`${plural(fourRows.length, 'reply', 'replies')}: ${fourRows.filter((r) => !r.fix).length} first and ${fourRows.filter((r) => r.fix).length} repairs.`, '');
    out.push(...table(replyHead(withGraph), fourRows.map(replyRow(withGraph))), '');
  }

  out.push('## Round r3 replies', '');
  if (r3Rows.length === 0) out.push(source.r3.note ?? 'No r3 reply was scored.', '');
  else {
    out.push(`${plural(r3Rows.length, 'reply', 'replies')} of round r3 were produced after Phase 8's path expansion, so they show A's candidate gain with B already in.`, '');
    out.push(...table(replyHead(withGraph), r3Rows.map(replyRow(withGraph))), '');
    out.push(`Of those ${r3Rows.length}: ${r3Rows.filter((r) => r.passWithB).length} pass now, ${r3Rows.filter((r) => r.passWithoutB).length} would pass without B, ${sum(r3Rows, (r) => r.removedByB)} failure lines are removed by B; \`## Files\` recall is ${fmt(mean(r3Rows.map((r) => r.recall)))} now and ${fmt(mean(r3Rows.map((r) => r.recallUpperA)))} with the candidate list shown (${sum(r3Rows, (r) => r.shownByA)} of ${sum(r3Rows, (r) => r.missed.length)} missed files).`, '');
    // the round stored `accord scout check` for each of its replies, run on its replay: the re-score at the sample's base (with the replay's apply and remove lists) is checked against it
    const stored = r3Rows.filter((r) => r.stored === 0 || r.stored === 1);
    const apart = stored.filter((r) => (r.stored === 1) !== r.passWithB);
    out.push(`Check of the re-score: the round stored \`accord scout check\` for ${stored.length} of these replies, run on its replay; this re-score agrees with it for ${stored.length - apart.length} of them${apart.length ? ' and differs for ' + apart.map((r) => code(r.tag)).join(', ') : ''}.`, '');
  }

  if (tickets !== undefined) {
    const doneCount = tickets.done.length;
    const withScout = doneCount - tickets.withoutScout.length;
    out.push('## Done tickets in this repository', '');
    out.push(`done tickets on ${tickets.ref}: ${doneCount}; with a saved scout.md: ${withScout}; scored: ${tickets.rows.length}; done with no saved scout.md (not scorable by D-10): ${tickets.withoutScout.length}`, '');
    out.push(`The done tickets are the ones core's own \`isDone\` calls done over \`${tickets.ref}\`'s \`accord/\` files that hold a saved \`accord/tickets/<id>/scout.md\`. Each is scored like a saved reply: the saved \`scout.md\` is the reply, its base is the commit that added it, its truth is core's rule (the files modified or deleted by the ticket's own first-parent commits that the base's parent held), and its D-05 list${withGraph ? ' and graph list are' : ' is'} built in a worktree of that base. A ticket this section cannot score is listed below with its reason, never scored against an empty list.`, '');
    const head = ['ticket', 'base', 'truth files', 'missed', 'shown by D-05', ...(withGraph ? ['shown by graph', 'shown by both', 'graph adds to D-05', 'D-05 adds to graph', 'D-05 list size (mean)', 'graph list size (mean)'] : [])];
    const one = (label, g) => [label, label === 'all' ? '' : code(g[0].base.slice(0, 12)), sum(g, (r) => r.truthCount), sum(g, (r) => r.missed.length), sum(g, (r) => r.shownByA), ...(withGraph ? [sum(g, (r) => r.shownByGraph), sum(g, (r) => r.shownByBoth), sum(g, (r) => r.shownByBoth - r.shownByA), sum(g, (r) => r.shownByBoth - r.shownByGraph), fmt(mean(g.map((r) => r.listed))), fmt(mean(g.map((r) => r.graphListed)))] : [])];
    if (tickets.rows.length === 0) out.push('No done ticket was scored.', '');
    else {
      out.push(...table(head, [...tickets.rows.map((r) => one(r.id, [r])), one('all', tickets.rows)]), '');
      const missedRows = tickets.rows.flatMap((r) => r.missed.map((m) => [r.id, code(m.path), m.kind, yes(r.shownPaths.includes(m.path)), ...(withGraph ? [yes(r.shownByGraphPaths.includes(m.path))] : [])]));
      if (missedRows.length) out.push('The files the scouts missed:', '', ...table(['ticket', 'missed file', 'kind', 'shown by D-05', ...(withGraph ? ['shown by graph'] : [])], missedRows), '');
    }
    if (tickets.notScored.length) out.push('Not scored:', '', ...tickets.notScored.map((n) => `- ${code(n.id)}: ${n.reason}`), '');
  }

  if (withGraph) out.push(...equalLengthSection({ cap, r2Rows, r3Rows, doneRows: tickets?.rows ?? [] }));

  out.push('## Limits', '');
  out.push(`- A is an upper bound: the candidate dispatch needs a model and was not run, so which candidates a scout would confirm is not known. A missed file the list shows counts as found.`);
  out.push(`- The candidate list is computed at the sample's base from the tracked files there, capped at ${cap} (\`CANDIDATE_CAP\`) and uncapped; the saved replies hold no \`## Wiring\` section, because they predate it.`);
  out.push('- "passes without B" counts a reply that passes with no failure line removed by expansion; every other failure is the same with or without B.');
  out.push('- The true file list is a signal, not exact truth: it is the existing files the ticket\'s commits changed (D-10), and a file the ticket created never counts against a scout.');
  out.push('- A commit that touches a ticket\'s folder without adding a file there is left out of the true file list, so a follow-up pull request of the ticket that only edits files already in its folder is left out too.');
  out.push('- Round r3 replies are scored on the sample\'s base tree with the replay\'s own changes (the sample\'s `apply` files and the claim commit\'s pin of the config\'s `accord:` line and the ticket\'s `ruleset:` line, from `scripts/r3-replay.mjs`); the check of the re-score above compares the result with what the round stored.');
  out.push('- Recall is given in two scopes: `## Files` (D-10, the entries as the check expands them) and the whole reply (the definition round-r2-replica.md published).');
  if (withGraph) {
    out.push('- The graph list is the direct importers (depth 1) of each `## Files` entry, as the spike recorded; the tool also traces importers transitively (its default depth is 5), which is not measured here because it is far wider than D-05\'s list and would show more by size alone.');
    out.push('- Both lists are computed from the files at the base commit; a file the graph tool did not index (not code, or a language it does not parse) cannot appear in its list.');
  } else out.push('- Not in this report: the code-graph columns (CG-05); run with `--graph <file>` to add them.');
  if (tickets === undefined) out.push('- Not in this report: the scored done tickets of this repository.');
  else out.push('- A done ticket is scored only when it holds a saved `scout.md`; the others are counted in one line and cannot be scored by D-10.');
  return out.join('\n') + '\n';
}

