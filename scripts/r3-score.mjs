// Pure logic of round r3's scoring. Imports nothing, reads no file, spawns nothing.
// An arm's reply is data: only a model judge's own `verdict:` line is ever read as a verdict (T-10.1-03).

const round1 = (x) => Math.round(x * 10) / 10;

// The median of round r3: the middle value of an odd count, the mean of the two middle values of an even count, 0 of none. Rounds 1 and 2 are published with the upper middle of round.mjs, which stays as it is.
export const median = (xs) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

// ---- reply grammar ----
const FINDING = /^\s*\**\s*(Must|Should|Nice)\b\**\s*(?:\([^)]*\)\s*)?\**\s*[—–:-]\s*(.*)$/;
const NUMBERED = /^\s*(\d+)\.\s*(.*)$/;
const LENSES = ['intent', 'quality', 'security', 'integration', 'both', 'edge', 'ui'];
const PLACE = /^`?([^\s`]+:\d+(?:-\d+)?)`?$/;
const RISK = /\brisk:\s*(data-loss|security)\b/;
const KEYS = { 'failing case': 'failing', reproduce: 'reproduce', 'rests on': 'restsOn' };
const NOT_REPORTED = /^Not reported, nothing reaches them:\s*(\d+)?\s*$/;

// The numbered findings of a critic or reviewer reply. A reviewer line is `<n>. <severity> — <lens> — <text> — <place>`, a critic
// line `<n>. <severity> — <text>`; indented `failing case:`, `reproduce:` and `rests on:` lines follow. Nothing else of a reply is read.
// A colon may stand for the first dash (`<n>. <severity>: <text>`, with the lens as `<lens>: <text>`), and a note in brackets, such as the task, may follow the severity.
export function findingsOf(text) {
  const all = String(text ?? '').split(/\r?\n/);
  const findings = [];
  let cur = null;
  let block = '';
  const close = () => { if (cur) cur.risk = RISK.exec(block)?.[1] ?? ''; };
  for (const raw of all) {
    const head = NUMBERED.exec(raw);
    const f = head ? FINDING.exec(head[2]) : null;
    if (f) {
      close();
      const colon = /^([a-z]+):\s*/i.exec(f[2]);
      const named = colon && LENSES.includes(colon[1].toLowerCase()) ? colon : null;
      const segments = f[2].slice(named ? named[0].length : 0).split(/\s+—\s+/).map((s) => s.trim());
      const lens = named ? named[1].toLowerCase() : segments.length > 1 && LENSES.includes(segments[0].toLowerCase()) ? segments.shift().toLowerCase() : '';
      const place = segments.length > 1 && PLACE.test(segments[segments.length - 1]) ? PLACE.exec(segments.pop())[1] : '';
      cur = { n: Number(head[1]), severity: f[1], lens, text: segments.join(' — '), place, failing: '', restsOn: '', reproduce: '', risk: '' };
      block = f[2];
      findings.push(cur);
      continue;
    }
    const line = raw.trim();
    if (!cur) continue;
    if (NOT_REPORTED.test(line) || /^\**No findings\b/.test(line)) { close(); cur = null; continue; }
    const key = /^(failing case|reproduce|rests on):\s*(.*)$/.exec(line);
    if (key) { cur[KEYS[key[1]]] = key[2]; block += '\n' + line; }
  }
  close();
  const reported = all.map((l) => NOT_REPORTED.exec(l.trim())?.[1]).filter((x) => x !== undefined).pop();
  const none = findings.length === 0 && all.some((l) => /^\**No findings\**\.?\s*$/.test(l.trim()));
  return { findings, none, notReported: reported === undefined ? null : Number(reported) };
}

// A model judge answers with exactly one column-0 `verdict:` line, one `finding:` line and one `evidence:` line; any other shape is null.
function oneLine(text, key, re) {
  const hits = String(text ?? '').split(/\r?\n/).filter((l) => l.startsWith(key + ':'));
  return hits.length === 1 ? re.exec(hits[0]) : null;
}
const EVIDENCE = /^evidence:\s*(.*\S)\s*$/;

export function modelVerdictOf(text) {
  const verdict = oneLine(text, 'verdict', /^verdict:\s*(found|not found|unclear)\s*$/);
  const finding = oneLine(text, 'finding', /^finding:\s*(\d+|none)\s*$/);
  const evidence = oneLine(text, 'evidence', EVIDENCE);
  if (!verdict || !finding || !evidence) return null;
  return { verdict: verdict[1], finding: finding[1] === 'none' ? null : Number(finding[1]), evidence: evidence[1] };
}

// The labelling judge answers with one column-0 `label: true | false | unclear` line and one `evidence:` line.
export function modelLabelOf(text) {
  const label = oneLine(text, 'label', /^label:\s*(true|false|unclear)\s*$/);
  const evidence = oneLine(text, 'evidence', EVIDENCE);
  return label && evidence ? { label: label[1], evidence: evidence[1] } : null;
}

// The judge's `item <n>: <kind> — <verdict> — <why>` lines, each with the `evidence:` line that follows it.
// A line with an unknown kind or verdict gives no item, and the evidence line after it belongs to nothing.
const ITEM = /^[-*]?\s*item (\d+):\s*(\S+)\s*[—–-]\s*([a-z ]+?)\s*[—–-]\s*(.*)$/;
export function judgeItemsOf(text) {
  const items = [];
  let cur = null;
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    const m = ITEM.exec(line);
    if (m) {
      cur = ['bug', 'code', 'style', 'scope'].includes(m[2]) && ['holds', 'does not hold', 'unclear'].includes(m[3])
        ? { n: Number(m[1]), kind: m[2], verdict: m[3], why: m[4].trim(), evidence: '' } : null;
      if (cur) items.push(cur);
      continue;
    }
    const ev = EVIDENCE.exec(line);
    if (ev && cur && !cur.evidence) cur.evidence = ev[1];
  }
  return items;
}

// Musts and Shoulds, and how many of each have no `rests on:` line (D-16: the ground counted is that line). A Nice is never counted.
export function restsOnCounts(findings) {
  const of = (sev) => (findings ?? []).filter((f) => f.severity === sev);
  const must = of('Must'), should = of('Should');
  return { must: must.length, mustNoRestsOn: must.filter((f) => !f.restsOn).length, should: should.length, shouldNoRestsOn: should.filter((f) => !f.restsOn).length };
}

// ---- the model judge's three runs ----
const asVerdict = (v) => (typeof v === 'string' ? { verdict: v, finding: null } : v);

// Three model-judge verdicts (strings or `modelVerdictOf` results); `found` only when at least two say found. Fewer than three
// parsed verdicts give null and the result is not counted. The finding is the one most `found` verdicts name, the lowest on a tie.
export function majority(verdicts) {
  const parsed = (verdicts ?? []).map(asVerdict).filter((v) => v && ['found', 'not found', 'unclear'].includes(v.verdict));
  if (parsed.length < 3) return null;
  const found = parsed.filter((v) => v.verdict === 'found');
  if (found.length < 2) return { verdict: 'not found', finding: null };
  const tally = new Map();
  for (const v of found) if (v.finding !== null && v.finding !== undefined) tally.set(v.finding, (tally.get(v.finding) ?? 0) + 1);
  const top = Math.max(0, ...tally.values());
  const finding = top ? Math.min(...[...tally].filter(([, c]) => c === top).map(([n]) => n)) : null;
  return { verdict: 'found', finding };
}

// The label two of three runs share, else `unclear`. Strings or `modelLabelOf` results; fewer than three parsed labels give `unclear`.
export function majorityLabel(labels) {
  const parsed = (labels ?? []).map((l) => (typeof l === 'string' ? l : l?.label)).filter((l) => ['true', 'false', 'unclear'].includes(l));
  if (parsed.length < 3) return 'unclear';
  return ['true', 'false'].find((l) => parsed.filter((p) => p === l).length >= 2) ?? 'unclear';
}

// ---- quality not worse than the default ----
const MIN_COMMON = 4;
const CHECKING = ['verifier', 'reviewer', 'final-reviewer', 'critic-approach', 'critic-plan'];
// Scout measures, as `scoreScout` returns them: a lower check or recall is worse, a higher falseClaims is worse.
const SCOUT_DIRECTION = { check: 1, recall: 1, falseClaims: -1 };
const passes = (x) => x === true || x === 1;

// One rule per part; each returns the lines for a sample where the arm `a` is worse than the default `d`.
const RULES = {
  checking: (a, d) => {
    const out = [];
    const missed = (d.found ?? []).filter((id) => !(a.found ?? []).includes(id));
    if (missed.length) out.push(`misses ${missed.join(', ')}, which the default finds`);
    if ((a.falseMusts ?? 0) > (d.falseMusts ?? 0)) out.push(`raises ${a.falseMusts} false Musts against the default's ${d.falseMusts ?? 0}`);
    return out;
  },
  planner: (a, d) => {
    const out = [];
    if ((a.planMusts ?? 0) > (d.planMusts ?? 0)) out.push(`its plan check finds ${a.planMusts} Musts against the default's ${d.planMusts ?? 0}`);
    if (passes(d.gate) && !passes(a.gate)) out.push('gate plan fails where the default passes');
    return out;
  },
  executor: (a, d) => {
    const out = [];
    if (passes(d.tests) && (!passes(a.tests) || a.finished === false)) out.push(a.finished === false ? 'did not finish where the default passes its task tests' : 'its task tests fail where the default passes');
    if ((a.reviewMusts ?? 0) > (d.reviewMusts ?? 0)) out.push(`its review finds ${a.reviewMusts} Musts against the default's ${d.reviewMusts ?? 0}`);
    return out;
  },
  scout: (a, d) => {
    const out = [];
    if (passes(d.scout?.check) && !passes(a.scout?.check)) out.push('accord scout check fails where the default passes');
    for (const [key, sign] of Object.entries(SCOUT_DIRECTION)) {
      const x = a.scout?.measures?.[key], y = d.scout?.measures?.[key];
      if (typeof x === 'number' && typeof y === 'number' && sign * (x - y) < 0) out.push(`${key} is ${x} against the default's ${y}`);
    }
    return out;
  },
  // D-17: a real finding the default kept and the arm dropped. `dropsReal` is the ids the arm dropped; one the default also dropped does not count.
  judge: (a, d) => {
    const lost = (a.dropsReal ?? []).filter((id) => !(d.dropsReal ?? []).includes(id));
    return lost.length ? [`drops ${lost.join(', ')}, a real finding the default kept`] : [];
  },
};

