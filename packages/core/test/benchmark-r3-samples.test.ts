import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));

type Known = { id?: string; text?: string; place?: string; criterion?: string };
type Sample = {
  n?: number;
  part?: string;
  ticket?: string;
  base?: string;
  mode?: string;
  remove?: string[];
  apply?: ({ path: string } | string)[];
  known?: Known[];
  lens?: string;
  task?: number;
  verify?: string[];
  criterion?: string;
};
type Mod = {
  checkSamplesR3: (list: unknown, opts: { parts: string[] }) => string[];
};
const mod = async () => (await import(new URL('../../../scripts/r3-samples.mjs', import.meta.url).href)) as Mod;

const PARTS = ['scout', 'verifier', 'reviewer', 'final-reviewer', 'judge', 'critic-approach', 'critic-plan', 'planner', 'executor'];
const H = 'a'.repeat(40);
const text = 'a defect text of enough characters';
const PLANTED = 'a planted text that an arm could read in history and it goes on for a long while yet';

// A clean sample of each part; a case spoils one field.
const base = (over: Sample): Sample => ({ n: 1, part: 'critic-plan', ticket: 'ST-LN-73', base: H, mode: 'snapshot', remove: [], apply: [], known: [{ id: 'k1', text, place: 'a.ts:1' }], ...over });
const list = (...samples: Sample[]) => ({ round: 'r3', samples });
const problems = async (...samples: Sample[]) => (await mod()).checkSamplesR3(list(...samples), { parts: PARTS });

describe('checkSamplesR3 (10.1-ac-3, D-02, D-04, D-08)', () => {
  it('risk:parsing a clean sample of every part passes', async () => {
    expect(
      await problems(
        base({ n: 1, part: 'critic-plan' }),
        base({ n: 2, part: 'critic-approach' }),
        base({ n: 3, part: 'reviewer', mode: 'history', lens: 'edge' }),
        base({ n: 4, part: 'final-reviewer', mode: 'history' }),
        base({ n: 5, part: 'verifier', mode: 'history', known: [{ id: 'k', text, criterion: 'ac-2' }] }),
        base({ n: 6, part: 'judge' }),
        base({ n: 7, part: 'scout', known: [] }),
        base({ n: 8, part: 'planner', mode: 'history', known: [] }),
        base({ n: 9, part: 'executor', mode: 'history', known: [], task: 2, verify: ['a.test.ts#ac-2-x'] }),
      ),
    ).toEqual([]);
  });

  it('risk:parsing a duplicate n, a part outside the given parts, a bad ticket id and a base that is not 40 hex characters are refused by name', async () => {
    const got = await problems(base({ n: 1 }), base({ n: 1 }), base({ n: 2, part: 'debugger' }), base({ n: 3, ticket: 'st-ln-1' }), base({ n: 4, base: 'abc123' }), base({ n: 5, base: 'A'.repeat(40) }));
    expect(got.some((p) => p.startsWith('sample 1 (critic-plan)') && p.includes('duplicate'))).toBe(true);
    expect(got.some((p) => p.startsWith('sample 2 (debugger)') && p.includes('part'))).toBe(true);
    expect(got.some((p) => p.startsWith('sample 3 (critic-plan)') && p.includes('ticket'))).toBe(true);
    expect(got.some((p) => p.startsWith('sample 4 (critic-plan)') && p.includes('base'))).toBe(true);
    expect(got.some((p) => p.startsWith('sample 5 (critic-plan)') && p.includes('base'))).toBe(true);
  });

  it('risk:security a remove or apply path that is absolute, holds a backslash or holds .. is refused', async () => {
    const bad = ['/etc/x', 'C:/x', 'C:\\x', 'a\\b', '../x', 'a/../b', 'a/..'];
    for (const path of bad) {
      expect((await problems(base({ remove: [path] }))).some((p) => p.startsWith('sample 1 (critic-plan)') && p.includes('remove')), `remove ${path}`).toBe(true);
      expect((await problems(base({ apply: [{ path }] }))).some((p) => p.includes('apply')), `apply ${path}`).toBe(true);
    }
    expect((await problems(base({ apply: ['/abs'] }))).some((p) => p.includes('apply'))).toBe(true);
    expect(await problems(base({ remove: ['accord/tickets/T-1/plan-review.md', 'a..b/c'], apply: [{ path: 'accord/tickets/T-1.md' }, 'x/y'] }))).toEqual([]);
  });

  it('risk:data-loss a checking role with no known defect, or a known text under 10 characters, is refused', async () => {
    for (const part of ['critic-approach', 'critic-plan', 'reviewer', 'final-reviewer', 'verifier', 'judge']) {
      const got = await problems(base({ part, known: [], lens: 'edge', criterion: 'ac-1' }));
      expect(got.some((p) => p.startsWith(`sample 1 (${part})`) && p.includes('known defect')), part).toBe(true);
    }
    const short = await problems(base({ known: [{ id: 'k', text: 'too short' }] }));
    expect(short.some((p) => p.includes('known text') && p.includes('10'))).toBe(true);
    // a planner, a scout and an executor are not checking roles
    expect(await problems(base({ part: 'planner', known: [] }), base({ n: 2, part: 'scout', known: [] }))).toEqual([]);
  });

  it('risk:parsing a reviewer sample needs a lens from the list, a verifier a criterion, an executor a task and a verify id', async () => {
    const lensless = await problems(base({ part: 'reviewer' }));
    expect(lensless.some((p) => p.startsWith('sample 1 (reviewer)') && p.includes('lens'))).toBe(true);
    const odd = await problems(base({ part: 'reviewer', lens: 'performance' }));
    expect(odd.some((p) => p.includes('lens'))).toBe(true);
    for (const lens of ['intent', 'quality', 'security', 'integration', 'both', 'edge']) expect(await problems(base({ part: 'reviewer', lens }))).toEqual([]);
    const noCrit = await problems(base({ part: 'verifier' }));
    expect(noCrit.some((p) => p.startsWith('sample 1 (verifier)') && p.includes('criterion'))).toBe(true);
    const noTask = await problems(base({ part: 'executor', known: [], verify: ['a#b'] }));
    expect(noTask.some((p) => p.includes('task'))).toBe(true);
    const noVerify = await problems(base({ part: 'executor', known: [], task: 1 }));
    expect(noVerify.some((p) => p.includes('verify'))).toBe(true);
    const emptyVerify = await problems(base({ part: 'executor', known: [], task: 1, verify: [''] }));
    expect(emptyVerify.some((p) => p.includes('verify'))).toBe(true);
  });

  it('risk:parsing a list that is not r3 or holds no samples array, and a mode that is neither snapshot nor history, are refused', async () => {
    const { checkSamplesR3 } = await mod();
    expect(checkSamplesR3({ round: 1, samples: [] }, { parts: PARTS }).some((p) => p.includes('round'))).toBe(true);
    expect(checkSamplesR3({ round: 'r3' }, { parts: PARTS }).some((p) => p.includes('samples'))).toBe(true);
    expect((await problems(base({ mode: 'copy' }))).some((p) => p.includes('mode'))).toBe(true);
  });
});

