// The closing line of the pull request body of a GitHub Issues ticket: `accord pr` appends `Fixes <repo>#<n>` or `Refs <repo>#<n>` as the last line of the body file, whatever built the body.
// Real git in tmp sandboxes; `accord pr` never calls `gh`, so the fake below only proves that nothing here reaches it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { REPOS_FROM } from '@accord-dev/accord-core';
import { CONFIG, laneTicket, PLAN } from '../../../test/helpers/lane.js';
import { claimedUnder, cleanup, commitAll, commitMsg, gitRun, makeLaneRepo, run, trustAllow, writeFiles } from './helpers/repo.js';
import { REPOS_CONFIG, reposCopy, useRepoSandboxes, type Repos } from './helpers/repos.js';

// The release PR runs the CLI at 0.34.0, which these tests predate: they judge a ticket claimed before the Phase 17 cut-offs, so the running release is pinned to the one before.
vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.33.1' } };
});

const gh = vi.hoisted(() => ({ calls: [] as string[][] }));
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFileSync: (file: string, args: string[], opts: unknown) => {
      if (file !== 'gh') return (actual.execFileSync as unknown as (...a: unknown[]) => unknown)(file, args, opts);
      gh.calls.push(args);
      throw new Error('accord pr must not call gh');
    },
  };
});

