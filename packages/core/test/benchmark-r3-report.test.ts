import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const script = join(root, 'scripts', 'benchmark.mjs');

type Obj = Record<string, unknown>;
type Arm = { model: string; effort: string; default?: boolean; when?: string };
type Def = { parts: Record<string, { arms: Arm[]; samples?: number[] } & Obj>; estimate: Obj } & Obj;
type Mod = {
  partTable: (part: string, def: Def, records: Obj[]) => { arms: Obj[]; pick: { pick: string; stays: boolean; why: string }; text: string };
  r3Report: (state: Obj, ctx: Obj) => string;
  stepUpMinutes: (rows: Obj[]) => Obj;
  loopArithmetic: (records: Obj[], fixMinutes: Record<string, number | null>) => Obj;
};
const mod = async () => (await import(new URL('../../../scripts/r3-report.mjs', import.meta.url).href)) as Mod;

const real = (JSON.parse(readFileSync(join(root, 'scripts', 'benchmark-rounds.json'), 'utf8')) as { rounds: { r3: Def } }).rounds.r3;
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

// The r3 entry restricted to the named parts and, per part, to the arms `keep` lists (`<model> <effort>`), in the definition's order.
function defOf(parts: Record<string, string[]>, over: Record<string, Obj> = {}): Def {
  const def = copy(real);
  def.parts = Object.fromEntries(Object.entries(parts).map(([name, keep]) => {
    const p = def.parts[name];
    return [name, { ...p, arms: p.arms.filter((a) => keep.includes(`${a.model} ${a.effort}`)), ...(over[name] ?? {}) }];
  }));
  delete def.estimate.v203;
  return def;
}

const T0 = Date.parse('2026-12-03T00:00:00Z');
const USAGE = { input: 1000, cacheRead: 0, cacheWrite: 0, output: 100 };
// A counted run: wall-clock `min` minutes, `active` minutes of work.
const run = (id: string, min: number, extra: Obj = {}, active = min) => ({
  id, start: T0, end: T0 + min * 60000, ms: active * 60000, wall: min * 60000, loaded: false, usage: USAGE, reply: `reply of ${id}`, turns: 1,
  reads: [], edits: [], searches: [], commands: [], contaminated: [], superseded: [], ...extra,
});
const tagOf = (part: string, n: number, arm: string, k = 1) => `${part}-${n}-${arm.replace(' ', '-')}-${k}`;
const rowOf = (part: string, n: number, arm: string, extra: Obj = {}) => {
  const [model, effort] = arm.split(' ');
  return { tag: tagOf(part, n, arm), agent: `accord-${part}`, part, n, ticket: 'T-1', model, effort, k: 1, judge: null, replay: '/x', prompt: '/y', ...extra };
};
const SCOUT_OK = { check: 1, measures: { check: 1, falseClaims: 0, recall: 1 } };

type State = { rows: Obj; runs: Obj; checks: Obj; verdicts: Obj; labels: Obj; leftOut: Obj; falseSamples: Obj[]; builds: Obj; replays: Obj; collectNotes?: Obj };
const emptyState = (): State => ({ rows: {}, runs: {}, checks: {}, verdicts: {}, labels: {}, leftOut: {}, falseSamples: [], builds: {}, replays: {} });

// Scout rows with a counted run and a collected check: `walls[arm]` gives each sample's wall-clock minutes, `scores[arm]` its score (default: passes everything).
function scoutState(walls: Record<string, number[]>, scores: Record<string, Obj[]> = {}): State {
  const s = emptyState();
  for (const [arm, mins] of Object.entries(walls)) {
    mins.forEach((min, i) => {
      const n = i + 1;
      const row = rowOf('scout', n, arm);
      s.rows[row.tag] = row;
      s.runs[row.tag] = run(`${arm.replace(' ', '')}${n}`, min);
      s.checks[row.tag] = { runId: `${arm.replace(' ', '')}${n}`, scout: scores[arm]?.[i] ?? SCOUT_OK, reason: '' };
    });
  }
  return s;
}
const scoutSamples = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ n: i + 1, part: 'scout', ticket: 'T-1', signals: { sensitive: [], expected: 3, areas: ['a'], large: false, epic: false, risk: [], fires: false, firesWithoutRisk: false }, base: '0'.repeat(40), mode: 'snapshot', remove: [], apply: [], known: [] }));

