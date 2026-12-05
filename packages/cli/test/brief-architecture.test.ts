// Phase 10.1.1 D-19 (amended, widened): `accord brief <id> <n>` prints `Architecture command: <command>` after its test command lines when the config of the task's repository sets one:
// `tests.architecture` for a task of this repository, `repos.<name>.architecture` (declared in THIS repository's config, never read from the other repository) for a task of another one.
// With the key unset the brief is what it was. The CLI prints the command and runs nothing.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { REPORT, RUNNING } from '../../../test/helpers/lane.js';
import { claimedUnder, cleanup, commitAll, makeLaneRepo, run } from './helpers/repo.js';
import { ONE_TOOLS_TASK, plannedTools, slice, task, TOOLS_AFFECTED } from './helpers/repos-build.js';
import { reposCopy, useRepoSandboxes } from './helpers/repos.js';

useRepoSandboxes();

const LINE = 'Architecture command: npm run test:arch\n';
const TOOLS_LINE = 'Architecture command: node -e "process.exit(0)" arch\n';
const TOOLS_ARCH = '    architecture: node -e "process.exit(0)" arch';
const ONLY = 'This is the only test command the executor runs for this task.\n';

const repos: string[] = [];
afterEach(() => {
  while (repos.length > 0) cleanup(repos.pop() as string);
});

/** A lane M sandbox at the running release, its config holding `tests.affected` and `tests.architecture` when given. */
function laneRepo(architecture: string | undefined): string {
  const arch = architecture === undefined ? '' : `  architecture: ${architecture}\n`;
  const config = [`accord: "${RUNNING}"`, 'profile: build', 'tracker:', '  adapter: none', 'design:', '  tokens: ""', 'roles: [ba, dev]', 'runtimes: [claude]', 'tests:', `  report: ${REPORT}`, '  affected: "npx vitest run {files}"', arch + 'review:', '  mode: outcome', ''].join('\n');
  const repo = makeLaneRepo({ 'accord/config.yml': config });
  repos.push(repo);
  claimedUnder(repo, RUNNING);
  return repo;
}

const normal = (out: string): string => out.replace(/^Work dir: .*$/m, 'Work dir: X').replace(/^Report file: .*$/m, 'Report file: X');

it('risk:regression the brief of a task of this repository prints the architecture command once, after the Test command line and its note (D-19)', async () => {
  const repo = laneRepo('npm run test:arch');
  const r = await run(['brief', 'T-1', '1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out.split(LINE)).toHaveLength(2);
  expect(r.out).toContain('Test command: npx vitest run src/export.ts\n' + ONLY + LINE);
}, 120_000);

it('risk:regression the brief with tests.architecture unset holds no Architecture command text and equals the set brief with its line removed (D-19)', async () => {
  const set = await run(['brief', 'T-1', '1'], laneRepo('npm run test:arch'));
  const unset = await run(['brief', 'T-1', '1'], laneRepo(undefined));
  expect(set.code, set.out + set.err).toBe(0);
  expect(unset.code, unset.out + unset.err).toBe(0);
  expect(unset.out).not.toContain('Architecture command:');
  expect(normal(unset.out)).toBe(normal(set.out).replace(LINE, ''));
}, 120_000);

it('risk:regression the brief of a task of tools prints repos.tools.architecture once, after the tools Test command line and its note, never tests.architecture (D-19 widened)', async () => {
  const r = reposCopy();
  await plannedTools(r, ONE_TOOLS_TASK, [TOOLS_AFFECTED, TOOLS_ARCH]);
  // this repository's own tests.architecture is set too: a task of tools must not print it
  const file = join(r.svc, 'accord', 'config.yml');
  writeFileSync(file, readFileSync(file, 'utf8').replace(`  report: ${REPORT}\n`, `  report: ${REPORT}\n  architecture: npm run test:arch\n`));
  commitAll(r.svc);
  expect((await run(['worktree', 'slice', 'ST-9', '1'], r.svc)).code).toBe(0);
  const res = await run(['brief', 'ST-9', '1'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(res.out.split(TOOLS_LINE)).toHaveLength(2);
  expect(res.out).toContain('Test command: node -e "process.exit(0)" src/Tools.cs\n' + ONLY + TOOLS_LINE);
  expect(res.out).not.toContain(LINE);
}, 120_000);

it('risk:regression the brief of a task of tools holds no Architecture command text when repos.tools.architecture is unset, and a task of this repository never prints a repos architecture (D-19 widened)', async () => {
  const r = reposCopy();
  const two = [task(1, 'tools:src/Tools.cs', 'Tools.Tests#adds'), task(2, 'src/svc.ts', 'export#writes-csv'), slice(1, '1', 'tools'), slice(2, '2')].join('\n');
  await plannedTools(r, two, [TOOLS_AFFECTED, TOOLS_ARCH]);
  expect((await run(['worktree', 'slice', 'ST-9', '2'], r.svc)).code).toBe(0);
  const here = await run(['brief', 'ST-9', '2'], r.svc);
  expect(here.code, here.out + here.err).toBe(0);
  expect(here.out).not.toContain('Architecture command:');
  const r2 = reposCopy();
  await plannedTools(r2, ONE_TOOLS_TASK);
  expect((await run(['worktree', 'slice', 'ST-9', '1'], r2.svc)).code).toBe(0);
  const res = await run(['brief', 'ST-9', '1'], r2.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(res.out).not.toContain('Architecture command:');
}, 120_000);
