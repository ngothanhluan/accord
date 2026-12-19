// Owner decision (2026-11-15), repository scripts trust: `tracker.command` is repository content that `accord status` runs with the user's whole environment on any
// checkout, a pull request branch included. It is not run until the person allows it once with `accord trust`, a record kept inside .git (never committed, shared by
// every worktree) and bound to the script kind and its command text and to nothing else: a branch that changes only the script file keeps running, and one that changes
// the command text is not run until the person allows it again. Built-in adapters are unaffected. The sandboxes are removed with no retry loop; the marker the
// script writes lives in a folder of its own, outside the repository.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { inspect, revokeScripts, TRUST_RECORD } from '../src/load/script-trust.js';
import { commitAll, gitRun, makeRepo, run, trustAllow } from './helpers/repo.js';

/** When `code` is set, creating the trust record lock fails with it; past 20 000 tries it fails with ESPUN, so a loop that never gives up ends the test. */
const lockFail = vi.hoisted(() => ({ code: undefined as string | undefined, calls: 0 }));
vi.mock('node:fs', async (orig) => {
  const fs = await orig<typeof import('node:fs')>();
  const openSync = (...a: Parameters<typeof fs.openSync>): number => {
    if (lockFail.code === undefined || !String(a[0]).endsWith('.lock')) return fs.openSync(...a);
    lockFail.calls += 1;
    const code = lockFail.calls > 20_000 ? 'ESPUN' : lockFail.code;
    throw Object.assign(new Error(`${code}: operation not permitted, open '${String(a[0])}'`), { code });
  };
  return { ...fs, openSync, default: { ...fs, openSync } };
});

const posix = (p: string): string => p.replaceAll('\\', '/');

const ticket = (id: string): string => `---
id: ${id}
title: ${id} fixture
type: story
status: open
tracker:
  script: "ENG-1"
---

## Intent
Added by the tracker script trust sandbox.

## Requirements
- WHEN a case needs this ticket the system SHALL render one row

## Acceptance criteria
\`\`\`gherkin
Feature: ${id}

  @ac-1
  Scenario: One row
    When status runs
    Then the row appears
\`\`\`

## Open questions
- [x] None.

## Plan
- [x] Done
`;

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

/** A script that records which content ran, by the text it appends to the marker named in its environment, and answers with no issues. */
const body = (tag: string): string => `import { appendFileSync } from 'node:fs';
appendFileSync(process.env.TRUST_MARKER, '${tag}\\n');
process.stdout.write(JSON.stringify({ version: 1, issues: {} }));
`;

const setCommand = (repo: string, cmd: string | undefined): void => {
  const file = join(repo, 'accord', 'config.yml');
  const text = readFileSync(file, 'utf8').replace(
    /tracker:\n {2}adapter: [\w-]+(\n {2}command: .+)?/,
    'tracker:\n  adapter: script' + (cmd === undefined ? '' : '\n  command: ' + JSON.stringify(cmd)),
  );
  writeFileSync(file, text);
};

interface Box {
  repo: string;
  env: NodeJS.ProcessEnv;
  marker: string;
  ran(): string[];
  /** Rewrite one file of the repository and commit it. */
  commit(path: string, text: string): void;
}

