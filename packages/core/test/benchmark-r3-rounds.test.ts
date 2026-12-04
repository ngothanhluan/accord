import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { AGENT_DEFAULTS } from '../src/index.js';

const root = fileURLToPath(new URL('../../../', import.meta.url));

type Arm = { model: string; effort: string; default?: boolean; when?: string };
type Part = { agent: string; route: string; mode?: string; arms: Arm[]; size: number; sizeB?: number; sizeFalse?: number; judged: boolean; followup?: Record<string, string>; [k: string]: unknown };
type Def = { parts: Record<string, Part>; runs: number; prices: Record<string, number>; pricesAt: string; modelJudge: Record<string, unknown>; estimate: Record<string, unknown>; defaultsAt?: Record<string, { model: string; effort: string }>; [k: string]: unknown };
type R3 = { R3_PARTS: string[]; checkR3: (def: unknown, defaults: unknown) => string[] };
type Round = { ROLES: Record<string, string>; RETIRED: string[]; NAMED_AGENTS: string[]; checkRound: (name: string, def: unknown) => string[] };

const r3Mod = async () => (await import(new URL('../../../scripts/r3-round.mjs', import.meta.url).href)) as R3;
const roundMod = async () => (await import(new URL('../../../scripts/round.mjs', import.meta.url).href)) as Round;
const committed = () => (JSON.parse(readFileSync(root + 'scripts/benchmark-rounds.json', 'utf8')) as { rounds: Record<string, Def> }).rounds;
const r3 = () => structuredClone(committed().r3);
const key = (a: Arm) => `${a.model} ${a.effort}`;

const NINE = ['scout', 'verifier', 'reviewer', 'final-reviewer', 'judge', 'critic-approach', 'critic-plan', 'planner', 'executor'];

// D-07, D-15, D-17, D-18, D-20 as the plan's first truth states them; the first arm of each list is the default.
const ARMS: Record<string, string[]> = {
  scout: ['haiku low', 'haiku high', 'sonnet medium', 'opus medium'],
  verifier: ['sonnet medium', 'sonnet low', 'haiku medium'],
  reviewer: ['sonnet high', 'sonnet medium', 'haiku high', 'sonnet low'],
  'final-reviewer': ['opus high', 'opus medium', 'sonnet high'],
  judge: ['sonnet high', 'sonnet medium', 'sonnet low', 'haiku high'],
  'critic-approach': ['opus high', 'opus medium', 'sonnet high'],
  'critic-plan': ['opus high', 'opus medium', 'sonnet high'],
  planner: ['opus high', 'opus medium', 'sonnet high'],
  executor: ['sonnet high', 'sonnet medium', 'haiku high', 'opus high'],
};

it('risk:regression the committed r3 definition passes checkR3 against AGENT_DEFAULTS (10.1-ac-2, D-07)', async () => {
  const { checkR3 } = await r3Mod();
  expect(checkR3(r3(), AGENT_DEFAULTS)).toEqual([]);
});

it('risk:regression the r3 parts are the nine agents and critic modes in run order and name no other (10.1-ac-2, D-01, D-03, D-21)', async () => {
  const { R3_PARTS } = await r3Mod();
  expect(R3_PARTS).toEqual(NINE);
  const def = r3();
  expect(Object.keys(def.parts)).toEqual(NINE);
  expect(def.parts['critic-approach'].mode).toBe('approach');
  expect(def.parts['critic-plan'].mode).toBe('plan');
  for (const [name, p] of Object.entries(def.parts)) {
    expect(p.agent, name).not.toMatch(/debugger|researcher|auditor/);
    expect(['approach', 'plan', undefined], name).toContain(p.mode);
    expect(p.mode ?? '', name).not.toMatch(/diff|split/);
    if (p.mode) expect(p.agent, name).toBe('accord-critic');
  }
});

it('risk:regression each part carries exactly the arms D-07, D-15, D-17, D-18 and D-20 settle, the default first and only the two opus arms conditional (10.1-ac-2, D-07)', () => {
  const def = r3();
  for (const name of NINE) {
    const arms = def.parts[name].arms;
    expect(arms.map(key), name).toEqual(ARMS[name]);
    expect(arms.filter((a) => a.default === true).map(key), name).toEqual([ARMS[name][0]]);
  }
  const conditional = NINE.flatMap((n) => def.parts[n].arms.filter((a) => a.when !== undefined).map((a) => `${n}: ${key(a)} when ${a.when}`));
  expect(conditional).toEqual(['scout: opus medium when sonnet medium', 'executor: opus high when sonnet high']);
});

it('risk:regression every default arm equals AGENT_DEFAULTS for the part route, reviewer.final for the final reviewer and judge for the judge (10.1-ac-2, D-07)', () => {
  const def = r3();
  expect(def.parts['final-reviewer'].route).toBe('reviewer.final');
  expect(def.parts.judge.route).toBe('judge');
  expect(def.parts.judge.agent).toBe('accord-judge');
  for (const name of NINE) {
    const p = def.parts[name];
    const d = ({ ...AGENT_DEFAULTS, ...def.defaultsAt } as Record<string, { model: string; effort: string }>)[p.route];
    expect(d, name).toBeDefined();
    expect(key(p.arms.find((a) => a.default) as Arm), name).toBe(`${d.model} ${d.effort}`);
  }
});

