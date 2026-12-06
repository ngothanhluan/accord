// The finding kinds of finished tickets counted by `accord audit` (12-ac-10, D-13, D-19, D-20): a kind that two done tickets, claimed from the cut-off, both recorded is one gap whose fix queues a draft ticket for a
// conventions line and the check that enforces it. It reads the review records of the default ref and calls no model.
import { afterEach, expect, it } from 'vitest';
import { FINDING_KIND_FROM } from '@accord-dev/accord-core';
import { CONFIG, done, laneTicket, P } from '../../../test/helpers/lane.js';
import type { Files } from '../../../test/helpers/lane.js';
import { v2Review } from '../../../test/helpers/review-v2.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const finding = (severity: 'Must' | 'Should' | 'Nice', n: number, kind: string, state = 'open'): string => `${severity} ${n}: a query is built from a string — src/db/x.ts:3 — ${state} — rests on: ac-1 — kind: ${kind}`;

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