/** A repository on `main` whose script is the committed file `scripts/tracker.mjs` and whose command is `node scripts/tracker.mjs`; HEAD is on `main` unless `branch` is given. */
function sandbox(command: string | undefined = 'node scripts/tracker.mjs'): Box {
  const folder = mkdtempSync(join(tmpdir(), 'accord-script-trust-'));
  dirs.push(folder);
  const repo = makeRepo('valid-build');
  dirs.push(repo);
  writeFileSync(join(repo, 'accord', 'tickets', 'ISS-7.md'), ticket('ISS-7'));
  mkdirSync(join(repo, 'scripts'));
  writeFileSync(join(repo, 'scripts', 'tracker.mjs'), body('ran A'));
  writeFileSync(join(repo, 'scripts', 'lib.mjs'), 'export const x = 1;\n');
  writeFileSync(join(repo, 'README.md'), 'readme\n');
  setCommand(repo, command);
  commitAll(repo, 'default branch');
  gitRun(repo, 'branch', '-M', 'main');
  const marker = posix(join(folder, 'marker.txt'));
  return {
    repo,
    env: { ...process.env, TRUST_MARKER: marker },
    marker,
    ran: () => (existsSync(marker) ? readFileSync(marker, 'utf8').split('\n').filter((l) => l !== '') : []),
    commit: (path, text) => {
      mkdirSync(resolve(join(repo, ...path.split('/')), '..'), { recursive: true });
      writeFileSync(join(repo, ...path.split('/')), text);
      commitAll(repo, 'change ' + path);
    },
  };
}

/** The record file of a repository: in its common git directory, shared by every worktree. */
const recordOf = (repo: string): string => join(resolve(repo, gitRun(repo, 'rev-parse', '--git-common-dir').trim()), TRUST_RECORD);

