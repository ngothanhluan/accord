// The `ui.screenshots` command `accord init` proposes writes into the ticket's evidence folder through `ACCORD_EVIDENCE`, which the team's own `@ui` tests read. It must not hand that folder to the
// tool's own output argument (`--output`, `screenshotsFolder`): those tools clean their output folder before a run, which would delete evidence a person already attached to the ticket.
// A leading `NAME=value` does not start in PowerShell or cmd, so every proposal says to run it in Git Bash on Windows.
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
const NOTE = 'the command sets ACCORD_EVIDENCE the POSIX way, so on Windows run it in Git Bash';

it('risk:regression a package.json listing @playwright/test gives the ACCORD_EVIDENCE command, no --output, and the Git Bash note (11 IN-02)', async () => {
  const lines = await proposed({ 'package.json': pkg({ '@playwright/test': '1.50.0' }) });
  expect(lines).toEqual([`proposal: ui.screenshots = "ACCORD_EVIDENCE={dir} npx playwright test --grep @ui"  (evidence: package.json lists @playwright/test; ${NOTE})`]);
  expect(lines[0]).not.toContain('--output');
}, 60_000);

it('risk:regression cypress gives the ACCORD_EVIDENCE command, no screenshotsFolder, and the Git Bash note (11 IN-02)', async () => {
  const lines = await proposed({ 'package.json': pkg({ cypress: '13.0.0' }) });
  expect(lines).toEqual([`proposal: ui.screenshots = "ACCORD_EVIDENCE={dir} npx cypress run"  (evidence: package.json lists cypress; ${NOTE})`]);
  expect(lines[0]).not.toContain('screenshotsFolder');
}, 60_000);

it('risk:regression webdriverio with a tracked wdio.conf.ts keeps ACCORD_EVIDENCE and its evidence says to run it in Git Bash on Windows (11 IN-02)', async () => {
  const lines = await proposed({ 'package.json': pkg({ '@wdio/cli': '9.0.0' }), 'wdio.conf.ts': 'export const config = {};\n' });
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain('= "ACCORD_EVIDENCE={dir} npx wdio run ./wdio.conf.ts"');
  expect(lines[0]).toContain(NOTE);
  expect(lines[0]).not.toMatch(/--output|screenshotsFolder/);
}, 60_000);
