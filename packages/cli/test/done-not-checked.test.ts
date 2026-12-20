// A test id of a repository that keeps no test report is shown as not checked, never as passed, and does not block: `accord gate done <id>` prints one line per such repository listing the
// `@test:<name>:<id>` tags it could not look up, and the line moves no verdict and no exit code. With `repos.<name>.report` declared nothing is printed. Real git in two sibling clones (helpers/repos.ts).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { junit, REPORT } from '../../../test/helpers/lane.js';
import { commitAll, run, writeFiles } from './helpers/repo.js';
import { builtInTools, ONE_TOOLS_TASK, plannedTools, TOOLS_AFFECTED } from './helpers/repos-build.js';
import { reposCopy, useRepoSandboxes, type Repos } from './helpers/repos.js';

useRepoSandboxes();

const LINE = 'tools: not checked (repos.tools.report is not set): @test:tools:login-ok';
const MERGED = 'c'.repeat(40);
const TESTS = 'node -e "process.exit(0)"';

interface Finding {
  rule: string;
  level: string;
  reason: string;
}

/** ST-9 planned with one slice in tools, its first criterion tagged `@test:tools:login-ok`, the tools worktree built in, and verification.md holding the tools record (complete unless `section` is false). */
async function ticketOf(r: Repos, o: { report: boolean; section?: boolean }): Promise<void> {
  await plannedTools(r, ONE_TOOLS_TASK, o.report ? [TOOLS_AFFECTED, '    report: build/junit.xml'] : [TOOLS_AFFECTED]);
  const head = await builtInTools(r);
  const file = join(r.svc, 'accord', 'tickets', 'ST-9.md');
  writeFiles(r.svc, { 'accord/tickets/ST-9.md': readFileSync(file, 'utf8').replace('  @ac-1\n', '  @ac-1 @test:tools:login-ok\n') });
  const lines = ['---', 'ticket: "ST-9"', `commit: "${'e'.repeat(40)}"`, 'reviewed_on: "2026-11-27"', '---', '', '## @ac-1 step one', '', 'Result: pass', '', 'Evidence: the tools case passed.', ''];
  const section = ['## Repository tools', `Suite: passed ${TESTS}`, 'Slice: 1', 'PR: #41', `Verified head: ${head}`, `Merged: ${MERGED}`, ''];
  // this repository's own report is loaded, so a tag of this repository would be looked up in it
  writeFiles(r.svc, { [REPORT]: junit({ 'export#writes-csv': 'passed', 'export#escapes-commas': 'passed' }) });
  writeFiles(r.svc, { 'accord/tickets/ST-9/verification.md': [...lines, ...(o.section === false ? [] : section)].join('\n') });
  commitAll(r.svc, 'tag and record');
}

/** `gate done ST-9`: the exit code, stdout, and the findings of the same run read with `--json`. */
async function gate(r: Repos): Promise<{ code: number; out: string; findings: Finding[] }> {
  const text = await run(['gate', 'done', 'ST-9'], r.svc);
  const json = await run(['gate', 'done', 'ST-9', '--json'], r.svc);
  expect(json.out, json.err).not.toContain(LINE);
  return { code: text.code, out: text.out, findings: (JSON.parse(json.out) as { findings: Finding[] }).findings };
}
const errors = (f: Finding[]): string[] => f.filter((x) => x.level === 'error').map((x) => x.rule);
const ofTests = (f: Finding[]): Finding[] => f.filter((x) => x.rule === 'gate.test-unknown' || x.rule === 'gate.test-not-passed');

it('risk:regression a tools tag with no repos.tools.report prints the not checked line, raises no finding of its own and leaves the exit code to the other findings', async () => {
  const none = reposCopy();
  await ticketOf(none, { report: false });
  const res = await gate(none);
  expect(res.out).toContain(LINE + '\n');
  expect(res.out.match(/not checked/g)).toHaveLength(1);
  expect(ofTests(res.findings)).toEqual([]);
  // the same ticket with the report declared is the control: the other findings, and so the exit code, are the same
  const declared = reposCopy();
  await ticketOf(declared, { report: true });
  const control = await gate(declared);
  expect(errors(res.findings)).toEqual(errors(control.findings));
  expect(res.code).toBe(control.code);
  expect(res.code).toBe(errors(res.findings).length === 0 ? 0 : 1);
}, 240_000);

it('risk:regression with repos.tools.report declared the tag is not listed as not checked, and a record that does not stand for it refuses as before', async () => {
  const r = reposCopy();
  await ticketOf(r, { report: true });
  const complete = await gate(r);
  expect(complete.out).not.toContain('not checked');
  expect(ofTests(complete.findings)).toEqual([]);
  const bare = reposCopy();
  await ticketOf(bare, { report: true, section: false });
  const refused = await gate(bare);
  expect(refused.out).not.toContain('not checked');
  expect(ofTests(refused.findings).map((f) => f.rule)).toEqual(['gate.test-unknown']);
  expect(refused.code).toBe(1);
}, 240_000);

it('risk:regression a ticket with another real problem still fails, and the not checked line still prints beside it', async () => {
  const r = reposCopy();
  await ticketOf(r, { report: false, section: false });
  const res = await gate(r);
  expect(res.code).toBe(1);
  expect(res.out).toContain(LINE + '\n');
  expect(errors(res.findings)).toContain('gate.repo-record-missing');
}, 120_000);
