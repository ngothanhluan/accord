import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const jl = (...lines: unknown[]) => lines.map((l) => JSON.stringify(l)).join('\n') + '\n';

type Sample = Record<string, unknown> & { agent: string; n: number };
type List = { round: number; samples: Sample[] };

function listOf(agents: string[]): List {
  const samples: Sample[] = [];
  for (const agent of agents) {
    for (let n = 1; n <= 5; n++) {
      const s: Sample = {
        agent, n, transcript: 'C--Work-x/S/subagents/agent-' + n + '.jsonl', ticket: 'T-' + n,
        base: 'a'.repeat(40), main: 'a'.repeat(40), root: 'C:/Work/x', elsewhere: [], files: [], pairs: [],
      };
      if (agent === 'accord-executor') { s.task = String(n); s.kind = n <= 2 ? 'plain' : 'risk'; }
      samples.push(s);
    }
  }
  return { round: 1, samples };
}

it('ac-1 every agent sample runs at its current effort and one step either side and each differing turn is flagged', async () => {
  const round = (await import(new URL('../../../scripts/round.mjs', import.meta.url).href)) as {
    EFFORTS: string[]; ROLES: Record<string, string>;
    checkSamples: (l: unknown) => string[];
    runMatrix: (l: unknown, s: unknown) => { agent: string; n: number; model: string; effort: string; current: boolean }[];
    turnFlags: (t: unknown[], w: { model: string; effort: string }) => { turn: number; field: string }[];
    flagSection: (e: unknown[]) => string;
  };
  const { readSessions } = (await import(new URL('../../../scripts/benchmark.mjs', import.meta.url).href)) as {
    readSessions: (d: string[]) => { runs: { turns: unknown[] }[] };
  };
  const agents = Object.keys(round.ROLES);
  expect(agents).not.toContain('accord-auditor');
  const list = listOf(agents);
  expect(round.checkSamples(list)).toEqual([]);
  // Fixed settings, so a later change to an agent's frontmatter does not touch this test; reviewer sits at the top of the scale, scout at the bottom.
  const settings: Record<string, { model: string; effort: string }> = {
    'accord-executor': { model: 'sonnet', effort: 'medium' }, 'accord-planner': { model: 'sonnet', effort: 'medium' },
    'accord-critic': { model: 'opus', effort: 'high' }, 'accord-reviewer': { model: 'opus', effort: 'max' },
    'accord-final-reviewer': { model: 'opus', effort: 'high' },
    'accord-verifier': { model: 'sonnet', effort: 'xhigh' }, 'accord-architect': { model: 'opus', effort: 'high' },
    'accord-scout': { model: 'haiku', effort: 'low' },
  };
  const want: Record<string, string[]> = {
    'accord-executor': ['low', 'medium', 'high'], 'accord-planner': ['low', 'medium', 'high'],
    'accord-critic': ['medium', 'high', 'xhigh'], 'accord-reviewer': ['xhigh', 'max'],
    'accord-final-reviewer': ['medium', 'high', 'xhigh'],
    'accord-verifier': ['high', 'xhigh', 'max'], 'accord-architect': ['medium', 'high', 'xhigh'],
    'accord-scout': ['low', 'medium'],
  };
  const rows = round.runMatrix(list, settings);
  expect(rows).toHaveLength(5 * Object.values(want).reduce((n, e) => n + e.length, 0));
  for (const s of list.samples) {
    const own = rows.filter((r) => r.agent === s.agent && r.n === s.n);
    expect(own.map((r) => r.effort)).toEqual(want[s.agent]);
    expect(own.every((r) => r.model === settings[s.agent].model)).toBe(true);
    expect(own.filter((r) => r.current).map((r) => r.effort)).toEqual([settings[s.agent].effort]);
  }
  const exec = { ...list, samples: list.samples.map((s) => (s.agent === 'accord-executor' ? { ...s, kind: 'plain' } : s)) };
  expect(round.checkSamples(exec).join('\n')).toContain('risk');
  expect(round.checkSamples({ ...list, samples: list.samples.filter((s) => s.agent !== 'accord-scout') }).join('\n')).toContain('accord-scout');
  expect(round.checkSamples(listOf([...agents, 'accord-debugger'])).join('\n')).toContain('accord-debugger');
  const badRoot = { ...list, samples: list.samples.map((s, i) => (i === 0 ? { ...s, root: 'work/x' } : s)) };
  expect(round.checkSamples(badRoot).join('\n')).toContain('root');

  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'bench-')));
  try {
    const folder = join(tmp, 'C--Work-y');
    const sub = join(folder, 'S', 'subagents');
    mkdirSync(sub, { recursive: true });
    writeFileSync(join(folder, 'S.jsonl'), jl({ type: 'user', message: { content: 'x' } }));
    const turn = (id: string, extra: Record<string, unknown> = {}, model = 'claude-sonnet-5-5') => ({
      type: 'assistant', timestamp: '2026-10-01T00:00:00Z', requestedModel: 'claude-sonnet-5-5', perTurnEffort: 'low', ...extra,
      message: { id, model, usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'text', text: id }] },
    });
    const meta = (d: string) => JSON.stringify({ agentType: 'accord-executor', description: d, toolUseId: 'toolu_none' });
    writeFileSync(join(sub, 'agent-r1.jsonl'), jl(turn('m1'), turn('m2', { perTurnEffort: 'medium' }), turn('m3', {}, 'claude-opus-5-5'), turn('m4', { requestedModel: 'claude-haiku-4-5' })));
    writeFileSync(join(sub, 'agent-r1.meta.json'), meta('bench r1 executor-1-low'));
    writeFileSync(join(sub, 'agent-r2.jsonl'), jl(turn('m1'), turn('m2')));
    writeFileSync(join(sub, 'agent-r2.meta.json'), meta('bench r1 executor-2-low'));
    const { runs } = readSessions([folder]);
    const byId = (id: string) => runs.find((r) => (r as unknown as { file: string }).file.endsWith(`agent-${id}.jsonl`))!;
    const want = { model: 'sonnet', effort: 'low' };
    const f1 = round.turnFlags(byId('r1').turns, want);
    expect(f1.map((f) => [f.turn, f.field])).toEqual([[2, 'perTurnEffort'], [3, 'message.model'], [4, 'requestedModel']]);
    expect(round.turnFlags(byId('r2').turns, want)).toEqual([]);
    const both = round.flagSection([{ tag: 'executor-1-low', flags: f1 }, { tag: 'executor-2-low', flags: [] }]);
    expect(both).toContain('Turns that differ from the dispatched setting: 3');
    expect(both).toContain('- executor-1-low turn 2: perTurnEffort is medium where the round dispatched low');
    expect(round.flagSection([{ tag: 'executor-2-low', flags: [] }])).toContain('Turns that differ from the dispatched setting: 0');
  } finally {
    rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
  }
}, 120_000);

