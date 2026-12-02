// The report writer of round r3 (Phase 10.1): pure, reads no file, spawns nothing. The runner (r3-run.mjs) reads the bench state, the sample list, the signal table and git and hands them in;
// every figure of the report is computed here from them. `partTable` asks r3-score.mjs for the quality column (`holdsQuality`) and the proposal (`pickArm`), and never recomputes either.
import { R3_PARTS } from './r3-round.mjs';
import { median, weighted } from './round.mjs';
import { findingsOf, holdsQuality, judgeItemsOf, majority, majorityLabel, pickArm } from './r3-score.mjs';

const CHECKING = ['verifier', 'reviewer', 'final-reviewer', 'critic-approach', 'critic-plan'];
const armKey = (a) => `${a.model} ${a.effort}`;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const num = (x) => typeof x === 'number' && Number.isFinite(x);
const f1 = (x) => (num(x) ? x.toFixed(1) : '-');
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// A run is counted when it is neither loaded, contaminated nor refused (the same test as the runner's `clean`).
const clean = (rec) => rec !== undefined && rec !== null && !rec.loaded && (rec.contaminated ?? []).length === 0 && rec.refused !== true;
const sortBy = (xs, key) => [...xs].sort((a, b) => { const x = key(a), y = key(b); return x < y ? -1 : x > y ? 1 : 0; });

// ---- what a counted run is scored on ------------------------------------------------------------------------------------------------------------
// The Musts and Shoulds a follow-up check row's reply raised, or null while that row has no counted run.
function reviewOf(state, tag) {
  const rec = state.runs?.[tag];
  if (!clean(rec)) return null;
  const list = findingsOf(rec.reply ?? '').findings;
  return { must: list.filter((f) => f.severity === 'Must').length, should: list.filter((f) => f.severity === 'Should').length };
}

// The known defects of a checking result the three model judges found (or the pre-check settled), with the finding that reported each; `wait` while a verdict is missing.
function foundOf(row, sample, state) {
  const found = [], by = {}, named = new Set();
  for (const [idx, known] of (sample.known ?? []).entries()) {
    const v = state.verdicts?.[row.tag]?.[`k${idx + 1}`];
    if (isObj(v) && v.settledBy === 'precheck') {
      if (v.verdict === 'found') { found.push(known.id); by[known.id] = v.finding ?? null; if (v.finding != null) named.add(v.finding); }
      continue;
    }
    const m = Array.isArray(v) ? majority(v) : null;
    if (!m) return { wait: "the model judges' verdicts are not all collected" };
    if (m.verdict === 'found') { found.push(known.id); by[known.id] = m.finding; if (m.finding !== null) named.add(m.finding); }
  }
  return { found, by, named };
}

