// Product delivery, the record of what was delivered: `accord review-package` writes the delivered rule ids with the hash of each and the commit it was built at to `.accord-reports/<id>/delivered-review.txt`, and
// `accord record round` copies them into the round as `Delivered:` lines, a host fact a reply can never type. A finding may rest on `rule <id>` only when the ticket's own record says the rule was delivered.
// `accord related --for critic --out` does the same for the plan and approach records.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { claimedUnder, cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';
import { CONFIG, laneTicket, PLAN, pinned } from '../../../test/helpers/lane.js';

const RULES = 'accord/product/business-rules.md';
const RULE_A = '- P-5.r1 money: amounts are rounded to two decimal places';
const RULE_NEW = '- T-1.r1 money: a refund keeps the rounding of the sale';
const REVIEW = 'accord/tickets/T-1/review.md';
const PLAN_REVIEW = 'accord/tickets/T-1/plan-review.md';
const DELIVERED = '.accord-reports/T-1/delivered-review.txt';

function identity(repo: string): void {
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  gitRun(repo, 'config', 'user.name', 'an');
  gitRun(repo, 'config', 'commit.gpgsign', 'false');
}

/** Main holds the rule P-5.r1 and a ticket T-1 claimed at `claim`; the branch commits code and adds the rule T-1.r1. */
function sandbox(claim = '0.32.0'): string {
  const repo = makeEmptyRepo();
  try {
    identity(repo);
    writeFiles(repo, {
      // a claim below the running release needs a base at that release too: the claim pin may not sit under the merge base's pin
      'accord/config.yml': pinned(claim),
      'accord/tickets/T-1.md': laneTicket('T-1'),
      'accord/product/conventions.md': '- Keep every function under forty lines.\n',
      [RULES]: ['# Business rules', '', RULE_A, '- Rejected: P-5.r1 round half to even — the finance team wants half away from zero', ''].join('\n'),
      'src/a.ts': 'export const a = 1;\n',
    });
    const base = commitMsg(repo, 'claim: T-1');
    gitRun(repo, 'branch', '-M', 'main');
    gitRun(repo, 'switch', '-q', '-c', 't/T-1');
    // the claim comes first on the branch, as in a real ticket: an empty claim commit at the tip would be no code commit for a round head to stand on
    claimedUnder(repo, claim, 'T-1');
    writeFiles(repo, { 'accord/tickets/T-1/plan.md': PLAN.replace('abc1234', base), 'src/a.ts': 'export const a = 2;\n', [RULES]: ['# Business rules', '', RULE_A, RULE_NEW, ''].join('\n') });
    commitMsg(repo, 'code and a rule');
    writeFiles(repo, { 'accord/config.yml': CONFIG }); // the working copy runs the current release, as after an upgrade
    return repo;
  } catch (e) {
    cleanup(repo);
    throw e;
  }
}

const head = (repo: string): string => gitRun(repo, 'rev-parse', 'HEAD').trim();
const text = (repo: string, file: string): string => readFileSync(join(repo, file), 'utf8');
const reply = (repo: string, body: string): void => writeFileSync(join(repo, 'reply.md'), body);
const FINDING = (ground: string): string => `1. Must — correctness — the refund rounds the wrong way — src/a.ts:1\n   rests on: ${ground}\n   kind: other\n`;