it('risk:parsing a brief keeps the ticket text byte for byte while its root and refs are rewritten', async () => {
  const round = (await import(new URL('../../../scripts/round.mjs', import.meta.url).href)) as {
    rewriteBrief: (text: string, o: Record<string, unknown>) => { text: string; problems: string[] };
    stripReadPrefixes: (t: string) => string;
    dispatchTable: (rows: Record<string, unknown>[]) => string;
  };
  const ticket = '---\nid: "T-1"\n---\n\n## Intent\nRun in C:/Work/accord on `main` and `t/T-1`.\n';
  const tail = 'Work in C:\\Work\\accord-ln7\\src, branch t/T-1, and never touch C:/Work/accord. Run `git diff origin/main...HEAD`. The main session keeps function main( in domain.ts.\n';
  const prompt = 'Repository root: C:/Work/accord-ln7\n' + ticket + '\n---\n\n' + tail;
  const S = 'a'.repeat(40);
  const W = 'C:/Work/accord-bench/wt/reviewer-1';
  const A = 'C:/Work/accord-bench/absent/1';
  const paths = [['C:/Work/accord-ln7', W], ['C:/Work/accord', A]];
  const check = { bench: 'C:/Work/accord-bench', allowed: [] as string[] };
  const pairs = [['origin/main', S], ['t/T-1', S], ['HEAD', S]];

  const r = round.rewriteBrief(prompt, { ticket, paths, pairs, check });
  expect(r.problems).toEqual([]);
  const head = 'Repository root: ' + W + '\n';
  expect(r.text.startsWith(head)).toBe(true);
  expect(r.text.indexOf(ticket)).toBe(head.length);
  expect(r.text.endsWith('Work in C:\\Work\\accord-bench\\wt\\reviewer-1\\src, branch ' + S + ', and never touch ' + A + '. Run `git diff ' + S + '...' + S + '`. The main session keeps function main( in domain.ts.\n')).toBe(true);

  const none = round.rewriteBrief(prompt, { ticket, paths, pairs: [], check });
  expect(none.problems).toHaveLength(3);
  for (const w of ['origin/main', 'HEAD', 't/T-1']) expect(none.problems.filter((p) => p.includes(w))).toHaveLength(1);

  const one = round.rewriteBrief(prompt, { ticket, paths: [paths[0]], pairs, check });
  expect(one.problems).toEqual(['absolute path C:/Work/accord outside the bench root is left in the brief']);

  const w = round.rewriteBrief(prompt, { ticket, paths, pairs: [['origin/main', S], ['t/T-1', 'bench/executor-1-low']], check: { bench: 'C:/Work/accord-bench', allowed: ['HEAD', 'bench/executor-1-low'] } });
  expect(w.problems).toEqual([]);
  expect(w.text).toContain('branch bench/executor-1-low,');
  expect(w.text).toContain('git diff ' + S + '...HEAD`');

  const changed = round.rewriteBrief(prompt.replace('## Intent', '## Intent!'), { ticket, paths, pairs, check });
  expect(changed.problems).toHaveLength(1);
  expect(changed.problems[0]).toContain('does not hold the ticket at base byte for byte');

  expect(round.stripReadPrefixes('     1\tone\n     2\ttwo\n<system-reminder>\nx\n')).toBe('one\ntwo');
  const t = round.dispatchTable([{ tag: 'executor-1-low', agent: 'accord-executor', model: 'sonnet', effort: 'low', prompt: 'C:/b/x.md', judge: { agent: 'accord-reviewer', model: 'opus', effort: 'high' } }]);
  expect(t).toContain('| description | subagent_type | model | effort | prompt file | judge |');
  expect(t).toContain('| bench r1 executor-1-low | accord-executor | sonnet | low | C:/b/x.md | accord-reviewer opus high |');
});

