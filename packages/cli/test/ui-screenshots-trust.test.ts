// `ui.screenshots` is a repository command the verifier session runs, so it is a script kind under `accord trust` like the others: `accord screenshots <id>` prints the command (with `{dir}`
// replaced by the ticket's evidence folder) only when `accord trust` allowed exactly that command text, refuses with the way to allow it otherwise, and prints the configured command
// for every ticket, one claimed before 0.37.0 included (the claim version is written by the branch author, so it never lowers this gate). The CLI never runs the command. Real git in temporary sandboxes.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { laneTicket, pinned } from '../../../test/helpers/lane.js';
import { TRUST_RECORD } from '../src/load/script-trust.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, run, trustAllow, writeFiles } from './helpers/repo.js';

vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.37.0' } };
});

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const COMMAND = 'npx playwright test --output {dir}';
const UI = (command: string | undefined): string => (command === undefined ? '' : `ui:\n  screenshots: "${command}"\n`);

/** A repository with ticket T-1 on its branch t/T-1 and a `claim: T-1` commit made under `claimPin`; the working tree then holds the running (mocked) version's pin and `command` as `ui.screenshots`. */
function sandbox(o: { command?: string; claimPin?: string } = {}): string {
  const command = 'command' in o ? o.command : COMMAND;
  const repo = makeEmptyRepo();
  dirs.push(repo);
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  gitRun(repo, 'config', 'user.name', 'an');
  gitRun(repo, 'config', 'commit.gpgsign', 'false');
  writeFiles(repo, {
    'accord/config.yml': pinned(o.claimPin ?? '0.37.0') + UI(command),
    'accord/tickets/T-1.md': laneTicket('T-1'),
  });
  commitMsg(repo, 'base');
  gitRun(repo, 'branch', '-M', 'main');
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  commitMsg(repo, 'claim: T-1', undefined, true);
  writeFiles(repo, { 'accord/config.yml': pinned('0.37.0') + UI(command) });
  return repo;
}

const FILLED = 'npx playwright test --output accord/tickets/T-1/evidence';

it('risk:security accord screenshots refuses a command nobody allowed, then prints it filled in once accord trust allowed it (D-12)', async () => {
  const repo = sandbox();
  const refused = await run(['screenshots', 'T-1'], repo);
  expect(refused.code).toBe(1);
  expect(refused.out.startsWith(`screenshots refused: ui.screenshots "${COMMAND}" has not been allowed`)).toBe(true);
  expect(refused.out).toContain('accord trust');
  expect(refused.out).not.toMatch(/^screenshots: /m);

  const allowed = await trustAllow(repo, ['ui.screenshots']);
  expect(allowed.code).toBe(0);
  expect(allowed.out).toMatch(/^allowed: ui\.screenshots "npx playwright test --output \{dir\}"/m);
  const printed = await run(['screenshots', 'T-1'], repo);
  expect(printed.code).toBe(0);
  expect(printed.out).toBe(`screenshots: ${FILLED}\n`);
}, 180_000);

it('risk:regression every {dir} of the command is replaced by the ticket evidence folder (D-12)', async () => {
  const repo = sandbox({ command: 'node shots.mjs {dir} --also {dir}/extra' });
  expect((await trustAllow(repo, ['ui.screenshots'])).code).toBe(0);
  const printed = await run(['screenshots', 'T-1'], repo);
  expect(printed.out).toBe('screenshots: node shots.mjs accord/tickets/T-1/evidence --also accord/tickets/T-1/evidence/extra\n');
}, 180_000);

it('risk:security a ticket claimed before 0.37.0 is refused with no allow, whatever ruleset its claim says, and prints once accord trust allowed the command (CR-01)', async () => {
  const repo = sandbox({ claimPin: '0.1.0' });
  const refused = await run(['screenshots', 'T-1'], repo);
  expect(refused.code).toBe(1);
  expect(refused.out.startsWith(`screenshots refused: ui.screenshots "${COMMAND}" has not been allowed`)).toBe(true);
  expect(refused.out).toContain('accord trust');
  expect(refused.out).not.toMatch(/^screenshots: /m);

  expect((await trustAllow(repo, ['ui.screenshots'])).code).toBe(0);
  const printed = await run(['screenshots', 'T-1'], repo);
  expect(printed.code).toBe(0);
  expect(printed.out).toBe(`screenshots: ${FILLED}\n`);
}, 180_000);

