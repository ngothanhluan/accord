import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));

type Signals = { sensitive: { path: string; entry: string; area: string }[]; expected: number; areas: string[]; large: boolean; epic: boolean; risk: string[]; fires: boolean };
type Row = {
  ticket: string;
  roundOneCommit: string | null;
  roundOneMusts: number;
  musts: number;
  roundOneTasks: number | null;
  small: boolean | null;
  merged: boolean;
  mergedFiles: number;
  signals: Signals;
  fires: boolean;
  firesWithoutRisk: boolean;
};
type Table = { computedAt: string; notComputable: { signal: string }[]; proxies: { signal: string; proxy: string }[]; totals: Record<string, number>; tickets: Row[] };
type Mod = {
  signalsOf: (facts: { files: string[]; sensitive: Record<string, string[]>; generated: string[]; verifyLines: string[]; epic: boolean }) => Signals;
};
const mod = async () => (await import(new URL('../../../scripts/r3-samples.mjs', import.meta.url).href)) as Mod;

const none = { sensitive: {}, generated: [] as string[], verifyLines: [] as string[], epic: false };

describe('signalsOf (10.1-ac-4, D-12)', () => {
  it('risk:calculation more than 5 expected files or more than 3 areas is large, test and generated paths are not expected', async () => {
    const { signalsOf } = await mod();
    const six = signalsOf({ ...none, files: ['a/1.ts', 'a/2.ts', 'a/3.ts', 'a/4.ts', 'a/5.ts', 'a/6.ts'] });
    expect(six.expected).toBe(6);
    expect(six.large).toBe(true);
    const five = signalsOf({ ...none, files: ['a/1.ts', 'a/2.ts', 'a/3.ts', 'a/4.ts', 'a/5.ts'] });
    expect(five.large).toBe(false);
    const four = signalsOf({ ...none, files: ['a/1.ts', 'b/2.ts', 'c/3.ts', 'd/4.ts'] });
    expect(four.areas).toEqual(['a', 'b', 'c', 'd']);
    expect(four.large).toBe(true);
    const skipped = signalsOf({ ...none, generated: ['gen/'], files: ['gen/x.ts', 'test/a.ts', 'src/tests/b.ts', 'src/c.test.ts', 'src/d.spec.ts', 'e.ts'] });
    expect(skipped.expected).toBe(1);
    expect(skipped.areas).toEqual(['.']);
  });

  it('risk:calculation an area is the folder cut to 4 segments', async () => {
    const { signalsOf } = await mod();
    const got = signalsOf({ ...none, files: ['a/b/c/d/e/f.ts', 'a/b/c/d/g.ts'] });
    expect(got.areas).toEqual(['a/b/c/d']);
  });

  it('risk:parsing a sensitive entry ending in a slash matches by prefix, any other entry matches the exact path', async () => {
    const { signalsOf } = await mod();
    const sensitive = { interface: ['src/api.ts', 'schemas/'], 'data-deletion': ['src/drop.ts'] };
    const got = signalsOf({ ...none, sensitive, files: ['src/api.ts', 'src/api.tsx', 'schemas/x/y.json', 'src/drop.ts'] });
    expect(got.sensitive.map((s) => [s.path, s.entry, s.area])).toEqual([
      ['src/api.ts', 'src/api.ts', 'interface'],
      ['schemas/x/y.json', 'schemas/', 'interface'],
      ['src/drop.ts', 'src/drop.ts', 'data-deletion'],
    ]);
    expect(got.fires).toBe(true);
  });

  it('risk:parsing the risk marks are the risk kinds of the verify lines, sorted and once each', async () => {
    const { signalsOf } = await mod();
    const got = signalsOf({
      ...none,
      files: [],
      verifyLines: ['t.test.ts#risk:data-loss-x (@ac-1), t.test.ts#risk:parsing-y', 't.test.ts#risk:data-loss-z', 'plain.test.ts#ac-2-x'],
    });
    expect(got.risk).toEqual(['data-loss', 'parsing']);
    expect(got.fires).toBe(true);
  });

  it('risk:calculation fires only when a sensitive path, large, an epic or a risk mark is present', async () => {
    const { signalsOf } = await mod();
    expect(signalsOf({ ...none, files: ['a/1.ts'] }).fires).toBe(false);
    expect(signalsOf({ ...none, files: ['a/1.ts'], epic: true }).fires).toBe(true);
  });
});