it('ac-2 a run holds only when it is no worse than the current effort on the same sample', async () => {
  const r = (await import(new URL('../../../scripts/round.mjs', import.meta.url).href)) as {
    runMatrix: (l: unknown, s: unknown) => { agent: string; current: boolean; judge: { agent: string; model: string; effort: string } | null }[];
    holds: (a: string, o: Record<string, unknown>) => boolean | null;
    parseVerdict: (k: string, t: string, n: number) => unknown;
    mustsOf: (a: string, report: string, verification?: string) => string[];
    judgeBrief: (k: string, o: Record<string, unknown>) => string;
  };
  const { agentSettings } = (await import(new URL('../../../scripts/benchmark.mjs', import.meta.url).href)) as {
    agentSettings: (repo: string) => Record<string, { model: string; effort: string }>;
  };
  const { holds } = r;
  for (const [agent, key] of [['accord-executor', 'suite'], ['accord-planner', 'gate']] as const) {
    expect(holds(agent, { current: false, [key]: true, verdict: { must: 1 }, currentVerdict: { must: 1 } })).toBe(true);
    expect(holds(agent, { current: false, [key]: false, verdict: { must: 1 }, currentVerdict: { must: 1 } })).toBe(false);
    expect(holds(agent, { current: false, [key]: true, verdict: { must: 2 }, currentVerdict: { must: 1 } })).toBe(false);
    expect(holds(agent, { current: false, [key]: true, verdict: null, currentVerdict: { must: 1 } })).toBe(null);
    expect(holds(agent, { current: true, [key]: true })).toBe(true);
    expect(holds(agent, { current: true, [key]: false })).toBe(false);
  }
  for (const agent of ['accord-critic', 'accord-reviewer', 'accord-final-reviewer', 'accord-verifier']) {
    expect(holds(agent, { current: false, verdict: { same: [true, true], newMusts: 0 } })).toBe(true);
    expect(holds(agent, { current: false, verdict: { same: [true, false], newMusts: 0 } })).toBe(false);
    expect(holds(agent, { current: false, verdict: { same: [], newMusts: 3 } })).toBe(true);
    expect(holds(agent, { current: false })).toBe(null);
    expect(holds(agent, { current: true })).toBe(true);
  }
  for (const agent of ['accord-architect', 'accord-scout']) {
    expect(holds(agent, { current: false, verdict: { wrongFacts: 0 } })).toBe(true);
    expect(holds(agent, { current: false, verdict: { wrongFacts: 1 } })).toBe(false);
    expect(holds(agent, { current: true, verdict: { wrongFacts: 1 } })).toBe(false);
  }

  expect(r.parseVerdict('must', 'findings\n1. Must — x\nMust findings: 1\n', 0)).toEqual({ must: 1 });
  expect(r.parseVerdict('match', 'M1: same\nM2: missed\nnew Musts: 1\n', 2)).toEqual({ same: [true, false], newMusts: 1 });
  expect(r.parseVerdict('match', 'M1: same\nnew Musts: 1\n', 2)).toBe(null);
  expect(r.parseVerdict('fact', 'wrong facts: 0\n', 0)).toEqual({ wrongFacts: 0 });
  for (const k of ['must', 'match', 'fact']) expect(r.parseVerdict(k, '', 0)).toBe(null);

  expect(r.mustsOf('accord-critic', '1. Must — a\n2. Should — b\n3. **Must** — c\n')).toEqual(['1. Must — a', '3. **Must** — c']);
  expect(r.mustsOf('accord-verifier', '', '## @ac-1\nResult: pass\n\n## @ac-2\nResult: fail\n\n## @ac-3\nResult: blocked\n')).toEqual(['@ac-2 fail', '@ac-3 blocked']);

  const list = JSON.parse(readFileSync(join(root, 'scripts', 'benchmark-samples.json'), 'utf8'));
  const rows = r.runMatrix(list, agentSettings(root));
  const finding = ['accord-critic', 'accord-reviewer', 'accord-final-reviewer', 'accord-verifier'];
  for (const row of rows) {
    expect(row.judge === null).toBe(finding.includes(row.agent) && row.current);
    if (row.judge) {
      expect(row.judge.model).toBe('opus');
      expect(row.judge.effort).toBe('high');
      expect(row.judge.agent).toBe(row.agent === 'accord-executor' ? 'accord-reviewer' : 'accord-critic');
    }
  }

  const base = { agent: 'accord-reviewer', ticket: 't.md', worktree: 'w', base: 'b', reference: ['1. Must — a'], report: 'r' };
  const m = r.judgeBrief('match', base);
  expect(m).toContain('M1: 1. Must — a');
  expect(m).toContain('exactly `M<k>: same` or `M<k>: missed`');
  expect(m).toContain('new Musts: <n>');
  expect(r.judgeBrief('must', base)).toContain('Must findings: <n>');
  expect(r.judgeBrief('fact', base)).toContain('wrong facts: <n>');
  const v = r.judgeBrief('match', { ...base, agent: 'accord-verifier', reference: ['@ac-2 fail'] });
  expect(v).toContain('M1: @ac-2 fail');
  expect(v).toContain('marked that criterion fail or blocked');
});

