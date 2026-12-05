import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import * as core from '../src/index.js';
import { CONFIG, done, laneTicket } from '../../../test/helpers/lane.js';

// The free re-score of the saved scout replies (Phase 9 plan 07, D-12, D-13): scripts/rescore.mjs is pure, scripts/rescore-run.mjs reads the transcripts and git. Both are imported by URL.
type Sample = { agent: string; n: number; ticket: string; base: string; main?: string; root?: string; elsewhere?: string[]; files?: unknown[]; pairs?: unknown[] };
type Deps = { readSessions: unknown; mainBench: (repo: string) => { main: string; bench: string }; truthOf: unknown; defaultRef: unknown };
type Counts = Record<number, { first: number; fix: number }>;
type RunMod = { rescoreMain: (args: string[], opts: { repo: string; deps: Deps; expected?: Counts; ref?: string; out?: { write: (s: string) => void }; err?: { write: (s: string) => void } }) => Promise<number> };
type GraphMod = {
  graphCommand: (file: string) => { exe: string; pre: string[] };
  graphIndex: (input: { graph: string; dir: string; run?: unknown }) => void;
  graphFiles: (input: { graph: string; dir: string; seeds: string[]; tracked?: string[]; run?: (exe: string, args: string[], opts: { cwd: string; timeout: number; env: Record<string, string | undefined> }) => string; cache?: Map<string, string[]>; skipped?: string[] }) => string[];
};
type Reply = { tag: string; set: string; n: number; model: string; effort: string; k: number; fix: boolean; reply: string };
type Scored = {
  passWithB: boolean; passWithoutB: boolean; removedByB: number; recall: number; recallReply: number; missed: { path: string; kind: string }[]; missedReply: string[]; listed: number; left: number; listedUncapped: number;
  shownByA: number; shownByAUncapped: number; shownByAReply: number; recallUpperA: number; recallUpperAUncapped: number; recallUpperAReply: number; hasFiles: boolean;
  seeds: string[]; shownByAUncappedPaths: string[]; shownPaths: string[]; shownByGraph: number | null; shownByGraphPaths: string[]; graph12: string[] | null; shownByGraph12: number | null; graphOnlyPaths: string[]; d05OnlyPaths: string[]; graph12Only: number | null; d05Only12: number | null;
};
type PureMod = {
  R2_EXPECTED: Counts;
  r2Replies: (runs: { desc: string; lastText: string; id: string }[]) => Reply[];
  r3Replies: (round: unknown) => (Reply & { kind: string; ticket: string })[];
  checkR2Counts: (replies: { n: number; fix: boolean }[], expected: Counts) => string[];
  rescoreReply: (input: { reply: string; facts: { tracked: string[]; read: (p: readonly string[]) => (string | undefined)[]; config?: string; ticket?: string }; truth: string[]; core: unknown; graph?: string[] }) => Scored;
  orderLikeD05: (paths: string[], core: unknown) => string[];
  rescoreReport: (input: Record<string, unknown>) => string;
};

const runMod = async () => (await import(new URL('../../../scripts/rescore-run.mjs', import.meta.url).href)) as RunMod;
const graphMod = async () => (await import(new URL('../../../scripts/codegraph.mjs', import.meta.url).href)) as GraphMod;
const STUB = fileURLToPath(new URL('./fixtures/benchmark/graph-stub.mjs', import.meta.url)).replaceAll('\\', '/');
const pureMod = async () => (await import(new URL('../../../scripts/rescore.mjs', import.meta.url).href)) as PureMod;
const benchMod = async () => (await import(new URL('../../../scripts/benchmark.mjs', import.meta.url).href)) as { readSessions: unknown; truthOf: unknown; defaultRef: unknown };

const BASE_CONFIG = 'adapter: none\n';
const A_TS = 'export const alpha = 1;\n';
const B_TS = "import { alpha } from './a.js';\nexport const beta = alpha + 1;\n";
const TEST_TS = "import { alpha } from '../src/a.js';\nconsole.log(alpha);\n";

// A repository `<t>/repo`: base B holds src/a.ts, src/b.ts (imports a.ts), test/a.test.ts (imports a.ts) and the config; ticket T-1's branch changes src/a.ts and src/b.ts and adds accord/tickets/T-1/ (scout.md, verification.md);
// it is merged into main as `t/T-1`. With `rich`, B also holds src/d.ts and the ticket file accord/tickets/T-1.md; main gains src/late.ts after B, which the branch (having merged main) changes; the branch also changes the ticket file; and
// a follow-up commit on main, not a `t/T-1` merge, changes src/d.ts and adds accord/tickets/T-1/review.md, and a bulk edit by another change modifies the folder's verification.md and test/a.test.ts without adding a file there.
// So core's rule (first-parent commits that add a file to the ticket's folder) finds src/a.ts, src/b.ts and src/d.ts, the bulk edit is left out, truthOf finds
// accord/tickets/T-1.md, src/a.ts and src/b.ts, and src/late.ts is changed by the ticket but not tracked at B. Returns the repository, the base, the bench root `<t>/bench`, a transcript folder `<t>/transcripts`, the `deps` that point the bench
// root there, and `writeSamples`, which writes scripts/benchmark-samples.json (sample 1 is ticket T-1 at B).
async function fixture(t: string, opts: { rich?: boolean } = {}) {
  const repo = t + '/repo';
  mkdirSync(repo + '/src', { recursive: true });
  mkdirSync(repo + '/test', { recursive: true });
  mkdirSync(repo + '/accord/tickets', { recursive: true });
  mkdirSync(repo + '/scripts', { recursive: true });
  const git = (...a: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...a], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-q', '-b', 'main');
  writeFileSync(repo + '/accord/config.yml', BASE_CONFIG);
  writeFileSync(repo + '/src/a.ts', A_TS);
  writeFileSync(repo + '/src/b.ts', B_TS);
  writeFileSync(repo + '/test/a.test.ts', TEST_TS);
  if (opts.rich) {
    writeFileSync(repo + '/src/d.ts', 'export const delta = 4;\n');
    writeFileSync(repo + '/accord/tickets/T-1.md', '---\nid: "T-1"\n---\n\n## Intent\nx\n');
  }
  git('add', '.');
  git('commit', '-q', '--no-verify', '-m', 'base');
  const base = git('rev-parse', 'HEAD');
  git('checkout', '-q', '-b', 't/T-1');
  if (opts.rich) {
    git('checkout', '-q', 'main');
    writeFileSync(repo + '/src/late.ts', 'export const late = 1;\n');
    git('add', '-A');
    git('commit', '-q', '--no-verify', '-m', 'late');
    git('checkout', '-q', 't/T-1');
    git('merge', '-q', '--no-edit', 'main');
    writeFileSync(repo + '/src/late.ts', 'export const late = 2;\n');
    writeFileSync(repo + '/accord/tickets/T-1.md', '---\nid: "T-1"\n---\n\n## Intent\ny\n');
  }
  writeFileSync(repo + '/src/a.ts', 'export const alpha = 11;\n');
  writeFileSync(repo + '/src/b.ts', "import { alpha } from './a.js';\nexport const beta = alpha + 2;\n");
  mkdirSync(repo + '/accord/tickets/T-1', { recursive: true });
  writeFileSync(repo + '/accord/tickets/T-1/scout.md', '## Files\n- `src/a.ts`\n');
  writeFileSync(repo + '/accord/tickets/T-1/verification.md', 'verified\n');
  git('add', '-A');
  git('commit', '-q', '--no-verify', '-m', 'T-1 work');
  git('checkout', '-q', 'main');
  git('merge', '--no-ff', '-q', '-m', "Merge branch 't/T-1'", 't/T-1');
  if (opts.rich) {
    writeFileSync(repo + '/src/d.ts', 'export const delta = 5;\n');
    writeFileSync(repo + '/accord/tickets/T-1/review.md', 'reviewed\n');
    git('add', '-A');
    git('commit', '-q', '--no-verify', '-m', 'T-1 review fixes');
    // a bulk edit of ticket records by another change: it modifies a file of the ticket's folder and a file of the base, and adds nothing to the folder
    writeFileSync(repo + '/accord/tickets/T-1/verification.md', 'verified, edited\n');
    writeFileSync(repo + '/test/a.test.ts', TEST_TS + '// bulk\n');
    git('add', '-A');
    git('commit', '-q', '--no-verify', '-m', 'Merge pull request #9 from x/t/T-2 bulk edit');
  }
  const writeSamples = (extra: Partial<Sample>[] = []) => {
    const one: Sample = { agent: 'accord-scout', n: 1, ticket: 'T-1', base, root: '', elsewhere: [], files: [], pairs: [] };
    writeFileSync(repo + '/scripts/benchmark-samples.json', JSON.stringify({ round: 1, samples: [one, ...extra.map((e) => ({ ...one, ...e }))] }, null, 2));
  };
  writeSamples();
  const folder = t + '/transcripts';
  mkdirSync(folder, { recursive: true });
  const bench = t + '/bench';
  const { readSessions, truthOf, defaultRef } = await benchMod();
  const deps: Deps = { readSessions, truthOf, defaultRef, mainBench: () => ({ main: repo, bench }) };
  return { repo, base, folder, bench, deps, git, writeSamples };
}

