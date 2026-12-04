import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const script = join(root, 'scripts', 'benchmark.mjs');

type Arm = { model: string; effort: string; default?: boolean; when?: string };
type Part = { agent: string; route: string; arms: Arm[]; size: number; [k: string]: unknown };
type Def = { parts: Record<string, Part>; runs: number; prices: Record<string, number>; pricesAt: string; estimate: Record<string, unknown>; [k: string]: unknown };
type Est = { parts: { part: string; armRuns: number; conditionalRuns: number; judgeRuns: number; minutes: number }[] };
type R3 = {
  checkR3: (def: unknown, defaults: Record<string, { model: string; effort: string }>) => string[];
  estimateR3: (def: unknown, o?: { size?: string }) => Est;
  estimateText: (est: Est) => string;
};
const r3Mod = async () => (await import(new URL('../../../scripts/r3-round.mjs', import.meta.url).href)) as R3;

const DEFAULTS = { scout: { model: 'haiku', effort: 'low' } } as Record<string, { model: string; effort: string }>;

const scoutDef = (): Def => ({
  parts: {
    scout: {
      agent: 'accord-scout',
      route: 'scout',
      arms: [
        { model: 'haiku', effort: 'low', default: true },
        { model: 'haiku', effort: 'high' },
        { model: 'sonnet', effort: 'medium' },
        { model: 'opus', effort: 'medium', when: 'sonnet medium' },
      ],
      size: 8,
      judged: false,
    },
  },
  runs: 1,
  modelJudge: { agent: 'accord-critic', model: 'opus', effort: 'high', runs: 3 },
  prices: { haiku: 1, sonnet: 20, opus: 40 },
  pricesAt: '2026-12-02',
  estimate: {
    medians: {
      scout: {
        'haiku low': { min: 2.8, wtok: 350000 },
        'haiku high': { min: 6.7, wtok: 800000 },
        'sonnet medium': { min: 1.5, wtok: 288000 },
        'opus medium': { min: 1.5, wtok: 288000 },
      },
    },
    source: '10.1-RESEARCH.md Run and usage estimate',
    pricesNote: 'the opus factor is unverified',
    assumed: ['opus medium reuses the sonnet medium median'],
  },
});

// A folder holding only scripts/benchmark-rounds.json: no git repository, no worktree.
function withRounds(rounds: unknown, body: (dir: string) => void) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'r3-est-')));
  try {
    mkdirSync(join(dir, 'scripts'));
    writeFileSync(join(dir, 'scripts', 'benchmark-rounds.json'), JSON.stringify({ rounds }, null, 2));
    body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}
const run = (dir: string, ...args: string[]) => spawnSync(process.execPath, [script, '--round', 'r3', ...args], { cwd: dir, encoding: 'utf8' });

it('risk:calculation the estimate of a scout-only definition counts 24 arm runs, at most 8 conditional runs and no model-judge run (10.1-ac-1, D-08)', async () => {
  const { estimateR3 } = await r3Mod();
  const scout = estimateR3(scoutDef()).parts.find((p) => p.part === 'scout');
  expect(scout).toBeDefined();
  expect(scout?.armRuns).toBe(24);
  expect(scout?.conditionalRuns).toBe(8);
  expect(scout?.judgeRuns).toBe(0);
  expect(scout?.minutes).toBeCloseTo(8 * (2.8 + 6.7 + 1.5), 6);
});

it('risk:regression the dry run prints a table row starting | scout | and makes no folder (10.1-ac-1, D-08)', () => {
  withRounds({ r3: scoutDef() }, (dir) => {
    const out = run(dir, '--estimate');
    expect(out.stderr).toBe('');
    expect(out.status).toBe(0);
    expect(out.stdout).toMatch(/^\| scout \|/m);
    expect(readdirSync(dir)).toEqual(['scripts']);
    expect(readdirSync(join(dir, 'scripts'))).toEqual(['benchmark-rounds.json']);
  });
});