// A repository: B0 holds notes.txt (a planted text); C1 adds a file with the defect text; C2 is a later commit. Samples are
// written into scripts/benchmark-samples-r3.json of the working tree, with a rounds file that holds the r3 parts.
function fixture(t: string) {
  const repo = t + '/repo';
  mkdirSync(repo + '/scripts', { recursive: true });
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const msg = (m: string) => { writeFileSync(t + '/msg.txt', m); return t + '/msg.txt'; };
  const commit = (m: string) => { git('add', '.'); git('commit', '-q', '--no-verify', '-F', msg(m), '--cleanup=verbatim'); return git('rev-parse', 'HEAD'); };
  git('init', '-q', '-b', 'main');
  writeFileSync(repo + '/notes.txt', PLANTED + '\n');
  const B0 = commit('base');
  writeFileSync(repo + '/defect.txt', 'the defect text sits in this file now\n');
  const C1 = commit('add the defect');
  writeFileSync(repo + '/notes.txt', 'nothing planted any more\n');
  const C2 = commit('drop the planted text');
  const rounds = { rounds: { r3: { parts: Object.fromEntries(PARTS.map((p) => [p, {}])) } } };
  writeFileSync(repo + '/scripts/benchmark-rounds.json', JSON.stringify(rounds));
  const write = (...samples: Sample[]) => writeFileSync(repo + '/scripts/benchmark-samples-r3.json', JSON.stringify(list(...samples)));
  const run = () => {
    const r = spawnSync(process.execPath, [join(root, 'scripts', 'r3-samples.mjs'), '--check'], { cwd: repo, encoding: 'utf8' });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr };
  };
  return { repo, git, write, run, B0, C1, C2, rounds };
}

