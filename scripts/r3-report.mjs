// The report writer of round r3 (Phase 10.1): pure, reads no file, spawns nothing. The runner (r3-run.mjs) reads the bench state, the sample list, the signal table and git and hands them in;
// every figure of the report is computed here from them. `partTable` asks r3-score.mjs for the quality column (`holdsQuality`) and the proposal (`pickArm`), and never recomputes either.
import { R3_PARTS } from './r3-round.mjs';
import { EFFORTS, weighted } from './round.mjs';
import { findingsOf, holdsQuality, judgeItemsOf, majority, majorityLabel, median, pickArm, restsOnCounts } from './r3-score.mjs';

const CHECKING = ['verifier', 'reviewer', 'final-reviewer', 'critic-approach', 'critic-plan'];
const armKey = (a) => `${a.model} ${a.effort}`;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const num = (x) => typeof x === 'number' && Number.isFinite(x);
const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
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
    return { ...pick, why: `the default stays: no other arm has at least ${MIN_SAMPLES} samples in common with it (${others.map((a) => `${a.key}: ${a.common.length}`).join('; ')}), so none can be shown to hold quality` };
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

// ---- splits: the same arm rows recomputed on a subset of the samples ---------------------------------------------------------------------------------
const fireGroup = (r) => (r.sample?.signals == null ? 'signals not computable' : r.sample.signals.fires ? 'a signal fires' : 'none fires');
const sizeGroup = (r) => (r.sample?.signals == null ? 'size not computable' : r.sample.signals.large ? 'large' : 'small');
const sensGroup = (r) => (r.sample?.signals == null ? 'sensitivity not computable' : (r.sample.signals.sensitive ?? []).length ? 'sensitive' : 'not sensitive');

function splitLines(part, def, records, groupOf, order) {
  const names = [...new Set(records.map(groupOf))].sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
  const checking = CHECKING.includes(part);
  const lines = [
    '| group | model | effort | samples counted | quality against the default | median wall-clock min | mean weighted cost | known defects found | false Musts |',
    '| --- | --- | --- | ---: | --- | ---: | ---: | ---: | ---: |',
  ];
  for (const g of names) {
    for (const a of armRows(part, def, records.filter((r) => groupOf(r) === g)).filter((x) => x.counted > 0 && !x.conditional)) {
      lines.push(`| ${g} | ${a.model} | ${a.effort} | ${a.counted} | ${QUALITY(a)} | ${f1(a.minutes)} | ${COST(a.cost)} | ${checking && a.scored ? `${a.found} of ${a.known}` : '-'} | ${checking && a.scored ? a.falseMusts : '-'} |`);
    }
  }
  return lines;
}

// ---- D-14: the deterministic check against the judge or reviewer, and the step-up minutes ------------------------------------------------------------
const CHECK_NAME = { executor: "the task's tests", planner: 'accord gate plan', scout: 'accord scout check' };
const ONLY = { executor: 'review only', planner: 'plan check only', scout: 'score only' };
const passes = (x) => x === true || x === 1;
const checkFailed = (part, e) => (part === 'executor' ? !passes(e.tests) || e.finished === false : part === 'planner' ? !passes(e.gate) : !passes(e.scout?.check));

// What holdsQuality finds wrong with one arm's entry against the default's on the same sample (its rules need 4 common samples, so the one sample is repeated; the repeats give the same lines).
function brokenOn(part, a, d) {
  const four = [1, 2, 3, 4];
  const r = holdsQuality(part, four.map((n) => ({ ...a, n })), four.map((n) => ({ ...d, n })));
  return [...new Set(r.why.map((w) => w.replace(/^sample \d+: /, '')))];
}

// rows: [{ n, lowMinutes, upMinutes, checkFailed }]. The ladder starts at the lower arm and runs the upper arm only where the lower one's check failed.
export function stepUpMinutes(rows) {
  const total = (f) => rows.reduce((t, r) => t + f(r), 0);
  const per = rows.map((r) => r.lowMinutes + (r.checkFailed ? r.upMinutes : 0));
  return {
    samples: rows.length, steppedUp: rows.filter((r) => r.checkFailed).length,
    ladderTotal: total((r) => r.lowMinutes + (r.checkFailed ? r.upMinutes : 0)), lowTotal: total((r) => r.lowMinutes), upTotal: total((r) => r.upMinutes),
    ladderMedian: per.length ? median(per) : undefined, lowMedian: rows.length ? median(rows.map((r) => r.lowMinutes)) : undefined, upMedian: rows.length ? median(rows.map((r) => r.upMinutes)) : undefined,
  };
}

// The ladders of a part: from each arm below the default up to the default (planner, executor); for the scout the arms in the definition's order (the rungs of Phase 9).
function ladderPairs(part, def) {
  const arms = def.parts[part].arms;
  if (part === 'scout') return arms.slice(0, -1).map((a, i) => [a, arms[i + 1]]);
  const dflt = arms.find((a) => a.default === true);
  return arms.filter((a) => a.default !== true && a.when === undefined).map((a) => [a, dflt]);
}