function withTmp(body: (t: string) => void | Promise<void>) {
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'r3r-')));
  const t = tmp.replaceAll('\\', '/');
  return (async () => {
    try { await body(t); } finally { rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); }
  })();
}

// A repository `<t>/repo` (git init only: the runner finds its bench beside it), the definition and sample list the runner reads, and the bench state it holds.
function cliFixture(t: string, def: Def, samples: Obj[], state: State) {
  const repo = `${t}/repo`;
  mkdirSync(`${repo}/scripts`, { recursive: true });
  expect(spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: repo }).status).toBe(0);
  writeFileSync(`${repo}/scripts/benchmark-rounds.json`, JSON.stringify({ rounds: { r3: def } }));
  writeFileSync(`${repo}/scripts/benchmark-samples-r3.json`, JSON.stringify({ round: 3, samples }));
  writeFileSync(`${repo}/scripts/benchmark-signals-r3.json`, JSON.stringify({ computedAt: 'c0ffee', notComputable: [], proxies: [], totals: {}, tickets: [] }));
  const bench = `${t}/accord-bench`;
  mkdirSync(bench, { recursive: true });
  writeFileSync(`${bench}/round-r3.json`, JSON.stringify(state));
  const home = `${t}/home`;
  mkdirSync(home, { recursive: true });
  const cmd = (...args: string[]) => {
    const r = spawnSync(process.execPath, [script, '--round', 'r3', ...args], { cwd: repo, encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home }, maxBuffer: 64 * 1024 * 1024 });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, lines: r.stdout.split('\n') };
  };
  return { repo, bench, cmd };
}

// ---- Task 1: the scout part's table and proposal reach round-r3.md and its JSON ----

it('risk:calculation the report writes round-r3.md and round-r3.json from the bench state, with the scout table and its proposal (10.1-ac-8, D-06)', async () => {
  await withTmp(async (t) => {
    const def = defOf({ scout: ['haiku low', 'haiku high'] });
    const state = scoutState({ 'haiku low': [5, 5, 5, 5], 'haiku high': [3, 3, 3, 3] });
    const f = cliFixture(t, def, scoutSamples(4), state);
    const out = f.cmd();
    expect(out.stderr).toBe('');
    expect(out.status).toBe(0);
    expect(out.lines).toContain('docs/benchmark/round-r3.md');
    expect(out.lines).toContain('docs/benchmark/round-r3.json');

    const md = readFileSync(`${f.repo}/docs/benchmark/round-r3.md`, 'utf8');
    expect(md.startsWith('# Round r3 benchmark\n')).toBe(true);
    expect(md).toContain('Suggestions only: this report changes no agent definition.');
    const section = md.slice(md.indexOf('## scout'));
    expect(section).toContain('| haiku | low |');
    expect(section).toContain('| haiku | high |');
    // Faster at the same quality: the proposal names the arm, and it is the only line of its kind in the section.
    expect(md.split('\n').filter((l) => /^(Proposed: |The default stays:)/.test(l))).toEqual([expect.stringMatching(/^Proposed: haiku high/)]);

    const json = JSON.parse(readFileSync(`${f.repo}/docs/benchmark/round-r3.json`, 'utf8')) as { parts: { scout: { runs: Array<Obj & { tag: string }> } } };
    const rows = json.parts.scout.runs;
    expect(rows).toHaveLength(8);
    const one = rows.find((r) => r.tag === 'scout-1-haiku-high-1') as Obj;
    expect(one.reply).toBe('reply of haikuhigh1');
    expect(one.usage).toEqual(USAGE);
    expect(one.start).toBe(T0);
    expect(one.end).toBe(T0 + 3 * 60000);
    expect(one.check).toMatchObject({ scout: SCOUT_OK });
  });
});

