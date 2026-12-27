// Phase 8.5 G2 (D-21, D-22, D-03, D-06, R-8, R-11): a ticket claimed at or after PRODUCT_TEXT_FROM gets the task brief in the shared layout (the ruleset first, the conventions under
// `## Conventions`, the lines accord writes last); a ticket claimed before it keeps today's brief. The CLI runs as 0.13.0 here, so HEAD's pin can be 0.13.0 while a ticket was
// claimed under 0.12.2 (task-report.test.ts's reason).
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { FINDINGS_DUTY, GLOSSARY_DUTY, REPORT_CONTRACT, RULES_WRITER_DUTY, WRITER_DUTY, rulesetText } from '@accord-dev/accord-core';
import { LANE_BODY, PLAN, REPORT, laneTicket, pinned } from '../../../test/helpers/lane.js';
import pkg from '../package.json' with { type: 'json' };
import { claimedUnder, cleanup, commitAll, gitRun, makeLaneRepo, run, writeFiles } from './helpers/repo.js';

vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.13.0' } };
});

const WORK_DIR_RULE = 'Work only in this folder: run every command and make every commit there, give every path as an absolute path under it, and never merge, rebase or push.';
const ONLY = 'This is the only test command the executor runs for this task.';
const OS_RULE = 'An assertion that should run only on some operating systems goes in a test of its own, skipped on the others through the test runner\'s own skip; never behind an early return or a branch on the operating system inside a test.';
const NO_FILES = 'No file list applies: the plan stage is off, so no task names files; {files} is left out of the command.';
const PLAN_OFF_LINE = 'The plan stage is off for lane M: build the whole ticket as task 1; every scenario that is not @ui needs one test that proves it.';
const OFF = 'strictness:\n  stages:\n    M:\n      plan: "off"\n';
const CONFIG_013 = pinned('0.13.0').replace(`  report: ${REPORT}\n`, `  report: ${REPORT}\n  affected: "npx vitest run {files}"\n`) + 'commits:\n  message:\n    preset: conventional\n';
const L1 = '- Rule one of the team.';
const L2 = '- Rule two of the team.';
const COMMIT_RULE = [
  'Commit rule: the first line of every commit message matches commits.message.preset conventional.',
  'Example that passes: feat(cart): add coupon field',
  'Merge commits and Revert "..." subjects are exempt.',
  'Check each message with accord commit check <file> before you commit it; accord task-done refuses a commit that breaks the rule.',
];
const TASK_1 = ['# Plan', '', '## Task 1: Writer csv mode', 'covers: @ac-1, D-01', 'files: src/export.ts', 'verify: export#writes-csv (@ac-1)', 'after: none', 'Add a csv branch to the writer.'].join('\n');
const VETO = '- No lemon squeezers in the epic.';

const repos: string[] = [];
afterEach(() => {
  while (repos.length > 0) cleanup(repos.pop() as string);
});

/** A lane M sandbox at the 0.13.0 pin with the team's two rules, its ticket claimed under `claim`. */
function sandbox(claim: string, config = CONFIG_013, extra: Record<string, string> = {}): string {
  const repo = makeLaneRepo({ 'accord/config.yml': config, 'accord/product/conventions.md': L1 + '\n' + L2 + '\n', ...extra });
  repos.push(repo);
  claimedUnder(repo, claim);
  return repo;
}

const ruleset = (): string => rulesetText(`npx --yes ${pkg.name}@${pkg.version}`).replace(/\n+$/, '');
const dirOf = (out: string): string => /^Work dir: (.+)$/m.exec(out)?.[1] ?? '';
const ticketText = (repo: string, id = 'T-1'): string => readFileSync(join(repo, 'accord', 'tickets', id + '.md'), 'utf8').replace(/\n+$/, '');
const conventionsBlock = ['## Conventions', WRITER_DUTY, L1, L2].join('\n');

/** The brief the task path must print at or after the cut-off. */
function newBrief(repo: string, dir: string, section: string, test: string[], product: string[] = []): string {
  const cli = [
    'Work dir: ' + dir,
    WORK_DIR_RULE,
    'Report file: ' + dir + '/.accord-reports/T-1/task-1.md',
    ...REPORT_CONTRACT.split('\n').filter((l) => l !== ''),
    ...test,
    OS_RULE,
    ...COMMIT_RULE,
  ];
  return [ruleset(), ticketText(repo), section, conventionsBlock, ...product].join('\n\n') + '\n\n' + cli.join('\n') + '\n';
}