// A repository whose three tickets branch off the same base B. T-1: a plan of 2 tasks, a Must in round 1, a sensitive path
// merged. T-2: a plan of 6 tasks with a risk:data-loss verify mark, 7 files over 4 folders. T-3: only a test and a generated
// file merged, a Must only in round 2. After the branches are cut, main drops the sensitive list from the config, so a
// signal read from today's config would be lost; the base's config is the one that counts.
function fixture(t: string) {
  const repo = t + '/repo';
  mkdirSync(repo + '/scripts', { recursive: true });
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const msg = (text: string) => { writeFileSync(t + '/msg.txt', text); return t + '/msg.txt'; };
  const commit = (text: string) => git('commit', '-q', '--no-verify', '-F', msg(text), '--cleanup=verbatim');
  const put = (file: string, text: string) => { mkdirSync(join(repo, file, '..'), { recursive: true }); writeFileSync(join(repo, file), text); };
  const tasks = (n: number, verify: (i: number) => string) => Array.from({ length: n }, (_, i) => `## Task ${i + 1}: t${i + 1}\n\nfiles: x\nverify: ${verify(i + 1)}\n`).join('\n');
  const record = (id: string, review: string) => put(`accord/tickets/${id}/plan-review.md`, review);
  git('init', '-q', '-b', 'main');
  put('accord/config.yml', 'sensitive:\n  interface:\n    - src/api.ts\ngenerated:\n  - gen/\n');
  put('src/api.ts', 'a\n');
  put('src/other.ts', 'a\n');
  for (const id of ['T-1', 'T-2', 'T-3']) put(`accord/tickets/${id}.md`, `---\nid: "${id}"\n---\n\n## Intent\nx\n`);
  git('add', '.');
  commit('base');
  const B = git('rev-parse', 'HEAD');

  git('checkout', '-q', '-b', 't/T-1', B);
  put('accord/tickets/T-1/plan.md', tasks(2, (i) => `a.test.ts#ac-${i} (@ac-${i})`));
  record('T-1', '# Plan review: T-1\n\n## Round 1 (whole)\n\n1. Must — first\n2. Should — second\n\n## Round 2 (whole)\n\nNo findings\n');
  git('add', '.');
  commit('plan: T-1 round 1, 1 Must, 1 Should');
  put('accord/tickets/T-1/plan.md', tasks(5, (i) => `a.test.ts#ac-${i}`));
  git('add', '.');
  commit('plan: T-1 round 2, 0 Must, 0 Should');
  put('src/api.ts', 'b\n');
  put('src/other.ts', 'b\n');
  git('add', '.');
  commit('T-1 work');

  git('checkout', '-q', '-b', 't/T-2', B);
  put('accord/tickets/T-2/plan.md', tasks(6, (i) => (i === 3 ? 'a.test.ts#risk:data-loss-x (@ac-1)' : `a.test.ts#ac-${i}`)));
  record('T-2', '# Plan review: T-2\n\n## Round 1 (whole)\n\n1. Should — only\n');
  git('add', '.');
  commit('plan: T-2 round 1, 0 Must, 1 Should');
  for (const f of ['a/x1.ts', 'a/x2.ts', 'b/y1.ts', 'b/y2.ts', 'c/z1.ts', 'd/w1.ts', 'd/w2.ts']) put(f, 'n\n');
  git('add', '.');
  commit('T-2 work');

  git('checkout', '-q', '-b', 't/T-3', B);
  put('accord/tickets/T-3/plan.md', tasks(2, (i) => `a.test.ts#ac-${i}`));
  record('T-3', '# Plan review: T-3\n\n## Round 1 (whole)\n\nNo findings\n\n## Round 2 (whole)\n\n1. Must — late\n');
  git('add', '.');
  commit('plan: T-3 round 1, 0 Must, 0 Should');
  put('gen/out.ts', 'g\n');
  put('test/a.test.ts', 't\n');
  git('add', '.');
  commit('T-3 work');

  git('checkout', '-q', 'main');
  put('accord/config.yml', 'generated:\n  - gen/\n');
  git('add', '.');
  commit('config: no sensitive list');
  for (const id of ['T-1', 'T-2', 'T-3']) git('merge', '--no-ff', '-q', '-F', msg(`Merge branch 't/${id}'`), '--cleanup=verbatim', `t/${id}`);
  const run = (...args: string[]) => {
    const r = spawnSync(process.execPath, [join(root, 'scripts', 'r3-samples.mjs'), ...args], { cwd: repo, encoding: 'utf8' });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr };
  };
  return { repo, git, run, head: git('rev-parse', 'HEAD') };
}