// { entry, detail } for the quality rules of r3-score.mjs, or { wait } / { skip } with the reason the result cannot be scored yet or at all.
function entryOf(part, row, rec, sample, state) {
  const chk = state.checks?.[row.tag];
  const checked = chk && chk.runId === rec.id ? chk : undefined;
  if (CHECKING.includes(part)) {
    const f = foundOf(row, sample, state);
    if (f.wait) return { wait: f.wait };
    const findings = part === 'verifier' ? [] : findingsOf(rec.reply ?? '').findings;
    const seen = new Set();
    const musts = findings.filter((x) => x.severity === 'Must' && !f.named.has(x.n) && !seen.has(x.n) && seen.add(x.n));
    const falseMusts = musts.filter((x) => majorityLabel(state.labels?.[row.tag]?.[`x${x.n}`]) === 'false').length;
    return { entry: { found: f.found, falseMusts }, detail: { found: f.found, by: f.by, known: (sample.known ?? []).length, findings } };
  }
  if (part === 'planner') {
    if (!checked) return { wait: 'its accord gate plan check is not collected' };
    if (checked.gate !== 'pass' && checked.gate !== 'fail') return { skip: `accord gate plan could not run (${checked.reason || 'no reason'})` };
    const rev = reviewOf(state, `${row.tag}-check`);
    if (!rev) return { wait: 'its plan check (the follow-up row) is not collected' };
    return { entry: { planMusts: rev.must, gate: checked.gate === 'pass' }, detail: { review: rev } };
  }
  if (part === 'executor') {
    if (!checked) return { wait: 'its task tests are not collected' };
    if (checked.tests !== 'pass' && checked.tests !== 'fail') return { skip: `the task tests could not run (${checked.reason || 'no reason'})` };
    const rev = reviewOf(state, `${row.tag}-check`);
    if (!rev) return { wait: 'its review (the follow-up row) is not collected' };
    return { entry: { tests: checked.tests === 'pass', finished: checked.finished, reviewMusts: rev.must }, detail: { review: rev } };
  }
  if (part === 'scout') {
    if (!checked) return { wait: 'its scout check and score are not collected' };
    if (!checked.scout) return { skip: `it has no score (${checked.reason || 'no reason'})` };
    return { entry: { scout: checked.scout }, detail: {} };
  }
  if (part === 'judge') {
    const item = judgeItemsOf(rec.reply ?? '')[0];
    if (!item) return { skip: 'its reply holds no `item <n>: <kind> — <verdict> — <why>` line' };
    const truth = sample.truth === 'real' ? 'real' : 'false';
    const dropped = item.verdict === 'does not hold';
    return { entry: { dropsReal: truth === 'real' && dropped ? (sample.known ?? []).map((k) => k.id) : [] }, detail: { truth, verdict: item.verdict, kind: item.kind }, noQuality: truth === 'false' };
  }
  return { skip: `no scoring rule for part ${part}` };
}

// The counted runs of a part's base rows (and of its step-up rows) as records: { tag, n, model, effort, minutes, active, cost, entry, detail }. `both` holds the V2-03 rows (lens both on an intent sample);
// `waiting` and `skipped` list the counted runs that cannot be scored yet or at all, with the reason.
function recordsOf(state, part, def, samples) {
  const out = { records: [], both: [], waiting: [], skipped: [] };
  for (const row of sortBy(Object.values(state.rows ?? {}).filter((r) => r.part === part && !(r.modelJudge || r.labelRow || r.followup)), (r) => r.tag)) {
    const rec = state.runs?.[row.tag];
    if (!clean(rec)) continue;
    const sample = samples.find((s) => s.part === part && s.n === row.n);
    const price = def.prices?.[row.model] ?? 0;
    const record = {
      tag: row.tag, n: row.n, ticket: row.ticket, model: row.model, effort: row.effort, k: row.k, conditional: row.stepUp === true, lens: row.lens, of: row.of, sample,
      minutes: (num(rec.wall) ? rec.wall : (rec.end ?? 0) - (rec.start ?? 0)) / 60000, active: (rec.ms ?? 0) / 60000, usage: rec.usage, cost: weighted(rec.usage ?? {}) * price,
    };
    const e = sample ? entryOf(part, row, rec, sample, state) : { skip: `no sample ${row.n} of part ${part} in the sample list` };
    if (e.entry) { record.entry = e.entry; record.detail = e.detail; if (e.noQuality) record.noQuality = true; }
    else if (e.wait) out.waiting.push({ tag: row.tag, why: e.wait });
    else if (e.skip) out.skipped.push({ tag: row.tag, why: e.skip });
    (row.v203 ? out.both : out.records).push(record);
  }
  return out;
}

// ---- one part's arms ----------------------------------------------------------------------------------------------------------------------------
const scoredOf = (records) => records.filter((r) => r.entry && !r.noQuality).map((r) => ({ n: r.n, ...r.entry }));