// Compares an arm with the default on the samples both counted. A sample entry is { n, ...the fields its part uses }:
// found, falseMusts (checking roles); planMusts, gate (planner); tests, finished, reviewMusts (executor); scout { check, measures };
// dropsReal (judge). `why` holds one line per sample that breaks the rule; with fewer than 4 common samples `holds` is null.
export function holdsQuality(part, armSamples, defaultSamples) {
  const rule = RULES[CHECKING.includes(part) ? 'checking' : part];
  if (!rule) throw new Error(`holdsQuality: no rule for part ${part}`);
  const arm = armSamples ?? [];
  const pairs = (defaultSamples ?? []).filter((d) => arm.some((a) => a.n === d.n)).map((d) => ({ d, a: arm.find((a) => a.n === d.n) }));
  const ns = pairs.map(({ d }) => d.n);
  if (pairs.length < MIN_COMMON) return { holds: null, why: [`only ${pairs.length} common samples (${ns.join(', ') || 'none'}), at least ${MIN_COMMON} needed`], common: ns };
  const why = pairs.flatMap(({ d, a }) => rule(a, d).map((line) => `sample ${d.n}: ${line}`));
  return { holds: why.length === 0, why, common: ns };
}

// ---- the D-06 pick ----
// An arm record is { key, isDefault, conditional, holds, minutes, cost }: minutes the median wall-clock of its counted runs, cost the
// mean weighted cost times the price. A conditional arm (D-15, D-20) is never picked; the default is always eligible, any other arm
// only when its quality holds. Smallest median minutes rounded to 0.1 wins, then the lower cost, then the default.
export function pickArm(arms) {
  const def = arms.find((a) => a.isDefault);
  if (!def) throw new Error('pickArm: no default arm');
  const eligible = arms.filter((a) => !a.conditional && (a.isDefault || (a.holds === true && typeof a.minutes === 'number')));
  const mins = (a) => (typeof a.minutes === 'number' ? round1(a.minutes) : Infinity);
  const order = (a, b) => mins(a) - mins(b) || a.cost - b.cost || (b.isDefault ? 1 : 0) - (a.isDefault ? 1 : 0);
  const best = [...eligible].sort(order)[0];
  const stays = best === def;
  const at = (a) => `${a.key} (${mins(a)} min)`;
  const why = stays
    ? `the default stays: ${at(def)} is the fastest arm whose quality holds`
    : `${at(best)} is faster than the default ${at(def)} and its quality holds`;
  return { pick: best.key, stays, why };
}

