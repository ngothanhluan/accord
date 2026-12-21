// A ticket verified on its claim branch waits for its pull request to merge, but a claim branch that was never pushed has no pull request yet. The row says so, from the remote-tracking refs the loader already lists; a row whose branch is on the remote keeps
// its "waiting for merge" label, and a row with no such fact (an older snapshot) draws as before. Real git in tmp sandboxes, the fixture of dashboard-waiting.test.ts.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { CONFIG, discussFiles, done, ready } from '../../../test/helpers/lane.js';
import { renderDashboard } from '../src/render/dashboard.js';
import type { Files } from '../../../test/helpers/lane.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

type Json = Record<string, unknown>;
type Row = { id: string; stage?: string; claimedBy?: string; waitingSince?: string; claimPushed?: boolean };

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0).reverse()) cleanup(dir);
});

const HOUR = 3600 * 1000;

/** An empty claim commit on a new branch t/<id>, authored by `author`; the checkout stays on that branch. */
function claimBranch(repo: string, id: string, author: string): void {
  gitRun(repo, 'switch', '-q', '-c', `t/${id}`);
  const folder = mkdtempSync(join(tmpdir(), 'accord-msg-'));
  try {
    const file = join(folder, 'msg.txt');
    writeFileSync(file, `claim: ${id}\n`);
    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const k of ['GIT_AUTHOR_EMAIL', 'GIT_AUTHOR_NAME', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL']) delete env[k];
    execFileSync('git', ['-c', `user.email=${author}`, '-c', 'user.name=who', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-F', file, '--cleanup=verbatim'], { cwd: repo, env, stdio: ['ignore', 'pipe', 'pipe'] });
  } finally {
    cleanup(folder);
  }
}

/** T-1 verified on its claim branch t/T-1 two hours ago; main is at `origin/main`, and the branch is on no remote. The checkout ends on main. */
function verifiedLocalOnly(): string {
  const repo = makeEmptyRepo();
  made.push(repo);
  gitRun(repo, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  gitRun(repo, 'config', 'user.email', 'v@x.io');
  gitRun(repo, 'config', 'user.name', 'viewer');
  const files: Files = { 'accord/config.yml': CONFIG, ...discussFiles('T-1') };
  ready(files, 'T-1');
  writeFiles(repo, files);
  commitMsg(repo, 'add tickets', new Date(Date.now() - 10 * HOUR));
  gitRun(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  claimBranch(repo, 'T-1', 'v@x.io');
  const verified: Files = {};
  done(verified, 'T-1');
  writeFiles(repo, verified);
  commitMsg(repo, 'verify: T-1', new Date(Date.now() - 2 * HOUR));
  gitRun(repo, 'switch', '-q', 'main');
  return repo;
}

const SECTIONS = ['yours', 'team', 'ready', 'upNext', 'mergedWaiting'] as const;
const dash = async (dir: string): Promise<Json> => {
  const r = await run(['dashboard', '--json', '--no-fetch'], dir);
  expect(r.code, r.err).toBe(0);
  return JSON.parse(r.out) as Json;
};
const rowOf = (d: Json, id: string): Row | undefined => SECTIONS.flatMap((s) => (d[s] as { rows?: Row[] } | undefined)?.rows ?? []).find((r) => r.id === id);
const lineOf = async (repo: string): Promise<string> => {
  const text = await run(['dashboard', '--no-fetch'], repo);
  expect(text.code, text.err).toBe(0);
  return text.out.split('\n').find((l) => /^ {2}T-1\b/.test(l)) ?? '';
};

it('risk:regression a ticket verified on a claim branch that is on no remote says verified, not pushed - no pull request yet', async () => {
  const repo = verifiedLocalOnly();
  const row = rowOf(await dash(repo), 'T-1');
  expect(row).toMatchObject({ stage: 'done', claimPushed: false });
  expect(row?.waitingSince).toBeDefined();
  const line = await lineOf(repo);
  expect(line).toContain('(verified, not pushed - no pull request yet)');
  expect(line).not.toContain('waiting for merge');
}, 120_000);

it('risk:regression the same ticket with its claim branch on the remote keeps waiting for merge with its age', async () => {
  const repo = verifiedLocalOnly();
  gitRun(repo, 'update-ref', 'refs/remotes/origin/t/T-1', 't/T-1');
  const row = rowOf(await dash(repo), 'T-1');
  expect(row).toMatchObject({ stage: 'done', claimPushed: true });
  const line = await lineOf(repo);
  expect(line).toContain('(waiting for merge, 2h)');
  expect(line).not.toContain('no pull request yet');
  // nothing is written: the fact is read from refs git already lists
  expect(gitRun(repo, 'status', '--short').trim()).toBe('');
}, 120_000);

it('risk:regression a row with no claim fact (an older snapshot) draws today\'s label, and a pushed one is told from an unknown one', () => {
  const now = Date.parse('2026-12-21T12:00:00.000Z');
  const row = (extra: Record<string, unknown>) => ({ id: 'T-1', lane: 'M', title: 't', stage: 'done', ui: false, errors: 0, warnings: 0, ready: 'ok', ticksVerified: 0, ticksTagged: 0, ticksBinding: 'bound', waitingSince: new Date(now - 2 * HOUR).toISOString(), ...extra });
  const empty = { rows: [], more: 0 };
  const text = (extra: Record<string, unknown>): string =>
    renderDashboard(
      { yours: { rows: [row(extra)], more: 0 }, team: empty, ready: empty, upNext: empty, mergedWaiting: empty, epics: { rows: [], more: 0 }, summary: { inProgress: 1, ready: 0, blocked: 0, backlog: 0, done: 0, withoutLane: 0, withSchemaErrors: 0, mergedWaiting: 0 } } as never,
      now,
    );
  expect(text({})).toContain('(waiting for merge, 2h)');
  expect(text({ claimPushed: true })).toContain('(waiting for merge, 2h)');
  expect(text({ claimPushed: false })).toContain('(verified, not pushed - no pull request yet)');
  expect(text({ claimPushed: false })).not.toContain('waiting for merge');
});