// One row per arm of the part: counted runs, the quality against the default (holdsQuality), median minutes, mean cost and, for a checking part, the known defects found and the false Musts.
function armRows(part, def, records) {
  const p = def.parts[part];
  const dflt = p.arms.find((a) => a.default === true);
  const defEntries = scoredOf(records.filter((r) => armKey(r) === armKey(dflt)));
  return p.arms.map((a) => {
    const key = armKey(a);
    const own = records.filter((r) => armKey(r) === key);
    const quality = a.default === true ? { holds: true, why: [], common: defEntries.map((e) => e.n) } : holdsQuality(part, scoredOf(own), defEntries);
    const scored = own.filter((r) => r.entry && !r.noQuality);
    return {
      key, model: a.model, effort: a.effort, isDefault: a.default === true, conditional: a.when !== undefined, when: a.when, counted: own.length, scored: scored.length,
      holds: quality.holds, why: quality.why, common: quality.common,
      minutes: own.length ? median(own.map((r) => r.minutes)) : undefined, active: own.length ? median(own.map((r) => r.active)) : undefined,
      cost: own.length ? mean(own.map((r) => r.cost)) : undefined,
      found: CHECKING.includes(part) ? scored.reduce((t, r) => t + r.detail.found.length, 0) : undefined,
      known: CHECKING.includes(part) ? scored.reduce((t, r) => t + r.detail.known, 0) : undefined,
      falseMusts: CHECKING.includes(part) ? scored.reduce((t, r) => t + r.entry.falseMusts, 0) : undefined,
    };
  });
}

const QUALITY = (a) => (a.isDefault ? 'default' : a.holds === true ? 'holds' : a.holds === false ? 'does not hold' : `too few (${a.common.length} common)`);
const COST = (x) => (num(x) ? String(Math.round(x)) : '-');

function tableLines(rows, part) {
  const checking = CHECKING.includes(part);
  return [
    '| model | effort | samples counted | quality against the default | median wall-clock min | median active min | mean weighted cost | known defects found | false Musts |',
    '| --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |',
    ...rows.map((a) => `| ${a.model} | ${a.effort} | ${a.counted} | ${QUALITY(a)} | ${f1(a.minutes)} | ${f1(a.active)} | ${COST(a.cost)} | ${checking && a.scored ? `${a.found} of ${a.known}` : '-'} | ${checking && a.scored ? a.falseMusts : '-'} |`),
  ];
}

// The D-06 proposal of a part, from pickArm: one line starting `Proposed:` or `The default stays:`.
function pickOf(rows) {
  const arms = rows.map((a) => ({ key: a.key, isDefault: a.isDefault, conditional: a.conditional, holds: a.isDefault ? true : a.holds, minutes: a.minutes, cost: a.cost ?? Number.MAX_SAFE_INTEGER }));
  const dflt = rows.find((a) => a.isDefault);
  if (!dflt || !dflt.counted) return { pick: dflt?.key ?? '', stays: true, why: 'the default stays: no run of the default arm is counted yet, so no arm is compared' };
  const pick = pickArm(arms);
  const others = rows.filter((a) => !a.isDefault && !a.conditional && a.counted > 0);
  if (pick.stays && others.length && others.every((a) => a.holds === null)) {
    return { ...pick, why: `the default stays: no other arm has at least 4 samples in common with it (${others.map((a) => `${a.key}: ${a.common.length}`).join('; ')}), so none can be shown to hold quality` };
  }
  return pick;
}
const proposalLine = (pick) => (pick.stays ? `The default stays: ${pick.why.replace(/^the default stays: /, '')}.` : `Proposed: ${pick.pick}. ${pick.why}.`);

// The table of one part and its proposal. `records`: { tag, n, model, effort, minutes, active, usage|cost, entry } of its counted runs. Returns { arms, pick, text }.
export function partTable(part, def, records) {
  const withCost = records.map((r) => ({ ...r, cost: r.cost ?? weighted(r.usage ?? {}) * (def.prices?.[r.model] ?? 0), active: r.active ?? r.minutes }));
  const rows = armRows(part, def, withCost);
  const pick = pickOf(rows);
  const detail = rows.filter((a) => !a.isDefault && a.counted > 0).flatMap((a) => (a.holds === true ? [] : a.why.map((w) => `- ${a.key}: ${w}`)));
  const text = [...tableLines(rows, part), '', ...(detail.length ? ['Where an arm does not hold, or has too few samples:', '', ...detail, ''] : []), proposalLine(pick), ''].join('\n');
  return { arms: rows, pick, text };
}