// One saved run: `<folder>/<session>/subagents/agent-<id>.{meta.json,jsonl}`, its last hand-back `reply`, and the session's own `<session>.jsonl`.
function saveRun(folder: string, session: string, id: string, description: string, reply: string, model = 'haiku', effort = 'low') {
  const sub = join(folder, session, 'subagents');
  mkdirSync(sub, { recursive: true });
  writeFileSync(join(folder, session + '.jsonl'), JSON.stringify({ type: 'user', timestamp: '2026-11-02T10:00:00.000Z', message: { content: 'start' } }) + '\n');
  writeFileSync(join(sub, `agent-${id}.meta.json`), JSON.stringify({ agentType: 'accord-scout', description, model, effort }));
  const line = { type: 'assistant', timestamp: '2026-11-02T10:01:00.000Z', message: { id: 'm' + id, model: 'claude-' + model, content: [{ type: 'tool_use', id: 'tu' + id, name: 'SubagentHandback', input: { message: reply } }], usage: { input_tokens: 1, output_tokens: 1 } } };
  writeFileSync(join(sub, `agent-${id}.jsonl`), JSON.stringify(line) + '\n');
}

const SHORT_REPLY = '## Files\n- `a.ts`\n\n## Facts\n- alpha is exported, `a.ts:1`\n';

const sink = () => {
  const chunks: string[] = [];
  return { write: (s: string) => void chunks.push(s), text: () => chunks.join('') };
};

const withTemp = async (body: (t: string) => Promise<void>) => {
  const t = realpathSync.native(mkdtempSync(join(tmpdir(), 'rescore-'))).replaceAll('\\', '/');
  try {
    await body(t);
  } finally {
    rmSync(t, { recursive: true, force: true });
  }
};

const reportOf = (repo: string) => readFileSync(join(repo, 'docs', 'benchmark', 'round-r2-rescore.md'), 'utf8');
const worktrees = (repo: string) => execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: repo, encoding: 'utf8' }).split('\n').filter((l) => l.startsWith('worktree '));
const rescoreFolder = (bench: string) => (existsSync(bench + '/rescore') ? readdirSync(bench + '/rescore') : []);
// The text of one section of the report: from its `## ` heading to the next one.
const section = (report: string, heading: string) => {
  const at = report.indexOf('\n## ' + heading);
  if (at < 0) return '';
  const rest = report.slice(at + 1);
  const next = rest.indexOf('\n## ', 3);
  return next < 0 ? rest : rest.slice(0, next);
};

it('risk:calculation one saved reply is re-scored at its base with path expansion and the candidate list and reaches a report row at no model cost (9-ac-8, D-13)', async () => {
  await withTemp(async (t) => {
    const f = await fixture(t);
    saveRun(f.folder, 's1', 'a1', 'bench r2-scout scout-1-haiku-low-1', SHORT_REPLY);
    const { rescoreMain } = await runMod();
    const out = sink();
    const err = sink();
    const code = await rescoreMain(['--rescore', f.folder], { repo: f.repo, deps: f.deps, expected: { 1: { first: 1, fix: 0 } }, out, err });
    expect(err.text()).toBe('');
    expect(code).toBe(0);
    const report = reportOf(f.repo);
    expect(report).toContain('weighted cost: 0');
    // B: the reply passes now, would not pass without path expansion, and expansion removes 2 failure lines (the `## Files` entry and the citation)
    expect(section(report, 'B:')).toMatch(/\| 1 \(T-1\) \| haiku low \| first \| 1 \| 1 \| 0 \| 2 \|/);
    // A, `## Files` scope: recall 0.5 now (src/b.ts missed), the candidate list shows it, upper bound 1
    expect(section(report, 'A:')).toMatch(/\| 1 \(T-1\) \| first \| 1 \| 2 \| 1 \| 1 \| 1 \| 0\.5 \| 1 \|/);
    expect(rescoreFolder(f.bench)).toEqual([]);
    expect(worktrees(f.repo)).toHaveLength(1);
  });
});

it('risk:calculation recall is scored in both scopes, a path named only under Facts raises the whole-reply one and not the Files one (9-ac-8, D-13, R10)', async () => {
  const { rescoreReply } = await pureMod();
  const files = new Map([
    ['src/a.ts', A_TS],
    ['src/b.ts', B_TS],
    ['test/a.test.ts', TEST_TS],
  ]);
  const facts = { tracked: [...files.keys()], read: (paths: readonly string[]) => paths.map((p) => files.get(p)) };
  const reply = '## Files\n- `src/a.ts`\n\n## Facts\n- b uses alpha, `src/b.ts:2`\n';
  const row = rescoreReply({ reply, facts, truth: ['src/a.ts', 'src/b.ts'], core });
  expect(row.recall).toBe(0.5);
  expect(row.recallReply).toBe(1);
  expect(row.missed.map((m) => m.path)).toEqual(['src/b.ts']);
  expect(row.missedReply).toEqual([]);
  // the whole-reply scope has nothing left for the candidate list to show; the Files scope does
  expect(row.shownByA).toBe(1);
  expect(row.shownByAReply).toBe(0);
  expect(row.recallUpperA).toBe(1);
  expect(row.recallUpperAReply).toBe(1);
  expect(row.passWithB).toBe(true);
  expect(row.passWithoutB).toBe(true);
  expect(row.removedByB).toBe(0);
  // a reply with no `## Files` section is scored, seeds no candidate and shows nothing
  const bare = rescoreReply({ reply: '## Facts\n- alpha is exported, `src/a.ts:1`\n', facts, truth: ['src/a.ts', 'src/b.ts'], core });
  expect(bare.hasFiles).toBe(false);
  expect(bare.passWithB).toBe(false);
  expect(bare.listed).toBe(0);
  expect(bare.shownByA).toBe(0);
  expect(bare.recall).toBe(0);
  expect(bare.recallReply).toBe(0.5);
});

it('risk:calculation the candidate list is counted capped and uncapped and its listed and left-out numbers are reported (9-ac-8, D-12)', async () => {
  const { rescoreReply } = await pureMod();
  const importers = Array.from({ length: 14 }, (_, i) => `src/i${String(i + 1).padStart(2, '0')}.ts`);
  const files = new Map<string, string>([['src/a.ts', A_TS], ...importers.map((p): [string, string] => [p, "import { alpha } from './a.js';\nexport const x = alpha;\n"])]);
  const facts = { tracked: [...files.keys()], read: (paths: readonly string[]) => paths.map((p) => files.get(p)) };
  const truth = ['src/a.ts', ...importers];
  const row = rescoreReply({ reply: '## Files\n- `src/a.ts`\n', facts, truth, core });
  expect(core.CANDIDATE_CAP).toBe(12);
  expect(row.missed).toHaveLength(14);
  expect(row.listed).toBe(12);
  expect(row.left).toBe(2);
  expect(row.listedUncapped).toBe(14);
  expect(row.shownByA).toBe(12);
  expect(row.shownByAUncapped).toBe(14);
  expect(row.recallUpperA).toBe((15 - 14 + 12) / 15);
  expect(row.recallUpperAUncapped).toBe(1);
});

