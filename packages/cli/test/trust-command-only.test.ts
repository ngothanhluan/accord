// `accord trust` binds an allow to the script kind and its command text and to nothing else: it shows each declared script with its digest and no file list, allows
// several kinds in one write or none, and a full revoke also clears the record files an older accord wrote.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import * as trustModule from '../src/load/script-trust.js';
import { TRUST_RECORD } from '../src/load/script-trust.js';
import { commitAll, gitRun, makeRepo, run } from './helpers/repo.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

const SYNC = 'node scripts/sync.mjs';
const TRACKER = 'node scripts/tracker.mjs';
const OLDER = ['accord-trust.json', 'accord-trust-build.json', 'accord-trust-conventions.json'];

/** A repository declaring `git.sync` and, under `tracker.adapter: script`, `tracker.command`; both scripts are committed files. */
function sandbox(): { repo: string; record: string; older: (name: string) => string } {
  const repo = makeRepo('valid-build');
  dirs.push(repo);
  const config = join(repo, 'accord', 'config.yml');
  const text = readFileSync(config, 'utf8').replace(/\r\n/g, '\n').replace('  adapter: none\n', `  adapter: script\n  command: ${JSON.stringify(TRACKER)}\n`);
  writeFileSync(config, text + `git:\n  sync: ${JSON.stringify(SYNC)}\n`);
  mkdirSync(join(repo, 'scripts'));
  writeFileSync(join(repo, 'scripts', 'sync.mjs'), 'process.exit(0);\n');
  writeFileSync(join(repo, 'scripts', 'tracker.mjs'), 'process.stdout.write("{}");\n');
  commitAll(repo, 'scripts');
  const common = resolve(repo, gitRun(repo, 'rev-parse', '--git-common-dir').trim());
  return { repo, record: join(common, TRUST_RECORD), older: (name) => join(common, name) };
}

/** The first 16 hex of the digest accord trust shows for a kind and a command text: the sha256 of the kind, a NUL character and the command. */
const digestOf = (kind: string, command: string): string => createHash('sha256').update(kind + '\0' + command).digest('hex').slice(0, 16);

/** The digest the head line of `kind` shows in the output of a bare `accord trust`. */
const shownDigest = (out: string, kind: string): string | undefined => new RegExp(`^${kind.replace('.', '\\.')} ".*" - .* \\(digest ([0-9a-f]{16})\\)$`, 'm').exec(out)?.[1];

const entries = (record: string): Array<Record<string, unknown>> => (JSON.parse(readFileSync(record, 'utf8')) as { allows: Array<Record<string, unknown>> }).allows;

it('risk:security accord trust shows each script with its command and digest and no file list, allows one by its digest, and refuses the digest of another command text (12-ac-2, D-03)', async () => {
  const { repo, record } = sandbox();
  const shown = await run(['trust'], repo);
  expect(shown.code).toBe(0);
  expect(shown.err).toBe('');
  const sync = shownDigest(shown.out, 'git.sync');
  const tracker = shownDigest(shown.out, 'tracker.command');
  expect(shown.out).toContain(`git.sync "${SYNC}" - not allowed here yet (digest ${sync})\n`);
  expect(shown.out).toContain(`tracker.command "${TRACKER}" - not allowed here yet (digest ${tracker})\n`);
  expect(sync).toBe(digestOf('git.sync', SYNC));
  expect(tracker).toBe(digestOf('tracker.command', TRACKER));
  for (const word of ['covers:', 'files:', 'changed since', 'not followed']) expect(shown.out, word).not.toContain(word);
  expect(shown.out).toContain('command text');
  expect(existsSync(record)).toBe(false);

  // the digest of another command text is refused and nothing is written
  const wrong = await run(['trust', `git.sync@${digestOf('git.sync', 'node scripts/other.mjs')}`], repo);
  expect(wrong.code).toBe(2);
  expect(existsSync(record)).toBe(false);

  const allowed = await run(['trust', `git.sync@${sync}`], repo);
  expect(allowed.code).toBe(0);
  expect(allowed.out).toContain(`allowed: git.sync "${SYNC}" (digest ${sync})`);
  expect(allowed.out).toContain('holds until the command text changes');
  expect(entries(record).map((e) => [e.kind, e.command])).toEqual([['git.sync', SYNC]]);

  // a change to the script file alone does not take the allow away
  writeFileSync(join(repo, 'scripts', 'sync.mjs'), 'process.exit(3);\n');
  const after = await run(['trust'], repo);
  expect(after.out).toContain(`git.sync "${SYNC}" - allowed here (digest ${sync})\n`);
  expect(after.out).toContain(`tracker.command "${TRACKER}" - not allowed here yet`);
});

