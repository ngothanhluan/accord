// Real git for the slice-start matrix: a bare origin that plays the forge, a developer clone with two stacked slices of one ticket, and the ways a pull request ends (merge commit, squash, rebase,
// fast-forward), with the branch kept or deleted. Every folder is a temporary one, identity is a fixture and signing is off.
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recordSlicePr, recordSliceStart } from '@accord-dev/accord-core';
import { CONFIG, laneTicket } from '../../../../test/helpers/lane.js';
import { cleanup, commitMsg, gitRun, mergeMsg, writeFiles } from './repo.js';

const IDENTITY = [
  ['user.email', 'fixture@example.invalid'],
  ['user.name', 'fixture'],
  ['commit.gpgsign', 'false'],
  ['maintenance.auto', 'false'],
  ['gc.auto', '0'],
];

const made: string[] = [];

/** Remove every folder this module made; call it from an afterEach. */
export function cleanSlices(): void {
  for (const d of made.splice(0)) cleanup(d);
}

function folder(prefix: string): string {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), prefix)));
  made.push(dir);
  return dir;
}

function identify(dir: string): void {
  for (const [k, v] of IDENTITY) gitRun(dir, 'config', k, v);
}

export type MergeStyle = 'merge' | 'squash' | 'rebase' | 'ff';

/** A temporary clone of the bare `origin` on its main branch: where the forge performs a merge. */
function forgeClone(origin: string): string {
  const parent = folder('accord-sm-forge-');
  gitRun(parent, 'clone', '-q', origin, 'forge');
  const dir = join(parent, 'forge');
  identify(dir);
  return dir;
}

/** Add one commit to main of `origin` (a teammate's merge of something unrelated); returns its sha. */
export function advanceMain(origin: string, files: Record<string, string>, message = 'main moves on'): string {
  const forge = forgeClone(origin);
  writeFiles(forge, files);
  const sha = commitMsg(forge, message);
  gitRun(forge, 'push', '-q', 'origin', 'main');
  return sha;
}

/**
 * Merge `branch` of `origin` into its main the way a forge button does and return main's new tip. `merge` makes a merge commit, `squash` one new commit holding the whole change, `rebase` replays the branch's
 * commits on main's tip (new shas when main moved on), `ff` moves main to the branch's tip.
 */
export function mergeStyle(origin: string, branch: string, style: MergeStyle): string {
  const forge = forgeClone(origin);
  const ref = `origin/${branch}`;
  if (style === 'merge') mergeMsg(forge, ref, `Merge pull request from ${branch}`);
  else if (style === 'squash') {
    gitRun(forge, 'merge', '--squash', ref);
    commitMsg(forge, `${branch} (squashed)`);
  } else if (style === 'rebase') {
    gitRun(forge, 'checkout', '-q', '-b', 'replay', ref);
    gitRun(forge, 'rebase', '-q', 'main');
    gitRun(forge, 'checkout', '-q', 'main');
    gitRun(forge, 'merge', '-q', '--ff-only', 'replay');
  } else gitRun(forge, 'merge', '-q', '--ff-only', ref);
  gitRun(forge, 'push', '-q', 'origin', 'main');
  return gitRun(forge, 'rev-parse', 'HEAD').trim();
}

/** Delete `branch` on `origin` and, when `clone` is given, its local copy and the remote-tracking one there. */
export function deleteBranch(origin: string, branch: string, clone?: string): void {
  gitRun(origin, 'branch', '-D', branch);
  if (clone === undefined) return;
  try {
    gitRun(clone, 'branch', '-D', branch);
  } catch {
    // no local copy
  }
  try {
    gitRun(clone, 'update-ref', '-d', `refs/remotes/origin/${branch}`);
  } catch {
    // no remote-tracking copy
  }
}

/** The ref GitHub keeps for pull request `n` of the bare `origin`: `refs/pull/<n>/head` at `sha`. */
export function pullRef(origin: string, n: number, sha: string): void {
  gitRun(origin, 'update-ref', `refs/pull/${n}/head`, sha);
}

/** A new clone of `origin` with `branch` checked out (tracking origin's copy): no local slice branch, no local index, no cached pull request head. */
export function freshClone(origin: string, branch = 'main'): string {
  const parent = folder('accord-sm-fresh-');
  gitRun(parent, 'clone', '-q', origin, 'fresh');
  const dir = join(parent, 'fresh');
  identify(dir);
  if (branch !== 'main') gitRun(dir, 'checkout', '-q', '-B', branch, `origin/${branch}`);
  return dir;
}