it('risk:calculation the default stays, and the line says why, when the faster arm does not hold quality (10.1-ac-8, D-06)', async () => {
  await withTmp(async (t) => {
    const def = defOf({ scout: ['haiku low', 'haiku high'] });
    const worse = { check: 1, measures: { check: 1, falseClaims: 2, recall: 0.5 } };
    const state = scoutState({ 'haiku low': [5, 5, 5, 5], 'haiku high': [3, 3, 3, 3] }, { 'haiku high': [worse, SCOUT_OK, SCOUT_OK, SCOUT_OK] });
    const f = cliFixture(t, def, scoutSamples(4), state);
    expect(f.cmd().status).toBe(0);
    const md = readFileSync(`${f.repo}/docs/benchmark/round-r3.md`, 'utf8');
    expect(md).toContain('| haiku | high | 4 | does not hold |');
    expect(md).toContain('sample 1: falseClaims is 2 against the default\'s 0');
    const lines = md.split('\n').filter((l) => /^(Proposed: |The default stays:)/.test(l));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^The default stays: /);
  });
});

it('risk:calculation `--score --part scout` prints the scout section to stdout and writes no file (10.1-ac-8)', async () => {
  await withTmp(async (t) => {
    const def = defOf({ scout: ['haiku low', 'haiku high'] });
    const f = cliFixture(t, def, scoutSamples(4), scoutState({ 'haiku low': [5, 5, 5, 5], 'haiku high': [3, 3, 3, 3] }));
    const out = f.cmd('--score', '--part', 'scout');
    expect(out.status).toBe(0);
    expect(out.stdout.startsWith('## scout\n')).toBe(true);
    expect(out.stdout).toContain('Proposed: haiku high');
    expect(out.stdout).not.toContain('# Round r3 benchmark');
    expect(existsSync(`${f.repo}/docs`)).toBe(false);
    const bad = f.cmd('--score', '--part', 'planner');
    expect(bad.status).toBe(2);
  });
});

it('risk:calculation an arm with runs of 3.0, 5.0 and 4.0 wall-clock minutes shows the median 4.0 (10.1-ac-8)', async () => {
  const { partTable } = await mod();
  const def = defOf({ scout: ['haiku low'] });
  const rec = (n: number, min: number) => ({ tag: tagOf('scout', n, 'haiku low'), n, model: 'haiku', effort: 'low', minutes: min, active: min - 1, usage: USAGE, entry: { scout: SCOUT_OK } });
  const out = partTable('scout', def, [rec(1, 3), rec(2, 5), rec(3, 4)]);
  expect(out.text).toContain('| haiku | low | 3 | default | 4.0 | 3.0 |');
  expect(out.pick.stays).toBe(true);
});

// ---- Task 2: every part's own rows ----

