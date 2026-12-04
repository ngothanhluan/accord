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

const mean = (xs) => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);
const share = (num, den) => (den === 0 ? 1 : num / den);

/**
 * One saved reply scored at its base. `facts` is `{ tracked, read, config?, ticket? }` read at the sample's base (the tracked list, a read callback, the base's accord/config.yml text, the ticket id when its file is tracked there);
 * `truth` is the files the ticket's diff changed that the base held, never empty; `core` is the core module.
 *  - B: `passWithB` is a pass of `scoutCheck` now; `removedByB` is the failure lines path expansion removes (each `## Files` entry and each citation whose path the check expanded); `passWithoutB` is a pass with none removed.
 *  - A: `buildCandidates` seeded with the reply's own-repository `## Files` entries as the check expands them, counted against the files the reply missed whatever its other failures, so the number is an upper bound: the candidate dispatch needs a
 *    model and was not run. `shownByA` counts the missed files the list shows at `CANDIDATE_CAP`, `shownByAUncapped` with no cap.
 *  - recall in two scopes (R10): `recall` over the expanded `## Files` entries (D-10), `recallReply` over the whole reply (the published r2 definition).
 */
export function rescoreReply({ reply, facts, truth, core }) {
  const { tracked, read } = facts;
  const check = core.scoutCheck({ text: reply, tracked, read, ...(facts.ticket ? { ticket: facts.ticket } : {}) });
  const parsed = core.parseScoutReport(reply, { repos: true });
  const expandedFrom = new Set(check.expanded.map((e) => e.from));
  const files = parsed.files ?? [];
  const removedByB = files.filter((p) => expandedFrom.has(p)).length + parsed.citations.filter((c) => expandedFrom.has(c.path)).length;
  const score = core.scoutScore({ report: reply, truth, tracked, ...(facts.config === undefined ? {} : { config: facts.config }) });
  const trackedSet = new Set(tracked);
  const seeds = files.map((p) => (trackedSet.has(p) ? p : (core.expandPath(p, tracked) ?? p)));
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
    shownPaths: missed.filter((m) => shown.has(m.path)).map((m) => m.path),
    recallUpperA: share(truth.length - missed.length + shownByA, truth.length),
    recallUpperAUncapped: share(truth.length - missed.length + shownByAUncapped, truth.length),
    recallUpperAReply: share(truth.length - missedReply.length + shownByAReply, truth.length),
  };
}

const fmt = (x) => String(Math.round(x * 1000) / 1000);
const sum = (rows, key) => rows.reduce((a, r) => a + r[key], 0);
const armOf = (r) => `${r.model} ${r.effort}`;
const sampleLabel = (s) => `${s.n} (${s.ticket})`;

/**
 * The report text. `samples`: `{ n, ticket, base }` per sample; `rows`: one record per scored reply, `{ n, model, effort, fix, ...rescoreReply result }`. Every number in the text is counted from the rows.
 */
export function rescoreReport({ samples, rows }) {
  const out = [];
  out.push('# Round r2-scout re-scored with path expansion and the candidate list', '');
  out.push('Cost: weighted cost: 0. No model was run: every number below is counted from saved replies, git and the code of this repository.', '');
  out.push('## B: path expansion, per sample and arm', '');
  out.push('| sample | arm | kind | replies | pass now (with B) | pass without B | failure lines removed by B |', '| --- | --- | --- | ---: | ---: | ---: | ---: |');
  for (const s of samples) {
    const own = rows.filter((r) => r.n === s.n);
    const arms = [...new Set(own.map((r) => `${Number(r.fix)}|${armOf(r)}`))];
    for (const a of arms) {
      const group = own.filter((r) => `${Number(r.fix)}|${armOf(r)}` === a);
      out.push(`| ${sampleLabel(s)} | ${armOf(group[0])} | ${group[0].fix ? 'repair' : 'first'} | ${group.length} | ${group.filter((r) => r.passWithB).length} | ${group.filter((r) => r.passWithoutB).length} | ${sum(group, 'removedByB')} |`);
    }
  }
  out.push('', '## A: the candidate list, per sample (`## Files` scope)', '');
  out.push('| sample | replies | truth files | missed | shown by A (cap) | shown by A (uncapped) | recall now | recall upper bound |', '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const s of samples) {
    const own = rows.filter((r) => r.n === s.n);
    out.push(`| ${sampleLabel(s)} | ${own.length} | ${sum(own, 'truthCount')} | ${sum(own.map((r) => ({ m: r.missed.length })), 'm')} | ${sum(own, 'shownByA')} | ${sum(own, 'shownByAUncapped')} | ${fmt(mean(own.map((r) => r.recall)))} | ${fmt(mean(own.map((r) => r.recallUpperA)))} |`);
  }
  out.push('');
  const shownPaths = [...new Set(rows.flatMap((r) => r.shownPaths ?? []))];
  if (shownPaths.length) out.push('Missed files the candidate list shows: ' + shownPaths.map((p) => '`' + p + '`').join(', '), '');
  return out.join('\n') + '\n';
}
