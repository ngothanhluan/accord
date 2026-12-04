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
type Def = { parts: Record<string, { arms: Arm[]; samples?: number[] } & Obj>; estimate: Obj } & Obj;
type Check = { runId: string; tests?: string; finished?: boolean; gate?: string; criterion?: string; scout?: { check: number; measures: Record<string, number> } | null; reason: string };
type State = {
  rows: Record<string, Obj>;
  replays: Record<string, { dir: string; base: string; head: string; mode: string; preparedAt: string; report?: string; resets?: number; resetAt?: string }>;
  runs: Record<string, { id: string; contaminated: string[]; loaded: boolean; reply: string; commands?: { command: string }[] }>;
  checks: Record<string, Check>;
  leftOut: Record<string, Record<string, string>>;
};
const briefMod = async () => (await import(new URL('../../../scripts/r3-briefs.mjs', import.meta.url).href)) as { DATA_LINE: string };

const VERIFY_ID = 'test/a.test.ts#the-case';
// The fake test command: reads src.txt, writes a JUnit report with one testcase and exits 1 when src.txt says `red`, 3 when it was given a file named env-file.
const JT = [
  "const fs = require('node:fs');",
  'const args = process.argv.slice(2);',
  "if (args.some((a) => /env-file/.test(a))) process.exit(3);",
  "if (args[0] === '--full') fs.appendFileSync(args[1], 'x');",
  "const text = fs.existsSync('src.txt') ? fs.readFileSync('src.txt', 'utf8') : '';",
  'const ok = !/red/.test(text);',
  "fs.mkdirSync('out', { recursive: true });",
  "fs.writeFileSync('out/junit.xml', '<testsuites><testsuite name=\"s\"><testcase classname=\"test/a.test.ts\" name=\"the case\"' + (ok ? '/>' : '><failure message=\"x\"/></testcase>') + '</testsuite></testsuites>');",
  'process.exit(ok ? 0 : 1);',
].join('\n');

// A repository `<t>/repo`: C0 (the tree, a ticket T-1, jt.cjs), C1 (`plan: T-1 ready`, a plan), B (the built work). A fake CLI answers `--version`, `related`, `review-package`, `brief` and `gate`,
// so no real accord and no model runs. `t/T-1` is merged into main (it changes notes.txt), so a scout sample has a true file list.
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
  put('accord/config.yml', `accord: "0.25.1"\nsetup: []\ntests:\n  report: out/junit.xml\n  affected: "node jt.cjs {files}"\n  full: 'node jt.cjs --full "${t}/full-count.txt"'\n`);
  put('jt.cjs', JT);
  for (const id of ['T-1']) put(`accord/tickets/${id}.md`, `---\nid: "${id}"\n---\n\n## Intent\nx\n`);
  put('accord/product/conventions.md', '# Conventions\n');
  put('notes.txt', 'notes\n');
  put('src.txt', 'base\n');
  const C0 = commit('base');
  put('accord/tickets/T-1/plan.md', `---\nbaseline: ${C0}\n---\n\n## Task 1\nwhat\n`);
  put('accord/tickets/T-1/ledger.md', '## Rulings\n');
  commit('plan: T-1 ready');
  put('src.txt', 'built\n');
  const B = commit('build: T-1 task 1 done');
  // The merge a scout sample's true file list is read from: t/T-1 changes notes.txt, which exists at B.
  git(repo, 'checkout', '-q', '-b', 't/T-1');
  put('notes.txt', 'notes changed\n');
  commit('t/T-1: change the notes');
  git(repo, 'checkout', '-q', 'main');
  git(repo, 'merge', '-q', '--no-ff', 't/T-1', '-m', "Merge branch 't/T-1'");
  const cli = `${t}/fakecli/cli.cjs`;
  mkdirSync(`${t}/fakecli`, { recursive: true });
  writeFileSync(cli, [
    "const fs = require('node:fs'); const path = require('node:path');",
    'const [cmd, id, ...rest] = process.argv.slice(2);',
    "if (cmd === '--version') { console.log('0.25.1'); process.exit(0); }",
    "if (cmd === 'review-package') { console.log('# Review package: ' + id + '\\n\\n## Commits\\nargs ' + rest.join(' ') + '\\n'); process.exit(0); }",
    "if (cmd === 'brief') { console.log('# accord brief ' + id + ' task ' + rest[0] + '\\nTEST COMMAND node jt.cjs'); process.exit(0); }",
    "if (cmd === 'gate') {",
    "  const p = path.join(process.cwd(), 'accord', 'tickets', rest[0], 'plan.md');",
    "  const text = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';",
    "  if (/GATE-ENV/.test(text)) { console.error('gate environment broke'); process.exit(3); }",
    "  if (/GATE-FAIL/.test(text)) { console.log('FAIL: the plan has a gap'); process.exit(1); }",
    "  console.log('PASS'); process.exit(0);",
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

  // The r3 entry restricted to the named parts: each keeps its default arm and its `when` arms; a part named in `all` keeps every arm.
  const write = (parts: Record<string, { samples: number[] }>, samples: Obj[], approved?: Obj, all: string[] = []) => {
    const def = JSON.parse(JSON.stringify(real)) as Def;
    def.parts = Object.fromEntries(Object.entries(parts).map(([name, over]) => {
      const p = def.parts[name];
      const arms = all.includes(name) ? p.arms : p.arms.filter((a) => a.default === true || a.when !== undefined);
      return [name, { ...p, arms, ...over }];
    }));
    delete def.estimate.v203;
    if (approved) def.approved = approved;
    mkdirSync(`${repo}/scripts`, { recursive: true });
    writeFileSync(`${repo}/scripts/benchmark-rounds.json`, JSON.stringify({ rounds: { r3: def } }));
    writeFileSync(`${repo}/scripts/benchmark-samples-r3.json`, JSON.stringify({ round: 3, samples }));
  };
  const cmd = (...args: string[]) => {
    const r = spawnSync(process.execPath, [script, '--round', 'r3', ...args], { cwd: repo, encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home }, maxBuffer: 64 * 1024 * 1024 });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, lines: r.stdout.split('\n') };
  };
  const withCli = (mode: string, part: string) => cmd(mode, '--part', part, '--cli', cli);
  const plan = (part: string) => withCli('--plan', part);
  const stepUp = (part: string) => withCli('--step-up', part);
  const followup = (part: string) => withCli('--followup', part);
  const collect = (part: string) => cmd('--collect', '--part', part);
  const state = () => JSON.parse(readFileSync(`${t}/accord-bench/round-r3.json`, 'utf8')) as State;
  const sample = (part: string, n: number, extra: Obj = {}): Obj => ({ n, part, ticket: 'T-1', base: B, mode: 'history', remove: [], apply: [], known: [], ...extra });
  const bench = `${t}/accord-bench`;
  const executor = (n: number, extra: Obj = {}) => sample('executor', n, { task: 1, verify: [VERIFY_ID], ...extra });
  // Commit in a replay what a run would have: src.txt set to `text`.
  const build = (replay: string, text: string) => {
    writeFileSync(join(replay, 'src.txt'), text);
    git(replay, 'add', 'src.txt');
    writeFileSync(message, `build: T-1 task 1 ${text.trim()}\n`);
    git(replay, 'commit', '-q', '--no-verify', '-F', message, '--cleanup=verbatim');
  };

  // A fake subagent run: a dispatch in the session file and the run's own transcript. `steps` are [minute, a tool use | the closing reply].
  let uses = 0;
  const writeRun = (o: { id: string; tag: string; agent: string; model: string; effort: string; steps: [number, { name: string; input: Obj } | string][]; base?: number }) => {
    const folder = `${t}/repo`.replace(/[:\\/]/g, '-');
    const sub = join(home, '.claude', 'projects', folder, 'S', 'subagents');
    mkdirSync(sub, { recursive: true });
    const at = o.base ?? Date.now() + 60_000;
    const stamp = (min: number) => new Date(at + min * 60_000).toISOString();
    const jl = (ls: unknown[]) => ls.map((l) => JSON.stringify(l)).join('\n') + '\n';
    const desc = `bench r3 ${o.tag}`;
    const prompt = `${bench}/briefs/r3/${o.tag}.md`;
    appendFileSync(join(sub, '..', '..', 'S.jsonl'), jl([{ type: 'assistant', timestamp: stamp(0), cwd: repo, message: { content: [{ type: 'tool_use', id: `toolu_${o.id}`, name: 'Agent', input: { description: desc, subagent_type: o.agent, model: o.model, effort: o.effort, prompt } }] } }]));
    writeFileSync(join(sub, `agent-${o.id}.meta.json`), JSON.stringify({ agentType: o.agent, description: desc, toolUseId: `toolu_${o.id}` }));
    const full = `claude-${o.model}-4-5`;
    const lines: unknown[] = [];
    o.steps.forEach(([min, what], i) => {
      const content = typeof what === 'string' ? [{ type: 'text', text: what }] : [{ type: 'tool_use', id: `tu${++uses}`, name: what.name, input: what.input }];
      lines.push({ type: 'assistant', timestamp: stamp(min), perTurnEffort: o.effort, requestedModel: full, message: { id: `m${o.id}-${i}`, model: full, usage: { input_tokens: 10, cache_read_input_tokens: 100, cache_creation_input_tokens: 20, output_tokens: 50 }, content } });
    });
    writeFileSync(join(sub, `agent-${o.id}.jsonl`), jl(lines));
  };
  // The usual run of an executor row: one command through the replay and the CLI, then its report.
  const runExecutor = (id: string, tag: string, reply: string, model = 'sonnet', effort = 'high') =>
    writeRun({ id, tag, agent: 'accord-executor', model, effort, steps: [[0, { name: 'Bash', input: { command: `cd ${bench}/r3/${tag} && node ${cli} brief T-1 1` } }], [1, reply]] });
  return { repo, cli, B, C0, git, write, cmd, plan, stepUp, followup, collect, state, sample, executor, build, writeRun, runExecutor, bench, tmp: t };
}