describe('--signals (10.1-ac-4, D-12, D-13)', () => {
  it('risk:parsing one row per ticket with a plan record, read from git only, with the round-1 plan and the base config', () => {
    const t = mkdtempSync(join(tmpdir(), 'r3-sig-'));
    try {
      const f = fixture(t);
      const r = f.run('--signals');
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      const table = JSON.parse(readFileSync(f.repo + '/scripts/benchmark-signals-r3.json', 'utf8')) as Table;
      expect(table.computedAt).toBe(f.head);
      expect(table.tickets.map((x) => x.ticket)).toEqual(['T-1', 'T-2', 'T-3']);
      const [t1, t2, t3] = table.tickets;

      expect(t1.small).toBe(true);
      expect(t1.roundOneTasks).toBe(2);
      expect(t1.roundOneMusts).toBe(1);
      expect(t1.musts).toBe(1);
      expect(t1.merged).toBe(true);
      expect(t1.signals.sensitive.map((s) => s.path)).toEqual(['src/api.ts']);
      expect(t1.signals.expected).toBe(2);
      expect(t1.signals.large).toBe(false);
      expect(t1.fires).toBe(true);
      expect(t1.roundOneCommit).toMatch(/^[0-9a-f]{40}$/);

      expect(t2.small).toBe(false);
      expect(t2.roundOneTasks).toBe(6);
      expect(t2.roundOneMusts).toBe(0);
      expect(t2.musts).toBe(0);
      expect(t2.signals.large).toBe(true);
      expect(t2.signals.expected).toBe(7);
      expect(t2.signals.areas).toEqual(['a', 'b', 'c', 'd']);
      expect(t2.signals.risk).toEqual(['data-loss']);
      expect(t2.fires).toBe(true);
      expect(t2.firesWithoutRisk).toBe(true);

      expect(t3.signals.expected).toBe(0);
      expect(t3.signals.large).toBe(false);
      expect(t3.signals.sensitive).toEqual([]);
      expect(t3.signals.risk).toEqual([]);
      expect(t3.fires).toBe(false);
      expect(t3.firesWithoutRisk).toBe(false);
      expect(t3.roundOneMusts).toBe(0);
      expect(t3.musts).toBe(1);

      expect(table.tickets.every((x) => x.signals.epic === false)).toBe(true);
      expect(table.totals).toMatchObject({ tickets: 3, musts: 2, roundOneMusts: 1, small: 2, firing: 2, firingWithoutRisk: 2 });
      expect(r.stdout).toContain('tickets 3');
    } finally {
      rmSync(t, { recursive: true, force: true, maxRetries: 5 });
    }
  }, 120_000);

  it('risk:parsing the file names the signal no record supplies and the proxies it used, and says no ticket records an epic', () => {
    const t = mkdtempSync(join(tmpdir(), 'r3-sig-'));
    try {
      const f = fixture(t);
      expect(f.run('--signals').status).toBe(0);
      const table = JSON.parse(readFileSync(f.repo + '/scripts/benchmark-signals-r3.json', 'utf8')) as Table & { epicNote: string };
      expect(table.notComputable.map((n) => n.signal)).toContain('open questions at intent');
      const proxies = JSON.stringify(table.proxies);
      expect(proxies).toContain('merged diff');
      expect(proxies).toContain('base');
      expect(table.epicNote).toContain('no ticket records an epic');
    } finally {
      rmSync(t, { recursive: true, force: true, maxRetries: 5 });
    }
  }, 120_000);

  it('risk:parsing a ticket with no round-1 plan commit has null plan fields and keeps its place in the table', () => {
    const t = mkdtempSync(join(tmpdir(), 'r3-sig-'));
    try {
      const f = fixture(t);
      mkdirSync(f.repo + '/accord/tickets/T-9', { recursive: true });
      writeFileSync(f.repo + '/accord/tickets/T-9/plan-review.md', '# Plan review: T-9\n\n## Round 1 (whole)\n\n1. Must — m\n');
      f.git('add', '.');
      writeFileSync(t + '/msg.txt', 'record only');
      f.git('commit', '-q', '--no-verify', '-F', t + '/msg.txt', '--cleanup=verbatim');
      expect(f.run('--signals').status).toBe(0);
      const table = JSON.parse(readFileSync(f.repo + '/scripts/benchmark-signals-r3.json', 'utf8')) as Table;
      const t9 = table.tickets.find((x) => x.ticket === 'T-9');
      expect(t9?.roundOneCommit).toBeNull();
      expect(t9?.roundOneTasks).toBeNull();
      expect(t9?.small).toBeNull();
      expect(t9?.merged).toBe(false);
      expect(t9?.roundOneMusts).toBe(1);
      expect(table.totals.tickets).toBe(4);
    } finally {
      rmSync(t, { recursive: true, force: true, maxRetries: 5 });
    }
  }, 120_000);

  it('risk:regression the runner exits 2 when the folder holds no repository', () => {
    const t = mkdtempSync(join(tmpdir(), 'r3-sig-'));
    try {
      mkdirSync(t + '/empty/scripts', { recursive: true });
      const r = spawnSync(process.execPath, [join(root, 'scripts', 'r3-samples.mjs'), '--signals'], { cwd: t + '/empty', encoding: 'utf8' });
      expect(r.status).toBe(2);
      expect(existsSync(t + '/empty/scripts/benchmark-signals-r3.json')).toBe(false);
    } finally {
      rmSync(t, { recursive: true, force: true, maxRetries: 5 });
    }
  }, 60_000);
});
