// The code-quality group of `accord audit`: tracked files over the line bound and tracked files with slop hits, the worst five of each with a draft-ticket fix, inside a time box.
import { afterEach, expect, it } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { cleanup, commitAll, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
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

async function audit(repo: string): Promise<{ lines: string[]; out: string }> {
  const r = await run(['audit'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  return { lines: r.out.split('\n').filter((l) => l !== ''), out: r.out + r.err };
}
const starting = (lines: string[], prefix: string): string[] => lines.filter((l) => l.startsWith(prefix));

it('risk:regression a tracked file over the line bound is an audit gap with a draft-ticket fix, and a raised bound removes it (12-ac-11, D-14)', async () => {
  const files = { 'src/big.ts': code(600), 'src/small.ts': code(10) };
  const a = await audit(committed(files));
  expect(starting(a.lines, 'fact: long-files:'), a.out).toHaveLength(1);
  expect(a.lines.find((l) => l.startsWith('fact: long-files:')), a.out).toMatch(/^fact: long-files: 1 of \d+ files read are over 500 lines; the 1 longest are listed below$/);
  const gaps = starting(a.lines, 'gap: file-too-long:');
  expect(gaps, a.out).toHaveLength(1);
  expect(gaps[0]).toContain('src/big.ts has 600 lines, over slop.max_file_lines (500)');
  expect(gaps[0]).toContain('/accord queue <idea>');

  const raised = await audit(committed(files, CONFIG + 'slop:\n  max_file_lines: "700"\n'));
  expect(starting(raised.lines, 'gap: file-too-long:'), raised.out).toEqual([]);
  expect(raised.lines.find((l) => l.startsWith('fact: long-files:')), raised.out).toMatch(/^fact: long-files: none of \d+ files read is over 700 lines$/);
});

it('risk:regression a tracked tree with no file over the bound prints the none fact and no file-too-long gap (12-ac-11, D-14)', async () => {
  const a = await audit(committed({ 'src/small.ts': code(10) }));
  expect(a.lines.find((l) => l.startsWith('fact: long-files:')), a.out).toMatch(/^fact: long-files: none of \d+ files read is over 500 lines$/);
  expect(starting(a.lines, 'gap: file-too-long:'), a.out).toEqual([]);
});