function checkSection(part, def, records) {
  const dflt = def.parts[part].arms.find((a) => a.default === true);
  const at = (arm, n) => records.find((r) => armKey(r) === armKey(arm) && r.n === n && r.entry);
  const out = [`### Arms that did not hold quality: the check or a judge (D-14)`, '', `The deterministic check is ${CHECK_NAME[part]}.`, ''];
  const rows = [];
  for (const arm of def.parts[part].arms.filter((a) => a.default !== true && a.when === undefined)) {
    for (const r of sortBy(records.filter((x) => armKey(x) === armKey(arm) && x.entry), (x) => x.n)) {
      const d = at(dflt, r.n);
      if (!d) continue;
      const why = brokenOn(part, r.entry, d.entry);
      if (!why.length) continue;
      const caught = checkFailed(part, r.entry);
      rows.push(`| ${r.n} | ${armKey(arm)} | ${cell(why.join('; '))} | check caught: ${caught ? 'yes' : `no (${ONLY[part]})`}, default held: ${checkFailed(part, d.entry) ? 'no' : 'yes'} |`);
    }
  }
  out.push(...(rows.length ? ['| sample | arm | why it does not hold | result |', '| --- | --- | --- | --- |', ...rows] : ['None: no counted run of another arm broke a quality rule against the default.']), '');
  out.push('### Start at the lower arm, step up on a failed check (D-14)', '');
  const ladder = [];
  for (const [low, up] of ladderPairs(part, def)) {
    const rs = [];
    let lost = 0;
    for (const l of sortBy(records.filter((x) => armKey(x) === armKey(low) && x.entry), (x) => x.n)) {
      const failed = checkFailed(part, l.entry);
      const u = at(up, l.n);
      if (failed && !u) continue;
      rs.push({ n: l.n, lowMinutes: l.minutes, upMinutes: u ? u.minutes : 0, checkFailed: failed });
      const d = at(dflt, l.n);
      if (d && !failed && brokenOn(part, l.entry, d.entry).length) lost += 1;
    }
    if (!rs.length) continue;
    const s = stepUpMinutes(rs);
    ladder.push(`| ${armKey(low)} | ${armKey(up)} | ${s.samples} | ${s.steppedUp} | ${f1(s.ladderTotal)} | ${f1(s.lowTotal)} | ${f1(s.upTotal)} | ${lost} |`);
  }
  out.push(...(ladder.length
    ? ['Minutes are wall-clock, summed over the samples both arms counted; the step-up arm runs only on a sample where the start arm failed its check.', '',
      '| start at | step up to | samples | stepped up | ladder minutes | start arm alone | step-up arm alone | quality lost, no failed check |', '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |', ...ladder]
    : ['No ladder can be computed yet: no two arms have counted, scored runs on the same samples.']), '');
  return out;
}

// ---- D-15 and D-20: the arm above, run only where the arm below failed ------------------------------------------------------------------------------
function conditionalSection(part, def, records) {
  const arms = def.parts[part].arms;
  const cond = arms.find((a) => a.when !== undefined);
  if (!cond) return [];
  const below = arms.find((a) => armKey(a) === cond.when);
  const at = (arm, n) => records.find((r) => armKey(r) === armKey(arm) && r.n === n && r.entry);
  const dflt = arms.find((a) => a.default === true);
  const failedOn = (r) => {
    const d = at(dflt, r.n);
    return checkFailed(part, r.entry) || (part === 'scout' && d && brokenOn(part, r.entry, d.entry).length > 0);
  };
  const failed = sortBy(records.filter((r) => armKey(r) === armKey(below) && r.entry && failedOn(r)), (r) => r.n);
  const out = [`### ${armKey(cond)} beside ${armKey(below)} (${part === 'executor' ? 'D-15' : 'D-20'})`, ''];
  if (part === 'executor') {
    out.push(`The ${cond.model} arm starts from the task's start commit: the replay is cut where the default arm's was, so both read the same input, and not from the failed attempt's commits (D-19 Ruling).`, '');
  }
  if (!failed.length) {
    out.push(part === 'executor'
      ? `No sample failed at the default arm, so this round cannot tell whether ${cond.model} brings more.`
      : `No sample failed at ${armKey(below)}, so ${armKey(cond)} did not run.`, '');
    return out;
  }
  const mark = (r) => (r.entry.finished === false ? 'did not finish' : passes(r.entry.tests) ? 'pass' : 'fail');
  const rev = (r, k) => (r.detail?.review ? r.detail.review[k] : '-');
  const head = part === 'executor'
    ? ['| sample | arm | tests | review Must | review Should | wall-clock min | weighted cost |', '| --- | --- | --- | ---: | ---: | ---: | ---: |']
    : ['| sample | arm | scout check | contradicted Absent rows | wiring recall | wall-clock min | weighted cost |', '| --- | --- | ---: | ---: | ---: | ---: | ---: |'];
  const line = (r, label) => (part === 'executor'
    ? `| ${r.n} | ${label} | ${mark(r)} | ${rev(r, 'must')} | ${rev(r, 'should')} | ${f1(r.minutes)} | ${COST(r.cost)} |`
    : `| ${r.n} | ${label} | ${r.entry.scout.check} | ${r.entry.scout.measures?.falseClaims ?? '-'} | ${r.entry.scout.measures?.recall ?? '-'} | ${f1(r.minutes)} | ${COST(r.cost)} |`);
  out.push(...head);
  for (const r of failed) {
    out.push(line(r, `${armKey(below)}${below.default === true ? ' (default)' : ''}`));
    const c = at(cond, r.n);
    out.push(c ? line(c, armKey(cond)) : `| ${r.n} | ${armKey(cond)} | not collected | - | - | - | - |`);
  }
  out.push('');
  return out;
}