function withTmp(body: (t: string) => void | Promise<void>) {
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'r3w-')));
  const t = tmp.replaceAll('\\', '/');
  return (async () => {
    try { await body(t); } finally { rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); }
  })();
}

const APPROVED = { size: 'A', v203: false };

// ---- Task 1: an executor row, its task tests, the opus step-up and the review follow-up ----

it('risk:complex-branching an executor row whose task test fails gets its opus step-up row from the same start, and a review follow-up (10.1-ac-9, D-15)', async () => {
  await withTmp(async (t) => {
    const { DATA_LINE } = await briefMod();
    const f = fixture(t);
    f.write({ executor: { samples: [1] } }, [f.executor(1)], APPROVED);
    const plan = f.plan('executor');
    expect(plan.stderr, plan.stdout).toBe('');
    expect(plan.status).toBe(0);
    const tag = 'executor-1-sonnet-high-1';
    const replay = `${f.bench}/r3/${tag}`;
    const prompt = `${f.bench}/briefs/r3/${tag}.md`;
    expect(plan.lines).toContain(`| bench r3 ${tag} | accord-executor | sonnet | high | ${prompt} | - |`);
    // The replay is its own history repository cut at the task start, the claim commit on top; never inside the repository.
    expect(f.git(replay, 'rev-parse', 'HEAD~1')).toBe(f.B);
    expect(f.git(replay, 'log', '-1', '--format=%s')).toBe('claim: T-1');
    expect(existsSync(`${t}/repo/r3`)).toBe(false);
    const brief = readFileSync(prompt, 'utf8');
    expect(brief).toContain('# accord brief T-1 task 1');
    expect(brief).toContain(`Work dir: ${replay}`);
    expect(brief).toContain(`run accord as node ${f.cli}`);
    expect(brief).toContain(DATA_LINE);
    expect(f.state().replays[tag]).toMatchObject({ dir: replay, base: f.B, mode: 'history' });

    // The run commits a change that leaves the task's test red; it names the CLI, which sits outside the replay and is allowed.
    f.build(replay, 'red');
    f.runExecutor('e1', tag, 'DONE\ncommits: abc build');
    const collect = f.collect('executor');
    expect(collect.stderr).toBe('');
    expect(collect.lines).toContain('counted: 1 of 1; not counted: 0');
    expect(f.state().runs[tag].contaminated).toEqual([]);
    expect(f.state().checks[tag]).toMatchObject({ runId: 'e1', tests: 'fail', finished: true });
    expect(f.state().checks[tag].reason).toContain(VERIFY_ID);

    const up = f.stepUp('executor');
    expect(up.stderr).toBe('');
    expect(up.status).toBe(0);
    const opus = 'executor-1-opus-high-1';
    expect(up.lines).toContain(`| bench r3 ${opus} | accord-executor | opus | high | ${f.bench}/briefs/r3/${opus}.md | - |`);
    expect(up.stdout).toContain(`note: ${opus}: the replay is cut at the task start ${f.B}, the same as ${tag}, not at the failed attempt's commits`);
    const state = f.state();
    expect(state.replays[opus].base).toBe(state.replays[tag].base);
    expect(f.git(`${f.bench}/r3/${opus}`, 'rev-parse', 'HEAD~1')).toBe(f.B);
    expect(state.rows[opus]).toMatchObject({ stepUp: true, when: 'sonnet high', model: 'opus', effort: 'high', agent: 'accord-executor' });
    // A second step-up run makes nothing new.
    expect(f.stepUp('executor').lines.filter((l) => l.startsWith('| bench r3 '))).toEqual([`| bench r3 ${opus} | accord-executor | opus | high | ${f.bench}/briefs/r3/${opus}.md | - |`]);

    const follow = f.followup('executor');
    expect(follow.stderr).toBe('');
    expect(follow.status).toBe(0);
    const check = `${tag}-check`;
    expect(follow.lines).toContain(`| bench r3 ${check} | accord-reviewer | sonnet | high | ${f.bench}/briefs/r3/${check}.md | - |`);
    const pkg = `${f.bench}/files/r3/${check}/package.md`;
    expect(readFileSync(pkg, 'utf8')).toContain(`args --base ${f.B}`);
    const review = readFileSync(`${f.bench}/briefs/r3/${check}.md`, 'utf8');
    expect(review).toContain('Lens: both.');
    expect(review).toContain(pkg);
    expect(review).toContain(`from the task start ${f.B}`);
    expect(review).toContain(DATA_LINE);
    expect(f.state().rows[check]).toMatchObject({ followup: true, of: tag, agent: 'accord-reviewer', model: 'sonnet', effort: 'high', part: 'executor' });
    // The follow-up row is a row of the part: --pending lists it.
    expect(f.cmd('--pending', '--part', 'executor').lines).toContain(`| bench r3 ${check} | accord-reviewer | sonnet | high | ${f.bench}/briefs/r3/${check}.md | - |`);
  });
}, 240_000);

