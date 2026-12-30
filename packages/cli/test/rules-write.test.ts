// Phase 14 plan 03: `accord rules write <file> [--ticket <id>]` puts accepted product-rule actions either on a new rules/<date>-<initials> branch cut from origin's default branch
// (a ticketless id, a temporary worktree, the checkout untouched) or, with --ticket, into the checkout's own business-rules.md with ids of that ticket and no commit.
// Real git in tmp sandboxes with a bare origin; nothing here reaches the real origin.
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { CONFIG, gateReadyIn, junit, LANE_S_BODY, laneTicket, P, pinned, REPORT } from '../../../test/helpers/lane.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';
import { makeClone } from './helpers/worktree.js';
import type { Clone } from './helpers/worktree.js';

const clones: Clone[] = [];
const dirs: string[] = [];
afterEach(() => {
  while (clones.length > 0) clones.pop()?.cleanupAll();
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const stamp = (): string => new Date().toISOString().slice(0, 10).replaceAll('-', '');
const tempFolders = (): string[] => readdirSync(tmpdir()).filter((n) => n.startsWith('accord-product-')).sort();
const RULES = 'accord/product/business-rules.md';
const PEOPLE = 'people:\n  fixture@example.invalid: AB\n';
const BRANCH = /^branch: (rules\/(\d{8})-AB)$/m;

/** A clone whose default branch holds `files`, with the bare origin that holds them too. */
function clone(files: Record<string, string> = {}, config: string = CONFIG + PEOPLE): Clone {
  const c = makeClone();
  clones.push(c);
  writeFiles(c.root, { 'accord/config.yml': config, ...files });
  c.git('add', '-A');
  c.git('commit', '-q', '--allow-empty', '-m', 'product');
  c.git('push', '-q', 'origin', 'main');
  return c;
}

/** The action lines as the skill writes them: a file outside the repository. */
function actions(text: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'accord-actions-'));
  dirs.push(dir);
  const file = join(dir, 'actions.txt');
  writeFileSync(file, text);
  return file;
}

const BODY = 'billing: Amounts are rounded half away from zero';

it('risk:data-loss a ticketless rule reaches origin on its own branch with a ticketless id and the checkout is unchanged (D-06 D-17)', async () => {
  const c = clone();
  const before = [c.git('rev-parse', 'HEAD'), c.git('status', '--porcelain', '--untracked-files=all'), readFileSync(join(c.root, 'accord/config.yml'), 'utf8')];
  const folders = tempFolders();

  const r = await run(['rules', 'write', actions(`add: ${BODY}\n`)], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  const m = BRANCH.exec(r.out);
  expect(m, r.out).not.toBeNull();
  const [, branch, date] = m as RegExpExecArray;
  expect([stamp(), new Date().toISOString().slice(0, 10).replaceAll('-', '')]).toContain(date);
  expect(gitRun(c.remote, 'branch', '--list', 'rules/*').trim()).toBe(branch);

  // one commit over main, whose file holds one live line with the ticketless id
  expect(gitRun(c.remote, 'rev-list', '--count', `main..${branch}`).trim()).toBe('1');
  const file = gitRun(c.remote, 'show', `${branch}:${RULES}`);
  expect(file.replace(/<!--[\s\S]*?-->/g, '').split('\n').filter((l) => l.startsWith('- '))).toEqual([`- ${date}-AB.r2 ${BODY}`]);
  expect(gitRun(c.remote, 'diff', '--name-only', 'main', branch).trim()).toBe(RULES);

  // the checkout is untouched, and no throwaway folder or branch is left
  expect([c.git('rev-parse', 'HEAD'), c.git('status', '--porcelain', '--untracked-files=all'), readFileSync(join(c.root, 'accord/config.yml'), 'utf8')]).toEqual(before);
  expect(c.git('branch', '--list', 'rules/*').trim()).toBe('');
  expect(c.git('worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree '))).toHaveLength(1);
  expect(tempFolders()).toEqual(folders);
});