it('risk:regression the dry run with no r3 entry exits 2 and says so (10.1-ac-1, D-08)', () => {
  withRounds({}, (dir) => {
    const out = run(dir, '--estimate');
    expect(out.status).toBe(2);
    expect(out.stderr).toContain('no round r3 in scripts/benchmark-rounds.json');
  });
});

it('risk:regression a default arm that differs from AGENT_DEFAULTS exits 2 naming the route and both values (10.1-ac-1, D-07)', async () => {
  const def = scoutDef();
  def.parts.scout.arms = [{ model: 'haiku', effort: 'low' }, { model: 'haiku', effort: 'high', default: true }, { model: 'sonnet', effort: 'medium' }];
  const { checkR3 } = await r3Mod();
  const problems = checkR3(def, DEFAULTS);
  expect(problems.join('\n')).toMatch(/scout.*haiku high.*haiku low|scout.*haiku low.*haiku high/);
  withRounds({ r3: def }, (dir) => {
    const out = run(dir, '--estimate');
    expect(out.status).toBe(2);
    expect(out.stderr).toContain('scout');
    expect(out.stderr).toContain('haiku high');
    expect(out.stderr).toContain('haiku low');
    expect(out.stdout).toBe('');
  });
});

// ---- Task 2: the committed definition, every part, both reviewer sizes ----
type Row = { part: string; samplesNote: string; armRuns: number; conditionalRuns: number; followupRuns: number; judgeRuns: number; labelRuns: number; totalRuns: number; minutes: number; totalMinutes: number };
type Full = {
  parts: Row[];
  falseFindings: { runs: number; minutes: number } | null;
  precheck: { low: number; expected: number; high: number; without: number } | null;
  builds: { tickets: number; minutes: number } | null;
  v203: { runs: number; judgeRuns: number } | null;
  totals: { runs: number; minutes: number };
  sizes: { A: { runs: number; minutes: number }; B: { runs: number; minutes: number } };
};
const full = async (size?: string) => {
  const { estimateR3, estimateText } = await r3Mod();
  const def = (JSON.parse(readFileSync(join(root, 'scripts', 'benchmark-rounds.json'), 'utf8')) as { rounds: { r3: Def } }).rounds.r3;
  const est = estimateR3(def, { size }) as unknown as Full;
  return { def, est, text: estimateText(est as never) };
};
const part = (est: Full, name: string) => est.parts.find((p) => p.part === name) as Row;

it('risk:calculation at size A every part counts arm runs, conditional runs, follow-ups and model-judge runs from its definition (10.1-ac-1, D-08, D-14, D-17)', async () => {
  const { est } = await full();
  expect(est.parts.map((p) => p.part)).toEqual(['scout', 'verifier', 'reviewer', 'final-reviewer', 'judge', 'critic-approach', 'critic-plan', 'planner', 'executor']);
  const armRuns = Object.fromEntries(est.parts.map((p) => [p.part, p.armRuns]));
  expect(armRuns).toEqual({ scout: 24, verifier: 3, reviewer: 28, 'final-reviewer': 24, judge: 32, 'critic-approach': 24, 'critic-plan': 24, planner: 24, executor: 15 });
  expect(part(est, 'scout').conditionalRuns).toBe(8);
  expect(part(est, 'executor').conditionalRuns).toBe(5);
  expect(est.parts.filter((p) => p.conditionalRuns).map((p) => p.part)).toEqual(['scout', 'executor']);
  expect(est.parts.map((p) => p.followupRuns)).toEqual([0, 0, 0, 0, 0, 0, 0, 24, 15]);
  // three model-judge runs per judged result: critics x2, reviewer, final reviewer and verifier, 103 results (the verifier has 1 listed sample, the reviewer 7 after the owner left the edge samples out)
  expect(est.parts.map((p) => p.judgeRuns)).toEqual([0, 9, 84, 72, 0, 72, 72, 0, 0]);
  expect(est.parts.reduce((t, p) => t + p.judgeRuns, 0)).toBe(309);
  // the sample list (plan 05) names every part's samples, so each row counts listed samples
  expect(est.parts.every((p) => /^\d+ listed$/.test(p.samplesNote))).toBe(true);
});

