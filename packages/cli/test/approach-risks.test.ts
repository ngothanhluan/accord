// GitHub #521 (last item): an approach finding the approach critic left open or unverified needs the owner's accept, one by one, in the ledger's `## Owner decisions` before `accord approve` writes
// approved_hash, for a ticket claimed at or after APPROACH_ACCEPT_FROM (0.34.0, mocked below as the running release). Real git in temporary sandboxes.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { APPROACH_ACCEPT_FROM } from '@accord-dev/accord-core';
import { cleanup, commitAll, commitMsg, gitRun, makeLaneRepo, run, writeFiles } from './helpers/repo.js';
import { REVIEW, claimedRepo, codeCommit, finalReviewRepo, reviewText } from './helpers/review-budget.js';
import { CONFIG } from '../../../test/helpers/lane.js';

vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.34.0' } };
});

const APPROACH = join('accord', 'tickets', 'T-1', 'approach-review.md');
const LEDGER = 'accord/tickets/T-1/ledger.md';
const TICKET = join('accord', 'tickets', 'T-1.md');
const pinned = (v: string): string => CONFIG.replace(/accord: "[^"]*"/, `accord: "${v}"`);
const rec = (...rounds: string[]): string => 'Round record: 2\n\n' + rounds.join('');
const r = (n: number, mode: string, ...lines: string[]): string => '## Round ' + n + ' (' + mode + ')\n\n' + lines.join('\n') + '\n\n';
const accept = (words = 'yes, the retry can double-send; the receiver de-duplicates', at = '1.2'): string => `## Owner decisions\n- accepts approach ${at}: "${words}"\n`;

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

/** A ticket claimed under `claimPin`, its approach rounds committed after the claim, HEAD back on the running version's pin. */
function claimed(claimPin: string, record: string, ledger?: string): string {
  const repo = makeLaneRepo();
  dirs.push(repo);
  writeFiles(repo, { 'accord/config.yml': pinned(claimPin) });
  commitMsg(repo, 'claim: T-1');
  writeFiles(repo, { 'accord/config.yml': CONFIG, [APPROACH]: record, ...(ledger === undefined ? {} : { [LEDGER]: ledger }), 'notes.txt': 'work after the claim\n' });
  commitAll(repo, 'T-1 approach rounds');
  return repo;
}

const SHOULD = '2. Should — the retry can double-send — open';
const SHOULD_LINE = `- accepts approach 1.2: "<the owner's words>"`;

it('risk:regression accord approve refuses an open approach Should the owner has not accepted, prints the line to write, and approves once the ledger holds it (#521)', async () => {
  const repo = claimed(APPROACH_ACCEPT_FROM, rec(r(1, 'whole', '1. Must — the cache has no bound — fixed', SHOULD)));
  const before = readFileSync(join(repo, TICKET));
  const refused = await run(['approve', 'T-1'], repo);
  expect(refused.err).toBe('');
  expect(refused.code).toBe(1);
  expect(refused.out.startsWith('refused: T-1 has approach findings the critic left open that the owner has not accepted one by one')).toBe(true);
  expect(refused.out).toContain('Owner accept needed:');
  expect(refused.out).toContain(SHOULD);
  expect(refused.out).toContain(SHOULD_LINE);
  expect(refused.out).not.toContain('cache has no bound');
  expect(readFileSync(join(repo, TICKET)).equals(before)).toBe(true);
  expect(readFileSync(join(repo, TICKET), 'utf8')).not.toContain('approved_hash');

  writeFiles(repo, { [LEDGER]: accept() });
  commitAll(repo, 'the owner accepts 1.2');
  const approved = await run(['approve', 'T-1'], repo);
  expect(approved.err).toBe('');
  expect(approved.code).toBe(0);
  expect(readFileSync(join(repo, TICKET), 'utf8')).toContain('approved_hash');
}, 120_000);

const SHORT = ['show', 'T-1', '--approval', '--short'];
const accepting = (out: string): boolean => out.includes('## Owner accept needed');