describe('accord status runs a repository tracker command only when accord trust allowed it', () => {
  it('risk:security the command is not run until it is allowed, the status says how, and accord trust allows it', async () => {
    const b = sandbox();
    const before = await run(['status'], b.repo, b.env);
    expect(before.code).toBe(0);
    expect(b.ran()).toEqual([]);
    expect(before.err).toMatch(/^tracker script: .*node scripts\/tracker\.mjs.*accord trust/);
    expect(before.err.trim().split('\n')).toHaveLength(1);

    const allowed = await trustAllow(b.repo, ['tracker.command'], b.env);
    expect(allowed.code).toBe(0);
    expect(allowed.out).toMatch(/^allowed: tracker\.command "node scripts\/tracker\.mjs"/m);
    const after = await run(['status'], b.repo, b.env);
    expect(after.err).toBe('');
    expect(b.ran()).toEqual(['ran A']);
  });

  it('risk:security a branch that changes only the script file keeps running it, and one that changes the command text is not run until it is allowed again (D-01)', async () => {
    const b = sandbox();
    expect((await trustAllow(b.repo, ['tracker.command'], b.env)).code).toBe(0);
    gitRun(b.repo, 'switch', '-q', '-c', 'pr');
    b.commit('scripts/tracker.mjs', body('ran B'));
    const kept = await run(['status'], b.repo, b.env);
    expect(kept.err).toBe('');
    expect(b.ran()).toEqual(['ran B']);

    setCommand(b.repo, 'node scripts/tracker.mjs --other');
    commitAll(b.repo, 'the command text changes');
    const refused = await run(['status'], b.repo, b.env);
    expect(refused.code).toBe(0);
    expect(b.ran()).toEqual(['ran B']);
    expect(refused.err).toMatch(/^tracker script: .*node scripts\/tracker\.mjs --other.*is not the command that was allowed.*accord trust/);
    expect(refused.err.trim().split('\n')).toHaveLength(1);

    expect((await trustAllow(b.repo, ['tracker.command'], b.env)).code).toBe(0);
    await run(['status'], b.repo, b.env);
    expect(b.ran()).toEqual(['ran B', 'ran B']);
    // main's command text was allowed first, and that allow is kept beside the newer one: allows are kept per command text, not one slot per script
    gitRun(b.repo, 'switch', '-q', 'main');
    await run(['status'], b.repo, b.env);
    expect(b.ran()).toEqual(['ran B', 'ran B', 'ran A']);
  });

  // the pull request case itself: a reviewer who never allowed anything does not run a script a branch edited
  it('risk:security a pull request branch that edits only the script the default branch names is not run by a reviewer who never allowed anything', async () => {
    const b = sandbox();
    gitRun(b.repo, 'switch', '-q', '-c', 'pr');
    b.commit('scripts/tracker.mjs', body('ran B'));
    const r = await run(['status'], b.repo, b.env);
    expect(r.code).toBe(0);
    expect(b.ran()).toEqual([]);
    expect(r.err).toMatch(/^tracker script: .*node scripts\/tracker\.mjs.*accord trust/);
  });

  it('risk:regression a change to a ticket or to another file does not ask again', async () => {
    const b = sandbox();
    await trustAllow(b.repo, ['tracker.command'], b.env);
    gitRun(b.repo, 'switch', '-q', '-c', 'pr');
    b.commit('README.md', 'edited\n');
    b.commit('accord/tickets/ISS-7.md', ticket('ISS-7').replace('fixture', 'edited'));
    const r = await run(['status'], b.repo, b.env);
    expect(r.err).toBe('');
    expect(b.ran()).toEqual(['ran A']);
  });

  it('risk:security the allow lives inside .git, is never committed, and is shared by every worktree of the repository', async () => {
    const b = sandbox();
    expect((await trustAllow(b.repo, ['tracker.command'], b.env)).code).toBe(0);
    expect(gitRun(b.repo, 'status', '--porcelain').trim()).toBe('');
    expect(readFileSync(recordOf(b.repo), 'utf8')).toContain('node scripts/tracker.mjs');
    const wt = join(mkdtempSync(join(tmpdir(), 'accord-script-trust-wt-')), 'sibling');
    dirs.push(resolve(wt, '..'));
    gitRun(b.repo, 'worktree', 'add', '-q', '-b', 'other', wt);
    const r = await run(['status'], wt, b.env);
    expect(r.err).toBe('');
    expect(b.ran()).toEqual(['ran A']);
  });

  it('risk:security trust --revoke withdraws the allow, and says so when there is none', async () => {
    const b = sandbox();
    await trustAllow(b.repo, ['tracker.command'], b.env);
    const revoked = await run(['trust', '--revoke'], b.repo, b.env);
    expect(revoked.code).toBe(0);
    expect(revoked.out).toMatch(/^revoked: tracker\.command/m);
    await run(['status'], b.repo, b.env);
    expect(b.ran()).toEqual([]);
    const none = await run(['trust', '--revoke'], b.repo, b.env);
    expect(none.code).toBe(0);
    expect(none.out).toMatch(/nothing was allowed/);
  });

  it('risk:regression accord trust with no repository script says there is nothing to allow and writes nothing', async () => {
    const b = sandbox();
    setCommand(b.repo, undefined);
    writeFileSync(join(b.repo, 'accord', 'config.yml'), readFileSync(join(b.repo, 'accord', 'config.yml'), 'utf8').replace('adapter: script', 'adapter: none'));
    const r = await run(['trust'], b.repo, b.env);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/nothing to allow/);
    expect(existsSync(recordOf(b.repo))).toBe(false);
  });

  it('risk:regression the default branch no longer decides: a command only this branch holds runs once the person allowed it', async () => {
    const b = sandbox();
    gitRun(b.repo, 'switch', '-q', '-c', 'pr');
    b.commit('scripts/tracker.mjs', body('ran B'));
    await trustAllow(b.repo, ['tracker.command'], b.env);
    const r = await run(['status'], b.repo, b.env);
    expect(r.err).toBe('');
    expect(b.ran()).toEqual(['ran B']);
  });
});

/** The person's `accord trust` for the tracker script. */
const allowTracker = async (b: Box): Promise<{ code: number; out: string; err: string }> => trustAllow(b.repo, ['tracker.command'], b.env);

