// A place in another repository (`<name>:<path>:<line>`) is checked in that repository's clone with the rules a place here is checked by, or said to be not checked when the clone is not on this machine.
// Real git in two sibling clones (helpers/repos.ts): `svc` is the main checkout, `tools` the sibling its config declares.
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { RUNNING } from '../../../test/helpers/lane.js';
import { claimedUnder, commitAll, run, writeFiles } from './helpers/repo.js';
import { reposCopy, useRepoSandboxes, type Repos } from './helpers/repos.js';

useRepoSandboxes();

const PLAN = 'accord/tickets/ST-9/plan-review.md';
const FINDING = ['Round record: 1', '', '## Round 1 (whole)', '', '1. Should — the impact list misses the export caller — open', '   rests on: ac-1', ''].join('\n');

/** ST-9 claimed on main of the svc clone with an open plan finding, and `src/a.ts` of `lines` lines committed in the tools clone. */
function sandbox(lines: number): Repos {
  const r = reposCopy();
  claimedUnder(r.svc, RUNNING, 'ST-9');
  writeFiles(r.svc, { [PLAN]: FINDING });
  writeFiles(r.tools, { 'src/a.ts': Array.from({ length: lines }, (_, i) => `export const a${i} = ${i};\n`).join('') });
  commitAll(r.tools);
  return r;
}

const mark = (r: Repos, place: string) => run(['record', 'mark', 'ST-9', '1.1', 'does-not-hold', place, '--plan'], r.svc);
const count = (text: string, part: string): number => text.split(part).length - 1;

it('risk:regression a does-not-hold answer naming a line of a file in the sibling clone is written, and the sibling is not said to be unchecked', async () => {
  const r = sandbox(5);
  const done = await mark(r, 'tools:src/a.ts:3');
  expect(done, done.out + done.err).toMatchObject({ code: 0 });
  expect(readFileSync(join(r.svc, PLAN), 'utf8')).toContain('tools:src/a.ts:3');
  expect(done.out).not.toContain('not checked');
}, 120_000);

it('risk:regression a does-not-hold answer naming a line past the end of the file in the sibling clone is refused and nothing is written', async () => {
  const r = sandbox(2);
  const before = readFileSync(join(r.svc, PLAN), 'utf8');
  const refused = await mark(r, 'tools:src/a.ts:3');
  expect(refused.code, refused.out + refused.err).toBe(1);
  expect(refused.out).toMatch(/^refused: .*tools:src\/a\.ts:3.*does not exist/);
  expect(readFileSync(join(r.svc, PLAN), 'utf8')).toBe(before);
}, 120_000);

it('risk:regression a does-not-hold answer naming a declared sibling with no clone on this machine is written and says once that the sibling was not checked', async () => {
  const r = sandbox(5);
  rmSync(r.tools, { recursive: true, force: true, maxRetries: 5 });
  const done = await mark(r, 'tools:src/a.ts:3');
  expect(done, done.out + done.err).toMatchObject({ code: 0 });
  expect(readFileSync(join(r.svc, PLAN), 'utf8')).toContain('tools:src/a.ts:3');
  expect(count(done.out, 'tools: not checked (no clone)')).toBe(1);
}, 120_000);

it('risk:regression a does-not-hold answer naming a repository the config does not declare is refused as a place that does not exist', async () => {
  const r = sandbox(5);
  const before = readFileSync(join(r.svc, PLAN), 'utf8');
  const refused = await mark(r, 'nope:src/a.ts:3');
  expect(refused.code, refused.out + refused.err).toBe(1);
  expect(refused.out).toMatch(/^refused: .*nope:src\/a\.ts:3.*does not exist/);
  expect(readFileSync(join(r.svc, PLAN), 'utf8')).toBe(before);
}, 120_000);

it('risk:security a does-not-hold answer whose sibling path leaves the clone is not read as a place in it', async () => {
  const r = sandbox(5);
  writeFiles(r.svc, { 'secret.txt': 'a\nb\nc\n' });
  const before = readFileSync(join(r.svc, PLAN), 'utf8');
  const refused = await mark(r, 'tools:../svc/secret.txt:2');
  expect(refused.code, refused.out + refused.err).toBe(1);
  expect(readFileSync(join(r.svc, PLAN), 'utf8')).toBe(before);
}, 120_000);