it('risk:regression accord show --approval --short lists the findings that need an accept after the risks, with the line to write, and is today\'s view once each has its line (#521)', async () => {
  const record = rec(r(1, 'whole', SHOULD));
  const repo = claimed(APPROACH_ACCEPT_FROM, record);
  const shown = await run(SHORT, repo);
  expect(shown.code, shown.err).toBe(0);
  const part = shown.out.slice(shown.out.indexOf('## Owner accept needed'));
  expect(shown.out.indexOf('## Risks')).toBeGreaterThan(-1);
  expect(shown.out.indexOf('## Owner accept needed')).toBeGreaterThan(shown.out.indexOf('## Risks'));
  expect(part).toContain('accord approve refuses until each has its line under ## Owner decisions in accord/tickets/T-1/ledger.md');
  expect(part).toContain(`- round 1: ${SHOULD}`);
  expect(part).toContain(SHOULD_LINE);

  // the same record on a ticket claimed before the cut-off: the view the owner always had
  const older = claimed('0.33.1', record);
  const today = await run(SHORT, older);
  expect(accepting(today.out)).toBe(false);

  writeFiles(repo, { [LEDGER]: accept() });
  commitAll(repo, 'the owner accepts 1.2');
  const after = await run(SHORT, repo);
  expect(accepting(after.out)).toBe(false);
  expect(after.out).toBe(today.out);
}, 120_000);

it('risk:regression an unverified Must needs an accept; a Nice, a fixed or withdrawn Should and an open risk Must need none, and the risk Must still blocks as before (#521)', async () => {
  const repo = claimed(
    APPROACH_ACCEPT_FROM,
    rec(r(1, 'whole', '1. Must — the lock is never released — unverified: no code was read', '2. Nice — a shorter name — open', '3. Should — the log line is long — fixed', '4. Should — the batch size is guessed — withdrawn: it is a config value')),
  );
  const refused = await run(['approve', 'T-1'], repo);
  expect(refused.code).toBe(1);
  expect(refused.out).toContain('Owner accept needed:');
  expect(refused.out).toContain('1. Must — the lock is never released');
  expect(refused.out).toContain(`- accepts approach 1.1: "<the owner's words>"`);
  for (const none of ['a shorter name', 'the log line is long', 'the batch size is guessed']) expect(refused.out, none).not.toContain(none);
  expect(refused.out.match(/- accepts approach/g)).toHaveLength(1);

  writeFiles(repo, { [APPROACH]: rec(r(1, 'whole', '1. Must — the export overwrites the old file — open — risk: data-loss', SHOULD)) });
  commitAll(repo, 'a risk finding');
  const blocked = await run(['approve', 'T-1'], repo);
  expect(blocked.code).toBe(1);
  expect(blocked.out).toContain('blocks the approval');
  expect(blocked.out).not.toContain('Owner accept needed:');
  const shown = await run(SHORT, repo);
  expect(shown.out).toContain('## Blocking findings');
  expect(shown.out).toContain('- round 1: 2. Should');
  expect(shown.out.match(/- accepts approach 1\.2/g)).toHaveLength(1);
  expect(shown.out).not.toContain('accepts approach 1.1');
}, 120_000);

it('risk:regression the accept of the second approach cycle names its cycle, and an accept for cycle 1 does not answer it (#521)', async () => {
  const closed = "## Closed option B: the owner's no\n\n";
  const repo = claimed(APPROACH_ACCEPT_FROM, rec(r(1, 'whole', SHOULD)) + closed + r(1, 'whole', SHOULD), accept());
  const refused = await run(['approve', 'T-1'], repo);
  expect(refused.code).toBe(1);
  expect(refused.out).toContain(`- accepts approach 1.2 cycle 2: "<the owner's words>"`);
  writeFiles(repo, { [LEDGER]: accept('yes, in the second cycle too', '1.2 cycle 2') });
  commitAll(repo, 'the owner accepts 1.2 of cycle 2');
  expect((await run(['approve', 'T-1'], repo)).code).toBe(0);
}, 120_000);