it('risk:regression sizes, follow-ups and the judged parts follow D-08, D-17 and D-18 (10.1-ac-2)', () => {
  const def = r3();
  expect(NINE.map((n) => def.parts[n].size)).toEqual([8, 8, 7, 8, 8, 8, 8, 8, 5]);
  expect(def.parts.reviewer.sizeB).toBe(20);
  expect(def.parts.judge.sizeFalse).toBe(8);
  expect(def.parts.planner.followup).toMatchObject({ agent: 'accord-critic', model: 'opus', effort: 'high', mode: 'plan' });
  expect(def.parts.executor.followup).toMatchObject({ agent: 'accord-reviewer', model: 'sonnet', effort: 'high', lens: 'both' });
  expect(NINE.filter((n) => def.parts[n].judged)).toEqual(['verifier', 'reviewer', 'final-reviewer', 'critic-approach', 'critic-plan']);
  expect(def.modelJudge).toMatchObject({ agent: 'accord-critic', model: 'opus', effort: 'high', runs: 3 });
});

it('risk:regression checkR3 refuses two default arms, a when naming no arm, a mode off the critic, a model with no price and an arm above the default (10.1-ac-2, D-07)', async () => {
  const { checkR3 } = await r3Mod();
  const two = r3(); two.parts.reviewer.arms[1].default = true;
  expect(checkR3(two, AGENT_DEFAULTS).join('\n')).toMatch(/reviewer.*exactly one default arm/);
  const noWhen = r3(); noWhen.parts.executor.arms[3].when = 'sonnet low';
  expect(checkR3(noWhen, AGENT_DEFAULTS).join('\n')).toMatch(/executor.*when "sonnet low".*no other arm/);
  const mode = r3(); mode.parts.reviewer.mode = 'plan';
  expect(checkR3(mode, AGENT_DEFAULTS).join('\n')).toMatch(/reviewer.*mode plan.*accord-critic/);
  const priced = r3(); delete priced.prices.haiku;
  expect(checkR3(priced, AGENT_DEFAULTS).join('\n')).toMatch(/model haiku has no positive price/);
  const above = r3(); above.parts.reviewer.arms.push({ model: 'opus', effort: 'high' });
  expect(checkR3(above, AGENT_DEFAULTS).join('\n')).toMatch(/reviewer.*opus high.*above the default.*when/);
});

it('risk:regression checkR3 refuses a default that differs from AGENT_DEFAULTS for the route, naming the route and both values (10.1-ac-2, D-07)', async () => {
  const { checkR3 } = await r3Mod();
  const moved = { ...AGENT_DEFAULTS, 'reviewer.final': { model: 'sonnet', effort: 'high' }, judge: { model: 'haiku', effort: 'high' } };
  // Without the round's own defaults (defaultsAt), every route is checked against AGENT_DEFAULTS.
  const bare = r3();
  delete bare.defaultsAt;
  const problems = checkR3(bare, moved).join('\n');
  expect(problems).toMatch(/final-reviewer.*opus high.*AGENT_DEFAULTS\.reviewer\.final.*sonnet high/);
  expect(problems).toMatch(/judge.*sonnet high.*AGENT_DEFAULTS\.judge.*haiku high/);
});

it('risk:regression round 1 and the other named rounds are untouched: ROLES and RETIRED keep their values and checkRound still accepts r2-scout (10.1-ac-2)', async () => {
  const { ROLES, RETIRED, NAMED_AGENTS, checkRound } = await roundMod();
  expect(Object.keys(ROLES)).toEqual(['accord-executor', 'accord-planner', 'accord-critic', 'accord-reviewer', 'accord-final-reviewer', 'accord-verifier', 'accord-architect', 'accord-scout']);
  expect(RETIRED).toEqual(['accord-architect']);
  expect(NAMED_AGENTS).toContain('accord-judge');
  expect(NAMED_AGENTS).not.toContain('accord-architect');
  expect(checkRound('r2-scout', committed()['r2-scout'])).toEqual([]);
  const out = spawnSync(process.execPath, [root + 'scripts/benchmark.mjs', '--round', '1', '--bogus'], { encoding: 'utf8', cwd: root });
  expect(out.status).toBe(2);
});

it('risk:regression the reviewer lists hold no edge-lens sample, the owner having left them out, and size and sizeB equal the listed counts (10.1-ac-6)', () => {
  const def = r3();
  const list = JSON.parse(readFileSync(root + 'scripts/benchmark-samples-r3.json', 'utf8')) as { samples: { n: number; part: string; lens?: string }[] };
  const reviewer = list.samples.filter((s) => s.part === 'reviewer');
  expect(reviewer.filter((s) => s.lens === 'edge')).toEqual([]);
  const listed = (key: string) => (def.parts.reviewer[key] as number[]).slice().sort((a, b) => a - b);
  expect(listed('samplesB')).toEqual(reviewer.map((s) => s.n).sort((a, b) => a - b));
  expect(listed('samples')).toEqual(reviewer.filter((s) => (s as { size?: string }).size === 'A').map((s) => s.n).sort((a, b) => a - b));
  expect(def.parts.reviewer.size).toBe(7);
  expect(def.parts.reviewer.sizeB).toBe(20);
});

it('risk:regression checkR3 reads the defaults the round measured against (defaultsAt) over AGENT_DEFAULTS, so a later accepted default does not void the round (10.1-22)', async () => {
  const { checkR3 } = await r3Mod();
  const def = r3();
  const later = { ...AGENT_DEFAULTS, reviewer: { model: 'sonnet', effort: 'low' } };
  expect(checkR3(def, later)).toEqual([]);
  const wrong = { ...def, defaultsAt: { ...def.defaultsAt, reviewer: { model: 'haiku', effort: 'low' } } };
  expect(checkR3(wrong, later)).toEqual(['part reviewer: default arm sonnet high differs from AGENT_DEFAULTS.reviewer haiku low']);
});