useRepoSandboxes();
const dirs: string[] = [];
afterEach(() => {
  expect(gh.calls).toEqual([]);
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const GITHUB_CONFIG = CONFIG.replace('  adapter: none', '  adapter: github-issues\n  repo: o/r');
const TRACKED = (issue: string): string[] => [`tracker: { github-issues: "${issue}" }`];
const PRINTABLE = /^[\x20-\x7e]*$/;

/** A sandbox with T-1 linked to issue 7 of o/r, `origin/main` at its fixture commit. `extra` adds or replaces files. */
function sandbox(extra: Record<string, string> = {}, frontmatter: string[] = TRACKED('7'), config = GITHUB_CONFIG): { repo: string; base: string } {
  const repo = makeLaneRepo({ 'accord/config.yml': config, 'accord/tickets/T-1.md': laneTicket('T-1', { frontmatter }), ...extra });
  dirs.push(repo);
  const base = commitAll(repo);
  gitRun(repo, 'update-ref', 'refs/remotes/origin/main', base);
  return { repo, base };
}

const bodyFile = (repo: string, id = 'T-1'): string => join(repo, '.git', `accord-pr-${id}.md`);
const lastLine = (text: string): string => text.trimEnd().split('\n').pop() ?? '';
const closingLines = (text: string): string[] => text.split('\n').filter((l) => /^(Fixes|Refs) /.test(l));

it('risk:regression accord pr of an unsliced GitHub Issues ticket writes a body whose last line is Fixes o/r#7', async () => {
  const { repo } = sandbox({ '.github/pull_request_template.md': ['## Description', '', '## Acceptance criteria', ''].join('\n') });
  const r = await run(['pr', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  const file = /^body-file: (.+)$/m.exec(r.out)?.[1] ?? '';
  expect(file).not.toBe('');
  const body = readFileSync(file, 'utf8');
  expect(lastLine(body)).toBe('Fixes o/r#7');
  expect(body.endsWith('\n\nFixes o/r#7\n')).toBe(true);
  expect(body.split('\n').filter((l) => l === 'Fixes o/r#7')).toHaveLength(1);
  expect(r.err).not.toContain('warning: tracker');
}, 120_000);

it('risk:regression accord pr of today\'s body and of a ticket under another adapter: the list gets the line, adapter none gets none', async () => {
  const { repo, base } = sandbox();
  gitRun(repo, 'switch', '-q', '-c', 't/T-1', base);
  commitMsg(repo, 'claim: T-1', undefined, true);
  const r = await run(['pr', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain('template: none\n');
  expect(readFileSync(bodyFile(repo), 'utf8')).toBe('- claim: T-1\n\nFixes o/r#7\n');

  const none = sandbox({}, TRACKED('7'), CONFIG);
  const plain = await run(['pr', 'T-1'], none.repo);
  expect(plain.code, plain.out + plain.err).toBe(0);
  expect(closingLines(readFileSync(bodyFile(none.repo), 'utf8'))).toEqual([]);
}, 120_000);

// Slices. Three slices of one plan, each on the branch `accord pr --slice` expects.
const BODY_3 = laneTicket('T-1').replace(
  '    Then the cell is quoted\n```',
  ['    Then the cell is quoted', '', '  @ac-3 @test:export#third', '  Scenario: a third thing', '    Given a report', '    When the owner exports it', '    Then a third thing happens', '```'].join('\n'),
);
const THREE = PLAN + ['## Slice 1: Writer', 'tasks: 1', 'covers: @ac-1', '', '## Slice 2: Escaping', 'tasks: 1', 'covers: @ac-2', '', '## Slice 3: Third', 'tasks: 1', 'covers: @ac-3', ''].join('\n');

function threeSlices(): string {
  const body = BODY_3.replace('id: "T-1"', 'id: "T-1"\ntracker: { github-issues: "7" }');
  const { repo } = sandbox({ 'accord/tickets/T-1.md': body, 'accord/tickets/T-1/plan.md': THREE });
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  commitMsg(repo, 'claim: T-1', undefined, true);
  writeFiles(repo, { 'src/one.ts': 'export const one = 1;\n' });
  commitMsg(repo, 'feat: slice one');
  gitRun(repo, 'switch', '-q', '-c', 'slice/T-1/2');
  writeFiles(repo, { 'src/two.ts': 'export const two = 2;\n' });
  commitMsg(repo, 'feat: slice two');
  gitRun(repo, 'switch', '-q', '-c', 'slice/T-1/3');
  writeFiles(repo, { 'src/three.ts': 'export const three = 3;\n' });
  commitMsg(repo, 'feat: slice three');
  return repo;
}

it('risk:regression accord pr T-1 --slice 1 and 2 of three end with Refs o/r#7 and --slice 3 with Fixes o/r#7', async () => {
  const repo = threeSlices();
  for (const [n, line] of [['1', 'Refs o/r#7'], ['2', 'Refs o/r#7'], ['3', 'Fixes o/r#7']] as const) {
    const r = await run(['pr', 'T-1', '--slice', n], repo);
    expect(r.code, r.out + r.err).toBe(0);
    const body = readFileSync(bodyFile(repo), 'utf8');
    expect(body.startsWith(`Slice ${n} of 3\n`), `slice ${n}`).toBe(true);
    expect(lastLine(body), `slice ${n}`).toBe(line);
    expect(closingLines(body), `slice ${n}`).toEqual([line]);
  }
}, 180_000);

it('risk:regression an epic and a queued draft refer to the issue and never close it', async () => {
  const epic = ['---', 'id: "E-1"', 'title: "Reporting"', 'type: epic', 'status: draft', 'lane: L', 'ui: false', 'tracker: { github-issues: "7" }', '---', '', '## Intent', 'Teams see every export in one place.', ''].join('\n');
  const { repo, base } = sandbox({ 'accord/tickets/E-2.md': epic.replace('E-1', 'E-2') });
  // an epic of the checkout
  const checkedOut = await run(['pr', 'E-2'], repo);
  expect(checkedOut.code, checkedOut.out + checkedOut.err).toBe(0);
  expect(readFileSync(bodyFile(repo, 'E-2'), 'utf8')).toBe('Teams see every export in one place.\n\nRefs o/r#7\n');
  // a story and an epic that only a backlog branch holds
  gitRun(repo, 'switch', '-q', '-c', 'backlog/Q-1-2026-12-06', base);
  writeFiles(repo, { 'accord/tickets/E-1.md': epic, 'accord/tickets/Q-1.md': laneTicket('Q-1', { lane: 'S', body: '## Understood\nA queued story.\n\n## Done when\nIt is queued.\n', frontmatter: ['status: draft', ...TRACKED('7')] }) });
  commitMsg(repo, 'backlog: queue E-1 and Q-1');
  gitRun(repo, 'switch', '-q', '-');
  for (const id of ['E-1', 'Q-1']) {
    const r = await run(['pr', id], repo);
    expect(r.code, r.out + r.err).toBe(0);
    const body = readFileSync(bodyFile(repo, id), 'utf8');
    expect(lastLine(body), id).toBe('Refs o/r#7');
    expect(closingLines(body), id).toEqual(['Refs o/r#7']);
  }
}, 180_000);

// A body from a trusted pr.command
const SCRIPT_CONFIG = GITHUB_CONFIG + 'pr:\n  command: node scripts/pr.mjs\n';
const script = (text: string): string => `process.stdout.write(${JSON.stringify(text)});\n`;

it('risk:regression a body from a trusted pr.command gets the line once, also when the script printed it itself', async () => {
  for (const [printed, expected] of [
    ['Title of the script\nBody line\n', 'Body line\n\nFixes o/r#7\n'],
    ['Title of the script\nBody line\n\nFixes o/r#7\n', 'Body line\n\nFixes o/r#7\n'],
  ] as const) {
    const { repo } = sandbox({ 'accord/config.yml': SCRIPT_CONFIG, 'scripts/pr.mjs': script(printed) });
    expect((await trustAllow(repo, ['pr.command'])).code).toBe(0);
    const r = await run(['pr', 'T-1'], repo);
    expect(r.code, r.out + r.err).toBe(0);
    expect(r.out).toContain('script: pr.command\n');
    expect(readFileSync(bodyFile(repo), 'utf8')).toBe(expected);
  }
}, 180_000);

it('risk:security a tracker value that holds a newline and a second closing keyword adds no line, warns once on stderr and exits 0', async () => {
  const { repo } = sandbox({}, ['tracker: { github-issues: "7\\nFixes evil/z#9" }']);
  const r = await run(['pr', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  const body = readFileSync(bodyFile(repo), 'utf8');
  expect(closingLines(body)).toEqual([]);
  expect(body).not.toContain('evil');
  const warnings = r.err.split('\n').filter((l) => l.startsWith('warning: tracker:'));
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toMatch(PRINTABLE);
  expect(warnings[0]).not.toContain('evil');
  for (const line of r.err.split('\n')) expect(line).toMatch(PRINTABLE);
}, 120_000);

// A slice built in another repository. The slice `ST-9` plans in `tools` is its first; the last slice stays here, the only shape the plan gate passes.
const CLAIM = 't/ST-9';
const task = (n: number, files: string): string => `## Task ${n}: Step ${n}\ncovers: @ac-${n}\nfiles: ${files}\nverify: export#step-${n} (@ac-${n})\nafter: none\nDo step ${n}.\n`;
const slice = (n: number, repo?: string): string => `## Slice ${n}: Part ${n}\n${repo === undefined ? '' : `repo: ${repo}\n`}tasks: ${n}\ncovers: @ac-${n}\n`;

/** ST-9 of the `svc` clone linked to issue 7 of o/r, claimed, approved and planned: slice 1 in `tools`, slice 2 here. */
async function planned(r: Repos): Promise<void> {
  writeFiles(r.svc, { 'accord/config.yml': REPOS_CONFIG.replace('  adapter: none', '  adapter: github-issues\n  repo: o/r'), 'accord/tickets/ST-9.md': laneTicket('ST-9', { frontmatter: TRACKED('7') }) });
  commitAll(r.svc);
  r.git(r.svc, 'switch', '-q', '-c', CLAIM);
  claimedUnder(r.svc, REPOS_FROM, 'ST-9');
  expect((await run(['approve', 'ST-9'], r.svc)).code).toBe(0);
  writeFiles(r.svc, { 'src/svc.ts': 'export const svc = 1;\n' });
  const base = commitAll(r.svc);
  const toolsSha = r.git(r.tools, 'rev-parse', 'refs/remotes/origin/main').trim();
  const text = ['---', `baseline: ${base}`, `baseline_tools: ${toolsSha}`, '---', '', '# Plan', '', task(1, 'tools:src/Tools.cs'), task(2, 'src/svc.ts'), slice(1, 'tools'), slice(2)].join('\n');
  writeFiles(r.svc, { 'accord/tickets/ST-9/plan.md': text });
  commitAll(r.svc);
  expect((await run(['repos', 'set', 'tools', r.tools], r.svc)).code).toBe(0);
}

it('risk:regression the pull request of a slice built in another repository ends with Refs o/r#7 and the last slice here with Fixes o/r#7', async () => {
  const r = reposCopy();
  await planned(r);
  const there = await run(['pr', 'ST-9', '--slice', '1'], r.svc);
  expect(there.code, there.out + there.err).toBe(0);
  expect(there.out).toContain('template: none (another repository)\n');
  // a slice built in another repository reads each repository's visibility once and looks this repository's pull request up; the refused answers read as the worse case, and nothing else calls gh
  expect(gh.calls).toEqual([['repo', 'view', '--json', 'isPrivate'], ['repo', 'view', 'acme/tools', '--json', 'isPrivate'], ['pr', 'list', '--head', CLAIM, '--json', 'url', '--limit', '1']]);
  gh.calls.length = 0;
  const other = readFileSync(join(r.svc, '.git', 'accord-pr-ST-9.md'), 'utf8');
  expect(other).toContain('Deploy order:\n1. tools (slice 1)\n2. this repository (slice 2)\n');
  expect(other.endsWith('\n\nRefs o/r#7\n')).toBe(true);
  expect(closingLines(other)).toEqual(['Refs o/r#7']);

  // the fixture's ticket is read under the new rules (claimed under 0.22.0 on a default branch pinned higher): its one outside file carries a Ruling (#523)
  writeFiles(r.svc, { 'accord/tickets/ST-9/ledger.md': ['## Rulings', '- Ruling: `accord/config.yml` the fixture pin — fixture — none', ''].join('\n') });
  commitAll(r.svc);
  const here = await run(['pr', 'ST-9', '--slice', '2'], r.svc);
  expect(here.code, here.out + here.err).toBe(0);
  const last = readFileSync(join(r.svc, '.git', 'accord-pr-ST-9.md'), 'utf8');
  expect(closingLines(last)).toEqual(['Fixes o/r#7']);
}, 180_000);
