// A slice whose records hold two different starts reads as a slice with no recorded start, so accord finds the start another way and nothing said why. `accord lint` now names the slice, every line and the step, and exits 0.
import { afterEach, expect, it } from 'vitest';
import { CONFIG, building } from '../../../test/helpers/lane.js';
import { cleanup, commitAll, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const CLAIM = 'accord/tickets/ST-9/slices/claim.md';
const THIRD = 'accord/tickets/ST-9/slices/3.md';
const FIRST_START = `- slice 2 start ${'a'.repeat(40)} tools`;
const SECOND_START = `- slice 2 start ${'b'.repeat(40)} tools`;

it('risk:regression accord lint names a slice with two different recorded starts, both lines and the step, and exits 0', async () => {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  const files: Record<string, string> = { 'accord/config.yml': CONFIG };
  building(files, 'ST-9');
  files[CLAIM] = `## Slices\n${FIRST_START}\n`;
  files[THIRD] = `## Slices\n${SECOND_START}\n`;
  writeFiles(repo, files);
  commitAll(repo);

  const r = await run(['lint'], repo);
  const named = r.out.split('\n').filter((l) => l.includes('lint.slice-start-conflict'));
  expect(named, r.out + r.err).toHaveLength(1);
  expect(named[0]).toContain('warning lint.slice-start-conflict');
  for (const part of ['slice 2 of tools', `${CLAIM}:2`, `${THIRD}:2`, FIRST_START, SECOND_START, 'keep the line with the commit the slice was cut from (after a rebase, the commit its branch holds) and delete the others']) {
    expect(named[0]).toContain(part);
  }
  expect(r.code, r.out + r.err).toBe(0);
}, 120_000);
