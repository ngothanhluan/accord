// GitHub #523 (item 3): `accord pr --update <id>` reads the open pull request with `gh`, rebuilds accord's marked block and replaces only that span, keeping every other byte of the body, and sends it with
// `gh pr edit --body-file` after reading the body again just before sending. `gh` is intercepted as in pr-wait-closing.test.ts (a recorded argv array, never a spawn); git stays real in tmp sandboxes. The running release
// is mocked as 0.34.0, the cut-off of the block and of the claim check.
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bodyFile, branch as branchOf, checkFile, claimsFile, fakePull, headOf, judgeReply, liveBody, OLD, PROSE, recordCheck, TEMPLATE } from './helpers/pr-body.js';
import type { Pull } from './helpers/pr-body.js';
import { cleanup, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';
import { claimedRepo } from './helpers/review-budget.js';

vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.34.0' } };
});

const gh = vi.hoisted(() => ({
  calls: [] as string[][],
  answer: (() => '') as (args: string[]) => string | Error,
}));
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFileSync: (file: string, args: string[], opts: unknown) => {
      if (file !== 'gh') return (actual.execFileSync as unknown as (...a: unknown[]) => unknown)(file, args, opts);
      gh.calls.push(args);
      const out = gh.answer(args);
      if (out instanceof Error) throw out;
      return out;
    },
  };
});

const dirs: string[] = [];
const branch = (): string => branchOf(dirs);
/** Install a fake `gh` for the pull request and give back what it saw. */
function pull(p: Pull): ReturnType<typeof fakePull> {
  const fake = fakePull(p);
  gh.answer = fake.answer;
  return fake;
}

beforeEach(() => {
  gh.calls.length = 0;
  gh.answer = () => '';
});
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

