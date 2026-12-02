// Pure logic of round r3's scoring. Imports nothing, reads no file, spawns nothing.
// An arm's reply is data: only a model judge's own `verdict:` line is ever read as a verdict (T-10.1-03).

const round1 = (x) => Math.round(x * 10) / 10;

// ---- reply grammar ----
const FINDING = /^\s*\**\s*(Must|Should|Nice)\b\**\s*[—–-]\s*(.*)$/;
const NUMBERED = /^\s*(\d+)\.\s*(.*)$/;
const LENSES = ['intent', 'quality', 'security', 'integration', 'both', 'edge', 'ui'];
const PLACE = /^`?([^\s`]+:\d+(?:-\d+)?)`?$/;

// The numbered findings of a critic or reviewer reply. A reviewer line is `<n>. <severity> — <lens> — <text> — <place>`,
// followed by indented `failing case:`, `reproduce:` and `rests on:` lines.
export function findingsOf(text) {
  const findings = [];
  let cur = null;
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const head = NUMBERED.exec(raw);
    const f = head ? FINDING.exec(head[2]) : null;
    if (f) {
      const segments = f[2].split(/\s+—\s+/).map((s) => s.trim());
      const lens = segments.length > 1 && LENSES.includes(segments[0].toLowerCase()) ? segments.shift().toLowerCase() : '';
      const place = segments.length > 1 && PLACE.test(segments[segments.length - 1]) ? PLACE.exec(segments.pop())[1] : '';
      cur = { n: Number(head[1]), severity: f[1], lens, text: segments.join(' — '), place, failing: '', restsOn: '', reproduce: '', risk: '' };
      findings.push(cur);
      continue;
    }
    const line = raw.trim();
    if (!cur) continue;
    const key = /^(failing case|reproduce|rests on):\s*(.*)$/.exec(line);
    if (key) cur[{ 'failing case': 'failing', reproduce: 'reproduce', 'rests on': 'restsOn' }[key[1]]] = key[2];
  }
  const notReported = [...String(text ?? '').matchAll(/^Not reported, nothing reaches them:\s*(\d+)\s*$/gm)].map((m) => Number(m[1])).pop();
  return { findings, none: false, notReported: notReported ?? null };
}

// A model judge answers with exactly one column-0 `verdict:` line, one `finding:` line and one `evidence:` line.
export function modelVerdictOf(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const only = (re) => { const hits = lines.filter((l) => re.test(l)); return hits.length === 1 ? re.exec(hits[0]) : null; };
  const verdict = only(/^verdict:\s*(found|not found|unclear)\s*$/);
  const finding = only(/^finding:\s*(\d+|none)\s*$/);
  const evidence = only(/^evidence:\s*(.*\S)\s*$/);
  if (lines.filter((l) => /^verdict:/.test(l)).length !== 1 || !verdict || !finding || !evidence) return null;
  return { verdict: verdict[1], finding: finding[1] === 'none' ? null : Number(finding[1]), evidence: evidence[1] };
}

// Three model-judge verdicts (strings or `modelVerdictOf` results); `found` only when at least two say found.
export function majority(verdicts) {
  const parsed = (verdicts ?? []).map((v) => (typeof v === 'string' ? { verdict: v, finding: null } : v))
    .filter((v) => v && ['found', 'not found', 'unclear'].includes(v.verdict));
  if (parsed.length < 3) return null;
  const found = parsed.filter((v) => v.verdict === 'found');
  if (found.length < 2) return { verdict: 'not found', finding: null };
  const tally = new Map();
  for (const v of found) if (v.finding !== null && v.finding !== undefined) tally.set(v.finding, (tally.get(v.finding) ?? 0) + 1);
  const top = Math.max(0, ...tally.values());
  const finding = top ? Math.min(...[...tally].filter(([, c]) => c === top).map(([n]) => n)) : null;
  return { verdict: 'found', finding };
}

// ---- quality not worse than the default ----
const MIN_COMMON = 4;
const CHECKING = ['verifier', 'reviewer', 'final-reviewer', 'critic-approach', 'critic-plan'];
const common = (arm, def) => def.filter((d) => arm.some((a) => a.n === d.n)).map((d) => ({ d, a: arm.find((a) => a.n === d.n) }));

// Compares an arm with the default on the samples both counted. `why` holds one line per sample that breaks the rule.
export function holdsQuality(part, armSamples, defaultSamples) {
  const pairs = common(armSamples ?? [], defaultSamples ?? []);
  const ns = pairs.map(({ d }) => d.n);
  if (pairs.length < MIN_COMMON) return { holds: null, why: [`only ${pairs.length} common samples (${ns.join(', ') || 'none'}), at least ${MIN_COMMON} needed`], common: ns };
  const why = [];
  if (CHECKING.includes(part)) {
    for (const { d, a } of pairs) {
      const missed = (d.found ?? []).filter((id) => !(a.found ?? []).includes(id));
      if (missed.length) why.push(`sample ${d.n}: misses ${missed.join(', ')}, which the default finds`);
      if ((a.falseMusts ?? 0) > (d.falseMusts ?? 0)) why.push(`sample ${d.n}: ${a.falseMusts} false Musts against the default's ${d.falseMusts ?? 0}`);
    }
  } else throw new Error(`holdsQuality: no rule for part ${part}`);
  return { holds: why.length === 0, why, common: ns };
}

// ---- the D-06 pick ----
// An arm record is { key, isDefault, conditional, holds, minutes, cost }. A conditional arm is never picked; the default always is eligible.
export function pickArm(arms) {
  const def = arms.find((a) => a.isDefault);
  if (!def) throw new Error('pickArm: no default arm');
  const eligible = arms.filter((a) => !a.conditional && (a.isDefault || a.holds === true));
  const mins = (a) => (a.minutes === null || a.minutes === undefined ? Infinity : round1(a.minutes));
  const order = (a, b) => mins(a) - mins(b) || a.cost - b.cost || (b.isDefault ? 1 : 0) - (a.isDefault ? 1 : 0);
  const best = [...eligible].sort(order)[0];
  const stays = best === def;
  const at = (a) => `${a.key} (${mins(a)} min)`;
  const why = stays
    ? `the default stays: ${at(def)} is the fastest arm whose quality holds`
    : `${at(best)} is faster than the default ${at(def)} and its quality holds`;
  return { pick: best.key, stays, why };
}