it('risk:regression no ui.screenshots prints "screenshots: none" and exits 0 (D-12)', async () => {
  const repo = sandbox({ command: undefined });
  const printed = await run(['screenshots', 'T-1'], repo);
  expect(printed.code).toBe(0);
  expect(printed.out).toBe('screenshots: none\n');
}, 180_000);

it('risk:security a changed command is refused again after an allow, and an unknown ticket is a usage error (D-12)', async () => {
  const repo = sandbox();
  expect((await trustAllow(repo, ['ui.screenshots'])).code).toBe(0);
  expect((await run(['screenshots', 'T-1'], repo)).code).toBe(0);

  writeFiles(repo, { 'accord/config.yml': pinned('0.37.0') + UI('npx playwright test --grep @ui --output {dir}') });
  const changed = await run(['screenshots', 'T-1'], repo);
  expect(changed.code).toBe(1);
  expect(changed.out).toContain('screenshots refused: ui.screenshots "npx playwright test --grep @ui --output {dir}" is not the command that was allowed');
  expect(changed.out).not.toMatch(/^screenshots: /m);

  const unknown = await run(['screenshots', 'T-9'], repo);
  expect(unknown.code).toBe(2);
  expect(unknown.err).toContain('no ticket T-9');
}, 180_000);

it('risk:regression accord trust with no script named lists ui.screenshots with its command and digest, and accord trust --revoke withdraws it (D-03)', async () => {
  const repo = sandbox();
  const shown = await run(['trust'], repo);
  expect(shown.code).toBe(0);
  expect(shown.out).toMatch(new RegExp(`^ui\\.screenshots "${COMMAND.replace(/[{}]/g, '\\$&')}" - not allowed here yet \\(digest [0-9a-f]{16}\\)$`, 'm'));
  expect((await trustAllow(repo, ['ui.screenshots'])).code).toBe(0);
  expect((await run(['trust'], repo)).out).toContain('ui.screenshots "npx playwright test --output {dir}" - allowed here');
  expect((await run(['trust', '--revoke', 'ui.screenshots'], repo)).out).toContain('revoked: ui.screenshots');
  expect((await run(['screenshots', 'T-1'], repo)).code).toBe(1);
}, 180_000);

/** The built CLI, spawned where a test needs a second process running beside it. */
const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const REAL_VERSION = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;

it('risk:concurrency an allow of ui.screenshots made while another writer holds the record lock waits, then both allows are in the record (edge RVT-11 concurrency)', async () => {
  const repo = sandbox();
  const record = join(resolve(repo, gitRun(repo, 'rev-parse', '--git-common-dir').trim()), TRUST_RECORD);
  const shown = await run(['trust'], repo);
  const digest = /^ui\.screenshots ".*\(digest ([0-9a-f]{16})\)$/m.exec(shown.out)?.[1] ?? '';
  expect(digest).toHaveLength(16);
  // the spawned CLI is the built one, which pins the real version
  writeFileSync(join(repo, 'accord', 'config.yml'), pinned(REAL_VERSION) + UI(COMMAND));
  writeFileSync(record + '.lock', String(process.pid));
  const child = spawn(process.execPath, [cli, 'trust', 'ui.screenshots@' + digest], { cwd: repo, stdio: 'ignore' });
  const exited = new Promise<number>((done) => child.on('exit', (code) => done(code ?? -1)));
  await new Promise((done) => setTimeout(done, 2000));
  expect(existsSync(record)).toBe(false);
  // the other writer, holding the lock, recorded an allow of git.sync
  const other = { kind: 'git.sync', command: 'node scripts/sync.mjs', digest: 'sha256:' + createHash('sha256').update('git.sync\0node scripts/sync.mjs').digest('hex'), allowedAt: '2026-12-19T00:00:00.000Z' };
  writeFileSync(record, JSON.stringify({ version: 3, allows: [other] }));
  rmSync(record + '.lock');
  expect(await exited).toBe(0);
  const kinds = (JSON.parse(readFileSync(record, 'utf8')) as { allows: Array<{ kind: string }> }).allows.map((a) => a.kind);
  expect(kinds.sort()).toEqual(['git.sync', 'ui.screenshots']);
}, 60_000);
