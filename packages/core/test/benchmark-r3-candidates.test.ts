import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));

type Known = { id: string; text: string; place: string; from: string; lens?: string; lensBy?: string; criterion?: string; kind?: string; truth?: string };
type Candidate = {
  part: string;
  ticket: string;
  base: string;
  mode: string;
  remove: string[];
  apply: ({ path: string; from?: string } | string)[];
  known: Known[];
  lens?: string;
  lensBy?: string;
  criterion?: string;
  fix?: string;
  cut?: string;
  done?: string;
  task?: number;
  verify?: string[];
  truth?: string;
  expect?: string;
};
type Finding = { round: number; final: boolean; severity: string; n: number; kind: string; text: string; place: string; fix: string | null; line: number };
type Mod = {
  reviewFindings: (text: string) => Finding[];
  lensOf: (text: string) => string | undefined;
  ledgerTasks: (text: string) => { task: number; sha: string }[];
  verifyIds: (line: string) => string[];
};
const mod = async () => (await import(new URL('../../../scripts/r3-samples.mjs', import.meta.url).href)) as Mod;

describe('record parsers (10.1-ac-3, D-02, D-04)', () => {
  it('risk:parsing a finding line gives severity, kind, text, place and the fix sha, whatever follows the place', async () => {
    const { reviewFindings } = await mod();
    const text = [
      '# Review',
      '',
      '## Round 1',
      '',
      'Should 1 [patch]: a breaks — x/a.ts:3 — fixed in abcdef1',
      'Must 2 [intent-gap]: b — wrong — x/b.ts:9-12 — fixed in abcdef2 and 1234567',
      'Nice 3 [patch]: c — x/c.ts:1 — deferred',
      'Should 4 [patch]: d — x/d.ts:4 — owner chose cutting it to 3 cases (D-06), fixed in abcdef4',
      '',
      '## Round 2 head 6c3cb2e9186bc72a6ed4ee80aa84a3fc8c4a9ea7 (final review)',
      '',
      'Should 1 [patch]: e — x/e.ts:7 — fixed in abcdef5',
    ].join('\n');
    const got = reviewFindings(text);
    expect(got.map((f) => [f.round, f.final, f.severity, f.n, f.kind, f.text, f.place, f.fix])).toEqual([
      [1, false, 'Should', 1, 'patch', 'a breaks', 'x/a.ts:3', 'abcdef1'],
      [1, false, 'Must', 2, 'intent-gap', 'b — wrong', 'x/b.ts:9-12', 'abcdef2'],
      [1, false, 'Nice', 3, 'patch', 'c', 'x/c.ts:1', null],
      [1, false, 'Should', 4, 'patch', 'd', 'x/d.ts:4', 'abcdef4'],
      [2, true, 'Should', 1, 'patch', 'e', 'x/e.ts:7', 'abcdef5'],
    ]);
    expect(got[0].line).toBe(5);
  });

  it('risk:parsing a lens is read only from a parenthesised lens name, two named lenses of intent and quality are both', async () => {
    const { lensOf } = await mod();
    expect(lensOf('the token is logged (security lens)')).toBe('security');
    expect(lensOf('a go-on rule was missing (intent and quality lenses)')).toBe('both');
    expect(lensOf('a cut (edge lens) here')).toBe('edge');
    expect(lensOf('no lens named')).toBeUndefined();
    expect(lensOf('the stage (final review)')).toBeUndefined();
    expect(lensOf('odd (performance lens)')).toBeUndefined();
  });

  it('risk:parsing ledger task lines and the verify ids of a plan task', async () => {
    const { ledgerTasks, verifyIds } = await mod();
    expect(ledgerTasks('## Tasks\n- task 1 done cfb62ee4082d\n- task 12 done 35a03fb68e3b\nnot a task line\n')).toEqual([
      { task: 1, sha: 'cfb62ee4082d' },
      { task: 12, sha: '35a03fb68e3b' },
    ]);
    expect(verifyIds('a/b.test.ts#ac-1-x (@ac-1), c/d.test.ts#risk:data-loss-y (@ac-2), e.test.ts#plain')).toEqual(['a/b.test.ts#ac-1-x', 'c/d.test.ts#risk:data-loss-y', 'e.test.ts#plain']);
    expect(verifyIds('')).toEqual([]);
  });
});

