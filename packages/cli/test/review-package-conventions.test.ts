// Phase 8.5 (08.5-06 Task 1): `accord review-package` carries the reviewer's product blocks: the ruleset, the epic block, the default branch's `## Conventions` and the branch's own
// `## Product files changed`, so a branch cannot loosen a rule for its own reviewer (D-05), and `--out` writes the package for a session to read (D-23).
import { expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHANGED_DUTY, EPIC_DUTY, GLOSSARY_DUTY, JUDGE_DUTY, NO_DEFAULT_REF_LINE, PACKAGE_RECORDS_FROM, RULES_JUDGE_DUTY } from '@accord-dev/accord-core';
import { cliRuleset } from '../src/load/product.js';
import { claimedUnder, cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';
import { CONFIG, LANE_S_BODY, laneTicket, PLAN, pinned } from '../../../test/helpers/lane.js';

// The release PR runs the CLI at 0.34.0, which these tests predate: they judge a ticket claimed before the Phase 17 cut-offs, so the running release is pinned to the one before.
vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.33.1' } };
});

const L1 = '- Keep every function under forty lines.';
const L2 = '- Never log a customer email address.';
const CONVENTIONS = 'accord/product/conventions.md';

function identity(repo: string): void {
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  gitRun(repo, 'config', 'user.name', 'an');
  gitRun(repo, 'config', 'commit.gpgsign', 'false');
}

/** One block of a package, heading included, up to the next block heading (every block of a package is separated from the next by a blank line). */
const block = (out: string, heading: string): string => {
  const at = out.indexOf('\n' + heading + '\n');
  if (at < 0) return '';
  const next = out.indexOf('\n\n## ', at + 1);
  return out.slice(at + 1, next < 0 ? undefined : next);
};

/**
 * Main holds conventions.md with L1 and L2, a lane M ticket T-1 and a lane S ticket S-1. The branch of the ticket under test deletes L2 and commits code.
 * `trunk` renames the default branch to one accord does not look for, so the clone has no default ref (D-07).
 */
function sandbox(kind: 'M' | 'S', opts: { trunk?: boolean; parent?: boolean } = {}): string {
  const repo = makeEmptyRepo();
  try {
    identity(repo);
    const epic = laneTicket('E-1', { lane: 'L', body: ['## Intent', 'Group the stories.', '', '## Vetoes', '- No new dependency.', '', '## Decisions', '- D-01 One cart — "one cart per user"', '', '## Corrections', ''].join('\n') })
      .replace('type: story', 'type: epic')
      .replace('title: "Export"', 'title: "Checkout epic"');
    writeFiles(repo, {
      'accord/config.yml': CONFIG,
      'accord/tickets/T-1.md': laneTicket('T-1', opts.parent === true ? { frontmatter: ['parent: "E-1"'] } : {}),
      'accord/tickets/S-1.md': laneTicket('S-1', { lane: 'S', body: LANE_S_BODY }),
      ...(opts.parent === true ? { 'accord/tickets/E-1.md': epic } : {}),
      [CONVENTIONS]: L1 + '\n' + L2 + '\n',
      'src/a.ts': 'export const a = 1;\n',
    });
    const base = commitMsg(repo, 'base');
    gitRun(repo, 'branch', '-M', opts.trunk === true ? 'trunk' : 'main');
    gitRun(repo, 'switch', '-q', '-c', kind === 'M' ? 't/T-1' : 't/S-1');
    if (kind === 'M') writeFiles(repo, { 'accord/tickets/T-1/plan.md': PLAN.replace('abc1234', base) });
    writeFiles(repo, { [CONVENTIONS]: L1 + '\n', 'src/a.ts': 'export const a = 2;\n' });
    commitMsg(repo, 'plan, code and a rule deleted');
    return repo;
  } catch (e) {
    cleanup(repo);
    throw e;
  }
}

const ID = { M: 'T-1', S: 'S-1' } as const;

