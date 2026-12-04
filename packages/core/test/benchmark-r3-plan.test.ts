import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const script = join(root, 'scripts', 'benchmark.mjs');

type Obj = Record<string, unknown>;
type Arm = { model: string; effort: string; default?: boolean; when?: string };
type Def = { parts: Record<string, { arms: Arm[]; samples?: number[]; samplesB?: number[] } & Obj>; estimate: Obj } & Obj;
type Run = { id: string; start: number; end: number; ms: number; wall: number; loaded: boolean; usage: Obj; reply: string; turns: number; reads: { path: string }[]; edits: unknown[]; searches: { path: string }[]; commands: { command: string; ts: number }[]; contaminated: string[]; superseded: Run[] };
type State = { rows: Record<string, Obj>; replays: Record<string, { dir: string; base: string; head: string; mode: string; preparedAt: string }>; runs: Record<string, Run>; leftOut: Record<string, Record<string, string>> };
type Mod = { isLoaded: (wall: number, active: number) => boolean };
const runMod = async () => (await import(new URL('../../../scripts/r3-run.mjs', import.meta.url).href)) as Mod;
const briefMod = async () => (await import(new URL('../../../scripts/r3-briefs.mjs', import.meta.url).href)) as { DATA_LINE: string };

const SECRET = 'SECRET-DEFECT-TEXT-ALPHA that a replay must never hold, whatever its mode';