it('risk:security a finding resting on a delivered rule holds and one resting on an id never delivered does not, checked against the ticket\'s own record (14-08 D-19 M2)', async () => {
  const repo = sandbox();
  try {
    const pkg = await run(['review-package', 'T-1', '--out', 'package.md'], repo);
    expect(pkg.err).toBe('');
    expect(pkg.code).toBe(0);
    // the file names the commit and each rule with the hash of its line, the rule the ticket added marked
    const file = text(repo, DELIVERED).split('\n');
    expect(file[0]).toBe(`head: ${head(repo)}`);
    expect(file[1]).toMatch(/^Delivered: P-5\.r1 [0-9a-f]{16}; T-1\.r1 [0-9a-f]{16} \(added\)$/);
    // round 1
    reply(repo, FINDING('ac-1'));
    const first = await run(['record', 'round', 'T-1', 'reply.md'], repo);
    expect(first.err).toBe('');
    expect(first.code, first.out).toBe(0);
    expect(first.out).not.toContain('Delivered');
    expect(text(repo, REVIEW)).toContain(file[1]);
    // round 2 is asked for grounds: a delivered rule is one, an id the record never named is not
    writeFiles(repo, { 'src/b.ts': 'export const b = 1;\n' });
    commitMsg(repo, 'a fix');
    expect((await run(['review-package', 'T-1', '--out', 'package.md'], repo)).code).toBe(0);
    reply(repo, FINDING('rule P-5.r1'));
    const held = await run(['record', 'round', 'T-1', 'reply.md'], repo);
    expect(held.err).toBe('');
    expect(held.code).toBe(0);
    expect(text(repo, REVIEW)).toContain('Must 1: the refund rounds the wrong way — src/a.ts:1 — open — rests on: rule P-5.r1');
    const asked = await run(['round', 'T-1'], repo);
    expect(asked.out).not.toContain('a ticket line it rests on');
    reply(repo, FINDING('rule P-9.r9'));
    const not = await run(['record', 'round', 'T-1', 'reply.md', '--append'], repo);
    // the appended finding rests on an id no round delivered: the record says so, whether the verb refuses it or the round check reports it
    const after = await run(['round', 'T-1'], repo);
    expect(not.out + after.out).toContain('a ticket line it rests on');
  } finally {
    cleanup(repo);
  }
}, 240_000);

it('risk:security a reply cannot type a Delivered line, a package built at another commit is never copied, and the critic file follows the same head rule (14-08 T-14-19 T-14-20 R2 M2)', async () => {
  const repo = sandbox();
  try {
    expect((await run(['review-package', 'T-1', '--out', 'package.md'], repo)).code).toBe(0);
    // a reply that types its own line is refused by name and nothing is written
    reply(repo, FINDING('rule P-9.r9') + 'Delivered: P-9.r9 0123456789abcdef\n');
    const forged = await run(['record', 'round', 'T-1', 'reply.md'], repo);
    expect(forged.code).toBe(1);
    expect(forged.out).toMatch(/^refused: line 4 of reply\.md: a Delivered line/);
    expect(existsSync(join(repo, REVIEW))).toBe(false);
    // a commit after the package: the round has no Delivered line and the note names the head mismatch
    writeFiles(repo, { 'src/c.ts': 'export const c = 1;\n' });
    commitMsg(repo, 'a commit after the package');
    reply(repo, FINDING('ac-1'));
    const stale = await run(['record', 'round', 'T-1', 'reply.md'], repo);
    expect(stale.code).toBe(0);
    expect(stale.out).toContain('head mismatch');
    expect(stale.out).toContain('no Delivered: line was written');
    expect(text(repo, REVIEW)).not.toContain('Delivered:');
    // a file whose head was edited to another commit is never copied, whatever its lines say
    expect((await run(['review-package', 'T-1', '--out', 'package.md'], repo)).code).toBe(0);
    writeFileSync(join(repo, DELIVERED), text(repo, DELIVERED).replace(/^head: [0-9a-f]+/, 'head: ' + 'a'.repeat(40)) + 'Delivered: P-9.r9 0123456789abcdef\n');
    const edited = await run(['record', 'round', 'T-1', 'reply.md'], repo);
    expect(edited.code, edited.out).toBe(0);
    expect(text(repo, REVIEW)).not.toContain('Delivered:');
    // the critic's related file writes the delivered files of the plan and approach records, and a plan round copies them
    const rel = await run(['related', 'T-1', '--for', 'critic', '--out', 'critic.md'], repo);
    expect(rel.err).toBe('');
    expect(rel.code).toBe(0);
    for (const name of ['plan', 'approach']) {
      const lines = text(repo, `.accord-reports/T-1/delivered-${name}.txt`).split('\n');
      expect(lines[0]).toBe(`head: ${head(repo)}`);
      // the critic is given the default branch's rules: the one the ticket adds is not among them
      expect(lines[1]).toMatch(/^Delivered: P-5\.r1 [0-9a-f]{16}$/);
    }
    reply(repo, FINDING('rule P-5.r1').replace(/^1\. Must — correctness — /, '1. Must — '));
    const plan = await run(['record', 'round', 'T-1', 'reply.md', '--plan'], repo);
    expect(plan.err).toBe('');
    expect(plan.code).toBe(0);
    expect(text(repo, PLAN_REVIEW)).toMatch(/\nDelivered: P-5\.r1 [0-9a-f]{16}\n/);
    // a commit after the file: the next plan round gets no line and the note says why
    writeFiles(repo, { 'src/d.ts': 'export const d = 1;\n' });
    commitMsg(repo, 'later');
    const later = await run(['record', 'round', 'T-1', 'reply.md', '--plan'], repo);
    expect(later.code).toBe(0);
    expect(later.out).toContain('head mismatch');
  } finally {
    cleanup(repo);
  }
}, 240_000);

