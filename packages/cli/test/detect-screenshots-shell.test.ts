// The `ui.screenshots` command `accord init` proposes has to start in any Windows shell: PowerShell and cmd do not read a leading `NAME=value`. Playwright and Cypress take their own
// output folder argument, so their proposals carry no environment assignment; WebdriverIO has none, keeps the variable and says to run it in Git Bash on Windows.
// Real git, real init, one sandbox per case; the package.json is tracked, as the detector reads tracked files only.
import { afterEach, expect, it } from 'vitest';
import { cleanup, commitAll, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

/** The one `proposal: ui.screenshots` line `accord init` prints for a repository holding `files`, committed so `git ls-files` lists them. */
async function proposed(files: Record<string, string>): Promise<string[]> {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  writeFiles(repo, files);
  commitAll(repo);
  const { code, out } = await run(['init'], repo);
  expect(code).toBe(0);
  return out.split('\n').filter((l) => l.startsWith('proposal: ui.screenshots'));
}

const pkg = (deps: Record<string, string>): string => JSON.stringify({ name: 'fixture', devDependencies: deps }) + '\n';

it('risk:regression a package.json listing @playwright/test gives a proposal with the tool\'s own --output argument and no NAME=value (11 IN-02)', async () => {
  expect(await proposed({ 'package.json': pkg({ '@playwright/test': '1.50.0' }) })).toEqual([
    'proposal: ui.screenshots = "npx playwright test --grep @ui --output {dir}"  (evidence: package.json lists @playwright/test)',
  ]);
}, 60_000);

it('risk:regression cypress gives a proposal with --config screenshotsFolder and no NAME=value (11 IN-02)', async () => {
  const lines = await proposed({ 'package.json': pkg({ cypress: '13.0.0' }) });
  expect(lines).toEqual(['proposal: ui.screenshots = "npx cypress run --config screenshotsFolder={dir}"  (evidence: package.json lists cypress)']);
  for (const l of lines) expect(l).not.toMatch(/= "[A-Z_]+=/);
}, 60_000);

it('risk:regression webdriverio with a tracked wdio.conf.ts keeps ACCORD_EVIDENCE and its evidence says to run it in Git Bash on Windows (11 IN-02)', async () => {
  const lines = await proposed({ 'package.json': pkg({ '@wdio/cli': '9.0.0' }), 'wdio.conf.ts': 'export const config = {};\n' });
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain('= "ACCORD_EVIDENCE={dir} npx wdio run ./wdio.conf.ts"');
  expect(lines[0]).toContain('the command sets ACCORD_EVIDENCE the POSIX way, so on Windows run it in Git Bash');
}, 60_000);
