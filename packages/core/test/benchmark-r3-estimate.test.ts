import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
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
