// Quiet mode silences a session start only: the verification.md write guard and the rules an accord agent gets must be what a full repository gives, and no test held either under `hook_mode: quiet`.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { platform, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { spawnLog } from './helpers/git-spawns.js';
import { cleanup, commitAll, makeLaneRepo, run, writeFiles } from './helpers/repo.js';

vi.mock('node:child_process', async (orig) => (await import('./helpers/git-spawns.js')).wrapChildProcess(await orig<typeof import('node:child_process')>()));

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
  spawnLog.on = false;
  spawnLog.calls = [];
});

const VERIFICATION = 'accord/tickets/T-1/verification.md';

/** A committed lane sandbox, with `hook_mode: quiet` in its config when `quiet`. No session of it is woken. */
function repoIn(quiet: boolean): string {
  const repo = makeLaneRepo();
  dirs.push(repo);
  if (quiet) {
    const text = readFileSync(join(repo, 'accord', 'config.yml'), 'utf8');
    writeFiles(repo, { 'accord/config.yml': (text.endsWith('\n') ? text : text + '\n') + 'hook_mode: quiet\n' });
  }
  commitAll(repo);
  return repo;
}

/** One hook call with the git spawn counter on. */
async function hookCall(event: string, repo: string, stdin: Record<string, unknown>): Promise<{ code: number; out: string; err: string; git: number }> {
  spawnLog.calls = [];
  spawnLog.on = true;
  try {
    const r = await run(['hook', event], repo, {}, JSON.stringify({ cwd: repo, session_id: 's-1', ...stdin }));
    return { ...r, git: spawnLog.calls.length };
  } finally {
    spawnLog.on = false;
  }
}

const launcherHref = pathToFileURL(fileURLToPath(new URL('../../core/launcher/accord.mjs', import.meta.url))).href;

/** The number of bundle processes the launcher of `repo` starts for one PreToolUse call; the cache holds the bundle, so nothing is installed. */
async function launcherSpawns(repo: string, stdin: Record<string, unknown>): Promise<number> {
  const cache = mkdtempSync(join(tmpdir(), 'accord-quiet-guard-cache-'));
  dirs.push(cache);
  const dist = join(cache, 'accord', 'versions', '1.2.3', 'node_modules', 'ACCORD_PACKAGE_NAME', 'dist');
  mkdirSync(dist, { recursive: true });
  writeFileSync(join(dist, 'cli.js'), '');
  const { launch } = (await import(/* @vite-ignore */ launcherHref)) as { launch: (io: Record<string, unknown>) => number };
  const fs = await import('node:fs');
  let spawned = 0;
  launch({
    argv: ['1.2.3', 'hook', 'pre-tool-use'],
    env: { LOCALAPPDATA: cache, XDG_CACHE_HOME: cache },
    platform: platform(),
    homedir: cache,
    execPath: process.execPath,
    pid: process.pid,
    launcherPath: join(repo, '.claude', 'accord.mjs'),
    readStdin: () => JSON.stringify({ cwd: repo, ...stdin }),
    fs: { existsSync, mkdirSync: fs.mkdirSync, readdirSync: fs.readdirSync, readFileSync: fs.readFileSync, renameSync: fs.renameSync, rmSync: fs.rmSync, statSync: fs.statSync },
    spawnSync: () => {
      spawned += 1;
      return { status: 0, stdout: '', stderr: '' };
    },
    now: Date.now,
    sleep: () => undefined,
    stdout: { write: () => undefined },
    stderr: { write: () => undefined },
  });
  return spawned;
}

it('risk:security a quiet repository still denies a verification write that is not from the verifier', async () => {
  const repo = repoIn(true);
  const write = { tool_name: 'Write', tool_input: { file_path: join(repo, VERIFICATION), content: 'x' } };

  for (const from of [{}, { agent_type: 'accord-executor' }]) {
    const denied = await hookCall('pre-tool-use', repo, { ...write, ...from });
    expect(denied.code).toBe(0);
    expect(JSON.parse(denied.out).hookSpecificOutput?.permissionDecision, JSON.stringify(from)).toBe('deny');
  }
  const verifier = await hookCall('pre-tool-use', repo, { ...write, agent_type: 'accord-verifier' });
  expect({ code: verifier.code, out: verifier.out }).toEqual({ code: 0, out: '{}\n' });
  const dispatch = await hookCall('pre-tool-use', repo, { tool_name: 'Agent', tool_input: { subagent_type: 'Explore' } });
  expect({ code: dispatch.code, out: dispatch.out }).toEqual({ code: 0, out: '{}\n' });

  expect(await launcherSpawns(repo, write), 'the launcher hands the write to the CLI').toBe(1);
});

it('risk:regression a quiet repository gives an accord agent the same rules as a full one', async () => {
  const quiet = repoIn(true);
  const full = repoIn(false);
  for (const agent of ['accord-executor', 'accord-scout']) {
    const there = await hookCall('subagent-start', full, { agent_type: agent });
    const here = await hookCall('subagent-start', quiet, { agent_type: agent });
    expect(here.code, agent).toBe(0);
    expect(here.out, agent).toBe(there.out);
    expect(JSON.parse(here.out).hookSpecificOutput?.additionalContext?.startsWith('# accord rules\n'), agent).toBe(true);
    // an agent with no epic block is answered from stdin alone, with no repository read
    if (agent === 'accord-executor') expect(here.git, 'git processes for the executor').toBe(0);
  }
});