// ---- D-16: findings with no `rests on:` line ---------------------------------------------------------------------------------------------------------
function restsOnSection(part, def, records) {
  const arms = def.parts[part].arms.filter((a) => a.when === undefined);
  const out = ['### Findings with no `rests on:` line (D-16)', ''];
  const perArm = [];
  const found = [];
  for (const a of arms) {
    const own = records.filter((r) => armKey(r) === armKey(a) && r.entry && r.detail);
    if (!own.length) continue;
    const c = restsOnCounts(own.flatMap((r) => r.detail.findings));
    perArm.push(`- ${armKey(a)}: Musts with no rests on: ${c.mustNoRestsOn} of ${c.must}, Shoulds with no rests on: ${c.shouldNoRestsOn} of ${c.should}`);
    for (const r of sortBy(own, (x) => x.n)) {
      for (const id of r.detail.found) {
        const f = r.detail.findings.find((x) => x.n === r.detail.by[id]);
        if (f && !f.restsOn) found.push(`- ${armKey(a)}, sample ${r.n}: ${id}`);
      }
    }
  }
  out.push(...(perArm.length ? perArm : ['No counted, scored run yet.']), '', 'Known defects found with no `rests on:` line (a real defect the rule of Phase 10 D-10 would have deferred):', '', ...(found.length ? found : ['None.']), '');
  return out;
}

// ---- D-17: the judge ----------------------------------------------------------------------------------------------------------------------------------
// records: [{ n, truth: 'real' | 'false', verdict, minutes }] of one arm; fixMinutes: { <n>: minutes } of the real samples. Without the judge every finding is fixed; with it every finding is judged and only the ones
// not answered `does not hold` are fixed. A false finding is given the median fix time of the real ones, since no record holds one. The minutes are commit-time differences, not agent minutes.
export function loopArithmetic(records, fixMinutes) {
  const known = Object.values(fixMinutes ?? {}).filter(num);
  if (!known.length) return { measurable: false, findings: records.length, reason: 'no fix time is available' };
  const typical = median(known);
  const fix = (r) => (r.truth === 'real' && num(fixMinutes[r.n]) ? fixMinutes[r.n] : typical);
  const dropped = records.filter((r) => r.verdict === 'does not hold');
  const withoutJudge = records.reduce((t, r) => t + fix(r), 0);
  const judgeMinutes = records.reduce((t, r) => t + (r.minutes ?? 0), 0);
  const withJudge = judgeMinutes + records.filter((r) => r.verdict !== 'does not hold').reduce((t, r) => t + fix(r), 0);
  return {
    measurable: true, findings: records.length, dropped: dropped.length, droppedReal: dropped.filter((r) => r.truth === 'real').length, droppedFalse: dropped.filter((r) => r.truth !== 'real').length,
    judgeMinutes, typical, withoutJudge, withJudge, difference: withoutJudge - withJudge,
  };
}

const FALSE_MIN = 4;
function judgeSection(def, records, ctx) {
  const arms = def.parts.judge.arms.filter((a) => a.when === undefined);
  const dflt = arms.find((a) => a.default === true);
  const own = (a) => records.filter((r) => armKey(r) === armKey(a) && r.detail);
  const tally = (rs) => ({ real: rs.filter((r) => r.detail.truth === 'real' && r.detail.verdict === 'does not hold').length, falseDropped: rs.filter((r) => r.detail.truth === 'false' && r.detail.verdict === 'does not hold').length, unclear: rs.filter((r) => r.detail.verdict === 'unclear').length });
  const out = ['### The judge: real findings dropped, false findings dropped (D-17)', '',
    '| model | effort | real findings answered does not hold (the cost) | false findings answered does not hold (the benefit) | unclear answers | median wall-clock min per finding | mean weighted cost per finding | findings answered |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |'];
  for (const a of arms) {
    const rs = own(a);
    if (!rs.length) continue;
    const t = tally(rs);
    out.push(`| ${a.model} | ${a.effort} | ${t.real} | ${t.falseDropped} | ${t.unclear} | ${f1(median(rs.map((r) => r.minutes)))} | ${COST(mean(rs.map((r) => r.cost)))} | ${rs.length} |`);
  }
  out.push('');
  const falseCount = new Set(records.filter((r) => r.detail?.truth === 'false').map((r) => r.n)).size;
  out.push(falseCount < FALSE_MIN
    ? `The judge's benefit could not be measured: ${falseCount} false findings (fewer than ${FALSE_MIN}).`
    : `The judge's benefit is measured on ${falseCount} false findings: the false-finding column counts the ones each arm answered does not hold.`, '');
  // Split by the kind of the item as the default arm named it.
  const kindOf = new Map(own(dflt).map((r) => [r.n, r.detail.kind]));
  const kinds = [...new Set([...kindOf.values()])].sort();
  out.push('Split by the kind of the item as the default arm named it (D-17 Ruling): a kind is a label the default arm\'s answer carries, not a difficulty a model guesses.', '');
  if (kinds.length) {
    out.push('| kind | arm | findings | real findings answered does not hold | false findings answered does not hold | unclear answers |', '| --- | --- | ---: | ---: | ---: | ---: |');
    for (const k of kinds) {
      for (const a of arms) {
        const rs = own(a).filter((r) => kindOf.get(r.n) === k);
        if (!rs.length) continue;
        const t = tally(rs);
        out.push(`| ${k} | ${armKey(a)} | ${rs.length} | ${t.real} | ${t.falseDropped} | ${t.unclear} |`);
      }
    }
  } else out.push('No answer of the default arm is counted yet.');
  out.push('');
  // The review loop's minutes with and without the judge, as arithmetic.
  out.push("The review loop's minutes with and without the judge, as arithmetic and not a replay (D-17 Ruling): these are commit-time differences, not agent minutes, taken from git: the fix commit's time minus the time of the commit that recorded the finding. A false finding is given the median fix time of the real ones, as no record holds one; so is a real finding whose fix commit is not later than the commit that recorded it (the record was written after the fix), which has no fix time of its own.", '');
  const loops = arms.map((a) => ({ a, l: loopArithmetic(own(a).map((r) => ({ n: r.n, truth: r.detail.truth, verdict: r.detail.verdict, minutes: r.minutes })), ctx.fixMinutes) })).filter((x) => x.l.findings > 0);
  if (loops.some((x) => x.l.measurable)) {
    out.push('| model | effort | findings | dropped | minutes without the judge | minutes with the judge | difference |', '| --- | --- | ---: | ---: | ---: | ---: | ---: |');
    for (const { a, l } of loops) if (l.measurable) out.push(`| ${a.model} | ${a.effort} | ${l.findings} | ${l.dropped} | ${f1(l.withoutJudge)} | ${f1(l.withJudge)} | ${f1(l.difference)} |`);
  } else out.push('The loop arithmetic could not be computed: no fix time is available.');
  out.push('');
  return out;
}