// ---- one part's section -------------------------------------------------------------------------------------------------------------------------
function partIntro(part, def, set) {
  const p = def.parts[part];
  const mode = p.mode ? `, ${p.mode} mode` : '';
  return `Agent ${p.agent}${mode}, route ${p.route}; ${plural(p.samples?.length ?? 0, 'sample')} planned, ${plural(set.records.length, 'counted run')}.`;
}

export const partSection = (part, ctx) => {
  const { def, state, samples } = ctx;
  const set = recordsOf(state, part, def, samples);
  const t = partTable(part, def, set.records);
  return ['## ' + part, '', partIntro(part, def, set), '', t.text].join('\n');
};

const prepare = (state, ctx) => {
  const listed = ctx.samples ?? [];
  const samples = [...listed, ...(state.falseSamples ?? []).filter((x) => !listed.some((s) => s.n === x.n))];
  return { ...ctx, state, samples };
};

// The weights `weighted` gives fresh input, cache read, cache write and output, read from the function itself.
const weights = () => ['input', 'cacheRead', 'cacheWrite', 'output'].map((k) => weighted({ input: 0, cacheRead: 0, cacheWrite: 0, output: 0, [k]: 1 }));

export function r3Report(state, ctx) {
  const c = prepare(state, ctx);
  const def = c.def;
  const [wi, wr, ww, wo] = weights();
  const parts = R3_PARTS.filter((p) => Object.hasOwn(def.parts, p));
  return [
    '# Round r3 benchmark', '',
    `Suggestions only: this report changes no agent definition. Each part is one agent (the critic in two modes) measured on samples taken from this repository's merged tickets, replayed at the commit before the answer existed. The agents measured are those of accord ${c.accord ?? 'unknown'}. `
      + `Cost per run is weighted tokens (fresh input ${wi}, cache read ${wr}, cache write ${ww}, output ${wo}) times the model's price factor from ${def.pricesAt || 'no date'}. Minutes are wall-clock (first to last timestamp of the run) and active (gaps over 10 minutes left out). `
      + 'A proposed arm is the fastest arm whose quality is not worse than the default, the cheaper one between equals (D-06); this report only proposes, and each proposal is one question to the owner.', '',
    ...parts.flatMap((p) => [partSection(p, c), '']),
  ].join('\n');
}

// ---- the JSON beside the report: each counted run's reply, usage, timestamps and check -----------------------------------------------------------------
export function r3Json(state, ctx) {
  const c = prepare(state, ctx);
  const kindOf = (r) => (r.stepUp ? 'step-up' : r.followup ? 'follow-up' : r.modelJudge ? 'model-judge' : r.labelRow ? 'label' : 'arm');
  const parts = {};
  for (const part of R3_PARTS.filter((p) => Object.hasOwn(c.def.parts, p))) {
    const set = recordsOf(state, part, c.def, c.samples);
    const runs = sortBy(Object.values(state.rows ?? {}).filter((r) => r.part === part && clean(state.runs?.[r.tag])), (r) => r.tag).map((r) => {
      const rec = state.runs[r.tag];
      return {
        tag: r.tag, kind: kindOf(r), n: r.n, ticket: r.ticket, model: r.model, effort: r.effort, k: r.k, ...(r.lens ? { lens: r.lens } : {}), ...(r.of ? { of: r.of } : {}),
        id: rec.id, start: rec.start, end: rec.end, wall: rec.wall, ms: rec.ms, usage: rec.usage, reply: rec.reply, check: state.checks?.[r.tag] ?? null,
        ...(state.verdicts?.[r.tag] ? { verdicts: state.verdicts[r.tag] } : {}), ...(state.labels?.[r.tag] ? { labels: state.labels[r.tag] } : {}),
      };
    });
    const rows = armRows(part, c.def, set.records);
    parts[part] = { arms: rows.map(({ why, ...a }) => ({ ...a, why })), pick: pickOf(rows), runs };
  }
  return { round: 'r3', accord: c.accord ?? null, pricesAt: c.def.pricesAt, approved: c.def.approved ?? null, parts, falseSamples: state.falseSamples ?? [], builds: state.builds ?? {}, leftOut: state.leftOut ?? {} };
}