it.each(['M', 'S'] as const)(
  'risk:security the review package of a lane %s ticket gives the default branch\'s conventions and the branch\'s change as a diff (8.5-ac-9 D-05)',
  async (kind) => {
    const repo = sandbox(kind);
    try {
      const r = await run(['review-package', ID[kind]], repo);
      expect(r.err).toBe('');
      expect(r.code).toBe(0);
      const conventions = block(r.out, '## Conventions');
      // the default branch's copy, the deleted line included, under the judge's duty line
      expect(conventions).toContain(JUDGE_DUTY);
      expect(conventions).toContain(L1);
      expect(conventions).toContain(L2);
      // the branch's own change, shown as a diff under its own duty line, the deleted line as a removal
      const changed = block(r.out, '## Product files changed');
      expect(changed).toContain(CHANGED_DUTY);
      expect(changed).toContain('-' + L2);
      // both sit after the slop section and before the stat section
      const at = (h: string): number => r.out.indexOf('\n' + h + '\n');
      expect(at('## Slop')).toBeGreaterThan(-1);
      expect(at('## Conventions')).toBeGreaterThan(at('## Slop'));
      expect(at('## Product files changed')).toBeGreaterThan(at('## Conventions'));
      expect(at('## Stat')).toBeGreaterThan(at('## Product files changed'));
    } finally {
      cleanup(repo);
    }
  },
  120_000,
);

