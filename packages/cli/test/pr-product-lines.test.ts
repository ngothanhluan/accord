// Phase 14 plan 13 (D-05, D-24): the body `accord pr` builds opens with every rule and glossary line the branch adds, changes or retires against its merge base, whatever made the body
// (template, script or today's list); on a sliced ticket it rides the last slice's pull request after the slice block. Real git in tmp sandboxes; `gh` is never spawned.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { productPrBlock, PRODUCT_PR_HEADING } from '@accord-dev/accord-core';
import { CONFIG, LANE_BODY, laneTicket, PLAN } from '../../../test/helpers/lane.js';
import { cleanup, commitAll, commitMsg, gitRun, makeLaneRepo, run, trustAllow, writeFiles } from './helpers/repo.js';

// The release PR runs the CLI at 0.34.0, which these tests predate: they judge a ticket claimed before the Phase 17 cut-offs, so the running release is pinned to the one before.
vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.33.1' } };
});

const dirs: string[] = [];
afterEach(() => {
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