it('risk:security an older record file allows nothing, and a full revoke removes the older files and the new record while a named revoke touches only the new one (12-ac-3, D-02)', async () => {
  const { repo, record, older } = sandbox();
  const v2 = { version: 2, allows: [SYNC, TRACKER].map((command, n) => ({ kind: n === 0 ? 'git.sync' : 'tracker.command', command, digest: 'sha256:' + '0'.repeat(64), allowedAt: '2026-11-01T00:00:00.000Z' })) };
  for (const name of OLDER) writeFileSync(older(name), JSON.stringify(v2, null, 2) + '\n');
  const before = await run(['trust'], repo);
  expect(before.code).toBe(0);
  expect(before.out).toContain(`git.sync "${SYNC}" - not allowed here yet`);
  expect(before.out).toContain(`tracker.command "${TRACKER}" - not allowed here yet`);

  const sync = digestOf('git.sync', SYNC);
  const tracker = digestOf('tracker.command', TRACKER);
  expect((await run(['trust', `git.sync@${sync}`, `tracker.command@${tracker}`], repo)).code).toBe(0);
  const named = await run(['trust', '--revoke', 'git.sync'], repo);
  expect(named.code).toBe(0);
  expect(entries(record).map((e) => e.kind)).toEqual(['tracker.command']);
  for (const name of OLDER) expect(existsSync(older(name)), name).toBe(true);

  const full = await run(['trust', '--revoke'], repo);
  expect(full.code).toBe(0);
  for (const name of OLDER) expect(full.out, name).toContain(name);
  for (const file of [...OLDER.map(older), record]) expect(existsSync(file), file).toBe(false);
});

it('risk:concurrency two kinds named in one accord trust call are both written or neither (12-ac-4, D-02)', async () => {
  const { repo, record } = sandbox();
  const sync = digestOf('git.sync', SYNC);
  const tracker = digestOf('tracker.command', TRACKER);
  const wrongTracker = digestOf('tracker.command', 'node scripts/other.mjs');

  expect((await run(['trust', `git.sync@${sync}`, `tracker.command@${wrongTracker}`], repo)).code).toBe(2);
  expect(existsSync(record)).toBe(false);

  expect((await run(['trust', `git.sync@${sync}`], repo)).code).toBe(0);
  const one = readFileSync(record, 'utf8');
  expect((await run(['trust', `tracker.command@${wrongTracker}`, `git.sync@${sync}`], repo)).code).toBe(2);
  expect(readFileSync(record, 'utf8')).toBe(one);

  rmSync(record);
  expect((await run(['trust', `git.sync@${sync}`, `tracker.command@${tracker}`], repo)).code).toBe(0);
  expect(entries(record).map((e) => e.kind).sort()).toEqual(['git.sync', 'tracker.command']);
});

it('risk:regression the trust module exports only the command-text surface (D-01)', () => {
  expect(Object.keys(trustModule).sort()).toEqual(['SCRIPT_KINDS', 'TRUST_RECORD', 'allowScripts', 'inspect', 'recordWarning', 'revokeScripts', 'scriptRefusal', 'shortDigest', 'shown', 'trustFile']);
});
