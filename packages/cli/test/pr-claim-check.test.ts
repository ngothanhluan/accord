// GitHub #523 (item 3): `accord pr <id>` withholds the title and body-file lines while the body holds sentences the session wrote that no judge has checked against the code. `--check` writes the claims file,
// `--checked <reply>` records the check against the claims hash. Real git in tmp sandboxes; `gh` is never spawned. The running release is mocked as 0.34.0, the cut-off of the check.
import { execSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { CONFIG, LANE_S_BODY, laneTicket } from '../../../test/helpers/lane.js';
import { cleanup, commitAll, commitMsg, gitRun, makeLaneRepo, run, writeFiles } from './helpers/repo.js';
import { claimedRepo } from './helpers/review-budget.js';

vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.34.0' } };
});

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const TEMPLATE = '.github/pull_request_template.md';
const bodyFile = (repo: string): string => join(repo, '.git', 'accord-pr-T-1.md');
const claimsFile = (repo: string): string => join(repo, '.git', 'accord-pr-T-1.claims.md');
const checkFile = (repo: string): string => join(repo, '.git', 'accord-pr-T-1.check');
const body = (repo: string): string => readFileSync(bodyFile(repo), 'utf8');

/** A lane M ticket T-1 on `t/T-1` cut from a default branch (`origin/main`); the template holds one section accord cannot fill. */
function branch(template = ['## Description', '', '## Rollout notes', ''].join('\n'), extra: Record<string, string> = {}): string {
  const repo = makeLaneRepo({ 'accord/config.yml': CONFIG, ...(template === '' ? {} : { [TEMPLATE]: template }), ...extra });
  dirs.push(repo);
  const base = commitAll(repo);
  gitRun(repo, 'update-ref', 'refs/remotes/origin/main', base);
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  writeFiles(repo, { 'src/export.ts': 'export const write = 2;\n' });
  commitMsg(repo, 'feat: the csv writer');
  return repo;
}

/** The session's edit: `text` under the `## Rollout notes` heading of the body file. */
function write(repo: string, text: string): string {
  const edited = body(repo).replace('## Rollout notes\n', `## Rollout notes\n${text}\n`);
  writeFileSync(bodyFile(repo), edited);
  return edited;
}

/** The hash line the claims file of the repository states, or undefined when there is no claims file yet. */
const hashOf = (repo: string): string | undefined => (existsSync(claimsFile(repo)) ? /^hash: [0-9a-f]{16}$/m.exec(readFileSync(claimsFile(repo), 'utf8'))?.[0] : undefined);
/** The head line the claims file states (the commit its claims are judged at), or undefined. */
const headLineOf = (repo: string): string | undefined => (existsSync(claimsFile(repo)) ? /^head: [0-9a-f]{40,64}$/m.exec(readFileSync(claimsFile(repo), 'utf8'))?.[0] : undefined);

/** A judge reply file in the repository's git directory; its path. As the claims file asks, the reply begins with the claims file's hash line (`hash` null: it does not). */
function reply(repo: string, text: string, hash: string | null | undefined = hashOf(repo), name = 'judge-reply.md'): string {
  const file = join(repo, '.git', name);
  const head = hash === null ? undefined : headLineOf(repo);
  writeFileSync(file, (hash === null || hash === undefined ? '' : hash + '\n') + (head === undefined ? '' : head + '\n') + text);
  return file;
}