type Add = { min?: number; active?: number; reply?: string; check?: Obj; row?: Obj; usage?: Obj };
// A row with a counted run (id = its tag) and, when given, its collected check.
function add(s: State, part: string, n: number, arm: string, o: Add = {}, tag = tagOf(part, n, arm)) {
  const row = { ...rowOf(part, n, arm, o.row), tag };
  s.rows[tag] = row;
  s.runs[tag] = run(tag, o.min ?? 4, { reply: o.reply ?? '', ...(o.usage ? { usage: o.usage } : {}) }, o.active);
  if (o.check) s.checks[tag] = { runId: tag, reason: '', ...o.check };
  return tag;
}
const FOUND = (n: number) => ({ verdict: 'found', finding: n, evidence: 'e' });
const MISSED = { verdict: 'not found', finding: null, evidence: 'e' };
const judged = (s: State, tag: string, ...slots: Obj[][]) => { s.verdicts[tag] = Object.fromEntries(slots.map((v, i) => [`k${i + 1}`, v])); };
const known = (id: string, extra: Obj = {}) => ({ id, text: `defect ${id}`, place: 'a.ts:1', from: 'review.md', kind: 'patch', truth: 'real', ...extra });
const SIG = (over: Obj = {}) => ({ sensitive: [], expected: 3, areas: ['a'], large: false, epic: false, risk: [], fires: false, firesWithoutRisk: false, ...over });
const sample = (part: string, n: number, extra: Obj = {}) => ({ n, part, ticket: 'T-1', signals: SIG(), base: '0'.repeat(40), mode: 'history', remove: [], apply: [], known: [], ...extra });
const section = (md: string, head: string) => {
  const i = md.indexOf(`\n${head}\n`);
  const rest = md.slice(i + 1);
  const j = rest.indexOf('\n## ', 3);
  return j < 0 ? rest : rest.slice(0, j);
};
const lensReply = (...rests: Array<string | null>) => rests.map((r, i) => `${i + 1}. Must — quality — thing ${i + 1} — a.ts:${i + 1}${r === null ? '' : `\n   rests on: ${r}`}`).join('\n') + '\n';

it('risk:calculation every part section holds a `fires / none` table with the arm results recomputed on each subset (10.1-ac-9, D-12)', async () => {
  const { r3Report } = await mod();
  const def = defOf({ scout: ['haiku low', 'haiku high'] });
  const s = emptyState();
  for (const n of [1, 2, 3, 4]) {
    add(s, 'scout', n, 'haiku low', { min: 5, check: { scout: SCOUT_OK } });
    add(s, 'scout', n, 'haiku high', { min: n <= 2 ? 3 : 6, check: { scout: SCOUT_OK } });
  }
  const samples = [1, 2, 3, 4].map((n) => sample('scout', n, { signals: n <= 2 ? SIG({ fires: true, large: true }) : n === 3 ? SIG() : null }));
  const md = section(r3Report(s, { def, samples }), '## scout');
  expect(md).toContain('### Split by whether a signal fires (D-12)');
  expect(md).toContain('| a signal fires | haiku | high | 2 | too few (2 common) | 3.0 |');
  expect(md).toContain('| none fires | haiku | high | 1 | too few (1 common) | 6.0 |');
  expect(md).toContain('| signals not computable | haiku | high | 1 | too few (1 common) | 6.0 |');
});

it('risk:calculation executor: a failed task test is caught by the check, a Must only the review raised is not, and the step-up minutes sit beside the single arms (10.1-ac-10, D-14)', async () => {
  const { r3Report, stepUpMinutes } = await mod();
  const def = defOf({ executor: ['sonnet high', 'sonnet medium', 'haiku high', 'opus high'] });
  const s = emptyState();
  const ok = { tests: 'pass', finished: true };
  const MUST = '1. Must — quality — a thing the review raises — a.ts:1\n   rests on: test:t#x\n';
  for (const n of [1, 2, 3, 4, 5]) {
    const d = add(s, 'executor', n, 'sonnet high', { min: 4, check: ok });
    add(s, 'executor', n, 'sonnet high', { min: 1, reply: 'No findings.\n', row: { followup: true, part: 'executor' } }, `${d}-check`);
    const m = add(s, 'executor', n, 'sonnet medium', { min: 2, check: n === 1 ? { tests: 'fail', finished: true } : ok });
    add(s, 'executor', n, 'sonnet medium', { min: 1, reply: n === 2 ? MUST : 'No findings.\n', row: { followup: true, part: 'executor' } }, `${m}-check`);
  }
  const samples = [1, 2, 3, 4, 5].map((n) => sample('executor', n, { task: n, verify: ['t.test.ts#x'] }));
  const md = section(r3Report(s, { def, samples }), '## executor');
  expect(md).toContain('| 1 | sonnet medium | its task tests fail where the default passes | check caught: yes, default held: yes |');
  expect(md).toContain("| 2 | sonnet medium | its review finds 1 Musts against the default's 0 | check caught: no (review only), default held: yes |");
  // Sample 1 stepped up (2 + 4 minutes), the other four stayed (2 each): 14 for the ladder, 10 for the lower arm alone, 20 for the default alone.
  expect(md).toContain('| sonnet medium | sonnet high | 5 | 1 | 14.0 | 10.0 | 20.0 | 1 |');
  const up = stepUpMinutes([{ n: 1, lowMinutes: 2, upMinutes: 4, checkFailed: true }, { n: 2, lowMinutes: 2, upMinutes: 4, checkFailed: false }]);
  expect(up).toMatchObject({ samples: 2, steppedUp: 1, ladderTotal: 8, lowTotal: 4, upTotal: 8 });
});

