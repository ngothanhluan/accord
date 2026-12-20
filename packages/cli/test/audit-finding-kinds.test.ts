// The finding kinds of finished tickets counted by `accord audit` (12-ac-10, D-13, D-19, D-20): a kind that two done tickets, claimed from the cut-off, both recorded is one gap whose fix queues a draft ticket for a
// conventions line and the check that enforces it. It reads the review records of the default ref and calls no model.
import { afterEach, expect, it, vi } from 'vitest';
import { FINDING_KIND_FROM } from '@accord-dev/accord-core';
import { CONFIG, done, laneTicket, P } from '../../../test/helpers/lane.js';
import type { Files } from '../../../test/helpers/lane.js';
import { v2Review } from '../../../test/helpers/review-v2.js';
import { spawnLog } from './helpers/git-spawns.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

vi.mock('node:child_process', async (orig) => (await import('./helpers/git-spawns.js')).wrapChildProcess(await orig<typeof import('node:child_process')>()));

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
  spawnLog.on = false;
  spawnLog.after = undefined;
  spawnLog.fail = undefined;
  spawnLog.calls = [];
});

const DROP = 'dropped by judge: src/a.ts:1 "the caller trims it"';
const finding = (severity: 'Must' | 'Should' | 'Nice', n: number, kind: string, state = 'open'): string => `${severity} ${n}: a query is built from a string — src/db/x.ts:3 — ${state} — rests on: ac-1 — kind: ${kind}`;
const RISK_FINDING = 'Must 1: the export overwrites the old file — src/a.ts:1 — open — rests on: ac-1 — risk: data-loss — kind: quality:data-loss';

/** A finished lane M ticket claimed under `ruleset`, its review record holding one round of `lines`. */
function doneWith(files: Files, id: string, ruleset: string, lines: string[]): void {
  done(files, id, { frontmatter: [`ruleset: "${ruleset}"`, 'verified_commit: "abcdef1234567"'] });
  files[`accord/tickets/${id}/review.md`] = v2Review([[{ lines }]], 'verdict: converged\n');
}