it('risk:calculation the labelling runs are three per expected extra finding and the false-finding judge samples are their own line (10.1-ac-1, D-17)', async () => {
  const { def, est } = await full();
  const extras = (def.estimate as { extrasPerResult: Record<string, number> }).extrasPerResult;
  for (const p of est.parts) expect(p.labelRuns, p.part).toBe(Math.ceil(3 * p.armRuns * (extras[p.part] ?? 0)));
  expect(part(est, 'reviewer').labelRuns).toBeGreaterThan(0);
  expect(part(est, 'scout').labelRuns).toBe(0);
  expect(est.falseFindings?.runs).toBe(32); // 4 judge arms x 8 false findings
  for (const p of est.parts) expect(p.totalRuns, p.part).toBe(p.armRuns + p.conditionalRuns + p.followupRuns + p.judgeRuns + p.labelRuns);
});

it('risk:calculation the pre-check variant, the builds, V2-03 and the totals follow from the definition (10.1-ac-1, 10.1-ac-17)', async () => {
  const { est, text } = await full();
  expect(est.precheck).toMatchObject({ low: 62, expected: 124, high: 185, without: 309 });
  expect(est.builds).toMatchObject({ tickets: 3, minutes: 270 });
  expect(est.v203?.runs).toBe(2);
  expect(est.v203?.judgeRuns).toBe(6);
  const runs = est.parts.reduce((t, p) => t + p.totalRuns, 0) + (est.falseFindings?.runs ?? 0);
  expect(est.totals.runs).toBe(runs);
  expect(text).toContain('model judge with the pre-check: 62 to 185 runs, expected 124');
  expect(text).toMatch(/pre-check.*assumed/);
  expect(text).toContain('plan-critic-out builds: 3 tickets, about 270 agent minutes');
  expect(text).toContain('V2-03: 2 runs of the default reviewer under lens both');
  expect(text).toContain(`total runs (size A): ${runs}`);
  expect(text.match(/^\| (scout|verifier|reviewer|final-reviewer|judge|critic-approach|critic-plan|planner|executor) \|/gm)).toHaveLength(9);
});

it('risk:calculation at size B the reviewer part uses sizeB and the text prints the difference in runs and minutes from size A (10.1-ac-1, D-18)', async () => {
  const a = await full();
  const b = await full('B');
  expect(part(b.est, 'reviewer').armRuns).toBe(80);
  expect(part(b.est, 'reviewer').judgeRuns).toBe(240);
  expect(part(b.est, 'scout').armRuns).toBe(24);
  expect(b.est.totals.runs - a.est.totals.runs).toBeGreaterThan(300);
  const more = b.est.sizes.B.runs - b.est.sizes.A.runs;
  expect(b.text).toContain(`total runs (size B): ${b.est.totals.runs}`);
  expect(b.text).toContain(`size B against size A: +${more} runs`);
  expect(a.text).toContain('size B (reviewer at 20 samples) would add');
});

it('risk:regression checkR3 refuses a definition whose estimate data lacks an arm median or a follow-up median (10.1-ac-1, T-10.1-02)', async () => {
  const { def } = await full();
  const { checkR3 } = await r3Mod();
  const defaults = Object.fromEntries(Object.values(def.parts).map((p) => [p.route, p.arms.find((a) => a.default)])) as Record<string, { model: string; effort: string }>;
  const gone = structuredClone(def);
  delete (gone.estimate.medians as Record<string, Record<string, unknown>>).reviewer['sonnet low'];
  expect(checkR3(gone, defaults).join('\n')).toMatch(/reviewer.*medians.*sonnet low/);
  const noFollow = structuredClone(def);
  delete (noFollow.estimate.followup as Record<string, unknown>).planner;
  expect(checkR3(noFollow, defaults).join('\n')).toMatch(/planner.*followup/);
});