it('risk:regression the report lists each run whose suite was green only after a re-run', async () => {
  const round = (await import(new URL('../../../scripts/round.mjs', import.meta.url).href)) as {
    report: (r: unknown[], s: unknown, o: { flags: unknown[]; unjudged: unknown[]; compliance: string }) => string;
  };
  const mk = (n: number, rerun?: { files: string[]; ok: boolean }, held: boolean | null = true) => ({
    tag: `accord-executor-${n}-low`, agent: 'accord-executor', n, kind: 'plain', effort: 'low', current: true, held, ms: 1,
    usage: { input: 1, cacheRead: 1, cacheWrite: 1, output: 1, estimated: false }, verdict: null, ...(rerun ? { rerun } : {}),
  });
  const settings = { 'accord-executor': { model: 'sonnet', effort: 'low' } };
  const out = { flags: [], unjudged: [], compliance: '## Compliance\n' };
  const text = round.report([mk(1), mk(2, { files: ['a.test.ts', 'b.test.ts'], ok: true }), mk(3, { files: [], ok: true }), mk(4, { files: ['a.test.ts'], ok: true }, false), mk(5, { files: ['a.test.ts'], ok: true }, null)], settings, out);
  const sec = text.split(/^(?=## )/m).find((s) => s.startsWith('## Holds that rest on a re-run'))!.split('\n').slice(1).filter(Boolean);
  expect(sec).toEqual(['- accord-executor-2-low: re-ran a.test.ts, b.test.ts', '- accord-executor-3-low: re-ran the full suite']);
  expect(round.report([mk(1)], settings, out)).toContain('## Holds that rest on a re-run\n\nNone.');
});

it('ac-3 the report suggests an effort for each agent and changes no agent definition', async () => {
  type R = { tag: string; agent: string; n: number; kind: string | null; effort: string; current: boolean; held: boolean | null; ms: number; usage: Record<string, unknown>; verdict: unknown; reference?: number };
  const round = (await import(new URL('../../../scripts/round.mjs', import.meta.url).href)) as {
    suggest: (r: R[], s: unknown) => Record<string, { current: string; suggested: string; heldAll: string[] }>;
    report: (r: R[], s: unknown, o: { flags: unknown[]; unjudged: unknown[]; compliance: string }) => string;
  };
  const { writeReport } = (await import(new URL('../../../scripts/benchmark.mjs', import.meta.url).href)) as { writeReport: (root: string, text: string) => string };
  const settings = { 'accord-executor': { model: 'sonnet', effort: 'medium' }, 'accord-critic': { model: 'opus', effort: 'high' }, 'accord-scout': { model: 'haiku', effort: 'low' } };
  const mk = (agent: string, effort: string, over: (n: number) => Partial<R> = () => ({})): R[] =>
    [1, 2, 3, 4, 5].map((n) => ({
      tag: `${agent}-${n}-${effort}`, agent, n, effort, current: effort === settings[agent as keyof typeof settings].effort,
      kind: agent === 'accord-executor' ? ([1, 3, 5].includes(n) ? 'plain' : 'risk') : null, held: true, ms: 60_000,
      usage: { input: 1, cacheRead: 1, cacheWrite: 1, output: 1, estimated: false }, verdict: null, ...over(n),
    }));
  const build = (low: (n: number) => Partial<R> = () => ({}), high: (n: number) => Partial<R> = () => ({})) => [
    ...mk('accord-executor', 'low', (n) => ({ ms: 120_000, usage: { input: 100, cacheRead: 200, cacheWrite: 30, output: 40, estimated: n === 1 }, ...low(n) })),
    ...mk('accord-executor', 'medium', () => ({ verdict: { must: 1 } })),
    ...mk('accord-executor', 'high', (n) => ({ verdict: { must: n === 2 ? 0 : 1 } })),
    ...mk('accord-critic', 'medium', (n) => ({ held: n !== 5 })),
    ...mk('accord-critic', 'high', (n) => ({ reference: n === 4 ? 0 : 1, ...high(n) })),
    ...mk('accord-critic', 'xhigh', (n) => (n === 3 ? { verdict: { same: [true], newMusts: 1 } } : { verdict: { same: [], newMusts: 0 } })),
    ...mk('accord-scout', 'low'), ...mk('accord-scout', 'medium'),
  ];
  const section = (t: string, h: string) => t.split(/^(?=## )/m).find((s) => s.startsWith(h))!.split('\n').slice(1).filter(Boolean);
  const out = { flags: [], unjudged: [], compliance: '## Compliance\n' };

  const text = round.report(build(), settings, out);
  expect(text).toContain('| agent | effort | runs | runs held | median min | median input | median cache read | median cache write | median output |');
  expect(text).toContain('| accord-executor | low | 5 | 5 | 2.0 | 100 | 200 | 30 | ~40 |');
  expect(text).toContain('| accord-critic | medium | 5 | 4 |');
  for (const row of ['| accord-executor | sonnet | medium | low |', '| accord-critic | opus | high | high |', '| accord-scout | haiku | low | low |',
    'accord-scout: every effort tried held on all 5 samples; nothing below low was measured.',
    'accord-executor: every effort tried held on all 5 samples; nothing below low was measured.']) expect(text).toContain(row);
  expect(section(text, '## Higher effort did better')).toEqual([
    '- accord-executor sample 2 (high): the judge found 0 Must findings where the current run had 1',
    '- accord-critic sample 3 (xhigh): reported 1 Must the current run missed']);
  expect(section(text, '## Samples that held at every effort by default')).toEqual(['- accord-critic sample 4: the current-effort run reported no Must, so every effort held there by default.']);
  expect(section(text, '## Samples not held')).toEqual(['- accord-critic medium: sample 5']);
  expect(text).toContain('Turns that differ from the dispatched setting: 0');
  expect(text).toContain('## Compliance');
  const all1 = build(undefined, () => ({ reference: 1 }));
  expect(section(round.report(all1, settings, out), '## Samples that held at every effort by default')).toEqual(['None.']);

  const worse = round.report(build((n) => (n === 2 || n === 4 ? { held: false } : {})), settings, out);
  expect(section(worse, '## Samples not held')).toEqual(['- accord-executor low: sample 2 (risk), sample 4 (risk)', '- accord-critic medium: sample 5']);

  const noHigh = build(undefined, (n) => (n === 1 ? { held: false } : {}));
  expect(round.suggest(noHigh, settings)['accord-critic']).toEqual({ current: 'high', suggested: 'high', heldAll: ['xhigh'] });
  expect(round.report(noHigh, settings, out)).toContain('accord-critic: held on all 5 samples only at xhigh.');
  const none = noHigh.map((r) => (r.agent === 'accord-critic' && r.effort === 'xhigh' && r.n === 1 ? { ...r, held: false } : r));
  expect(round.report(none, settings, out)).toContain('accord-critic: no effort tried held on all 5 samples.');

  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'bench-')));
  try {
    mkdirSync(join(dir, '.claude', 'agents'), { recursive: true });
    mkdirSync(join(dir, 'packages', 'core', 'agents'), { recursive: true });
    writeFileSync(join(dir, '.claude', 'agents', 'accord-executor.md'), 'a');
    writeFileSync(join(dir, 'packages', 'core', 'agents', 'executor.md'), 'b');
    const list = () => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(dir.length + 1).replace(/\\/g, '/')).sort();
    const before = list();
    const written = writeReport(dir, text);
    expect(written).toBe('docs/benchmark/round-1.md');
    expect(list()).toEqual([...before, 'docs/benchmark/round-1.md'].sort());
    expect(readFileSync(join(dir, '.claude', 'agents', 'accord-executor.md'), 'utf8')).toBe('a');
    expect(readFileSync(join(dir, 'packages', 'core', 'agents', 'executor.md'), 'utf8')).toBe('b');
    expect(readFileSync(join(dir, written), 'utf8')).toBe(text);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});

it('risk:complex-branching runs and judges are matched by tag and every tag with no run or two runs is named', async () => {
  type Run = { desc: string; sends: unknown[] };
  const { matchRuns } = (await import(new URL('../../../scripts/round.mjs', import.meta.url).href)) as {
    matchRuns: (rows: unknown[], runs: Run[], o: { judges: boolean }) => {
      runs: Map<string, Run>; judges: Map<string, Run>; missing: string[]; duplicate: string[]; notFresh: string[]; extra: Run[];
    };
  };
  const judge = { agent: 'accord-reviewer', model: 'opus', effort: 'high' };
  const rows = [
    { tag: 'executor-1-low', judge },
    { tag: 'critic-1-high', judge: null },
    { tag: 'critic-1-xhigh', judge },
  ];
  const run = (desc: string, sends: unknown[] = []): Run => ({ desc, sends });
  const first = run('bench r1 executor-1-low');
  const jA = run('bench r1 executor-1-low judge');
  const jC = run('bench r1 critic-1-xhigh judge', [{ message: 'again' }]);
  const jB = run('bench r1 critic-1-high judge');
  const runs = [first, run('bench r1 critic-1-high'), run('bench r1 critic-1-high'), jA, jC, jB];

  const a = matchRuns(rows, runs, { judges: false });
  expect(a.missing).toEqual(['bench r1 critic-1-xhigh']);
  expect(a.duplicate).toEqual(['bench r1 critic-1-high (2 runs)']);
  expect(a.runs.get('executor-1-low')).toBe(first);

  const b = matchRuns(rows, runs, { judges: true });
  expect(b.missing).toEqual(['bench r1 critic-1-xhigh']);
  expect(b.duplicate).toEqual(['bench r1 critic-1-high (2 runs)']);
  expect(b.judges.get('executor-1-low')).toBe(jA);
  expect(b.notFresh).toEqual(['critic-1-xhigh']);
  expect(b.extra).toEqual([jB]);

  const c = matchRuns(rows, runs.filter((r) => r !== jA), { judges: true });
  expect(c.missing).toEqual(['bench r1 executor-1-low judge', 'bench r1 critic-1-xhigh']);
});

it('risk:complex-branching a finding run holds by default when the reference holds nothing, and a verdict missing its new Musts line still gives same and missed', async () => {
  const r = (await import(new URL('../../../scripts/round.mjs', import.meta.url).href)) as {
    holds: (a: string, o: Record<string, unknown>) => boolean | null;
    parseVerdict: (k: string, t: string, n: number) => unknown;
  };
  for (const agent of ['accord-critic', 'accord-reviewer', 'accord-final-reviewer', 'accord-verifier']) {
    expect(r.holds(agent, { current: false, reference: 0 })).toBe(true);
    expect(r.holds(agent, { current: false, reference: 1 })).toBe(null);
    expect(r.holds(agent, { current: false, reference: 1, verdict: { same: [false], newMusts: null } })).toBe(false);
  }
  expect(r.parseVerdict('match', 'M1: same\nM2: missed\n', 2)).toEqual({ same: [true, false], newMusts: null });
});

it('risk:complex-branching an exit 1 is a quality failure and any other failure of the check is not judged', async () => {
  const { exitState } = (await import(new URL('../../../scripts/round.mjs', import.meta.url).href)) as {
    exitState: (e: unknown, what: string) => { ok: boolean } | { env: string };
  };
  expect(exitState(null, 'suite')).toEqual({ ok: true });
  expect(exitState({ status: 1 }, 'suite')).toEqual({ ok: false });
  expect(exitState({ status: 2, stderr: 'no cli.js' }, 'gate plan')).toEqual({ env: 'gate plan exited 2: no cli.js' });
  expect(exitState({ code: 'ENOENT', message: 'spawn x' }, 'suite')).toEqual({ env: 'suite could not run: spawn x' });
  expect(exitState({ status: 127 }, 'suite')).toEqual({ env: 'suite exited 127: ' });
});

it('risk:regression a run or judge dispatched under another agent or with another prompt is not scored as the row', async () => {
  const { runProblem } = (await import(new URL('../../../scripts/round.mjs', import.meta.url).href)) as {
    runProblem: (row: unknown, run: unknown, o: { judge?: boolean; read: (p: string) => string | undefined }) => string | null;
  };
  const row = { tag: 'executor-1-low', agent: 'accord-executor', prompt: 'C:/b/briefs/executor-1-low.md', judge: { agent: 'accord-reviewer' } };
  const files: Record<string, string> = { 'C:/b/briefs/executor-1-low.md': 'brief\n', 'C:/b/briefs/executor-1-low-judge.md': 'judge brief\n' };
  const read = (p: string) => files[p];
  const run = (agent: string, prompt: string) => ({ agent, dispatch: { prompt } });
  expect(runProblem(row, run('accord-executor', 'brief'), { read })).toBe(null);
  expect(runProblem(row, run('accord-executor', 'see C:\\b\\briefs\\executor-1-low.md'), { read })).toBe(null);
  expect(runProblem(row, run('accord-reviewer', 'brief'), { read })).toContain('accord-reviewer');
  expect(runProblem(row, run('accord-executor', 'brief, edited'), { read })).toContain('prompt');
  expect(runProblem(row, { agent: 'accord-executor', dispatch: null }, { read })).toContain('prompt');
  expect(runProblem(row, run('accord-reviewer', 'judge brief'), { read, judge: true })).toBe(null);
  expect(runProblem(row, run('accord-critic', 'judge brief'), { read, judge: true })).toContain('accord-critic');
  expect(runProblem(row, run('accord-reviewer', 'brief'), { read, judge: true })).toContain('prompt');
});

it('risk:regression a run dispatched before its worktree was prepared is superseded, and a row with no preparation time counts every run', async () => {
  type Run = { desc: string; dispatch: { ts: number }; sends: unknown[] };
  const { matchRuns } = (await import(new URL('../../../scripts/round.mjs', import.meta.url).href)) as {
    matchRuns: (rows: unknown[], runs: Run[], o: { judges: boolean }) => { runs: Map<string, Run>; missing: string[]; duplicate: string[]; superseded: Run[] };
  };
  const run = (desc: string, ts: number): Run => ({ desc, dispatch: { ts }, sends: [] });
  const rows = [{ tag: 'critic-1-low', judge: null, prepared: 1000 }, { tag: 'critic-2-low', judge: null }];
  const old = run('bench r1 critic-1-low', 500);
  const fresh = run('bench r1 critic-1-low', 1500);
  const unaffected = [run('bench r1 critic-2-low', 1), run('bench r1 critic-2-low', 9999)];

  const a = matchRuns(rows, [old, fresh, unaffected[0]], { judges: false });
  expect(a.runs.get('critic-1-low')).toBe(fresh);
  expect(a.superseded).toEqual([old]);
  expect(a.duplicate).toEqual([]);
  expect(a.runs.get('critic-2-low')).toBe(unaffected[0]);

  // only superseded runs: nothing counted yet
  expect(matchRuns(rows, [old, unaffected[0]], { judges: false }).missing).toEqual(['bench r1 critic-1-low']);
  // two counted runs for one tag, and two runs for a row with no time, are still a duplicate
  expect(matchRuns(rows, [old, fresh, run('bench r1 critic-1-low', 2000), unaffected[0]], { judges: false }).duplicate).toEqual(['bench r1 critic-1-low (2 runs)']);
  expect(matchRuns(rows, [fresh, ...unaffected], { judges: false }).duplicate).toEqual(['bench r1 critic-2-low (2 runs)']);
});

it('risk:regression a judge dispatched before its brief changed is superseded, and an unchanged brief keeps its judge counted', async () => {
  type Run = { desc: string; dispatch: { ts: number }; sends: unknown[] };
  const { matchRuns } = (await import(new URL('../../../scripts/round.mjs', import.meta.url).href)) as {
    matchRuns: (rows: unknown[], runs: Run[], o: { judges: boolean }) => { judges: Map<string, Run>; duplicate: string[]; superseded: Run[] };
  };
  const { writeJudgeBrief } = (await import(new URL('../../../scripts/benchmark.mjs', import.meta.url).href)) as {
    writeJudgeBrief: (file: string, text: string, row: { judgeBriefAt?: number }, now?: number) => void;
  };
  const judge = { agent: 'accord-reviewer', model: 'opus', effort: 'high' };
  const run = (desc: string, ts: number): Run => ({ desc, dispatch: { ts }, sends: [] });

  // (a) two judges for one row, the older dispatched before the brief changed
  const older = run('bench r1 x-1-low judge', 1500);
  const newer = run('bench r1 x-1-low judge', 2500);
  const m = matchRuns([{ tag: 'x-1-low', judge, prepared: 1000, judgeBriefAt: 2000 }], [older, newer], { judges: true });
  expect(m.judges.get('x-1-low')).toBe(newer);
  expect(m.superseded).toEqual([older]);
  expect(m.duplicate).toEqual([]);

  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'bench-')));
  try {
    const file = join(tmp, 'x-1-low-judge.md');
    // (b) the same text twice: the stored time and the brief stay, so a judge dispatched between them stays counted
    const row: { judgeBriefAt?: number } = {};
    writeJudgeBrief(file, 'brief', row, 100);
    writeJudgeBrief(file, 'brief', row, 200);
    expect(row.judgeBriefAt).toBe(100);
    expect(readFileSync(file, 'utf8')).toBe('brief');
    expect(matchRuns([{ tag: 'x-1-low', judge, judgeBriefAt: 100 }], [run('bench r1 x-1-low judge', 150)], { judges: true }).judges.size).toBe(1);
    writeJudgeBrief(file, 'changed', row, 300);
    expect(row.judgeBriefAt).toBe(300);
    // (c) a brief file already there with the same text and a row with no stored time: none is stored
    const bare: { judgeBriefAt?: number } = {};
    writeJudgeBrief(file, 'changed', bare, 400);
    expect(bare.judgeBriefAt).toBeUndefined();
    expect(matchRuns([{ tag: 'x-1-low', judge }], [run('bench r1 x-1-low judge', 1)], { judges: true }).judges.size).toBe(1);
  } finally {
    rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
  }
}, 120_000);