it('risk:regression a ticket claimed at the cut-off gets the ruleset first and the lines accord writes last (8.5-ac-10 D-21)', async () => {
  const repo = sandbox('0.13.0');
  const r = await run(['brief', 'T-1', '1'], repo);
  expect(r.code, r.err).toBe(0);
  const dir = dirOf(r.out);
  expect(realpathSync.native(dir)).toBe(realpathSync.native(repo));
  expect(r.out).toBe(newBrief(repo, dir, TASK_1, ['Test command: npx vitest run src/export.ts', ONLY]));
  expect(r.out.startsWith(ruleset())).toBe(true);
  expect(r.out.trimEnd().split('\n').pop()).toBe(COMMIT_RULE[3]);

  const off = sandbox('0.13.0', CONFIG_013 + OFF);
  const planOff = await run(['brief', 'T-1', '1'], off);
  expect(planOff.code, planOff.err).toBe(0);
  expect(planOff.out).toBe(newBrief(off, dirOf(planOff.out), PLAN_OFF_LINE, ['Test command: npx vitest run', ONLY, NO_FILES]));
}, 120_000);

it('risk:regression a brief that prints no test command still holds the line on tests of one operating system', async () => {
  const none = pinned('0.13.0');
  for (const [config, line] of [[none, 'No test command is configured'], [none + OFF, 'No test command is configured']] as const) {
    const r = await run(['brief', 'T-1', '1'], sandbox('0.13.0', config));
    expect(r.code, r.err).toBe(0);
    const lines = r.out.trimEnd().split('\n');
    expect(lines.at(-1)).toBe(OS_RULE);
    expect(lines.at(-2)).toContain(line);
    expect(lines.filter((l) => l === OS_RULE)).toHaveLength(1);
  }
}, 120_000);

it('risk:security the brief reads the working branch\'s conventions (8.5-ac-10 D-06)', async () => {
  const repo = sandbox('0.13.0'); // the claim commit holds the conventions on the default branch
  gitRun(repo, 'checkout', '-q', '-b', 't/T-1');
  writeFiles(repo, { 'accord/product/conventions.md': L1 + '\n' });
  commitAll(repo, 'the branch deleted a line');
  const r = await run(['brief', 'T-1', '1'], repo);
  expect(r.code, r.err).toBe(0);
  expect(r.out).toContain(['## Conventions', WRITER_DUTY, L1].join('\n') + '\n\nWork dir:');
  expect(r.out).not.toContain(L2);
}, 120_000);

it('risk:regression the fix brief\'s conventions block equals the task brief\'s byte for byte (8.5-ac-4 D-02)', async () => {
  const repo = sandbox('0.13.0');
  const folder = mkdtempSync(join(tmpdir(), 'accord-findings-'));
  repos.push(folder);
  const file = join(folder, 'findings.md');
  writeFileSync(file, '1. src/export.ts:3 - the header row is dropped.\n');
  const block = (out: string): string => out.slice(out.indexOf('## Conventions'), out.indexOf('\n\nWork dir:'));
  const task = await run(['brief', 'T-1', '1'], repo);
  const fix = await run(['brief', 'T-1', '--fix', file], repo);
  expect(task.code, task.err).toBe(0);
  expect(fix.code, fix.err).toBe(0);
  expect(block(task.out)).toBe(conventionsBlock);
  expect(block(fix.out)).toBe(block(task.out));
  expect(fix.out).toContain(FINDINGS_DUTY);
}, 120_000);