it('risk:regression accord pr withholds title and body-file while a section is left to the session, --check lists the sentences, --checked with every claim holding records the check and prints them', async () => {
  const repo = branch();
  const first = await run(['pr', 'T-1'], repo);
  expect(first.code, first.out + first.err).toBe(0);
  expect(first.out).toContain('remaining: Rollout notes\n');
  expect(first.out).toContain('check: write the remaining sections, then run accord pr T-1 --check\n');
  expect(first.out).not.toContain('title:');
  expect(first.out).not.toContain('body-file:');
  expect(existsSync(bodyFile(repo))).toBe(true);

  const edited = write(repo, 'The writer quotes commas.');
  const checked = await run(['pr', 'T-1', '--check'], repo);
  expect(checked.code, checked.out + checked.err).toBe(0);
  expect(checked.out).toMatch(/^claims: .*\/\.git\/accord-pr-T-1\.claims\.md$/m);
  expect(checked.out).toMatch(/^hash: [0-9a-f]{16}$/m);
  expect(readFileSync(claimsFile(repo), 'utf8')).toContain('1. The writer quotes commas.');

  const file = reply(repo, 'item 1: code — holds — the writer quotes commas — evidence: src/a.ts:3\n');
  const done = await run(['pr', 'T-1', '--checked', file], repo);
  expect(done.code, done.out + done.err).toBe(0);
  expect(done.out).toMatch(/^check: recorded [0-9a-f]{16} at [0-9a-f]{40}$/m);
  expect(done.out).toContain('title: T-1: Export\n');
  expect(done.out).toMatch(/^body-file: .*\/\.git\/accord-pr-T-1\.md$/m);
  expect(existsSync(checkFile(repo))).toBe(true);
  expect(body(repo)).toBe(edited);
}, 180_000);