it('risk:data-loss a second --plan keeps the judge brief time a row already has', async () => {
  const { carryJudgeBriefs } = (await import(new URL('../../../scripts/round.mjs', import.meta.url).href)) as {
    carryJudgeBriefs: (rows: { tag: string; judgeBriefAt?: number }[], old: { tag: string; judgeBriefAt?: number }[]) => void;
  };
  const rows = [{ tag: 'a' }, { tag: 'b' }, { tag: 'c', judgeBriefAt: 7 }];
  carryJudgeBriefs(rows, [{ tag: 'a', judgeBriefAt: 5 }, { tag: 'b' }, { tag: 'c', judgeBriefAt: 1 }]);
  expect(rows).toEqual([{ tag: 'a', judgeBriefAt: 5 }, { tag: 'b' }, { tag: 'c', judgeBriefAt: 7 }]);
});

it('risk:regression the report appends the measurement notes verbatim, or None.', async () => {
  const round = (await import(new URL('../../../scripts/round.mjs', import.meta.url).href)) as {
    report: (r: unknown[], s: unknown, o: { flags: unknown[]; unjudged: unknown[]; compliance: string; notes?: string }) => string;
  };
  const out = { flags: [], unjudged: [], compliance: '## Compliance\n' };
  expect(round.report([], {}, { ...out, notes: 'Two verifier-high runs hung.\n' })).toContain('## Measurement notes\n\nTwo verifier-high runs hung.\n');
  expect(round.report([], {}, out)).toContain('## Measurement notes\n\nNone.');
});