const fit = (title: string, body: (f: ReturnType<typeof fixture>) => void) =>
  it(
    title,
    () => {
      const t = mkdtempSync(join(tmpdir(), 'r3-chk-'));
      try {
        body(fixture(t));
      } finally {
        rmSync(t, { recursive: true, force: true, maxRetries: 5 });
      }
    },
    120_000,
  );

describe('--check (10.1-ac-3, D-04, D-08)', () => {
  fit('risk:data-loss a clean list exits 0: a history text absent from the base ancestry and a snapshot text removed from the tree', (f) => {
    f.write(
      // the defect text first appears at C1, so a cut at B0 holds no trace of it
      base({ n: 1, part: 'reviewer', lens: 'edge', mode: 'history', base: f.B0, known: [{ id: 'k', text: 'the defect text sits in this file now' }] }),
      // a snapshot at C2 holds the text in defect.txt, which the sample removes
      base({ n: 2, part: 'critic-plan', mode: 'snapshot', base: f.C2, remove: ['defect.txt'], known: [{ id: 'k', text: 'the defect text sits in this file now' }] }),
    );
    const r = f.run();
    expect(r.stdout + r.stderr).toContain('2 samples');
    expect(r.status).toBe(0);
  });

  fit('risk:data-loss a history sample whose known text is in a commit reachable from its base exits 1 and names it', (f) => {
    // notes.txt held the text at B0 and lost it at C2, so the commit that added it is reachable from C2
    f.write(base({ n: 7, part: 'reviewer', lens: 'edge', mode: 'history', base: f.C2, known: [{ id: 'k', text: PLANTED }] }));
    const r = f.run();
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('sample 7 (reviewer)');
    expect(r.stdout).toContain('reachable');
  });

  fit('risk:data-loss only the first 60 characters of a known text are searched', (f) => {
    const long = PLANTED + ' and a tail that no commit holds';
    f.write(base({ n: 1, part: 'reviewer', lens: 'edge', mode: 'history', base: f.C2, known: [{ id: 'k', text: long }] }));
    expect(f.run().status).toBe(1);
  });

  fit('risk:data-loss a snapshot sample whose known text is still in the tree after its remove list exits 1, and passes once the file is removed', (f) => {
    f.write(base({ n: 3, part: 'critic-plan', mode: 'snapshot', base: f.C2, remove: [], known: [{ id: 'k', text: 'the defect text sits in this file now' }] }));
    const bad = f.run();
    expect(bad.status).toBe(1);
    expect(bad.stdout).toContain('sample 3 (critic-plan)');
    expect(bad.stdout).toContain('defect.txt');
    f.write(base({ n: 3, part: 'critic-plan', mode: 'snapshot', base: f.C2, remove: ['defect.txt'], known: [{ id: 'k', text: 'the defect text sits in this file now' }] }));
    expect(f.run().status).toBe(0);
  });

  fit('risk:data-loss a base that is 40 hex characters but not a commit exits 1', (f) => {
    f.write(base({ n: 4, part: 'planner', mode: 'history', base: 'b'.repeat(40), known: [] }));
    const r = f.run();
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('not a commit');
  });

  fit('risk:parsing a structural problem exits 1 with one line for it, and no git check is run on a sample with a bad base', (f) => {
    f.write(base({ n: 5, part: 'reviewer', mode: 'history', base: 'zzz', known: [{ id: 'k', text }] }));
    const r = f.run();
    expect(r.status).toBe(1);
    expect(r.stdout.trim().split('\n').filter((l) => l.startsWith('sample 5 (reviewer)')).length).toBeGreaterThanOrEqual(2);
  });

  fit('risk:regression a missing sample list, a missing r3 entry and a file that does not parse exit 2', (f) => {
    expect(f.run().status).toBe(2);
    f.write(base({}));
    writeFileSync(f.repo + '/scripts/benchmark-rounds.json', JSON.stringify({ rounds: { 'r2-scout': {} } }));
    const noEntry = f.run();
    expect(noEntry.status).toBe(2);
    expect(noEntry.stderr).toContain('r3');
    writeFileSync(f.repo + '/scripts/benchmark-rounds.json', JSON.stringify(f.rounds));
    writeFileSync(f.repo + '/scripts/benchmark-samples-r3.json', '{ not json');
    expect(f.run().status).toBe(2);
    rmSync(f.repo + '/scripts/benchmark-rounds.json');
    expect(f.run().status).toBe(2);
  });
});