/** A bare repository with no commits, main as its branch. */
export function bareOrigin(): string {
  const dir = folder('accord-sm-origin-');
  gitRun(dir, 'init', '--bare', '-q', '-b', 'main');
  gitRun(dir, 'config', 'gc.auto', '0');
  return dir;
}

const task = (n: number, file: string, ac: number): string =>
  [`## Task ${n}: Step ${n}`, `covers: @ac-${ac}`, `files: ${file}`, `verify: ${ac === 1 ? 'export#writes-csv' : 'export#escapes-commas'} (@ac-${ac})`, 'after: none', `Change ${file}.`, ''].join('\n');
const SLICES = ['## Slice 1: Export', 'tasks: 1', 'covers: @ac-1', '', '## Slice 2: Escape', 'tasks: 2', 'covers: @ac-2', ''].join('\n');
export const PLAN = ['---', 'baseline: abc1234', '---', '', '# Plan', '', task(1, 'src/a.ts', 1), task(2, 'src/b.ts', 2), SLICES].join('\n');

export const LEDGER = 'accord/tickets/ST-9/ledger.md';
export const CLAIM = 't/ST-9';
export const SLICE_2 = 'slice/ST-9/2';

export interface TwoSlices {
  origin: string;
  /** The developer's clone, on slice 2's branch. */
  dev: string;
  /** Main as the first commit left it, where slice 1's branch was cut. */
  base: string;
  /** Slice 1's tip when slice 2 was opened: the true start of slice 2. */
  s1: string;
  /** Slice 2's tip. */
  tip: string;
}

export interface TwoSlicesOptions {
  /** Write `- slice 2 start <s1>` into the ledger (default true). */
  start?: boolean;
  /** Write `- slice 1 pr #<n>` into the ledger. */
  pr?: number;
  /** Commit slice 2's work after opening it (default true); false leaves the branch at the opening commit. */
  work?: boolean;
}

/**
 * Ticket ST-9 with a two-slice plan on a bare origin: main holds the ticket and the plan; the claim branch `t/ST-9` (slice 1) adds one commit, and `slice/ST-9/2` is cut at its tip, holds the ledger commit
 * (`accord: ST-9 slice 2 start`, with the start line unless `start` is false, and a pull request line when `pr` is given) and then one commit of its own work. Both branches are pushed; the clone is left on slice 2.
 */
export function twoSlices(o: TwoSlicesOptions = {}): TwoSlices {
  const origin = bareOrigin();
  const dev = folder('accord-sm-dev-');
  gitRun(dev, 'init', '-q', '-b', 'main');
  identify(dev);
  writeFiles(dev, { 'accord/config.yml': CONFIG, 'accord/tickets/ST-9.md': laneTicket('ST-9'), 'accord/tickets/ST-9/plan.md': PLAN, 'src/a.ts': 'a\n' });
  const base = commitMsg(dev, 'base');
  gitRun(dev, 'remote', 'add', 'origin', origin);
  gitRun(dev, 'push', '-q', '-u', 'origin', 'main');
  gitRun(dev, 'remote', 'set-head', 'origin', 'main');
  gitRun(dev, 'checkout', '-q', '-b', CLAIM);
  writeFiles(dev, { 'src/a.ts': 'a1\n' });
  const s1 = commitMsg(dev, 'slice 1 work');
  gitRun(dev, 'push', '-q', '-u', 'origin', CLAIM);
  gitRun(dev, 'checkout', '-q', '-b', SLICE_2);
  let ledger: string | undefined;
  if (o.start !== false) ledger = recordSliceStart(ledger, 2, s1);
  if (o.pr !== undefined) ledger = recordSlicePr(ledger, 1, o.pr) ?? ledger;
  if (ledger !== undefined) writeFiles(dev, { [LEDGER]: ledger });
  let tip = commitMsg(dev, 'accord: ST-9 slice 2 start', undefined, ledger === undefined);
  if (o.work !== false) {
    writeFiles(dev, { 'src/b.ts': 'b\n' });
    tip = commitMsg(dev, 'slice 2 work');
  }
  gitRun(dev, 'push', '-q', '-u', 'origin', SLICE_2);
  return { origin, dev, base, s1, tip };
}

/** Hold the lock of `ref` in `clone`, as another git process in the middle of writing it does: a fetch of that ref fails at once. */
export function lockRef(clone: string, ref: string): void {
  writeFiles(clone, { [`.git/${ref}.lock`]: '' });
}