// A repository `<t>/repo`: C0 (the tree, a ticket T-1 and one T-BAD), C1 (`plan: T-1 ready`, a plan whose baseline is C0, its plan-review.md and ledger), C2 (the built work).
// Every sample is cut at C2. A fake CLI at `<t>/fakecli/cli.cjs` answers `--version`, `related` and `review-package` (T-BAD's fails), so no real accord runs.
function fixture(t: string) {
  const repo = `${t}/repo`;
  mkdirSync(repo, { recursive: true });
  const git = (cwd: string, ...a: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const put = (rel: string, text: string) => { mkdirSync(join(repo, rel, '..'), { recursive: true }); writeFileSync(join(repo, rel), text); };
  const message = `${t}/message.txt`;
  const commit = (subject: string) => {
    writeFileSync(message, subject + '\n');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '--no-verify', '-F', message, '--cleanup=verbatim');
    return git(repo, 'rev-parse', 'HEAD');
  };
  git(repo, 'init', '-q', '-b', 'main');
  put('accord/config.yml', 'accord: "0.25.1"\nsetup: []\n');
  for (const id of ['T-1', 'T-BAD']) put(`accord/tickets/${id}.md`, `---\nid: "${id}"\n---\n\n## Intent\nx\n`);
  put('accord/product/conventions.md', '# Conventions\n');
  put('notes.txt', `${SECRET}\n`);
  const C0 = commit('base');
  put('accord/tickets/T-1/plan.md', `---\nbaseline: ${C0}\n---\n\n## Task 1\nwhat\n`);
  put('accord/tickets/T-1/plan-review.md', '## Round 1\n1. Must — the plan finding that the plan critic must find\n');
  put('accord/tickets/T-1/ledger.md', '## Rulings\n');
  commit('plan: T-1 ready');
  put('src.txt', 'built\n');
  const B = commit('build: T-1 task 1 done');
  // A file that exists only after B: a sample applies it into its replay to make the ticket's diff longer than the final review's 1500 lines.
  put('big.txt', Array.from({ length: 1600 }, (_, i) => `line ${i}\n`).join(''));
  const C3 = commit('later: a big file');
  const cli = `${t}/fakecli/cli.cjs`;
  mkdirSync(`${t}/fakecli`, { recursive: true });
  writeFileSync(cli, [
    "const fs = require('node:fs'); const path = require('node:path');",
    'const [cmd, id, ...rest] = process.argv.slice(2);',
    "if (cmd === '--version') { console.log('0.25.1'); process.exit(0); }",
    "if (cmd === 'review-package') {",
    "  if (id === 'T-BAD') { console.error('package boom'); process.exit(1); }",
    '  console.log("# Review package: " + id + "\\n\\n## Commits\\nargs " + rest.join(" ") + "\\n"); process.exit(0);',
    '}',
    "if (cmd === 'related') {",
    "  const out = rest[rest.indexOf('--out') + 1];",
    "  const dir = path.join(process.cwd(), '.accord-reports', id); fs.mkdirSync(dir, { recursive: true });",
    "  fs.writeFileSync(path.join(dir, out), 'related\\n'); console.log('file: ' + path.join('.accord-reports', id, out)); process.exit(0);",
    '}',
    'process.exit(2);',
  ].join('\n'));
  const home = `${t}/home`;
  mkdirSync(home, { recursive: true });
  const real = (JSON.parse(readFileSync(join(root, 'scripts', 'benchmark-rounds.json'), 'utf8')) as { rounds: { r3: Def } }).rounds.r3;

  // The r3 entry restricted to the named parts: `one` keeps only each part's default arm, so one sample is one row.
  const write = (parts: Record<string, { samples: number[]; samplesB?: number[] }>, samples: Obj[], approved?: Obj, one = true) => {
    const def = JSON.parse(JSON.stringify(real)) as Def;
    def.parts = Object.fromEntries(Object.entries(parts).map(([name, over]) => {
      const p = def.parts[name];
      const arms = one ? p.arms.filter((a) => a.default === true) : p.arms;
      return [name, { ...p, arms, ...over }];
    }));
    if (!parts.reviewer) delete def.estimate.v203;
    // The committed entry carries the owner's approval once plan 08 closes; the fixture holds an approval only where a test passes one.
    if (approved) def.approved = approved;
    else delete def.approved;
    mkdirSync(`${repo}/scripts`, { recursive: true });
    writeFileSync(`${repo}/scripts/benchmark-rounds.json`, JSON.stringify({ rounds: { r3: def } }));
    writeFileSync(`${repo}/scripts/benchmark-samples-r3.json`, JSON.stringify({ round: 3, samples }));
  };
  const cmd = (...args: string[]) => {
    const r = spawnSync(process.execPath, [script, '--round', 'r3', ...args], { cwd: repo, encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home }, maxBuffer: 64 * 1024 * 1024 });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, lines: r.stdout.split('\n') };
  };
  const plan = (part: string) => cmd('--plan', '--part', part, '--cli', cli);
  const state = () => JSON.parse(readFileSync(`${t}/accord-bench/round-r3.json`, 'utf8')) as State;
  const sample = (part: string, n: number, extra: Obj = {}): Obj => ({ n, part, ticket: 'T-1', base: B, mode: 'snapshot', remove: [], apply: [], known: [{ id: `k${n}`, text: `the known defect of ${part} ${n}, which no replay holds`, place: '' }], ...extra });

  // A fake subagent run: a dispatch in the session file and the run's own transcript. `steps` are [minute, a tool use | the closing reply].
  let uses = 0;
  const writeRun = (o: { id: string; desc: string; agent: string; model: string; effort: string; prompt: string; steps: [number, { name: string; input: Obj } | string][]; base?: number }) => {
    const folder = `${t}/repo`.replace(/[:\\/]/g, '-');
    const sub = join(home, '.claude', 'projects', folder, 'S', 'subagents');
    mkdirSync(sub, { recursive: true });
    const base = o.base ?? Date.now() + 60_000;
    const stamp = (min: number) => new Date(base + min * 60_000).toISOString();
    const jl = (ls: unknown[]) => ls.map((l) => JSON.stringify(l)).join('\n') + '\n';
    appendFileSync(join(sub, '..', '..', 'S.jsonl'), jl([{ type: 'assistant', timestamp: stamp(0), cwd: repo, message: { content: [{ type: 'tool_use', id: `toolu_${o.id}`, name: 'Agent', input: { description: o.desc, subagent_type: o.agent, model: o.model, effort: o.effort, prompt: o.prompt } }] } }]));
    writeFileSync(join(sub, `agent-${o.id}.meta.json`), JSON.stringify({ agentType: o.agent, description: o.desc, toolUseId: `toolu_${o.id}` }));
    const full = `claude-${o.model}-4-5`;
    const lines: unknown[] = [];
    o.steps.forEach(([min, what], i) => {
      const content = typeof what === 'string' ? [{ type: 'text', text: what }] : [{ type: 'tool_use', id: `tu${++uses}`, name: what.name, input: what.input }];
      lines.push({ type: 'assistant', timestamp: stamp(min), perTurnEffort: o.effort, requestedModel: full, message: { id: `m${o.id}-${i}`, model: full, usage: { input_tokens: 10, cache_read_input_tokens: 100, cache_creation_input_tokens: 20, output_tokens: 50 }, content } });
      if (typeof what !== 'string' && what.name === 'Read') lines.push({ type: 'user', timestamp: stamp(min), message: { content: [{ type: 'tool_result', tool_use_id: `tu${uses}`, content: '     1\tx' }] } });
    });
    writeFileSync(join(sub, `agent-${o.id}.jsonl`), jl(lines));
  };
  return { repo, cli, B, C0, C3, git, write, cmd, plan, state, sample, writeRun, bench: `${t}/accord-bench` };
}

