// `accord task-done` for a task built in another repository whose `repos.<name>.report` is not set records the task and prints the not checked line for the `@test:<name>:<id>` tags it wrote; it never refuses for want of
// a report. With the report declared its checks apply as before and nothing is listed as not checked. Real git in two sibling clones (helpers/repos.ts).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { REPOS_FROM } from '@accord-dev/accord-core';
import { run } from './helpers/repo.js';
import { builtInTools, junitInTools, ONE_TOOLS_TASK, plannedTools, TOOLS_AFFECTED } from './helpers/repos-build.js';
import { reposCopy, useRepoSandboxes } from './helpers/repos.js';

useRepoSandboxes();

const LINE = 'tools: not checked (repos.tools.report is not set): @test:tools:Tools.Tests#adds\n';
const REPORT_LINE = '    report: build/junit.xml';

it('risk:regression a task of tools with no repos.tools.report is recorded, and the not checked line names the tag it wrote', async () => {
  const r = reposCopy();
  await plannedTools(r, ONE_TOOLS_TASK);
  const head = await builtInTools(r);
  const res = await run(['task-done', 'ST-9', '1'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(res.out).toContain(`recorded task 1 done at ${head.slice(0, 12)} in accord/tickets/ST-9/ledger.md\n`);
  expect(res.out).toContain(LINE);
  expect(res.out.match(/not checked/g)).toHaveLength(1);
  expect(readFileSync(join(r.svc, 'accord', 'tickets', 'ST-9.md'), 'utf8')).toMatch(/@ac-1 @test:tools:Tools\.Tests#adds/);
}, 120_000);

it('risk:regression with repos.tools.report declared nothing is listed as not checked, and a case recorded failed in that report still refuses', async () => {
  const r = reposCopy();
  // claimed with the ruleset line a claim writes, so task 1 is judged on passing tests, as task-done-repos does
  await plannedTools(r, ONE_TOOLS_TASK, [TOOLS_AFFECTED, REPORT_LINE], undefined, REPOS_FROM);
  await builtInTools(r);
  junitInTools(r, { 'Tools.Tests#adds': 'failed' });
  const refused = await run(['task-done', 'ST-9', '1'], r.svc);
  expect(refused.code, refused.out + refused.err).toBe(1);
  expect(refused.out).toContain('Tools.Tests#adds is recorded failed in tools:build/junit.xml');
  expect(refused.out).not.toContain('not checked');
  expect(existsSync(join(r.svc, 'accord', 'tickets', 'ST-9', 'ledger.md')) ? readFileSync(join(r.svc, 'accord', 'tickets', 'ST-9', 'ledger.md'), 'utf8') : '').not.toContain('- task 1');
  junitInTools(r, { 'Tools.Tests#adds': 'passed' });
  const done = await run(['task-done', 'ST-9', '1'], r.svc);
  expect(done.code, done.out + done.err).toBe(0);
  expect(done.out).not.toContain('not checked');
}, 180_000);
