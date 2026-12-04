// Pure logic of round r3 (Phase 10.1): the definition check, the dispatch rows and the dry-run estimate.
// Imports only round.mjs, reads no file, spawns nothing (the house pattern of round.mjs).
import { EFFORTS, NAMED_AGENTS, armMatrix, checkRound } from './round.mjs';

// One part per measured agent and critic mode, in run order (D-01, D-03, D-21). No part names the debugger,
// the researcher, the auditor or the critic's diff and split modes.
export const R3_PARTS = ['scout', 'verifier', 'reviewer', 'final-reviewer', 'judge', 'critic-approach', 'critic-plan', 'planner', 'executor'];

const MODES = ['approach', 'plan'];
const MODEL_RANK = { haiku: 0, sonnet: 1, opus: 2 };
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const whole = (v, least) => Number.isInteger(v) && v >= least;
const positive = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
const share = (v) => typeof v === 'number' && v >= 0 && v <= 1;
const armKey = (a) => `${a.model} ${a.effort}`;
const round1 = (x) => Math.round(x * 10) / 10;
const price = (def, model) => (isObj(def.prices) && Object.hasOwn(def.prices, model) ? def.prices[model] : NaN);
// Row tags name the part, not the agent: the two critic modes share accord-critic and must not share a tag.
const tagOf = (part, n, model, effort, k) => `${part}-${n}-${model}-${effort}-${k}`;

// An arm sits above the default when it has a higher model, or the same model at a higher effort. A default on the lowest
// model has nothing below it, so its arms go up (D-20); opus is never reached that way, only through a `when` arm.
function aboveDefault(arm, base) {
  const a = MODEL_RANK[arm.model], b = MODEL_RANK[base.model];
  if (a === undefined || b === undefined) return false;
  const above = a > b || (a === b && EFFORTS.indexOf(arm.effort) > EFFORTS.indexOf(base.effort));
  return above && !(b === 0 && arm.model !== 'opus');
}

// The defaults round r3 measured against: AGENT_DEFAULTS as released in 0.25.1, before the owner's picks from r3 changed the reviewer and the
// final reviewer (10.1-22). r3 is a finished round, so its default arms stay these; a later round checks against the live AGENT_DEFAULTS.
export const R3_DEFAULTS = Object.freeze({
  scout: { model: 'haiku', effort: 'low' },
  critic: { model: 'opus', effort: 'high' },
  planner: { model: 'opus', effort: 'high' },
  executor: { model: 'sonnet', effort: 'high' },
  reviewer: { model: 'sonnet', effort: 'high' },
  'reviewer.final': { model: 'opus', effort: 'high' },
  verifier: { model: 'sonnet', effort: 'medium' },
  debugger: { model: 'opus', effort: 'high' },
  researcher: { model: 'sonnet', effort: 'high' },
  judge: { model: 'sonnet', effort: 'high' },
});

