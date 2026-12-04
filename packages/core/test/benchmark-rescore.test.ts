import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

// The free re-score of the saved scout replies (Phase 9 plan 07, D-12, D-13): scripts/rescore.mjs is pure, scripts/rescore-run.mjs reads the transcripts and git. Both are imported by URL.
type Sample = { agent: string; n: number; ticket: string; base: string; main?: string; root?: string; elsewhere?: string[]; files?: unknown[]; pairs?: unknown[] };
type Deps = { readSessions: unknown; mainBench: (repo: string) => { main: string; bench: string }; truthOf: unknown; defaultRef: unknown };
type RunMod = { rescoreMain: (args: string[], opts: { repo: string; deps: Deps; expected?: Record<number, { first: number; fix: number }>; out?: { write: (s: string) => void }; err?: { write: (s: string) => void } }) => Promise<number> };

const runMod = async () => (await import(new URL('../../../scripts/rescore-run.mjs', import.meta.url).href)) as RunMod;
const benchMod = async () => (await import(new URL('../../../scripts/benchmark.mjs', import.meta.url).href)) as { readSessions: unknown; truthOf: unknown; defaultRef: unknown };

const BASE_CONFIG = 'adapter: none\n';
const A_TS = 'export const alpha = 1;\n';
const B_TS = "import { alpha } from './a.js';\nexport const beta = alpha + 1;\n";
const TEST_TS = "import { alpha } from '../src/a.js';\nconsole.log(alpha);\n";

// A repository `<t>/repo`: base B holds src/a.ts, src/b.ts (imports a.ts), test/a.test.ts (imports a.ts) and the config; ticket T-1's branch changes src/a.ts and src/b.ts and adds accord/tickets/T-1/ (scout.md, verification.md);
// it is merged into main as `t/T-1`. Returns the repository, the base, the bench root `<t>/bench`, a transcript folder `<t>/transcripts` and the `deps` that point the bench root there.
async function fixture(t: string) {
  const repo = t + '/repo';
  mkdirSync(repo + '/src', { recursive: true });
  mkdirSync(repo + '/test', { recursive: true });
  mkdirSync(repo + '/accord', { recursive: true });
  mkdirSync(repo + '/scripts', { recursive: true });
  const git = (...a: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...a], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-q', '-b', 'main');
  writeFileSync(repo + '/accord/config.yml', BASE_CONFIG);
  writeFileSync(repo + '/src/a.ts', A_TS);
  writeFileSync(repo + '/src/b.ts', B_TS);
  writeFileSync(repo + '/test/a.test.ts', TEST_TS);
  git('add', '.');
  git('commit', '-q', '--no-verify', '-m', 'base');
  const base = git('rev-parse', 'HEAD');
  git('checkout', '-q', '-b', 't/T-1');
  writeFileSync(repo + '/src/a.ts', 'export const alpha = 11;\n');
  writeFileSync(repo + '/src/b.ts', "import { alpha } from './a.js';\nexport const beta = alpha + 2;\n");
  mkdirSync(repo + '/accord/tickets/T-1', { recursive: true });
  writeFileSync(repo + '/accord/tickets/T-1/scout.md', '## Files\n- `src/a.ts`\n');
  writeFileSync(repo + '/accord/tickets/T-1/verification.md', 'verified\n');
  git('add', '-A');
  git('commit', '-q', '--no-verify', '-m', 'T-1 work');
  git('checkout', '-q', 'main');
  git('merge', '--no-ff', '-q', '-m', "Merge branch 't/T-1'", 't/T-1');
  const sample: Sample = { agent: 'accord-scout', n: 1, ticket: 'T-1', base, main: git('rev-parse', 'HEAD'), root: '', elsewhere: [], files: [], pairs: [] };
  writeFileSync(repo + '/scripts/benchmark-samples.json', JSON.stringify({ round: 1, samples: [sample] }, null, 2));
  const folder = t + '/transcripts';
  mkdirSync(folder, { recursive: true });
  const bench = t + '/bench';
  const { readSessions, truthOf, defaultRef } = await benchMod();
  const deps: Deps = { readSessions, truthOf, defaultRef, mainBench: () => ({ main: repo, bench }) };
  return { repo, base, folder, bench, deps, git };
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
    const report = readFileSync(join(f.repo, 'docs', 'benchmark', 'round-r2-rescore.md'), 'utf8');
    expect(report).toContain('weighted cost: 0');
    // B: the reply passes now, would not pass without path expansion, and expansion removes 2 failure lines (the `## Files` entry and the citation)
    expect(report).toMatch(/\| 1 \(T-1\) \| haiku low \| first \| 1 \| 1 \| 0 \| 2 \|/);
    // A: recall 0.5 now (src/b.ts missed), the candidate list shows it, upper bound 1
    expect(report).toMatch(/\| 1 \(T-1\) \| 1 \| 2 \| 1 \| 1 \| 1 \| 0\.5 \| 1 \|/);
    expect(report).toContain('src/b.ts');
    // no worktree is left under the bench root
    const left = existsSync(f.bench + '/rescore') ? readdirSync(f.bench + '/rescore') : [];
    expect(left).toEqual([]);
    expect(execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: f.repo, encoding: 'utf8' }).split('\n').filter((l) => l.startsWith('worktree '))).toHaveLength(1);
  });
});