function withTmp(body: (t: string) => void | Promise<void>) {
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'r3p-')));
  const t = tmp.replaceAll('\\', '/');
  return (async () => {
    try { await body(t); } finally { rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); }
  })();
}

const TRACER = { scout: { samples: [1] } };
const APPROVED = { size: 'A', v203: false };

// ---- Task 1: one scout row, planned, dispatched (faked), collected, no longer pending ----

it('risk:data-loss a scout row is planned, dispatched, collected and no longer pending, and the state keeps the run (10.1-ac-16)', async () => {
  await withTmp((t) => {
    const f = fixture(t);
    f.write(TRACER, [f.sample('scout', 1)], APPROVED);
    const plan = f.plan('scout');
    expect(plan.stderr).toBe('');
    expect(plan.status).toBe(0);
    const prompt = `${t}/accord-bench/briefs/r3/scout-1-haiku-low-1.md`;
    expect(plan.lines).toContain(`| bench r3 scout-1-haiku-low-1 | accord-scout | haiku | low | ${prompt} | - |`);
    expect(plan.lines[0]).toBe(`bench root: ${t}/accord-bench`);
    // The replay is a snapshot under the bench root, never inside the repository.
    expect(existsSync(`${t}/accord-bench/r3/scout-1/.git`)).toBe(true);
    expect(f.git(`${t}/accord-bench/r3/scout-1`, 'rev-list', '--all', '--count')).toBe('2');
    expect(existsSync(`${t}/repo/r3`)).toBe(false);
    expect(f.state().replays['scout-1']).toMatchObject({ dir: `${t}/accord-bench/r3/scout-1`, base: f.B, mode: 'snapshot' });

    const pending = f.cmd('--pending', '--part', 'scout');
    expect(pending.lines).toContain(`| bench r3 scout-1-haiku-low-1 | accord-scout | haiku | low | ${prompt} | - |`);
    expect(pending.lines).toContain('pending rows: 1');

    const replay = `${t}/accord-bench/r3/scout-1`;
    f.writeRun({ id: 'a1', desc: 'bench r3 scout-1-haiku-low-1', agent: 'accord-scout', model: 'haiku', effort: 'low', prompt, steps: [[0, { name: 'Bash', input: { command: `ls ${replay}` } }], [1, '## Files\n- src.txt\n']] });
    const collect = f.cmd('--collect', '--part', 'scout');
    expect(collect.stderr).toBe('');
    expect(collect.lines).toContain('counted: 1 of 1; not counted: 0');
    const run = f.state().runs['scout-1-haiku-low-1'];
    expect(run).toMatchObject({ id: 'a1', loaded: false, turns: 2, reply: '## Files\n- src.txt\n', contaminated: [] });
    expect(run.usage).toMatchObject({ input: 20, cacheRead: 200, cacheWrite: 40 });
    expect(run.start).toBeLessThan(run.end);
    expect(run.ms).toBe(60_000);
    expect(run.commands.map((c) => c.command)).toEqual([`ls ${replay}`]);
    const again = f.cmd('--pending', '--part', 'scout');
    expect(again.lines).toContain('pending rows: 0');
    // Collecting again keeps the counted run as it is.
    expect(f.cmd('--collect', '--part', 'scout').lines).toContain('counted: 1 of 1; not counted: 0');
    expect(f.state().runs['scout-1-haiku-low-1'].id).toBe('a1');
  });
}, 120_000);

it('risk:security with no approved in the r3 entry --plan exits 2 naming plan 08 and makes no replay (10.1-ac-5, D-08)', async () => {
  await withTmp((t) => {
    const f = fixture(t);
    f.write(TRACER, [f.sample('scout', 1)]);
    const out = f.plan('scout');
    expect(out.status).toBe(2);
    expect(out.stderr).toContain('plan 08');
    expect(out.stdout).toBe('');
    expect(existsSync(`${t}/accord-bench`)).toBe(false);
  });
}, 60_000);

