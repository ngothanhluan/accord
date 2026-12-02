// Pure logic of round r3 (Phase 10.1): the definition check, the dispatch rows and the dry-run estimate.
// Imports only round.mjs, reads no file, spawns nothing (the house pattern of round.mjs).
import { EFFORTS, NAMED_AGENTS, armMatrix, checkRound } from './round.mjs';

// One part per measured agent and critic mode, in run order (D-01, D-03, D-21). No part names the debugger,
// the researcher, the auditor or the critic's diff and split modes.
export const R3_PARTS = ['scout', 'verifier', 'reviewer', 'final-reviewer', 'judge', 'critic-approach', 'critic-plan', 'planner', 'executor'];

const MODES = ['approach', 'plan'];
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const whole = (v, least) => Number.isInteger(v) && v >= least;
const positive = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
const armKey = (a) => `${a.model} ${a.effort}`;
const round1 = (x) => Math.round(x * 10) / 10;
const price = (def, model) => (isObj(def.prices) && Object.hasOwn(def.prices, model) ? def.prices[model] : NaN);
// Row tags name the part, not the agent: the two critic modes share accord-critic and must not share a tag.
const tagOf = (part, n, model, effort, k) => `${part}-${n}-${model}-${effort}-${k}`;

// The problems of the r3 entry; none when it can be estimated and planned. `defaults` is AGENT_DEFAULTS of packages/core/dist.
export function checkR3(def, defaults) {
  const out = new Set();
  def = isObj(def) ? def : {};
  defaults = isObj(defaults) ? defaults : {};
  const parts = isObj(def.parts) ? def.parts : {};
  if (!Object.keys(parts).length) out.add('parts must name at least one part');
  if (def.runs !== 1) out.add('runs must be 1');
  const modelOk = (m, at) => { if (!positive(price(def, m))) out.add(`${at}: model ${m} has no positive price in prices`); };
  for (const name of Object.keys(parts)) if (!R3_PARTS.includes(name)) out.add(`part ${name} is not one of ${R3_PARTS.join(', ')}`);
  for (const name of R3_PARTS.filter((p) => Object.hasOwn(parts, p))) {
    const at = `part ${name}`;
    const p = parts[name];
    if (!isObj(p)) { out.add(`${at}: must be an object`); continue; }
    const arms = Array.isArray(p.arms) ? p.arms.filter(isObj) : [];
    // checkRound reuses its agent, effort, model, duplicate-arm, price and date checks; runs, judges and samples are checked here.
    const shared = checkRound(`r3-${name}`, { agent: p.agent, arms: Array.isArray(p.arms) ? p.arms : [], prices: def.prices, pricesAt: def.pricesAt, runs: 1, judges: 0, samples: Array.isArray(p.samples) ? p.samples : [1] });
    for (const m of shared) out.add(/^pricesAt /.test(m) ? m : `${at}: ${m}`);
    if (!defaults || !Object.hasOwn(defaults, p.route)) out.add(`${at}: route ${p.route} is not a key of AGENT_DEFAULTS`);
    const marked = arms.filter((a) => a.default === true);
    if (marked.length !== 1) out.add(`${at}: needs exactly one default arm, has ${marked.length}`);
    else if (Object.hasOwn(defaults, p.route) && armKey(marked[0]) !== armKey(defaults[p.route])) {
      out.add(`${at}: default arm ${armKey(marked[0])} differs from AGENT_DEFAULTS.${p.route} ${armKey(defaults[p.route])}`);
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
    }
  }
  const mj = def.modelJudge;
  if (!isObj(mj) || !NAMED_AGENTS.includes(mj.agent) || !EFFORTS.includes(mj.effort)) out.add(`modelJudge needs an agent of the round and an effort of ${EFFORTS.join(', ')}`);
  else {
    modelOk(mj.model, 'modelJudge');
    if (!whole(mj.runs, 1)) out.add('modelJudge.runs must be a whole number of at least 1');
  }
  const medians = isObj(def.estimate?.medians) ? def.estimate.medians : {};
  for (const name of Object.keys(parts)) {
    for (const a of Array.isArray(parts[name]?.arms) ? parts[name].arms : []) {
      const m = medians[name]?.[armKey(a ?? {})];
      if (!isObj(m) || !positive(m.min) || !positive(m.wtok)) out.add(`part ${name}: estimate.medians has no positive min and wtok for arm ${armKey(a ?? {})}`);
    }
  }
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

// The estimate of the r3 round at size A or B, from the definition alone (D-08). Counts and sums only: no file, no model, no worktree.
export function estimateR3(def, { size = 'A' } = {}) {
  const parts = R3_PARTS.filter((p) => Object.hasOwn(def.parts, p)).map((name) => {
    const p = def.parts[name];
    const { n, listed } = sampleCount(p, size);
    const base = p.arms.filter((a) => a.when === undefined);
    const cond = p.arms.filter((a) => a.when !== undefined);
    const arm = base.map((a) => block(def, n * def.runs, median(def, name, a), a.model));
    const cnd = cond.map((a) => block(def, n * def.runs, median(def, name, a), a.model));
    const armRuns = sum(arm, 'runs');
    const judgeRuns = p.judged ? def.modelJudge.runs * armRuns : 0;
    const judge = judgeRuns ? [block(def, judgeRuns, { min: def.estimate.modelJudge.minutes, wtok: def.estimate.modelJudge.wtok }, def.modelJudge.model)] : [];
    const all = [...arm, ...cnd, ...judge];
    return {
      part: name, agent: p.agent, samples: n, samplesNote: `${n} ${listed ? 'listed' : 'planned'}`,
      armRuns, conditionalRuns: sum(cnd, 'runs'), followupRuns: 0, judgeRuns, labelRuns: 0,
      minutes: round1(sum(arm, 'minutes')), totalMinutes: round1(sum(all, 'minutes')),
      wtok: Math.round(sum(all, 'wtok')), cost: round1(sum(all, 'cost')),
    };
  });
  return { size, pricesAt: def.pricesAt, pricesNote: def.estimate?.pricesNote ?? '', assumed: def.estimate?.assumed ?? [], parts };
}

const million = (x) => (x / 1e6).toFixed(1);

// The text the owner reads: one table row per part, then the notes.
export function estimateText(est) {
  const rows = est.parts.map((p) => `| ${p.part} | ${p.samplesNote} | ${p.armRuns} | ${p.conditionalRuns} | ${p.followupRuns} | ${p.judgeRuns} | ${p.labelRuns} | ${p.minutes.toFixed(1)} | ${p.totalMinutes.toFixed(1)} | ${million(p.wtok)} | ${p.cost.toFixed(1)} |`);
  return [
    `# r3 estimate, size ${est.size}`, '',
    '| part | samples | arm runs | conditional runs (max) | follow-up checks | model-judge runs | labelling runs | arm minutes | total minutes | weighted M tokens | cost units |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...rows, '',
    `Cost units are M weighted tokens times the price factor of the model (prices at ${est.pricesAt}).${est.pricesNote ? ` ${est.pricesNote}` : ''}`,
    ...(est.assumed.length ? ['', 'Assumed (not measured):', ...est.assumed.map((a) => `- ${a}`)] : []),
    '',
  ].join('\n');
}
