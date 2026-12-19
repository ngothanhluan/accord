// A bare-number mark on a done ticket is read as the owner's answer (RVT-07): the ledger of a done ticket is not edited, so an old ` → 42` line counts as queued
// when ticket 42 exists on the default branch, and `accord audit` lists no undecided item for it. A bare number that names no ticket stays listed.
import { afterEach, expect, it } from 'vitest';
import { DEFERRED_MARK_FROM } from '@accord-dev/accord-core';
import { CONFIG, done, laneTicket, P } from '../../../test/helpers/lane.js';
import type { Files } from '../../../test/helpers/lane.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const LEDGER_TASKS = '## Tasks\n- task 1 done abc1234\n- task 2 done abc1234\n\n';
const ledgerOf = (id: string): string => `accord/tickets/${id}/ledger.md`;

/** The ledger's deferred section: one Must item that ends with `mark`. */
const itemWith = (mark: string): string => `## Deferred\n- review 1.1: the lock is not released on a crash (Must) ${mark}\n`;

/** A finished lane M ticket claimed at the cut-off, its ledger holding `ledger`. */
function doneM(files: Files, id: string, ledger: string): void {
  done(files, id, { frontmatter: [`ruleset: "${DEFERRED_MARK_FROM}"`, 'verified_commit: "abcdef1234567"'] });
  files[ledgerOf(id)] = LEDGER_TASKS + ledger;
}

/** A sandbox on branch main holding `files` beside the config, in one commit. */
function sandbox(files: Files): string {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  gitRun(repo, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  gitRun(repo, 'config', 'user.email', 'a@x.io');
  gitRun(repo, 'config', 'user.name', 'a');
  writeFiles(repo, { 'accord/config.yml': CONFIG, 'accord/product/conventions.md': '# Conventions\n\n<!-- One rule per line. -->\n', ...files });
  commitMsg(repo, 'add tickets', new Date(Date.now() - 3 * 24 * 3600 * 1000));
  return repo;
}

const audit = async (repo: string): Promise<{ lines: string[]; out: string; code: number }> => {
  const r = await run(['audit'], repo);
  return { lines: r.out.split('\n').filter((l) => l !== ''), out: r.out + r.err, code: r.code };
};
const undecided = (lines: string[]): string[] => lines.filter((l) => l.startsWith('gap: deferred-undecided:'));

it('risk:regression a done ticket whose item ends in a bare number that names a ticket has no undecided gap (RVT-07)', async () => {
  const files: Files = {};
  doneM(files, 'D-1', itemWith('→ 42'));
  files[P('42')] = laneTicket('42');
  const r = await audit(sandbox(files));
  expect(r.code, r.out).toBe(0);
  expect(undecided(r.lines), r.out).toEqual([]);
});

it('risk:regression a done ticket whose item ends in a bare number that names no ticket keeps its undecided gap (RVT-07)', async () => {
  const files: Files = {};
  doneM(files, 'D-1', itemWith('→ 43'));
  files[P('42')] = laneTicket('42');
  const r = await audit(sandbox(files));
  expect(r.code, r.out).toBe(0);
  const gaps = undecided(r.lines);
  expect(gaps, r.out).toHaveLength(1);
  expect(gaps[0], r.out).toContain('D-1 has an undecided Must item: review 1.1: the lock is not released on a crash (Must) → 43');
});