it('risk:security every brief holds the data line and the work-only line, never the known defect, and a replay holding a known text is left out (10.1-ac-5)', async () => {
  await withTmp(async (t) => {
    const { DATA_LINE } = await briefMod();
    const f = fixture(t);
    f.write({ scout: { samples: [1, 2] } }, [f.sample('scout', 1), f.sample('scout', 2, { known: [{ id: 'k2', text: SECRET, place: '' }] })], APPROVED);
    const plan = f.plan('scout');
    expect(plan.status).toBe(0);
    expect(plan.lines).toContain(`left out: scout 2: the replay holds the known text: ${JSON.stringify(SECRET.slice(0, 60))}`);
    expect(plan.lines.filter((l) => l.startsWith('| bench r3 '))).toHaveLength(1);
    // The leaked sample's replay is removed with the folder it made.
    expect(existsSync(`${t}/accord-bench/r3/scout-2`)).toBe(false);
    const brief = readFileSync(`${t}/accord-bench/briefs/r3/scout-1-haiku-low-1.md`, 'utf8');
    expect(brief).toContain(DATA_LINE);
    expect(brief).toContain(`Work only inside ${t}/accord-bench/r3/scout-1; read no other folder.`);
    expect(brief).toContain(`${t}/accord-bench/r3/scout-1/accord/tickets/T-1.md`);
    expect(brief).not.toContain('the known defect of scout 1');
    expect(f.state().leftOut.scout['2']).toContain('the replay holds the known text');
  });
}, 120_000);

// ---- Task 2: the other read-only parts ----

it('risk:security the plan critic holds no plan-review.md and the approach critic no plan.md, each brief names its mode and its files (10.1-ac-5, D-07)', async () => {
  await withTmp((t) => {
    const f = fixture(t);
    f.write({ 'critic-plan': { samples: [601] }, 'critic-approach': { samples: [501] } }, [f.sample('critic-plan', 601), f.sample('critic-approach', 501)], APPROVED);
    expect(f.plan('critic-plan').status).toBe(0);
    expect(f.plan('critic-approach').status).toBe(0);
    const planReplay = `${t}/accord-bench/r3/critic-plan-601`;
    const approachReplay = `${t}/accord-bench/r3/critic-approach-501`;
    expect(existsSync(`${planReplay}/accord/tickets/T-1/plan-review.md`)).toBe(false);
    expect(existsSync(`${planReplay}/accord/tickets/T-1/plan.md`)).toBe(true);
    expect(existsSync(`${approachReplay}/accord/tickets/T-1/plan.md`)).toBe(false);
    expect(existsSync(`${approachReplay}/accord/tickets/T-1/plan-review.md`)).toBe(false);
    const planBrief = readFileSync(`${t}/accord-bench/briefs/r3/critic-plan-601-opus-high-1.md`, 'utf8');
    expect(planBrief).toContain('Mode: plan.');
    expect(planBrief).toContain(`${planReplay}/accord/tickets/T-1.md`);
    expect(planBrief).toContain(`${planReplay}/accord/tickets/T-1/plan.md`);
    expect(planBrief).toContain(`${planReplay}/accord/tickets/T-1/ledger.md`);
    expect(planBrief).toContain(`${planReplay}/.accord-reports/T-1/critic-input.md`);
    const approachBrief = readFileSync(`${t}/accord-bench/briefs/r3/critic-approach-501-opus-high-1.md`, 'utf8');
    expect(approachBrief).toContain('Mode: approach.');
    expect(approachBrief).not.toContain('plan.md');
    const state = f.state();
    expect(state.rows['critic-plan-601-opus-high-1']).toMatchObject({ agent: 'accord-critic', mode: 'plan', part: 'critic-plan' });
    expect(state.rows['critic-approach-501-opus-high-1']).toMatchObject({ agent: 'accord-critic', mode: 'approach' });
  });
}, 120_000);