// ---- D-18: the reviewer by lens and by kind of ticket, and V2-03 ---------------------------------------------------------------------------------
const LENS_ORDER = ['intent', 'quality', 'security', 'integration', 'both', 'edge', 'ui'];
// The least number of common samples holdsQuality asks for, read from its own answer for an empty comparison so the report never restates it.
const MIN_SAMPLES = Number(/at least (\d+)/.exec(holdsQuality('scout', [], []).why[0])?.[1]);
const lowest = (def, rows) => [...rows].sort((a, b) => (def.prices?.[a.model] ?? 0) - (def.prices?.[b.model] ?? 0) || EFFORTS.indexOf(a.effort) - EFFORTS.indexOf(b.effort))[0];

function lensSection(def, records) {
  const out = ['### Split by lens (D-18)', '',
    `A lens is read \`by record\` when the review record names it and \`by text\` when it was assigned from the finding's text (D-18 Ruling). The lowest arm that holds quality is named only where the lens has at least ${MIN_SAMPLES} samples in common.`, '',
    '| lens | samples | by record | by text | lowest arm that holds quality |', '| --- | ---: | ---: | ---: | --- |'];
  const lenses = [...new Set(records.map((r) => r.sample?.lens).filter(Boolean))].sort((a, b) => (LENS_ORDER.indexOf(a) + 1 || 99) - (LENS_ORDER.indexOf(b) + 1 || 99));
  for (const lens of lenses) {
    const sub = records.filter((r) => r.sample?.lens === lens);
    const ns = [...new Set(sub.map((r) => r.n))];
    const by = (k) => ns.filter((n) => sub.find((r) => r.n === n).sample.lensBy === k).length;
    const rows = armRows('reviewer', def, sub).filter((a) => !a.isDefault && !a.conditional && a.counted > 0);
    const holding = rows.filter((a) => a.holds === true);
    const verdict = holding.length ? armKey(lowest(def, holding)) : rows.length && rows.every((a) => a.holds === null) ? `too few samples (${ns.length}, at least ${MIN_SAMPLES} needed)` : 'none holds below the default';
    out.push(`| ${lens} | ${ns.length} | ${by('record')} | ${by('text')} | ${verdict} |`);
  }
  out.push('');
  return out;
}

function v203Section(def, records, both) {
  const out = ['### Lens both against lens intent (V2-03)', ''];
  if (!both.length) {
    out.push(def.approved?.v203 === true ? 'V2-03 stays open: the runs are not collected yet.' : 'V2-03 stays open: the owner did not take the runs.', '');
    return out;
  }
  const dflt = def.parts.reviewer.arms.find((a) => a.default === true);
  out.push('The same intent samples, the default arm once under its own lens (intent) and once under lens both:', '', '| sample | known defects | found under intent | found under both |', '| --- | ---: | ---: | ---: |');
  const pairs = [];
  for (const b of sortBy(both, (r) => r.n)) {
    const i = records.find((r) => armKey(r) === armKey(dflt) && r.n === b.n && r.entry);
    out.push(`| ${b.n} | ${b.detail?.known ?? '-'} | ${i ? i.detail.found.length : '-'} | ${b.detail ? b.detail.found.length : '-'} |`);
    if (i && b.detail) pairs.push({ intent: i.detail.found.length, both: b.detail.found.length });
  }
  out.push('', v203Verdict(pairs), '');
  return out;
}

// V2-03 in one sentence: open when both lenses found the same count on every compared sample or fewer than MIN_SAMPLES samples were compared (10.1-23), else the lens that found more.
function v203Verdict(pairs) {
  const sum = (k) => pairs.reduce((t, p) => t + p[k], 0);
  const n = pairs.length, m = sum('intent'), k = sum('both');
  if (!n) return 'The question stays open: no sample has a scored run under both lenses yet.';
  if (n < MIN_SAMPLES || pairs.every((p) => p.intent === p.both)) return `The question stays open: ${plural(n, 'sample')}, ${m} found under intent and ${k} found under both; too few to show a difference.`;
  if (k > m) return `Lens both found more known defects than lens intent: ${k} against ${m} on ${n} samples.`;
  if (m > k) return `Lens intent found more known defects than lens both: ${m} against ${k} on ${n} samples.`;
  return `The two lenses found the same number of known defects (${m} and ${k}) on ${n} samples, on different samples.`;
}

