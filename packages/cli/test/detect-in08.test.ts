// Three small faults of the other-repository suite code, fixed together: the dot of the suite pattern was not escaped (a file named `xsln` read as a solution), a raw tab character sat in the source of
// detect.ts where a search could not find it, and the guard on a stored `repos.<name>.tests` let a C1 control character (U+0080 to U+009F) through to the terminal.
// Real git in the helpers/repos.ts pair of clones, no network; `gh` is intercepted (a recorded argv array, never a spawn) as in repos-status.test.ts.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { REPOS_FROM } from '@accord-dev/accord-core';
import { claimedUnder, commitAll, run, writeFiles } from './helpers/repo.js';
import { reposCopy, REPOS_CONFIG, TOOLS_URL, useRepoSandboxes } from './helpers/repos.js';
import type { Repos } from './helpers/repos.js';

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFileSync: (file: string, args: string[], opts: unknown) => {
      if (file === 'gh') throw new Error('no gh in this test: ' + args.join(' '));
      return (actual.execFileSync as unknown as (...a: unknown[]) => unknown)(file, args, opts);
    },
  };
});
useRepoSandboxes();

const NO_TESTS = CONFIG + ['repos:', '  tools:', `    remote: ${TOOLS_URL}`, ''].join('\n');

/** The proposals of the git area for `repos`, from a pair whose tools clone tracks `files` at its default tip. */
async function proposed(files: Record<string, string>): Promise<{ value: unknown; evidence: string }[]> {
  const r = reposCopy();
  writeFileSync(join(r.svc, 'accord', 'config.yml'), NO_TESTS);
  writeFiles(r.tools, files);
  r.git(r.tools, 'add', '-A');
  r.git(r.tools, 'commit', '-q', '-m', 'build files');
  r.git(r.tools, 'push', '-q', 'origin', 'main');
  const out = await run(['config', 'areas', 'git', '--json'], r.svc);
  expect([out.code, out.err]).toEqual([0, '']);
  const areas = (JSON.parse(out.out) as { areas: { id: string; keys: { key: string; proposals: { value: unknown; evidence: string }[] }[] }[] }).areas;
  return areas.find((a) => a.id === 'git')?.keys.find((k) => k.key === 'repos')?.proposals ?? [];
}

it('risk:regression a root file named xsln is no solution, while App.sln and a.csproj are', async () => {
  expect(await proposed({ xsln: 'not a solution\n' })).toEqual([]);
  expect(await proposed({ 'a.xcsproj': '<Project />\n' })).toEqual([]);
  expect(await proposed({ 'App.sln': 'sln\n' })).toEqual([{ key: 'repos.tools.tests', value: 'dotnet test', evidence: 'tools tracks App.sln' }]);
  expect(await proposed({ 'a.csproj': '<Project />\n' })).toEqual([{ key: 'repos.tools.tests', value: 'dotnet test', evidence: 'tools tracks a.csproj' }]);
});

/** ST-9 claimed and planned with one slice in tools, `tests` stored under `repos.tools.tests` in the main checkout's config. */
async function statusWith(tests: string): Promise<{ code: number; out: string }> {
  const r: Repos = reposCopy();
  writeFileSync(join(r.svc, 'accord', 'config.yml'), REPOS_CONFIG.replace('    tests: node -e "process.exit(0)"', `    tests: ${tests}`));
  r.git(r.svc, 'switch', '-q', '-c', 't/ST-9');
  claimedUnder(r.svc, REPOS_FROM, 'ST-9');
  expect((await run(['approve', 'ST-9'], r.svc)).code).toBe(0);
  writeFiles(r.svc, { 'src/svc.ts': 'export const svc = 1;\n' });
  const base = commitAll(r.svc);
  const toolsSha = r.git(r.tools, 'rev-parse', 'refs/remotes/origin/main').trim();
  const plan = [
    '---',
    `baseline: ${base}`,
    `baseline_tools: ${toolsSha}`,
    '---',
    '',
    '# Plan',
    '',
    '## Task 1: Step 1\ncovers: @ac-1\nfiles: tools:src/Tools.cs\nverify: export#step-1 (@ac-1)\nafter: none\nDo step 1.\n',
    '## Slice 1: Part 1\nrepo: tools\ntasks: 1\ncovers: @ac-1\n',
  ].join('\n');
  writeFiles(r.svc, { 'accord/tickets/ST-9/plan.md': plan });
  commitAll(r.svc);
  const res = await run(['repos', 'status', 'ST-9'], r.svc);
  return { code: res.code, out: res.out + res.err };
}

it('risk:security a stored suite with a C1 control character is unreadable and exit 2, while é and → still print', async () => {
  const bad = await statusWith('"echo a\\u0085b"');
  expect(bad.out).toContain('suite: unreadable - repos.tools.tests holds a control character');
  expect(bad.out).not.toContain('\u0085');
  expect(bad.code).toBe(2);
  const fine = await statusWith('"echo é →"');
  expect(fine.out).toContain('suite: echo é →');
  expect(fine.out).not.toContain('unreadable');
});

it('risk:regression no raw tab character is left in the source of detect.ts, where a search for a tab cannot find it', () => {
  const source = readFileSync(new URL('../src/load/detect.ts', import.meta.url));
  expect(source.includes(0x09)).toBe(false);
});
