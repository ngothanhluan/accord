// GitHub #523 (item 3): `accord pr <id>` writes accord's part of the body between two marker lines that carry the head, lists every file outside the criteria and every CI edit with its Ruling, and refuses while one has none.
// Real git in tmp sandboxes; `gh` is never spawned. The running release is mocked as 0.34.0, the cut-off of the block.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { CONFIG, LANE_S_BODY, laneTicket, PLAN } from '../../../test/helpers/lane.js';
import { cloneOfOneBranch, runNamed } from './helpers/one-branch.js';
import { cleanup, commitAll, commitMsg, gitRun, makeLaneRepo, run, trustAllow, writeFiles } from './helpers/repo.js';
import { claimedRepo } from './helpers/review-budget.js';

vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.34.0' } };
});

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const BEGIN = /^<!-- accord:begin head=([0-9a-f]{40}) -->$/;
const END = '<!-- accord:end -->';
const LEDGER = 'accord/tickets/T-1/ledger.md';
const bodyFile = (repo: string, id = 'T-1'): string => join(repo, '.git', `accord-pr-${id}.md`);
const body = (repo: string, id = 'T-1'): string => readFileSync(bodyFile(repo, id), 'utf8');
const ruling = (path: string, what = 'holds the shared type'): string => `- Ruling: \`${path}\` ${what} — the plan did not foresee it — a second copy of the type`;
const ledger = (...rulings: string[]): string => ['# Ledger', '', '## Rulings', ...rulings, ''].join('\n');

/**
 * A lane M ticket T-1 on `t/T-1`, cut from a default branch (`origin/main`) that holds the fixture commit; `files` are committed on the branch together with the ledger text, when there is one.
 * The plan names `src/export.ts` only, so every other path is outside the criteria.
 */
function branch(files: Record<string, string>, ledgerText?: string, extra: Record<string, string> = {}): string {
  const repo = makeLaneRepo({ 'accord/config.yml': CONFIG, ...extra });
  dirs.push(repo);
  const base = commitAll(repo);
  gitRun(repo, 'update-ref', 'refs/remotes/origin/main', base);
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  writeFiles(repo, { 'src/export.ts': 'export const write = 2;\n', ...files, ...(ledgerText === undefined ? {} : { [LEDGER]: ledgerText }) });
  commitMsg(repo, 'feat: the csv writer');
  return repo;
}

const head = (repo: string): string => gitRun(repo, 'rev-parse', 'HEAD').trim();