it('risk:regression the reviewer package is written outside its history replay from the build start, the brief names the lens, and a failing package leaves the sample out (10.1-ac-5, D-07)', async () => {
  await withTmp((t) => {
    const f = fixture(t);
    f.write({ reviewer: { samples: [201, 202] } }, [f.sample('reviewer', 201, { mode: 'history', lens: 'edge' }), f.sample('reviewer', 202, { mode: 'history', lens: 'quality', ticket: 'T-BAD', start: f.C0 })], APPROVED);
    const plan = f.plan('reviewer');
    expect(plan.status).toBe(0);
    expect(plan.lines).toContain('left out: reviewer 202: review-package T-BAD --base ' + f.C0 + ' failed: package boom');
    const replay = `${t}/accord-bench/r3/reviewer-201`;
    expect(f.git(replay, 'rev-list', '--count', 'HEAD')).toBe('4');
    const pkg = `${t}/accord-bench/files/r3/reviewer-201/package.md`;
    expect(readFileSync(pkg, 'utf8')).toContain(`args --base ${f.C0}`);
    expect(pkg.startsWith(replay)).toBe(false);
    const brief = readFileSync(`${t}/accord-bench/briefs/r3/reviewer-201-sonnet-high-1.md`, 'utf8');
    expect(brief).toContain('Lens: edge.');
    expect(brief).toContain(pkg);
    expect(brief).toContain(`${replay}/accord/tickets/T-1.md`);
    expect(brief).toContain(`${replay}/accord/tickets/T-1/ledger.md`);
    expect(brief).not.toContain('the known defect');
  });
}, 120_000);

it('risk:regression with approved size B the reviewer plans the samplesB numbers, and v203 adds one lens both row only for a v203 sample (V2-03, D-18)', async () => {
  await withTmp((t) => {
    const f = fixture(t);
    const parts = { reviewer: { samples: [201], samplesB: [201, 203] } };
    const samples = [f.sample('reviewer', 201, { mode: 'history', lens: 'intent', v203: true }), f.sample('reviewer', 203, { mode: 'history', lens: 'quality' })];
    f.write(parts, samples, { size: 'A', v203: true });
    const sizeA = f.plan('reviewer').lines.filter((l) => l.startsWith('| bench r3 '));
    expect(sizeA.map((l) => l.split(' | ')[0])).toEqual(['| bench r3 reviewer-201-sonnet-high-1', '| bench r3 reviewer-201-sonnet-high-1-both']);
    expect(readFileSync(`${t}/accord-bench/briefs/r3/reviewer-201-sonnet-high-1-both.md`, 'utf8')).toContain('Lens: both.');
    expect(readFileSync(`${t}/accord-bench/briefs/r3/reviewer-201-sonnet-high-1.md`, 'utf8')).toContain('Lens: intent.');
    expect(f.state().rows['reviewer-201-sonnet-high-1-both']).toMatchObject({ v203: true, lens: 'both' });

    f.write(parts, samples, { size: 'B', v203: false });
    rmSync(`${t}/accord-bench`, { recursive: true, force: true, maxRetries: 5 });
    const sizeB = f.plan('reviewer').lines.filter((l) => l.startsWith('| bench r3 ')).map((l) => l.split(' | ')[0]);
    expect(sizeB).toEqual(['| bench r3 reviewer-201-sonnet-high-1', '| bench r3 reviewer-203-sonnet-high-1']);
  });
}, 180_000);

it('risk:regression the final reviewer gets the whole-ticket package under lens both and the judge an item file numbered 1.1 with the ticket and the conventions (10.1-ac-5, D-07)', async () => {
  await withTmp((t) => {
    const f = fixture(t);
    f.write({ 'final-reviewer': { samples: [301, 302] }, judge: { samples: [401] } }, [
      f.sample('final-reviewer', 301, { mode: 'history' }),
      f.sample('final-reviewer', 302, { mode: 'history', apply: [{ path: 'big.txt', from: f.C3 }] }),
      f.sample('judge', 401, { severity: 'Must', kind: 'patch', known: [{ id: 'j', text: 'the judged finding says the gate is skipped', place: 'src.txt:1', truth: 'real' }] }),
    ], APPROVED);
    expect(f.plan('final-reviewer').status).toBe(0);
    expect(f.plan('judge').status).toBe(0);
    const final = readFileSync(`${t}/accord-bench/briefs/r3/final-reviewer-301-opus-high-1.md`, 'utf8');
    expect(final).toContain('Lens: both.');
    // Past 1500 changed lines the final review is dispatched with lens integration (review.md step 7).
    expect(readFileSync(`${t}/accord-bench/briefs/r3/final-reviewer-302-opus-high-1.md`, 'utf8')).toContain('Lens: integration.');
    expect(final).toContain(`${t}/accord-bench/files/r3/final-reviewer-301/package.md`);
    expect(readFileSync(`${t}/accord-bench/files/r3/final-reviewer-301/package.md`, 'utf8')).toContain(`args --base ${f.C0}`);
    const item = `${t}/accord-bench/files/r3/judge-401/item.md`;
    expect(readFileSync(item, 'utf8')).toBe('1. Must — the judged finding says the gate is skipped — src.txt:1\n');
    const judge = readFileSync(`${t}/accord-bench/briefs/r3/judge-401-sonnet-high-1.md`, 'utf8');
    expect(judge).toContain(item);
    expect(judge).toContain('finding 1.1');
    expect(judge).toContain(`${t}/accord-bench/r3/judge-401/accord/tickets/T-1.md`);
    expect(judge).toContain(`${t}/accord-bench/r3/judge-401/accord/product/conventions.md`);
    expect(judge).not.toContain('truth');
    expect(f.state().rows['judge-401-sonnet-high-1']).toMatchObject({ agent: 'accord-judge' });
  });
}, 180_000);