// One ticket T-1 branched off B. C0 holds its approach; P1 is the round-1 plan commit (plan, plan review, ledger); PR is `plan:
// T-1 ready`; W1 and W2 are the two tasks, each followed by its ledger line; R records five review findings as open; F fixes
// them; U records them as fixed in F. The fourth finding's text already sits in notes.txt at B, so no cut at its record can be
// answer-free for a history part.
function fixture(t: string) {
  const repo = t + '/repo';
  mkdirSync(repo, { recursive: true });
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const msg = (text: string) => { writeFileSync(t + '/msg.txt', text); return t + '/msg.txt'; };
  const commit = (text: string) => { git('add', '.'); git('commit', '-q', '--no-verify', '--allow-empty', '-F', msg(text), '--cleanup=verbatim'); return git('rev-parse', 'HEAD'); };
  const put = (file: string, text: string) => { mkdirSync(join(repo, file, '..'), { recursive: true }); writeFileSync(join(repo, file), text); };
  const lines = (...ls: string[]) => ls.join('\n') + '\n';
  git('init', '-q', '-b', 'main');
  put('a.txt', lines('a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7'));
  put('notes.txt', lines('notes leak sits in the old notes file'));
  put('accord/config.yml', 'setup: []\n');
  const B = commit('base');

  git('checkout', '-q', '-b', 't/T-1', B);
  put('accord/tickets/T-1.md', lines('---', 'id: "T-1"', '---', '', '## Intent', 'x', '', '## Approach', '', 'Use x.'));
  const C0 = commit('ticket: T-1 approach');
  put('accord/tickets/T-1/plan.md', lines('## Task 1: first', '', 'files: a.txt', 'verify: a.test.ts#ac-1-first (@ac-1)', '', '## Task 2: second', '', 'files: a.txt', 'verify: a.test.ts#ac-2-second (@ac-2), b.test.ts#risk:regression-third'));
  put('accord/tickets/T-1/plan-review.md', lines('# Plan review: T-1', '', '## Round 1 (whole)', '', '1. Must — the plan never says how the retry stops — open', '2. Should — naming of the second task — open'));
  put('accord/tickets/T-1/ledger.md', lines('# Ledger', '', '## Rulings', '', 'R1'));
  const P1 = commit('plan: T-1 round 1, 1 Must, 1 Should');
  put('accord/tickets/T-1.md', lines('---', 'id: "T-1"', '---', '', '## Intent', 'x', '', '## Approach', '', 'Use x, ready.'));
  const PR = commit('plan: T-1 ready');
  put('a.txt', lines('A1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7'));
  const W1 = commit('T-1 task 1');
  put('accord/tickets/T-1/ledger.md', lines('# Ledger', '', '## Rulings', '', 'R1', '', '## Tasks', `- task 1 done ${W1.slice(0, 12)}`));
  commit('ledger: task 1');
  put('a.txt', lines('A1', 'A2', 'a3', 'a4', 'a5', 'a6', 'a7'));
  const W2 = commit('T-1 task 2');
  put('accord/tickets/T-1/ledger.md', lines('# Ledger', '', '## Rulings', '', 'R1', '', '## Tasks', `- task 1 done ${W1.slice(0, 12)}`, `- task 2 done ${W2.slice(0, 12)}`));
  commit('ledger: task 2');
  const review = (tail: string) => lines(
    '# Review', '', '## Round 1', '',
    `Should 1 [patch]: x breaks when the list is empty — a.txt:3 — ${tail}`,
    `Must 2 [intent-gap]: the retry never stops, against @ac-2 — a.txt:5 — ${tail}`,
    `Should 3 [patch]: the token is logged (security lens) — a.txt:6 — ${tail}`,
    `Should 4 [patch]: notes leak sits in the old notes file — a.txt:7 — ${tail}`,
    '', '## Round 2 (final review)', '',
    `Should 1 [patch]: the final pass finds a stale comment — a.txt:2 — ${tail}`,
  );
  put('accord/tickets/T-1/review.md', review('open'));
  const R = commit('review: T-1 round 1');
  put('a.txt', lines('A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7'));
  const F = commit('T-1 fix the findings');
  put('accord/tickets/T-1/review.md', review(`fixed in ${F.slice(0, 9)}`));
  commit('review: T-1 fixes recorded');
  // a finding recorded after its own fix, as `fixed in` at once: the record's parent already holds the fix
  put('a.txt', lines('A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'late'));
  const FX = commit('T-1 fix the late finding');
  put('accord/tickets/T-1/review.md', review(`fixed in ${F.slice(0, 9)}`) + lines('', '## Round 3', '', `Should 1 [patch]: the late finding was fixed before it was recorded — a.txt:8 — fixed in ${FX.slice(0, 9)}`));
  commit('review: T-1 round 3');
  git('checkout', '-q', 'main');
  git('merge', '--no-ff', '-q', '-F', msg("Merge branch 't/T-1'"), '--cleanup=verbatim', 't/T-1');
  const run = (...args: string[]) => {
    const r = spawnSync(process.execPath, [join(root, 'scripts', 'r3-samples.mjs'), ...args], { cwd: repo, encoding: 'utf8' });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr };
  };
  const part = (p: string) => JSON.parse(run('--candidates', '--part', p).stdout) as Candidate[];
  return { repo, git, run, part, B, C0, P1, PR, W1, W2, R, F, FX };
}

// Each case builds its own fixture repository, so the bound is wide enough for a loaded machine.
const fit = (title: string, body: (f: ReturnType<typeof fixture>) => void) =>
  it(
    title,
    () => {
      const t = mkdtempSync(join(tmpdir(), 'r3-cand-'));
      try {
        body(fixture(t));
      } finally {
        rmSync(t, { recursive: true, force: true, maxRetries: 5 });
      }
    },
    120_000,
  );

describe('--candidates (10.1-ac-3, D-02, D-04, D-17)', () => {
  fit('risk:data-loss a reviewer candidate is cut at the parent of the commit that first recorded the finding, so its text is in no ancestor', (f) => {
    const got = f.part('reviewer');
    const first = got.find((c) => c.known[0].text.startsWith('x breaks'));
    expect(first).toBeDefined();
    expect(first?.base).toBe(f.git('rev-parse', f.R + '^'));
    expect(first?.known[0].place).toBe('a.txt:3');
    expect(first?.known[0].id).toBe('T-1:review.md:5');
    expect(first?.cut).toBe('record');
    expect(first?.known[0].truth).toBe('real');
    expect(first?.fix).toBe(f.F);
    expect(first?.mode).toBe('history');
    expect(f.git('log', '--format=%h', first?.base ?? '', '-S' + 'x breaks')).toBe('');
    // the fourth finding's text is in notes.txt at the cut, so it is not a history candidate
    expect(got.map((c) => c.known[0].text.slice(0, 10))).toEqual(['x breaks w', 'the retry ', 'the token ', 'the late f']);
  });

  fit('risk:data-loss a finding recorded after its own fix is cut at the fix parent, so the defect is still there and the record is not', (f) => {
    const late = f.part('reviewer').find((c) => c.known[0].text.startsWith('the late f'));
    expect(late?.cut).toBe('fix');
    expect(late?.base).toBe(f.git('rev-parse', f.FX + '^'));
    expect(late?.fix).toBe(f.FX);
    // merge-base --is-ancestor exits 1 when the fix is not an ancestor of the cut
    expect(() => f.git('merge-base', '--is-ancestor', f.FX, late?.base ?? '')).toThrow();
  });

  fit('risk:parsing a lens named in the finding text is assigned by record, one without a lens gets none', (f) => {
    const got = f.part('reviewer');
    const sec = got.find((c) => c.known[0].text.startsWith('the token'));
    expect(sec?.lens).toBe('security');
    expect(sec?.lensBy).toBe('record');
    expect(sec?.known[0].lens).toBe('security');
    const plain = got.find((c) => c.known[0].text.startsWith('x breaks'));
    expect(plain?.lens).toBeUndefined();
    expect(plain?.lensBy).toBeUndefined();
  });

  fit('risk:parsing the final reviewer takes only findings of rounds headed (final review)', (f) => {
    const got = f.part('final-reviewer');
    expect(got.map((c) => c.known[0].text)).toEqual(['the final pass finds a stale comment']);
    expect(got[0].base).toBe(f.git('rev-parse', f.R + '^'));
  });

  fit('risk:parsing a verifier candidate is a Must that cites an ac, at the same cut, and a Should is not', (f) => {
    const got = f.part('verifier');
    expect(got).toHaveLength(1);
    expect(got[0].criterion).toBe('ac-2');
    expect(got[0].known[0].criterion).toBe('ac-2');
    expect(got[0].base).toBe(f.git('rev-parse', f.R + '^'));
    expect(got[0].known[0].text.startsWith('the retry never stops')).toBe(true);
  });

  fit('risk:parsing a judge candidate is a fixed finding cut at its fix commit parent, real and expected to hold, with the record removed', (f) => {
    const got = f.part('judge');
    expect(got).toHaveLength(6);
    for (const c of got) {
      if (c.known[0].text.startsWith('the late f')) continue;
      expect(c.mode).toBe('snapshot');
      expect(c.base).toBe(f.git('rev-parse', f.F + '^'));
      expect(c.truth).toBe('real');
      expect(c.expect).toBe('holds');
      expect(c.remove).toContain('accord/tickets/T-1/review.md');
    }
    // the snapshot candidate for the fourth finding removes the file that still holds its text
    const notes = got.find((c) => c.known[0].text.startsWith('notes leak'));
    expect(notes?.remove).toContain('notes.txt');
  });

  fit('risk:parsing an executor candidate starts at the previous task commit with that task verify ids and the done commit as reference', (f) => {
    const got = f.part('executor');
    expect(got.map((c) => c.task)).toEqual([1, 2]);
    const second = got[1];
    expect(second.base).toBe(f.W1);
    expect(second.done).toBe(f.W2);
    expect(second.verify).toEqual(['a.test.ts#ac-2-second', 'b.test.ts#risk:regression-third']);
    expect(second.mode).toBe('history');
    // task 1 starts at the commit that made the plan ready
    expect(got[0].base).toBe(f.PR);
    expect(got[0].done).toBe(f.W1);
  });

  fit('risk:parsing a plan critic candidate is the round-1 plan commit with the plan review removed and its round-1 Musts known', (f) => {
    const got = f.part('critic-plan');
    expect(got).toHaveLength(1);
    expect(got[0].base).toBe(f.P1);
    expect(got[0].mode).toBe('snapshot');
    expect(got[0].remove).toContain('accord/tickets/T-1/plan-review.md');
    expect(got[0].known).toHaveLength(1);
    expect(got[0].known[0].text.startsWith('the plan never says')).toBe(true);
    expect(got[0].known[0].from).toBe('plan-review.md');
    // git grep exits 1 when nothing matches: the text is in no other file of the tree
    expect(() => f.git('grep', '-F', '-l', '-e', 'the plan never says', f.P1, '--', ':(exclude)accord/tickets/T-1/plan-review.md')).toThrow();
  });

  fit('risk:parsing the planner and the approach critic are cut at the last ticket-file commit before the first plan commit', (f) => {
    const planner = f.part('planner');
    expect(planner).toHaveLength(1);
    expect(planner[0].base).toBe(f.C0);
    expect(planner[0].mode).toBe('history');
    expect(planner[0].known).toEqual([]);
    const approach = f.part('critic-approach');
    expect(approach).toHaveLength(1);
    expect(approach[0].base).toBe(f.C0);
    expect(approach[0].known[0].text.startsWith('the plan never says')).toBe(true);
    expect(approach[0].mode).toBe('snapshot');
  });

  fit('risk:parsing a scout candidate is a ticket with a merge, cut at the merge base, and the ticket file is applied when the base lacks it', (f) => {
    const got = f.part('scout');
    expect(got).toHaveLength(1);
    expect(got[0].base).toBe(f.B);
    expect(got[0].mode).toBe('snapshot');
    expect(got[0].apply.map((a) => (typeof a === 'string' ? a : a.path))).toContain('accord/tickets/T-1.md');
  });

  fit('risk:regression no candidate path is absolute or holds a backslash, and every base is a commit', (f) => {
    for (const p of ['reviewer', 'judge', 'critic-plan', 'critic-approach', 'scout', 'executor']) {
      for (const c of f.part(p)) {
        expect(c.base).toMatch(/^[0-9a-f]{40}$/);
        for (const x of [...c.remove, ...c.apply.map((a) => (typeof a === 'string' ? a : a.path))]) expect(x).not.toMatch(/^\/|^[A-Za-z]:|\\|\.\./);
      }
    }
  });

  fit('risk:regression no part prints every part as an object keyed by part name, and an unknown part exits 2', (f) => {
    const all = JSON.parse(f.run('--candidates').stdout) as Record<string, Candidate[]>;
    expect(Object.keys(all)).toEqual(['scout', 'verifier', 'reviewer', 'final-reviewer', 'judge', 'critic-approach', 'critic-plan', 'planner', 'executor']);
    const bad = f.run('--candidates', '--part', 'debugger');
    expect(bad.status).toBe(2);
    expect(bad.stderr).toContain('debugger');
  });
});