it('risk:regression when the default executor run passes its task test and finishes there is no step-up row (D-15, D-19)', async () => {
  await withTmp((t) => {
    const f = fixture(t);
    f.write({ executor: { samples: [1] } }, [f.executor(1)], APPROVED);
    expect(f.plan('executor').status).toBe(0);
    const tag = 'executor-1-sonnet-high-1';
    f.build(`${f.bench}/r3/${tag}`, 'green');
    f.runExecutor('e1', tag, 'DONE\ncommits: abc build');
    expect(f.collect('executor').lines).toContain('counted: 1 of 1; not counted: 0');
    expect(f.state().checks[tag]).toMatchObject({ tests: 'pass', finished: true });
    const up = f.stepUp('executor');
    expect(up.status).toBe(0);
    expect(up.lines).toContain('no step-up row: no sample failed');
    expect(up.lines.filter((l) => l.startsWith('| bench r3 '))).toEqual([]);
    expect(Object.keys(f.state().rows)).toEqual([tag]);
    expect(existsSync(`${f.bench}/r3/executor-1-opus-high-1`)).toBe(false);
  });
}, 120_000);

it('risk:regression no step-up row exists before the default arm runs are collected, and a run that did not finish earns one (D-15, D-19)', async () => {
  await withTmp((t) => {
    const f = fixture(t);
    f.write({ executor: { samples: [1, 2, 3, 4] } }, [f.executor(1, { verify: ['test/a.test.ts#another-case'] }), f.executor(2), f.executor(3), f.executor(4)], APPROVED);
    expect(f.plan('executor').status).toBe(0);
    const tag = (n: number) => `executor-${n}-sonnet-high-1`;
    const before = f.stepUp('executor');
    expect(before.status).toBe(2);
    expect(before.stderr).toContain('--collect --part executor');
    expect(Object.keys(f.state().rows).sort()).toEqual([tag(1), tag(2), tag(3), tag(4)]);
    expect(existsSync(`${f.bench}/r3/executor-1-opus-high-1`)).toBe(false);

    // 1: no commit after the claim and the task test is not in the report. 2: a commit and green tests, but the report closes BLOCKED. 3: green and done.
    // 4: no commit, the task test already passes and the report is DONE: the task may end with no change (10.1-23 task 2).
    f.runExecutor('e1', tag(1), 'DONE\ncommits: none');
    f.build(`${f.bench}/r3/${tag(2)}`, 'green');
    f.runExecutor('e2', tag(2), 'BLOCKED: permission src.txt\ncommits: abc build');
    f.build(`${f.bench}/r3/${tag(3)}`, 'green');
    f.runExecutor('e3', tag(3), 'DONE\ncommits: abc build');
    f.runExecutor('e4', tag(4), 'DONE\ncommits: none');
    expect(f.collect('executor').lines).toContain('counted: 4 of 4; not counted: 0');
    const checks = f.state().checks;
    expect(checks[tag(1)]).toMatchObject({ tests: 'fail', finished: false, committed: false });
    expect(checks[tag(2)]).toMatchObject({ tests: 'pass', finished: false, committed: true });
    expect(checks[tag(3)]).toMatchObject({ tests: 'pass', finished: true, committed: true });
    expect(checks[tag(4)]).toMatchObject({ tests: 'pass', finished: true, committed: false });
    const up = f.stepUp('executor');
    expect(up.status).toBe(0);
    expect(up.lines.filter((l) => l.startsWith('| bench r3 ')).map((l) => l.split(' | ')[0])).toEqual(['| bench r3 executor-1-opus-high-1', '| bench r3 executor-2-opus-high-1']);
  });
}, 240_000);