describe('the command text is printed with its control characters escaped', () => {
  it('risk:security a command that hides its start behind ESC, C1 or bidi controls shows them escaped in the status refusal and in accord trust', async () => {
    const E = String.fromCharCode(27);
    const hidden = `node -e "1" # ${E}[2K${E}[1G\u009b2K‮node scripts/tracker.mjs`;
    const b = sandbox();
    // YAML takes a C1 or bidi control only as an escape, so the value is written with \u escapes for every non-ASCII character
    const file = join(b.repo, 'accord', 'config.yml');
    const escaped = JSON.stringify(hidden).replace(/[\u0080-￿]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
    writeFileSync(file, readFileSync(file, 'utf8').replace(/command: .*/, 'command: ' + escaped));
    const refused = await run(['status'], b.repo, b.env);
    expect(refused.code).toBe(0);
    expect(refused.err).toMatch(/^tracker script: /);
    for (const c of [E, '\u009b', '‮']) expect(refused.err).not.toContain(c);
    expect(refused.err).toContain('<U+001B>[2K<U+001B>[1G<U+009B>2K<U+202E>node scripts/tracker.mjs');
    const allowed = await allowTracker(b);
    for (const c of [E, '\u009b', '‮']) expect(allowed.out).not.toContain(c);
    expect(allowed.out).toContain('<U+001B>[2K');
  });
});

/** Declare `git.sync` as well, committed on the current branch: a script in scripts/ that only records its tag. */
function withSync(b: Box): void {
  const file = join(b.repo, 'accord', 'config.yml');
  writeFileSync(file, readFileSync(file, 'utf8') + 'git:\n  sync: "node scripts/sync.mjs"\n');
  b.commit('scripts/sync.mjs', "import { appendFileSync } from 'node:fs';\nappendFileSync(process.env.TRUST_MARKER, 'sync A\\n');\n");
}

describe('accord trust shows each script before it allows it, and allows only the scripts named', () => {
  it('risk:security accord trust with no script named shows each declared script and allows nothing', async () => {
    const b = sandbox();
    withSync(b);
    const shown = await run(['trust'], b.repo, b.env);
    expect(shown.code).toBe(0);
    expect(shown.out).toMatch(/^tracker\.command "node scripts\/tracker\.mjs"/m);
    expect(shown.out).toMatch(/^git\.sync "node scripts\/sync\.mjs"/m);
    expect(shown.out).not.toContain('covers:');
    expect(shown.out).toMatch(/accord trust tracker\.command@[0-9a-f]{16} git\.sync@[0-9a-f]{16}/);
    expect(shown.out).not.toMatch(/^allowed:/m);
    const r = await run(['status'], b.repo, b.env);
    expect(b.ran()).toEqual([]);
    expect(r.err).toMatch(/^tracker script: /);
  });

  it('risk:security accord trust git.sync allows git.sync only, so a tracker command whose text changed and was not shown again stays refused', async () => {
    const b = sandbox();
    withSync(b);
    expect((await trustAllow(b.repo, ['tracker.command', 'git.sync'], b.env)).code).toBe(0);
    await run(['status'], b.repo, b.env);
    expect(b.ran()).toEqual(['ran A']);
    gitRun(b.repo, 'switch', '-q', '-c', 'pr');
    setCommand(b.repo, 'node scripts/tracker.mjs --other');
    commitAll(b.repo, 'the tracker command text changes');
    const synced = await trustAllow(b.repo, ['git.sync'], b.env);
    expect(synced.code).toBe(0);
    expect(synced.out).toMatch(/^allowed: git\.sync "node scripts\/sync\.mjs"/m);
    expect(synced.out).not.toMatch(/^allowed: tracker\.command/m);
    const r = await run(['status'], b.repo, b.env);
    expect(b.ran()).toEqual(['ran A']);
    expect(r.err).toMatch(/^tracker script: .*node scripts\/tracker\.mjs --other.*is not the command that was allowed/);
  });

  it('risk:regression accord trust refuses a script name it does not know, or one accord/config.yml does not declare, with exit 2 and writes nothing', async () => {
    const b = sandbox();
    const unknown = await run(['trust', 'setup'], b.repo, b.env);
    expect(unknown.code).toBe(2);
    expect(unknown.err).toMatch(/tracker\.command, git\.sync, build\.regenerate, commits\.message\.command, pr\.command, audit\.command or ui\.screenshots/);
    const undeclared = await run(['trust', 'git.sync'], b.repo, b.env);
    expect(undeclared.code).toBe(2);
    expect(undeclared.err).toMatch(/declares no git\.sync/);
    expect(existsSync(recordOf(b.repo))).toBe(false);
  });
});

/** A pattern for `"<a path ending in dir's own folder name>"`, which the refusal prints however the system spells the folders above it. */
const quotedDir = (dir: string): string => `"[^"]*${(dir.replaceAll('\\', '/').split('/').pop() ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`;

describe('parallel worktrees keep their own allows, and the refusal says where to run accord trust', () => {
  it('risk:security an allow made in a second worktree for another command text does not cancel the allow of the first', async () => {
    const b = sandbox();
    expect((await trustAllow(b.repo, ['tracker.command'], b.env)).code).toBe(0);
    const wt = join(mkdtempSync(join(tmpdir(), 'accord-script-trust-wt-')), 'sibling');
    dirs.push(resolve(wt, '..'));
    gitRun(b.repo, 'worktree', 'add', '-q', '-b', 'other', wt);
    setCommand(wt, 'node scripts/tracker.mjs --other');
    commitAll(wt, 'other changes the command text');
    expect((await trustAllow(wt, ['tracker.command'], b.env)).code).toBe(0);
    const there = await run(['status'], wt, b.env);
    expect(there.err).toBe('');
    const here = await run(['status'], b.repo, b.env);
    expect(here.err).toBe('');
    expect(b.ran()).toEqual(['ran A', 'ran A']);
  });

  it('risk:security the refusal names the checkout to run accord trust in', async () => {
    const b = sandbox();
    const r = await run(['status'], b.repo, b.env);
    expect(r.err).toMatch(new RegExp(`run accord trust in ${quotedDir(b.repo)} to see it, then accord trust tracker\\.command@<the digest it shows> there to allow it`));
  });
});

describe('inspecting a script reads nothing of the working tree', () => {
  it('risk:regression a command stands as never allowed with its digest of kind and command text, whatever the script file holds or whether it exists (D-01)', () => {
    const b = sandbox();
    const digest = 'sha256:' + createHash('sha256').update('tracker.command\0node scripts/tracker.mjs').digest('hex');
    expect(inspect(b.repo, 'tracker.command', 'node scripts/tracker.mjs')).toEqual({ kind: 'tracker.command', command: 'node scripts/tracker.mjs', digest, state: 'never' });
    rmSync(join(b.repo, 'scripts'), { recursive: true, force: true });
    expect(inspect(b.repo, 'tracker.command', 'node scripts/tracker.mjs').digest).toBe(digest);
  });
});

/** The built CLI, spawned where a test needs a second process running beside it. */
const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));

