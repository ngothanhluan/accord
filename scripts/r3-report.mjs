// The report writer of round r3 (Phase 10.1): pure, reads no file, spawns nothing. The runner (r3-run.mjs) reads the bench state, the sample list, the signal table and git and hands them in;
// every figure of the report is computed here from them. `partTable` asks r3-score.mjs for the quality column (`holdsQuality`) and the proposal (`pickArm`), and never recomputes either.
import { R3_PARTS } from './r3-round.mjs';
import { EFFORTS, median, weighted } from './round.mjs';
import { findingsOf, holdsQuality, judgeItemsOf, majority, majorityLabel, pickArm, restsOnCounts } from './r3-score.mjs';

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
  out.push("The review loop's minutes with and without the judge, as arithmetic and not a replay (D-17 Ruling): these are commit-time differences, not agent minutes, taken from git: the fix commit's time minus the time of the commit that recorded the finding. A false finding is given the median fix time of the real ones, as no record holds one.", '');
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
const MIN_SAMPLES = 4;
const lowest = (def, rows) => [...rows].sort((a, b) => (def.prices?.[a.model] ?? 0) - (def.prices?.[b.model] ?? 0) || EFFORTS.indexOf(a.effort) - EFFORTS.indexOf(b.effort))[0];

function lensSection(def, records) {
  const out = ['### Split by lens (D-18)', '',
    'A lens is read `by record` when the review record names it and `by text` when it was assigned from the finding\'s text (D-18 Ruling). The lowest arm that holds quality is named only where the lens has at least 4 samples in common.', '',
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
  for (const b of sortBy(both, (r) => r.n)) {
    const i = records.find((r) => armKey(r) === armKey(dflt) && r.n === b.n && r.entry);
    out.push(`| ${b.n} | ${b.detail?.known ?? '-'} | ${i ? i.detail.found.length : '-'} | ${b.detail ? b.detail.found.length : '-'} |`);
  }
  out.push('');
  return out;
}

export const partSection = (part, ctx) => {
  const { def, state, samples } = ctx;
  const p = def.parts[part];
  const set = recordsOf(state, part, def, samples);
  const t = partTable(part, def, set.records);
  const out = ['## ' + part, '', partIntro(part, def, set), ''];
  if (p.short) out.push(`This part has ${plural(p.short.count, 'sample')} where ${p.short.wanted} were wanted: ${p.short.reason}.`, '');
  out.push(t.text);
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