it('risk:regression the benchmark skips a retired agent whose rendered file is gone and still needs every other agent file', async () => {
  const { ROLES, RETIRED, runMatrix } = (await import(new URL('../../../scripts/round.mjs', import.meta.url).href)) as {
    ROLES: Record<string, string>; RETIRED: string[];
    runMatrix: (l: unknown, s: unknown) => { agent: string }[];
  };
  const { agentSettings } = (await import(new URL('../../../scripts/benchmark.mjs', import.meta.url).href)) as {
    agentSettings: (repo: string) => Record<string, { model: string; effort: string }>;
  };
  const others = Object.keys(ROLES).filter((a) => a !== 'accord-architect');
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'bench-')));
  try {
    const dir = join(tmp, '.claude', 'agents');
    mkdirSync(dir, { recursive: true });
    const text = '---\nmodel: opus\neffort: high\n---\n';
    for (const a of others) writeFileSync(join(dir, `${a}.md`), text);
    expect(RETIRED).toEqual(['accord-architect']);
    expect(Object.keys(agentSettings(tmp)).sort()).toEqual([...others].sort());
    const rows = runMatrix(listOf(Object.keys(ROLES)), agentSettings(tmp));
    expect(rows.some((r) => r.agent === 'accord-architect')).toBe(false);
    expect(rows).toHaveLength(5 * 3 * others.length);
    writeFileSync(join(dir, 'accord-architect.md'), text);
    expect(agentSettings(tmp)['accord-architect']).toEqual({ model: 'opus', effort: 'high' });
    rmSync(join(dir, 'accord-scout.md'));
    expect(() => agentSettings(tmp)).toThrow();
  } finally {
    rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
  }
});

