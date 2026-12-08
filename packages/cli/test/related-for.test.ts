// Phase 8.5 (08.5-06 Task 3): `accord related <id> --for <scout|planner|critic|judge> --out <file>` writes one file per role from core's assembly: the ruleset, the related tickets, the
// Rejected lines, the epic block and, by role, the conventions and the branch's own change to them (D-15, D-20, D-30, R-2). The bare `accord related <id>` stays as it was.
import { afterEach, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { changedBlock, CHANGED_DUTY, EPIC_DUTY, GLOSSARY_DUTY, JUDGE_DUTY, REJECTED_DUTY, RELATED_DUTY, RULES_INTENT_DUTY, RULES_JUDGE_DUTY, RULES_WRITER_DUTY, WRITER_DUTY, withheldLine } from '@accord-dev/accord-core';
import { defaultRefOf } from '../src/load/fs.js';
import { cliRuleset, productChange, readProductText } from '../src/load/product.js';
import { claimedUnder, cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';
import { CONFIG, laneTicket, pinned } from '../../../test/helpers/lane.js';

const L1 = '- Keep every function under forty lines.';
const L9 = '- Never ship a feature flag without an owner.';
const REJ1 = '- Rejected: a queue — too slow';
const REJ2 = '- Rejected: a cron job — drifts silently';
const CONVENTIONS = 'accord/product/conventions.md';
const ROLES_ERROR = 'scout, planner, critic, judge';

const repos: string[] = [];
afterEach(() => {
  for (const r of repos.splice(0)) cleanup(r);
});

const EPIC_BODY = ['## Intent', 'Group the checkout stories.', '', '## Vetoes', '- No new dependency.', '', '## Decisions', '- D-01 One cart — "one cart per user"', '', '## Corrections', ''].join('\n');
const EPIC = laneTicket('E-1', { lane: 'L', body: EPIC_BODY }).replace('type: story', 'type: epic').replace('title: "Export"', 'title: "Checkout epic"');
const EPIC_BLOCK = ['## Epic E-1 "Checkout epic"', '### Vetoes', '- No new dependency.', '### Decisions', '- D-01 One cart — "one cart per user"', '### Epic lessons', '(none)'].join('\n');
const RELATED_BODY = ['## Intent', 'Quote every cell of a csv export.', '', '## Vetoes', '- No emoji.', '', '## Decisions', '- D-01 Quote every cell — "csv readers differ"', ''].join('\n');

/** What the product files hold on main, and what the story's branch adds on top (a rule, an entry, two refusals), so a test can tell the default branch's copy from the working copy. */
const GLOSSARY = 'accord/product/glossary.md';
const RULES = 'accord/product/business-rules.md';
const G_MAIN = '- **Basket** — the items a buyer holds — Code: Basket — Not: bag';
const G_BRANCH = '- **Coupon** — a code that lowers a price';
const R_MAIN = '- P-5.r1 money: amounts are rounded to two decimal places';
const R_BRANCH = '- P-5.r2 money: a refund keeps the rounding of the sale';
const RREJ_MAIN = '- Rejected: P-5.r1 round up — loses a cent on every tie';
const RREJ_FREE = '- Rejected: not a rule — a loyalty tier — too early for the shop';
const RREJ_BRANCH = '- Rejected: P-5.r2 refund as credit — invites fraud';
const RETIRED_RULE = '- P-4.r9 retired by P-5.r1: replaced by the rounding rule';
const MAIN_PRODUCT = {
  [GLOSSARY]: ['# Glossary', '', G_MAIN, '', '## Retired', '', '- **Old term** — no longer used', ''].join('\n'),
  [RULES]: ['# Business rules', '', R_MAIN, RREJ_MAIN, RREJ_FREE, '', '## Retired', '', RETIRED_RULE, ''].join('\n'),
};
const BRANCH_PRODUCT = {
  [GLOSSARY]: ['# Glossary', '', G_MAIN, G_BRANCH, '', '## Retired', '', '- **Old term** — no longer used', ''].join('\n'),
  [RULES]: ['# Business rules', '', R_MAIN, R_BRANCH, RREJ_MAIN, RREJ_FREE, RREJ_BRANCH, '', '## Retired', '', RETIRED_RULE, ''].join('\n'),
};

/**
 * Main holds an epic E-1, a story S-1 (parent E-1, related R-2), a related ticket R-2 and conventions.md with L1 and one Rejected line; the story's branch adds L9 and a second Rejected line.
 * With `product` main also holds a glossary and business rules, the branch adds an entry, a rule and a refusal, and the story is claimed under `claim`.
 * No origin: the default ref is the local main.
 */
function sandbox(product?: { claim: string }): string {
  const repo = makeEmptyRepo();
  repos.push(repo);
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  gitRun(repo, 'config', 'user.name', 'an');
  gitRun(repo, 'config', 'commit.gpgsign', 'false');
  writeFiles(repo, {
    // a claim below the running release needs a base at that release too: the claim pin may not sit under the merge base's pin
    'accord/config.yml': product === undefined ? CONFIG : pinned(product.claim),
    'accord/tickets/E-1.md': EPIC,
    'accord/tickets/S-1.md': laneTicket('S-1', { frontmatter: ['parent: "E-1"', 'related:', '  - "R-2"'] }),
    'accord/tickets/R-2.md': laneTicket('R-2', { body: RELATED_BODY }).replace('title: "Export"', 'title: "Csv quoting"'),
    [CONVENTIONS]: L1 + '\n' + REJ1 + '\n',
    ...(product === undefined ? {} : MAIN_PRODUCT),
  });
  commitMsg(repo, 'base');
  gitRun(repo, 'branch', '-M', 'main');
  gitRun(repo, 'switch', '-q', '-c', 't/S-1');
  writeFiles(repo, { [CONVENTIONS]: L1 + '\n' + L9 + '\n' + REJ1 + '\n' + REJ2 + '\n', ...(product === undefined ? {} : BRANCH_PRODUCT) });
  commitMsg(repo, 'the branch adds a rule and a refusal');
  if (product !== undefined) {
    claimedUnder(repo, product.claim, 'S-1');
    writeFiles(repo, { 'accord/config.yml': CONFIG }); // the working copy runs the current release, as after an upgrade
  }
  return repo;
}

/** One block of a file, heading included, up to the next block heading. */
const block = (text: string, heading: string): string => {
  const at = text.startsWith(heading + '\n') ? 0 : text.indexOf('\n' + heading + '\n') + 1;
  if (at <= 0 && !text.startsWith(heading + '\n')) return '';
  const next = text.indexOf('\n\n## ', at + 1);
  return text.slice(at, next < 0 ? undefined : next).replace(/\n+$/, '');
};

/** `accord related S-1 --for <role> --out <name>`: the file's text, and the one stdout line. */
async function fileFor(repo: string, role: string, id = 'S-1'): Promise<{ text: string; out: string; bytes: Buffer }> {
  const r = await run(['related', id, '--for', role, '--out', role + '-input.md'], repo);
  expect(r.err).toBe('');
  expect(r.code).toBe(0);
  const file = join(repo, '.accord-reports', id, role + '-input.md');
  expect(existsSync(file)).toBe(true);
  const bytes = readFileSync(file);
  return { text: bytes.toString('utf8'), out: r.out, bytes };
}

it('risk:regression the scout file holds the ruleset the related tickets the Rejected lines and the epic block (8.5-ac-12 D-15 D-20)', async () => {
  const repo = sandbox();
  const { text, out, bytes } = await fileFor(repo, 'scout');
  // stdout is the one file line
  expect(out).toMatch(/^file: .*\/\.accord-reports\/S-1\/scout-input\.md\n$/);
  expect(out).not.toContain('\\');
  expect(text.startsWith(cliRuleset().replace(/\n+$/, '') + '\n\n')).toBe(true);
  expect(text).toContain('# Related tickets of S-1\n' + RELATED_DUTY + '\n\n## R-2 "Csv quoting" (open)');
  expect(text).toContain('- D-01 Quote every cell — "csv readers differ"');
  // the default branch's copy: the refusal the branch added is not there yet
  expect(block(text, '## Rejected')).toBe(['## Rejected', REJECTED_DUTY, REJ1].join('\n'));
  expect(text).toContain(EPIC_BLOCK + '\n' + EPIC_DUTY);
  expect(text).not.toContain('## Conventions');
  // the blocks come in the order the role map gives
  const at = (h: string): number => text.indexOf(h);
  expect(at('# Related tickets of')).toBeGreaterThan(at('# accord rules'));
  expect(at('\n## Rejected\n')).toBeGreaterThan(at('# Related tickets of'));
  expect(at('## Epic E-1')).toBeGreaterThan(at('\n## Rejected\n'));
  // UTF-8, no byte order mark, no carriage return
  expect([bytes[0], bytes[1], bytes[2]]).not.toEqual([0xef, 0xbb, 0xbf]);
  expect(text).not.toContain('\r');
});

it('risk:regression the planner file adds the working copy\'s conventions block (8.5-ac-12 D-06 D-20)', async () => {
  const repo = sandbox();
  const { text } = await fileFor(repo, 'planner');
  const conventions = block(text, '## Conventions');
  expect(conventions).toContain(WRITER_DUTY);
  expect(conventions).not.toContain(JUDGE_DUTY);
  // the branch's own copy: the rule and the refusal it added
  expect(conventions).toContain(L1);
  expect(conventions).toContain(L9);
  expect(conventions).toContain(REJ2);
  // one copy for the file: the Rejected block reads the working copy too
  expect(block(text, '## Rejected')).toBe(['## Rejected', REJECTED_DUTY, REJ1, REJ2].join('\n'));
  expect(text).toContain('# Related tickets of S-1');
  expect(text).toContain(EPIC_BLOCK + '\n' + EPIC_DUTY);
  expect(text.indexOf('\n## Conventions\n')).toBeGreaterThan(text.indexOf('## Epic E-1'));
});

it('risk:regression the critic file holds the scout file\'s blocks and nothing of the planner\'s direction (D-20)', async () => {
  const repo = sandbox();
  writeFiles(repo, { 'accord/tickets/S-1/direction.md': 'DIRECTION-MARKER the planner chose this way\n' });
  const scout = await fileFor(repo, 'scout');
  const critic = await fileFor(repo, 'critic');
  // the critic holds the scout's blocks and, from the product release, the business rules the scout never gets
  expect(critic.text.startsWith(scout.text)).toBe(true);
  expect(critic.text.slice(scout.text.length).match(/^## .*$/gm)).toEqual(['## Business rules']);
  expect(scout.text).not.toContain('DIRECTION-MARKER');
  expect(critic.text).not.toContain('DIRECTION-MARKER');
});

it('risk:security the judge file holds the default branch\'s conventions, the branch\'s change to them and no related tickets (8.5-ac-15 R-2 D-05 D-30)', async () => {
  const repo = sandbox();
  const { text } = await fileFor(repo, 'judge');
  expect(text.startsWith(cliRuleset().replace(/\n+$/, '') + '\n\n')).toBe(true);
  expect(text).not.toContain('# Related tickets of');
  expect(block(text, '## Rejected')).toBe(['## Rejected', REJECTED_DUTY, REJ1].join('\n'));
  expect(text).toContain(EPIC_BLOCK + '\n' + EPIC_DUTY);
  // the rules in force: the default branch's copy, under the judge's duty line, without what the branch added
  const conventions = block(text, '## Conventions');
  expect(conventions).toContain(JUDGE_DUTY);
  expect(conventions).toContain(L1);
  expect(conventions).not.toContain(L9);
  expect(conventions).not.toContain(REJ2);
  // the branch's own change, after the conventions: a block of its own under its own duty line
  const changed = block(text, '## Product files changed');
  expect(changed.startsWith('## Product files changed\n' + CHANGED_DUTY + '\n')).toBe(true);
  expect(changed).toContain('+' + L9);
  expect(changed).toContain('+' + REJ2);
  expect(text.indexOf('\n## Product files changed\n')).toBeGreaterThan(text.indexOf('\n## Conventions\n'));
  // one code path with the review package: the block is what core builds from the CLI loader's diff (D-30)
  const expected = changedBlock(productChange(repo, defaultRefOf(repo), 'HEAD'));
  expect(text.endsWith('\n\n' + expected + '\n')).toBe(true);
});

it('risk:regression a ticket with no parent gets no epic block and an unknown role is refused (D-20)', async () => {
  const repo = sandbox();
  const plain = await run(['related', 'R-2', '--for', 'scout'], repo);
  expect(plain.err).toBe('');
  expect(plain.code).toBe(0);
  expect(plain.out).toContain('# Related tickets of R-2');
  expect(plain.out).not.toContain('## Epic');
  // without --out the text is printed
  expect(plain.out.startsWith('# accord rules')).toBe(true);
  for (const args of [['--for', 'executor'], ['--for']]) {
    const bad = await run(['related', 'R-2', ...args], repo);
    expect(bad.code, args.join(' ')).toBe(2);
    expect(bad.out, args.join(' ')).toBe('');
  }
  const executor = await run(['related', 'R-2', '--for', 'executor'], repo);
  expect(executor.err).toContain(ROLES_ERROR);
  // --out belongs to --for: nothing is written without a role
  const lone = await run(['related', 'R-2', '--out', 'x.md'], repo);
  expect(lone.code).toBe(2);
  expect(existsSync(join(repo, '.accord-reports'))).toBe(false);
});

/** The business rules of the default branch as the judge's file reads them. */
const defaultRules = (repo: string, def: string | undefined): ReturnType<typeof readProductText> => readProductText(repo, { from: 'default', ref: def }, RULES);

const GOLDEN_LEGACY = fileURLToPath(new URL('./__golden__/related-0.31.txt', import.meta.url));

/** The ruleset put as a fixed word: it has its own tests, and a golden holding it would change with every release. */
const plain = (text: string): string => text.split(cliRuleset().replace(/\n+$/, '')).join('<ruleset>');

it('risk:regression a ticket claimed at 0.31.0 gets today\'s files and bare text byte for byte whatever product files the branch holds (14-06 D-22)', async () => {
  const repo = sandbox({ claim: '0.31.0' });
  const parts: string[] = [];
  for (const role of ['planner', 'scout', 'critic', 'judge']) parts.push('=== ' + role + ' ===\n' + plain((await fileFor(repo, role)).text));
  const bare = await run(['related', 'S-1'], repo);
  expect(bare.err).toBe('');
  expect(bare.code).toBe(0);
  parts.push('=== bare ===\n' + bare.out);
  await expect(parts.join('\n')).toMatchFileSnapshot(GOLDEN_LEGACY);
  // and none of the new blocks
  for (const never of ['## Glossary', '## Business rules', 'P-5.r1', 'Basket']) expect(parts.join('\n'), never).not.toContain(never);
}, 120_000);

it('risk:regression the planner file of a ticket claimed at 0.32.0 holds the glossary the rule index and the Rejected lines of both files, from the working copy (14-06 D-19 D-17)', async () => {
  const repo = sandbox({ claim: '0.32.0' });
  const { text } = await fileFor(repo, 'planner');
  expect(block(text, '## Glossary')).toBe(['## Glossary', GLOSSARY_DUTY, G_MAIN, G_BRANCH].join('\n'));
  expect(block(text, '## Business rules')).toBe(['## Business rules', RULES_WRITER_DUTY, R_MAIN, R_BRANCH].join('\n'));
  // conventions first, then business-rules.md: a rule-bound refusal shows its rule id and a refusal that is no rule is printed too
  expect(block(text, '## Rejected')).toBe(['## Rejected', REJECTED_DUTY, REJ1, REJ2, RREJ_MAIN, RREJ_FREE, RREJ_BRANCH].join('\n'));
  expect(block(text, '## Conventions')).toContain(WRITER_DUTY);
  const at = (h: string): number => text.indexOf('\n' + h + '\n');
  expect(at('## Epic E-1')).toBeLessThan(at('## Conventions'));
  expect(at('## Conventions')).toBeLessThan(at('## Glossary'));
  expect(at('## Glossary')).toBeLessThan(at('## Business rules'));
  // nothing under the Retired heading and no tombstone is delivered
  for (const never of ['Old term', 'P-4.r9', 'retired by']) expect(text, never).not.toContain(never);
}, 120_000);

it('risk:security the judge file of a ticket claimed at 0.32.0 holds the default branch\'s glossary, rules and refusals and the branch\'s change to all three files, the rule it adds named (14-07 D-19 D-01 T-14-16)', async () => {
  const repo = sandbox({ claim: '0.32.0' });
  const { text } = await fileFor(repo, 'judge');
  // the default branch's copy under the judge's duty: not the entry, the rule or the refusal the branch added
  expect(block(text, '## Glossary')).toBe(['## Glossary', GLOSSARY_DUTY, G_MAIN].join('\n'));
  expect(block(text, '## Business rules')).toBe(['## Business rules', RULES_JUDGE_DUTY, R_MAIN].join('\n'));
  expect(block(text, '## Rejected')).toBe(['## Rejected', REJECTED_DUTY, REJ1, RREJ_MAIN, RREJ_FREE].join('\n'));
  const def = defaultRefOf(repo);
  const three = [CONVENTIONS, GLOSSARY, RULES];
  const changed = block(text, '## Product files changed');
  expect(changed).toBe(changedBlock(productChange(repo, def, 'HEAD', three), defaultRules(repo, def)));
  expect(changed).toContain('+' + R_BRANCH);
  expect(changed).toContain('+' + G_BRANCH);
  expect(changed).toContain('+' + L9);
  expect(changed.split('\n').filter((l) => l.startsWith('added by this ticket: '))).toEqual(['added by this ticket: ' + R_BRANCH]);
  // the blocks come in the role map's order
  const at = (h: string): number => text.indexOf('\n' + h + '\n');
  expect(at('## Rejected')).toBeLessThan(at('## Conventions'));
  expect(at('## Conventions')).toBeLessThan(at('## Glossary'));
  expect(at('## Glossary')).toBeLessThan(at('## Business rules'));
  expect(at('## Business rules')).toBeLessThan(at('## Product files changed'));
  for (const never of ['Old term', 'P-4.r9', 'retired by']) expect(text, never).not.toContain(never);
}, 120_000);

it('risk:security a refused Rejected line of business-rules.md prints the placeholder naming that file and its line, never its text (14-06 D-01 T-14-14)', async () => {
  const repo = sandbox({ claim: '0.32.0' });
  const hostile = '- Rejected: P-5.r1 round ' + String.fromCodePoint(0x202e) + ' up — loses a cent';
  const lines = ['# Business rules', '', R_MAIN, hostile, RREJ_FREE, ''];
  writeFiles(repo, { 'accord/product/business-rules.md': lines.join('\n') });
  commitMsg(repo, 'a hostile refusal');
  const { text } = await fileFor(repo, 'planner');
  expect(block(text, '## Rejected')).toBe(['## Rejected', REJECTED_DUTY, REJ1, REJ2, withheldLine('accord/product/business-rules.md', 4), RREJ_FREE].join('\n'));
  expect(text).not.toContain(String.fromCodePoint(0x202e));
  // the same refusal in conventions.md names conventions.md
  writeFiles(repo, { [CONVENTIONS]: L1 + '\n- Rejected: a ' + String.fromCodePoint(0x202e) + ' b\n' });
  commitMsg(repo, 'a hostile conventions refusal');
  const again = await fileFor(repo, 'planner');
  expect(block(again.text, '## Rejected')).toContain(withheldLine(CONVENTIONS, 2));
}, 120_000);

it('risk:security the scout file of a ticket claimed at 0.32.0 holds the glossary and the Rejected lines of both files and never a rule (14-06 D-19 T-14-15 D-17)', async () => {
  const repo = sandbox({ claim: '0.32.0' });
  const { text } = await fileFor(repo, 'scout');
  // the default branch's copy: the entry, the rule and the refusal the branch added are not there yet
  expect(block(text, '## Glossary')).toBe(['## Glossary', GLOSSARY_DUTY, G_MAIN].join('\n'));
  expect(block(text, '## Rejected')).toBe(['## Rejected', REJECTED_DUTY, REJ1, RREJ_MAIN, RREJ_FREE].join('\n'));
  // no rule block and no rule's text: the scout reports what the code does, blind to the rules
  expect(text).not.toContain('## Business rules');
  for (const never of [R_MAIN, R_BRANCH, G_BRANCH, RREJ_BRANCH, RETIRED_RULE, 'Old term', 'money:']) expect(text, never).not.toContain(never);
  // the blocks come in the order the role map gives: the glossary last
  const at = (h: string): number => text.indexOf('\n' + h + '\n');
  expect(at('## Epic E-1')).toBeLessThan(at('## Glossary'));
}, 120_000);

it('risk:regression the critic file of a ticket claimed at 0.32.0 holds rules, Rejected lines and glossary beside the epic block, from the default branch (14-06 R1 D-19)', async () => {
  const repo = sandbox({ claim: '0.32.0' });
  const { text } = await fileFor(repo, 'critic');
  expect(block(text, '## Glossary')).toBe(['## Glossary', GLOSSARY_DUTY, G_MAIN].join('\n'));
  expect(block(text, '## Business rules')).toBe(['## Business rules', RULES_JUDGE_DUTY, R_MAIN].join('\n'));
  expect(block(text, '## Rejected')).toBe(['## Rejected', REJECTED_DUTY, REJ1, RREJ_MAIN, RREJ_FREE].join('\n'));
  expect(text).toContain(EPIC_BLOCK + '\n' + EPIC_DUTY);
  const at = (h: string): number => text.indexOf('\n' + h + '\n');
  expect(at('## Epic E-1')).toBeLessThan(at('## Glossary'));
  expect(at('## Glossary')).toBeLessThan(at('## Business rules'));
  for (const never of [R_BRANCH, G_BRANCH, RREJ_BRANCH, RETIRED_RULE, 'Old term']) expect(text, never).not.toContain(never);
}, 120_000);

it('risk:regression bare accord related at 0.32.0 prints the related tickets, the glossary, the rule index and the Rejected lines of both files from the working copy (14-06 R2 D-19 D-17)', async () => {
  const repo = sandbox({ claim: '0.32.0' });
  const r = await run(['related', 'S-1'], repo);
  expect(r.err).toBe('');
  expect(r.code).toBe(0);
  expect(r.out).toBe(
    [
      '# Related tickets of S-1',
      '',
      '## R-2 "Csv quoting" (open)',
      '### Vetoes',
      '- No emoji.',
      '### Decisions',
      '- D-01 Quote every cell — "csv readers differ"',
      '',
      ['## Glossary', GLOSSARY_DUTY, G_MAIN, G_BRANCH].join('\n'),
      '',
      ['## Business rules', RULES_INTENT_DUTY, R_MAIN, R_BRANCH].join('\n'),
      '',
      '## Rejected',
      REJ1,
      REJ2,
      RREJ_MAIN,
      RREJ_FREE,
      RREJ_BRANCH,
      '',
    ].join('\n'),
  );
});

it('risk:security no file or text of accord related holds a candidates line, a retired line or a line of a rules domain file (14-06 D-19 D-17)', async () => {
  const repo = sandbox({ claim: '0.32.0' });
  writeFiles(repo, { 'accord/product/candidates.md': '- CANDIDATE-MARKER a proposal not yet answered\n', 'accord/product/rules/money.md': '- DOMAIN-MARKER the reasons behind a rule\n' });
  commitMsg(repo, 'candidates and a domain file');
  const texts: string[] = [(await run(['related', 'S-1'], repo)).out];
  for (const role of ['planner', 'scout', 'critic']) texts.push((await fileFor(repo, role)).text);
  for (const text of texts) for (const never of ['CANDIDATE-MARKER', 'DOMAIN-MARKER', 'retired by', 'Old term', '## Retired']) expect(text, never).not.toContain(never);
}, 180_000);