it('risk:calculation executor: the opus row sits beside the default on a failed sample, and with none failed the section says the round cannot tell (10.1-ac-10, D-15, D-20)', async () => {
  const { r3Report } = await mod();
  const def = defOf({ executor: ['sonnet high', 'opus high'] });
  const samples = [1, 2, 3, 4].map((n) => sample('executor', n, { task: n, verify: ['t.test.ts#x'] }));
  const build = (failAt: number | null) => {
    const s = emptyState();
    for (const n of [1, 2, 3, 4]) {
      const d = add(s, 'executor', n, 'sonnet high', { min: 4, check: { tests: n === failAt ? 'fail' : 'pass', finished: true } });
      add(s, 'executor', n, 'sonnet high', { min: 1, reply: n === failAt ? lensReply('test:t#x') : 'No findings.\n', row: { followup: true, part: 'executor' } }, `${d}-check`);
    }
    return s;
  };
  // No failed sample: the sentence, and the start state.
  const none = section(r3Report(build(null), { def, samples }), '## executor');
  expect(none).toContain('No sample failed at the default arm, so this round cannot tell whether opus brings more.');
  expect(none).toContain("starts from the task's start commit");
  // Sample 3 failed at the default: opus ran there, its tests pass, its review raised nothing.
  const s = build(3);
  const o = add(s, 'executor', 3, 'opus high', { min: 7, check: { tests: 'pass', finished: true }, row: { stepUp: true, when: 'sonnet high', of: tagOf('executor', 3, 'sonnet high') } });
  add(s, 'executor', 3, 'opus high', { min: 2, reply: 'No findings.\n', row: { followup: true, part: 'executor' } }, `${o}-check`);
  const md = section(r3Report(s, { def, samples }), '## executor');
  expect(md).not.toContain('this round cannot tell whether opus brings more');
  expect(md).toContain('| 3 | sonnet high (default) | fail | 1 | 0 | 4.0 |');
  expect(md).toContain('| 3 | opus high | pass | 0 | 0 | 7.0 |');
  expect(md).toContain("starts from the task's start commit");
});

it("risk:calculation a checking arm's Musts and Shoulds with no `rests on:` line are counted, and the known defects it found without one are listed (10.1-ac-11, D-16)", async () => {
  const { r3Report } = await mod();
  const def = defOf({ reviewer: ['sonnet high'] });
  const s = emptyState();
  // Finding 1 has a ground, finding 2 (the known defect's) has none, finding 3 is a Should with none.
  const reply = '1. Must — quality — thing 1 — a.ts:1\n   rests on: test:t#x\n2. Must — quality — the known defect — a.ts:9\n3. Should — quality — a style point — a.ts:3\n';
  const tag = add(s, 'reviewer', 1, 'sonnet high', { min: 4, reply });
  judged(s, tag, [FOUND(2), FOUND(2), FOUND(2)]);
  const samples = [sample('reviewer', 1, { lens: 'quality', lensBy: 'text', known: [known('K1')] })];
  const md = section(r3Report(s, { def, samples }), '## reviewer');
  expect(md).toContain('- sonnet high: Musts with no rests on: 1 of 2, Shoulds with no rests on: 1 of 1');
  expect(md).toContain('Known defects found with no `rests on:` line');
  expect(md).toContain('- sonnet high, sample 1: K1');
});

