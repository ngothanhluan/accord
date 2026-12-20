// The code group of `accord audit` reads a tracked file only when the folder it sits in really lies inside the repository: a folder that became a link to a folder outside is never read through.
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { cleanup, commitAll, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

/** `n` lines of plain code. */
const code = (n: number): string => Array.from({ length: n }, (_, i) => `export const v${i} = ${i};`).join('\n') + '\n';

/** Whether this host can create a folder link: a junction on Windows needs no privilege, a symbolic link elsewhere. */
function canLinkFolder(): boolean {
  const dir = mkdtempSync(join(tmpdir(), 'accord-link-'));
  try {
    mkdirSync(join(dir, 'a'));
    symlinkSync(join(dir, 'a'), join(dir, 'b'), 'junction');
    return true;
  } catch {
    return false;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function audit(repo: string): Promise<{ lines: string[]; out: string }> {
  const r = await run(['audit'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  return { lines: r.out.split('\n').filter((l) => l !== ''), out: r.out + r.err };
}

it.skipIf(!canLinkFolder())('risk:security a tracked file whose folder became a link to a folder outside the repository is not read, and its text never reaches the output (12 IN-04)', async () => {
  const outside = mkdtempSync(join(tmpdir(), 'accord-outside-'));
  try {
    writeFileSync(join(outside, 'a.ts'), code(600));
    const repo = makeEmptyRepo();
    dirs.push(repo);
    writeFiles(repo, { 'accord/config.yml': CONFIG, 'src/a.ts': code(10), 'src/b.ts': code(10) });
    commitAll(repo);
    rmSync(join(repo, 'src'), { recursive: true, force: true });
    symlinkSync(outside, join(repo, 'src'), 'junction');
    const a = await audit(repo);
    expect(a.out).not.toContain('src/a.ts');
    expect(a.lines.filter((l) => l.startsWith('gap: file-too-long:')), a.out).toEqual([]);
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
});

it('risk:regression a tracked file directly in the root and one in a real subfolder are read and counted as before (12 IN-04)', async () => {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  writeFiles(repo, { 'accord/config.yml': CONFIG, 'top.ts': code(600), 'src/deep/low.ts': code(700) });
  commitAll(repo);
  const a = await audit(repo);
  const gaps = a.lines.filter((l) => l.startsWith('gap: file-too-long:'));
  expect(gaps, a.out).toHaveLength(2);
  expect(gaps.join('\n')).toContain('top.ts has 600 lines');
  expect(gaps.join('\n')).toContain('src/deep/low.ts has 700 lines');
});