it('risk:security the executor\'s brief holds no epic block (8.5-ac-12 D-03)', async () => {
  const epic = laneTicket('E-1', { lane: 'L', body: ['## Intent', 'Group the stories.', '', '## Vetoes', VETO, '', '## Decisions', '- D-01 One cart — "one cart"', '', '## Corrections', ''].join('\n') })
    .replace('type: story', 'type: epic')
    .replace('title: "Export"', 'title: "Checkout epic"');
  const repo = sandbox('0.13.0', CONFIG_013, {
    'accord/tickets/E-1.md': epic,
    'accord/tickets/S-1.md': laneTicket('S-1', { frontmatter: ['parent: "E-1"'], body: LANE_BODY }),
    'accord/tickets/S-1/plan.md': PLAN,
  });
  claimedUnder(repo, '0.13.0', 'S-1');
  // the epic reaches the roles that plan and judge: the story's anchor holds its Veto
  expect((await run(['anchor', 'S-1'], repo)).out).toContain(VETO);
  const folder = mkdtempSync(join(tmpdir(), 'accord-findings-'));
  repos.push(folder);
  const file = join(folder, 'findings.md');
  writeFileSync(file, '1. src/export.ts:3 - the header row is dropped.\n');
  for (const argv of [['brief', 'S-1', '1'], ['brief', 'S-1', '--fix', file]]) {
    const r = await run(argv, repo);
    expect(r.code, argv.join(' ') + ': ' + r.err).toBe(0);
    expect(r.out, argv.join(' ')).not.toContain('## Epic');
    expect(r.out, argv.join(' ')).not.toContain('lemon squeezers');
  }
}, 120_000);

it('risk:regression a ticket claimed under 0.12.2 still gets today\'s brief while the CLI is 0.13.0 (8.5-ac-6 D-22)', async () => {
  const repo = sandbox('0.12.2');
  const r = await run(['brief', 'T-1', '1'], repo);
  expect(r.code, r.err).toBe(0);
  // today's shape: the ticket, ---, the task, ---, the lines accord writes, the commit rule block, the raw conventions append
  expect(r.out.startsWith(ticketText(repo) + '\n\n---\n\n# Plan\n\n## Task 1:')).toBe(true);
  expect(r.out).not.toContain('# accord rules');
  expect(r.out).not.toContain('## Conventions');
  expect(r.out).not.toContain(OS_RULE);
  expect(r.out.endsWith('\n---\n\n' + COMMIT_RULE.join('\n') + '\n\n---\n\n' + L1 + '\n' + L2 + '\n')).toBe(true);
}, 120_000);

it('risk:regression the fix brief has one layout for any claim pin (8.5-ac-4 R-11 D-22 D-31)', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'accord-findings-'));
  repos.push(folder);
  const file = join(folder, 'findings.md');
  writeFileSync(file, '1. src/export.ts:3 - the header row is dropped.\n');
  const texts: string[] = [];
  for (const claim of ['0.12.2', '0.13.0']) {
    const repo = sandbox(claim);
    const r = await run(['brief', 'T-1', '--fix', file], repo);
    expect(r.code, claim + ': ' + r.err).toBe(0);
    const forms = new Set([repo, realpathSync.native(repo)].flatMap((p) => [p, p.replace(/\\/g, '/')]));
    let text = r.out;
    for (const form of [...forms].sort((a, b) => b.length - a.length)) text = text.split(form).join('<root>');
    texts.push(text);
    expect(r.out.startsWith(ruleset()), claim).toBe(true);
    expect(r.out.trimEnd().split('\n').pop(), claim).toBe(COMMIT_RULE[3]);
  }
  expect(texts[0]).toBe(texts[1]);
}, 120_000);

// the glossary and the business rules the executor of a ticket claimed at or after PRODUCT_RULES_FROM is given (14-05 D-19, D-22)
const G1 = '- **Basket** — the items a buyer holds before checkout — Code: Basket, Cart — Not: bag';
const G2 = '- **Coupon** — a code that lowers the price of a basket';
const RULE_1 = '- T-0.r1 money: amounts are rounded to two decimal places';
const RULE_2 = '- 20261208-AB.r1 export: a csv export has a header row — enforced by: test:export#writes-csv';
const GLOSSARY_TEXT = ['# Glossary', '', '- **Sample term** — what the term means to the business, in one sentence', G1, G2, '', '## Retired', '', '- **Old term** — no longer used', ''].join('\n');
const RULES_TEXT = [
  '# Business rules',
  '',
  RULE_1,
  '- Sample rule: a request older than 30 days is treated as expired',
  RULE_2,
  '- Rejected: T-0.r1 round half up — loses a cent on every tie',
  '',
  '## Retired',
  '',
  '- T-0.r2 retired by T-9.r1: replaced by the rounding rule',
  '',
].join('\n');
const PRODUCT_FILES = { 'accord/product/glossary.md': GLOSSARY_TEXT, 'accord/product/business-rules.md': RULES_TEXT };
const glossaryBlock = ['## Glossary', GLOSSARY_DUTY, G1, G2].join('\n');
const rulesBlock = ['## Business rules', RULES_WRITER_DUTY, RULE_1, RULE_2].join('\n');
const GOLDEN = fileURLToPath(new URL('./__golden__/brief-shared-0.31.txt', import.meta.url));