// The problems of the r3 entry; none when it can be estimated and planned. `defaults` is R3_DEFAULTS.
export function checkR3(def, defaults) {
  const out = new Set();
  def = isObj(def) ? def : {};
  defaults = isObj(defaults) ? defaults : {};
  const parts = isObj(def.parts) ? def.parts : {};
  const est = isObj(def.estimate) ? def.estimate : {};
  if (!Object.keys(parts).length) out.add('parts must name at least one part');
  if (def.runs !== 1) out.add('runs must be 1');
  const modelOk = (m, at) => { if (!positive(price(def, m))) out.add(`${at}: model ${m} has no positive price in prices`); };
  for (const name of Object.keys(parts)) if (!R3_PARTS.includes(name)) out.add(`part ${name} is not one of ${R3_PARTS.join(', ')}`);
  const medians = isObj(est.medians) ? est.medians : {};
  const timed = (m) => isObj(m) && positive(m.min) && positive(m.wtok);
  for (const name of R3_PARTS.filter((p) => Object.hasOwn(parts, p))) {
    const at = `part ${name}`;
    const p = parts[name];
    if (!isObj(p)) { out.add(`${at}: must be an object`); continue; }
    const arms = Array.isArray(p.arms) ? p.arms.filter(isObj) : [];
    // checkRound reuses its agent, effort, model, duplicate-arm, price and date checks; runs, judges and samples are checked here.
    const shared = checkRound(`r3-${name}`, { agent: p.agent, arms: Array.isArray(p.arms) ? p.arms : [], prices: def.prices, pricesAt: def.pricesAt, runs: 1, judges: 0, samples: Array.isArray(p.samples) ? p.samples : [1] });
    for (const m of shared) out.add(/^pricesAt /.test(m) ? m : `${at}: ${m}`);
    const known = Object.hasOwn(defaults, p.route);
    if (!known) out.add(`${at}: route ${p.route} is not a key of AGENT_DEFAULTS`);
    const marked = arms.filter((a) => a.default === true);
    if (marked.length !== 1) out.add(`${at}: needs exactly one default arm, has ${marked.length}`);
    else {
      if (known && armKey(marked[0]) !== armKey(defaults[p.route])) out.add(`${at}: default arm ${armKey(marked[0])} differs from AGENT_DEFAULTS.${p.route} ${armKey(defaults[p.route])}`);
      for (const a of arms) {
        if (a !== marked[0] && a.when === undefined && aboveDefault(a, marked[0])) out.add(`${at}: arm ${armKey(a)} is above the default ${armKey(marked[0])} and has no when`);
      }
    }
    for (const a of arms) {
      if (a.when === undefined) continue;
      if (typeof a.when !== 'string' || !arms.some((o) => o !== a && armKey(o) === a.when)) out.add(`${at}: arm ${armKey(a)} has when "${a.when}", which names no other arm of the part`);
    }
    if (p.mode !== undefined && (p.agent !== 'accord-critic' || !MODES.includes(p.mode))) out.add(`${at}: mode ${p.mode} is allowed only on accord-critic, as one of ${MODES.join(', ')}`);
    if (!whole(p.size, 1)) out.add(`${at}: size must be a whole number of at least 1`);
    for (const k of ['sizeB', 'sizeFalse']) if (p[k] !== undefined && !whole(p[k], 1)) out.add(`${at}: ${k} must be a whole number of at least 1`);
    for (const k of ['samples', 'samplesB']) {
      if (p[k] !== undefined && (!Array.isArray(p[k]) || !p[k].every((n) => whole(n, 1)) || new Set(p[k]).size !== p[k].length)) out.add(`${at}: ${k} must be a list of distinct whole numbers of at least 1`);
    }
    if (p.followup !== undefined) {
      const f = p.followup;
      if (!isObj(f) || !NAMED_AGENTS.includes(f.agent) || !EFFORTS.includes(f.effort)) out.add(`${at}: followup needs an agent of the round and an effort of ${EFFORTS.join(', ')}`);
      else modelOk(f.model, `${at} followup`);
      if (!timed(est.followup?.[name])) out.add(`${at}: estimate.followup has no positive min and wtok`);
    }
    for (const a of arms) {
      if (!timed(medians[name]?.[armKey(a)])) out.add(`${at}: estimate.medians has no positive min and wtok for arm ${armKey(a)}`);
    }
    if (p.sizeFalse !== undefined && !Object.hasOwn(parts, 'judge')) out.add(`${at}: sizeFalse belongs to the judge part`);
  }
  const mj = def.modelJudge;
  if (!isObj(mj) || !NAMED_AGENTS.includes(mj.agent) || !EFFORTS.includes(mj.effort)) out.add(`modelJudge needs an agent of the round and an effort of ${EFFORTS.join(', ')}`);
  else {
    modelOk(mj.model, 'modelJudge');
    if (!whole(mj.runs, 1)) out.add('modelJudge.runs must be a whole number of at least 1');
  }
  const judged = R3_PARTS.some((n) => parts[n]?.judged === true);
  if (judged && !(positive(est.modelJudge?.minutes) && positive(est.modelJudge?.wtok))) out.add('estimate.modelJudge needs positive minutes and wtok');
  if (est.extrasPerResult !== undefined && (!isObj(est.extrasPerResult) || !Object.values(est.extrasPerResult).every((v) => typeof v === 'number' && v >= 0))) out.add('estimate.extrasPerResult must map a part to a number of at least 0');
  const pc = est.precheckShare;
  if (pc !== undefined && !(isObj(pc) && share(pc.min) && share(pc.expected) && share(pc.max) && pc.min <= pc.expected && pc.expected <= pc.max)) out.add('estimate.precheckShare needs min <= expected <= max, each between 0 and 1');
  const b = est.builds;
  if (b !== undefined && !(isObj(b) && whole(b.tickets, 1) && positive(b.minutesEach))) out.add('estimate.builds needs tickets (a whole number) and minutesEach (positive)');
  const v = est.v203;
  if (v !== undefined && !(isObj(v) && whole(v.intentSamples, 0) && whole(v.intentSamplesB, 0))) out.add('estimate.v203 needs intentSamples and intentSamplesB, whole numbers');
  if (v !== undefined && !parts.reviewer) out.add('estimate.v203 needs the reviewer part');
  return [...out];
}