const NO_ARMS = 'arms must be a list of at least one model and effort';
const scoutRound = {
  agent: 'accord-scout', arms: [{ model: 'haiku', effort: 'low' }], runs: 1, judges: 0,
  prices: { haiku: 1 }, pricesAt: '2026-11-02', samples: [1],
};

it('risk:regression a round definition without arms is refused, and so is a part of round r3 without arms', async () => {
  const { checkRound } = (await import(new URL('../../../scripts/round.mjs', import.meta.url).href)) as { checkRound: (name: string, def: unknown) => string[] };
  const { checkR3, R3_DEFAULTS } = (await import(new URL('../../../scripts/r3-round.mjs', import.meta.url).href)) as { checkR3: (def: unknown, defaults: unknown) => string[]; R3_DEFAULTS: unknown };
  expect(checkRound('r2-scout', scoutRound)).toEqual([]);
  for (const arms of [[], undefined, {}]) expect(checkRound('r2-scout', { ...scoutRound, arms }), JSON.stringify(arms)).toEqual([NO_ARMS]);
  expect(checkRound('r2-scout', { ...scoutRound, arms: [], runs: 0 })[0]).toBe(NO_ARMS);
  const rounds = JSON.parse(readFileSync(join(root, 'scripts', 'benchmark-rounds.json'), 'utf8')) as { rounds: { r3: { parts: { scout: { arms?: unknown } } } } };
  const r3 = rounds.rounds.r3;
  delete r3.parts.scout.arms;
  expect(checkR3(r3, R3_DEFAULTS)).toContain(`part scout: ${NO_ARMS}`);
});