function judgeFixture(falseCount: number) {
  const def = defOf({ judge: ['sonnet high', 'sonnet low'] }, { judge: { sizeFalse: 8 } });
  const s = emptyState();
  const reply = (verdict: string, kind = 'bug') => `item 1: ${kind} — ${verdict} — because\nevidence: a.ts:1\n`;
  const real = [401, 402, 403, 404];
  const falses = Array.from({ length: falseCount }, (_, i) => 1000 + i);
  const samples = [
    ...real.map((n) => sample('judge', n, { truth: 'real', expect: 'holds', known: [known(`R${n}`)] })),
    ...falses.map((n) => sample('judge', n, { truth: false, expect: 'does not hold', known: [known(`F${n}`, { truth: false })] })),
  ];
  s.falseSamples = samples.filter((x) => (x.n as number) >= 1000);
  for (const n of [...real, ...falses]) {
    const isReal = real.includes(n);
    const kind = n === 401 || n === 402 ? 'bug' : isReal ? 'style' : 'bug';
    add(s, 'judge', n, 'sonnet high', { min: 1, reply: reply(isReal ? 'holds' : 'does not hold', kind) });
    // The low arm drops real finding 401 and answers unclear on the first false finding.
    add(s, 'judge', n, 'sonnet low', { min: 1, reply: reply(n === 401 ? 'does not hold' : n === falses[0] ? 'unclear' : isReal ? 'holds' : 'does not hold', kind) });
  }
  return { def, s, samples: samples.filter((x) => (x.n as number) < 1000) };
}

it("risk:calculation the judge section gives each arm's four measures, a kind split and the loop arithmetic; with 2 false findings the benefit could not be measured (10.1-ac-12, D-17)", async () => {
  const { r3Report, loopArithmetic } = await mod();
  const { def, s, samples } = judgeFixture(2);
  const fixMinutes = { 401: 10, 402: 20, 403: 30, 404: 40 };
  const md = section(r3Report(s, { def, samples, fixMinutes }), '## judge');
  expect(md).toContain('| sonnet | low | 1 | 1 | 1 | 1.0 |');
  expect(md).toContain('| sonnet | high | 0 | 2 | 0 | 1.0 |');
  expect(md).toContain("The judge's benefit could not be measured: 2 false findings (fewer than 4).");
  // Split by the kind the default arm named the item: bug (401, 402 and the false findings) and style (403, 404).
  expect(md).toContain('| bug | sonnet low | 4 | 1 | 1 | 1 |');
  expect(md).toContain('| style | sonnet low | 2 | 0 | 0 | 0 |');
  expect(md).toContain('commit-time differences, not agent minutes');
  expect(md).toContain('as the default arm named it');

  const records = [401, 402, 403, 404].map((n) => ({ n, truth: 'real', verdict: 'holds', minutes: 1 })).concat([1000, 1001].map((n) => ({ n, truth: 'false', verdict: 'does not hold', minutes: 1 })));
  const loop = loopArithmetic(records, fixMinutes);
  // Without the judge every finding is fixed: 10+20+30+40 for the real ones, the median 30 for each false one. With it: 6 judge minutes and the fixes of the four kept.
  expect(loop).toMatchObject({ findings: 6, dropped: 2, withoutJudge: 160, withJudge: 106, difference: 54 });
});

it('risk:calculation with 4 false findings the judge section states the benefit measured instead (10.1-ac-12, D-17)', async () => {
  const { r3Report } = await mod();
  const { def, s, samples } = judgeFixture(4);
  const md = section(r3Report(s, { def, samples, fixMinutes: { 401: 10 } }), '## judge');
  expect(md).not.toContain('could not be measured');
  expect(md).toContain('4 false findings');
});