it("risk:fail-open the accept line the refusal prints, pasted into the ledger unchanged, is no accept and approve still refuses (#521)", async () => {
  const repo = claimed(APPROACH_ACCEPT_FROM, rec(r(1, 'whole', SHOULD)));
  const refused = await run(['approve', 'T-1'], repo);
  expect(refused.code).toBe(1);
  const printed = /^\s*(- accepts approach 1\.2: .*)$/m.exec(refused.out)?.[1];
  expect(printed).toContain("<the owner's words>");
  writeFiles(repo, { [LEDGER]: `## Owner decisions
${printed}
` });
  commitAll(repo, 'the unedited line pasted');
  const again = await run(['approve', 'T-1'], repo);
  expect(again.code, again.out + again.err).toBe(1);
  expect(again.out).toContain('Owner accept needed:');
  expect(readFileSync(join(repo, TICKET), 'utf8')).not.toContain('approved_hash');
}, 120_000);

it('risk:regression an accept line the ledger holds in a form nobody reads is named once in the approve refusal, not once per finding (#521)', async () => {
  const repo = claimed(APPROACH_ACCEPT_FROM, rec(r(1, 'whole', SHOULD, '3. Should — the cache never expires — open')), '## Owner decisions\n- accepts approach 1.2: yes, fine\n');
  const refused = await run(['approve', 'T-1'], repo);
  expect(refused.code).toBe(1);
  expect(refused.out.match(/is not read/g)).toHaveLength(1);
  expect(refused.out).toMatch(/accord\/tickets\/T-1\/ledger\.md:\d+ under ## Owner decisions is not read: "- accepts approach 1\.2: yes, fine"/);
  expect(refused.out).toContain('1.3');
}, 120_000);

it('risk:regression a ticket claimed before APPROACH_ACCEPT_FROM approves with an open Should and no line, and its short view is today\'s (#521)', async () => {
  const repo = claimed('0.33.1', rec(r(1, 'whole', SHOULD)));
  const shown = await run(SHORT, repo);
  expect(shown.out).toContain(`- round 1: ${SHOULD}`);
  expect(accepting(shown.out)).toBe(false);
  const approved = await run(['approve', 'T-1'], repo);
  expect(approved.code, approved.out + approved.err).toBe(0);
  expect(readFileSync(join(repo, TICKET), 'utf8')).toContain('approved_hash');
}, 120_000);

// GitHub #521 (last item, part 2): the round-1 review package lists the approach findings the owner accepted, so each is answered against the built code.
const RISKS = '## Approach risks left open';
const AT = 'accord/tickets/T-1/approach-review.md';
const WORDS = 'yes, the retry can double-send';

/** A lane M ticket claimed under `claimPin` whose approach record holds an open Should and a fixed Must, and whose ledger holds the owner's accept of the Should; then one build commit. */
function builtWithAccept(claimPin: string): string {
  const repo = claimedRepo(claimPin, { [AT]: rec(r(1, 'whole', '1. Must — the cache has no bound — fixed', SHOULD)), 'accord/tickets/T-1/ledger.md': accept(WORDS) });
  dirs.push(repo);
  codeCommit(repo, 'built');
  return repo;
}

it('risk:regression the round-1 package lists an approach risk the owner accepted, with his words and the form each reviewer answers in (#521)', async () => {
  const repo = builtWithAccept('0.34.0');
  const pkg = await run(['review-package', 'T-1', '--out', 'p.md'], repo);
  expect(pkg.code, pkg.out + pkg.err).toBe(0);
  const text = readFileSync(join(repo, '.accord-reports', 'T-1', 'p.md'), 'utf8');
  const at = text.indexOf(RISKS);
  expect(at).toBeGreaterThan(-1);
  const section = text.slice(at, text.indexOf('\n## ', at + 1) < 0 ? undefined : text.indexOf('\n## ', at + 1));
  expect(section).toContain(`1.2: the retry can double-send — accepted by the owner: "${WORDS}"`);
  expect(section).not.toContain('the cache has no bound');
  expect(section).toContain('Answer each one in your reply on its own line: Approach risk <r>.<n>: holds — <path>:<line>');
  expect(section).toContain('Approach risk <r>.<n>: does not hold — <path>:<line>');
  expect(text.indexOf('## Rulings that name a file')).toBeLessThan(at);
}, 120_000);

const packageOf = async (repo: string, ...args: string[]): Promise<string> => {
  const pkg = await run(['review-package', 'T-1', ...args], repo);
  expect(pkg.code, pkg.out + pkg.err).toBe(0);
  return pkg.out;
};
const baselineOf = (repo: string): string => /baseline: (\S+)/.exec(readFileSync(join(repo, 'accord/tickets/T-1/plan.md'), 'utf8'))?.[1] as string;

it('risk:regression no accepted approach finding, a ticket claimed before APPROACH_ACCEPT_FROM, and an accept of a finding that was not left open give the round-1 package without the section (#521)', async () => {
  const none = claimedRepo('0.34.0', { [AT]: rec(r(1, 'whole', SHOULD)) });
  dirs.push(none);
  codeCommit(none, 'built');
  expect(await packageOf(none)).not.toContain(RISKS);

  const older = claimedRepo('0.33.1', { [AT]: rec(r(1, 'whole', SHOULD)), 'accord/tickets/T-1/ledger.md': accept(WORDS) });
  dirs.push(older);
  codeCommit(older, 'built');
  expect(await packageOf(older)).not.toContain(RISKS);

  const fixed = claimedRepo('0.34.0', { [AT]: rec(r(1, 'whole', '2. Should — the retry can double-send — fixed')), 'accord/tickets/T-1/ledger.md': accept(WORDS) });
  dirs.push(fixed);
  codeCommit(fixed, 'built');
  expect(await packageOf(fixed)).not.toContain(RISKS);
}, 300_000);

it('risk:regression the section names the cycle from the second approach cycle and prints only the last cycle\'s accepted findings, from the critic\'s text and the owner\'s words alone (#521)', async () => {
  const closed = "## Closed option B: the owner's no\n\n";
  const record = rec(r(1, 'whole', SHOULD)) + closed + r(1, 'whole', '2. Should — the retry can double-send — open — rests on: ac-1');
  const repo = claimedRepo('0.34.0', { [AT]: record, 'accord/tickets/T-1/ledger.md': accept('yes, in the first cycle') + '- accepts approach 1.2 cycle 2: "yes, in the second cycle too"\n', 'accord/tickets/T-1/direction.md': 'the planner chose the retry because of a secret reason\n' });
  dirs.push(repo);
  codeCommit(repo, 'built');
  const text = await packageOf(repo);
  const at = text.indexOf(RISKS);
  expect(at).toBeGreaterThan(-1);
  const section = text.slice(at, text.indexOf('\n## ', at + 1));
  expect(section).toContain('1.2 cycle 2: the retry can double-send — accepted by the owner: "yes, in the second cycle too"');
  expect(section).not.toContain('first cycle');
  expect(section).not.toContain('secret reason');
  expect(section).not.toContain('rests on');
}, 120_000);

it('risk:regression the adversarial package, a later round\'s package and the final review package print no approach risks section (#521)', async () => {
  const b = finalReviewRepo('0.34.0', 'M', { [AT]: rec(r(1, 'whole', SHOULD)) });
  dirs.push(b.repo);
  const ledger = 'accord/tickets/T-1/ledger.md';
  writeFiles(b.repo, { [ledger]: readFileSync(join(b.repo, ledger), 'utf8') + '\n' + accept(WORDS) });
  commitMsg(b.repo, 'the owner accepts 1.2');
  // later round: round 1 is recorded, so the package re-checks fixes
  expect(await packageOf(b.repo)).not.toContain(RISKS);
  // the final review package and the adversarial package built before it is recorded
  expect(await packageOf(b.repo, '--base', b.baseline)).not.toContain(RISKS);
  expect(await packageOf(b.repo, '--lens', 'adversarial', '--base', b.baseline)).not.toContain(RISKS);
  expect(await packageOf(b.repo, '--lens', 'adversarial', '--base', b.baseline)).not.toContain('accepted by the owner');
}, 300_000);

it('risk:regression the round-1 package of the same sandbox, before any round, lists the risk and the --base package of it does not (#521)', async () => {
  const repo = builtWithAccept('0.34.0');
  expect(await packageOf(repo)).toContain(RISKS);
  expect(await packageOf(repo, '--base', baselineOf(repo))).not.toContain(RISKS);
}, 300_000);

// GitHub #521 (last item, part 2): `accord round` refuses the next round while round 1 of the review record holds no answer for an approach risk its package listed.
/** Writes and commits round 1 of the sandbox's review.md: its head is the repository's HEAD, its lines are `lines`, and it records the security and smell lines a round of a 0.34.0 claim needs. */
function recordRound1(repo: string, ...lines: string[]): void {
  const head = gitRun(repo, 'rev-parse', 'HEAD').trim();
  writeFiles(repo, { [REVIEW]: reviewText([{ head, lines }], '', true) });
  commitMsg(repo, 'T-1 round 1');
}

it('risk:regression accord round refuses round 1 recorded with no answer for the listed approach risk, names it and the two answer forms, and goes on once it is answered (#521)', async () => {
  const repo = builtWithAccept('0.34.0');
  recordRound1(repo, 'No findings');
  const refused = await run(['round', 'T-1'], repo);
  expect(refused.out).toContain('refused:');
  expect(refused.out).toContain('round 1 of cycle 1: its package listed approach risk 1.2, and no reviewer answered it');
  expect(refused.out).toContain('Approach risk 1.2: holds — <path>:<line>');
  expect(refused.out).toContain('Approach risk 1.2: does not hold — <path>:<line>');

  recordRound1(repo, 'No findings', 'Approach risk 1.2: does not hold — src/a.ts:1');
  const after = await run(['round', 'T-1'], repo);
  expect(after.out).not.toContain('approach risk');
  expect(after.out).not.toContain('Approach risk');
}, 300_000);

it('risk:regression an approach-risk answer is read in the tree of the head round 1 recorded: a later fix that shrinks the file does not refuse it, and a file that only exists later is no place (#521)', async () => {
  const repo = builtWithAccept('0.34.0');
  writeFiles(repo, { 'src/big.ts': 'one\ntwo\nthree\nfour\nfive\n' });
  commitMsg(repo, 'code: a longer file');
  recordRound1(repo, 'No findings', 'Approach risk 1.2: does not hold — src/big.ts:5');
  // the fix a holds answer asks for shrinks the cited file, and a new file appears
  writeFiles(repo, { 'src/big.ts': 'one\n', 'src/later.ts': 'x\n' });
  commitMsg(repo, 'fix: shrink');
  const after = await run(['round', 'T-1'], repo);
  expect(after.out).not.toContain('does not exist');
  const repo2 = builtWithAccept('0.34.0');
  recordRound1(repo2, 'No findings', 'Approach risk 1.2: does not hold — src/later.ts:1');
  writeFiles(repo2, { 'src/later.ts': 'x\n' });
  commitMsg(repo2, 'code: the file appears after round 1');
  const refused = await run(['round', 'T-1'], repo2);
  expect(refused.out).toContain('src/later.ts:1, and that place does not exist');
}, 300_000);

it('risk:fail-open accord round refuses an approach-risk answer whose place is no line of a file in the tree and goes on once the place exists (#521)', async () => {
  // a fresh sandbox for each place: a round head must be a commit the record has not moved past
  for (const place of ['src/missing.ts:9', 'src/a.ts:50', '../a.ts:1', 'src/:1']) {
    const repo = builtWithAccept('0.34.0');
    recordRound1(repo, 'No findings', `Approach risk 1.2: does not hold — ${place}`);
    const refused = await run(['round', 'T-1'], repo);
    expect(refused.out, place + refused.out).toContain('refused:');
    expect(refused.out, place).toContain(`${place}, and that place does not exist in the tree of the head round 1 recorded`);
  }
  const repo = builtWithAccept('0.34.0');
  recordRound1(repo, 'No findings', 'Approach risk 1.2: does not hold — src/a.ts:1');
  const after = await run(['round', 'T-1'], repo);
  expect(after.out).not.toContain('does not exist in the working tree');
  expect(after.out).not.toContain('Approach risk');
}, 300_000);

it('risk:fail-open an accept written after round 1 was recorded is not asked of round 1, so a ticket first asked its accept at Done can be walked on; an accept round 1 held still is (#521)', async () => {
  const repo = claimedRepo('0.34.0', { [AT]: rec(r(1, 'whole', '1. Must — the cache has no bound — fixed', SHOULD)) });
  dirs.push(repo);
  codeCommit(repo, 'built');
  recordRound1(repo, 'No findings');
  // the owner's accept is written and committed only now, after the round was recorded
  writeFiles(repo, { [LEDGER]: accept(WORDS) });
  commitMsg(repo, 'ledger: the owner accepts approach 1.2');
  const late = await run(['round', 'T-1'], repo);
  expect(late.out).not.toContain('no reviewer answered it');
  expect(late.out).not.toContain('approach risk');
  // the same accept written before round 1 is asked of it
  const before = builtWithAccept('0.34.0');
  recordRound1(before, 'No findings');
  const asked = await run(['round', 'T-1'], before);
  expect(asked.out).toContain('its package listed approach risk 1.2, and no reviewer answered it');
}, 300_000);

/** Records round 1 of the sandbox's review.md through `accord record round` from a reply holding `lines`, adds the smell lens's empty reply a 0.34.0 claim needs, and commits the record. */
async function recordReply(repo: string, ...lines: string[]): Promise<{ code: number; out: string; err: string }> {
  writeFiles(repo, { 'reply.md': lines.join('\n') + '\n', 'smell.md': 'No findings\n' });
  const recorded = await run(['record', 'round', 'T-1', 'reply.md'], repo);
  if (recorded.code !== 0) return recorded;
  const smell = await run(['record', 'round', 'T-1', 'smell.md', '--lens', 'smell', '--append'], repo);
  expect(smell.code, smell.out + smell.err).toBe(0);
  commitMsg(repo, 'T-1 round 1');
  return recorded;
}

it('risk:regression an approach-risk answer citing a line range is recorded by accord record round and accepted by accord round; a range past the end of the file is refused (#521)', async () => {
  const repo = builtWithAccept('0.34.0');
  writeFiles(repo, { 'src/a.ts': 'export const a = 1;\nexport const b = 2;\nexport const c = 3;\n' });
  commitMsg(repo, 'code: three lines');
  const recorded = await recordReply(repo, 'Approach risk 1.2: does not hold — src/a.ts:1-3', 'No findings');
  expect(recorded.code, recorded.out + recorded.err).toBe(0);
  expect(recorded.out).not.toContain('prose');
  expect(readFileSync(join(repo, REVIEW), 'utf8')).toContain('\nApproach risk 1.2: does not hold — src/a.ts:1-3\n');
  const after = await run(['round', 'T-1'], repo);
  expect(after.out).not.toContain('Approach risk');
  expect(after.out).not.toContain('approach risk');

  const past = builtWithAccept('0.34.0');
  writeFiles(past, { 'src/a.ts': 'export const a = 1;\nexport const b = 2;\nexport const c = 3;\n' });
  commitMsg(past, 'code: three lines');
  expect((await recordReply(past, 'Approach risk 1.2: does not hold — src/a.ts:2-9', 'No findings')).code).toBe(0);
  const refused = await run(['round', 'T-1'], past);
  expect(refused.out).toContain('refused:');
  expect(refused.out).toContain('src/a.ts:2-9, and that place does not exist in the tree of the head round 1 recorded');
}, 300_000);

it('risk:fail-open an approach-risk answer citing a line of a file over 16 MiB is refused, as the working-tree check refused it, not passed as unread (#521)', async () => {
  const repo = builtWithAccept('0.34.0');
  writeFiles(repo, { 'src/huge.txt': 'x\n'.repeat(9 * 1024 * 1024) });
  commitMsg(repo, 'code: a file over the read cap');
  recordRound1(repo, 'No findings', 'Approach risk 1.2: does not hold — src/huge.txt:2');
  const refused = await run(['round', 'T-1'], repo);
  expect(refused.out).toContain('src/huge.txt:2, and that place does not exist in the tree of the head round 1 recorded');
}, 300_000);