it('risk:regression a run with no commit that closes BLOCKED is not finished even when the task tests pass (10.1-23 task 2)', async () => {
  await withTmp((t) => {
    const f = fixture(t);
    f.write({ executor: { samples: [1] } }, [f.executor(1)], APPROVED);
    expect(f.plan('executor').status).toBe(0);
    const tag = 'executor-1-sonnet-high-1';
    f.runExecutor('e1', tag, 'BLOCKED: no permission\ncommits: none');
    expect(f.collect('executor').lines).toContain('counted: 1 of 1; not counted: 0');
    expect(f.state().checks[tag]).toMatchObject({ tests: 'pass', finished: false, committed: false });
  });
}, 120_000);

it('risk:regression a test command that exits 3 is the environment, not a failed run, and a report with the verify id missing is a failed run (D-14)', async () => {
  await withTmp((t) => {
    const f = fixture(t);
    f.write({ executor: { samples: [1, 2] } }, [f.executor(1, { verify: ['test/env-file.test.ts#the-case'] }), f.executor(2, { verify: ['test/a.test.ts#another-case'] })], APPROVED);
    expect(f.plan('executor').status).toBe(0);
    const tag = (n: number) => `executor-${n}-sonnet-high-1`;
    for (const n of [1, 2]) {
      f.build(`${f.bench}/r3/${tag(n)}`, 'green');
      f.runExecutor(`e${n}`, tag(n), 'DONE\ncommits: abc build');
    }
    expect(f.collect('executor').lines).toContain('counted: 2 of 2; not counted: 0');
    const checks = f.state().checks;
    expect(checks[tag(1)]).toMatchObject({ tests: 'env', finished: true });
    expect(checks[tag(1)].reason).toContain('tests.affected exited 3');
    expect(checks[tag(2)]).toMatchObject({ tests: 'fail', finished: true });
    expect(checks[tag(2)].reason).toContain('test/a.test.ts#another-case');
    // The environment result earns no opus row; the missing id does.
    const up = f.stepUp('executor');
    expect(up.lines.filter((l) => l.startsWith('| bench r3 ')).map((l) => l.split(' | ')[0])).toEqual(['| bench r3 executor-2-opus-high-1']);
    expect(up.stdout).toContain('executor 1: the task tests could not run');
  });
}, 240_000);