function reviewerFixture() {
  const def = defOf({ reviewer: ['sonnet high', 'sonnet medium'] });
  const s = emptyState();
  const samples: Obj[] = [];
  // Lens quality: n 1..4 (n 1 large and sensitive); lens security: n 5..8 where sonnet medium misses the known defect on 5; lens intent: n 9, 10.
  const lenses: Array<[number, string, string, Obj]> = [
    [1, 'quality', 'text', SIG({ large: true, fires: true, sensitive: [{ path: 'p', entry: 'p', area: 'interface' }] })], [2, 'quality', 'text', SIG()], [3, 'quality', 'record', SIG()], [4, 'quality', 'text', SIG()],
    [5, 'security', 'record', SIG()], [6, 'security', 'text', SIG()], [7, 'security', 'text', SIG()], [8, 'security', 'text', SIG()],
    [9, 'intent', 'record', SIG()], [10, 'intent', 'text', SIG()],
  ];
  for (const [n, lens, by, signals] of lenses) {
    samples.push(sample('reviewer', n, { lens, lensBy: by, signals, v203: lens === 'intent', known: [known(`K${n}`)] }));
    const d = add(s, 'reviewer', n, 'sonnet high', { min: 4, reply: lensReply('test:t#x') });
    judged(s, d, [FOUND(1), FOUND(1), FOUND(1)]);
    const m = add(s, 'reviewer', n, 'sonnet medium', { min: 3, reply: lensReply('test:t#x') });
    judged(s, m, n === 5 ? [MISSED, MISSED, MISSED] : [FOUND(1), FOUND(1), FOUND(1)]);
  }
  return { def, s, samples };
}

it('risk:calculation the reviewer section splits by lens (by record or by text) and by ticket kind, and names the lowest arm that holds per lens (10.1-ac-12, D-18, D-22)', async () => {
  const { r3Report } = await mod();
  const { def, s, samples } = reviewerFixture();
  const md = section(r3Report(s, { def, samples, accord: '0.25.1' }), '## reviewer');
  expect(md).toContain('| quality | 4 | 1 | 3 | sonnet medium |');
  expect(md).toContain('| security | 4 | 1 | 3 | none holds below the default |');
  expect(md).toContain('| intent | 2 | 1 | 1 | too few samples (2, at least 4 needed) |');
  expect(md).toContain('| large | sonnet | medium | 1 | too few (1 common) |');
  expect(md).toContain('| small | sonnet | medium | 9 | does not hold |');
  expect(md).toContain('| sensitive | sonnet | medium | 1 | too few (1 common) |');
  expect(md).toContain('| not sensitive | sonnet | medium | 9 | does not hold |');
  expect(md).toContain('The `ui` lens and the team lenses were not measured: this repository holds no review record under them');
  expect(md).toContain('The `edge` lens was not measured');
});

it('risk:calculation V2-03: lens both against lens intent on the same samples, else the question stays open (10.1-ac-12, V2-03)', async () => {
  const { r3Report } = await mod();
  const { def, s, samples } = reviewerFixture();
  delete def.approved;
  const without = section(r3Report(s, { def, samples }), '## reviewer');
  expect(without).toContain('V2-03 stays open: the owner did not take the runs.');
  // Sample 9 (intent, v203) has a both run that found the defect; sample 10's both run missed it.
  def.approved = { v203: true };
  for (const n of [9, 10]) {
    const b = add(s, 'reviewer', n, 'sonnet high', { min: 4, reply: lensReply('test:t#x'), row: { v203: true, lens: 'both' } }, `${tagOf('reviewer', n, 'sonnet high')}-both`);
    judged(s, b, n === 9 ? [FOUND(1), FOUND(1), FOUND(1)] : [MISSED, MISSED, MISSED]);
  }
  const md = section(r3Report(s, { def, samples }), '## reviewer');
  expect(md).toContain('| 9 | 1 | 1 | 1 |');
  expect(md).toContain('| 10 | 1 | 1 | 0 |');
  expect(md).not.toContain('V2-03 stays open');
});
