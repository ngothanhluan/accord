// The code-quality group of `accord audit`: tracked files over the line bound and tracked files with slop hits, the worst five of each with a draft-ticket fix, inside a time box.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { spawnLog } from './helpers/git-spawns.js';
import { cleanup, commitAll, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';
import * as limit from '../src/commands/fetch-limit.js';

vi.mock('../src/commands/fetch-limit.js', async (orig) => {
  const real = await orig<typeof import('../src/commands/fetch-limit.js')>();
  return { ...real, slopScanBudgetMs: vi.fn(real.slopScanBudgetMs) };
});
vi.mock('node:child_process', async (orig) => (await import('./helpers/git-spawns.js')).wrapChildProcess(await orig<typeof import('node:child_process')>()));

const dirs: string[] = [];
afterEach(() => {
  vi.mocked(limit.slopScanBudgetMs).mockReset();
  while (dirs.length > 0) cleanup(dirs.pop() as string);
  spawnLog.on = false;
  spawnLog.calls = [];
});

/** A committed repository holding `files` beside a config.yml (`config`, default the lane fixture's). */
function committed(files: Record<string, string>, config = CONFIG): string {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  writeFiles(repo, { 'accord/config.yml': config, 'accord/product/conventions.md': '# Conventions\n\n<!-- One rule per line. -->\n', ...files });
  commitAll(repo);
  return repo;
}

/** `n` lines of plain code. */
const code = (n: number): string => Array.from({ length: n }, (_, i) => `export const v${i} = ${i};`).join('\n') + '\n';
/** `n` lines that each hold one `any` type, so the any-type pattern hits `n` times. */
const slop = (n: number): string => Array.from({ length: n }, (_, i) => `export const v${i}: any = ${i};`).join('\n') + '\n';

async function audit(repo: string): Promise<{ lines: string[]; out: string }> {
  const r = await run(['audit'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  return { lines: r.out.split('\n').filter((l) => l !== ''), out: r.out + r.err };
}
const starting = (lines: string[], prefix: string): string[] => lines.filter((l) => l.startsWith(prefix));
const factOf = (a: { lines: string[]; out: string }, name: string): string => {
  const found = a.lines.find((l) => l.startsWith(`fact: ${name}:`));
  expect(found, a.out).toBeDefined();
  return found as string;
};

it('risk:regression a tracked file over the line bound is an audit gap with a draft-ticket fix, and a raised bound removes it (12-ac-11, D-14)', async () => {
  const files = { 'src/big.ts': code(600), 'src/small.ts': code(10) };
  const a = await audit(committed(files));
  expect(starting(a.lines, 'fact: long-files:'), a.out).toHaveLength(1);
  expect(factOf(a, 'long-files')).toMatch(/^fact: long-files: 1 of \d+ files read are over 500 lines; the 1 longest are listed below$/);
  const gaps = starting(a.lines, 'gap: file-too-long:');
  expect(gaps, a.out).toHaveLength(1);
  expect(gaps[0]).toContain('src/big.ts has 600 lines, over slop.max_file_lines (500)');
  expect(gaps[0]).toContain('/accord queue <idea>');

  const raised = await audit(committed(files, CONFIG + 'slop:\n  max_file_lines: "700"\n'));
  expect(starting(raised.lines, 'gap: file-too-long:'), raised.out).toEqual([]);
  expect(factOf(raised, 'long-files')).toMatch(/^fact: long-files: none of \d+ files read is over 700 lines$/);
});

it('risk:regression a tracked tree with no file over the bound prints the none fact and no file-too-long gap (12-ac-11, D-14)', async () => {
  const a = await audit(committed({ 'src/small.ts': code(10) }));
  expect(factOf(a, 'long-files')).toMatch(/^fact: long-files: none of \d+ files read is over 500 lines$/);
  expect(starting(a.lines, 'gap: file-too-long:'), a.out).toEqual([]);
});

it('risk:regression only non-test source files are listed: a long data file, golden file and test file never fill the gaps (12-ac-11)', async () => {
  const files = {
    'src/big.ts': code(600),
    'data/samples.json': code(600),
    'notes/log.txt': code(600),
    'test/__golden__/counts.before.json': code(600),
    'src/__golden__/out.ts': slop(600),
    'src/big.test.ts': slop(600),
    'packages/x/tests/helper.ts': slop(600),
    'packages/x/__tests__/h.ts': code(600),
    'src/hot.ts': slop(3),
  };
  const a = await audit(committed(files));
  const long = starting(a.lines, 'gap: file-too-long:');
  expect(long, a.out).toHaveLength(1);
  expect(long[0]).toContain('src/big.ts has 600 lines');
  const hot = starting(a.lines, 'gap: slop-hot-spot:');
  expect(hot, a.out).toHaveLength(1);
  expect(hot[0]).toContain('src/hot.ts has 3 slop pattern hits');
});

/** A repository `accord skills sync` has written and committed, so the rendered copies sit in the tracked tree. */
async function synced(): Promise<string> {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  writeFiles(repo, { 'accord/config.yml': CONFIG, 'accord/product/conventions.md': '# Conventions\n\n<!-- One rule per line. -->\n' });
  const r = await run(['skills', 'sync'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  commitAll(repo);
  return repo;
}
const REGISTER = '.claude/accord-panel/plugin/hooks/register.js';

it('risk:regression an exact rendered copy is left out of the scan, and the same copy edited by hand is counted (12-ac-11)', async () => {
  const repo = await synced();
  const clean = await audit(repo);
  expect(clean.out).not.toContain(REGISTER);

  const copy = readFileSync(join(repo, REGISTER), 'utf8');
  writeFileSync(join(repo, REGISTER), copy.replace(/\n$/, '') + '\n' + code(600));
  commitAll(repo);
  const edited = await audit(repo);
  const gaps = starting(edited.lines, 'gap: file-too-long:');
  expect(gaps.filter((g) => g.includes(REGISTER)), edited.out).toHaveLength(1);
});

it('risk:regression seven files with one to seven slop hits give five slop-hot-spot gaps, most hits first, and a fact naming two more (12-ac-11, D-14)', async () => {
  const files: Record<string, string> = {};
  for (let k = 1; k <= 7; k++) files[`src/h${k}.ts`] = slop(k);
  const a = await audit(committed(files));
  const gaps = starting(a.lines, 'gap: slop-hot-spot:');
  expect(gaps, a.out).toHaveLength(5);
  expect(gaps.map((g) => /src\/h(\d)\.ts/.exec(g)?.[1])).toEqual(['7', '6', '5', '4', '3']);
  expect(gaps[0]).toContain('src/h7.ts has 7 slop pattern hits (any-type)');
  for (const g of gaps) expect(g).toContain('/accord queue <idea>');
  expect(factOf(a, 'slop-hot-spots')).toMatch(/^fact: slop-hot-spots: 28 slop pattern hits in 7 of \d+ files read; the 5 with the most are listed below, 2 more not listed$/);
});

it('risk:regression a line too long to scan whole is counted in the fact and is never a hot spot (12-ac-11, D-14)', async () => {
  const a = await audit(committed({ 'src/wide.ts': `export const wide = '${'a'.repeat(1500)}';\n` }));
  expect(starting(a.lines, 'gap: slop-hot-spot:'), a.out).toEqual([]);
  expect(factOf(a, 'slop-hot-spots')).toMatch(/^fact: slop-hot-spots: 0 slop pattern hits in 0 of \d+ files read; 1 lines too long to scan whole$/);
});

it('risk:resource a spent time box stops the scan, says where, and the facts do not claim a clean tree (12-ac-11, D-14)', async () => {
  vi.mocked(limit.slopScanBudgetMs).mockReturnValue(0);
  const a = await audit(committed({ 'src/big.ts': code(600), 'src/hot.ts': slop(3) }));
  expect(starting(a.lines, 'fact: slop-scan:')).toEqual(['fact: slop-scan: slop scan cut at 0 files']);
  expect(starting(a.lines, 'gap: slop-hot-spot:'), a.out).toEqual([]);
  expect(starting(a.lines, 'gap: file-too-long:'), a.out).toEqual([]);
  expect(factOf(a, 'long-files')).toMatch(/covers only the files read before the cut$/);
  expect(factOf(a, 'slop-hot-spots')).toMatch(/covers only the files read before the cut$/);
});

/** Whether this host can create a symbolic link. */
function canLink(): boolean {
  const dir = mkdtempSync(join(tmpdir(), 'accord-link-'));
  try {
    writeFileSync(join(dir, 'a'), 'x');
    symlinkSync(join(dir, 'a'), join(dir, 'b'));
    return true;
  } catch {
    return false;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

it.skipIf(!canLink())('risk:security a tracked link to a file outside the repository is not read, listed or followed (12-ac-11, D-14)', async () => {
  const outside = mkdtempSync(join(tmpdir(), 'accord-outside-'));
  try {
    writeFileSync(join(outside, 'secret.ts'), slop(600));
    const repo = makeEmptyRepo();
    dirs.push(repo);
    writeFiles(repo, { 'accord/config.yml': CONFIG, 'src/small.ts': code(10) });
    mkdirSync(join(repo, 'src'), { recursive: true });
    symlinkSync(join(outside, 'secret.ts'), join(repo, 'src/link.ts'));
    commitAll(repo);
    const a = await audit(repo);
    expect(a.out).not.toContain('src/link.ts');
    expect(starting(a.lines, 'gap: file-too-long:'), a.out).toEqual([]);
    expect(starting(a.lines, 'gap: slop-hot-spot:'), a.out).toEqual([]);
    expect(factOf(a, 'slop-hot-spots')).toMatch(/; 1 files skipped: links, binary, over 1 MiB or missing$/);
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
});

it('risk:security a tracked binary file, a file over 1 MiB and a path gone from the working tree are not read, and each is counted as skipped (12-ac-11, D-14)', async () => {
  const binary = Buffer.concat([Buffer.from([0]), Buffer.from(slop(600))]).toString('latin1');
  const huge = slop(40_000);
  expect(huge.length).toBeGreaterThan(1024 * 1024);
  const repo = committed({ 'src/small.ts': code(10), 'src/bin.ts': binary, 'src/huge.ts': huge, 'src/gone.ts': slop(600) });
  unlinkSync(join(repo, 'src/gone.ts'));
  const a = await audit(repo);
  for (const name of ['bin.ts', 'huge.ts', 'gone.ts']) expect(a.out).not.toContain(`src/${name}`);
  expect(starting(a.lines, 'gap: file-too-long:'), a.out).toEqual([]);
  expect(starting(a.lines, 'gap: slop-hot-spot:'), a.out).toEqual([]);
  expect(factOf(a, 'slop-hot-spots')).toMatch(/; 3 files skipped: links, binary, over 1 MiB or missing$/);
});

it('risk:security a file name holding a bidi override is printed escaped (12-ac-11, D-14)', async () => {
  const name = 'src/‮long.ts';
  const a = await audit(committed({ [name]: code(600) }));
  const gaps = starting(a.lines, 'gap: file-too-long:');
  expect(gaps, a.out).toHaveLength(1);
  expect(gaps[0]).toContain('src/<U+202E>long.ts has 600 lines');
  expect(a.out).not.toContain('‮');
});

/** The git argument lists one in-process `accord audit` starts on `repo`. */
async function spawns(repo: string): Promise<string[][]> {
  spawnLog.calls = [];
  spawnLog.on = true;
  try {
    const r = await run(['audit'], repo);
    expect(r.code, r.out + r.err).toBe(0);
    return spawnLog.calls.map((c) => [...c]);
  } finally {
    spawnLog.on = false;
  }
}
const verb = (argv: string[]): string => argv.find((a, i) => !a.startsWith('-') && argv[i - 1] !== '-c') ?? '?';

/** `count` tracked source files of 30 lines, one of them with slop. */
const tree = (count: number): Record<string, string> => Object.fromEntries(Array.from({ length: count }, (_, i) => [`src/f${i}.ts`, i === 0 ? slop(30) : code(30)]));

it('risk:resource accord audit starts as many git processes for forty tracked source files as for two (12-ac-11, D-14, D-21)', async () => {
  const few = await spawns(committed(tree(2)));
  const many = await spawns(committed(tree(40)));
  const histogram = (all: string[][]): string => [...new Set(all.map(verb))].sort().map((v) => `${v}=${all.filter((a) => verb(a) === v).length}`).join(' ');
  expect(many.length, `${many.length} git processes with 40 files (${histogram(many)}), ${few.length} with 2 (${histogram(few)})`).toBe(few.length);
});