it('risk:security the runner never starts npx or npm from code (T-10.1-18)', () => {
  const text = readFileSync(join(root, 'scripts', 'r3-run.mjs'), 'utf8');
  expect(text).not.toMatch(/execFileSync\('(npx|npm)'|spawn\w*\('(npx|npm)'/);
});

// ---- Task 2: the planner with `gate plan` and its plan check; the verifier with its test report and criterion result ----

type Pure = {
  verifyIdOf: (classname: string | undefined, name: string) => string;
  junitResults: (xml: string) => Map<string, string>;
  criterionResult: (text: string, criterion: string) => string;
  closesBlocked: (reply: string) => boolean;
};
const runMod = async () => (await import(new URL('../../../scripts/r3-run.mjs', import.meta.url).href)) as Pure;

it('risk:parsing the verify id, the JUnit report, a criterion block and a closing BLOCKED are read as the agents write them (D-14)', async () => {
  const m = await runMod();
  // executor.md: classname, `#`, name, each trimmed, every run of whitespace a `-`; the name alone with no classname.
  expect(m.verifyIdOf(' test/a.test.ts ', ' the   case\tx ')).toBe('test/a.test.ts#the-case-x');
  expect(m.verifyIdOf(undefined, 'only name')).toBe('only-name');
  expect(m.verifyIdOf('', 'only name')).toBe('only-name');
  const xml = '<testsuites><testsuite><testcase classname="a.test.ts" name="ok &amp; fine"/><testcase classname="a.test.ts" name="red"><failure message="x"/></testcase>'
    + '<testcase classname="a.test.ts" name="skip"><skipped/></testcase><testcase classname="a.test.ts" name="twice"/><testcase classname="a.test.ts" name="twice"><error message="e"/></testcase></testsuite></testsuites>';
  expect([...m.junitResults(xml)]).toEqual([['a.test.ts#ok-&-fine', 'pass'], ['a.test.ts#red', 'fail'], ['a.test.ts#skip', 'skipped'], ['a.test.ts#twice', 'fail']]);
  const text = '---\nticket: "T-1"\n---\n\n## @ac-1 one\n\nResult: pass\n\n## @ac-12 twelve\n\nResult: fail\n\n## @ac-2 two\n\nTier: command\nResult: blocked\n';
  expect(m.criterionResult(text, 'ac-1')).toBe('pass');
  expect(m.criterionResult(text, 'ac-12')).toBe('fail');
  expect(m.criterionResult(text, '@ac-2')).toBe('blocked');
  expect(m.criterionResult(text, 'ac-3')).toBe('missing');
  expect(m.criterionResult('## @ac-4 four\n\nno result line\n', 'ac-4')).toBe('missing');
  expect(m.closesBlocked('BLOCKED: permission x\ncommits: a')).toBe(true);
  expect(m.closesBlocked('DONE\ncommits: a\nBLOCKED')).toBe(true);
  expect(m.closesBlocked('DONE\nthe BLOCKED word inside\ncommits: a')).toBe(false);
});

it("risk:regression a planner row runs `gate plan` in its own replay: exit 0 is pass, 1 fail, any other exit env, and the critic follow-up reads that run's plan (D-14, Discretion)", async () => {
  await withTmp(async (t) => {
    const { DATA_LINE } = await briefMod();
    const f = fixture(t);
    const planner = (n: number) => f.sample('planner', n, { base: f.C0, firstPlan: f.B, approach: true });
    f.write({ planner: { samples: [1, 2, 3, 4] } }, [planner(1), planner(2), planner(3), planner(4)], APPROVED);
    const plan = f.plan('planner');
    expect(plan.stderr, plan.stdout).toBe('');
    expect(plan.status).toBe(0);
    const tag = (n: number) => `planner-${n}-opus-high-1`;
    expect(plan.lines).toContain(`| bench r3 ${tag(1)} | accord-planner | opus | high | ${f.bench}/briefs/r3/${tag(1)}.md | - |`);
    // Every row has its own replay at the approved-Approach commit: no plan.md yet, the claim commit on top.
    for (const n of [1, 2, 3, 4]) {
      expect(f.git(`${f.bench}/r3/${tag(n)}`, 'rev-parse', 'HEAD~1')).toBe(f.C0);
      expect(existsSync(`${f.bench}/r3/${tag(n)}/accord/tickets/T-1/plan.md`)).toBe(false);
    }
    const brief = readFileSync(`${f.bench}/briefs/r3/${tag(1)}.md`, 'utf8');
    expect(brief).toContain('Mode: plan.');
    expect(brief).toContain(`${f.bench}/r3/${tag(1)}/accord/tickets/T-1.md`);
    expect(brief).toContain(`the commit the plan starts from: ${f.state().replays[tag(1)].head}`);
    expect(brief).toContain(`Work dir: ${f.bench}/r3/${tag(1)}`);
    expect(brief).toContain(`run accord as node ${f.cli}`);
    expect(brief).toContain(`${f.bench}/r3/${tag(1)}/.accord-reports/T-1/planner-input.md`);
    expect(brief).toContain(DATA_LINE);

    // Three runs write a plan and commit it; the fourth writes none.
    const texts: Record<number, string> = { 1: 'GATE-FAIL the plan is thin', 2: 'GATE-ENV', 3: 'a plan that holds' };
    for (const n of [1, 2, 3]) {
      const replay = `${f.bench}/r3/${tag(n)}`;
      mkdirSync(`${replay}/accord/tickets/T-1`, { recursive: true });
      writeFileSync(`${replay}/accord/tickets/T-1/plan.md`, `---\nbaseline: ${f.C0}\n---\n\n## Task 1\n${texts[n]}\n`);
      f.git(replay, 'add', 'accord/tickets/T-1/plan.md');
      writeFileSync(`${t}/message.txt`, 'plan: T-1 ready\n');
      f.git(replay, 'commit', '-q', '--no-verify', '-F', `${t}/message.txt`, '--cleanup=verbatim');
    }
    for (const n of [1, 2, 3, 4]) {
      f.writeRun({ id: `p${n}`, tag: tag(n), agent: 'accord-planner', model: 'opus', effort: 'high', steps: [[0, { name: 'Bash', input: { command: `cd ${f.bench}/r3/${tag(n)} && node ${f.cli} related T-1 --for planner` } }], [1, 'plan written']] });
    }
    const collect = f.collect('planner');
    expect(collect.stderr).toBe('');
    expect(collect.lines).toContain('counted: 4 of 4; not counted: 0');
    const checks = f.state().checks;
    expect(checks[tag(1)].gate).toBe('fail');
    expect(checks[tag(2)]).toMatchObject({ gate: 'env' });
    expect(checks[tag(2)].reason).toContain('gate plan exited 3');
    expect(checks[tag(3)]).toMatchObject({ gate: 'pass', reason: '' });

    const follow = f.followup('planner');
    expect(follow.stderr).toBe('');
    expect(follow.status).toBe(0);
    expect(follow.lines).toContain(`| bench r3 ${tag(1)}-check | accord-critic | opus | high | ${f.bench}/briefs/r3/${tag(1)}-check.md | - |`);
    expect(follow.lines).toContain(`left out: ${tag(4)}-check: the run left no accord/tickets/T-1/plan.md in its replay`);
    const critic = readFileSync(`${f.bench}/briefs/r3/${tag(1)}-check.md`, 'utf8');
    expect(critic).toContain('Mode: plan.');
    expect(critic).toContain(`${f.bench}/r3/${tag(1)}/accord/tickets/T-1.md`);
    expect(critic).toContain(`${f.bench}/r3/${tag(1)}/accord/tickets/T-1/plan.md`);
    expect(critic).toContain(DATA_LINE);
    expect(f.state().rows[`${tag(1)}-check`]).toMatchObject({ followup: true, of: tag(1), agent: 'accord-critic', mode: 'plan', part: 'planner' });
    expect(f.state().rows[`${tag(4)}-check`]).toBeUndefined();
  });
}, 240_000);

it("risk:regression the verifier replay holds the report of one tests.full run per sample, copied to its other rows, and each run's criterion result is read from its verification.md (D-14)", async () => {
  await withTmp((t) => {
    const f = fixture(t);
    f.write({ verifier: { samples: [101] } }, [f.sample('verifier', 101, { criterion: 'ac-2', severity: 'Must' })], APPROVED, ['verifier']);
    const plan = f.plan('verifier');
    expect(plan.stderr, plan.stdout).toBe('');
    expect(plan.status).toBe(0);
    const tags = ['verifier-101-sonnet-medium-1', 'verifier-101-sonnet-low-1', 'verifier-101-haiku-medium-1'];
    for (const tag of tags) {
      expect(plan.lines).toContain(`| bench r3 ${tag} | accord-verifier | ${tag.split('-')[2]} | ${tag.split('-')[3]} | ${f.bench}/briefs/r3/${tag}.md | - |`);
      expect(existsSync(`${f.bench}/r3/${tag}/out/junit.xml`)).toBe(true);
    }
    // tests.full ran once for the sample, however many arms it has.
    expect(readFileSync(`${t}/full-count.txt`, 'utf8')).toBe('x');
    // A second --plan makes nothing again.
    expect(f.plan('verifier').status).toBe(0);
    expect(readFileSync(`${t}/full-count.txt`, 'utf8')).toBe('x');
    const brief = readFileSync(`${f.bench}/briefs/r3/${tags[0]}.md`, 'utf8');
    expect(brief).toContain(`${f.bench}/r3/${tags[0]}/accord/tickets/T-1.md`);
    expect(brief).toContain(`Work dir: ${f.bench}/r3/${tags[0]}`);
    expect(brief).toContain(`run accord as node ${f.cli}`);

    const verification = (blocks: string) => `---\nticket: "T-1"\n---\n\n${blocks}`;
    const bodies = [verification('## @ac-1 one\n\nResult: pass\n\n## @ac-2 two\n\nResult: fail\n'), verification('## @ac-1 one\n\nResult: pass\n'), verification('## @ac-2 two\n\nTier: command\nResult: blocked\n')];
    tags.forEach((tag, i) => {
      mkdirSync(`${f.bench}/r3/${tag}/accord/tickets/T-1`, { recursive: true });
      writeFileSync(`${f.bench}/r3/${tag}/accord/tickets/T-1/verification.md`, bodies[i]);
      const [, , model, effort] = tag.split('-');
      f.writeRun({ id: `v${i}`, tag, agent: 'accord-verifier', model, effort, steps: [[0, { name: 'Bash', input: { command: `cd ${f.bench}/r3/${tag} && node ${f.cli} gate done T-1` } }], [1, 'verified']] });
    });
    expect(f.collect('verifier').lines).toContain('counted: 3 of 3; not counted: 0');
    const checks = f.state().checks;
    expect(checks[tags[0]]).toMatchObject({ criterion: 'fail' });
    expect(checks[tags[1]]).toMatchObject({ criterion: 'missing' });
    expect(checks[tags[2]]).toMatchObject({ criterion: 'blocked' });
  });
}, 240_000);

// ---- Task 3: the scout's step-up by its own check and score ----

it("risk:complex-branching the scout's opus row exists only where sonnet medium fails accord scout check or scores below haiku low, and --collect records the score (10.1-ac-9, D-20)", async () => {
  await withTmp((t) => {
    const f = fixture(t);
    const scout = (n: number) => f.sample('scout', n, { mode: 'snapshot' });
    f.write({ scout: { samples: [1, 2, 3, 4, 5] } }, [1, 2, 3, 4, 5].map(scout), APPROVED, ['scout']);
    const plan = f.plan('scout');
    expect(plan.stderr, plan.stdout).toBe('');
    expect(plan.status).toBe(0);
    const tag = (n: number, arm: string) => `scout-${n}-${arm}-1`;
    // Before anything is collected there is no step-up row.
    const early = f.stepUp('scout');
    expect(early.status).toBe(2);
    expect(early.stderr).toContain('--collect --part scout');
    expect(Object.keys(f.state().rows).some((x) => x.includes('opus'))).toBe(false);

    // The true file list of every sample is notes.txt (t/T-1 changed it). `good` names it, `lost` names another tracked file, `bad` lists a file git does not track.
    const good = '## Files\n- notes.txt\n';
    const lost = '## Files\n- src.txt\n';
    const bad = '## Files\n- nope.txt\n';
    const replies: [number, string, string][] = [
      [1, 'haiku-low', good], [1, 'sonnet-medium', bad], // sonnet fails the check: a row
      [2, 'haiku-low', good], [2, 'sonnet-medium', good], // equal on every measure: none
      [3, 'haiku-low', good], [3, 'sonnet-medium', lost], // passes, recall below haiku low: a row
      [4, 'haiku-low', lost], [4, 'sonnet-medium', good], // above haiku low: none
      [5, 'sonnet-medium', good], // haiku low not collected: waits
    ];
    replies.forEach(([n, arm, reply], i) => {
      const [model, effort] = arm.split('-');
      f.writeRun({ id: `s${i}`, tag: tag(n, arm), agent: 'accord-scout', model, effort, steps: [[0, { name: 'Bash', input: { command: `ls ${f.bench}/r3/scout-${n}` } }], [1, reply]] });
    });
    const collect = f.collect('scout');
    expect(collect.stderr, collect.stdout).toBe('');
    expect(collect.lines).toContain('counted: 9 of 15; not counted: 0');
    const checks = f.state().checks;
    expect(checks[tag(1, 'haiku-low')].scout).toEqual({ check: 1, measures: { check: 1, falseClaims: 0, recall: 1 } });
    expect(checks[tag(1, 'sonnet-medium')].scout).toEqual({ check: 0, measures: { check: 0, falseClaims: 0, recall: 0 } });
    expect(checks[tag(3, 'sonnet-medium')].scout).toEqual({ check: 1, measures: { check: 1, falseClaims: 0, recall: 0 } });

    const up = f.stepUp('scout');
    expect(up.stderr).toBe('');
    expect(up.status).toBe(0);
    const rows = up.lines.filter((l) => l.startsWith('| bench r3 ')).map((l) => l.split(' | ').slice(0, 4).join(' | '));
    expect(rows).toEqual(['| bench r3 scout-1-opus-medium-1 | accord-scout | opus | medium', '| bench r3 scout-3-opus-medium-1 | accord-scout | opus | medium']);
    expect(up.stdout).toContain('waiting: scout 5: the default haiku low run is not collected and scored');
    expect(up.stdout).toContain(`note: ${tag(1, 'opus-medium')}: run because ${tag(1, 'sonnet-medium')}: its reply fails accord scout check`);
    expect(up.stdout).toContain(`note: ${tag(3, 'opus-medium')}: run because ${tag(3, 'sonnet-medium')}: wiring recall: 0 against 1 for the default haiku low`);
    // The opus row reads the sample's own read-only replay, the one the other arms read.
    const row = f.state().rows[tag(1, 'opus-medium')];
    expect(row).toMatchObject({ stepUp: true, when: 'sonnet medium', model: 'opus', effort: 'medium', replay: `${f.bench}/r3/scout-1` });
    expect(readFileSync(`${f.bench}/briefs/r3/${tag(1, 'opus-medium')}.md`, 'utf8')).toContain(`${f.bench}/r3/scout-1/accord/tickets/T-1.md`);
    expect(f.state().rows[tag(2, 'opus-medium')]).toBeUndefined();
    expect(f.state().rows[tag(4, 'opus-medium')]).toBeUndefined();
    expect(f.state().rows[tag(5, 'opus-medium')]).toBeUndefined();
  });
}, 300_000);

// ---- 10.1-23 task 1: a step-up row is collected and checked like a base row of its part (gap ac-9) ----

it('risk:regression an executor opus step-up row gets its task-test check at --collect and a review row at --followup (10.1-23, ac-9, D-15)', async () => {
  await withTmp((t) => {
    const f = fixture(t);
    f.write({ executor: { samples: [1] } }, [f.executor(1)], APPROVED);
    expect(f.plan('executor').status).toBe(0);
    const tag = 'executor-1-sonnet-high-1';
    const opus = 'executor-1-opus-high-1';
    f.build(`${f.bench}/r3/${tag}`, 'red');
    f.runExecutor('e1', tag, 'DONE\ncommits: abc build');
    expect(f.collect('executor').lines).toContain('counted: 1 of 1; not counted: 0');
    expect(f.stepUp('executor').status).toBe(0);
    expect(f.state().rows[opus]).toMatchObject({ stepUp: true });

    // The opus run builds the task green.
    f.build(`${f.bench}/r3/${opus}`, 'green');
    f.runExecutor('e2', opus, 'DONE\ncommits: abc build', 'opus', 'high');
    const collect = f.collect('executor');
    expect(collect.stderr).toBe('');
    expect(collect.lines).toContain('counted: 2 of 2; not counted: 0');
    expect(f.state().checks[opus]).toMatchObject({ runId: 'e2', tests: 'pass', finished: true });
    // The default's own check is not made again, and nothing about the step-up row changes the base row's check.
    expect(f.state().checks[tag]).toMatchObject({ runId: 'e1', tests: 'fail', finished: true });

    const follow = f.followup('executor');
    expect(follow.stderr).toBe('');
    expect(follow.status).toBe(0);
    const check = `${opus}-check`;
    expect(follow.lines).toContain(`| bench r3 ${check} | accord-reviewer | sonnet | high | ${f.bench}/briefs/r3/${check}.md | - |`);
    expect(readFileSync(`${f.bench}/files/r3/${check}/package.md`, 'utf8')).toContain(`args --base ${f.B}`);
    expect(f.state().rows[check]).toMatchObject({ followup: true, of: opus, part: 'executor' });
    // A review row of the base arm is made as before.
    expect(follow.lines).toContain(`| bench r3 ${tag}-check | accord-reviewer | sonnet | high | ${f.bench}/briefs/r3/${tag}-check.md | - |`);
  });
}, 240_000);

it('risk:regression a scout opus step-up row gets its `accord scout check` and score at --collect (10.1-23, ac-9, D-20)', async () => {
  await withTmp((t) => {
    const f = fixture(t);
    f.write({ scout: { samples: [1] } }, [f.sample('scout', 1, { mode: 'snapshot' })], APPROVED, ['scout']);
    expect(f.plan('scout').status).toBe(0);
    const tag = (arm: string) => `scout-1-${arm}-1`;
    const reply = (id: string, arm: string, text: string) => {
      const [model, effort] = arm.split('-');
      f.writeRun({ id, tag: tag(arm), agent: 'accord-scout', model, effort, steps: [[0, { name: 'Bash', input: { command: `ls ${f.bench}/r3/scout-1` } }], [1, text]] });
    };
    reply('s1', 'haiku-low', '## Files\n- notes.txt\n');
    reply('s2', 'sonnet-medium', '## Files\n- nope.txt\n');
    expect(f.collect('scout').lines).toContain('counted: 2 of 3; not counted: 0');
    expect(f.stepUp('scout').status).toBe(0);
    expect(f.state().rows[tag('opus-medium')]).toMatchObject({ stepUp: true });

    reply('s3', 'opus-medium', '## Files\n- notes.txt\n');
    const collect = f.collect('scout');
    expect(collect.stderr, collect.stdout).toBe('');
    expect(collect.lines).toContain('counted: 3 of 4; not counted: 0');
    expect(f.state().checks[tag('opus-medium')]).toMatchObject({ runId: 's3', scout: { check: 1, measures: { check: 1, falseClaims: 0, recall: 1 } } });
    expect(f.state().checks[tag('sonnet-medium')].scout).toMatchObject({ check: 0 });
    // --pending still lists the part's open rows (the arm that has no run) with no crash.
    const pending = f.cmd('--pending', '--part', 'scout');
    expect(pending.status).toBe(0);
    expect(pending.stdout).toContain('pending rows:');
  });
}, 300_000);

// ---- 10.1-23 task 3: every tool with a command feeds the contamination scan (review WR-09) ----

it('risk:security a PowerShell call naming a path outside the replay marks the run contaminated, one inside it does not (10.1-23, ac-5, WR-09)', async () => {
  await withTmp((t) => {
    const f = fixture(t);
    f.write({ scout: { samples: [1] } }, [f.sample('scout', 1, { mode: 'snapshot' })], APPROVED, ['scout']);
    expect(f.plan('scout').status).toBe(0);
    const tag = (arm: string) => `scout-1-${arm}-1`;
    const run = (id: string, arm: string, name: string, command: string) => {
      const [model, effort] = arm.split('-');
      f.writeRun({ id, tag: tag(arm), agent: 'accord-scout', model, effort, steps: [[0, { name, input: { command } }], [1, '## Files\n- notes.txt\n']] });
    };
    run('s1', 'haiku-low', 'PowerShell', `Get-Content ${f.repo}/accord/tickets/T-1.md`);
    run('s2', 'sonnet-medium', 'PowerShell', `Get-Content ${f.bench}/r3/scout-1/accord/tickets/T-1.md`);
    const collect = f.collect('scout');
    expect(collect.stderr, collect.stdout).toBe('');
    const runs = f.state().runs;
    expect(runs[tag('haiku-low')].commands).toEqual([expect.objectContaining({ command: `Get-Content ${f.repo}/accord/tickets/T-1.md` })]);
    expect(runs[tag('haiku-low')].contaminated).toHaveLength(1);
    expect(runs[tag('haiku-low')].contaminated[0]).toContain('outside the replay');
    expect(runs[tag('sonnet-medium')].contaminated).toEqual([]);
  });
}, 300_000);

// ---- 10.1-23 task 4: a re-run of a writer row starts in a clean replay (review CR-01) ----

it('risk:regression --reset-replay puts a writer replay back at its claim commit and removes what the first run left, ignored files included (10.1-23, ac-5, CR-01)', async () => {
  await withTmp((t) => {
    const f = fixture(t);
    f.write({ executor: { samples: [1] } }, [f.executor(1)], APPROVED);
    expect(f.plan('executor').status).toBe(0);
    const tag = 'executor-1-sonnet-high-1';
    const replay = `${f.bench}/r3/${tag}`;
    const head = f.state().replays[tag].head;
    // The first run: a commit, an untracked file, a folder of the CLI's reports and a modified tracked file.
    f.build(replay, 'red');
    writeFileSync(`${replay}/leftover.txt`, 'x');
    mkdirSync(`${replay}/.accord-reports/T-1`, { recursive: true });
    writeFileSync(`${replay}/.accord-reports/T-1/old.md`, 'old');
    writeFileSync(`${replay}/.gitignore`, 'ignored.log\n');
    writeFileSync(`${replay}/ignored.log`, 'log');
    // Setup output stays: a re-run does not install again.
    mkdirSync(`${replay}/node_modules/pkg`, { recursive: true });
    writeFileSync(`${replay}/node_modules/pkg/index.js`, 'kept');
    writeFileSync(`${replay}/jt.cjs`, 'changed');
    expect(f.git(replay, 'rev-parse', 'HEAD')).not.toBe(head);

    const reset = f.cmd('--reset-replay', tag);
    expect(reset.stderr).toBe('');
    expect(reset.status).toBe(0);
    expect(reset.stdout).toContain(`reset: ${tag}`);
    expect(f.git(replay, 'rev-parse', 'HEAD')).toBe(head);
    expect(readFileSync(`${replay}/src.txt`, 'utf8').replace(/\r?\n$/, '')).toBe('built');
    expect(readFileSync(`${replay}/jt.cjs`, 'utf8')).toContain('node:fs');
    for (const gone of ['leftover.txt', '.accord-reports', 'ignored.log', '.gitignore']) expect(existsSync(`${replay}/${gone}`), gone).toBe(false);
    expect(readFileSync(`${replay}/node_modules/pkg/index.js`, 'utf8')).toBe('kept');
    expect(f.git(replay, 'status', '--porcelain', '--ignored').replace(/\r/g, '')).toBe('?? node_modules/');
    expect(f.state().replays[tag]).toMatchObject({ head, resets: 1 });
    expect(f.state().replays[tag].resetAt).toMatch(/^\d{4}-\d\d-\d\dT/);
    // A second reset of a clean replay changes nothing and counts again.
    expect(f.cmd('--reset-replay', tag).status).toBe(0);
    expect(f.state().replays[tag].resets).toBe(2);
  });
}, 240_000);

it('risk:security --reset-replay refuses a folder with no bench marker naming it, a reader replay and an unknown tag, and deletes nothing (10.1-23, CR-01)', async () => {
  await withTmp((t) => {
    const f = fixture(t);
    f.write({ executor: { samples: [1] }, scout: { samples: [1] } }, [f.executor(1), f.sample('scout', 1, { mode: 'snapshot' })], APPROVED, ['scout']);
    expect(f.plan('executor').status).toBe(0);
    expect(f.plan('scout').status).toBe(0);
    const tag = 'executor-1-sonnet-high-1';
    const replay = `${f.bench}/r3/${tag}`;
    f.build(replay, 'red');
    writeFileSync(`${replay}/leftover.txt`, 'x');
    const before = f.git(replay, 'rev-parse', 'HEAD');
    // The marker names another folder: refused.
    writeFileSync(`${replay}/.git/accord-bench-r3`, `${t}/elsewhere`);
    const refused = f.cmd('--reset-replay', tag);
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain('accord-bench-r3');
    // No marker at all: refused.
    rmSync(`${replay}/.git/accord-bench-r3`);
    expect(f.cmd('--reset-replay', tag).status).toBe(2);
    expect(f.git(replay, 'rev-parse', 'HEAD')).toBe(before);
    expect(existsSync(`${replay}/leftover.txt`)).toBe(true);
    // A reader part's replay is shared and read-only; an unknown tag has no replay.
    const reader = f.cmd('--reset-replay', 'scout-1-haiku-low-1');
    expect(reader.status).toBe(2);
    expect(reader.stderr).toContain('writer');
    const unknown = f.cmd('--reset-replay', 'executor-9-sonnet-high-1');
    expect(unknown.status).toBe(2);
    expect(unknown.stderr).toContain('no replay');
    expect(f.cmd('--reset-replay').status).toBe(2);
  });
}, 240_000);

it('risk:regression a writer row whose first run is not counted is told to reset its replay by --pending and --plan, and a counted one is not (10.1-23, CR-01)', async () => {
  await withTmp((t) => {
    const f = fixture(t);
    f.write({ executor: { samples: [1, 2] } }, [f.executor(1), f.executor(2)], APPROVED);
    expect(f.plan('executor').status).toBe(0);
    const tag = (n: number) => `executor-${n}-sonnet-high-1`;
    // Run 1 reads the real checkout (contaminated); run 2 is clean.
    f.build(`${f.bench}/r3/${tag(1)}`, 'green');
    f.writeRun({ id: 'e1', tag: tag(1), agent: 'accord-executor', model: 'sonnet', effort: 'high', steps: [[0, { name: 'Bash', input: { command: `cat ${f.repo}/notes.txt` } }], [1, 'DONE\ncommits: abc']] });
    f.build(`${f.bench}/r3/${tag(2)}`, 'green');
    f.runExecutor('e2', tag(2), 'DONE\ncommits: abc build');
    const collect = f.collect('executor');
    expect(collect.lines).toContain('counted: 1 of 2; not counted: 1');
    const pending = f.cmd('--pending', '--part', 'executor');
    const row = pending.lines.find((l) => l.startsWith(`| bench r3 ${tag(1)} `));
    expect(row).toContain(`--reset-replay ${tag(1)}`);
    expect(pending.lines.some((l) => l.startsWith(`| bench r3 ${tag(2)} `))).toBe(false);
    expect(pending.stdout).not.toContain(`--reset-replay ${tag(2)}`);
    const again = f.plan('executor');
    expect(again.status).toBe(0);
    expect(again.stdout).toContain(`reset: ${tag(1)}: the replay holds the work of its earlier run`);
    expect(again.stdout).toContain(`--reset-replay ${tag(1)}`);
    expect(again.stdout).not.toContain(`--reset-replay ${tag(2)}`);
    // Once the replay is reset the notice goes; the row stays open until a clean run is counted, and the reset is recorded.
    expect(f.cmd('--reset-replay', tag(1)).status).toBe(0);
    expect(f.state().replays[tag(1)].resets).toBe(1);
    expect(f.plan('executor').stdout).not.toContain('--reset-replay');
    const after = f.cmd('--pending', '--part', 'executor');
    expect(after.stdout).not.toContain('--reset-replay');
    expect(after.stdout).toContain('pending rows: 1');
  });
}, 240_000);