const rowsFor = (def, name, arms, samples, failed) => {
  const p = def.parts[name];
  return armMatrix({ agent: `accord-${name}`, arms, runs: def.runs }, samples)
    .filter((r) => !failed || failed.includes(r.n))
    .map((r) => ({ ...r, tag: tagOf(name, r.n, r.model, r.effort, r.k), agent: p.agent, part: name, ...(p.mode ? { mode: p.mode } : {}) }));
};

// armMatrix's shape and order for one part, without the `when` arms. `samples`: [{ n, ticket }].
export const r3Rows = (def, part, samples) => rowsFor(def, part, def.parts[part].arms.filter((a) => a.when === undefined), samples);

// Only the `when` arms, and only for the sample numbers in `failed`: the rows a failed default arm earns.
export const stepUpRows = (def, part, samples, failed) =>
  rowsFor(def, part, def.parts[part].arms.filter((a) => a.when !== undefined), samples, failed);

// Samples a part runs at a size: the listed ones when the list is filled (plan 05), else the planned size.
function sampleCount(p, size) {
  if (size === 'B') {
    if (Array.isArray(p.samplesB)) return { n: p.samplesB.length, listed: true };
    if (p.sizeB !== undefined) return { n: p.sizeB, listed: false };
  }
  return Array.isArray(p.samples) ? { n: p.samples.length, listed: true } : { n: p.size, listed: false };
}

function median(def, part, arm) {
  const m = def.estimate?.medians?.[part]?.[armKey(arm)];
  if (!m) throw new Error(`no estimate.medians for ${part} ${armKey(arm)}`);
  return m;
}

// One block of identical runs: count, minutes, weighted tokens, cost (M weighted tokens times the model's price factor).
const block = (def, runs, { min, wtok }, model) => ({ runs, minutes: min * runs, wtok: wtok * runs, cost: (wtok * runs / 1e6) * price(def, model) });
const sum = (blocks, key) => blocks.reduce((t, b) => t + b[key], 0);
const totalOf = (blocks) => ({ runs: sum(blocks, 'runs'), minutes: round1(sum(blocks, 'minutes')), wtok: Math.round(sum(blocks, 'wtok')), cost: round1(sum(blocks, 'cost')) });