it('risk:data-loss a second ticketless run by one person on one day is refused and pushes nothing (D-17)', async () => {
  const c = clone();
  const first = await run(['rules', 'write', actions(`add: ${BODY}\n`)], c.root);
  expect(first.code, first.out + first.err).toBe(0);
  const branch = BRANCH.exec(first.out)?.[1] as string;
  const tip = gitRun(c.remote, 'rev-parse', branch).trim();
  const again = await run(['rules', 'write', actions('add: billing: Another rule is written the same day\n')], c.root);
  expect(again.code, again.out + again.err).toBe(2);
  expect(again.err).toContain(`${branch} already exists on origin`);
  expect(gitRun(c.remote, 'rev-parse', branch).trim()).toBe(tip);
});

it('risk:security a git user with no people entry is refused naming the fix and nothing is pushed (D-17)', async () => {
  const c = clone({}, CONFIG);
  const r = await run(['rules', 'write', actions(`add: ${BODY}\n`)], c.root);
  expect(r.code, r.out + r.err).toBe(2);
  expect(r.err).toContain('people');
  expect(r.err).toContain('fixture@example.invalid');
  expect(gitRun(c.remote, 'branch', '--list', 'rules/*').trim()).toBe('');
});

it('risk:regression the commit of a separate-PR write carries the product subject and commits.subjects.product changes it (D-06)', async () => {
  const c = clone();
  const r = await run(['rules', 'write', actions(`add: ${BODY}\n`)], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  const branch = BRANCH.exec(r.out)?.[1] as string;
  expect(gitRun(c.remote, 'log', '-1', '--format=%s', branch).trim()).toBe(`product: ${branch}`);
  expect(r.out).toContain(`title: product: ${branch}`);

  const other = clone({}, CONFIG + PEOPLE + 'commits:\n  subjects:\n    product: "docs(accord): product {id}"\n');
  const t = await run(['rules', 'write', actions(`add: ${BODY}\n`)], other.root);
  expect(t.code, t.out + t.err).toBe(0);
  const named = BRANCH.exec(t.out)?.[1] as string;
  expect(gitRun(other.remote, 'log', '-1', '--format=%s', named).trim()).toBe(`docs(accord): product ${named}`);
});

// --- in a ticket: the checkout's own file, ids of the ticket, nothing committed ---

const APPROVED = laneTicket('ST-9', { frontmatter: ['approved_hash: "fnv1a64:0123456789abcdef"'] });
const DRAFT = laneTicket('ST-8');
const working = (c: Clone): string => readFileSync(join(c.root, RULES), 'utf8');

it('risk:data-loss rules write --ticket writes ids of that ticket above the highest on the working copy and the default branch, prints each line, and commits nothing (D-06 D-17)', async () => {
  const c = clone({ 'accord/tickets/ST-9.md': APPROVED, [RULES]: '# Business rules\n\n- ST-9.r1 money: kept\n- ST-9.r5 money: only on the default branch\n' });
  // the working copy lost the r5 line without committing it: the writer must still skip 5
  writeFiles(c.root, { [RULES]: '# Business rules\n\n- ST-9.r1 money: kept\n' });
  const head = c.git('rev-parse', 'HEAD');

  const r = await run(['rules', 'write', actions('add: money: Amounts are rounded half away from zero\nadd: time: A request expires after 30 days\n'), '--ticket', 'ST-9'], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  const wrote = r.out.split('\n').filter((l) => l.startsWith('wrote: '));
  expect(wrote).toHaveLength(2);
  const text = working(c);
  expect(text).toBe('# Business rules\n\n- ST-9.r1 money: kept\n- ST-9.r6 money: Amounts are rounded half away from zero\n- ST-9.r7 time: A request expires after 30 days\n');
  const lines = text.split('\n');
  for (const l of wrote) {
    const m = /^wrote: accord\/product\/business-rules\.md:(\d+): (.*)$/.exec(l);
    expect(m, l).not.toBeNull();
    expect(lines[Number((m as RegExpExecArray)[1]) - 1]).toBe((m as RegExpExecArray)[2]);
  }
  // no commit, no branch, no push: the file is the only change
  expect(c.git('rev-parse', 'HEAD')).toBe(head);
  expect(c.git('status', '--porcelain', '--untracked-files=all').trim()).toBe(`M ${RULES}`);
  expect(c.git('branch', '--list').trim().replace('* ', '')).toBe('main');
  expect(gitRun(c.remote, 'branch', '--list').trim().replace('* ', '')).toBe('main');
});

it('risk:data-loss rules write --ticket refuses an id that is no ticket of the checkout, an unapproved ticket, and promote, and writes nothing (D-06 D-09a)', async () => {
  const c = clone({ 'accord/tickets/ST-9.md': APPROVED, 'accord/tickets/ST-8.md': DRAFT });
  for (const [what, args, input] of [
    ['an unknown ticket', ['--ticket', 'NOPE-1'], 'add: money: x\n'],
    ['an unapproved ticket', ['--ticket', 'ST-8'], 'add: money: x\n'],
    ['promote', ['--ticket', 'ST-9'], 'promote 3: money: x\n'],
  ] as const) {
    const r = await run(['rules', 'write', actions(input), ...args], c.root);
    expect(r.code, `${what}: ${r.out}${r.err}`).toBe(2);
    expect(existsSync(join(c.root, RULES)), what).toBe(false);
  }
});

it('risk:data-loss rules write --ticket changes and retires in place, and a refused action writes nothing of the run (D-06)', async () => {
  const c = clone({ 'accord/tickets/ST-9.md': APPROVED, [RULES]: '# Business rules\n\n- ST-9.r1 money: first\n- ST-9.r2 money: second\n' });
  const before = working(c);
  const bad = await run(['rules', 'write', actions('add: money: would be written\nretire ST-9.r99: it is not there\n'), '--ticket', 'ST-9'], c.root);
  expect(bad.code, bad.out + bad.err).toBe(2);
  expect(bad.err).toContain('line 2');
  expect(working(c)).toBe(before);

  const r = await run(['rules', 'write', actions('change ST-9.r1: money: first, reworded\nretire ST-9.r2: no longer sold\n'), '--ticket', 'ST-9'], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  expect(working(c)).toBe('# Business rules\n\n- ST-9.r1 money: first, reworded\n\n## Retired\n\n- ST-9.r2 retired by ST-9: no longer sold\n');
  const again = await run(['rules', 'write', actions('retire ST-9.r2: twice\n'), '--ticket', 'ST-9'], c.root);
  expect(again.code, again.out + again.err).toBe(2);
  expect(again.err).toContain('already retired');
});

it('risk:data-loss rules write without a ticket retires and promotes on the separate branch and refuses an unknown id before pushing (D-06 D-09a)', async () => {
  const candidates = '# Candidates\n\n- a request older than 30 days expires — evidence: src/expire.ts — seen: 2026-12-01\n';
  const c = clone({ [RULES]: '# Business rules\n\n- 20261201-XY.r1 money: an old ticketless rule\n', 'accord/product/candidates.md': candidates });
  const bad = await run(['rules', 'write', actions('retire 20261201-XY.r1: replaced\nretire 20261201-XY.r9: not there\n')], c.root);
  expect(bad.code, bad.out + bad.err).toBe(2);
  expect(bad.err).toContain('line 2');
  expect(gitRun(c.remote, 'branch', '--list', 'rules/*').trim()).toBe('');

  const r = await run(['rules', 'write', actions('retire 20261201-XY.r1: replaced\npromote 3: time: A request older than 30 days is expired\n')], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  const m = BRANCH.exec(r.out) as RegExpExecArray;
  expect(gitRun(c.remote, 'show', `${m[1]}:${RULES}`)).toBe(`# Business rules\n\n- ${m[2]}-AB.r2 time: A request older than 30 days is expired\n\n## Retired\n\n- 20261201-XY.r1 retired by ${m[2]}-AB: replaced\n`);
  expect(gitRun(c.remote, 'show', `${m[1]}:accord/product/candidates.md`)).toBe('# Candidates\n\n');
  expect(gitRun(c.remote, 'diff', '--name-only', 'main', m[1]).trim().split('\n').sort()).toEqual(['accord/product/business-rules.md', 'accord/product/candidates.md']);
});

// --- a declined line that holds dashes with spaces, written and then judged by the gate ---

// the proposed text holds a dash of its own, so the gate and the writer may cut the line at different places and still make the same line
const BODY_PROPOSED = 'money: refunds are monthly — the owner';
const REASON = 'said no — for now';
const DECLINED = `${BODY_PROPOSED} — ${REASON}`;
const PROPOSAL = `Proposed: rules add: ${BODY_PROPOSED}`;

/** A lane S branch at its converged review, with the owner's no to the proposed rule in the ledger and nothing written into the rules file yet. */
function declined(): string {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  for (const [k, v] of [['user.email', 'an@example.com'], ['user.name', 'an'], ['commit.gpgsign', 'false']]) gitRun(repo, 'config', k, v);
  const files = (config: string): Record<string, string> => ({
    'accord/config.yml': config,
    'accord/tickets/S-1.md': laneTicket('S-1', { lane: 'S', body: LANE_S_BODY + '\n## Scope\nsrc/a.ts\n', frontmatter: ['approved_hash: "fnv1a64:0123456789abcdef"'] }),
    'src/a.ts': 'a\n',
    [REPORT]: junit({ 'a#b': 'passed' }),
  });
  writeFiles(repo, files(pinned('0.32.0')));
  commitMsg(repo, 'base');
  gitRun(repo, 'switch', '-q', '-c', 't/S-1');
  commitMsg(repo, 'claim: S-1', undefined, true);
  const ready = files(CONFIG);
  gateReadyIn(ready, 'S-1');
  writeFiles(repo, { 'accord/config.yml': CONFIG, [P('S-1')]: ready[P('S-1')] });
  commitMsg(repo, 'ready: S-1', undefined, true); // allow-empty: the config and the ready ticket may equal the base at the running release
  writeFiles(repo, { 'src/a.ts': 'b\n' });
  commitMsg(repo, 'change');
  const head = gitRun(repo, 'rev-parse', 'HEAD').trim();
  writeFiles(repo, { 'accord/tickets/S-1/review.md': `Round record: 2\n\n## Round 1 head ${head}\n\nNo findings\n\n${PROPOSAL}\n\nSecurity: no pattern matched\n\nverdict: converged\n` });
  commitMsg(repo, 'review: S-1');
  writeFiles(repo, { 'accord/tickets/S-1/ledger.md': `## Product\n\n- no: ${PROPOSAL} — ${REASON}\n` });
  commitMsg(repo, 'ledger: S-1 answers');
  return repo;
}

/** What `gate done S-1` says of the product files and of what was committed after the review. */
async function ofTheProduct(repo: string): Promise<{ rule: string; reason: string }[]> {
  const r = await run(['gate', 'done', 'S-1', '--json'], repo);
  const findings = JSON.parse(r.out).findings as { rule: string; reason: string; file: string }[];
  return findings.filter((f) => f.file === RULES || f.rule.startsWith('gate.product-') || f.rule === 'gate.commit-after-review' || f.rule === 'gate.review-commit-code');
}

it('risk:regression a declined line that holds dashes with spaces is written whole and gate done passes it', async () => {
  const repo = declined();
  // the no is not written yet, so the gate asks for it: the case is judged by the gate at all
  expect((await ofTheProduct(repo)).map((f) => f.rule)).toEqual(['gate.product-after-review']);
  const r = await run(['rules', 'write', actions(`not a rule: ${DECLINED}\n`), '--ticket', 'S-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(readFileSync(join(repo, RULES), 'utf8').split('\n')).toContain(`- Rejected: not a rule — ${DECLINED}`);
  commitMsg(repo, 'product: S-1 declined line');
  expect(await ofTheProduct(repo)).toEqual([]);
}, 240_000);