export const partSection = (part, ctx) => {
  const { def, state, samples } = ctx;
  const p = def.parts[part];
  const set = recordsOf(state, part, def, samples);
  const t = partTable(part, def, set.records);
  const out = ['## ' + part, '', partIntro(part, def, set), ''];
  if (p.short) out.push(`This part has ${plural(p.short.count, 'sample')} where ${p.short.wanted} were wanted: ${p.short.reason}.`, '');
  out.push(t.text);
  // A part with fewer samples than wanted lists each sample's row per arm, so nothing is hidden in the arm medians.
  if (p.short) {
    out.push(`### The ${plural(p.short.count, 'sample')} of this part`, '', '| sample | ticket | criterion | arm | known defects found | wall-clock min |', '| ---: | --- | --- | --- | ---: | ---: |',
      ...set.records.map((r) => `| ${r.n} | ${r.ticket ?? '-'} | ${r.sample?.criterion ?? '-'} | ${armKey(r)} | ${r.detail ? `${r.detail.found.length} of ${r.detail.known}` : '-'} | ${f1(r.minutes)} |`), '');
  }
  if (part === 'scout') out.push(`The arms follow the rungs of Phase 9: ${p.arms.map(armKey).join(', then ')}; the last runs only where the one before it failed (09-CONTEXT D-01, 10.1 D-20).`, '');
  out.push('### Split by whether a signal fires (D-12)', '', ...splitLines(part, def, set.records, fireGroup, ['a signal fires', 'none fires', 'signals not computable']), '');
  if (part === 'reviewer' || part === 'judge') {
    out.push(`### Split by the size of the ticket (D-18)`, '', ...splitLines(part, def, set.records, sizeGroup, ['small', 'large']), '');
    out.push(`### Split by whether the ticket touches a sensitive path (D-18)`, '', ...splitLines(part, def, set.records, sensGroup, ['sensitive', 'not sensitive']), '');
  }
  if (CHECKING.includes(part) && part !== 'verifier') out.push(...restsOnSection(part, def, set.records));
  if (['scout', 'planner', 'executor'].includes(part)) out.push(...checkSection(part, def, set.records), ...conditionalSection(part, def, set.records));
  if (part === 'judge') out.push(...judgeSection(def, set.records, ctx));
  if (part === 'reviewer') {
    out.push(...lensSection(def, set.records), ...v203Section(def, set.records, set.both));
    const edge = samples.some((s) => s.part === 'reviewer' && (p.samples ?? []).includes(s.n) && s.lens === 'edge');
    out.push('The `ui` lens and the team lenses were not measured: this repository holds no review record under them, and measuring them needs a repository with UI work. No made-up UI defect was seeded (D-22).');
    if (!edge) out.push('The `edge` lens was not measured: no edge sample is in the list.');
    out.push('');
  }
  const open = [...set.waiting.map((w) => `- ${w.tag}: counted for time and cost, not scored yet: ${w.why}`), ...set.skipped.map((w) => `- ${w.tag}: counted for time and cost, not scored: ${w.why}`)];
  if (open.length) out.push('### Counted runs not scored', '', ...open, '');
  return out.join('\n');
};

const prepare = (state, ctx) => {
  const listed = ctx.samples ?? [];
  const samples = [...listed, ...(state.falseSamples ?? []).filter((x) => !listed.some((s) => s.n === x.n))];
  return { ...ctx, state, samples };
};

// The weights `weighted` gives fresh input, cache read, cache write and output, read from the function itself.
const weights = () => ['input', 'cacheRead', 'cacheWrite', 'output'].map((k) => weighted({ input: 0, cacheRead: 0, cacheWrite: 0, output: 0, [k]: 1 }));