/** A sandbox on branch main holding `files` beside the config, in one commit. */
function sandbox(files: Files): string {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  gitRun(repo, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  gitRun(repo, 'config', 'user.email', 'a@x.io');
  gitRun(repo, 'config', 'user.name', 'a');
  writeFiles(repo, { 'accord/config.yml': CONFIG, 'accord/product/conventions.md': '# Conventions\n\n<!-- One rule per line. -->\n', [P('ST-9')]: laneTicket('ST-9'), ...files });
  commitMsg(repo, 'add tickets', new Date(Date.now() - 3 * 24 * 3600 * 1000));
  return repo;
}

const audit = async (repo: string): Promise<{ lines: string[]; out: string; code: number }> => {
  const r = await run(['audit'], repo);
  return { lines: r.out.split('\n').filter((l) => l !== ''), out: r.out + r.err, code: r.code };
};
const repeated = (lines: string[]): string[] => lines.filter((l) => l.startsWith('gap: finding-kind-repeated:'));

it('risk:regression a kind that two done tickets claimed from the cut-off both recorded is one finding-kind-repeated gap with the draft-ticket fix (12-ac-10, D-13)', async () => {
  const files: Files = {};
  doneWith(files, 'D-1', FINDING_KIND_FROM, [finding('Must', 1, 'quality:bypass')]);
  doneWith(files, 'D-2', FINDING_KIND_FROM, [finding('Must', 1, 'quality:bypass')]);
  const r = await audit(sandbox(files));
  expect(r.code, r.out).toBe(0);
  const gaps = repeated(r.lines);
  expect(gaps, r.out).toHaveLength(1);
  for (const part of ['quality:bypass was reported in 2 done tickets: D-1, D-2', '/accord queue <idea>', 'conventions.md line for quality:bypass and the check that enforces it']) expect(gaps[0], r.out).toContain(part);
});

/** D-1 and D-2 claimed at the cut-off hold quality:bypass; D-1 also holds quality:ordering (seen in no other counted ticket) and a quality:fail-open that D-2 holds only as a judge drop; D-3 claimed at 0.29.1 holds quality:ordering. */
function mixedRepo(): string {
  const files: Files = {};
  doneWith(files, 'D-1', FINDING_KIND_FROM, [finding('Must', 1, 'quality:bypass'), finding('Should', 2, 'quality:ordering'), finding('Should', 3, 'quality:fail-open'), finding('Should', 4, 'other')]);
  doneWith(files, 'D-2', FINDING_KIND_FROM, [finding('Must', 1, 'quality:bypass'), finding('Should', 2, 'quality:fail-open', DROP), finding('Must', 3, 'other')]);
  doneWith(files, 'D-3', '0.29.1', [finding('Must', 1, 'quality:ordering'), finding('Should', 2, 'other')]);
  return sandbox(files);
}

it('risk:regression only the kind that repeats across counted tickets is a gap: not a kind in one ticket, a judge drop, or a ticket claimed before the cut-off (12-ac-10, D-13)', async () => {
  const r = await audit(mixedRepo());
  expect(r.code, r.out).toBe(0);
  const gaps = repeated(r.lines);
  expect(gaps, r.out).toHaveLength(1);
  expect(gaps[0], r.out).toContain('quality:bypass was reported in 2 done tickets: D-1, D-2');
  expect(gaps.join('\n')).not.toContain('quality:ordering');
  expect(gaps.join('\n')).not.toContain('quality:fail-open');
  expect(r.lines, r.out).toContain(`fact: finding-kinds: of 3 done tickets with a version 2 review record holding a Must or Should finding, 2 counted, 1 claimed before finding kinds were recorded (${FINDING_KIND_FROM}), 0 skipped because their claim release cannot be read`);
});

it('risk:regression the other-kind fact shows a list that fell behind: it counts the other findings of the counted tickets only, judge drops left out (D-19)', async () => {
  const r = await audit(mixedRepo());
  expect(r.code, r.out).toBe(0);
  // D-1 holds four findings and D-2 two that were not dropped (D-3 is not counted): two of the six are kind other
  expect(r.lines, r.out).toContain('fact: finding-kind-other: 2 of 6 counted Must and Should findings are kind other');
});

it('risk:regression a ticket whose claim release cannot be read is named in the fact and never counted (D-13)', async () => {
  const files: Files = {};
  doneWith(files, 'D-1', FINDING_KIND_FROM, [finding('Must', 1, 'quality:bypass')]);
  doneWith(files, 'D-2', FINDING_KIND_FROM, [finding('Must', 1, 'quality:bypass')]);
  doneWith(files, 'D-5', FINDING_KIND_FROM, [finding('Must', 1, 'quality:bypass')]);
  files[P('D-5')] = files[P('D-5')].replace(/^ruleset: .*\n/m, '');
  const r = await audit(sandbox(files));
  expect(r.code, r.out).toBe(0);
  expect(r.lines, r.out).toContain(`fact: finding-kinds: of 3 done tickets with a version 2 review record holding a Must or Should finding, 2 counted, 0 claimed before finding kinds were recorded (${FINDING_KIND_FROM}), 1 skipped because their claim release cannot be read: D-5`);
  expect(repeated(r.lines)[0], r.out).toContain('quality:bypass was reported in 2 done tickets: D-1, D-2');
});

it('risk:regression a Must marked risk: data-loss with kind quality:data-loss in two counted tickets is one gap for quality:data-loss, the risk mark never read as the kind (D-20)', async () => {
  const files: Files = {};
  doneWith(files, 'D-1', FINDING_KIND_FROM, [RISK_FINDING]);
  doneWith(files, 'D-2', FINDING_KIND_FROM, [RISK_FINDING]);
  const r = await audit(sandbox(files));
  expect(r.code, r.out).toBe(0);
  const gaps = repeated(r.lines);
  expect(gaps, r.out).toHaveLength(1);
  expect(gaps[0], r.out).toContain('quality:data-loss was reported in 2 done tickets: D-1, D-2');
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

/** `count` finished tickets D-1..D-<count>, each claimed at the cut-off and holding a review record with a Must of kind quality:bypass. */
function reviewedRepo(count: number): string {
  const files: Files = {};
  for (let i = 1; i <= count; i++) doneWith(files, `D-${i}`, FINDING_KIND_FROM, [finding('Must', 1, 'quality:bypass')]);
  return sandbox(files);
}

it('risk:resource accord audit starts as many git processes for twelve done tickets with a review record as for two (D-13)', async () => {
  const few = await spawns(reviewedRepo(2));
  const many = await spawns(reviewedRepo(12));
  expect(many.length, `${many.length} git processes with 12 tickets, ${few.length} with 2`).toBe(few.length);
}, 120_000);

it('risk:regression two done tickets that both record a lens: kind no lens file names give no repeated-kind gap, and the audit says it left that kind out (RVT-04)', async () => {
  const files: Files = {};
  doneWith(files, 'D-1', FINDING_KIND_FROM, [finding('Must', 1, 'lens:invented')]);
  doneWith(files, 'D-2', FINDING_KIND_FROM, [finding('Must', 1, 'lens:invented')]);
  const r = await audit(sandbox(files));
  expect(r.code, r.out).toBe(0);
  expect(repeated(r.lines), r.out).toEqual([]);
  const skipped = r.lines.filter((l) => l.startsWith('fact: finding-kinds-skipped:'));
  expect(skipped, r.out).toHaveLength(1);
  expect(skipped[0], r.out).toContain('lens:invented (2 tickets)');
});

it('risk:regression two done tickets that both record lens:db are one gap when accord/lenses/db.md is on the default branch, and nothing is left out (RVT-04)', async () => {
  const files: Files = { 'accord/lenses/db.md': '# Lens db\n\nLook at every query.\n' };
  doneWith(files, 'D-1', FINDING_KIND_FROM, [finding('Must', 1, 'lens:db')]);
  doneWith(files, 'D-2', FINDING_KIND_FROM, [finding('Must', 1, 'lens:db')]);
  const r = await audit(sandbox(files));
  expect(r.code, r.out).toBe(0);
  const gaps = repeated(r.lines);
  expect(gaps, r.out).toHaveLength(1);
  expect(gaps[0], r.out).toContain('lens:db was reported in 2 done tickets: D-1, D-2');
  expect(r.lines.filter((l) => l.startsWith('fact: finding-kinds-skipped:')), r.out).toEqual([]);
});

it('risk:regression lens names are compared exactly: lens:db is not counted for accord/lenses/db2.md (RVT-04)', async () => {
  const files: Files = { 'accord/lenses/db2.md': '# Lens db2\n' };
  doneWith(files, 'D-1', FINDING_KIND_FROM, [finding('Must', 1, 'lens:db')]);
  doneWith(files, 'D-2', FINDING_KIND_FROM, [finding('Must', 1, 'lens:db')]);
  const r = await audit(sandbox(files));
  expect(r.code, r.out).toBe(0);
  expect(repeated(r.lines), r.out).toEqual([]);
  expect(r.lines.filter((l) => l.startsWith('fact: finding-kinds-skipped:')).join('\n'), r.out).toContain('lens:db (2 tickets)');
});

const SLOP_FILE_TEXT = '# Slop patterns\n\n## Patterns\n\n- team-only: line /x/ — a line only this team flags\n';

it('risk:regression a slop: kind counts for a shipped id, a structural kind and an id of the team slop file, and a made-up one is left out and named (RVT-04)', async () => {
  const kinds = ['slop:empty-catch', 'slop:file-growth', 'slop:team-only', 'slop:made-up'];
  const files: Files = { 'accord/product/slop.md': SLOP_FILE_TEXT };
  doneWith(files, 'D-1', FINDING_KIND_FROM, kinds.map((k, i) => finding('Must', i + 1, k)));
  doneWith(files, 'D-2', FINDING_KIND_FROM, kinds.map((k, i) => finding('Must', i + 1, k)));
  const r = await audit(sandbox(files));
  expect(r.code, r.out).toBe(0);
  const gaps = repeated(r.lines);
  expect(gaps, r.out).toHaveLength(3);
  for (const kind of kinds.slice(0, 3)) expect(gaps.filter((g) => g.includes(`${kind} was reported in 2 done tickets: D-1, D-2`)), r.out).toHaveLength(1);
  expect(gaps.join('\n')).not.toContain('slop:made-up');
  const skipped = r.lines.filter((l) => l.startsWith('fact: finding-kinds-skipped:'));
  expect(skipped, r.out).toEqual(['fact: finding-kinds-skipped: 1 recorded kinds name no lens file and no slop pattern, so they are not counted: slop:made-up (2 tickets)']);
});

it('risk:regression a team slop id is not counted when the default branch holds no accord/product/slop.md (RVT-04)', async () => {
  const files: Files = {};
  doneWith(files, 'D-1', FINDING_KIND_FROM, [finding('Must', 1, 'slop:team-only')]);
  doneWith(files, 'D-2', FINDING_KIND_FROM, [finding('Must', 1, 'slop:team-only')]);
  const r = await audit(sandbox(files));
  expect(r.code, r.out).toBe(0);
  expect(repeated(r.lines), r.out).toEqual([]);
  expect(r.lines.filter((l) => l.startsWith('fact: finding-kinds-skipped:')).join('\n'), r.out).toContain('slop:team-only (2 tickets)');
});

/** `count` finished tickets each holding a Must of kind lens:db and one of kind slop:team-only, with the lens file and the slop file on main. */
function familyRepo(count: number): string {
  const files: Files = { 'accord/lenses/db.md': '# Lens db\n', 'accord/product/slop.md': SLOP_FILE_TEXT };
  for (let i = 1; i <= count; i++) doneWith(files, `D-${i}`, FINDING_KIND_FROM, [finding('Must', 1, 'lens:db'), finding('Must', 2, 'slop:team-only')]);
  return sandbox(files);
}

it('risk:resource accord audit starts as many git processes for twelve done tickets recording lens: and slop: kinds as for two (RVT-04)', async () => {
  const few = await spawns(familyRepo(2));
  const many = await spawns(familyRepo(12));
  expect(many.length, `${many.length} git processes with 12 tickets, ${few.length} with 2`).toBe(few.length);
}, 120_000);