describe('the trust record is written under a lock, merged into what is on disk, and read without crashing on a bad entry', () => {
  it('risk:regression an allow waits while another writer holds the record lock, then merges into the record as that writer left it', async () => {
    const b = sandbox();
    const record = recordOf(b.repo);
    writeFileSync(record + '.lock', String(process.pid));
    const digest = shownDigest((await run(['trust'], b.repo, b.env)).out, 'tracker.command') ?? '';
    const child = spawn(process.execPath, [cli, 'trust', 'tracker.command@' + digest], { cwd: b.repo, env: b.env, stdio: 'ignore' });
    const exited = new Promise<number>((done) => child.on('exit', (code) => done(code ?? -1)));
    await new Promise((done) => setTimeout(done, 2000));
    expect(existsSync(record)).toBe(false);
    // the other writer, holding the lock, recorded an allow of git.sync
    const other = { kind: 'git.sync', command: 'node scripts/sync.mjs', digest: 'sha256:' + createHash('sha256').update('git.sync\0node scripts/sync.mjs').digest('hex'), allowedAt: '2026-11-16T00:00:00.000Z' };
    writeFileSync(record, JSON.stringify({ version: 3, allows: [other] }));
    rmSync(record + '.lock');
    expect(await exited).toBe(0);
    const kinds = (JSON.parse(readFileSync(record, 'utf8')) as { allows: Array<{ kind: string }> }).allows.map((a) => a.kind);
    expect(kinds.sort()).toEqual(['git.sync', 'tracker.command']);
  }, 60_000);

  it('risk:security an entry whose digest is not the one of its own kind and command grants nothing, is ignored with a warning, and status does not crash (R9)', async () => {
    const b = sandbox();
    expect((await trustAllow(b.repo, ['tracker.command'], b.env)).code).toBe(0);
    const record = recordOf(b.repo);
    const text = JSON.parse(readFileSync(record, 'utf8')) as { allows: Array<Record<string, unknown>> };
    text.allows[0].digest = 'sha256:' + '0'.repeat(64);
    writeFileSync(record, JSON.stringify(text));
    const r = await run(['status'], b.repo, b.env);
    expect(r.code).toBe(0);
    expect(b.ran()).toEqual([]);
    expect(r.err).toMatch(/accord-trust-v3\.json.*1 entry .*ignored/);
    expect(r.err).toMatch(/^tracker script: .*has not been allowed/m);
  });
});

