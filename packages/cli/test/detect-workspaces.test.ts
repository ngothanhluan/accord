// Onboarding reads the build files of the folders a workspace file names, and no deeper: a monorepo sibling whose test command lives in `packages/api` still gets a suite proposal.
// `accord config areas git --json` lists the proposal; real git in the helpers/repos.ts pair of clones, no network. The git processes accord starts in the other clone are recorded, so the
// folders it opens (and the ones it must not) are read from the calls, not guessed.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { spawnLog } from './helpers/git-spawns.js';
import { run, writeFiles } from './helpers/repo.js';
import { reposCopy, TOOLS_URL, useRepoSandboxes } from './helpers/repos.js';
import type { Repos } from './helpers/repos.js';

vi.mock('node:child_process', async (orig) => (await import('./helpers/git-spawns.js')).wrapChildProcess(await orig()));
useRepoSandboxes();

const NO_TESTS = CONFIG + ['repos:', '  tools:', `    remote: ${TOOLS_URL}`, ''].join('\n');
const posix = (p: string): string => p.replace(/\\/g, '/');
const TEST_SCRIPT = JSON.stringify({ scripts: { test: 'vitest run' } });

interface Found {
  key: string;
  value: unknown;
  evidence: string;
}

/** A copy of the pair whose tools clone tracks `files` at its default tip (committed and pushed to its remote). */
function pair(files: Record<string, string>): Repos {
  const r = reposCopy();
  writeFileSync(join(r.svc, 'accord', 'config.yml'), NO_TESTS);
  writeFiles(r.tools, files);
  r.git(r.tools, 'add', '-A');
  r.git(r.tools, 'commit', '-q', '-m', 'build files');
  r.git(r.tools, 'push', '-q', 'origin', 'main');
  return r;
}

/** The proposals of the git area for `repos`, and the git calls made in the tools clone while they were read. */
async function proposals(r: Repos): Promise<{ found: Found[]; inTools: string[][] }> {
  const calls: { args: string[]; cwd: string }[] = [];
  spawnLog.calls = [];
  spawnLog.on = true;
  spawnLog.fail = (args, options) => {
    calls.push({ args: [...args], cwd: posix(options?.cwd ?? '').toLowerCase() });
    return false;
  };
  let out: Awaited<ReturnType<typeof run>>;
  try {
    out = await run(['config', 'areas', 'git', '--json'], r.svc);
  } finally {
    spawnLog.on = false;
    spawnLog.fail = undefined;
  }
  expect([out.code, out.err]).toEqual([0, '']);
  const areas = (JSON.parse(out.out) as { areas: { id: string; keys: { key: string; proposals: Found[] }[] }[] }).areas;
  const found = areas.find((a) => a.id === 'git')?.keys.find((k) => k.key === 'repos')?.proposals ?? [];
  const tools = posix(r.tools).toLowerCase();
  return { found, inTools: calls.filter((c) => c.cwd === tools).map((c) => c.args) };
}

/** The folders `ls-tree` listed in the clone, in the order they were asked (the root listing has no path argument). */
const listed = (calls: string[][]): string[] => calls.filter((a) => a[0] === 'ls-tree' && a.length > 3).map((a) => a[a.length - 1]);

// the tracer: one workspace folder through every layer, from the workspace file to the printed proposal
it('risk:regression a root package.json with workspaces and no test script is offered npm test from the folder the workspace names', async () => {
  const r = pair({
    'package.json': JSON.stringify({ name: 'mono', workspaces: ['packages/*'] }),
    'packages/api/package.json': TEST_SCRIPT,
    'packages/docs/README.md': 'docs\n',
  });
  const { found } = await proposals(r);
  expect(found).toEqual([{ key: 'repos.tools.tests', value: 'npm test', evidence: 'tools tracks packages/api/package.json' }]);
});

it('risk:regression workspaces given as an object with packages are read the same way', async () => {
  const r = pair({ 'package.json': JSON.stringify({ workspaces: { packages: ['apps/web'] } }), 'apps/web/package.json': TEST_SCRIPT });
  expect((await proposals(r)).found).toEqual([{ key: 'repos.tools.tests', value: 'npm test', evidence: 'tools tracks apps/web/package.json' }]);
});

it('risk:regression pnpm-workspace.yaml folders and the project lines of a .sln are both read, and the table order picks dotnet test', async () => {
  const r = pair({
    'pnpm-workspace.yaml': "packages:\n  - 'apps/web'\n",
    'apps/web/package.json': TEST_SCRIPT,
    'Tools.sln': ['Microsoft Visual Studio Solution File', 'Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "App", "src/App/App.csproj", "{1}"', ''].join('\n'),
    'src/App/App.csproj': '<Project />\n',
  });
  const { found, inTools } = await proposals(r);
  expect(found).toEqual([{ key: 'repos.tools.tests', value: 'dotnet test', evidence: 'tools tracks Tools.sln' }]);
  // the root `.sln` already says dotnet; both folders were still read, each by one listing of its own
  expect(listed(inTools)).toEqual(expect.arrayContaining(['apps/web/', 'src/App/']));
});

it('risk:regression a .sln written with backslashes names its project folders too, read as folders of the clone', async () => {
  const r = pair({
    'App.sln': 'Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "App", "src\\App\\App.csproj", "{1}"\r\n',
    'src/App/App.csproj': '<Project />\n',
  });
  const { found, inTools } = await proposals(r);
  expect(found).toEqual([{ key: 'repos.tools.tests', value: 'dotnet test', evidence: 'tools tracks App.sln' }]);
  expect(listed(inTools)).toEqual(['src/App/']);
});

it('risk:regression workspace folders are read in the order the file lists them, a repeated one once, and the first folder wins within one table row', async () => {
  const r = pair({
    'package.json': JSON.stringify({ workspaces: ['b', 'a', 'b'] }),
    'a/go.mod': 'module a\n',
    'b/go.mod': 'module b\n',
  });
  const { found, inTools } = await proposals(r);
  expect(listed(inTools)).toEqual(['b/', 'a/']);
  expect(found).toEqual([{ key: 'repos.tools.tests', value: 'go test ./...', evidence: 'tools tracks b/go.mod' }]);
  // a dotnet row in the first folder beats an npm row in the second, as the table order says
  const mixed = pair({
    'package.json': JSON.stringify({ workspaces: ['one', 'two'] }),
    'one/One.csproj': '<Project />\n',
    'two/package.json': TEST_SCRIPT,
  });
  expect((await proposals(mixed)).found).toEqual([{ key: 'repos.tools.tests', value: 'dotnet test', evidence: 'tools tracks one/One.csproj' }]);
});

it('risk:security a workspace entry that leaves the clone, is absolute, holds a backslash or asks for a deep scan is never opened', async () => {
  const r = pair({
    'package.json': JSON.stringify({ workspaces: ['../x', '/abs', 'a\\b', 'deep/**', '-flag', 'C:/drive', 'a/../../b', 'ok'] }),
    'deep/inner/go.mod': 'module deep\n',
    'ok/readme.txt': 'no build file\n',
  });
  const { found, inTools } = await proposals(r);
  expect(found).toEqual([]);
  // only the safe entry was listed; nothing else in any git argument names an unsafe folder
  expect(listed(inTools)).toEqual(['ok/']);
  const text = inTools.flat().join('\n');
  for (const bad of ['../x', '/abs', 'a\\b', 'deep', '-flag', 'C:/drive']) expect(text).not.toContain(bad);
});