it('risk:regression accord pr --update replaces only the marked block of the open pull request body, keeps every other byte and prints the updated line', async () => {
  const repo = branch();
  const live = await liveBody(repo);
  const head = headOf(repo);
  recordCheck(repo, live, head);
  const fake = pull({ head, bodies: [live] });
  const r = await run(['pr', '--update', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain(`updated: #7 block at ${head.slice(0, 7)}\n`);
  expect(fake.edits()).toHaveLength(1);
  expect(fake.edits()[0].slice(0, 3)).toEqual(['pr', 'edit', '7']);
  expect(fake.sent).toEqual([live.replace(OLD, head)]);
  const after = fake.sent[0];
  expect(after.slice(after.indexOf('<!-- accord:end -->'))).toBe(live.slice(live.indexOf('<!-- accord:end -->')));
  expect(after).toContain("A reviewer's added line.");
}, 240_000);

it("risk:data-loss a teammate's notes above the block, below it and under a heading of their own are kept byte for byte by --update and never judged: one edit is sent and no claims file is written", async () => {
  const repo = branch();
  const session = await liveBody(repo);
  const noted = `Reviewer note ABOVE the block.\n${session.replace('<!-- accord:end -->\n', '<!-- accord:end -->\nReviewer note BELOW the block.\n')}\n## Review notes\ncc the data team\n`;
  const head = headOf(repo);
  // the check the session's own prose passed, before anyone added a note
  recordCheck(repo, session, head);
  const fake = pull({ head, bodies: [noted] });
  const r = await run(['pr', '--update', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain(`updated: #7 block at ${head.slice(0, 7)}\n`);
  expect(r.out).not.toContain('claims:');
  expect(fake.edits()).toHaveLength(1);
  expect(fake.sent).toEqual([noted.replace(OLD, head)]);
  for (const note of ['Reviewer note ABOVE the block.\n', 'Reviewer note BELOW the block.\n', 'cc the data team\n']) expect(fake.sent[0]).toContain(note);
  expect(existsSync(claimsFile(repo))).toBe(false);
}, 240_000);

it('risk:data-loss a body edited while it was being read is not overwritten: nothing is sent and the line says the body changed', async () => {
  const repo = branch();
  const live = await liveBody(repo);
  const head = headOf(repo);
  recordCheck(repo, live, head);
  const fake = pull({ head, bodies: [live, live + '\nAn edit made meanwhile.\n'] });
  const r = await run(['pr', '--update', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(1);
  expect(r.out).toContain('refused: the body of #7 was not updated: its body changed while it was being read, so it was not touched');
  expect(fake.edits()).toHaveLength(0);
}, 240_000);

it('risk:data-loss a failed send puts the body that was read back and prints one line without the second line of the error', async () => {
  const repo = branch();
  const live = await liveBody(repo);
  const head = headOf(repo);
  recordCheck(repo, live, head);
  const fake = pull({ head, bodies: [live], failures: 1 });
  const r = await run(['pr', '--update', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(1);
  expect(fake.sent).toEqual([live.replace(OLD, head), live]);
  const lines = r.out.split('\n').filter((l) => l.startsWith('refused:'));
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain('HTTP 502: bad gateway');
  expect(lines[0]).not.toContain('second line');
  expect(readdirSync(join(repo, '.git')).filter((f) => f.startsWith('accord-body-'))).toEqual([]);
}, 240_000);


it('risk:regression without a recorded check of the prose --update writes the body and claims files, prints claims and check and sends nothing, then --checked sends once every claim holds', async () => {
  const repo = branch();
  const live = await liveBody(repo);
  const head = headOf(repo);
  const fake = pull({ head, bodies: [live] });
  const first = await run(['pr', '--update', 'T-1'], repo);
  expect(first.code, first.out + first.err).toBe(0);
  expect(first.out).toMatch(/^claims: .*\/\.git\/accord-pr-T-1\.claims\.md$/m);
  expect(first.out).toMatch(/^hash: [0-9a-f]{16}$/m);
  expect(first.out).toContain('check: have a fresh accord-judge read the claims file, then run accord pr --update T-1 --checked <reply>\n');
  expect(first.out).not.toContain('updated:');
  expect(fake.edits()).toHaveLength(0);
  expect(readFileSync(claimsFile(repo), 'utf8')).toContain("1. The writer quotes commas.\n2. A reviewer's added line.");
  expect(readFileSync(bodyFile(repo), 'utf8')).toBe(live.replace(OLD, head));

  const reply = judgeReply(repo, ['item 1: code — holds — it does — evidence: src/a.ts:3', 'item 2: code — holds — it does — evidence: src/b.ts:4']);
  const done = await run(['pr', '--update', 'T-1', '--checked', reply], repo);
  expect(done.code, done.out + done.err).toBe(0);
  expect(done.out).toMatch(/^check: recorded [0-9a-f]{16} at [0-9a-f]{40}$/m);
  expect(done.out).toContain(`updated: #7 block at ${head.slice(0, 7)}\n`);
  expect(fake.sent).toEqual([live.replace(OLD, head)]);
  expect(existsSync(checkFile(repo))).toBe(true);
}, 300_000);

it('risk:regression a claim the judge says does not hold, or a prose that changed since the claims file, sends nothing', async () => {
  const repo = branch();
  const live = await liveBody(repo);
  const head = headOf(repo);
  const fake = pull({ head, bodies: [live] });
  expect((await run(['pr', '--update', 'T-1'], repo)).code).toBe(0);
  const reply = judgeReply(repo, ['item 1: code — holds — it does — evidence: src/a.ts:3', 'item 2: code — does not hold — src/b.ts:4 says otherwise']);
  const bad = await run(['pr', '--update', 'T-1', '--checked', reply], repo);
  expect(bad.code, bad.out + bad.err).toBe(1);
  expect(bad.out).toContain('refused: claim 2 "A reviewer\'s added line." is does not hold: fix or remove the sentence on the pull request, then run accord pr --update T-1 again');
  expect(existsSync(checkFile(repo))).toBe(false);
  expect(fake.edits()).toHaveLength(0);

  const edited = pull({ head, bodies: [live.replace('quotes commas', 'quotes commas and newlines')] });
  const changed = await run(['pr', '--update', 'T-1', '--checked', reply], repo);
  expect(changed.code, changed.out + changed.err).toBe(1);
  expect(changed.out).toContain('refused: the body changed since accord pr --update T-1: run it again');
  expect(edited.edits()).toHaveLength(0);
}, 300_000);

it('risk:fail-open a reply with no hash line, or the hash of other claims, is refused by --update and nothing is sent', async () => {
  const repo = branch();
  const live = await liveBody(repo);
  const head = headOf(repo);
  const fake = pull({ head, bodies: [live] });
  expect((await run(['pr', '--update', 'T-1'], repo)).code).toBe(0);
  const holds = ['item 1: code — holds — it does — evidence: src/a.ts:3', 'item 2: code — holds — it does — evidence: src/b.ts:4'];
  const bare = join(repo, '.git', 'bare-reply.md');
  writeFileSync(bare, holds.join('\n') + '\n');
  const a = await run(['pr', '--update', 'T-1', '--checked', bare], repo);
  expect(a.code, a.out + a.err).toBe(1);
  expect(a.out).toContain('refused: the reply of the judge has no hash line');
  const other = join(repo, '.git', 'other-reply.md');
  writeFileSync(other, ['hash: ' + '0'.repeat(16), ...holds, ''].join('\n'));
  const b = await run(['pr', '--update', 'T-1', '--checked', other], repo);
  expect(b.code, b.out + b.err).toBe(1);
  expect(b.out).toContain('refused: the reply of the judge names hash');
  expect(existsSync(checkFile(repo))).toBe(false);
  expect(fake.edits()).toHaveLength(0);
}, 300_000);

it('risk:fail-open a reply judged at one head is refused by --update at the next head, though the sentences did not change, and nothing is sent', async () => {
  const repo = branch();
  const live = await liveBody(repo);
  const holds = ['item 1: code — holds — it does — evidence: src/a.ts:3', 'item 2: code — holds — it does — evidence: src/b.ts:4'];
  pull({ head: headOf(repo), bodies: [live] });
  expect((await run(['pr', '--update', 'T-1'], repo)).code).toBe(0);
  const old = judgeReply(repo, holds, 'first-head-reply.md');
  commitMsg(repo, 'feat: the code moves on', undefined, true);
  const head = headOf(repo);
  const fake = pull({ head, bodies: [live] });
  expect((await run(['pr', '--update', 'T-1'], repo)).code).toBe(0);
  const stale = await run(['pr', '--update', 'T-1', '--checked', old], repo);
  expect(stale.code, stale.out + stale.err).toBe(1);
  expect(stale.out).toContain('refused: the reply of the judge names head');
  expect(existsSync(checkFile(repo))).toBe(false);
  expect(fake.edits()).toHaveLength(0);
  const own = judgeReply(repo, holds, 'second-head-reply.md');
  const done = await run(['pr', '--update', 'T-1', '--checked', own], repo);
  expect(done.code, done.out + done.err).toBe(0);
  expect(fake.edits()).toHaveLength(1);
}, 300_000);

it('risk:fail-open --update writes no claims file and records no check while code outside accord/ has uncommitted changes, and sends nothing', async () => {
  const repo = branch();
  const live = await liveBody(repo);
  const fake = pull({ head: headOf(repo), bodies: [live] });
  expect((await run(['pr', '--update', 'T-1'], repo)).code).toBe(0);
  const reply = judgeReply(repo, ['item 1: code — holds — it does — evidence: src/a.ts:3', 'item 2: code — holds — it does — evidence: src/b.ts:4']);
  writeFileSync(join(repo, 'src', 'export.ts'), 'export const write = 3; // not committed\n');
  const checked = await run(['pr', '--update', 'T-1', '--checked', reply], repo);
  expect(checked.code, checked.out + checked.err).toBe(1);
  expect(checked.out).toContain('refused: the working tree has uncommitted changes outside accord/');
  const again = await run(['pr', '--update', 'T-1'], repo);
  expect(again.code, again.out + again.err).toBe(1);
  expect(again.out).toContain('refused: the working tree has uncommitted changes outside accord/');
  expect(existsSync(checkFile(repo))).toBe(false);
  expect(fake.edits()).toHaveLength(0);
  gitRun(repo, 'checkout', '--', 'src/export.ts');
  const done = await run(['pr', '--update', 'T-1', '--checked', reply], repo);
  expect(done.code, done.out + done.err).toBe(0);
  expect(fake.edits()).toHaveLength(1);
}, 300_000);

it('risk:data-loss a pull request at another head than this checkout is refused with push first and nothing is sent', async () => {
  const repo = branch();
  const live = await liveBody(repo);
  const head = headOf(repo);
  recordCheck(repo, live, head);
  const fake = pull({ head: 'b'.repeat(40), bodies: [live] });
  const r = await run(['pr', '--update', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(1);
  expect(r.out).toContain(`refused: the pull request is at ${'b'.repeat(7)} and this checkout at ${head.slice(0, 7)}: push first\n`);
  expect(fake.edits()).toHaveLength(0);
}, 240_000);

it('risk:data-loss a body whose markers are doubled or missing is not touched: --update exits 1 with the reason and sends nothing', async () => {
  const repo = branch();
  const live = await liveBody(repo);
  const head = headOf(repo);
  recordCheck(repo, live, head);
  const doubled = pull({ head, bodies: [live.replace('## Rollout notes', `<!-- accord:begin head=${OLD} -->\n## Rollout notes`)] });
  const a = await run(['pr', '--update', 'T-1'], repo);
  expect(a.code, a.out + a.err).toBe(1);
  expect(a.out).toContain('refused: the body block was not regenerated: the body holds more than one accord begin line\n');
  expect(doubled.edits()).toHaveLength(0);
  const bare = pull({ head, bodies: ['A person wrote this body.\n'] });
  const b = await run(['pr', '--update', 'T-1'], repo);
  expect(b.code, b.out + b.err).toBe(1);
  expect(b.out).toContain('refused: the body block was not regenerated: the body holds no accord block\n');
  expect(bare.edits()).toHaveLength(0);
}, 300_000);

it('risk:fail-open accord pr --update does not replace a block that has an Outside the criteria section with one missing it when the changed files cannot be read: nothing is sent', async () => {
  const repo = branch();
  writeFiles(repo, {
    'src/shared.ts': 'export type T = 1;\n',
    'accord/tickets/T-1/ledger.md': '# Ledger\n\n## Rulings\n- Ruling: `src/shared.ts` holds the shared type — the plan did not foresee it — a second copy\n',
  });
  commitMsg(repo, 'feat: the shared type');
  const live = await liveBody(repo);
  expect(live).toContain('Outside the criteria');
  const head = headOf(repo);
  recordCheck(repo, live, head);
  gitRun(repo, 'update-ref', '-d', 'refs/remotes/origin/main');
  const fake = pull({ head, bodies: [live] });
  const r = await run(['pr', '--update', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(1);
  expect(r.out).toMatch(/^refused: the body block was not regenerated: the files this pull request changes could not be read/m);
  expect(fake.edits()).toHaveLength(0);
}, 240_000);

it('risk:data-loss a sentence a person added under a heading accord filled is kept and not judged by --update: the update is sent with it and no claims file is written', async () => {
  const repo = branch();
  const live = (await liveBody(repo)).replace(PROSE, '').replace('## Description\n', '## Description\nThe cache is invalidated on every write.\n');
  const head = headOf(repo);
  const fake = pull({ head, bodies: [live] });
  const r = await run(['pr', '--update', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain(`updated: #7 block at ${head.slice(0, 7)}\n`);
  expect(r.out).not.toContain('claims:');
  expect(fake.sent).toEqual([live.replace(OLD, head)]);
  expect(fake.sent[0]).toContain('## Description\nThe cache is invalidated on every write.\n');
  expect(existsSync(claimsFile(repo))).toBe(false);
}, 240_000);

it('risk:regression a line added on GitHub under the section the session writes is read as the session\'s: --update lists it as a claim and sends nothing', async () => {
  const repo = branch();
  const session = await liveBody(repo);
  const head = headOf(repo);
  recordCheck(repo, session, head);
  const live = session.replace("A reviewer's added line.\n", "A reviewer's added line.\nThe export streams rows one at a time.\n");
  const fake = pull({ head, bodies: [live] });
  const r = await run(['pr', '--update', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toMatch(/^claims: /m);
  expect(r.out).not.toContain('updated:');
  expect(fake.edits()).toHaveLength(0);
  expect(readFileSync(claimsFile(repo), 'utf8')).toContain('3. The export streams rows one at a time.');
}, 240_000);

/** A lane M ticket on a branch whose repository has no pull request template: the body `accord pr` writes is today's commit list, so no section is the session's. */
function noTemplate(): string {
  const repo = branch();
  gitRun(repo, 'rm', '-q', TEMPLATE);
  writeFiles(repo, { 'accord/tickets/T-1/ledger.md': `# Ledger\n\n## Rulings\n- Ruling: \`${TEMPLATE}\` removed — the sandbox has no template — none, a test fixture\n` });
  commitMsg(repo, 'chore: no pull request template');
  return repo;
}

/** The bytes of `body` outside accord's marker span. */
const outside = (body: string): string => body.slice(0, body.indexOf('<!-- accord:begin')) + body.slice(body.indexOf('<!-- accord:end -->'));

it('risk:data-loss with no pull request template, text written on GitHub above and below the block is sent back by --update with no claims file and no check record needed', async () => {
  const repo = noTemplate();
  const live = `Written on GitHub above the block.\n${await liveBody(repo)}\nWritten on GitHub below the block.\n`;
  const head = headOf(repo);
  // the record `accord pr` left is not what lets the update through
  rmSync(checkFile(repo), { force: true });
  const fake = pull({ head, bodies: [live] });
  const r = await run(['pr', '--update', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain(`updated: #7 block at ${head.slice(0, 7)}\n`);
  expect(fake.sent).toEqual([live.replace(OLD, head)]);
  expect(existsSync(claimsFile(repo))).toBe(false);
  expect(existsSync(checkFile(repo))).toBe(false);
}, 240_000);

it('risk:data-loss three --update runs at three new heads, each fed the body the run before sent, keep every byte outside the marker span, a trailing blank line included', async () => {
  const repo = noTemplate();
  const first = `A note on top.\n${await liveBody(repo)}\nA closing note with a blank line after it.\n\n`;
  let body = first;
  for (const step of [1, 2, 3]) {
    commitMsg(repo, `feat: step ${step}`, undefined, true);
    const head = headOf(repo);
    const fake = pull({ head, bodies: [body] });
    const r = await run(['pr', '--update', 'T-1'], repo);
    expect(r.code, r.out + r.err).toBe(0);
    expect(fake.sent).toHaveLength(1);
    body = fake.sent[0];
    expect(body).toContain(`head=${head}`);
    expect(outside(body)).toBe(outside(first));
  }
}, 300_000);

it('risk:regression accord pr --update on a ticket the block does not apply to (claimed before the cut-off) says none is needed and exits 0, so a skill that runs it after every push does not read a failure', async () => {
  const repo = claimedRepo('0.33.1', {}, '');
  dirs.push(repo);
  const head = headOf(repo);
  const fake = pull({ head, bodies: ['A person wrote this body.\n'] });
  const r = await run(['pr', '--update', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain('update: none needed for T-1: no accord block applies to it');
  expect(r.out).not.toContain('refused:');
  expect(fake.edits()).toHaveLength(0);
}, 240_000);

it('risk:fail-open a reply file that cannot be read, and a --checked with no claims file, are usage errors with exit 2, not a refusal with exit 1 that a skill reads as claims that do not hold', async () => {
  const repo = branch();
  const live = await liveBody(repo);
  const head = headOf(repo);
  const fake = pull({ head, bodies: [live] });
  const early = await run(['pr', '--update', 'T-1', '--checked', join(repo, '.git', 'none.md')], repo);
  expect(early.code, early.out + early.err).toBe(2);
  expect(early.err).toContain('no claims file for T-1');
  expect((await run(['pr', '--update', 'T-1'], repo)).code).toBe(0);
  const missing = await run(['pr', '--update', 'T-1', '--checked', join(repo, '.git', 'missing-reply.md')], repo);
  expect(missing.code, missing.out + missing.err).toBe(2);
  expect(missing.err).toContain('cannot be read');
  expect(missing.out).not.toContain('refused:');
  expect(fake.edits()).toHaveLength(0);
}, 300_000);

it('risk:data-loss a failed send does not put the body read over an edit someone made after it: the edit is left and the line says so, and the temp files carry the process id', async () => {
  const repo = branch();
  const live = await liveBody(repo);
  const head = headOf(repo);
  recordCheck(repo, live, head);
  const edited = live + '\nA reviewer edited this while the send was failing.\n';
  const fake = pull({ head, bodies: [live, live, edited], failures: 1 });
  const r = await run(['pr', '--update', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(1);
  expect(fake.sent).toEqual([live.replace(OLD, head)]);
  expect(r.out).toContain('was not sent back');
  const sentFrom = fake.edits()[0][fake.edits()[0].indexOf('--body-file') + 1];
  expect(sentFrom).toContain(`-${process.pid}-`);
  expect(readdirSync(join(repo, '.git')).filter((f) => f.startsWith('accord-body-'))).toEqual([]);
}, 240_000);