// ---- the sections after the parts ---------------------------------------------------------------------------------------------------------------------
// The pairs the runner hands in (the bench root, the checkout, the home folder, in that order), then any Windows user folder in any slash form or short-name form (`C:/Users/NAME~1`, `C:\Users\x`,
// `/c/Users/x`, `/mnt/c/Users/x`), which is <home> all the same: no home folder reaches a committed file whatever the runner passed (10.1-23, WR-04).
const HOME = /(?<![A-Za-z0-9_])(?:[A-Za-z]:[\\/]+|\/(?:mnt\/)?[A-Za-z]\/)Users[\\/]+(?:<[^>\r\n]*>|[^\\/\s'"`<>|,;)\]]+)/gi;
// An email address is <email> in every output (a replay quotes git authors and commit emails).
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const redactor = (pairs) => {
  const rules = (pairs ?? []).filter(([from]) => typeof from === 'string' && from !== '').map(([from, to]) => {
    const slashed = from.replace(/\\/g, '/');
    // The path also as git-bash (`/c/...`) and WSL (`/mnt/c/...`) write a drive path.
    const drive = /^([A-Za-z]):\/(.*)$/.exec(slashed);
    const forms = [slashed, slashed.replace(/\//g, '\\'), ...(drive ? [`/${drive[1].toLowerCase()}/${drive[2]}`, `/mnt/${drive[1].toLowerCase()}/${drive[2]}`] : [])];
    const text = [...new Set(forms)].map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    return [new RegExp(text, 'gi'), to];
  });
  return (s) => rules.reduce((t, [re, to]) => t.replace(re, to), String(s)).replace(HOME, '<home>').replace(EMAIL, '<email>');
};
// Every string of a value, keys included.
const redactDeep = (v, redact) => (typeof v === 'string' ? redact(v) : Array.isArray(v) ? v.map((x) => redactDeep(x, redact)) : isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [redact(k), redactDeep(x, redact)])) : v);

// Why a saved run does not count (the runner's `whyNot`).
const whyNot = (rec) => [
  ...(rec.loaded ? [`loaded: ${f1((rec.wall ?? 0) / 60000)} min wall-clock against ${f1((rec.ms ?? 0) / 60000)} min active`] : []),
  ...((rec.contaminated ?? []).length ? [`contaminated: ${rec.contaminated.join('; ')}`] : []),
  ...(rec.refused ? ['refused: the reply is not in the one answer form the brief asked for'] : []),
];

function controlsSection(ctx) {
  return ['## Replay controls', '', ...(ctx.controls
    ? ['Every replay was made by `prepareReplay` under these controls (from docs/benchmark/round-r3-replay.md):', '', ctx.controls.trim()]
    : ['The replay controls are recorded in docs/benchmark/round-r3-replay.md.']), ''];
}

const SIGNAL_NAMES = (s) => [
  ...((s.sensitive ?? []).length ? [`sensitive (${[...new Set(s.sensitive.map((x) => x.area))].join(', ')})`] : []),
  ...(s.large ? ['large'] : []), ...(s.epic ? ['epic'] : []), ...(s.risk ?? []).map((k) => `risk:${k}`),
];
const yes = (b) => (b ? 'yes' : 'no');

function signalsSection(ctx) {
  const out = ['## Signals (D-12, D-13)', ''];
  const sig = ctx.signals;
  if (!isObj(sig) || !Array.isArray(sig.tickets)) return [...out, 'The signal table is missing.', ''];
  out.push("Every sample is tagged, with no model call, from the records of its ticket (D-12): a `sensitive:` path among the ticket's files, the scout's count of code areas and the large threshold, an epic, and the `risk:<kind>` marks of its plan. "
    + `The table was computed at commit ${sig.computedAt ?? 'unknown'}; a signal that fires is a reason a rule of the recorded direction would keep a critic.`, '',
  '| ticket | signals that fire | code areas | round-1 Musts | plan critic found a Must | small |', '| --- | --- | ---: | ---: | --- | --- |');
  for (const t of sig.tickets) {
    const s = t.signals ?? {};
    out.push(`| ${t.ticket} | ${SIGNAL_NAMES(s).join('; ') || 'none'} | ${(s.areas ?? []).length} | ${t.roundOneMusts ?? 0} | ${yes((t.roundOneMusts ?? 0) > 0)} | ${yes(t.small)} |`);
  }
  const tot = sig.totals;
  if (isObj(tot) && tot.tickets !== undefined) out.push('', `${tot.tickets} tickets, ${tot.musts} Musts (${tot.roundOneMusts} in round 1), ${tot.small} small, ${tot.firing} with a signal firing, ${tot.firingWithoutRisk} with a signal firing other than a risk mark.`);
  out.push('', 'Signals that cannot be computed from the records:', '', ...((sig.notComputable ?? []).length ? sig.notComputable.map((x) => `- ${x.signal}: ${x.why}`) : ['None.']));
  if (sig.epicNote) out.push(`- epic: ${sig.epicNote}`);
  if ((sig.proxies ?? []).length) out.push('', 'Computed through a proxy:', '', ...sig.proxies.map((x) => `- ${x.signal}: ${x.proxy}`));
  out.push('');
  return out;
}

// ---- D-09: leaving the plan critic out -----------------------------------------------------------------------------------------------------------
// The outcome of one critic Must from its three compare verdicts: found with a record finding is caught later, found with none is absent from the final diff, not found reached the end.
function outcomeOf(verdicts) {
  const m = majority(verdicts ?? []);
  if (!m) return { kind: 'pending', text: 'not judged yet' };
  const hit = (verdicts ?? []).find((v) => v && v.verdict === 'found' && (m.finding === null || v.finding === m.finding));
  if (m.verdict === 'found' && m.finding !== null) return { kind: 'caught', text: `caught at ${cell(hit?.evidence ?? 'a record')}` };
  if (m.verdict === 'found') return { kind: 'absent', text: 'absent from the final diff' };
  return { kind: 'end', text: 'reached the end' };
}

function buildsSection(def, state, criticRecords) {
  const out = ['## Leaving the plan critic out (D-09)', ''];
  const builds = Array.isArray(def.builds) ? def.builds : [];
  const ran = builds.some((b) => state.builds?.[b.ticket]?.runs?.length || state.builds?.[b.ticket]?.compare);
  out.push("Each ticket below was built from its round-1 plan as first drafted, with no plan critic, and the build's review and verification records were compared with the Musts the plan critic had reported (D-09). A ticket with no signal firing was taken first (D-13). "
    + 'The approach critic was not left out (D-23, see Not measured).', '');
  if (!builds.length) return [...out, 'The definition names no build ticket.', ''];
  if (!ran) out.push('The builds have not run.', '');
  for (const b of builds) {
    const sg = b.signals ?? {};
    out.push(`### ${b.ticket}`, '',
      `- Signals: sensitive paths ${(sg.sensitive ?? []).length ? sg.sensitive.map((x) => x.path).join(', ') : 'none'}; code areas ${(sg.areas ?? []).length}; large ${yes(sg.large)}; epic ${yes(sg.epic)}; risk marks ${(sg.risk ?? []).length ? sg.risk.join(', ') : 'none'}; a signal fires: ${yes(b.fires)} (without the risk marks: ${yes(b.firesWithoutRisk)}).`,
      `- Round-1 plan: ${plural(b.tasks ?? 0, 'task')}, ${plural(b.roundOneMusts ?? 0, 'Must')} reported by the plan critic.`);
    const critic = criticRecords.find((r) => r.n === b.critic && !r.conditional);
    if (critic) out.push(`- The plan critic's own run on this ticket's round-1 plan took ${f1(critic.minutes)} wall-clock minutes and ${f1(critic.active)} active minutes (critic-plan sample ${b.critic}, ${armKey(critic)}).`);
    else out.push(`- The plan critic's own run on this ticket's round-1 plan (critic-plan sample ${b.critic}) is not counted yet.`);
    out.push('');
    const rec = state.builds?.[b.ticket];
    const cmp = rec?.compare;
    if (!rec) { out.push('Not run yet.', ''); continue; }
    const results = [];
    if (cmp?.musts?.length) {
      out.push('| Must | critic Must | outcome |', '| ---: | --- | --- |');
      for (const m of cmp.musts) {
        const o = outcomeOf(cmp.verdicts?.[`m${m.i}`]);
        results.push(o.kind);
        out.push(`| ${m.i} | ${cell(String(m.text).slice(0, 120))} | ${o.text} |`);
      }
      out.push('');
    } else out.push('No critic Must is compared yet.', '');
    const open = Array.isArray(rec.openMusts) ? rec.openMusts : null;
    // A defect the verifier or the owner's checks found open at the end that is no review.md Must (10.1-23, ac-13): it counts as a new defect open at the end.
    const extra = (Array.isArray(rec.openAtEnd) ? rec.openAtEnd : []).filter((x) => typeof x === 'string' && x.trim() !== '');
    const openCount = (open?.length ?? 0) + extra.length;
    out.push(open === null && !extra.length ? 'New Musts open at the end: not recorded yet.' : openCount ? `New Musts open at the end: ${openCount}${extra.length ? ` (${extra.length} found by the verifier or the owner's checks, not in review.md)` : ''}` : 'New Musts open at the end: none.');
    for (const o of open ?? []) out.push(`- ${o.record}:${o.line}: ${cell(o.text)}`);
    for (const x of extra) out.push(`- found outside review.md: ${cell(x)}`);
    out.push('');
    const caveats = (Array.isArray(rec.caveats) ? rec.caveats : []).filter((x) => typeof x === 'string' && x.trim() !== '');
    if (caveats.length) out.push('Caveats:', '', ...caveats.map((x) => `- ${x}`), '');
    const stages = Object.entries(rec.minutes ?? {}).filter(([, m]) => m.runs > 0 || m.wall > 0);
    if (stages.length) {
      const sum = (k) => stages.reduce((t, [, m]) => t + (m[k] ?? 0), 0);
      out.push('Minutes by stage (wall-clock is summed over the runs of a stage, so parallel runs add):', '', '| stage | runs | wall-clock min | active min |', '| --- | ---: | ---: | ---: |',
        ...stages.map(([k, m]) => `| ${k} | ${m.runs} | ${f1(m.wall)} | ${f1(m.active)} |`), `| all stages | ${sum('runs')} | ${f1(sum('wall'))} | ${f1(sum('active'))} |`, '');
    }
    // The critic's own minutes against what the build spent in review, fix and final review: no build with the critic was run, so no total is compared.
    const critic0 = criticRecords.find((r) => r.n === b.critic && !r.conditional);
    const spent = ['review', 'fix', 'final'].reduce((t, k) => t + (rec.minutes?.[k]?.wall ?? 0), 0);
    if (critic0 && stages.length) out.push(`Leaving the critic out saved the critic's ${f1(critic0.minutes)} min; the build spent ${f1(spent)} min in review, fix and final review. The net change in total time is not measured: no build with the critic was run to compare against.`, '');
    const bad = results.filter((k) => k === 'end').length;
    const pending = results.filter((k) => k === 'pending').length + (results.length === 0 ? 1 : 0) + (open === null && !extra.length ? 1 : 0);
    const defn = "D-11's definition (every critic Must caught later or absent; no new Must open at the end)";
    const why = [bad > 0 ? `${plural(bad, 'critic Must', 'critic Musts')} reached the end` : '', openCount > 0 ? `${plural(openCount, 'new Must', 'new Musts')} open at the end` : ''].filter(Boolean).join('; ');
    const clauses = [...(bad > 0 ? ['first'] : []), ...(openCount > 0 ? ['second'] : [])];
    if (clauses.length) out.push(`Result: quality does not hold by the ${clauses.join(' and ')} clause${clauses.length > 1 ? 's' : ''} of ${defn}: ${why}.`, '');
    else if (pending > 0) out.push(`Result: not decided yet by ${defn}: some verdicts or the open Musts are not collected.`, '');
    else out.push(`Result: quality holds by ${defn}.`, '');
  }
  return out;
}

// ---- what was not measured ------------------------------------------------------------------------------------------------------------------------
function notMeasuredSection(samples) {
  const given = [...new Set(samples.filter((s) => s.part === 'critic-approach' && (s.known ?? []).some((k) => k.truth === 'given')).map((s) => s.ticket))];
  return ['## Not measured', '',
    '- The debugger and the researcher were not measured: git holds too few records of either to make samples (D-03). The auditor was removed in Phase 08.6.',
    '- The arm proposed for the `critic` route was measured in approach and plan mode only; the same `models.critic` key also drives `diff` and `split`, which were not benchmarked: `diff` runs only after a plan fix and `split` has almost no records (D-21).',
    '- The `ui` lens and the team lenses were not measured: this repository holds no review record under them, and measuring them needs a repository with UI work. No made-up UI defect was seeded (D-22).',
    `- The approach-critic-out build and the both-critics-out build were dropped (D-23): git keeps, for most tickets, only the Approach after critique, and the tickets that hold a first draft and an approach-critic Must${given.length ? ` (${given.join(', ')})` : ''} are not small, so the small tickets D-11 asks for do not exist. `
      + 'The question of leaving the approach critic out rests on the critic-approach arm results and the plan-critic-out builds above (D-10).', ''];
}

function handcheckSection(handcheck) {
  const out = ['## Hand-checked judgements', ''];
  if (!Array.isArray(handcheck) || !handcheck.length) return [...out, 'Not yet recorded.', ''];
  const agrees = (h) => h.agree === true || h.agree === 'agree';
  out.push("A sample of the model judge's majorities, labels and build comparisons was read by hand against the reply and the known defect:", '',
    '| result | kind | judge majority | hand reading | agreement | note |', '| --- | --- | --- | --- | --- | --- |',
    ...handcheck.map((h) => `| ${cell(h.tag)} | ${cell(h.kind)} | ${cell(h.majority)} | ${cell(h.hand)} | ${agrees(h) ? 'agree' : 'disagree'} | ${cell(h.note)} |`), '',
    `Agreement: ${handcheck.filter(agrees).length} of ${handcheck.length}.`, '');
  return out;
}

function answersSection(answers) {
  const out = ["## Owner's answers", ''];
  if (!Array.isArray(answers) || !answers.length) return [...out, 'Not yet recorded.', ''];
  return [...out, ...answers.map((a) => `- ${a.part}, ${a.kind}, ${a.proposal}: ${a.answer}. ${a.question} ${a.words ?? ''}`.trimEnd()), ''];
}

// ---- runs not counted, superseded runs, measurement notes ------------------------------------------------------------------------------------------
function notCountedSection(state, redact) {
  const out = ['## Runs not counted', '', 'Samples left out of a part, rows whose saved run does not count, rows with no run, and the reasons the runner printed when it matched the runs of each row.', ''];
  const lines = [];
  for (const [part, left] of Object.entries(state.leftOut ?? {})) for (const [n, why] of Object.entries(left ?? {})) lines.push(`- ${part} ${n}: ${why}`);
  for (const row of sortBy(Object.values(state.rows ?? {}), (r) => r.tag)) {
    const rec = state.runs?.[row.tag];
    if (clean(rec)) continue;
    lines.push(rec ? `- ${row.tag}: run ${rec.id} is not counted (${whyNot(rec).join('; ')})` : `- ${row.tag}: no counted run`);
  }
  for (const notes of Object.values(state.collectNotes ?? {})) for (const l of notes ?? []) if (!/: run \S+ is not counted \(/.test(l)) lines.push(`- ${String(l).trim()}`);
  out.push(...(lines.length ? lines.map(redact) : ['None.']), '');
  return out;
}

function supersededSection(state, redact) {
  const out = ['## Superseded runs', '', 'Runs of a row that were loaded, contaminated or refused and were replaced by a later run of the same row; none of them counts.', ''];
  const lines = [];
  for (const tag of Object.keys(state.runs ?? {}).sort()) {
    const rec = state.runs[tag];
    for (const old of rec?.superseded ?? []) lines.push(`- ${tag}: run ${old.id} is superseded by run ${rec.id} (${whyNot(old).join('; ') || 'not counted'})`);
  }
  out.push(...(lines.length ? lines.map(redact) : ['None.']), '');
  return out;
}

function measurementNotes(def, state, parts, sets, ctx, redact) {
  const out = ['## Measurement notes', '',
    '- Wall-clock minutes are the first to the last timestamp of a run, and active minutes leave the idle gaps out. A run on a loaded machine (wall-clock far above active) is re-run and never adjusted.',
    '- A model judge decides whether a known defect was found, three runs per result, the majority wins; a result with fewer than three parsed verdicts is not scored.'];
  const precheck = Object.values(state.verdicts ?? {}).flatMap((o) => Object.values(o)).filter((v) => isObj(v) && v.settledBy === 'precheck').length;
  out.push(def.approved?.precheck === true ? `- The pre-check settled ${plural(precheck, 'result')} without a model judge.` : '- The model judge ran on every result; no result was settled by the pre-check.');
  const labels = Object.values(state.rows ?? {}).filter((r) => r.labelRow && !clean(state.runs?.[r.tag])).length;
  if (labels) out.push(`- ${plural(labels, 'labelling row')} still have no counted run; a Must with no label is not counted as false.`);
  for (const part of parts) {
    const s = sets[part];
    if (s.waiting.length) out.push(`- ${part}: ${plural(s.waiting.length, 'counted run')} not scored yet (see the part's section).`);
    if (s.skipped.length) out.push(`- ${part}: ${plural(s.skipped.length, 'counted run')} not scored.`);
  }
  if (ctx.notes && ctx.notes.trim()) out.push('', redact(ctx.notes.trim()));
  out.push('');
  return out;
}

export function r3Report(state, ctx) {
  const c = prepare(state, ctx);
  const def = c.def;
  const redact = redactor(c.redact);
  const [wi, wr, ww, wo] = weights();
  const parts = R3_PARTS.filter((p) => Object.hasOwn(def.parts, p));
  const sets = Object.fromEntries(parts.map((p) => [p, recordsOf(state, p, def, c.samples)]));
  return [
    '# Round r3 benchmark', '',
    `Suggestions only: this report changes no agent definition. Each part is one agent (the critic in two modes) measured on samples taken from this repository's merged tickets, replayed at the commit before the answer existed. The agents measured are those of accord ${c.accord ?? 'unknown'}. `
      + `Cost per run is weighted tokens (fresh input ${wi}, cache read ${wr}, cache write ${ww}, output ${wo}) times the model's price factor from ${def.pricesAt || 'no date'}. Minutes are wall-clock (first to last timestamp of the run) and active (idle gaps left out). `
      + 'A proposed arm is the fastest arm whose quality is not worse than the default, the cheaper one between equals (D-06); this report only proposes, and each proposal is one question to the owner.', '',
    ...controlsSection(c), ...signalsSection(c),
    ...parts.flatMap((p) => [partSection(p, c), '']),
    ...buildsSection(def, state, sets['critic-plan']?.records ?? []),
    ...notMeasuredSection(c.samples), ...handcheckSection(c.handcheck), ...answersSection(c.answers),
    ...notCountedSection(state, redact), ...supersededSection(state, redact), ...measurementNotes(def, state, parts, sets, c, redact),
  ].map((x) => redact(x)).join('\n');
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
  // Every string of the JSON is redacted: a reply, a check's reason, a build's replay path and a left-out reason name local folders (10.1-23, WR-04).
  return redactDeep({ round: 'r3', accord: c.accord ?? null, pricesAt: c.def.pricesAt, approved: c.def.approved ?? null, parts, falseSamples: state.falseSamples ?? [], builds: state.builds ?? {}, leftOut: state.leftOut ?? {} }, redactor(c.redact));
}