// ---- the pre-check ----
// `known` is { place: 'path:line' | 'path:start-end', test: '<test id>' }. A Must or Should of the reply that names the known path
// with a line within 3 lines of the known one (inclusive), or the known test id, settles the result as `found`; anything else is
// null and the three model judges decide.
const LINE_DISTANCE = 3;
const tidy = (p) => p.replace(/\\/g, '/').replace(/^\.\//, '');
function placeOf(place) {
  const m = /^(.+?):(\d+)(?:-(\d+))?$/.exec(tidy(String(place ?? '').trim()));
  return m ? { path: m[1], from: Number(m[2]), to: Number(m[3] ?? m[2]) } : null;
}
export function precheck(findings, known) {
  const want = placeOf(known?.place);
  const test = String(known?.test ?? '').trim().replace(/^test:\s*/, '');
  for (const f of findings ?? []) {
    if (f.severity !== 'Must' && f.severity !== 'Should') continue;
    const at = placeOf(f.place);
    if (want && at && at.path === want.path && Math.max(want.from - at.to, at.from - want.to, 0) <= LINE_DISTANCE) return 'found';
    if (test) for (const slot of [f.reproduce, f.restsOn]) if (new RegExp(`^test:\\s*\`?${test.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\`?\\s*$`).test(String(slot ?? '').trim())) return 'found';
  }
  return null;
}

// ---- the leak scan ----
// `ABS` and `fold` are local copies of the two one-line definitions in round.mjs (file-local at 24585a7f); plan 01 owns round.mjs this wave.
const ABS = /(?<![A-Za-z0-9_])[A-Za-z]:[\\/][^\s`'"<>|,;)]*/g;
const GITBASH = /(?<![A-Za-z0-9_.:/\\-])\/([A-Za-z])(\/[^\s`'"<>|,;)]*)/g;
const POSIX = /(?<![A-Za-z0-9_.:/\\~-])\/[A-Za-z0-9_.@+-][^\s`'"<>|,;)]*/g;
// Absolute paths every shell command may name without leaking a sample's answer.
const SYSTEM = /^\/(?:dev|proc|sys|usr|bin|sbin|lib|lib64|etc|nix)(?:\/|$)/;
const fold = (s) => s.replace(/\\/g, '/').toLowerCase();
// `.` and `..` segments are resolved before a path is compared (a path that climbs out of the replay by `..` is outside it); a `..` that climbs past the start stays, and is outside whatever it follows.
function resolveDots(folded) {
  const out = [];
  for (const seg of folded.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') { if (out.length && out[out.length - 1] !== '..') out.pop(); else out.push('..'); continue; }
    out.push(seg);
  }
  return (folded.startsWith('/') ? '/' : '') + out.join('/');
}
const resolved = (s) => resolveDots(fold(s));
const trim = (s) => resolved(s).replace(/\/+$/, '');
const insideAt = (p, dirs) => !/(^|\/)\.\.(\/|$)/.test(p) && dirs.some((d) => p === d || p.startsWith(d + '/'));

// The reasons a run does not count: every absolute path it read, edited, searched or named in a command outside the replay `root`
// and the `allowed` folders, and every commit id of a `later` commit it named in a command. An empty list means the run counts.
// The run record is { reads: [{ path }], edits: [{ path }], searches: [{ path }], commands: [{ command }] }.
// Every dispatched session runs from the real checkout, never from the replay, so a path that is not absolute is the real checkout:
// a relative path, "." and, for a Grep or Glob, no path at all (an empty or missing `path`, which a JSON round trip drops) are outside the replay.
const NO_PATH = "(no path: searches the session's folder)";
export function contaminated(run, { root, allowed = [], later = [] }) {
  const dirs = [root, ...allowed].filter(Boolean).map(trim);
  const windows = /^[A-Za-z]:/.test(root ?? '');
  const out = [];
  const add = (reason) => { if (!out.includes(reason)) out.push(reason); };
  const absolute = (p) => /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('/');
  for (const [verb, list] of [['read', run?.reads], ['edited', run?.edits], ['searched', run?.searches]]) {
    for (const e of list ?? []) {
      const p = String(e?.path ?? '');
      // A read or an edit names a file, so an empty path is no file; a search with no path is the session's folder.
      if (p === '') { if (verb === 'searched') add(`${verb} ${NO_PATH} outside the replay`); continue; }
      if (!absolute(p) || !insideAt(resolved(p), dirs)) add(`${verb} ${p.replace(/\\/g, '/')} outside the replay`);
    }
  }
  const ids = later.map((id) => String(id).toLowerCase());
  for (const c of run?.commands ?? []) {
    const command = String(c?.command ?? '');
    const where = [];
    for (const m of command.matchAll(ABS)) where.push({ at: m.index, text: m[0] });
    // A Git Bash path /c/dir is the Windows path c:/dir; on a POSIX root it is an ordinary path.
    if (windows) for (const m of command.matchAll(GITBASH)) where.push({ at: m.index, text: m[0], folded: `${m[1].toLowerCase()}:${fold(m[2])}` });
    else for (const m of command.matchAll(POSIX)) if (!SYSTEM.test(m[0])) where.push({ at: m.index, text: m[0] });
    for (const w of where) {
      // A folder name holding a space is not cut at the space: compare the rest of the command with each folder too.
      const rest = fold(command.slice(w.at));
      const spaced = (d) => rest.startsWith(d) && (rest.length === d.length || /[\s/"'`]/.test(rest[d.length])) && insideAt(resolveDots(d + /^[^\s"'`]*/.exec(rest.slice(d.length))[0]), dirs);
      const inside = insideAt(resolveDots(w.folded ?? fold(w.text)), dirs) || dirs.some(spaced);
      if (!inside) add(`command \`${command.trim()}\` names ${w.text.replace(/\\/g, '/')} outside the replay`);
    }
    for (const m of command.toLowerCase().matchAll(/(?<![0-9a-z])[0-9a-f]{7,40}(?![0-9a-z])/g)) {
      const hit = ids.find((id) => id.startsWith(m[0]) || (id.length >= 7 && m[0].startsWith(id)));
      if (hit) add(`command \`${command.trim()}\` names the later commit ${m[0]}`);
    }
  }
  return out;
}