// The estimate at one size, from the definition alone (D-08). Counts and sums only: no file, no model, no worktree.
function estimateAt(def, size) {
  const est = def.estimate ?? {};
  const judgeBlock = (runs) => (runs ? [block(def, runs, { min: est.modelJudge.minutes, wtok: est.modelJudge.wtok }, def.modelJudge.model)] : []);
  const all = [];
  const parts = R3_PARTS.filter((p) => Object.hasOwn(def.parts, p)).map((name) => {
    const p = def.parts[name];
    const { n, listed } = sampleCount(p, size);
    const base = p.arms.filter((a) => a.when === undefined);
    const cond = p.arms.filter((a) => a.when !== undefined);
    const arm = base.map((a) => block(def, n * def.runs, median(def, name, a), a.model));
    const cnd = cond.map((a) => block(def, n * def.runs, median(def, name, a), a.model));
    const armRuns = sum(arm, 'runs');
    // One check or review per arm run: the planner's output gets an opus-high plan check, the executor's build a sonnet-high review (D-14).
    const follow = p.followup ? [block(def, armRuns, est.followup[name], p.followup.model)] : [];
    // Three independent model-judge runs per judged result (Discretion Ruling), and per expected extra finding to label (D-17).
    const judgeRuns = p.judged ? def.modelJudge.runs * armRuns : 0;
    const labelRuns = Math.ceil(def.modelJudge.runs * armRuns * (est.extrasPerResult?.[name] ?? 0));
    const judge = judgeBlock(judgeRuns), label = judgeBlock(labelRuns);
    const own = [...arm, ...cnd, ...follow, ...judge, ...label];
    all.push(...own);
    const t = totalOf(own);
    return {
      part: name, agent: p.agent, samples: n, samplesNote: `${n} ${listed ? 'listed' : 'planned'}`,
      armRuns, conditionalRuns: sum(cnd, 'runs'), followupRuns: sum(follow, 'runs'), judgeRuns, labelRuns, totalRuns: t.runs,
      minutes: round1(sum(arm, 'minutes')), totalMinutes: t.minutes, wtok: t.wtok, cost: t.cost,
    };
  });
  // The judge's false-finding samples: its arms run on findings labelled false from the reviewer's own runs (D-17); the most it can be.
  const jp = def.parts.judge;
  const falseBlocks = jp?.sizeFalse ? jp.arms.filter((a) => a.when === undefined).map((a) => block(def, jp.sizeFalse * def.runs, median(def, 'judge', a), a.model)) : [];
  all.push(...falseBlocks);
  const falseFindings = falseBlocks.length ? { samples: jp.sizeFalse, ...totalOf(falseBlocks) } : null;
  const judgeTotal = parts.reduce((t, p) => t + p.judgeRuns, 0);
  const pc = est.precheckShare;
  const precheck = pc && judgeTotal
    ? { without: judgeTotal, low: Math.round(judgeTotal * (1 - pc.max)), expected: Math.round(judgeTotal * (1 - pc.expected)), high: Math.round(judgeTotal * (1 - pc.min)), share: pc }
    : null;
  const builds = est.builds ? { tickets: est.builds.tickets, minutesEach: est.builds.minutesEach, minutes: round1(est.builds.tickets * est.builds.minutesEach) } : null;
  // V2-03: the default reviewer under lens both on the intent samples, plus the model judge on each result. Not in the totals: the owner takes or leaves it.
  let v203 = null;
  const rp = def.parts.reviewer;
  if (est.v203 && rp) {
    const n = (size === 'B' ? est.v203.intentSamplesB : est.v203.intentSamples) * def.runs;
    const dflt = rp.arms.find((a) => a.default === true);
    const bl = [block(def, n, median(def, 'reviewer', dflt), dflt.model), ...judgeBlock(def.modelJudge.runs * n)];
    v203 = { ...totalOf(bl), lens: est.v203.lens, samples: n / def.runs, runs: n, judgeRuns: def.modelJudge.runs * n };
  }
  return { size, parts, falseFindings, precheck, builds, v203, totals: totalOf(all) };
}