/** The brief with the root of the sandbox and the ruleset (its own tests pin it) put as fixed words, so a golden holds the layout and nothing that changes with a release or a machine. */
function normalised(out: string, repo: string): string {
  const forms = new Set([repo, realpathSync.native(repo)].flatMap((p) => [p, p.replace(/\\/g, '/')]));
  let text = out.startsWith(ruleset()) ? '<ruleset>' + out.slice(ruleset().length) : out;
  for (const form of [...forms].sort((a, b) => b.length - a.length)) text = text.split(form).join('<root>');
  return text;
}

it('risk:regression a ticket claimed at 0.32.0 gets the glossary and the rule index after the conventions and before the lines accord writes (14-05 D-19 D-01)', async () => {
  const repo = sandbox('0.32.0', CONFIG_013, PRODUCT_FILES);
  const r = await run(['brief', 'T-1', '1'], repo);
  expect(r.code, r.err).toBe(0);
  const dir = dirOf(r.out);
  expect(r.out).toBe(newBrief(repo, dir, TASK_1, ['Test command: npx vitest run src/export.ts', ONLY], [glossaryBlock, rulesBlock]));
  expect(r.out.indexOf('## Glossary')).toBeGreaterThan(r.out.indexOf('## Conventions'));
  expect(r.out.indexOf('## Business rules')).toBeGreaterThan(r.out.indexOf('## Glossary'));
  expect(r.out.indexOf('Work dir:')).toBeGreaterThan(r.out.indexOf('## Business rules'));
  // no Rejected line, tombstone, retired entry, legacy sample or file of the rules folder reaches the brief
  for (const never of ['Rejected: T-0.r1', 'retired by', 'Old term', 'Sample term', 'Sample rule']) expect(r.out, never).not.toContain(never);
}, 120_000);

it('risk:regression a ticket claimed at 0.31.0 gets the shared brief of today byte for byte whatever product files the branch holds (14-05 D-22)', async () => {
  const repo = sandbox('0.31.0', CONFIG_013, PRODUCT_FILES);
  const r = await run(['brief', 'T-1', '1'], repo);
  expect(r.code, r.err).toBe(0);
  expect(normalised(r.out, repo)).toBe(readFileSync(GOLDEN, 'utf8'));
  expect(r.out).not.toContain('## Glossary');
  expect(r.out).not.toContain('## Business rules');
}, 120_000);

it('risk:regression the plan-off brief of a ticket claimed at 0.32.0 carries both blocks and one claimed at 0.31.0 carries none (14-05 D-19 D-22)', async () => {
  const fresh = sandbox('0.32.0', CONFIG_013 + OFF, PRODUCT_FILES);
  const a = await run(['brief', 'T-1', '1'], fresh);
  expect(a.code, a.err).toBe(0);
  expect(a.out).toBe(newBrief(fresh, dirOf(a.out), PLAN_OFF_LINE, ['Test command: npx vitest run', ONLY, NO_FILES], [glossaryBlock, rulesBlock]));
  const old = sandbox('0.31.0', CONFIG_013 + OFF, PRODUCT_FILES);
  const b = await run(['brief', 'T-1', '1'], old);
  expect(b.code, b.err).toBe(0);
  expect(b.out).toBe(newBrief(old, dirOf(b.out), PLAN_OFF_LINE, ['Test command: npx vitest run', ONLY, NO_FILES]));
}, 120_000);