it('risk:regression the plan command refuses a round without arms before it writes anything', () => {
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'bench-')));
  const t = tmp.replaceAll('\\', '/');
  try {
    const repo = t + '/repo';
    mkdirSync(repo + '/scripts', { recursive: true });
    mkdirSync(t + '/home');
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo });
    writeFileSync(repo + '/scripts/benchmark-rounds.json', JSON.stringify({ rounds: { 'r9-empty': { ...scoutRound, arms: [] } } }));
    const out = spawnSync(process.execPath, [join(root, 'scripts', 'benchmark.mjs'), '--round', 'r9-empty', '--plan'], { cwd: repo, encoding: 'utf8', env: { ...process.env, HOME: t + '/home', USERPROFILE: t + '/home' } });
    expect(out.stderr).toBe(NO_ARMS + '\n');
    expect(out.status).toBe(2);
    // No bench folder, so no state file, no worktree and no brief.
    expect(existsSync(t + '/accord-bench')).toBe(false);
  } finally {
    rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
  }
}, 120_000);

it('risk:regression the message on an agent that round 1 does not have counts the agents it does have', async () => {
  const { checkSamples, ROLES } = (await import(new URL('../../../scripts/round.mjs', import.meta.url).href)) as { checkSamples: (l: unknown) => string[]; ROLES: Record<string, string> };
  const agents = Object.keys(ROLES);
  expect(checkSamples(listOf([...agents, 'accord-debugger']))).toContain(`agent outside the ${agents.length} of round 1: accord-debugger`);
});