/** The short digest `accord trust` shows on the head line of `kind`. */
const shownDigest = (out: string, kind: string): string | undefined => new RegExp(`^${kind.replace('.', '\\.')} ".*\\(digest ([0-9a-f]{16})\\)$`, 'm').exec(out)?.[1];

describe('accord trust allows only the command text the person was shown', () => {
  it('risk:security accord trust shows a digest per script, and <script>@<digest> refuses with nothing written when the command text changed since it was shown', async () => {
    const b = sandbox();
    const shown = await run(['trust'], b.repo, b.env);
    const digest = shownDigest(shown.out, 'tracker.command');
    expect(digest).toMatch(/^[0-9a-f]{16}$/);
    expect(shown.out).toMatch(new RegExp(`accord trust tracker\\.command@${digest ?? ''}`));
    // between show and allow, something else (an agent in the worktree, a pull) changes the command text
    setCommand(b.repo, 'node scripts/tracker.mjs --other');
    const stale = await run(['trust', `tracker.command@${digest ?? ''}`], b.repo, b.env);
    expect(stale.code).toBe(2);
    expect(stale.err).toMatch(/is not the command accord trust showed.*nothing was allowed/);
    expect(existsSync(recordOf(b.repo))).toBe(false);
    await run(['status'], b.repo, b.env);
    expect(b.ran()).toEqual([]);
    // shown again, then allowed with the digest shown: it runs
    const again = shownDigest((await run(['trust'], b.repo, b.env)).out, 'tracker.command');
    expect(again).not.toBe(digest);
    const allowed = await run(['trust', `tracker.command@${again ?? ''}`], b.repo, b.env);
    expect(allowed.code).toBe(0);
    expect(allowed.out).toMatch(new RegExp(`^allowed: tracker\\.command "node scripts/tracker\\.mjs --other" \\(digest ${again ?? ''}\\)$`, 'm'));
    await run(['status'], b.repo, b.env);
    expect(b.ran()).toEqual(['ran A']);
  });

  it('risk:security accord trust <script> with no digest allows nothing and says to copy the digest accord trust shows', async () => {
    const b = sandbox();
    const r = await run(['trust', 'tracker.command'], b.repo, b.env);
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/accord trust tracker\.command@<digest>/);
    expect(existsSync(recordOf(b.repo))).toBe(false);
  });
});

describe('the record lock gives up', () => {
  it('risk:regression a lock that cannot be created (EPERM with no lock file) fails within the lock wait instead of retrying forever', () => {
    const b = sandbox();
    let now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => (now += 1000));
    lockFail.code = 'EPERM';
    try {
      expect(() => revokeScripts(b.repo)).toThrow(/^EPERM: operation not permitted, open .*accord-trust-v3\.json\.lock/);
      expect(lockFail.calls).toBeLessThan(100);
    } finally {
      lockFail.code = undefined;
      lockFail.calls = 0;
      clock.mockRestore();
    }
  });
});