/** The fix brief's findings file, written in a folder the sandbox cleanup removes. */
function findingsFile(): string {
  const folder = mkdtempSync(join(tmpdir(), 'accord-findings-'));
  repos.push(folder);
  const file = join(folder, 'findings.md');
  writeFileSync(file, '1. src/export.ts:3 - the header row is dropped.\n');
  return file;
}

it('risk:regression the fix brief follows the same claim pin: both blocks beside the conventions from 0.32.0, today\'s fix brief byte for byte before it (14-05 D-22 D-19)', async () => {
  const file = findingsFile();
  const fresh = sandbox('0.32.0', CONFIG_013, PRODUCT_FILES);
  const r = await run(['brief', 'T-1', '--fix', file], fresh);
  expect(r.code, r.err).toBe(0);
  expect(r.out).toContain([conventionsBlock, glossaryBlock, rulesBlock].join('\n\n') + '\n\nWork dir:');
  expect(r.out.indexOf('## Findings')).toBeLessThan(r.out.indexOf('## Conventions'));
  // the task brief of the same ticket holds the very same two blocks
  const task = await run(['brief', 'T-1', '1'], fresh);
  expect(task.out).toContain([glossaryBlock, rulesBlock].join('\n\n') + '\n\nWork dir:');
  // claimed before the pin: the fix brief is the one a repository with no glossary and no rules file gets
  const old = sandbox('0.31.0', CONFIG_013, PRODUCT_FILES);
  const bare = sandbox('0.31.0');
  const a = await run(['brief', 'T-1', '--fix', file], old);
  const b = await run(['brief', 'T-1', '--fix', file], bare);
  expect(a.code, a.err).toBe(0);
  expect(b.code, b.err).toBe(0);
  expect(normalised(a.out, old)).toBe(normalised(b.out, bare));
  expect(a.out).not.toContain('## Glossary');
  expect(a.out).not.toContain('## Business rules');
}, 120_000);

it('risk:security a glossary or rule line that breaks a delivery rule is withheld by its own file and line, a joiner between letters is kept, an absent glossary is said (14-05 D-01 D-03 T-14-12)', async () => {
  const joined = '- **Mehman** — a guest ' + String.fromCodePoint(0x0645, 0x06cc, 0x200c, 0x062e, 0x0648, 0x0627, 0x0647, 0x0645);
  const bidi = '- T-0.r3 money: a ' + String.fromCodePoint(0x202e) + ' b';
  const forged = '- T-0.r4 money: ' + 'x'.repeat(300);
  const rules = ['# Business rules', RULE_1, bidi, forged, ''].join('\n');
  const repo = sandbox('0.32.0', CONFIG_013, { 'accord/product/glossary.md': ['# Glossary', joined, '- **Coupon** — a code ' + String.fromCodePoint(0x2067) + ' x', ''].join('\n'), 'accord/product/business-rules.md': rules });
  const r = await run(['brief', 'T-1', '1'], repo);
  expect(r.code, r.err).toBe(0);
  expect(r.out).toContain(['## Glossary', GLOSSARY_DUTY, joined, '(accord withheld line 3 of accord/product/glossary.md: it breaks a delivery rule; run accord lint)'].join('\n'));
  expect(r.out).toContain(['## Business rules', RULES_WRITER_DUTY, RULE_1, '(accord withheld line 3 of accord/product/business-rules.md: it breaks a delivery rule; run accord lint)', '(accord withheld line 4 of accord/product/business-rules.md: it breaks a delivery rule; run accord lint)'].join('\n') + '\n\nWork dir:');
  expect(r.out).not.toContain(String.fromCodePoint(0x202e));
  expect(r.out).not.toContain(String.fromCodePoint(0x2067));
  const none = sandbox('0.32.0');
  const n = await run(['brief', 'T-1', '1'], none);
  expect(n.code, n.err).toBe(0);
  expect(n.out).toContain(['## Glossary', GLOSSARY_DUTY, '(none: there is no accord/product/glossary.md)'].join('\n'));
  expect(n.out).toContain(['## Business rules', RULES_WRITER_DUTY, '(none: there is no accord/product/business-rules.md)'].join('\n') + '\n\nWork dir:');
}, 120_000);
