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