// ---- Task 3: loaded and contaminated runs ----

it('risk:regression a run whose wall-clock exceeds its active time by more than half and by more than 2 minutes is loaded (the minutes Ruling)', async () => {
  const { isLoaded } = await runMod();
  expect(isLoaded(9 * 60_000, 4 * 60_000)).toBe(true);
  expect(isLoaded(10 * 60_000, 6 * 60_000)).toBe(true);
  expect(isLoaded(9 * 60_000, 6 * 60_000)).toBe(false); // exactly half more: not more than half
  expect(isLoaded(6 * 60_000, 4 * 60_000)).toBe(false); // exactly 2 minutes more: not more than 2 minutes
  expect(isLoaded(9 * 60_000, 8 * 60_000)).toBe(false); // less than half more
  expect(isLoaded(2.5 * 60_000, 1 * 60_000)).toBe(false); // more than half, but not by more than 2 minutes
});

it('risk:regression a loaded run, a contaminated run and a run at another effort are not counted, a later run replaces them and the earlier record stays (10.1-ac-5, 10.1-ac-16)', async () => {
  await withTmp((t) => {
    const f = fixture(t);
    f.write({ scout: { samples: [1, 2, 3] } }, [f.sample('scout', 1), f.sample('scout', 2), f.sample('scout', 3)], APPROVED);
    expect(f.plan('scout').status).toBe(0);
    const prompt = (n: number) => `${t}/accord-bench/briefs/r3/scout-${n}-haiku-low-1.md`;
    const desc = (n: number) => `bench r3 scout-${n}-haiku-low-1`;
    const replay = (n: number) => `${t}/accord-bench/r3/scout-${n}`;
    const common = (n: number) => ({ desc: desc(n), agent: 'accord-scout', model: 'haiku', effort: 'low', prompt: prompt(n) });
    // Sample 1: an idle gap of 25 minutes (active time counts 10 of them): loaded. Sample 2: a Read in the main checkout and a Grep of it: contaminated. Sample 3: medium for a low row.
    f.writeRun({ ...common(1), id: 'l1', steps: [[0, { name: 'Bash', input: { command: `ls ${replay(1)}` } }], [2, { name: 'Bash', input: { command: 'ls' } }], [27, 'late reply']] });
    f.writeRun({ ...common(2), id: 'c1', steps: [[0, { name: 'Read', input: { file_path: `${t}/repo/a.txt` } }], [1, { name: 'Grep', input: { pattern: 'x', path: `${t}/repo/src` } }], [2, 'tainted reply']] });
    f.writeRun({ ...common(3), id: 'w1', effort: 'medium', steps: [[0, { name: 'Bash', input: { command: 'ls' } }], [1, 'wrong effort reply']] });
    const first = f.cmd('--collect', '--part', 'scout');
    expect(first.status).toBe(0);
    expect(first.lines).toContain('counted: 0 of 3; not counted: 3');
    expect(first.stdout).toContain('scout-1-haiku-low-1: run l1 is not counted (loaded: 27.0 min wall-clock against 12.0 min active)');
    expect(first.stdout).toContain(`scout-2-haiku-low-1: run c1 is not counted (contaminated: read ${t}/repo/a.txt outside the replay; searched ${t}/repo/src outside the replay)`);
    expect(first.stdout).toContain('scout-3-haiku-low-1: run w1: turn 1: perTurnEffort is medium where the round dispatched low');
    const state = f.state();
    expect(state.runs['scout-1-haiku-low-1']).toMatchObject({ id: 'l1', loaded: true });
    expect(state.runs['scout-2-haiku-low-1'].contaminated).toHaveLength(2);
    expect(state.runs['scout-2-haiku-low-1'].searches).toEqual([{ path: `${t}/repo/src` }]);
    expect(state.runs['scout-3-haiku-low-1']).toBeUndefined();

    const pending = f.cmd('--pending', '--part', 'scout');
    expect(pending.lines).toContain('pending rows: 3');
    const row = (n: number) => pending.lines.find((l) => l.startsWith(`| bench r3 scout-${n}-haiku-low-1 |`)) ?? '';
    expect(row(1)).toMatch(/\| loaded: 27\.0 min wall-clock against 12\.0 min active \|$/);
    expect(row(2)).toContain(`contaminated: read ${t}/repo/a.txt outside the replay`);
    expect(row(3)).toMatch(/ \| - \|$/);

    // Samples 1 and 2 are dispatched again, cleanly and later; the first runs stay under superseded, the earlier one is never chosen again.
    f.writeRun({ ...common(1), id: 'l2', base: Date.now() + 3_600_000, steps: [[0, { name: 'Bash', input: { command: `ls ${replay(1)}` } }], [1, 'second reply']] });
    f.writeRun({ ...common(2), id: 'c2', base: Date.now() + 3_600_000, steps: [[0, { name: 'Bash', input: { command: `ls ${replay(2)}` } }], [1, 'clean reply']] });
    const second = f.cmd('--collect', '--part', 'scout');
    expect(second.lines).toContain('counted: 2 of 3; not counted: 1');
    const after = f.state();
    expect(after.runs['scout-1-haiku-low-1']).toMatchObject({ id: 'l2', loaded: false, reply: 'second reply' });
    expect(after.runs['scout-1-haiku-low-1'].superseded.map((r) => [r.id, r.loaded])).toEqual([['l1', true]]);
    expect(after.runs['scout-2-haiku-low-1'].superseded.map((r) => r.id)).toEqual(['c1']);
    expect(after.runs['scout-2-haiku-low-1'].superseded[0].contaminated).toHaveLength(2);
    expect(f.cmd('--pending', '--part', 'scout').lines).toContain('pending rows: 1');
  });
}, 180_000);

