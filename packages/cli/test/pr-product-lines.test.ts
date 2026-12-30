// Phase 14 plan 13 (D-05, D-24): the body `accord pr` builds opens with every rule and glossary line the branch adds, changes or retires against its merge base, whatever made the body
// (template, script or today's list); on a sliced ticket it rides the last slice's pull request after the slice block. Real git in tmp sandboxes; `gh` is never spawned.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { productPrBlock, PRODUCT_PR_HEADING } from '@accord-dev/accord-core';
import { CONFIG, LANE_BODY, laneTicket, PLAN } from '../../../test/helpers/lane.js';
import { spawnLog } from './helpers/git-spawns.js';
import { cloneOfOneBranch, runNamed } from './helpers/one-branch.js';
import { cleanup, commitAll, commitMsg, gitRun, makeLaneRepo, run, trustAllow, writeFiles } from './helpers/repo.js';

vi.mock('node:child_process', async (orig) => (await import('./helpers/git-spawns.js')).wrapChildProcess(await orig<typeof import('node:child_process')>()));

// The release PR runs the CLI at 0.34.0, which these tests predate: they judge a ticket claimed before the Phase 17 cut-offs, so the running release is pinned to the one before.
vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.33.1' } };
});

const dirs: string[] = [];
afterEach(() => {
  spawnLog.on = false;
  spawnLog.fail = undefined;
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const RULES = 'accord/product/business-rules.md';
const GLOSSARY = 'accord/product/glossary.md';
const RULES_BASE = ['# Business rules', '', '- X.r2 billing: a refund is capped at the paid amount', '- X.r3 billing: a late fee is 5 percent', '', '## Retired', ''].join('\n');
const GLOSSARY_BASE = ['# Glossary', '', '- **Account** — the party that pays for the service', '', '## Retired', ''].join('\n');
const RULES_HEAD = [
  '# Business rules',
  '',
  '- T-1.r1 billing: a refund is paid in the currency of the charge',
  '- X.r2 billing: a refund is capped at half the paid amount',
  '',
  '## Retired',
  '',
  '- X.r3 retired by T-1: the late fee was dropped',
  '',
].join('\n');
const GLOSSARY_HEAD = ['# Glossary', '', '- **Account** — the party that pays for the service', '- **Refund** — money returned to the account', '', '## Retired', ''].join('\n');
const TEMPLATE = ['## Description', '', '## Screenshots', ''].join('\n');

/** A repository whose origin/main holds the product files as they stood, on a branch t/T-1 that changed them (or, with `head` empty, only a source file). */
function branch(head: Record<string, string>, extra: Record<string, string> = {}, config = CONFIG): string {
  const repo = makeLaneRepo({ 'accord/config.yml': config, [RULES]: RULES_BASE, [GLOSSARY]: GLOSSARY_BASE, ...extra });
  dirs.push(repo);
  gitRun(repo, 'update-ref', 'refs/remotes/origin/main', commitAll(repo));
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  commitMsg(repo, 'claim: T-1', undefined, true);
  writeFiles(repo, head);
  commitMsg(repo, 'feat: change the product lines');
  return repo;
}

const CHANGED = { [RULES]: RULES_HEAD, [GLOSSARY]: GLOSSARY_HEAD };
const bodyOf = (repo: string): string => readFileSync(join(repo, '.git', 'accord-pr-T-1.md'), 'utf8');

/** The body must open with the heading and then name each of the four changes in its own line. */
function expectBlock(body: string, at = 0): void {
  expect(body.indexOf(PRODUCT_PR_HEADING), 'the heading opens the body').toBe(at);
  const lines = body.split('\n').filter((l) => l.startsWith('- '));
  expect(lines.slice(0, 4)).toEqual([
    '- added rule: T-1.r1 billing: a refund is paid in the currency of the charge',
    '- changed rule: X.r2 billing: a refund is capped at half the paid amount',
    '- retired rule: X.r3 retired by T-1: the late fee was dropped',
    '- added glossary: **Refund** — money returned to the account',
  ]);
}

it('risk:regression a body from no template lists the rule and glossary lines added, changed and retired first, and none when nothing changed (D-05)', async () => {
  const repo = branch(CHANGED);
  const r = await run(['pr', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  const body = bodyOf(repo);
  expectBlock(body);
  expect(body).toContain('- claim: T-1\n');

  const quiet = branch({ 'src/other.ts': 'export const other = 1;\n' });
  expect((await run(['pr', 'T-1'], quiet)).code).toBe(0);
  expect(bodyOf(quiet)).not.toContain(PRODUCT_PR_HEADING);
  expect(productPrBlock({ rules: RULES_BASE, glossary: GLOSSARY_BASE }, { rules: RULES_BASE, glossary: GLOSSARY_BASE })).toBeUndefined();
}, 120_000);

it('risk:regression the block also opens a body made from a pull request template and one printed by pr.command (D-05)', async () => {
  const templated = branch(CHANGED, { '.github/pull_request_template.md': TEMPLATE });
  expect((await run(['pr', 'T-1'], templated)).code).toBe(0);
  const body = bodyOf(templated);
  expectBlock(body);
  expect(body.indexOf('## Description')).toBeGreaterThan(body.indexOf('- added glossary:'));

  const scripted = branch(CHANGED, { 'scripts/pr.mjs': "process.stdout.write('ABC-12 Export\\nBody line from the script\\n');\n" }, CONFIG + 'pr:\n  command: node scripts/pr.mjs\n');
  expect((await trustAllow(scripted, ['pr.command'])).code).toBe(0);
  const r = await run(['pr', 'T-1'], scripted);
  expect(r.code, r.out + r.err).toBe(0);
  expectBlock(bodyOf(scripted));
  expect(bodyOf(scripted)).toContain('Body line from the script\n');
}, 120_000);

const SLICED = PLAN + ['## Slice 1: Writer', 'tasks: 1', 'covers: @ac-1', '', '## Slice 2: Escaping', 'tasks: 2', 'covers: @ac-2', ''].join('\n');

it('risk:regression on a sliced ticket only the last slice carries the block, after the slice block (D-24)', async () => {
  const repo = branch(CHANGED, { 'accord/tickets/T-1.md': laneTicket('T-1', { body: LANE_BODY }), 'accord/tickets/T-1/plan.md': SLICED });
  expect((await run(['pr', 'T-1', '--slice', '1'], repo)).code).toBe(0);
  expect(bodyOf(repo).startsWith('Slice 1 of 2\n')).toBe(true);
  expect(bodyOf(repo)).not.toContain(PRODUCT_PR_HEADING);

  gitRun(repo, 'switch', '-q', '-c', 'slice/T-1/2');
  writeFiles(repo, { 'src/two.ts': 'export const two = 2;\n' });
  commitMsg(repo, 'feat: slice two');
  const r = await run(['pr', 'T-1', '--slice', '2'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  const body = bodyOf(repo);
  expect(body.startsWith('Slice 2 of 2\n')).toBe(true);
  expect(body.indexOf('Size:')).toBeGreaterThan(-1);
  expect(body.indexOf(PRODUCT_PR_HEADING)).toBeGreaterThan(body.indexOf('Size:'));
  expect(body.indexOf('- added rule: T-1.r1')).toBeGreaterThan(body.indexOf(PRODUCT_PR_HEADING));
}, 120_000);

it('risk:security a changed rule line holding a bidi control prints the placeholder naming the file and line, never the text (D-05)', async () => {
  const hidden = '- X.r2 billing: a refund is capped ' + String.fromCodePoint(0x202e) + 'evilword\n';
  const rules = RULES_BASE.replace(/- X\.r2 .*\n/, hidden);
  const repo = branch({ [RULES]: rules });
  const r = await run(['pr', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  const body = bodyOf(repo);
  expect(body).toContain('- changed rule: (accord withheld line 3 of accord/product/business-rules.md: it breaks a delivery rule; run accord lint)\n');
  expect(body).not.toContain('evilword');
  expect(body).not.toContain(String.fromCodePoint(0x202e));
}, 120_000);

const UNREAD = 'warning: the product lines of this branch could not be read, so the body lists none: ';

/** A templated repository that knows no default branch: no origin ref and no local main or master. A template, since today's body lists the commits since the default ref and refuses without one. */
function noDefaultBranch(): string {
  const repo = branch(CHANGED, { '.github/pull_request_template.md': TEMPLATE });
  gitRun(repo, 'update-ref', '-d', 'refs/remotes/origin/HEAD');
  gitRun(repo, 'update-ref', '-d', 'refs/remotes/origin/main');
  for (const name of ['main', 'master']) gitRun(repo, 'update-ref', '-d', `refs/heads/${name}`);
  return repo;
}

it('risk:regression with no default branch a checkout that holds product files gets one warning that the body lists none, and a body without the heading', async () => {
  const repo = noDefaultBranch();
  const r = await run(['pr', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.err.split('\n').filter((l) => l.includes('so the body lists none'))).toEqual([UNREAD + 'no default branch to compare with - fix: in a clone of one branch run first git remote set-branches --add origin <default branch>, then git fetch origin, then git remote set-head origin -a']);
  expect(bodyOf(repo)).toContain('## Description');
  expect(bodyOf(repo)).not.toContain(PRODUCT_PR_HEADING);
}, 120_000);

it('risk:regression the commands the warning names, run as printed in a clone of one branch, make the default branch known', async () => {
  const clone = cloneOfOneBranch(branch(CHANGED, { '.github/pull_request_template.md': TEMPLATE }), dirs);
  const r = await run(['pr', 'T-1'], clone);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.err).toContain('so the body lists none');
  runNamed(r.err, clone);
  const again = await run(['pr', 'T-1'], clone);
  expect(again.err).not.toContain('so the body lists none');
  expect(bodyOf(clone)).toContain(PRODUCT_PR_HEADING);
}, 180_000);

it('risk:regression without a PR template in a clone of one branch the refusal names the same commands, and run as printed they get the next run past it', async () => {
  const clone = cloneOfOneBranch(branch(CHANGED), dirs);
  const r = await run(['pr', 'T-1'], clone);
  expect(r.code, r.out + r.err).toBe(2);
  expect(r.err).toContain('so the commits of this branch cannot be listed for the pull request body');
  runNamed(r.err, clone);
  const again = await run(['pr', 'T-1'], clone);
  expect(again.code, again.out + again.err).toBe(0);
  expect(bodyOf(clone)).toContain('- feat: change the product lines');
}, 180_000);

it('risk:regression with no default branch a checkout with neither business rules nor a glossary at HEAD gets no warning', async () => {
  const repo = noDefaultBranch();
  gitRun(repo, 'rm', '-q', RULES, GLOSSARY);
  commitMsg(repo, 'chore: drop the product files');
  const r = await run(['pr', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.err).not.toContain('so the body lists none');
  expect(bodyOf(repo)).not.toContain(PRODUCT_PR_HEADING);
}, 120_000);

it('risk:regression a git failure while the files at the base are read gives the warning with the first line of the error, exit 0 and a body', async () => {
  const repo = branch(CHANGED);
  const base = gitRun(repo, 'rev-parse', 'refs/remotes/origin/main').trim();
  let failed = 0;
  spawnLog.fail = (args, options) => {
    if (!args.includes('cat-file') || !String(options?.input ?? '').includes(`${base}:${RULES}`)) return false;
    failed++;
    return true;
  };
  spawnLog.on = true;
  const r = await run(['pr', 'T-1'], repo);
  spawnLog.on = false;
  expect(failed).toBe(1);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.err.split('\n').filter((l) => l.includes('so the body lists none'))).toEqual([`${UNREAD}git cat-file failed reading ${base}`]);
  expect(bodyOf(repo)).toContain('- claim: T-1\n');
  expect(bodyOf(repo)).not.toContain(PRODUCT_PR_HEADING);
}, 120_000);