it('risk:regression a ticket claimed at 0.31.0 gets no delivered file and no Delivered line, and a finding resting on a rule holds nothing (14-08 R4 D-22)', async () => {
  const repo = sandbox('0.31.0');
  try {
    expect((await run(['review-package', 'T-1', '--out', 'package.md'], repo)).code).toBe(0);
    expect(existsSync(join(repo, DELIVERED))).toBe(false);
    reply(repo, FINDING('ac-1'));
    const r = await run(['record', 'round', 'T-1', 'reply.md'], repo);
    expect(r.code).toBe(0);
    expect(r.out).not.toContain('Delivered');
    expect(text(repo, REVIEW)).not.toContain('Delivered:');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:security a package built before a commit that changes the business rules vouches for no rule of the round, although that commit changes no code', async () => {
  const repo = sandbox();
  try {
    commitMsg(repo, 'the working config'); // so the next commit holds the rule alone
    expect((await run(['review-package', 'T-1', '--out', 'package.md'], repo)).code).toBe(0);
    writeFiles(repo, { [RULES]: text(repo, RULES) + '- T-1.r2 money: a fee is never refunded\n' });
    commitMsg(repo, 'one more rule');
    reply(repo, 'No findings\n');
    const rec = await run(['record', 'round', 'T-1', 'reply.md'], repo);
    expect(rec.code, rec.out + rec.err).toBe(0);
    expect(rec.out).toContain('head mismatch');
    expect(text(repo, REVIEW)).not.toContain('Delivered:');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a package built after a rule commit vouches for its rules in a round recorded at the Head: it printed, the code commit before', async () => {
  const repo = sandbox();
  try {
    const code = commitMsg(repo, 'the working config');
    writeFiles(repo, { [RULES]: text(repo, RULES) + '- T-1.r2 money: a fee is never refunded\n' });
    commitMsg(repo, 'one more rule');
    const pkg = await run(['review-package', 'T-1', '--out', 'package.md'], repo);
    expect(pkg.out).toContain(`Head: ${code}`);
    reply(repo, 'No findings\n');
    const rec = await run(['record', 'round', 'T-1', 'reply.md', '--head', code], repo);
    expect(rec.code, rec.out + rec.err).toBe(0);
    expect(rec.out).not.toContain('head mismatch');
    expect(text(repo, REVIEW)).toMatch(/^Delivered: .*T-1\.r2 /m);
  } finally {
    cleanup(repo);
  }
}, 120_000);