it('risk:regression a run reading the transcript back keeps every Bash command and the folder of each Grep and Glob (10.1-ac-5)', async () => {
  await withTmp((t) => {
    const f = fixture(t);
    f.write(TRACER, [f.sample('scout', 1)], APPROVED);
    expect(f.plan('scout').status).toBe(0);
    f.writeRun({ id: 'g1', desc: 'bench r3 scout-1-haiku-low-1', agent: 'accord-scout', model: 'haiku', effort: 'low', prompt: `${t}/accord-bench/briefs/r3/scout-1-haiku-low-1.md`, steps: [
      [0, { name: 'Bash', input: { command: 'git log --oneline' } }],
      [1, { name: 'Glob', input: { pattern: '*.ts', path: `${t}/accord-bench/r3/scout-1/accord` } }],
      [2, 'done'],
    ] });
    expect(f.cmd('--collect', '--part', 'scout').lines).toContain('counted: 1 of 1; not counted: 0');
    const run = f.state().runs['scout-1-haiku-low-1'];
    expect(run.commands.map((c) => c.command)).toEqual(['git log --oneline']);
    expect(run.searches).toEqual([{ path: `${t}/accord-bench/r3/scout-1/accord` }]);
  });
}, 120_000);

const NONE = "searched (no path: searches the session's folder) outside the replay";

it('risk:regression a Grep or Glob of no folder, of "." or of a relative folder is kept in the record and the run is not counted, since a session runs from the real checkout (10.1-ac-5)', async () => {
  await withTmp((t) => {
    const f = fixture(t);
    f.write(TRACER, [f.sample('scout', 1)], APPROVED);
    expect(f.plan('scout').status).toBe(0);
    f.writeRun({ id: 'p1', desc: 'bench r3 scout-1-haiku-low-1', agent: 'accord-scout', model: 'haiku', effort: 'low', prompt: `${t}/accord-bench/briefs/r3/scout-1-haiku-low-1.md`, steps: [
      [0, { name: 'Grep', input: { pattern: 'x' } }],
      [1, { name: 'Glob', input: { pattern: '*.ts', path: '.' } }],
      [2, { name: 'Grep', input: { pattern: 'x', path: './packages' } }],
      [3, 'done'],
    ] });
    const got = f.cmd('--collect', '--part', 'scout');
    expect(got.lines).toContain('counted: 0 of 1; not counted: 1');
    const run = f.state().runs['scout-1-haiku-low-1'];
    expect(run.searches).toEqual([{ path: '' }, { path: '.' }, { path: './packages' }]);
    expect(run.contaminated).toEqual([NONE, 'searched . outside the replay', 'searched ./packages outside the replay']);
    expect(f.cmd('--pending', '--part', 'scout').lines).toContain('pending rows: 1');
  });
}, 120_000);