it('risk:parsing replies are read from runs described bench r2-scout, repairs apart from first replies, and a round r3 file gives its scout replies (9-ac-8, D-13)', async () => {
  const { r2Replies, r3Replies } = await pureMod();
  const runs = [
    { desc: 'bench r2-scout scout-4-sonnet-high-2', lastText: 'second', id: 'a' },
    { desc: 'bench r2-scout scout-4-haiku-low-1-fix', lastText: 'repair', id: 'b' },
    { desc: 'bench r2-scout scout-4-haiku-low-1', lastText: 'first', id: 'c' },
    { desc: 'bench r2-replica scout-4-haiku-low-1', lastText: 'other round', id: 'd' },
    { desc: 'bench r3 scout-1-haiku-low-1', lastText: 'other round', id: 'e' },
  ];
  const found = r2Replies(runs);
  expect(found.map((r) => r.tag)).toEqual(['scout-4-haiku-low-1', 'scout-4-sonnet-high-2', 'scout-4-haiku-low-1-fix']);
  expect(found.map((r) => r.fix)).toEqual([false, false, true]);
  expect(found.map((r) => r.reply)).toEqual(['first', 'second', 'repair']);
  expect(found[1]).toMatchObject({ n: 4, model: 'sonnet', effort: 'high', k: 2 });
  const round = {
    parts: {
      scout: {
        runs: [
          { tag: 'scout-1-haiku-low-1', kind: 'arm', n: 1, ticket: 'T-1', model: 'haiku', effort: 'low', k: 1, reply: 'one' },
          { tag: 'scout-1-opus-medium-1', kind: 'step-up', n: 1, ticket: 'T-1', model: 'opus', effort: 'medium', k: 1, reply: 'two' },
        ],
      },
      verifier: { runs: [{ tag: 'verifier-1-x', n: 1, reply: 'no' }] },
    },
  };
  const r3 = r3Replies(round);
  expect(r3.map((r) => [r.set, r.tag, r.kind, r.reply])).toEqual([
    ['r3', 'scout-1-haiku-low-1', 'arm', 'one'],
    ['r3', 'scout-1-opus-medium-1', 'step-up', 'two'],
  ]);
  expect(r3Replies({ parts: {} })).toEqual([]);
});

it('risk:regression the count check names the counts it found against each sample own entry and the run stops with exit 2 and writes nothing (9-ac-8, D-13)', async () => {
  const { checkR2Counts, R2_EXPECTED } = await pureMod();
  const make = (n: number, first: number, fix: number) => [...Array.from({ length: first }, () => ({ n, fix: false })), ...Array.from({ length: fix }, () => ({ n, fix: true }))];
  expect(Object.keys(R2_EXPECTED)).toEqual(['1', '2', '4', '5']);
  for (const n of [1, 2, 4, 5]) expect(R2_EXPECTED[n]).toEqual({ first: 18, fix: 9 });
  const all = [1, 2, 4, 5].flatMap((n) => make(n, 18, 9));
  expect(checkR2Counts(all, R2_EXPECTED)).toEqual([]);
  const short = [...make(1, 17, 9), ...make(2, 18, 9), ...make(4, 18, 9), ...make(5, 18, 9)];
  const problems = checkR2Counts(short, R2_EXPECTED);
  expect(problems).toHaveLength(1);
  expect(problems[0]).toContain('sample 1');
  expect(problems[0]).toContain('17');
  expect(problems[0]).toContain('18');
  // a sample the replies hold that `expected` has no entry for is a problem, and so is an expected sample with no reply
  expect(checkR2Counts([...all, ...make(3, 18, 9)], R2_EXPECTED).filter((p) => p.includes('sample 3'))).toHaveLength(1);
  expect(checkR2Counts(make(1, 18, 9), R2_EXPECTED).filter((p) => p.includes('sample 2'))).toHaveLength(1);

  await withTemp(async (t) => {
    const f = await fixture(t);
    saveRun(f.folder, 's1', 'a1', 'bench r2-scout scout-1-haiku-low-1', SHORT_REPLY);
    const { rescoreMain } = await runMod();
    const out = sink();
    const err = sink();
    const code = await rescoreMain(['--rescore', f.folder], { repo: f.repo, deps: f.deps, expected: { 1: { first: 2, fix: 0 } }, out, err });
    expect(code).toBe(2);
    expect(err.text()).toContain('sample 1');
    expect(err.text()).toContain('found 1 first reply');
    expect(err.text()).toContain('expected 2');
    expect(out.text()).toBe('');
    expect(existsSync(join(f.repo, 'docs', 'benchmark', 'round-r2-rescore.md'))).toBe(false);
    expect(rescoreFolder(f.bench)).toEqual([]);
  });
});

it('risk:regression a failing worktree step removes every worktree made so far and writes no report (9-ac-8, D-13)', async () => {
  await withTemp(async (t) => {
    const f = await fixture(t);
    f.writeSamples([{ n: 2, base: 'f'.repeat(40) }]);
    saveRun(f.folder, 's1', 'a1', 'bench r2-scout scout-1-haiku-low-1', SHORT_REPLY);
    saveRun(f.folder, 's1', 'a2', 'bench r2-scout scout-2-haiku-low-1', SHORT_REPLY);
    const { rescoreMain } = await runMod();
    const err = sink();
    const code = await rescoreMain(['--rescore', f.folder], { repo: f.repo, deps: f.deps, expected: { 1: { first: 1, fix: 0 }, 2: { first: 1, fix: 0 } }, out: sink(), err });
    expect(code).toBe(2);
    expect(err.text()).toContain('could not make a worktree');
    expect(rescoreFolder(f.bench)).toEqual([]);
    expect(worktrees(f.repo)).toHaveLength(1);
    expect(existsSync(join(f.repo, 'docs', 'benchmark', 'round-r2-rescore.md'))).toBe(false);
  });
});

it('risk:calculation repairs are reported apart from first replies, sample 4 has its own table, and a sample with no truth is listed as not scored (9-ac-8, D-13)', async () => {
  await withTemp(async (t) => {
    const f = await fixture(t);
    f.writeSamples([
      { n: 4, ticket: 'T-1' },
      { n: 5, ticket: 'T-9' },
    ]);
    saveRun(f.folder, 's1', 'a1', 'bench r2-scout scout-1-haiku-low-1', SHORT_REPLY);
    saveRun(f.folder, 's2', 'a2', 'bench r2-scout scout-1-haiku-low-1-fix', '## Files\n- `src/a.ts`\n- `src/b.ts`\n');
    saveRun(f.folder, 's1', 'a3', 'bench r2-scout scout-4-haiku-low-1', SHORT_REPLY);
    saveRun(f.folder, 's2', 'a4', 'bench r2-scout scout-4-haiku-low-1-fix', '## Files\n- `src/a.ts`\n- `src/b.ts`\n');
    saveRun(f.folder, 's1', 'a5', 'bench r2-scout scout-4-sonnet-high-1', SHORT_REPLY, 'sonnet', 'high');
    saveRun(f.folder, 's1', 'a6', 'bench r2-scout scout-5-haiku-low-1', SHORT_REPLY);
    const { rescoreMain } = await runMod();
    const err = sink();
    const code = await rescoreMain(['--rescore', f.folder], { repo: f.repo, deps: f.deps, expected: { 1: { first: 1, fix: 1 }, 4: { first: 2, fix: 1 }, 5: { first: 1, fix: 0 } }, out: sink(), err });
    expect(err.text()).toBe('');
    expect(code).toBe(0);
    const report = reportOf(f.repo);
    const b = section(report, 'B:');
    expect(b).toMatch(/\| 1 \(T-1\) \| haiku low \| first \| 1 \| 1 \| 0 \| 2 \|/);
    expect(b).toMatch(/\| 1 \(T-1\) \| haiku low \| repair \| 1 \| 1 \| 1 \| 0 \|/);
    expect(b).toMatch(/\| 4 \(T-1\) \| sonnet high \| first \| 1 \| 1 \| 0 \| 2 \|/);
    // sample 4's replies in their own section: two first replies and one repair, three rows
    const four = section(report, 'Sample 4');
    expect(four.split('\n').filter((l) => l.startsWith('| `scout-4-'))).toHaveLength(3);
    expect(four).toContain('scout-4-haiku-low-1-fix');
    // sample 5 has no truth from either finder: named, not scored, in no table
    expect(report).toMatch(/not scored[^\n]*5[^\n]*T-9|5 \(T-9\)[^\n]*not scored/);
    expect(b).not.toContain('5 (T-9)');
    expect(section(report, 'A:')).not.toContain('5 (T-9)');
    expect(report).toContain('No model was run');
    expect(report).toContain(f.folder.replace(/\\/g, '/'));
    // the counts it found beside the counts expected: sample 4 holds 2 first replies and 1 repair
    expect(section(report, 'What was re-scored')).toMatch(/\| 4 \(T-1\) \| 2 \| 2 \| 1 \| 1 \|/);
    expect(rescoreFolder(f.bench)).toEqual([]);
  });
});