/** The body file after `accord pr`, the sentence written, and `--check` run: the repository, ready for a judge's reply. */
async function checked(text = 'The writer quotes commas.'): Promise<string> {
  const repo = branch();
  expect((await run(['pr', 'T-1'], repo)).code).toBe(0);
  write(repo, text);
  const r = await run(['pr', 'T-1', '--check'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  return repo;
}

it('risk:regression editing the body file after --check makes --checked refuse: the body changed, no title, no body-file, no check record', async () => {
  const repo = await checked();
  const file = reply(repo, 'item 1: code — holds — it does — evidence: src/a.ts:3\n');
  const edited = body(repo).replace('quotes commas', 'quotes commas and newlines');
  writeFileSync(bodyFile(repo), edited);
  const r = await run(['pr', 'T-1', '--checked', file], repo);
  expect(r.code, r.out + r.err).toBe(1);
  expect(r.out).toContain('refused: the body changed since accord pr T-1 --check: run it again');
  expect(r.out).not.toContain('title:');
  expect(r.out).not.toContain('body-file:');
  expect(existsSync(checkFile(repo))).toBe(false);
  expect(body(repo)).toBe(edited);
}, 180_000);

it('risk:regression a claim the judge says does not hold is refused by number and text: no title, no check record, the body file untouched', async () => {
  const repo = await checked('The writer quotes commas.\nNobody calls the writer.');
  const before = body(repo);
  expect(readFileSync(claimsFile(repo), 'utf8')).toContain('2. Nobody calls the writer.');
  const file = reply(repo, ['item 1: code — holds — it does — evidence: src/a.ts:3', 'item 2: code — does not hold — src/b.ts:4 calls it', ''].join('\n'));
  const r = await run(['pr', 'T-1', '--checked', file], repo);
  expect(r.code, r.out + r.err).toBe(1);
  expect(r.out).toContain('refused: claim 2 "Nobody calls the writer." is does not hold: fix or remove the sentence in ');
  expect(r.out).toContain(', then run accord pr T-1 --check again');
  expect(r.out).not.toContain('claim 1');
  expect(r.out).not.toContain('title:');
  expect(existsSync(checkFile(repo))).toBe(false);
  expect(body(repo)).toBe(before);
}, 180_000);

it('risk:regression a reply that answers one claim and leaves another out, or says holds without a path:line, refuses the claim it does not back', async () => {
  const repo = await checked('The writer quotes commas.\nIt also trims spaces.');
  const file = reply(repo, 'item 1: code — holds — it does\n');
  const r = await run(['pr', 'T-1', '--checked', file], repo);
  expect(r.code).toBe(1);
  expect(r.out).toContain('refused: claim 1 "The writer quotes commas." is unclear');
  expect(r.out).toContain('refused: claim 2 "It also trims spaces." is missing');
}, 180_000);

it('risk:fail-open a reply is bound to the claims it judged: an old reply that says holds is refused once a claim was replaced and --check run again, and so is a reply with no hash line', async () => {
  const repo = await checked('The writer quotes commas.\nNobody calls the writer.');
  const old = reply(repo, ['item 1: code — holds — it does — evidence: src/a.ts:3', 'item 2: code — holds — it does — evidence: src/b.ts:4', ''].join('\n'), undefined, 'old-reply.md');
  const first = hashOf(repo);
  // the session replaces claim 2 by another sentence and runs --check again: a new claims file with a new hash
  const edited = body(repo).replace('Nobody calls the writer.', 'The writer is safe to call from two threads.');
  writeFileSync(bodyFile(repo), edited);
  expect((await run(['pr', 'T-1', '--check'], repo)).code).toBe(0);
  expect(hashOf(repo)).not.toBe(first);
  const stale = await run(['pr', 'T-1', '--checked', old], repo);
  expect(stale.code, stale.out + stale.err).toBe(1);
  expect(stale.out).toContain('refused: the reply of the judge names hash');
  expect(stale.out).not.toContain('title:');
  expect(existsSync(checkFile(repo))).toBe(false);

  const bare = reply(repo, ['item 1: code — holds — it does — evidence: src/a.ts:3', 'item 2: code — holds — it does — evidence: src/b.ts:4', ''].join('\n'), null, 'bare-reply.md');
  const none = await run(['pr', 'T-1', '--checked', bare], repo);
  expect(none.code, none.out + none.err).toBe(1);
  expect(none.out).toContain('refused: the reply of the judge has no hash line');
  expect(existsSync(checkFile(repo))).toBe(false);

  const own = reply(repo, ['item 1: code — holds — it does — evidence: src/a.ts:3', 'item 2: code — holds — it does — evidence: src/b.ts:4', ''].join('\n'), undefined, 'own-reply.md');
  const done = await run(['pr', 'T-1', '--checked', own], repo);
  expect(done.code, done.out + done.err).toBe(0);
  expect(existsSync(checkFile(repo))).toBe(true);
}, 240_000);

it('risk:fail-open a reply is bound to the commit it was judged at: a reply that held at one head is refused once a commit was added and --check run again, though the sentences did not change', async () => {
  const repo = await checked('The writer quotes commas.');
  const holds = 'item 1: code — holds — it does — evidence: src/a.ts:3\n';
  const old = reply(repo, holds, undefined, 'first-head-reply.md');
  // the code moves on and the sentence stays: the claims file of the new head has the same hash
  commitMsg(repo, 'feat: the writer no longer quotes commas', undefined, true);
  expect((await run(['pr', 'T-1', '--check'], repo)).code).toBe(0);
  const stale = await run(['pr', 'T-1', '--checked', old], repo);
  expect(stale.code, stale.out + stale.err).toBe(1);
  expect(stale.out).toContain('refused: the reply of the judge names head');
  expect(stale.out).not.toContain('title:');
  expect(existsSync(checkFile(repo))).toBe(false);
  const own = reply(repo, holds, undefined, 'second-head-reply.md');
  const done = await run(['pr', 'T-1', '--checked', own], repo);
  expect(done.code, done.out + done.err).toBe(0);
  expect(existsSync(checkFile(repo))).toBe(true);
}, 240_000);

it('risk:fail-open the claims are not judged, and a reply is not recorded, while code outside accord/ has uncommitted changes: the judge would read code the head does not hold', async () => {
  const repo = await checked('The writer quotes commas.');
  const holds = 'item 1: code — holds — it does — evidence: src/export.ts:1\n';
  const good = reply(repo, holds, undefined, 'clean-reply.md');
  // the session fixed the code after a verdict and has not committed it
  writeFileSync(join(repo, 'src', 'export.ts'), 'export const write = 3; // the quoting, not committed\n');
  const dirty = await run(['pr', 'T-1', '--checked', good], repo);
  expect(dirty.code, dirty.out + dirty.err).toBe(1);
  expect(dirty.out).toContain('refused: the working tree has uncommitted changes outside accord/');
  expect(dirty.out).not.toContain('title:');
  expect(existsSync(checkFile(repo))).toBe(false);
  const again = await run(['pr', 'T-1', '--check'], repo);
  expect(again.code, again.out + again.err).toBe(1);
  expect(again.out).toContain('refused: the working tree has uncommitted changes outside accord/');
  // a file git does not track yet counts too
  gitRun(repo, 'checkout', '--', 'src/export.ts');
  writeFileSync(join(repo, 'src', 'extra.ts'), 'export const extra = 1;\n');
  const untracked = await run(['pr', 'T-1', '--checked', good], repo);
  expect(untracked.code, untracked.out + untracked.err).toBe(1);
  expect(existsSync(checkFile(repo))).toBe(false);
  rmSync(join(repo, 'src', 'extra.ts'));
  const done = await run(['pr', 'T-1', '--checked', good], repo);
  expect(done.code, done.out + done.err).toBe(0);
  expect(existsSync(checkFile(repo))).toBe(true);
}, 300_000);

const STASH = 'git stash push -u -- ":/" ":(top,exclude)accord"';
/** Runs a command accord printed, as it stands, through the system shell; git is given an identity and no commit signing, as a person's own config would. */
function typed(command: string, cwd: string): void {
  const who = { GIT_AUTHOR_NAME: 'fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid', GIT_COMMITTER_NAME: 'fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid' };
  execSync(command, { cwd, stdio: 'pipe', env: { ...process.env, ...who, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'commit.gpgsign', GIT_CONFIG_VALUE_0: 'false' } });
}
const status = (repo: string): string[] => gitRun(repo, 'status', '--porcelain', '--untracked-files=all').split('\n').filter((l) => l !== '');

it('risk:regression the refusal on uncommitted code names a stash that clears it, from the root and from a subfolder, and leaves what is under accord/ in place', async () => {
  const repo = await checked();
  for (const from of ['.', 'src']) {
    writeFileSync(join(repo, 'src', 'export.ts'), 'export const write = 3;\n');
    writeFiles(repo, { 'src/extra.ts': 'export const extra = 1;\n', 'src/staged.ts': 'export const staged = 1;\n', 'accord/tickets/T-1/notes.md': 'a note\n' });
    gitRun(repo, 'add', 'src/staged.ts');
    rmSync(join(repo, TEMPLATE));
    const r = await run(['pr', 'T-1', '--check'], repo);
    expect(r.code, r.out + r.err).toBe(1);
    expect(r.out).toContain(`commit them, or stash them with ${STASH}, then run accord pr T-1 --check again\n`);
    typed(/git stash push .*"(?=,)/.exec(r.out)?.[0] ?? 'no command printed', join(repo, from));
    expect(status(repo), from).toEqual(['?? accord/tickets/T-1/notes.md']);
    const after = await run(['pr', 'T-1', '--check'], repo);
    expect(after.code, after.out + after.err).toBe(0);
  }
}, 300_000);

it('risk:regression a folder outside accord/ that is a git repository of its own is named first, and the check goes on once it is moved out or ignored', async () => {
  const repo = await checked();
  const nested = join(repo, 'my nested');
  const make = (): void => {
    gitRun(repo, 'init', '-q', nested);
    writeFileSync(join(nested, 'f.txt'), 'x\n');
  };
  const refusal = 'refused: the folder "my nested/" outside accord/ is a git repository of its own, which no stash takes: move it out of the checkout, or list it in .gitignore and commit that line, then run accord pr T-1 --check again\n';
  make();
  writeFileSync(join(repo, 'src', 'export.ts'), 'export const write = 3;\n');
  const first = await run(['pr', 'T-1', '--check'], repo);
  expect(first.code, first.out + first.err).toBe(1);
  expect(first.out).toBe(refusal);
  const out = mkdtempSync(join(tmpdir(), 'accord-moved-'));
  dirs.push(out);
  renameSync(nested, join(out, 'my nested'));
  const second = await run(['pr', 'T-1', '--check'], repo);
  expect(second.out).toContain(STASH);
  typed(STASH, repo);
  const clear = await run(['pr', 'T-1', '--check'], repo);
  expect(clear.code, clear.out + clear.err).toBe(0);
  make();
  writeFiles(repo, { '.gitignore': 'my nested/\n' });
  commitMsg(repo, 'chore: ignore the folder');
  const ignored = await run(['pr', 'T-1', '--check'], repo);
  expect(ignored.code, ignored.out + ignored.err).toBe(0);
}, 300_000);

it('risk:regression --checked with no --check before it, and --check with no body file, are usage errors that name the command to run first', async () => {
  const repo = branch();
  const none = await run(['pr', 'T-1', '--check'], repo);
  expect(none.code).toBe(2);
  expect(none.err).toContain('run accord pr T-1 first');
  expect((await run(['pr', 'T-1'], repo)).code).toBe(0);
  write(repo, 'The writer quotes commas.');
  const file = reply(repo, 'item 1: code — holds — it does — evidence: src/a.ts:3\n');
  const early = await run(['pr', 'T-1', '--checked', file], repo);
  expect(early.code).toBe(2);
  expect(early.err).toContain('run accord pr T-1 --check first');
  const both = await run(['pr', 'T-1', '--check', '--checked', file], repo);
  expect(both.code).toBe(2);
}, 180_000);

it('risk:regression a body with no section left to the session prints title and body-file at once and records the check; --check with nothing to judge does the same', async () => {
  const repo = branch(['## Description', '', '## Acceptance criteria', ''].join('\n'));
  const r = await run(['pr', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain('title: T-1: Export\n');
  expect(r.out).toContain('body-file: ');
  expect(r.out).not.toContain('check:');
  expect(JSON.parse(readFileSync(checkFile(repo), 'utf8'))).toMatchObject({ hash: expect.stringMatching(/^[0-9a-f]{16}$/), head: gitRun(repo, 'rev-parse', 'HEAD').trim() });

  const sections = branch();
  expect((await run(['pr', 'T-1'], sections)).code).toBe(0);
  expect(existsSync(checkFile(sections))).toBe(false);
  const empty = await run(['pr', 'T-1', '--check'], sections);
  expect(empty.code, empty.out + empty.err).toBe(0);
  expect(empty.out).toMatch(/^check: recorded [0-9a-f]{16} at [0-9a-f]{40}$/m);
  expect(empty.out).toContain('title: T-1: Export\n');
  expect(existsSync(checkFile(sections))).toBe(true);
}, 240_000);

it('risk:regression running accord pr again rewrites the body, so it drops the claims file and the check record of the body before', async () => {
  const repo = await checked();
  const file = reply(repo, 'item 1: code — holds — it does — evidence: src/a.ts:3\n');
  expect((await run(['pr', 'T-1', '--checked', file], repo)).code).toBe(0);
  expect(existsSync(checkFile(repo))).toBe(true);
  const again = await run(['pr', 'T-1'], repo);
  expect(again.code).toBe(0);
  expect(again.out).toContain('check: write the remaining sections');
  expect(existsSync(checkFile(repo))).toBe(false);
  expect(existsSync(claimsFile(repo))).toBe(false);
}, 240_000);

it('risk:regression the closing tracker line under the last remaining section is a verified fact, not a claim', async () => {
  const github = CONFIG.replace('  adapter: none', '  adapter: github-issues\n  repo: o/r');
  const repo = branch(undefined, { 'accord/config.yml': github, 'accord/tickets/T-1.md': laneTicket('T-1', { frontmatter: ['tracker: { github-issues: "7" }'] }) });
  expect((await run(['pr', 'T-1'], repo)).code).toBe(0);
  write(repo, 'The writer quotes commas.');
  const r = await run(['pr', 'T-1', '--check'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  const claims = readFileSync(claimsFile(repo), 'utf8');
  expect(claims).toContain('1. The writer quotes commas.');
  expect(claims).not.toContain('Fixes o/r#7');
}, 180_000);

it('risk:regression lane S gets the check line for a template section, while lane R, an epic and a ticket claimed at 0.33.1 print title and body-file as before', async () => {
  const repo = branch(undefined, {
    'accord/tickets/S-1.md': laneTicket('S-1', { lane: 'S', body: LANE_S_BODY }),
    'accord/tickets/R-1.md': laneTicket('R-1', { lane: 'R', body: '## Question\nWhich export format do teams use?\n\n## Timebox\n2 hours\n' }),
    'accord/tickets/E-1.md': laneTicket('E-1').replace('type: story', 'type: epic'),
  });
  const s = await run(['pr', 'S-1'], repo);
  expect(s.code, s.out + s.err).toBe(0);
  expect(s.out).toContain('check: write the remaining sections, then run accord pr S-1 --check\n');
  expect(s.out).not.toContain('title:');
  for (const id of ['R-1', 'E-1']) {
    const r = await run(['pr', id], repo);
    expect(r.code, r.out + r.err).toBe(0);
    expect(r.out, id).toContain('title: ');
    expect(r.out, id).toContain('remaining: Rollout notes\n');
    expect(r.out, id).not.toContain('check:');
    const none = await run(['pr', id, '--check'], repo);
    expect(none.out, id).toContain(`check: none needed for ${id}`);
  }

  const old = claimedRepo('0.33.1', { [TEMPLATE]: ['## Description', '', '## Rollout notes', ''].join('\n') });
  dirs.push(old);
  gitRun(old, 'update-ref', 'refs/remotes/origin/main', gitRun(old, 'rev-parse', 'main').trim());
  const o = await run(['pr', 'T-1'], old);
  expect(o.code, o.out + o.err).toBe(0);
  expect(o.out).toContain('title: ');
  expect(o.out).toContain('remaining: Rollout notes\n');
  expect(o.out).not.toContain('check:');
}, 300_000);

it('risk:fail-open a sentence the session adds under a heading accord filled is a claim: --check lists it and does not record the check', async () => {
  const repo = branch(['## Summary', '', '## Rollout notes', ''].join('\n'));
  expect((await run(['pr', 'T-1'], repo)).code).toBe(0);
  // the session leaves Rollout notes empty and writes under the Summary accord filled
  writeFileSync(bodyFile(repo), body(repo).replace('## Summary\n', '## Summary\nThe cache is invalidated on every write.\n'));
  const r = await run(['pr', 'T-1', '--check'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(readFileSync(claimsFile(repo), 'utf8')).toContain('1. The cache is invalidated on every write.');
  expect(r.out).not.toContain('check: recorded');
  expect(r.out).not.toContain('title:');
  expect(r.out).not.toContain('body-file:');
}, 180_000);

it('risk:fail-open prose before the first heading, under a new heading or inside a moved marker span is refused or judged, never recorded as checked with no claim', async () => {
  const before = branch();
  expect((await run(['pr', 'T-1'], before)).code).toBe(0);
  writeFileSync(bodyFile(before), 'Nothing else changes.\n' + body(before));
  expect(readFileSync(bodyFile(before), 'utf8')).toContain('Nothing else changes.');
  const a = await run(['pr', 'T-1', '--check'], before);
  expect(a.out).not.toContain('title:');
  expect(readFileSync(claimsFile(before), 'utf8')).toContain('Nothing else changes.');

  const moved = branch();
  expect((await run(['pr', 'T-1'], moved)).code).toBe(0);
  const text = body(moved);
  const end = '<!-- accord:end -->\n';
  writeFileSync(bodyFile(moved), text.replace(end, '') + 'The cache is invalidated on every write.\n' + end);
  const b = await run(['pr', 'T-1', '--check'], moved);
  expect(b.code, b.out + b.err).toBe(1);
  expect(b.out).toContain('refused: ');
  expect(b.out).not.toContain('check: recorded');
  expect(b.out).not.toContain('title:');
}, 240_000);