it('risk:regression the review package carries the ruleset and the epic block of a story (D-03)', async () => {
  const repo = sandbox('M', { parent: true });
  try {
    const r = await run(['review-package', 'T-1'], repo);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    expect(r.out).toContain(cliRuleset().replace(/\n+$/, ''));
    const epic = ['## Epic E-1 "Checkout epic"', '### Vetoes', '- No new dependency.', '### Decisions', '- D-01 One cart — "one cart per user"', '### Epic lessons', '(none)'].join('\n');
    expect(r.out).toContain(epic + '\n' + EPIC_DUTY);
    // the ruleset, the epic block, the conventions and the change come in that order, before the stat section
    const at = (h: string): number => r.out.indexOf(h);
    expect(at('# accord rules')).toBeGreaterThan(at('## Slop'));
    expect(at('## Epic E-1')).toBeGreaterThan(at('# accord rules'));
    expect(at('\n## Conventions\n')).toBeGreaterThan(at('## Epic E-1'));
    expect(at('\n## Stat\n')).toBeGreaterThan(at('\n## Product files changed\n'));
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a ticket with no parent gets no epic block in its review package (D-03)', async () => {
  const repo = sandbox('M');
  try {
    const r = await run(['review-package', 'T-1'], repo);
    expect(r.code).toBe(0);
    expect(r.out).toContain('# accord rules');
    expect(r.out).not.toContain('## Epic ');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression with no default ref the package exits 0 with the working copy and one line saying so (8.5-ac-11 D-07)', async () => {
  const repo = sandbox('M', { trunk: true });
  try {
    const r = await run(['review-package', 'T-1'], repo);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    const conventions = block(r.out, '## Conventions');
    expect(conventions).toContain(NO_DEFAULT_REF_LINE);
    expect(conventions.split(NO_DEFAULT_REF_LINE).length).toBe(2);
    // the working tree's copy: the branch deleted L2, so only L1 is there
    expect(conventions).toContain(L1);
    expect(conventions).not.toContain(L2);
    expect(block(r.out, '## Product files changed')).toContain('(cannot tell: no default branch in this clone)');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:security review-package --out writes the package and still prints the Head line (D-23 R-5)', async () => {
  const repo = sandbox('M');
  try {
    const plain = await run(['review-package', 'T-1'], repo);
    expect(plain.code).toBe(0);
    const head = /^Head: (.*)$/m.exec(plain.out)?.[1];
    expect(head).toBeDefined();
    const wrote = await run(['review-package', 'T-1', '--out', 'package-1.md'], repo);
    expect(wrote.err).toBe('');
    expect(wrote.code).toBe(0);
    const lines = wrote.out.split('\n');
    expect(lines.length).toBe(4);
    expect(lines[0]).toBe('Head: ' + head);
    expect(lines[1]).toMatch(/^file: .*\/\.accord-reports\/T-1\/package-1\.md$/);
    expect(lines[2]).toMatch(/^size: \d+ bytes; largest: /);
    expect(lines[3]).toBe('');
    expect(lines[1]).not.toContain('\\');
    const file = join(repo, '.accord-reports', 'T-1', 'package-1.md');
    expect(existsSync(file)).toBe(true);
    const bytes = readFileSync(file);
    expect([bytes[0], bytes[1], bytes[2]]).not.toEqual([0xef, 0xbb, 0xbf]);
    expect(bytes.toString('utf8')).toBe(plain.out);

    // the security package the same way
    const secPlain = await run(['review-package', 'T-1', '--security'], repo);
    expect(secPlain.code).toBe(0);
    const secHead = /^Head: (.*)$/m.exec(secPlain.out)?.[1];
    const sec = await run(['review-package', 'T-1', '--security', '--out', 'security-1.md'], repo);
    expect(sec.err).toBe('');
    expect(sec.code).toBe(0);
    const secLines = sec.out.split('\n');
    expect(secLines[0]).toBe('Head: ' + secHead);
    expect(secLines[1]).toMatch(/^file: .*\/\.accord-reports\/T-1\/security-1\.md$/);
    expect(readFileSync(join(repo, '.accord-reports', 'T-1', 'security-1.md'), 'utf8')).toBe(secPlain.out);
  } finally {
    cleanup(repo);
  }
}, 120_000);

// Product knowledge delivery: a ticket claimed at or after 0.32.0 gets the default branch's glossary and business rules in its review package, and the branch's change to all three files as a diff.
const GLOSSARY = 'accord/product/glossary.md';
const RULES = 'accord/product/business-rules.md';
const G1 = '- **Basket** — the items a buyer holds — Code: Basket — Not: bag';
const G2 = '- **Coupon** — a code that lowers a price';
const RULE_A = '- P-5.r1 money: amounts are rounded to two decimal places';
const RULE_B = '- P-5.r1 money: amounts are never rounded';
const RULE_NEW = '- T-1.r1 money: a refund keeps the rounding of the sale';
const MAIN_GLOSSARY = ['# Glossary', '', G1, '', '## Retired', '', '- **Old term** — no longer used', ''].join('\n');
const MAIN_RULES = ['# Business rules', '', RULE_A, '', '## Retired', '', '- P-4.r9 retired by P-5.r1: replaced by the rounding rule', ''].join('\n');

/**
 * Main holds conventions.md, a glossary and business rules (rule P-5.r1 worded A) and a lane M ticket T-1 claimed under `claim`. The branch commits code; with `edit` it also rewords P-5.r1 to B, adds
 * the rule T-1.r1 and a glossary entry, and with `product` false the product files do not exist at all.
 */
function rulesSandbox(claim: string, opts: { edit?: boolean; product?: boolean } = {}): string {
  const repo = makeEmptyRepo();
  try {
    identity(repo);
    const product = opts.product !== false;
    writeFiles(repo, {
      // a claim below the running release needs a base at that release too: the claim pin may not sit under the merge base's pin
      'accord/config.yml': pinned(claim),
      'accord/tickets/T-1.md': laneTicket('T-1'),
      [CONVENTIONS]: L1 + '\n',
      ...(product ? { [GLOSSARY]: MAIN_GLOSSARY, [RULES]: MAIN_RULES } : {}),
      'src/a.ts': 'export const a = 1;\n',
    });
    const base = commitMsg(repo, 'base');
    gitRun(repo, 'branch', '-M', 'main');
    gitRun(repo, 'switch', '-q', '-c', 't/T-1');
    writeFiles(repo, { 'accord/tickets/T-1/plan.md': PLAN.replace('abc1234', base), 'src/a.ts': 'export const a = 2;\n' });
    if (opts.edit === true) {
      writeFiles(repo, {
        [GLOSSARY]: MAIN_GLOSSARY.replace(G1, G1 + '\n' + G2),
        [RULES]: MAIN_RULES.replace(RULE_A, RULE_B + '\n' + RULE_NEW),
      });
    }
    commitMsg(repo, 'code and product edits');
    claimedUnder(repo, claim, 'T-1');
    writeFiles(repo, { 'accord/config.yml': CONFIG }); // the working copy runs the current release, as after an upgrade
    return repo;
  } catch (e) {
    cleanup(repo);
    throw e;
  }
}

const GOLDEN_LEGACY = fileURLToPath(new URL('./__golden__/review-package-0.31.txt', import.meta.url));
/**
 * A package with what changes between two runs put as fixed words: the commit ids, the sandbox folder, the ruleset. The smell lens's glossary line is one too: its wording moved to the package's glossary block for
 * every ticket (the lens is core data, not claim-pinned), and the rest of the package is what the golden holds byte for byte.
 */
const stable = (text: string, repo: string): string =>
  text
    .split(cliRuleset().replace(/\n+$/, ''))
    .join('<ruleset>')
    .split(repo.replace(/\\/g, '/'))
    .join('<root>')
    .replace(/\b[0-9a-f]{7,40}\b/g, '<sha>')
    .replace(/^- A name that drifts from the glossary.*$/m, '<glossary smell line>');

it('risk:security a ticket claimed at 0.32.0 is reviewed against the default branch\'s glossary and rules, and the branch\'s own edit to them is only a diff (14-07 D-19 D-01 T-14-16)', async () => {
  const repo = rulesSandbox('0.32.0', { edit: true });
  try {
    const r = await run(['review-package', 'T-1'], repo);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    // the default branch's copy: wording A, and neither the reworded rule nor the rule the ticket adds
    const rules = block(r.out, '## Business rules');
    expect(rules).toContain(RULES_JUDGE_DUTY);
    expect(rules).toContain(RULE_A);
    expect(rules).not.toContain(RULE_B);
    expect(rules).not.toContain(RULE_NEW);
    const glossary = block(r.out, '## Glossary');
    expect(glossary).toContain(GLOSSARY_DUTY);
    expect(glossary).toContain(G1);
    expect(glossary).not.toContain(G2);
    // the branch's edit, as a diff of the three files, and the rule it adds named so a finding can cite it
    const changed = block(r.out, '## Product files changed');
    expect(changed).toContain('-' + RULE_A);
    expect(changed).toContain('+' + RULE_B);
    expect(changed).toContain('+' + RULE_NEW);
    expect(changed).toContain('+' + G2);
    expect(changed.split('\n').filter((l) => l.startsWith('added by this ticket: '))).toEqual(['added by this ticket: ' + RULE_NEW]);
    // order: the conventions, the glossary, the rules, then the change, all before the stat section
    const at = (h: string): number => r.out.indexOf('\n' + h + '\n');
    expect(at('## Glossary')).toBeGreaterThan(at('## Conventions'));
    expect(at('## Business rules')).toBeGreaterThan(at('## Glossary'));
    expect(at('## Product files changed')).toBeGreaterThan(at('## Business rules'));
    expect(at('## Stat')).toBeGreaterThan(at('## Product files changed'));
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a branch that touches no product file says which three files it does not touch (14-07 D-19)', async () => {
  const repo = rulesSandbox('0.32.0');
  try {
    const r = await run(['review-package', 'T-1'], repo);
    expect(r.code).toBe(0);
    expect(block(r.out, '## Product files changed')).toContain('(none: the change does not touch accord/product/conventions.md, glossary.md or business-rules.md)');
    expect(block(r.out, '## Business rules')).toContain(RULE_A);
    expect(r.out).not.toContain('added by this ticket');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a ticket claimed at 0.31.0 gets today\'s package byte for byte whatever product files the branch holds (14-07 D-22)', async () => {
  const repo = rulesSandbox('0.31.0', { edit: true });
  try {
    const r = await run(['review-package', 'T-1'], repo);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    await expect(stable(r.out, repo)).toMatchFileSnapshot(GOLDEN_LEGACY);
    // the stat and diff sections hold the branch's own edit, as they always did; the blocks of the new release are not there
    for (const never of ['\n## Glossary\n', '\n## Business rules\n', 'added by this ticket']) expect(r.out, never).not.toContain(never);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a ticket claimed at the package records release is printed ## Diff without its plan and keeps the product files in it (#522)', async () => {
  const repo = rulesSandbox(PACKAGE_RECORDS_FROM, { edit: true });
  try {
    const r = await run(['review-package', 'T-1'], repo);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    const at = r.out.indexOf('\n## Diff\n');
    expect(at).toBeGreaterThan(0);
    const diff = r.out.slice(at);
    expect(diff).toContain('diff --git a/src/a.ts');
    expect(diff).toContain('diff --git a/accord/product/glossary.md');
    expect(diff).not.toContain('diff --git a/accord/tickets/');
    expect(r.out).toContain('Ticket records left out of ## Diff: 1 file under accord/tickets/');
  } finally {
    cleanup(repo);
  }
}, 120_000);