it('risk:calculation the ground truth is core rule at the base with truthOf beside it and every differing path is named with its reason (9-ac-8, D-13, R13)', async () => {
  await withTemp(async (t) => {
    const f = await fixture(t, { rich: true });
    saveRun(f.folder, 's1', 'a1', 'bench r2-scout scout-1-haiku-low-1', SHORT_REPLY);
    const { rescoreMain } = await runMod();
    const err = sink();
    const code = await rescoreMain(['--rescore', f.folder], { repo: f.repo, deps: f.deps, expected: { 1: { first: 1, fix: 0 } }, out: sink(), err });
    expect(err.text()).toBe('');
    expect(code).toBe(0);
    const report = reportOf(f.repo);
    const truth = section(report, 'Ground truth');
    // the two finders' counts side by side: core 3 files (a.ts, b.ts, d.ts), truthOf 3 (the ticket file, a.ts, b.ts)
    expect(truth).toMatch(/\| 1 \(T-1\) \|[^\n]*\| 3 \| 3 \| core's rule \|/);
    // the path only core finds (changed by a commit that touches the ticket's folder and is not a t/ merge), the path only truthOf finds, and the one changed by the ticket but not tracked at the base
    expect(truth).toMatch(/src\/d\.ts[^\n]*\| core \|[^\n]*T-1 review fixes/);
    expect(truth).toMatch(/accord\/tickets\/T-1\.md[^\n]*\| truthOf \|[^\n]*own file/);
    expect(truth).toMatch(/src\/late\.ts[^\n]*not tracked at the base/);
    // the bulk edit adds nothing to the ticket's folder: it is named with its file count and test/a.test.ts, which it changed, is not in the truth
    expect(truth).toMatch(/\| 1 \(T-1\) \| `[0-9a-f]{7}` \| Merge pull request #9 from x\/t\/T-2 bulk edit \| 2 \|/);
    expect(truth).not.toMatch(/test\/a\.test\.ts/);
    // scored against core's list: recall 1/3 for the reply that names src/a.ts only
    expect(section(report, 'A:')).toMatch(/\| 1 \(T-1\) \| first \| 1 \| 3 \| 2 \| 1 \| 1 \| 0\.333 \| 0\.667 \|/);
  });
});

it('risk:calculation the r3 replies are re-scored at their sample base from the round file and the samples file, and the report counts them (9-ac-8, D-13)', async () => {
  await withTemp(async (t) => {
    const f = await fixture(t);
    saveRun(f.folder, 's1', 'a1', 'bench r2-scout scout-1-haiku-low-1', SHORT_REPLY);
    mkdirSync(f.repo + '/docs/benchmark', { recursive: true });
    const run = (tag: string, kind: string, model: string, reply: string) => ({ tag, kind, n: 1, ticket: 'T-1', model, effort: model === 'haiku' ? 'low' : 'medium', k: 1, reply });
    writeFileSync(
      f.repo + '/docs/benchmark/round-r3.json',
      JSON.stringify({ round: 'r3', parts: { scout: { runs: [run('scout-1-haiku-low-1', 'arm', 'haiku', SHORT_REPLY), run('scout-1-opus-medium-1', 'step-up', 'opus', '## Files\n- `src/a.ts`\n- `src/b.ts`\n- `test/a.test.ts`\n')] } } }),
    );
    writeFileSync(f.repo + '/scripts/benchmark-samples-r3.json', JSON.stringify({ round: 'r3', samples: [{ n: 1, part: 'scout', ticket: 'T-1', base: f.base, mode: 'snapshot', merge: f.base }] }));
    const { rescoreMain } = await runMod();
    const err = sink();
    const code = await rescoreMain(['--rescore', f.folder], { repo: f.repo, deps: f.deps, expected: { 1: { first: 1, fix: 0 } }, out: sink(), err });
    expect(err.text()).toBe('');
    expect(code).toBe(0);
    const r3 = section(reportOf(f.repo), 'Round r3');
    expect(r3).toContain('2 replies');
    expect(r3.split('\n').filter((l) => l.startsWith('| `scout-1-'))).toHaveLength(2);
    expect(r3).toContain('| `scout-1-opus-medium-1` | step-up |');
    expect(rescoreFolder(f.bench)).toEqual([]);
  });
});

it('risk:regression the committed report states weighted cost 0, names ST-LN-30 with both finders counts, holds its 27 replies in their own table and the r3 section (9-ac-8, D-13)', () => {
  const report = readFileSync(fileURLToPath(new URL('../../../docs/benchmark/round-r2-rescore.md', import.meta.url)), 'utf8');
  expect(report).toContain('weighted cost: 0');
  expect(report).toContain('No model was run');
  // the counts it found per sample, from the folder they came from
  const counts = section(report, 'What was re-scored');
  for (const n of ['1 (ST-LN-26)', '2 (ST-LN-31)', '4 (ST-LN-30)', '5 (ST-LN-8)']) expect(counts).toContain(`| ${n} | 18 | 18 | 9 | 9 |`);
  expect(counts).toContain('st-ln-46-transcripts');
  // ST-LN-30's ground truth: core's rule and truthOf's list side by side, and every differing path with a reason
  const truth = section(report, 'Ground truth');
  expect(truth).toMatch(/\| 4 \(ST-LN-30\) \| `a5506c0a3b16` \| \d+ \| \d+ \| core's rule \|/);
  const differing = truth.split('\n').filter((l) => l.startsWith('| 4 (ST-LN-30) | `'));
  expect(differing.length).toBeGreaterThan(0);
  for (const line of differing) expect(line.split('|').map((c) => c.trim()).at(-2)?.length).toBeGreaterThan(10);
  // sample 4: 27 replies, 18 first and 9 repairs
  const four = section(report, 'Sample 4').split('\n').filter((l) => l.startsWith('| `scout-4-'));
  expect(four).toHaveLength(27);
  expect(four.filter((l) => l.includes('-fix`'))).toHaveLength(9);
  // the B and A tables and the r3 section
  expect(section(report, 'B:')).toContain('failure lines removed by B');
  expect(section(report, 'A:')).toContain('upper bound (cap)');
  expect(section(report, 'Round r3')).toContain('29 replies');
  // CG-05, 9-ac-10: the graph measurement was run, never left as a not-run line, and its count is in every sample row, every scored done-ticket row and both total rows
  expect(report).not.toContain('graph measurement: not run');
  const cells = (line: string) => line.split('|').slice(1, -1).map((c) => c.trim());
  const rowsOf = (text: string, first: (c: string[]) => boolean) => text.split('\n').filter((l) => l.startsWith('| ')).map(cells).filter(first);
  const numbered = (c: string[], at: number[]) => at.every((i) => /^\d+(\.\d+)?$/.test(c[i] ?? ''));
  const graphTable = section(report, 'A:').slice(section(report, 'A:').indexOf('### Code graph list'));
  expect(graphTable).toContain('shown by graph');
  const sampleRows = rowsOf(graphTable, (c) => c.length === 12 && c[0] !== 'sample' && !c[0].startsWith('---'));
  expect(sampleRows.map((c) => c[0] + '/' + c[1]).filter((k) => /^[1-5] \(/.test(k)).length).toBeGreaterThanOrEqual(7); // samples 1, 2, 4, 5: first replies, and repairs
  for (const c of sampleRows) expect(numbered(c, [2, 3, 4, 5, 6, 7, 8, 9, 10, 11]), c.join('|')).toBe(true);
  for (const total of ['all/first', 'all/repair', 'all r3/reply']) expect(sampleRows.some((c) => c[0] + '/' + c[1] === total), total).toBe(true);
  // the per-reply tables of sample 4 and round r3 carry the graph columns too
  expect(section(report, 'Sample 4')).toContain('shown by graph');
  expect(section(report, 'Round r3')).toContain('shown by both');
  // the done tickets of this repository: the counts line, one row per scored ticket and a total row, each with a graph count, and the not-scored list
  expect(report.split('\n').filter((l) => l.startsWith('## Done tickets in this repository'))).toHaveLength(1);
  const tickets = section(report, 'Done tickets in this repository');
  const line = /^done tickets on origin\/main: (\d+); with a saved scout\.md: (\d+); scored: (\d+); done with no saved scout\.md \(not scorable by D-10\): (\d+)$/m.exec(tickets);
  expect(line, 'the counts line').not.toBeNull();
  const [, doneN, withN, scoredN, withoutN] = (line as RegExpExecArray).map(Number);
  expect(doneN).toBe(withN + withoutN);
  expect(scoredN).toBeLessThanOrEqual(withN);
  const ticketRows = rowsOf(tickets.slice(0, tickets.indexOf('The files the scouts missed') < 0 ? undefined : tickets.indexOf('The files the scouts missed')), (c) => c.length === 11 && c[0] !== 'ticket' && !c[0].startsWith('---'));
  expect(ticketRows.filter((c) => c[0] !== 'all')).toHaveLength(scoredN);
  expect(ticketRows.filter((c) => c[0] === 'all')).toHaveLength(scoredN === 0 ? 0 : 1);
  for (const c of ticketRows) expect(numbered(c, [2, 3, 4, 5, 6, 7, 8, 9, 10]), c.join('|')).toBe(true);
  if (withN > scoredN) expect(tickets).toContain('Not scored:');
});

it('risk:regression an r3 reply is scored on its replay: the apply files and the claim commit pin lines are in the tree it was checked against (9-ac-8, D-13)', async () => {
  await withTemp(async (t) => {
    const f = await fixture(t, { rich: true });
    saveRun(f.folder, 's1', 'a1', 'bench r2-scout scout-1-haiku-low-1', SHORT_REPLY);
    mkdirSync(f.repo + '/docs/benchmark', { recursive: true });
    // the ticket file at the base has 6 lines; the claim commit adds the `ruleset:` line, so the replay's file has 7
    const run = (tag: string, model: string, line: number) => ({
      tag, kind: 'arm', n: 1, ticket: 'T-1', model, effort: 'low', k: 1,
      reply: `## Files\n- \`src/a.ts\`\n\n## Facts\n- the ticket, \`accord/tickets/T-1.md:${line}\`\n`,
      check: { scout: { check: line === 7 ? 1 : 0 } },
    });
    writeFileSync(f.repo + '/docs/benchmark/round-r3.json', JSON.stringify({ round: 'r3', accord: '0.25.1', parts: { scout: { runs: [run('scout-1-haiku-low-1', 'haiku', 7), run('scout-1-sonnet-low-1', 'sonnet', 8)] } } }));
    writeFileSync(f.repo + '/scripts/benchmark-samples-r3.json', JSON.stringify({ round: 'r3', samples: [{ n: 1, part: 'scout', ticket: 'T-1', base: f.base, mode: 'snapshot', apply: [{ path: 'accord/tickets/T-1.md', from: f.base }], remove: [] }] }));
    const { rescoreMain } = await runMod();
    const err = sink();
    const code = await rescoreMain(['--rescore', f.folder], { repo: f.repo, deps: f.deps, expected: { 1: { first: 1, fix: 0 } }, out: sink(), err });
    expect(err.text()).toBe('');
    expect(code).toBe(0);
    const r3 = section(reportOf(f.repo), 'Round r3');
    expect(r3).toMatch(/\| `scout-1-haiku-low-1` \| arm \| haiku low \| yes \|/);
    expect(r3).toMatch(/\| `scout-1-sonnet-low-1` \| arm \| sonnet low \| no \|/);
    // the stored checks (1 and 0) agree with the re-score for both replies
    expect(r3).toContain('agrees with it for 2 of them.');
    expect(rescoreFolder(f.bench)).toEqual([]);
  });
});

// Phase 9 plan 08 (CG-05, 9-ac-10): the adapter that starts the code-graph tool, tested with a stub that prints the shapes the spike recorded.
const COMPLEMENT = '/{!(src)/**,!(src),src/!(a.ts)}';

it('risk:parsing the adapter lists the files that import a seed from the stub shape the spike recorded, and refuses output it cannot read (9-ac-10, CG-05)', async () => {
  await withTemp(async (t) => {
    const f = await fixture(t);
    const { graphIndex, graphFiles } = await graphMod();
    graphIndex({ graph: STUB, dir: f.repo });
    // the spike's answering command is `affected <seed> -p . -d 1 --json -f <complement glob>`; both importers of src/a.ts come back, sorted, never the seed
    expect(graphFiles({ graph: STUB, dir: f.repo, seeds: ['src/a.ts'] })).toEqual(['src/b.ts', 'test/a.test.ts']);
    const calls = readFileSync(join(f.repo, '.codegraph', 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { seed: string; glob: string });
    expect(calls).toEqual([{ seed: 'src/a.ts', glob: COMPLEMENT }]);
    // a list that carries what a real run can: a banner before the JSON, backslash and absolute paths, the seed, an untracked path and a duplicate
    const raw = (affectedTests: unknown) => () => `scanning...\n${JSON.stringify({ changedFiles: ['src/a.ts'], affectedTests, totalDependentsTraversed: 0 })}\n`;
    const dir = f.repo;
    const messy = raw(['src\\b.ts', dir + '/test/a.test.ts', 'src/a.ts', 'src/gone.ts', 'src/b.ts', './src/b.ts']);
    expect(graphFiles({ graph: STUB, dir: f.repo, seeds: ['src/a.ts'], run: messy })).toEqual(['src/b.ts', 'test/a.test.ts']);
    // output that does not parse, or has no list, is an error that names the command, never an empty answer
    expect(() => graphFiles({ graph: STUB, dir: f.repo, seeds: ['src/a.ts'], run: () => 'no json here' })).toThrow(/affected/);
    expect(() => graphFiles({ graph: STUB, dir: f.repo, seeds: ['src/a.ts'], run: () => '{"changedFiles":[]}' })).toThrow(/affectedTests/);
    // a command that exits non-zero is an error with its exit code and the first line it printed
    const failing = () => { throw Object.assign(new Error('Command failed'), { status: 3, stderr: 'index is locked\nsecond line' }); };
    expect(() => graphFiles({ graph: STUB, dir: f.repo, seeds: ['src/a.ts'], run: failing })).toThrow(/exit 3.*index is locked/);
  });
});

it('risk:security only a .js file or a native executable is started, without a shell and with telemetry off, and a seed that is not a plain path is never put in a glob (9-ac-10, CG-05, R14)', async () => {
  const { graphCommand, graphIndex, graphFiles } = await graphMod();
  for (const bad of ['x.cmd', 'C:/Users/me/npm/codegraph.CMD', 'y.bat', 'z.ps1']) expect(() => graphCommand(bad)).toThrow(/\.(cmd|bat|ps1)/i);
  expect(graphCommand('C:/with space/npm-shim.js')).toEqual({ exe: process.execPath, pre: ['C:/with space/npm-shim.js'] });
  expect(graphCommand('/x/y.mjs')).toEqual({ exe: process.execPath, pre: ['/x/y.mjs'] });
  expect(graphCommand('C:/tools/codegraph.exe')).toEqual({ exe: 'C:/tools/codegraph.exe', pre: [] });
  await withTemp(async (t) => {
    const f = await fixture(t);
    graphIndex({ graph: STUB, dir: f.repo });
    // the stub saved the environment it was started with
    expect(JSON.parse(readFileSync(join(f.repo, '.codegraph', 'env.json'), 'utf8'))).toEqual({ CODEGRAPH_TELEMETRY: '0', DO_NOT_TRACK: '1', CODEGRAPH_NO_DAEMON: '1' });
    // seeds that could change a glob's meaning, or start like an option, are skipped and reported, and never reach the tool
    const odd = ['src/a(1).ts', 'src/{x,y}.ts', '-x.ts', 'src/a b.ts', 'src/[a].ts', 'src/*.ts', 'src/a.ts'];
    const skipped: string[] = [];
    const tracked = ['src/b.ts', 'test/a.test.ts', ...odd];
    expect(graphFiles({ graph: STUB, dir: f.repo, seeds: odd, tracked, skipped })).toEqual(['src/b.ts', 'test/a.test.ts']);
    expect(skipped).toEqual(odd.slice(0, 6));
    const calls = readFileSync(join(f.repo, '.codegraph', 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => (JSON.parse(l) as { seed: string }).seed);
    expect(calls).toEqual(['src/a.ts']);
  });
});

it('risk:parsing a reply reaches a report row with the files the graph list shows, beside the candidate list, and the worktree with its index is gone (9-ac-10, CG-05)', async () => {
  await withTemp(async (t) => {
    const f = await fixture(t);
    saveRun(f.folder, 's1', 'a1', 'bench r2-scout scout-1-haiku-low-1', SHORT_REPLY);
    const { rescoreMain } = await runMod();
    const out = sink();
    const err = sink();
    const code = await rescoreMain(['--rescore', f.folder, '--graph', STUB], { repo: f.repo, deps: f.deps, expected: { 1: { first: 1, fix: 0 } }, out, err });
    expect(err.text()).toBe('');
    expect(code).toBe(0);
    const report = reportOf(f.repo);
    // the reply missed src/b.ts: D-05's list shows it, the graph list shows it, and both together show 1
    expect(section(report, 'A:')).toMatch(/\| 1 \(T-1\) \| first \| 1 \| 2 \| 1 \| 1 \| 1 \| 1 \|/);
    expect(section(report, 'A:')).toContain('shown by graph');
    expect(section(report, 'A:')).not.toContain('graph measurement: not run');
    expect(report).toContain('weighted cost: 0');
    expect(rescoreFolder(f.bench)).toEqual([]);
    expect(worktrees(f.repo)).toHaveLength(1);
    // a run with no --graph prints the not-run line in the graph columns' place
    const none = await rescoreMain(['--rescore', f.folder], { repo: f.repo, deps: f.deps, expected: { 1: { first: 1, fix: 0 } }, out: sink(), err: sink() });
    expect(none).toBe(0);
    expect(section(reportOf(f.repo), 'A:')).toContain('graph measurement: not run (');
    expect(section(reportOf(f.repo), 'A:')).not.toContain('shown by graph');
  });
});

// Done tickets (CG-05): a repository of its own, built like fixture(): main holds src/a.ts, src/b.ts (imports ./a.js) and the lane config. T-1 is done on its branch, which first commits its scout.md (listing src/a.ts: the scout commit), then
// changes src/a.ts and src/b.ts, and is merged with --no-ff; T-2 holds a saved scout.md and a ticket file and is not done; T-3 is done and its branch only creates src/new.ts beside its own folder and scout.md; T-4 is done with no scout.md.
async function ticketFixture(t: string) {
  const repo = t + '/repo';
  mkdirSync(repo + '/src', { recursive: true });
  mkdirSync(repo + '/accord/tickets', { recursive: true });
  mkdirSync(repo + '/scripts', { recursive: true });
  const git = (...a: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...a], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const put = (files: Record<string, string>) => {
    for (const [p, text] of Object.entries(files)) {
      mkdirSync(join(repo, p, '..'), { recursive: true });
      writeFileSync(join(repo, p), text);
    }
  };
  git('init', '-q', '-b', 'main');
  put({ 'accord/config.yml': CONFIG, 'src/a.ts': A_TS, 'src/b.ts': B_TS, 'scripts/benchmark-samples.json': JSON.stringify({ round: 1, samples: [] }) });
  git('add', '-A');
  git('commit', '-q', '--no-verify', '-m', 'base');
  const scout = (file: string) => `## Files\n- \`${file}\`\n`;
  // T-2: a saved scout.md and a ticket file, not done
  put({ 'accord/tickets/T-2.md': laneTicket('T-2'), 'accord/tickets/T-2/scout.md': scout('src/a.ts') });
  git('add', '-A');
  git('commit', '-q', '--no-verify', '-m', 'T-2 claimed');
  // T-4: done with no scout.md
  const four: Record<string, string> = {};
  done(four, 'T-4');
  put(four);
  git('add', '-A');
  git('commit', '-q', '--no-verify', '-m', 'T-4 done');
  const branch = (id: string, change: Record<string, string>) => {
    git('checkout', '-q', '-b', 't/' + id);
    put({ [`accord/tickets/${id}/scout.md`]: scout('src/a.ts') });
    git('add', '-A');
    git('commit', '-q', '--no-verify', '-m', `${id} scout`);
    const scoutCommit = git('rev-parse', 'HEAD');
    const files: Record<string, string> = {};
    done(files, id);
    put({ ...files, ...change });
    git('add', '-A');
    git('commit', '-q', '--no-verify', '-m', `${id} work`);
    git('checkout', '-q', 'main');
    git('merge', '--no-ff', '-q', '-m', `Merge branch 't/${id}'`, 't/' + id);
    return scoutCommit;
  };
  const scoutOne = branch('T-1', { 'src/a.ts': 'export const alpha = 11;\n', 'src/b.ts': "import { alpha } from './a.js';\nexport const beta = alpha + 2;\n" });
  branch('T-3', { 'src/new.ts': 'export const created = 1;\n' });
  const folder = t + '/transcripts';
  mkdirSync(folder, { recursive: true });
  const bench = t + '/bench';
  const { readSessions, truthOf, defaultRef } = await benchMod();
  const deps: Deps = { readSessions, truthOf, defaultRef, mainBench: () => ({ main: repo, bench }) };
  return { repo, folder, bench, deps, scoutOne };
}

it('risk:calculation the done tickets of the repository are read with core, each one with a saved scout.md and a truth is scored at its scout commit, with D-05, graph and both counts (9-ac-10, CG-02, CG-05)', async () => {
  await withTemp(async (t) => {
    const f = await ticketFixture(t);
    const { rescoreMain } = await runMod();
    const err = sink();
    const code = await rescoreMain(['--rescore', f.folder, '--graph', STUB], { repo: f.repo, deps: f.deps, expected: {}, ref: 'main', out: sink(), err });
    expect(err.text()).toBe('');
    expect(code).toBe(0);
    const report = reportOf(f.repo);
    const tickets = section(report, 'Done tickets in this repository');
    // T-1, T-3 and T-4 are done; T-1 and T-3 hold a saved scout.md; only T-1 has a truth
    expect(tickets).toContain('done tickets on main: 3; with a saved scout.md: 2; scored: 1; done with no saved scout.md (not scorable by D-10): 1');
    // T-1: base the scout commit, truth src/a.ts and src/b.ts, src/b.ts missed, shown by D-05, by the graph and by both; the total row says the same
    // (the lists were 1 file each: D-05 shows src/b.ts, the stub graph shows src/b.ts)
    expect(tickets).toContain(`| T-1 | \`${f.scoutOne.slice(0, 12)}\` | 2 | 1 | 1 | 1 | 1 | 0 | 0 | 1 | 1 |`);
    expect(tickets).toContain('| all |  | 2 | 1 | 1 | 1 | 1 | 0 | 0 | 1 | 1 |');
    expect(tickets).toMatch(/\| T-1 \| `src\/b\.ts` \| other \| yes \| yes \|/);
    // the others are listed with their reasons, never scored against an empty list
    expect(tickets).toContain('- `T-2`: not done on main');
    expect(tickets).toContain("- `T-3`: no truth: every changed path was created or is the ticket's own");
    expect(tickets).not.toContain('`T-4`');
    expect(rescoreFolder(f.bench)).toEqual([]);
    expect(worktrees(f.repo)).toHaveLength(1);
  });
});

it('risk:complex-branching a done ticket with no truth, a ticket that is not done and a bad graph file are each reported with their reason and none is scored against an empty list (9-ac-10, CG-05)', async () => {
  await withTemp(async (t) => {
    const f = await ticketFixture(t);
    const { rescoreMain } = await runMod();
    // no --graph: the done tickets are still scored and listed, without the graph columns
    const none = await rescoreMain(['--rescore', f.folder], { repo: f.repo, deps: f.deps, expected: {}, ref: 'main', out: sink(), err: sink() });
    expect(none).toBe(0);
    const plain = section(reportOf(f.repo), 'Done tickets in this repository');
    expect(plain).toContain('scored: 1;');
    expect(plain).toContain(`| T-1 | \`${f.scoutOne.slice(0, 12)}\` | 2 | 1 | 1 |`);
    expect(plain).not.toContain('shown by graph');
    // a graph file that is a .cmd shim is refused before anything is read
    const cmd = sink();
    expect(await rescoreMain(['--rescore', f.folder, '--graph', t + '/codegraph.cmd'], { repo: f.repo, deps: f.deps, expected: {}, ref: 'main', out: sink(), err: cmd })).toBe(2);
    expect(cmd.text()).toMatch(/\.cmd/);
    // a tool that answers --version and fails on the index stops the run at that base, naming it and the tool's message, and leaves no report and no worktree
    writeFileSync(t + '/fail.mjs', "if (process.argv[2] === '--version') process.stdout.write('9.9.9\\n'); else { process.stderr.write('index is locked\\n'); process.exit(3); }\n");
    rmSync(join(f.repo, 'docs'), { recursive: true, force: true });
    const bad = sink();
    expect(await rescoreMain(['--rescore', f.folder, '--graph', t + '/fail.mjs'], { repo: f.repo, deps: f.deps, expected: {}, ref: 'main', out: sink(), err: bad })).toBe(2);
    expect(bad.text()).toContain(`failed at base ${f.scoutOne.slice(0, 12)}`);
    expect(bad.text()).toContain('index is locked');
    expect(existsSync(join(f.repo, 'docs', 'benchmark', 'round-r2-rescore.md'))).toBe(false);
    expect(rescoreFolder(f.bench)).toEqual([]);
    expect(worktrees(f.repo)).toHaveLength(1);
  });
});

// Follow-up to 09-08 (CG-05, 9-ac-10): the review found the graph list uncapped and D-05's capped at 12. These cases pin the equal-length list, the two set differences and the per-ticket view of distinct files.
const EQUAL = 'Graph and D-05 at equal length';
const cellsOf = (line: string) => line.split('|').slice(1, -1).map((c) => c.trim());
const factsOf = (files: Map<string, string>) => ({ tracked: [...files.keys()], read: (paths: readonly string[]) => paths.map((p) => files.get(p)) });
const IMPORTS_A = "import { alpha } from './a.js';\nexport const v = alpha;\n";

it('risk:calculation the graph list capped at 12 follows the candidate list ordering, tests first and then code point order, however the tool ordered it (9-ac-10, CG-05)', async () => {
  const { rescoreReply, orderLikeD05 } = await pureMod();
  const importers = Array.from({ length: 14 }, (_, i) => `src/i${String(i + 1).padStart(2, '0')}.ts`);
  const files = new Map<string, string>([['src/a.ts', A_TS], ...importers.map((p): [string, string] => [p, IMPORTS_A]), ['test/z.test.ts', TEST_TS]]);
  const all = [...files.keys()].filter((p) => p !== 'src/a.ts');
  // the tool's order is reversed, the way a ranking by anything else would give it
  const graph = [...all].reverse();
  const row = rescoreReply({ reply: '## Files\n- `src/a.ts`\n', facts: factsOf(files), truth: ['src/a.ts', ...all], core, graph });
  // core's own list holds the test first and then the importers by code point; the graph list capped at 12 is the same twelve files in the same order
  const d05 = core.buildCandidates({ seeds: ['src/a.ts'], tracked: [...files.keys()], read: factsOf(files).read, cap: Infinity }).listed.map((c) => c.path);
  expect(core.CANDIDATE_CAP).toBe(12);
  expect(d05).toHaveLength(15);
  expect(row.graph12).toEqual(d05.slice(0, 12));
  expect(row.graph12?.[0]).toBe('test/z.test.ts');
  expect(orderLikeD05(graph, core)).toEqual(d05);
  // against 15 missed files: the uncapped graph shows 15, graph@12 shows 12, D-05 at its cap shows 12 and uncapped 15; the two lists agree
  expect(row.missed).toHaveLength(15);
  expect(row.shownByGraph).toBe(15);
  expect(row.shownByGraph12).toBe(12);
  expect(row.shownByA).toBe(12);
  expect(row.shownByAUncapped).toBe(15);
  expect(row.graphOnlyPaths).toEqual([]);
  expect(row.d05OnlyPaths).toEqual([]);
  expect(row.graph12Only).toBe(0);
  expect(row.d05Only12).toBe(0);
  // a run with no graph leaves every graph field empty
  const bare = rescoreReply({ reply: '## Files\n- `src/a.ts`\n', facts: factsOf(files), truth: ['src/a.ts', ...all], core });
  expect(bare.graph12).toBeNull();
  expect(bare.shownByGraph12).toBeNull();
  expect(bare.graphOnlyPaths).toEqual([]);
});

it('risk:calculation graph only and D-05 only are the missed files one list shows and the other, uncapped, does not, and the capped pair is compared the same way (9-ac-10, CG-05)', async () => {
  const { rescoreReply } = await pureMod();
  const files = new Map<string, string>([
    ['src/a.ts', A_TS],
    ['src/b.ts', B_TS],
    ['test/a.test.ts', TEST_TS],
    ['src/c.ts', 'export const gamma = 3;\n'],
  ]);
  const truth = ['src/a.ts', 'src/b.ts', 'src/c.ts', 'test/a.test.ts'];
  // D-05 lists the test and src/b.ts (they import the seed); the graph lists src/b.ts and src/c.ts
  const row = rescoreReply({ reply: '## Files\n- `src/a.ts`\n', facts: factsOf(files), truth, core, graph: ['src/b.ts', 'src/c.ts'] });
  expect(row.missed.map((m) => m.path).sort()).toEqual(['src/b.ts', 'src/c.ts', 'test/a.test.ts']);
  expect(row.shownByAUncappedPaths.slice().sort()).toEqual(['src/b.ts', 'test/a.test.ts']);
  expect(row.shownByGraphPaths.slice().sort()).toEqual(['src/b.ts', 'src/c.ts']);
  expect(row.graphOnlyPaths).toEqual(['src/c.ts']);
  expect(row.d05OnlyPaths).toEqual(['test/a.test.ts']);
  expect(row.seeds).toEqual(['src/a.ts']);
  // both lists are under 12 here, so the capped pair gives the same difference
  expect(row.graph12Only).toBe(1);
  expect(row.d05Only12).toBe(1);
});

// A scored row of the report: `rescoreReply` over an in-memory repository, with the fields the report reads from the run.
async function reportRow(meta: Record<string, unknown>, opts: { seed?: string; files: [string, string][]; truth: string[]; graph: string[] }) {
  const { rescoreReply } = await pureMod();
  const files = new Map<string, string>(opts.files);
  const seed = opts.seed ?? 'src/a.ts';
  return { ...meta, ...rescoreReply({ reply: `## Files\n- \`${seed}\`\n`, facts: factsOf(files), truth: opts.truth, core, graph: opts.graph }) };
}

const BARREL: [string, string] = ['src/index.ts', 'export const barrelname = 1;\n'];
const A_FILES: [string, string][] = [['src/a.ts', A_TS], ['src/b.ts', B_TS], ['src/c.ts', 'export const gamma = 3;\n']];

async function equalLengthReport() {
  const { rescoreReport } = await pureMod();
  const r2 = (n: number, ticket: string) => ({ set: 'r2', n, ticket, tag: `scout-${n}-haiku-low-1`, model: 'haiku', effort: 'low', k: 1, fix: false });
  const r3 = (n: number, ticket: string) => ({ set: 'r3', n, ticket, tag: `scout-${n}-haiku-low-1`, kind: 'arm', model: 'haiku', effort: 'low', k: 1, fix: false });
  const rows = [
    await reportRow(r2(1, 'T-A'), { files: A_FILES, truth: ['src/a.ts', 'src/b.ts', 'src/c.ts'], graph: ['src/b.ts', 'src/c.ts'] }), // graph only: src/c.ts
    await reportRow(r2(2, 'T-B'), { files: A_FILES, truth: ['src/a.ts', 'src/b.ts'], graph: ['src/b.ts'] }),
    // a barrel seed: src/index.ts, imported by src/m.ts, and the graph also lists src/u.ts
    await reportRow(r3(1, 'T-C'), { seed: 'src/index.ts', files: [BARREL, ['src/m.ts', "import { barrelname } from './index.js';\nexport const m = barrelname;\n"], ['src/u.ts', 'export const other = 3;\n']], truth: ['src/index.ts', 'src/m.ts', 'src/u.ts'], graph: ['src/m.ts', 'src/u.ts'] }),
    await reportRow(r3(2, 'T-D'), { files: A_FILES, truth: ['src/a.ts', 'src/b.ts'], graph: ['src/b.ts'] }),
  ];
  // T-D is also a done ticket, with another truth: the ticket is one row in the per-ticket view
  const doneRow = { id: 'T-D', base: 'b'.repeat(40), ...(await reportRow({}, { files: A_FILES, truth: ['src/a.ts', 'src/b.ts', 'src/c.ts'], graph: ['src/b.ts', 'src/c.ts'] })) };
  const text = rescoreReport({
    source: { folder: 'x', copied: '2026-01-01', expected: {}, replies: [], r3: { file: 'f.json', replies: [], note: 'none' } },
    truthRef: { ref: 'main', sha: 'a'.repeat(40) },
    cap: 12,
    samples: [],
    rows,
    graph: { version: '1.6.7', notQueried: 0 },
    tickets: { ref: 'main', done: ['T-D'], withoutScout: [], rows: [doneRow], notScored: [] },
  });
  return section(text, EQUAL);
}

it('risk:calculation the per-ticket view counts distinct missed files once per ticket, merges a ticket seen as a replay and as a done ticket, and counts the tickets with graph-only files with and without the barrel seed (9-ac-10, CG-05)', async () => {
  const sec = await equalLengthReport();
  expect(sec).not.toBe('');
  const rowOf = (key: string) => sec.split('\n').filter((l) => l.startsWith('| ')).map(cellsOf).filter((c) => c[0] === key);
  const ticketRow = (id: string) => rowOf(id).find((c) => c.length === 10);
  // ticket | sources | replies | distinct missed | D-05 uncapped | graph | graph only | D-05 only | graph only (pooled) | barrel seed
  expect(ticketRow('T-A')).toEqual(['T-A', 'r2', '1', '2', '1', '2', '1', '0', '1', 'no']);
  expect(ticketRow('T-B')).toEqual(['T-B', 'r2', '1', '1', '1', '1', '0', '0', '0', 'no']);
  expect(ticketRow('T-C')).toEqual(['T-C', 'r3', '1', '2', '1', '2', '1', '0', '1', 'yes: src/index.ts']);
  // T-D: a replay missed src/b.ts, the done row missed src/b.ts and src/c.ts; one row, two replies, two distinct files
  expect(rowOf('T-D').filter((c) => c.length === 10)).toHaveLength(1);
  expect(ticketRow('T-D')).toEqual(['T-D', 'r3, done', '2', '2', '1', '2', '1', '0', '1', 'no']);
  expect(ticketRow('all')).toEqual(['all', '', '5', '7', '4', '7', '3', '0', '3', '']);
  expect(sec).toContain('Tickets seen in more than one source, merged into one row: T-D (r3, done).');
  expect(sec).toContain('tickets with graph-only files > 0: 3 of 4');
  expect(sec).toContain('tickets with graph-only files > 0, excluding barrel-seed tickets (T-C): 2 of 3');
});

it('risk:calculation the equal-length table gives, for every group, the D-05 cap, D-05 uncapped, graph, graph@12, graph only and D-05 only counts, and the section starts with how to read it (9-ac-10, CG-05)', async () => {
  const sec = await equalLengthReport();
  const head = sec.split('\n').filter((l) => l.startsWith('| sample |'));
  expect(head).toHaveLength(1);
  expect(cellsOf(head[0]).slice(0, 12)).toEqual(['sample', 'kind', 'replies', 'missed', 'D-05@12', 'D-05 uncapped', 'graph', 'graph@12', 'graph only', 'D-05 only', 'graph@12 only', 'D-05@12 only']);
  const row = (key: string) => sec.split('\n').filter((l) => l.startsWith('| ')).map(cellsOf).find((c) => c[0] + '/' + c[1] === key);
  // T-A: 2 missed, D-05 shows 1 at both lengths, the graph shows 2, graph@12 2, graph only 1, D-05 only 0, then the capped pair: graph@12 only 1, D-05@12 only 0
  expect(row('1 (T-A)/first')?.slice(2, 12)).toEqual(['1', '2', '1', '1', '2', '2', '1', '0', '1', '0']);
  expect(row('r3-1 (T-C)/reply')?.slice(2, 12)).toEqual(['1', '2', '1', '1', '2', '2', '1', '0', '1', '0']);
  expect(row('T-D/done')).toBeDefined();
  for (const total of ['all r2/first', 'all r3/reply', 'all done/done']) expect(row(total), total).toBeDefined();
  // the paragraph comes before the tables and states the decision rule, and no verdict
  const how = sec.indexOf('How to read this');
  expect(how).toBeGreaterThan(-1);
  expect(how).toBeLessThan(sec.indexOf('| sample |'));
  expect(sec.slice(how, sec.indexOf('| sample |'))).toContain('at least 3 distinct tickets');
  expect(sec.slice(how, sec.indexOf('| sample |'))).toContain('D-05 without a cap');
});

it('risk:calculation a replay and a done ticket of one id reach one ticket row in a real run, and a run with no graph has no equal-length section (9-ac-10, CG-05)', async () => {
  await withTemp(async (t) => {
    const f = await ticketFixture(t);
    const first = execFileSync('git', ['rev-list', '--max-parents=0', 'HEAD'], { cwd: f.repo, encoding: 'utf8' }).trim();
    writeFileSync(f.repo + '/scripts/benchmark-samples.json', JSON.stringify({ round: 1, samples: [{ agent: 'accord-scout', n: 1, ticket: 'T-1', base: first, root: '', elsewhere: [], files: [], pairs: [] }] }));
    saveRun(f.folder, 's1', 'a1', 'bench r2-scout scout-1-haiku-low-1', '## Files\n- `src/a.ts`\n');
    const { rescoreMain } = await runMod();
    const err = sink();
    const code = await rescoreMain(['--rescore', f.folder, '--graph', STUB], { repo: f.repo, deps: f.deps, expected: { 1: { first: 1, fix: 0 } }, ref: 'main', out: sink(), err });
    expect(err.text()).toBe('');
    expect(code).toBe(0);
    const sec = section(reportOf(f.repo), EQUAL);
    // the r2 sample and the done ticket both missed src/b.ts: one row, two replies, one distinct file, shown by both lists
    const ticketRows = sec.split('\n').filter((l) => l.startsWith('| ')).map(cellsOf).filter((c) => c.length === 10 && c[0] === 'T-1');
    expect(ticketRows).toEqual([['T-1', 'r2, done', '2', '1', '1', '1', '0', '0', '0', 'no']]);
    expect(sec).toContain('tickets with graph-only files > 0: 0 of 1');
    expect(reportOf(f.repo)).toContain('weighted cost: 0');
    expect(rescoreFolder(f.bench)).toEqual([]);
    expect(worktrees(f.repo)).toHaveLength(1);
    // no --graph: the section is not there, and the A section keeps its not-run line
    expect(await rescoreMain(['--rescore', f.folder], { repo: f.repo, deps: f.deps, expected: { 1: { first: 1, fix: 0 } }, ref: 'main', out: sink(), err: sink() })).toBe(0);
    expect(section(reportOf(f.repo), EQUAL)).toBe('');
    expect(section(reportOf(f.repo), 'A:')).toContain('graph measurement: not run (');
  });
});

it('risk:regression the committed report has the equal-length section: the new columns, one row per ticket with BUG-LN-27 merged, and both tickets lines (9-ac-10, CG-05)', () => {
  const report = readFileSync(fileURLToPath(new URL('../../../docs/benchmark/round-r2-rescore.md', import.meta.url)), 'utf8');
  const sec = section(report, EQUAL);
  expect(sec).toContain('How to read this');
  for (const col of ['D-05@12', 'D-05 uncapped', 'graph@12', 'graph only', 'D-05 only']) expect(sec).toContain(col);
  const rows = sec.split('\n').filter((l) => l.startsWith('| ')).map(cellsOf);
  const tickets = rows.filter((c) => c.length === 10 && c[0] !== 'ticket' && c[0] !== 'all' && !c[0].startsWith('---'));
  const ids = tickets.map((c) => c[0]);
  expect(new Set(ids).size).toBe(ids.length);
  for (const id of ['ST-LN-26', 'ST-LN-31', 'ST-LN-30', 'ST-LN-8', 'BUG-LN-25', 'BUG-LN-27']) expect(ids, id).toContain(id);
  // BUG-LN-27 is round r3's sample 2 and a done ticket: one row, both sources
  expect(tickets.find((c) => c[0] === 'BUG-LN-27')?.[1]).toBe('r3, done');
  const line = /^tickets with graph-only files > 0: (\d+) of (\d+)$/m.exec(sec);
  expect(line, 'the tickets line').not.toBeNull();
  expect(Number(line?.[2])).toBe(tickets.length);
  expect(Number(line?.[1])).toBe(tickets.filter((c) => Number(c[6]) > 0).length);
  expect(sec).toMatch(/^tickets with graph-only files > 0, excluding barrel-seed tickets \([^)]+\): \d+ of \d+$/m);
  // the total row is the sum of the ticket rows
  const all = rows.find((c) => c.length === 10 && c[0] === 'all');
  expect(Number(all?.[6])).toBe(tickets.reduce((a, c) => a + Number(c[6]), 0));
  expect(report).toContain('weighted cost: 0');
  expect(report).toContain('No model was run');
});