it('risk:regression --collect reads a counted run again: a stored or transcript search outside the replay un-counts it, the row is pending, and a clean re-run replaces it with the first kept (10.1-ac-5)', async () => {
  await withTmp((t) => {
    const f = fixture(t);
    f.write({ scout: { samples: [1, 2] } }, [f.sample('scout', 1), f.sample('scout', 2)], APPROVED);
    expect(f.plan('scout').status).toBe(0);
    const common = (n: number) => ({ desc: `bench r3 scout-${n}-haiku-low-1`, agent: 'accord-scout', model: 'haiku', effort: 'low', prompt: `${t}/accord-bench/briefs/r3/scout-${n}-haiku-low-1.md` });
    const inside = (n: number) => ({ name: 'Bash', input: { command: `ls ${t}/accord-bench/r3/scout-${n}` } });
    f.writeRun({ ...common(1), id: 's1', steps: [[0, inside(1)], [1, 'one']] });
    f.writeRun({ ...common(2), id: 's2', steps: [[0, inside(2)], [1, 'two']] });
    expect(f.cmd('--collect', '--part', 'scout').lines).toContain('counted: 2 of 2; not counted: 0');

    // Row 1: an earlier collect saved the run as clean with a search of "." (what the scan before this fix let through). Row 2: its transcript holds a Grep of no folder, which that parse dropped.
    const file = `${t}/accord-bench/round-r3.json`;
    const saved = f.state();
    saved.runs['scout-1-haiku-low-1'].searches = [{ path: '.' }];
    writeFileSync(file, JSON.stringify(saved));
    const transcript = join(t, 'home', '.claude', 'projects', `${t}/repo`.replace(/[:\\/]/g, '-'), 'S', 'subagents', 'agent-s2.jsonl');
    appendFileSync(transcript, JSON.stringify({ type: 'assistant', timestamp: new Date(Date.now() + 70_000).toISOString(), message: { id: 'ms2-x', model: 'claude-haiku-4-5', content: [{ type: 'tool_use', id: 'tux', name: 'Grep', input: { pattern: 'y' } }] } }) + '\n');

    const again = f.cmd('--collect', '--part', 'scout');
    expect(again.lines).toContain('counted: 0 of 2; not counted: 2');
    expect(again.stdout).toContain('scout-1-haiku-low-1: run s1 is not counted (contaminated: searched . outside the replay)');
    expect(again.stdout).toContain(`scout-2-haiku-low-1: run s2 is not counted (contaminated: ${NONE})`);
    const state = f.state();
    expect(state.runs['scout-1-haiku-low-1']).toMatchObject({ id: 's1', contaminated: ['searched . outside the replay'] });
    expect(state.runs['scout-2-haiku-low-1']).toMatchObject({ id: 's2', contaminated: [NONE] });
    const pending = f.cmd('--pending', '--part', 'scout');
    expect(pending.lines).toContain('pending rows: 2');
    expect(pending.lines.find((l) => l.startsWith('| bench r3 scout-1-haiku-low-1 |'))).toContain('contaminated: searched . outside the replay');
    // The same collect again changes nothing.
    expect(f.cmd('--collect', '--part', 'scout').lines).toContain('counted: 0 of 2; not counted: 2');
    expect(f.state().runs['scout-1-haiku-low-1'].superseded).toEqual([]);

    f.writeRun({ ...common(1), id: 's3', base: Date.now() + 3_600_000, steps: [[0, inside(1)], [1, 'three']] });
    expect(f.cmd('--collect', '--part', 'scout').lines).toContain('counted: 1 of 2; not counted: 1');
    const after = f.state();
    expect(after.runs['scout-1-haiku-low-1']).toMatchObject({ id: 's3', contaminated: [] });
    expect(after.runs['scout-1-haiku-low-1'].superseded.map((r) => [r.id, r.contaminated.length])).toEqual([['s1', 1]]);
  });
}, 180_000);