// The estimate of the r3 round at size A or B, with the other size's totals beside it (D-08, D-18).
export function estimateR3(def, { size = 'A' } = {}) {
  const here = estimateAt(def, size);
  const sizes = { A: size === 'A' ? here.totals : estimateAt(def, 'A').totals, B: size === 'B' ? here.totals : estimateAt(def, 'B').totals };
  const reviewerB = def.parts.reviewer ? sampleCount(def.parts.reviewer, 'B').n : null;
  return { ...here, sizes, reviewerB, pricesAt: def.pricesAt, pricesNote: def.estimate?.pricesNote ?? '', assumed: def.estimate?.assumed ?? [] };
}

const million = (x) => (x / 1e6).toFixed(1);
const signed = (x) => (x >= 0 ? `+${x}` : `${x}`);

// The text the owner reads: one table row per part, then one line each for the judge's false-finding samples, the size B difference,
// the pre-check variant, the plan-critic-out builds, V2-03 and the totals.
export function estimateText(est) {
  const rows = est.parts.map((p) => `| ${p.part} | ${p.samplesNote} | ${p.armRuns} | ${p.conditionalRuns} | ${p.followupRuns} | ${p.judgeRuns} | ${p.labelRuns} | ${p.minutes.toFixed(1)} | ${p.totalMinutes.toFixed(1)} | ${million(p.wtok)} | ${p.cost.toFixed(1)} |`);
  const t = est.totals;
  const dRuns = est.sizes.B.runs - est.sizes.A.runs, dMin = round1(est.sizes.B.minutes - est.sizes.A.minutes), dCost = round1(est.sizes.B.cost - est.sizes.A.cost);
  const lines = [
    `# r3 estimate, size ${est.size}`, '',
    '| part | samples | arm runs | conditional runs (max) | follow-up checks | model-judge runs | labelling runs | arm minutes | total minutes | weighted M tokens | cost units |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...rows, '',
  ];
  if (est.falseFindings) lines.push(`judge false-finding samples (the most, labelled from the reviewer's runs): ${est.falseFindings.runs} runs, ${est.falseFindings.minutes.toFixed(1)} minutes, ${million(est.falseFindings.wtok)} M weighted tokens.`);
  lines.push(est.size === 'B'
    ? `size B against size A: ${signed(dRuns)} runs, ${signed(dMin)} minutes, ${signed(dCost)} cost units (the reviewer part at ${est.reviewerB} samples).`
    : `size B (reviewer at ${est.reviewerB} samples) would add: ${signed(dRuns)} runs, ${signed(dMin)} minutes, ${signed(dCost)} cost units.`);
  if (est.precheck) {
    const p = est.precheck;
    lines.push(`model judge with the pre-check: ${p.low} to ${p.high} runs, expected ${p.expected} (assumed: the pre-check settles ${Math.round(p.share.min * 100)} to ${Math.round(p.share.max * 100)} percent of results, RESEARCH A9; ${p.without} runs without it).`);
  }
  if (est.builds) lines.push(`plan-critic-out builds: ${est.builds.tickets} tickets, about ${est.builds.minutes} agent minutes (${est.builds.minutesEach} each; sequential, last).`);
  if (est.v203) lines.push(`V2-03: ${est.v203.runs} runs of the default reviewer under lens ${est.v203.lens} on the intent samples (+ ${est.v203.judgeRuns} model-judge runs), ${est.v203.minutes.toFixed(1)} minutes; not in the totals, the owner takes or leaves them at the gate of plan 08.`);
  lines.push(`total runs (size ${est.size}): ${t.runs}, ${t.minutes.toFixed(1)} minutes, ${million(t.wtok)} M weighted tokens, ${t.cost.toFixed(1)} cost units (the parts and the judge's false-finding samples; the builds and V2-03 apart).`, '',
    `Cost units are M weighted tokens times the price factor of the model (prices at ${est.pricesAt}).${est.pricesNote ? ` ${est.pricesNote}` : ''}`);
  if (est.assumed.length) lines.push('', 'Assumed (not measured):', ...est.assumed.map((a) => `- ${a}`));
  return lines.join('\n') + '\n';
}
