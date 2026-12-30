import { chmodSync, writeFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { copyClone, makeClone, makeTemplate } from './helpers/worktree.js';
import type { Clone } from './helpers/worktree.js';
import { commitMsg, gitRun, mergeMsg, run, writeFiles } from './helpers/repo.js';
import { LANE_BODY, laneTicket } from '../../../test/helpers/lane.js';

const clones: Clone[] = [];
afterEach(() => {
  for (const c of clones.splice(0)) c.cleanupAll();
});
const clone = (): Clone => {
  const c = makeClone();
  clones.push(c);
  return c;
};

const ticketWith = (intent: string): string =>
  laneTicket('ST-10', { body: LANE_BODY.replace('as CSV.', 'as CSV, ' + intent + '.') });
const writeIntent = (c: Clone, intent: string): string => {
  const text = ticketWith(intent);
  writeFiles(c.root, { 'accord/tickets/ST-10.md': text });
  return text;
};

function claimOnBranch(c: Clone, intent: string): string {
  c.git('switch', '-q', '-c', 't/ST-10');
  writeFiles(c.root, { 'accord/tickets/ST-10/plan.md': '# plan\n', 'src/a.ts': 'a\n' });
  writeIntent(c, 'first');
  commitMsg(c.root, 'claim: ST-10');
  const tip = writeIntent(c, intent);
  commitMsg(c.root, 'work');
  c.git('push', '-q', '-u', 'origin', 't/ST-10');
  return tip;
}

function remoteDrop(c: Clone, id: string): string | undefined {
  try {
    return gitRun(c.remote, 'rev-parse', '--verify', '-q', 'refs/heads/drop/' + id).trim();
  } catch {
    return undefined;
  }
}

const blob = (cl: Clone, id: string): string => gitRun(cl.remote, 'cat-file', 'blob', remoteDrop(cl, id)! + ':accord/tickets/' + id + '.md');
const crlf = '﻿' + laneTicket('ST-10').replaceAll('\n', '\r\n');

// Templates (H1, rule 5): built once and copied with their own origin; a template holds no linked worktree.
let plain: Clone;
let claimed: Clone;
let crlfClaimed: Clone;
const copy = (tpl: Clone): Clone => {
  const c = copyClone(tpl);
  clones.push(c);
  return c;
};

beforeAll(() => {
  plain = makeTemplate();
  claimed = makeTemplate();
  claimOnBranch(claimed, 'second');
  crlfClaimed = makeTemplate();
  crlfClaimed.git('config', 'core.autocrlf', 'false');
  crlfClaimed.git('switch', '-q', '-c', 't/ST-10');
  writeFiles(crlfClaimed.root, { 'accord/tickets/ST-10.md': crlf });
  commitMsg(crlfClaimed.root, 'claim: ST-10');
  crlfClaimed.git('push', '-q', '-u', 'origin', 't/ST-10');
}, 120_000);

afterAll(() => {
  for (const t of [plain, claimed, crlfClaimed]) t.cleanupAll();
});

/** The worktree that holds t/ST-10 with its claim committed and pushed, then the ticket edited (added after the copy, rule 5). */
function heldWorktree(c: Clone): string {
  const s = c.sibling('ST-10');
  c.git('worktree', 'add', '-q', '-b', 't/ST-10', s, 'origin/main');
  writeFiles(s, { 'accord/tickets/ST-10.md': laneTicket('ST-10') });
  commitMsg(s, 'claim: ST-10');
  gitRun(s, 'push', '-q', '-u', 'origin', 't/ST-10');
  writeFileSync(s + '/accord/tickets/ST-10.md', laneTicket('ST-10') + '\nedited\n');
  return s;
}

it('ac-1 dropping a ticket pushes a branch from the default branch whose only change is the ticket file set to dropped', async () => {
  const c = copy(claimed);
  const tip = ticketWith('second');
  writeFiles(c.root, { 'src/a.ts': 'changed\n' });
  const head = c.git('rev-parse', 'HEAD');
  const r = await run(['drop', 'ST-10', '--reason', 'no longer needed'], c.root);
  expect(r.code, r.err).toBe(0);
  expect(r.out).toBe('branch: drop/ST-10\nbase: main\ntitle: drop: ST-10\n');
  const D = remoteDrop(c, 'ST-10')!;
  expect(gitRun(c.remote, 'rev-list', '--parents', '-n', '1', D).trim().split(' ')).toEqual([D, gitRun(c.remote, 'rev-parse', 'main').trim()]);
  expect(gitRun(c.remote, 'diff', '--name-only', 'main', D)).toBe('accord/tickets/ST-10.md\n');
  expect(gitRun(c.remote, 'cat-file', 'blob', D + ':accord/tickets/ST-10.md')).toBe(
    tip.replace('status: open', 'status: "dropped"') + '\n## Dropped\nno longer needed\n',
  );
  expect(gitRun(c.remote, 'cat-file', 'commit', D)).toContain('\n\ndrop: ST-10\n');
  expect(c.git('rev-parse', 'HEAD')).toBe(head);
  expect(c.git('status', '--porcelain')).toBe(' M src/a.ts\n');
  expect(c.git('for-each-ref', 'refs/heads/drop')).toBe('');
}, 120_000);

it('ac-2 dropping without a reason is refused and nothing is created committed or pushed', async () => {
  const c = copy(claimed);
  const heads = gitRun(c.remote, 'for-each-ref');
  const head = c.git('rev-parse', 'HEAD');
  for (const argv of [['drop', 'ST-10'], ['drop', 'ST-10', '--reason', '   '], ['drop', 'ST-10', '--reason', 'a\nb']]) {
    const r = await run(argv, c.root);
    expect(r.code).toBe(2);
    expect(r.err).toContain('--reason');
  }
  expect(gitRun(c.remote, 'for-each-ref')).toBe(heads);
  expect(c.git('for-each-ref', 'refs/heads/drop')).toBe('');
  expect(c.git('rev-parse', 'HEAD')).toBe(head);
  expect(c.git('status', '--porcelain')).toBe('');
}, 120_000);

it('risk:data-loss drop pushes a crlf ticket file with a bom byte for byte outside the status value and the dropped section', async () => {
  const c = copy(crlfClaimed);
  const r = await run(['drop', 'ST-10', '--reason', 'no longer needed'], c.root);
  expect(r.code, r.err).toBe(0);
  const D = remoteDrop(c, 'ST-10')!;
  expect(gitRun(c.remote, 'cat-file', 'blob', D + ':accord/tickets/ST-10.md')).toBe(
    crlf.replace('status: open', 'status: "dropped"') + '\r\n## Dropped\r\nno longer needed\r\n',
  );
}, 120_000);

it('risk:complex-branching drop reads a local claim tip ahead of origin', async () => {
  const c = copy(claimed);
  writeIntent(c, 'B');
  commitMsg(c.root, 'B');
  const r = await run(['drop', 'ST-10', '--reason', 'x'], c.root);
  expect(r.code, r.err).toBe(0);
  expect(blob(c, 'ST-10')).toContain('as CSV, B.');
}, 120_000);

it('risk:complex-branching drop reads an origin claim tip ahead of the local one', async () => {
  const c = copy(claimed);
  const o = c.otherClone();
  gitRun(o, 'switch', '-q', 't/ST-10');
  writeFiles(o, { 'accord/tickets/ST-10.md': ticketWith('C') });
  commitMsg(o, 'C');
  gitRun(o, 'push', '-q');
  const r = await run(['drop', 'ST-10', '--reason', 'x'], c.root);
  expect(r.code, r.err).toBe(0);
  expect(blob(c, 'ST-10')).toContain('as CSV, C.');
}, 120_000);

it('risk:complex-branching drop refuses diverged claim tips', async () => {
  const c = copy(claimed);
  const o = c.otherClone();
  gitRun(o, 'switch', '-q', 't/ST-10');
  writeFiles(o, { 'accord/tickets/ST-10.md': ticketWith('C') });
  commitMsg(o, 'C');
  gitRun(o, 'push', '-q');
  writeIntent(c, 'D');
  commitMsg(c.root, 'D');
  const r = await run(['drop', 'ST-10', '--reason', 'x'], c.root);
  expect(r.code).toBe(2);
  expect(r.err).toContain('diverged');
  expect(remoteDrop(c, 'ST-10')).toBeUndefined();
}, 120_000);

it('risk:complex-branching drop falls back to the default branch with no claim branch', async () => {
  const c = copy(plain);
  const r = await run(['drop', 'ST-9', '--reason', 'gone'], c.root);
  expect(r.code, r.err).toBe(0);
  expect(blob(c, 'ST-9')).toBe(laneTicket('ST-9').replace('status: open', 'status: "dropped"') + '\n## Dropped\ngone\n');
}, 120_000);

it('risk:complex-branching drop names trunk when origin HEAD is trunk', async () => {
  const d = copy(plain);
  gitRun(d.remote, 'branch', '-m', 'main', 'trunk');
  gitRun(d.remote, 'symbolic-ref', 'HEAD', 'refs/heads/trunk');
  d.git('fetch', '-q', 'origin');
  d.git('remote', 'set-head', 'origin', 'trunk');
  const r = await run(['drop', 'ST-9', '--reason', 'gone'], d.root);
  expect(r.code, r.err).toBe(0);
  expect(r.out).toContain('base: trunk\n');
  expect(gitRun(d.remote, 'rev-list', '--parents', '-n', '1', remoteDrop(d, 'ST-9')!).trim().split(' ')[1]).toBe(gitRun(d.remote, 'rev-parse', 'trunk').trim());
}, 120_000);

it('risk:data-loss drop refuses an uncommitted ticket file in the worktree holding its branch', async () => {
  const c = copy(plain);
  heldWorktree(c);
  const r = await run(['drop', 'ST-10', '--reason', 'x'], c.root);
  expect(r.code).toBe(2);
  expect(r.err).toContain('accord/tickets/ST-10.md');
  expect(r.err).toContain('uncommitted');
  expect(remoteDrop(c, 'ST-10')).toBeUndefined();
}, 120_000);

it('risk:data-loss drop proceeds once the held ticket file is committed', async () => {
  const c = copy(plain);
  commitMsg(heldWorktree(c), 'edit');
  const r = await run(['drop', 'ST-10', '--reason', 'x'], c.root);
  expect(r.code, r.err).toBe(0);
}, 120_000);

it('risk:complex-branching drop refuses a drop branch already on origin', async () => {
  const c = copy(claimed);
  let r = await run(['drop', 'ST-10', '--reason', 'x'], c.root);
  expect(r.code, r.err).toBe(0);
  const tip = remoteDrop(c, 'ST-10');
  r = await run(['drop', 'ST-10', '--reason', 'x'], c.root);
  expect(r.code).toBe(2);
  // nobody has merged it, so it is nowhere else: no command that deletes it
  expect(r.err).toContain('drop/ST-10 already exists on origin and the default branch does not hold it - merge its pull request, or ask whoever pushed it, then run accord drop again - nothing was created');
  expect(r.err).not.toContain('--delete');
  expect(remoteDrop(c, 'ST-10')).toBe(tip);
}, 120_000);

it('risk:complex-branching drop refuses a ticket already dropped on main', async () => {
  const c = copy(claimed);
  let r = await run(['drop', 'ST-10', '--reason', 'x'], c.root);
  expect(r.code, r.err).toBe(0);
  const o = c.otherClone();
  mergeMsg(o, 'origin/drop/ST-10', 'merge drop/ST-10');
  gitRun(o, 'push', '-q', 'origin', 'main');
  c.git('push', '-q', 'origin', '--delete', 'drop/ST-10');
  r = await run(['drop', 'ST-10', '--reason', 'x'], c.root);
  expect(r.code).toBe(2);
  expect(r.err).toContain('already dropped on main');
}, 120_000);

it('risk:complex-branching drop names the quoted push when the push fails', async () => {
  const c = copy(plain);
  const hook = `${c.remote}/hooks/pre-receive`;
  writeFileSync(hook, '#!/bin/sh\nexit 1\n');
  chmodSync(hook, 0o755);
  const r = await run(['drop', 'ST-9', '--reason', 'gone'], c.root);
  expect(r.code).toBe(2);
  expect(r.err).toMatch(/git push origin [0-9a-f]{40}:refs\/heads\/drop\/ST-9/);
}, 120_000);

it('risk:complex-branching drop refuses a failed fetch', async () => {
  const c = copy(plain);
  c.git('remote', 'set-url', 'origin', c.remote + '-missing');
  const r = await run(['drop', 'ST-9', '--reason', 'gone'], c.root);
  expect(r.code).toBe(2);
  expect(r.err.startsWith('fetch from origin failed')).toBe(true);
}, 120_000);

it('risk:data-loss drop refuses a record the default branch would fail to lint', async () => {
  const c = clone();
  const o = c.otherClone();
  writeFiles(o, { 'accord/tickets/ST-11.md': laneTicket('ST-11', { frontmatter: ['depends_on: ["ST-9"]'] }) });
  commitMsg(o, 'ST-11');
  gitRun(o, 'push', '-q');
  c.git('pull', '-q');
  const r = await run(['drop', 'ST-9', '--reason', 'gone'], c.root);
  expect(r.code).toBe(2);
  expect(r.err).toContain('lint.depends-dropped');
  expect(r.err).toContain('accord/tickets/ST-11.md');
  expect(r.err).toContain('nothing was created');
  expect(remoteDrop(c, 'ST-9')).toBeUndefined();
}, 120_000);

const REC = (topic: string): string => '# ' + topic + '\n\nDate: 2026-10-30. Repository at `5c083d3`. Feeds the ticket.\n';

it('risk:data-loss drop lints the default branch with the research records its tickets list', async () => {
  const OLD = 'accord/research/2026-10-29-old.md';
  const c = copy(plain);
  const o = c.otherClone();
  writeFiles(o, { [OLD]: REC('old'), 'accord/tickets/ST-11.md': laneTicket('ST-11', { frontmatter: ['research: ["' + OLD + '"]'] }) });
  commitMsg(o, 'ST-11');
  gitRun(o, 'push', '-q');
  c.git('pull', '-q');
  const r = await run(['drop', 'ST-9', '--reason', 'gone'], c.root);
  expect(r.code, r.err).toBe(0);
  expect(remoteDrop(c, 'ST-9')).toBeDefined();
}, 120_000);

const NEW = 'accord/research/2026-10-30-new.md';
const OLD2 = 'accord/research/2026-10-29-old.md';

/** A clone whose main holds OLD2, with the branch t/ST-10 checked out from it. */
function withOldRecord(): Clone {
  const c = copy(plain);
  const o = c.otherClone();
  writeFiles(o, { [OLD2]: REC('old') });
  commitMsg(o, 'old');
  gitRun(o, 'push', '-q');
  c.git('pull', '-q');
  c.git('switch', '-q', '-c', 't/ST-10');
  return c;
}

it('risk:data-loss drop carries a listed research record the default branch lacks and leaves an identical one', async () => {
  const c = withOldRecord();
  writeFiles(c.root, { [NEW]: REC('new'), 'accord/tickets/ST-10.md': laneTicket('ST-10', { frontmatter: ['research: ["' + NEW + '", "' + OLD2 + '"]'] }) });
  commitMsg(c.root, 'claim: ST-10');
  c.git('push', '-q', '-u', 'origin', 't/ST-10');
  const r = await run(['drop', 'ST-10', '--reason', 'x'], c.root);
  expect(r.code, r.err).toBe(0);
  const D = remoteDrop(c, 'ST-10')!;
  expect(gitRun(c.remote, 'diff', '--name-only', 'main', D)).toBe(NEW + '\naccord/tickets/ST-10.md\n');
  expect(gitRun(c.remote, 'cat-file', 'blob', D + ':' + NEW)).toBe(REC('new'));
  expect(gitRun(c.remote, 'cat-file', 'blob', D + ':' + OLD2)).toBe(REC('old'));
}, 120_000);

it('risk:data-loss drop refuses a listed research record that differs from the default branch copy', async () => {
  const c = withOldRecord();
  writeFiles(c.root, { [OLD2]: REC('old edited'), 'accord/tickets/ST-10.md': laneTicket('ST-10', { frontmatter: ['research: ["' + OLD2 + '"]'] }) });
  commitMsg(c.root, 'claim: ST-10');
  c.git('push', '-q', '-u', 'origin', 't/ST-10');
  const r = await run(['drop', 'ST-10', '--reason', 'x'], c.root);
  expect(r.code).toBe(2);
  expect(r.err).toContain(OLD2 + ' on t/ST-10 differs from the copy on main');
  expect(r.err).toContain('nothing was created');
  expect(remoteDrop(c, 'ST-10')).toBeUndefined();
}, 120_000);

it('risk:data-loss drop refuses a listed research record with uncommitted changes in the worktree holding its branch', async () => {
  const EXTRA = 'accord/research/2026-10-30-extra.md';
  const c = withOldRecord();
  writeFiles(c.root, { [NEW]: REC('new'), 'accord/tickets/ST-10.md': laneTicket('ST-10', { frontmatter: ['research: ["' + NEW + '", "' + EXTRA + '"]'] }) });
  commitMsg(c.root, 'claim: ST-10');
  c.git('push', '-q', '-u', 'origin', 't/ST-10');
  writeFiles(c.root, { [NEW]: REC('new edited'), [EXTRA]: REC('extra') });
  let r = await run(['drop', 'ST-10', '--reason', 'x'], c.root);
  expect(r.code).toBe(2);
  expect(r.err).toContain(NEW + ' has uncommitted changes in ');
  expect(r.err).toContain('commit and push them on t/ST-10 first');
  expect(r.err).toContain('nothing was created');
  expect(r.err).not.toContain('fix these on');
  expect(remoteDrop(c, 'ST-10')).toBeUndefined();
  c.git('checkout', '--', NEW);
  r = await run(['drop', 'ST-10', '--reason', 'x'], c.root);
  expect(r.code).toBe(2);
  expect(r.err).toContain(EXTRA + ' has uncommitted changes in ');
  expect(r.err).not.toContain('fix these on');
  expect(remoteDrop(c, 'ST-10')).toBeUndefined();
  commitMsg(c.root, 'extra');
  c.git('push', '-q');
  r = await run(['drop', 'ST-10', '--reason', 'x'], c.root);
  expect(r.code, r.err).toBe(0);
  expect(gitRun(c.remote, 'cat-file', 'blob', remoteDrop(c, 'ST-10')! + ':' + EXTRA)).toBe(REC('extra'));
}, 120_000);

it('risk:data-loss drop refuses a listed non-Markdown research record only the claim branch holds', async () => {
  const TXT = 'accord/research/2026-10-30-measure.txt';
  const c = withOldRecord();
  writeFiles(c.root, { [TXT]: 'Date: 2026-10-30\nRepository at `5c083d3`\nmeasure\n', 'accord/tickets/ST-10.md': laneTicket('ST-10', { frontmatter: ['research: ["' + TXT + '"]'] }) });
  commitMsg(c.root, 'claim: ST-10');
  c.git('push', '-q', '-u', 'origin', 't/ST-10');
  const r = await run(['drop', 'ST-10', '--reason', 'x'], c.root);
  expect(r.code).toBe(2);
  expect(r.err).toContain(TXT);
  expect(r.err).toContain('only .md research records travel with a drop');
  expect(r.err).toContain('rename it to .md on t/ST-10');
  expect(r.err).toContain('nothing was created');
  expect(r.err).not.toContain('not a file in the repository');
  expect(remoteDrop(c, 'ST-10')).toBeUndefined();
}, 120_000);

const CONVENTIONS = 'accord/product/conventions.md';
const CONV_TEXT = '# Conventions\n\n- Never add a commit trailer.\n';

/** A clone whose main holds a conventions file (added after the copy, rule 5). */
function withConventions(): Clone {
  const c = copy(plain);
  const o = c.otherClone();
  writeFiles(o, { [CONVENTIONS]: CONV_TEXT });
  commitMsg(o, 'conventions');
  gitRun(o, 'push', '-q');
  c.git('pull', '-q');
  return c;
}

it('risk:complex-branching a dropped ticket reason becomes a Rejected line only on a yes (ST-LN-84 7-ac-6)', async () => {
  // with --rejected: the drop commit holds the ticket and one more list item in conventions.md
  const yes = withConventions();
  let r = await run(['drop', 'ST-9', '--reason', 'replaced by ST-10', '--rejected'], yes.root);
  expect(r.code, r.err).toBe(0);
  expect(r.out).toBe('branch: drop/ST-9\nbase: main\ntitle: drop: ST-9\nrejected: - Rejected: Export — replaced by ST-10\n');
  let D = remoteDrop(yes, 'ST-9')!;
  expect(gitRun(yes.remote, 'diff', '--name-only', 'main', D)).toBe(CONVENTIONS + '\naccord/tickets/ST-9.md\n');
  expect(gitRun(yes.remote, 'cat-file', 'blob', D + ':' + CONVENTIONS)).toBe(CONV_TEXT + '- Rejected: Export — replaced by ST-10\n');

  // without the flag: conventions.md is left as it is, and no rejected line prints
  const no = withConventions();
  r = await run(['drop', 'ST-9', '--reason', 'no longer needed'], no.root);
  expect(r.code, r.err).toBe(0);
  expect(r.out).toBe('branch: drop/ST-9\nbase: main\ntitle: drop: ST-9\n');
  D = remoteDrop(no, 'ST-9')!;
  expect(gitRun(no.remote, 'diff', '--name-only', 'main', D)).toBe('accord/tickets/ST-9.md\n');

  // no conventions file on the default branch: --rejected creates it with one line under a heading
  const none = copy(plain);
  r = await run(['drop', 'ST-9', '--reason', 'replaced by ST-10', '--rejected'], none.root);
  expect(r.code, r.err).toBe(0);
  D = remoteDrop(none, 'ST-9')!;
  expect(gitRun(none.remote, 'cat-file', 'blob', D + ':' + CONVENTIONS)).toBe('# Conventions\n\n- Rejected: Export — replaced by ST-10\n');

  // a file without a final line break, with CRLF: the new item follows in the file's own style
  const crlfConv = copy(plain);
  const o = crlfConv.otherClone();
  gitRun(o, 'config', 'core.autocrlf', 'false');
  writeFiles(o, { [CONVENTIONS]: '# Conventions\r\n\r\n- A rule.' });
  commitMsg(o, 'conventions');
  gitRun(o, 'push', '-q');
  crlfConv.git('pull', '-q');
  r = await run(['drop', 'ST-9', '--reason', 'x', '--rejected'], crlfConv.root);
  expect(r.code, r.err).toBe(0);
  D = remoteDrop(crlfConv, 'ST-9')!;
  expect(gitRun(crlfConv.remote, 'cat-file', 'blob', D + ':' + CONVENTIONS)).toBe('# Conventions\r\n\r\n- A rule.\r\n- Rejected: Export — x\r\n');
}, 180_000);

// The rules the owner accepted in a ticket that is dropped: the drop names them and prints the one command that writes them.
const LEDGER = 'accord/tickets/ST-10/ledger.md';
const KEPT = '- Never add a commit trailer.';
const RULE_A = '- Keep money in whole cents';
const RULE_B = '- Rejected: a second export button — one is enough';
const ledger = (lines: string[], product: string[] = []): string =>
  ['## Conventions', ...lines, '', ...(product.length === 0 ? [] : ['## Product', ...product, ''])].join('\n');

/** A clone whose main holds CONV_TEXT, with ST-10 claimed and pushed on t/ST-10 holding `files`, and main checked out again. */
function claimedWith(files: Record<string, string>): Clone {
  const c = withConventions();
  c.git('switch', '-q', '-c', 't/ST-10');
  writeFiles(c.root, { 'accord/tickets/ST-10.md': laneTicket('ST-10'), ...files });
  commitMsg(c.root, 'claim: ST-10');
  c.git('push', '-q', '-u', 'origin', 't/ST-10');
  c.git('switch', '-q', 'main');
  return c;
}

const pushedBranches = (c: Clone): string => gitRun(c.remote, 'branch', '--list', 'conventions/*', '--format=%(refname:short)').trim();
const written = (c: Clone): string => gitRun(c.remote, 'show', pushedBranches(c) + ':' + CONVENTIONS);
const linesOf = (out: string, start: string): string[] => out.split('\n').filter((l) => l.startsWith(start));

/** The words of the command `accord drop` printed, run as arguments: what is printed is what is run. */
async function runPrinted(out: string, root: string): Promise<{ code: number; out: string; err: string }> {
  const command = /^write them: (.*)$/m.exec(out)?.[1] ?? '';
  expect(command, out).toMatch(/^accord conventions write --ticket [A-Za-z0-9-]+$/);
  return run(command.split(' ').slice(1), root);
}

it('risk:regression a drop names the accepted rules the default branch lacks and its printed command writes exactly those', async () => {
  const c = claimedWith({ [LEDGER]: ledger([KEPT, RULE_A]) });
  const dropped = await run(['drop', 'ST-10', '--reason', 'gone'], c.root);
  expect(dropped.code, dropped.err).toBe(0);
  expect(dropped.out).toBe(
    `branch: drop/ST-10\nbase: main\ntitle: drop: ST-10\nnot written: ${RULE_A}\nwrite them: accord conventions write --ticket ST-10\n(run it before the drop is merged: the ticket's branch is deleted after that)\n`,
  );
  expect(gitRun(c.remote, 'diff', '--name-only', 'main', remoteDrop(c, 'ST-10')!)).toBe('accord/tickets/ST-10.md\n');
  expect(pushedBranches(c)).toBe('');

  const wrote = await runPrinted(dropped.out, c.root);
  expect(wrote.code, wrote.out + wrote.err).toBe(0);
  expect(pushedBranches(c)).toMatch(/^conventions\/\d{4}-\d{2}-\d{2}$/);
  expect(written(c)).toBe(CONV_TEXT + RULE_A + '\n');
  expect(written(c)).not.toContain('enforced by');
  expect(c.git('status', '--porcelain')).toBe('');

  const again = await runPrinted(dropped.out, c.root);
  expect(again.code).toBe(2);
  expect(again.err).toContain('already exists on origin');
}, 180_000);

it('risk:regression a yes to a proposed convention counts as accepted and the line the drop writes itself is not listed', async () => {
  const proposed = 'Proposed: conventions add: - Log every refund';
  const c = claimedWith({
    [LEDGER]: ledger(['- Rejected: Export — gone', RULE_B], ['- yes: ' + proposed]),
    'accord/tickets/ST-10/verification.md': '## Proposed\n' + proposed + '\n',
  });
  const dropped = await run(['drop', 'ST-10', '--reason', 'gone', '--rejected'], c.root);
  expect(dropped.code, dropped.err).toBe(0);
  expect(linesOf(dropped.out, 'not written: ')).toEqual(['not written: ' + RULE_B, 'not written: - Log every refund']);
  expect(dropped.out).toContain('rejected: - Rejected: Export — gone\n');
}, 120_000);

it('risk:regression a ledger whose accepted rules are all written, or that holds none, leaves the drop output as it was', async () => {
  for (const text of [ledger([KEPT]), '## Rulings\nRuling: a — b — c\n']) {
    const c = claimedWith({ [LEDGER]: text });
    const dropped = await run(['drop', 'ST-10', '--reason', 'gone'], c.root);
    expect(dropped.code, dropped.err).toBe(0);
    expect(dropped.out, text).toBe('branch: drop/ST-10\nbase: main\ntitle: drop: ST-10\n');
    expect(dropped.err, text).toBe('');
  }
}, 180_000);

it('risk:regression one refused line among good ones is named with its number and the good ones are still written', async () => {
  const hidden = '- Use named\u200b exports';
  const c = claimedWith({ [LEDGER]: ledger([RULE_A, hidden, RULE_B]) });
  const dropped = await run(['drop', 'ST-10', '--reason', 'gone'], c.root);
  expect(dropped.code, dropped.err).toBe(0);
  const refused = /^cannot be written: accepted line 2 of 3: holds a control or invisible character \(U\+200B\)/;
  expect(linesOf(dropped.out, 'not written: ')).toEqual(['not written: ' + RULE_A, 'not written: ' + RULE_B]);
  expect(linesOf(dropped.out, 'cannot be written: ')).toEqual([expect.stringMatching(refused)]);
  expect(dropped.out).not.toContain('named');

  const wrote = await runPrinted(dropped.out, c.root);
  expect(wrote.code, wrote.out + wrote.err).toBe(0);
  expect(written(c)).toBe(CONV_TEXT + RULE_A + '\n' + RULE_B + '\n');
  expect(linesOf(wrote.err, 'cannot be written: ')).toEqual([expect.stringMatching(refused)]);
}, 180_000);

it('risk:security a secret, a hidden character, a comment marker or an over-long line is never written and a secret is never printed', async () => {
  const key = 'AK' + 'IA' + 'IOSFODNN7' + 'EXAMPLE';
  const bad = [
    `- rotate ${key} monthly`,
    '- a \u202e bidi override',
    '- Never write `<!--` in a template',
    '- Keep the marker <!-- note --> in the header',
    '- ' + 'x'.repeat(300),
  ];
  const c = claimedWith({ [LEDGER]: ledger([...bad, RULE_A]) });
  const dropped = await run(['drop', 'ST-10', '--reason', 'gone'], c.root);
  expect(dropped.code, dropped.err).toBe(0);
  const wrote = await runPrinted(dropped.out, c.root);
  expect(wrote.code, wrote.out + wrote.err).toBe(0);
  // the good line after the unclosed comment is not lost, and nothing of a refused line reaches the file
  expect(written(c)).toBe(CONV_TEXT + RULE_A + '\n');
  const reasons = [/key shape/, /bidi control/, /comment marker/, /comment marker/, /over 300 characters/];
  for (const out of [dropped.out, wrote.err]) {
    const named = linesOf(out, 'cannot be written: ');
    expect(named).toHaveLength(bad.length);
    reasons.forEach((reason, i) => {
      expect(named[i]).toContain(`accepted line ${i + 1} of 6: `);
      expect(named[i]).toMatch(reason);
    });
  }
  expect(dropped.out + dropped.err + wrote.out + wrote.err).not.toContain(key);
}, 180_000);

it('risk:regression with no line that can be written the drop prints no command and the command makes no branch', async () => {
  const hidden = '- Use named\u200b exports';
  for (const [what, lines] of [['every line refused', [hidden]], ['every good line written already', [KEPT, hidden]]] as const) {
    const c = claimedWith({ [LEDGER]: ledger([...lines]) });
    const dropped = await run(['drop', 'ST-10', '--reason', 'gone'], c.root);
    expect(dropped.code, dropped.err).toBe(0);
    expect(linesOf(dropped.out, 'cannot be written: '), what).toHaveLength(1);
    expect(dropped.out, what).not.toContain('write them:');
    const wrote = await run(['conventions', 'write', '--ticket', 'ST-10'], c.root);
    expect(wrote.code, what + wrote.out + wrote.err).toBe(2);
    expect(linesOf(wrote.err, 'cannot be written: '), what).toHaveLength(1);
    expect(wrote.err, what).toContain('nothing was written or pushed');
    expect(pushedBranches(c), what).toBe('');
  }
}, 180_000);

it('risk:regression a drop with an uncommitted ledger in the held worktree says so and goes on', async () => {
  const c = copy(plain);
  const held = heldWorktree(c);
  commitMsg(held, 'edit');
  writeFiles(held, { [LEDGER]: ledger([RULE_A]) });
  const dropped = await run(['drop', 'ST-10', '--reason', 'gone'], c.root);
  expect(dropped.code, dropped.err).toBe(0);
  expect(dropped.err).toMatch(/^note: accord\/tickets\/ST-10\/ledger\.md has uncommitted changes in /m);
  expect(dropped.err).toContain('accord-wt-');
  expect(dropped.out).not.toContain('write them:');
  expect(remoteDrop(c, 'ST-10')).toBeDefined();
}, 120_000);
