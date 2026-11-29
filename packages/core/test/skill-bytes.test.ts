// Phase 10 release B (plan 10-18, 10-ac-16, D-15): the bytes report has no floor; it lists a deleted file as `deleted` and a new one as `new`, and its --must-stay check exits 1 only when an item is missing.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const SCRIPT = fileURLToPath(new URL('../../../scripts/skill-bytes.mjs', import.meta.url));
const A = 'packages/core/skills/accord/a.md';
const B = 'packages/core/skills/accord/b.md';
const C = 'packages/core/agents/c.md';
const KEPT = 'packages/core/skills/accord/kept.md';

let dir = '';
let base = '';
const put = (file: string, text: string): void => {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
};
const git = (...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
const run = (...args: string[]): { status: number | null; out: string } => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, encoding: 'utf8' });
  return { status: r.status, out: r.stdout };
};
const stay = (items: object[]): void => put('must-stay.json', JSON.stringify(items));

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'skill-bytes-'));
  git('init', '-q');
  put(A, 'x'.repeat(1000));
  put(B, 'y'.repeat(200));
  put(KEPT, 'Never push with force.\n');
  put('packages/core/other.md', 'z'.repeat(50));
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  base = git('rev-parse', 'HEAD').trim();
  put(A, 'x'.repeat(500));
  rmSync(join(dir, B));
  put(C, 'w'.repeat(300));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('skill-bytes (10-ac-16)', () => {
  it('risk:regression the table lists each file with its bytes before and after, a deleted file as deleted and a new one as new, a total row, and exits 0 with no floor (10-ac-16, D-15)', () => {
    const r = run('--base', base);
    expect(r.status).toBe(0);
    const rows = r.out.split('\n').filter((l) => l.startsWith('| packages/') || l.startsWith('| total'));
    expect(rows).toEqual([
      `| ${C} | new | 300 | n/a |`,
      `| ${A} | 1000 | 500 | -50.0% |`,
      `| ${B} | 200 | deleted | n/a |`,
      `| ${KEPT} | 23 | 23 | +0.0% |`,
      `| total | 1223 | 823 | -32.7% |`,
    ]);
    // the file outside skills/ and agents/ is not a row
    expect(r.out).not.toContain('other.md');
  });

  it('risk:regression --paths limits the rows to the named files and the total to them (10-ac-16, D-15)', () => {
    const r = run('--base', base, '--paths', `${A},${C}`);
    expect(r.status).toBe(0);
    expect(r.out.split('\n').filter((l) => l.startsWith('| packages/') || l.startsWith('| total'))).toEqual([`| ${C} | new | 300 | n/a |`, `| ${A} | 1000 | 500 | -50.0% |`, '| total | 1000 | 800 | -20.0% |']);
  });

  it('risk:regression --must-stay lists each item and exits 1 only when an item is missing, limited to the --paths files (10-ac-16, D-15)', () => {
    stay([
      { item: 'kept rule', file: KEPT, phrase: 'Never push\nwith force.' },
      { item: 'new rule', file: C, phrase: 'wwww' },
    ]);
    const ok = run('--base', base, '--must-stay', 'must-stay.json');
    expect(ok.status).toBe(0);
    expect(ok.out).toContain('## Must stay');
    expect(ok.out).toContain(`| kept rule | ${KEPT} | yes |`);
    stay([
      { item: 'kept rule', file: KEPT, phrase: 'Never push with force.' },
      { item: 'new rule', file: C, phrase: 'a phrase the file lacks' },
    ]);
    const bad = run('--base', base, '--must-stay', 'must-stay.json');
    expect(bad.status).toBe(1);
    expect(bad.out).toContain(`| new rule | ${C} | MISSING |`);
    expect(bad.out).toContain(`| kept rule | ${KEPT} | yes |`);
    // only the items of the --paths files count
    const limited = run('--base', base, '--paths', KEPT, '--must-stay', 'must-stay.json');
    expect(limited.status).toBe(0);
    expect(limited.out).not.toContain('new rule');
    // a missing file and a changed sha256 are missing too
    stay([{ item: 'gone', file: B, phrase: 'y' }]);
    expect(run('--base', base, '--must-stay', 'must-stay.json').status).toBe(1);
    stay([{ item: 'whole', file: KEPT, sha256: '0'.repeat(64) }]);
    expect(run('--base', base, '--must-stay', 'must-stay.json').status).toBe(1);
  });

  it('risk:regression a base that is no commit and an unknown argument exit 2 (10-ac-16, D-15)', () => {
    expect(run('--base', 'no-such-commit').status).toBe(2);
    expect(run('--base', base, '--floor', '5').status).toBe(2);
    expect(run().status).toBe(2);
  });
});