it('risk:regression accord pr of a lane M ticket writes a body that opens with the begin line carrying HEAD, closes the block before the template sections, and keeps the closing tracker line last', async () => {
  const github = CONFIG.replace('  adapter: none', '  adapter: github-issues\n  repo: o/r');
  const repo = branch({}, undefined, {
    'accord/config.yml': github,
    'accord/tickets/T-1.md': laneTicket('T-1', { frontmatter: ['tracker: { github-issues: "7" }'] }),
    '.github/pull_request_template.md': ['## Description', '', '## Acceptance criteria', ''].join('\n'),
  });
  const r = await run(['pr', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  const lines = body(repo).split('\n');
  expect(BEGIN.exec(lines[0])?.[1]).toBe(head(repo));
  const end = lines.indexOf(END);
  expect(end).toBeGreaterThan(0);
  expect(lines.indexOf('## Description')).toBeGreaterThan(end);
  expect(lines.filter((l) => l.startsWith('<!-- accord:'))).toHaveLength(2);
  expect(body(repo).trimEnd().split('\n').pop()).toBe('Fixes o/r#7');
}, 120_000);

it('risk:compat a ticket claimed before 0.34.0 gets the body of today: no marker line, the commit list as it was', async () => {
  const repo = claimedRepo('0.33.1');
  dirs.push(repo);
  gitRun(repo, 'update-ref', 'refs/remotes/origin/main', gitRun(repo, 'rev-parse', 'main').trim());
  const r = await run(['pr', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(body(repo)).not.toContain('accord:');
  expect(body(repo)).toBe('- claim: T-1\n- pin\n- plan\n');
}, 120_000);

it('risk:regression a pr.command script body is stood after the block, a lane S ticket carries the block with no outside section, and a lane R ticket carries none', async () => {
  const config = CONFIG + 'pr:\n  command: node scripts/pr.mjs\n';
  const repo = branch({}, undefined, {
    'accord/config.yml': config,
    'scripts/pr.mjs': "process.stdout.write('ABC-12 Cart coupon\\nBody line\\n');\n",
    'accord/tickets/S-1.md': laneTicket('S-1', { lane: 'S', body: LANE_S_BODY }),
    'accord/tickets/R-1.md': laneTicket('R-1', { lane: 'R', body: '## Question\nWhich export format do teams use?\n\n## Timebox\n2 hours\n' }),
  });
  commitAll(repo);
  expect((await trustAllow(repo, ['pr.command'])).code).toBe(0);
  expect((await run(['pr', 'T-1'], repo)).code).toBe(0);
  expect(body(repo).split('\n')[0]).toMatch(BEGIN);
  expect(body(repo)).toMatch(/<!-- accord:end -->\n\nBody line\n$/);
  expect((await run(['pr', 'S-1'], repo)).code).toBe(0);
  expect(body(repo, 'S-1').split('\n')[0]).toMatch(BEGIN);
  expect(body(repo, 'S-1')).not.toContain('Outside the criteria');
  expect((await run(['pr', 'R-1'], repo)).code).toBe(0);
  expect(body(repo, 'R-1')).not.toContain('accord:');
}, 180_000);

it('risk:regression the block lists each undeclared file and each changed CI file with the Ruling that names it, and the title and body-file lines are printed', async () => {
  const repo = branch(
    { 'src/extra.ts': 'export type T = 1;\n', '.github/workflows/ci.yml': 'name: ci\n' },
    ledger(ruling('src/extra.ts'), ruling('.github/workflows/ci.yml', 'adds the Linux job')),
  );
  const r = await run(['pr', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain('title: T-1: Export\n');
  expect(r.out).toContain('body-file: ');
  const text = body(repo);
  const block = text.slice(0, text.indexOf(END));
  expect(block).toContain('Outside the criteria\n');
  expect(block).toContain('- `.github/workflows/ci.yml` (CI) — Ruling: `.github/workflows/ci.yml` adds the Linux job');
  expect(block).toContain('- `src/extra.ts` — Ruling: `src/extra.ts` holds the shared type');
  expect(block).not.toContain('src/export.ts');
}, 120_000);

it('risk:regression a CI file with no Ruling is refused: exit 1, the file and the line to add are named, no title and no body-file line, no body file written', async () => {
  const repo = branch({ 'src/extra.ts': 'export type T = 1;\n', '.github/workflows/ci.yml': 'name: ci\n' }, ledger(ruling('src/extra.ts')));
  const r = await run(['pr', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(1);
  expect(r.out).toContain('refused: .github/workflows/ci.yml is a CI file and no Ruling in accord/tickets/T-1/ledger.md names it; add under ## Rulings: Ruling: `.github/workflows/ci.yml` <what changed> — <why> — <cost if wrong>');
  expect(r.out).not.toContain('src/extra.ts');
  expect(r.out).not.toContain('title:');
  expect(r.out).not.toContain('body-file:');
  expect(existsSync(bodyFile(repo))).toBe(false);
}, 120_000);

it('risk:regression an undeclared file with no Ruling is refused, and a name inside a longer word is no Ruling for it', async () => {
  const repo = branch({ 'src/extra.ts': 'export type T = 1;\n' }, ledger('- Ruling: src/extra.ts.bak was kept — x — y', '- Ruling: the file extra.ts is shared — x — y'));
  const r = await run(['pr', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(1);
  expect(r.out).toContain('refused: src/extra.ts is outside the criteria and no Ruling');
  expect(r.out).not.toContain('title:');
}, 120_000);

it('risk:regression a CI file the plan declares still needs a Ruling, and a pull request with no outside file has no section and no refusal', async () => {
  const declared = PLAN.replace('files: src/export.ts\nverify: export#escapes-commas', 'files: src/export.ts, .github/workflows/ci.yml\nverify: export#escapes-commas');
  const repo = branch({ '.github/workflows/ci.yml': 'name: ci\n' }, undefined, { 'accord/tickets/T-1/plan.md': declared });
  const refused = await run(['pr', 'T-1'], repo);
  expect(refused.code, refused.out + refused.err).toBe(1);
  expect(refused.out).toContain('refused: .github/workflows/ci.yml is a CI file');
  writeFiles(repo, { [LEDGER]: ledger(ruling('.github/workflows/ci.yml', 'adds the Linux job')) });
  const listed = await run(['pr', 'T-1'], repo);
  expect(listed.code, listed.out + listed.err).toBe(0);
  expect(body(repo)).toContain('- `.github/workflows/ci.yml` (CI) — Ruling:');

  const quiet = branch({});
  const none = await run(['pr', 'T-1'], quiet);
  expect(none.code, none.out + none.err).toBe(0);
  expect(body(quiet)).not.toContain('Outside the criteria');
}, 180_000);

it("risk:regression accord pr T-1 --slice 1 reads slice 1's range only: a file that only slice 2 changed is not listed, and an epic gets no section and no refusal", async () => {
  const slices = ['## Slice 1: Writer', 'tasks: 1', 'covers: @ac-1', '', '## Slice 2: Escaping', 'tasks: 2', 'covers: @ac-2', ''].join('\n');
  const repo = branch({ 'src/one.ts': 'export const one = 1;\n' }, ledger(ruling('src/one.ts')), { 'accord/tickets/T-1/plan.md': PLAN + slices });
  gitRun(repo, 'switch', '-q', '-c', 'slice/T-1/2');
  writeFiles(repo, { 'src/two.ts': 'export const two = 2;\n' });
  commitMsg(repo, 'feat: slice two');
  const one = await run(['pr', 'T-1', '--slice', '1'], repo);
  expect(one.code, one.out + one.err).toBe(0);
  expect(body(repo)).toContain('- `src/one.ts` — Ruling:');
  expect(body(repo)).not.toContain('src/two.ts');
  const two = await run(['pr', 'T-1', '--slice', '2'], repo);
  expect(two.code, two.out + two.err).toBe(1);
  expect(two.out).toContain('refused: src/two.ts is outside the criteria');
}, 180_000);

it('risk:security a file name and a Ruling text with an @mention are printed in a code span and escaped, so the body notifies nobody', async () => {
  const repo = branch({ 'src/@someone.ts': 'export const x = 1;\n' }, ledger('- Ruling: `src/@someone.ts` thanks @someone — <b>x</b> — y'));
  const r = await run(['pr', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  const block = body(repo).slice(0, body(repo).indexOf(END));
  expect(block).toContain('- `src/@someone.ts` — Ruling: `src/@someone.ts` thanks `@someone`');
  expect(block).not.toMatch(/(^|[^\\`])<b>/);
}, 120_000);

it('risk:regression a repository that declares pr.ci_paths has a change to a listed file or a file under a listed folder listed as CI and refused without a Ruling', async () => {
  const config = CONFIG + 'pr:\n  ci_paths: [ci/, Jenkinsfile]\n';
  const files = { 'Jenkinsfile': 'pipeline {}\n', 'ci/deploy.sh': 'echo deploy\n', 'cix/other.sh': 'echo other\n' };
  const repo = branch(files, ledger(ruling('Jenkinsfile', 'adds a stage'), ruling('cix/other.sh', 'is no CI')), { 'accord/config.yml': config });
  const refused = await run(['pr', 'T-1'], repo);
  expect(refused.code, refused.out + refused.err).toBe(1);
  expect(refused.out).toContain('refused: ci/deploy.sh is a CI file');
  expect(refused.out).not.toContain('Jenkinsfile');
  writeFiles(repo, { [LEDGER]: ledger(ruling('Jenkinsfile', 'adds a stage'), ruling('ci/deploy.sh', 'deploys the tool'), ruling('cix/other.sh', 'is no CI')) });
  const listed = await run(['pr', 'T-1'], repo);
  expect(listed.code, listed.out + listed.err).toBe(0);
  expect(body(repo)).toContain('- `Jenkinsfile` (CI) — Ruling:');
  expect(body(repo)).toContain('- `ci/deploy.sh` (CI) — Ruling:');
  expect(body(repo)).toContain('- `cix/other.sh` — Ruling:');
}, 180_000);

it('risk:security the schema refuses pr.ci_paths entries that climb out of the repository, are absolute or are no list, and config set stores a good one', async () => {
  const repo = branch({});
  for (const value of ['[../x]', '[/abs]', 'ci/', '[ci/, ci/]']) {
    const r = await run(['config', 'set', 'pr.ci_paths', value], repo);
    expect(r.code, `${value}: ${r.out}${r.err}`).toBe(2);
    expect(r.err).toContain('pr.ci_paths');
  }
  const ok = await run(['config', 'set', 'pr.ci_paths', '[ci/]'], repo);
  expect(ok.code, ok.out + ok.err).toBe(0);
  expect(readFileSync(join(repo, 'accord', 'config.yml'), 'utf8')).toMatch(/ci_paths:\s*\n?\s*(- ci\/|\[ci\/\])/);
}, 180_000);

it('risk:fail-open accord pr refuses, naming the git error and the fix, when the files of the pull request cannot be read, instead of building a body with no Outside the criteria section', async () => {
  const repo = branch({ '.github/workflows/deploy.yml': 'name: deploy\n' }, undefined, { '.github/pull_request_template.md': ['## Description', '', '## Rollout notes', ''].join('\n') });
  // a clone whose default branch is neither origin/HEAD, origin/main nor origin/master: the range cannot be built
  gitRun(repo, 'update-ref', '-d', 'refs/remotes/origin/main');
  const r = await run(['pr', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(1);
  expect(r.out).toMatch(/^refused: the files this pull request changes could not be read \(no default branch or slice range to compare with\)/m);
  expect(r.out).toContain('git remote set-head origin');
  expect(r.out).not.toContain('title:');
  expect(r.out).not.toContain('body-file:');
  expect(existsSync(bodyFile(repo))).toBe(false);
}, 120_000);

it('risk:regression the commands the refusal names, run as printed in a clone of one branch, let accord pr build the body', async () => {
  const files = { '.github/workflows/deploy.yml': 'name: deploy\n' };
  const template = { '.github/pull_request_template.md': ['## Description', '', '## Rollout notes', ''].join('\n') };
  const clone = cloneOfOneBranch(branch(files, ledger(ruling('.github/workflows/deploy.yml')), template), dirs);
  const r = await run(['pr', 'T-1'], clone);
  expect(r.code, r.out + r.err).toBe(1);
  runNamed(r.out, clone);
  const again = await run(['pr', 'T-1'], clone);
  expect(again.code, again.out + again.err).toBe(0);
}, 180_000);
