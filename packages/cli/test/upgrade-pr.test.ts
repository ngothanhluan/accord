// The second step of `accord upgrade` against a real bare origin and a recorded `gh`: what opens the pull request, and what may be replaced on upgrade/<version>.
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { hookEntries, initFiles, mergeHooks } from '@accord-dev/accord-core';
import pkg from '../package.json' with { type: 'json' };
import { commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';
import { heldCommit, pushArgs } from './helpers/upgrade.js';
import { copyClone, makeTemplate } from './helpers/worktree.js';
import type { Clone } from './helpers/worktree.js';

// Every git call stays real. A call of `gh` is recorded and answered here, so no test reaches a real one.
const spawned = vi.hoisted(() => ({
  beforePush: undefined as (() => void) | undefined,
  dropReply: false,
  gh: [] as { args: string[]; env: Record<string, string | undefined> }[],
  answer: (() => '') as (args: string[]) => string | Error,
}));
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFileSync: (file: string, args: string[], opts: unknown) => {
      if (spawned.beforePush !== undefined && file === 'git' && args.includes('push')) {
        const move = spawned.beforePush;
        spawned.beforePush = undefined; // the pushes of `move` itself go straight through
        move();
      }
      if (file !== 'gh') {
        const said = (actual.execFileSync as unknown as (...a: unknown[]) => unknown)(file, args, opts);
        if (spawned.dropReply && file === 'git' && args.includes('push')) {
          spawned.dropReply = false; // origin took the push; only the reply is lost
          throw Object.assign(new Error('Command failed: git push'), { stderr: 'fatal: the remote end hung up unexpectedly' });
        }
        return said;
      }
      spawned.gh.push({ args, env: (opts as { env?: Record<string, string | undefined> }).env ?? {} });
      const out = spawned.answer(args);
      if (out instanceof Error) throw out;
      return out;
    },
  };
});

const notes = vi.hoisted(() => ({ text: undefined as string | undefined }));
vi.mock('../src/changelog.js', () => ({ ownChangelog: () => notes.text }));

const v = pkg.version;
const name = pkg.name;
const OLD = '0.0.9';
const BRANCH = `upgrade/${v}`;
const TITLE = `upgrade: accord ${v}`;
const URL7 = 'https://github.com/acme/app/pull/7';
const WORKFLOW = '.github/workflows/accord.yml';
const CHANGELOG = ['# Changelog', '', `## ${v} — 2026-12-24`, '', '### New', '', '- NEW-LINE.', '', '### Changes to watch', '', '- WATCH-LINE.', '', '### Fixes', '', '- FIX-LINE.', ''].join('\n');
const LIST = ['pr', 'list', '--head', BRANCH, '--state', 'open', '--json', 'number,url,isCrossRepository'];
const createWith = (bodyFile: string): string[] => ['pr', 'create', '--head', BRANCH, '--base', 'main', '--title', TITLE, '--body-file', bodyFile];

const clones: Clone[] = [];
let tpl: Clone;
let tplOther: string;

beforeAll(() => {
  tpl = makeTemplate();
  tplOther = tpl.otherClone();
  gitRun(tplOther, 'config', 'gc.auto', '0');
  const cfg = readFileSync(join(tplOther, 'accord/config.yml'), 'utf8');
  writeFiles(tplOther, {
    'accord/config.yml': cfg.replace(/^accord: .*$/m, `accord: "${OLD}"`),
    [WORKFLOW]: initFiles({ name, version: OLD }).find((f) => f.path === WORKFLOW)!.text,
    '.claude/settings.json': JSON.stringify(mergeHooks({}, hookEntries({ name, version: OLD })), null, 2) + '\n',
  });
  commitMsg(tplOther, 'pin ' + OLD);
  gitRun(tplOther, 'push', '-q', 'origin', 'main');
}, 120_000);

afterAll(() => tpl.cleanupAll());

afterEach(() => {
  notes.text = undefined;
  spawned.beforePush = undefined;
  spawned.dropReply = false;
  spawned.gh.length = 0;
  vi.unstubAllEnvs();
  for (const c of clones.splice(0)) c.cleanupAll();
});

/** A clone with its own bare origin, and a `gh` that answers as GitHub does: no pull request until one is created, then that one. */
function fresh(): Clone & { others: string[] } {
  const c = copyClone(tpl, [tplOther]);
  clones.push(c);
  notes.text = CHANGELOG;
  let open = false;
  spawned.answer = (args) => {
    if (args[1] === 'list') return JSON.stringify(open ? [{ number: 7, url: URL7, isCrossRepository: false }] : []);
    open = true;
    return URL7 + '\n';
  };
  return c;
}

const lines = (out: string): string[] => out.replace(/\n$/, '').split('\n');
const calls = (): string[][] => spawned.gh.map((g) => g.args);
const creates = (): string[][] => calls().filter((a) => a[1] === 'create');
const onOrigin = (c: Clone): string => gitRun(c.remote, 'rev-parse', `refs/heads/${BRANCH}`).trim();
const bodyFile = (c: Clone): string => resolve(c.root, c.git('rev-parse', '--git-path', `accord-upgrade-${v}.md`).trim()).replaceAll('\\', '/');
const failure = (stderr: string, code?: string): Error => Object.assign(new Error(code === undefined ? 'Command failed: gh' : `spawnSync gh ${code}`), { stderr, code });

async function firstRun(c: Clone) {
  const r = await run(['upgrade'], c.root);
  expect(r.code, r.err).toBe(0);
  return r;
}

async function push(c: Clone, env: NodeJS.ProcessEnv = {}) {
  return run(pushArgs(c, v), c.root, env);
}

async function bothSteps(c: Clone) {
  await firstRun(c);
  const r = await push(c);
  expect(r.code, r.err).toBe(0);
  return r;
}

it('risk:regression one yes pushes the shown commit and opens the pull request with the notes of the package as its body', async () => {
  const c = fresh();
  await firstRun(c);
  expect(calls()).toEqual([]);
  const sha = heldCommit(c, v);
  const r = await push(c);
  expect(r.code, r.err).toBe(0);
  expect(onOrigin(c)).toBe(sha);
  const file = bodyFile(c);
  expect(calls()).toEqual([LIST, createWith(file)]);
  const body = readFileSync(file, 'utf8');
  expect(body).toContain('## Changes to watch\n');
  expect(body).toContain('WATCH-LINE.');
  expect(body).toContain(`/releases/tag/v${v}`);
  expect(lines(r.out)).toEqual([`branch: ${BRANCH}`, 'base: main', `title: ${TITLE}`, `body-file: ${file}`, `pull request: ${URL7}`]);
});

it('risk:security gh acts on the repository origin names, and on no repository the environment names', async () => {
  const c = fresh();
  await bothSteps(c);
  // a local origin names no github.com repository, so gh is left to this checkout
  for (const g of spawned.gh) expect(g.env['GH_REPO']).toBeUndefined();
  spawned.gh.length = 0;
  c.git('config', `url.${c.remote.replaceAll('\\', '/')}.insteadOf`, 'https://github.com/acme/app.git');
  c.git('config', 'remote.origin.url', 'https://github.com/acme/app.git');
  expect(c.git('remote', 'get-url', '--push', 'origin').trim()).toBe(c.remote.replaceAll('\\', '/'));
  const r = await push(c, { GH_REPO: 'evil/other' });
  expect(r.code, r.err).toBe(0);
  expect(spawned.gh.map((g) => g.env['GH_REPO'])).toEqual(['acme/app']);
});

it('risk:regression a second push finds the pull request open, prints its address and creates none', async () => {
  const c = fresh();
  await bothSteps(c);
  const sha = onOrigin(c);
  const again = await push(c);
  expect(again.code, again.err).toBe(0);
  expect(lines(again.out).at(-1)).toBe(`pull request: ${URL7} (already open)`);
  expect(creates()).toHaveLength(1);
  expect(onOrigin(c)).toBe(sha);
});

it('risk:security a pull request from a fork under the same branch name is not taken for this one', async () => {
  const c = fresh();
  spawned.answer = (args) => (args[1] === 'list' ? JSON.stringify([{ number: 9, url: 'https://github.com/acme/app/pull/9', isCrossRepository: true }]) : URL7 + '\n');
  const r = await bothSteps(c);
  expect(lines(r.out).at(-1)).toBe(`pull request: ${URL7}`);
  expect(r.out).not.toContain('pull/9');
  expect(creates()).toHaveLength(1);
});

const NO_GH: [string, (args: string[]) => string | Error, string][] = [
  ['is not installed', () => failure('', 'ENOENT'), 'spawnSync gh ENOENT'],
  ['is not signed in', () => failure('To get started with GitHub CLI, please run:  gh auth login\nsecond line\n'), 'To get started with GitHub CLI, please run:  gh auth login'],
  ['refuses the create', (args) => (args[1] === 'list' ? '[]' : failure('GraphQL: Resource not accessible\nsecond line\n')), 'GraphQL: Resource not accessible'],
];

it.each(NO_GH)('risk:regression when gh %s the branch is on origin, the next step is printed and the exit code is 0', async (_, answer, reason) => {
  const c = fresh();
  await firstRun(c);
  spawned.answer = answer;
  const r = await push(c);
  expect(r.code, r.err).toBe(0);
  expect(onOrigin(c)).toBe(heldCommit(c, v));
  expect(lines(r.out)).toEqual([
    `branch: ${BRANCH}`,
    'base: main',
    `title: ${TITLE}`,
    `body-file: ${bodyFile(c)}`,
    `next: open the pull request from ${BRANCH} into main with the title and the body file above (${reason})`,
  ]);
});

it('risk:regression a package without notes gives a body of one sentence that says what the pull request does', async () => {
  const c = fresh();
  notes.text = undefined;
  await bothSteps(c);
  expect(creates()).toEqual([createWith(bodyFile(c))]);
  expect(readFileSync(bodyFile(c), 'utf8')).toBe(`Moves the version pin to accord ${v} and writes the generated files again.\n`);
});

it('risk:security an address and an error from gh are printed without control characters', async () => {
  const c = fresh();
  const esc = String.fromCharCode(27);
  await firstRun(c);
  spawned.answer = (args) => (args[1] === 'list' ? '[]' : `${URL7}${esc}[2J\r\n`);
  const opened = await push(c);
  expect(opened.code, opened.err).toBe(0);
  expect(lines(opened.out).at(-1)).toBe(`pull request: ${URL7}[2J`);
  spawned.answer = () => failure(`bad${esc}[31m gh\u009b\n`);
  const refused = await push(c);
  expect(refused.out).not.toContain(esc);
  expect(refused.out).not.toContain('\u009b');
  expect(lines(refused.out).at(-1)).toContain('(bad[31m gh)');
});

it('risk:security an answer of gh that is no list of pull requests creates nothing', async () => {
  const c = fresh();
  await firstRun(c);
  for (const said of ['not json', '{"url":"x"}', 'null', '']) {
    spawned.gh.length = 0;
    spawned.answer = () => said;
    const r = await push(c);
    expect(r.code, said).toBe(0);
    expect(creates(), said).toEqual([]);
    expect(lines(r.out).at(-1), said).toBe(`next: open the pull request from ${BRANCH} into main with the title and the body file above (gh gave no list of pull requests)`);
  }
});

it('risk:data-loss a body file that cannot be written opens no pull request with another text', async () => {
  const c = fresh();
  await firstRun(c);
  mkdirSync(bodyFile(c));
  const r = await push(c);
  expect(r.code, r.err).toBe(0);
  expect(creates()).toEqual([]);
  expect(r.out).not.toContain('body-file:');
  expect(lines(r.out).at(-1)).toBe(`next: open the pull request from ${BRANCH} into main with the title above (the notes could not be written to a body file)`);
});

const pushLine = (c: Clone): string => `npx --yes ${name}@${v} upgrade --push --expect ${v} --commit ${heldCommit(c, v)}`;
const REFUSED = `${BRANCH} on origin holds commits accord did not make for you; nothing was pushed:`;
const todo = (c: Clone): string => `look at that branch and its pull request, or delete it on the host if nobody needs it, then run ${pushLine(c)} again`;
const moved = (c: Clone): string => `${BRANCH} on origin moved after it was read, so nothing was pushed - the commit is kept; run ${pushLine(c)} again to look at what is there now`;

/** The other clone under an identity of its own. */
function teammate(c: Clone & { others: string[] }, email = 'mate@example.invalid', who = 'Mate'): string {
  const o = c.others[0]!;
  gitRun(o, 'config', 'user.email', email);
  gitRun(o, 'config', 'user.name', who);
  return o;
}

/** Put the other clone's HEAD on what origin's upgrade branch holds. */
function takeBranch(o: string): void {
  gitRun(o, 'fetch', '-q', 'origin', BRANCH);
  gitRun(o, 'checkout', '-q', '--detach', 'FETCH_HEAD');
}

function addCommit(o: string, file: string, subject: string): void {
  writeFiles(o, { [file]: file + '\n' });
  commitMsg(o, subject);
}

const publish = (o: string): string => gitRun(o, 'push', '-q', '-f', 'origin', `HEAD:refs/heads/${BRANCH}`);

/** The line the refusal gives the commit `rev` of origin. */
const listed = (c: Clone, rev: string, who: string, subject: string): string => `  ${gitRun(c.remote, 'rev-parse', '--short', rev).trim()} ${who}: ${subject}`;

/** A first run here and a push that must be refused: origin keeps its sha and `gh` is not asked. */
async function refused(c: Clone): Promise<string[]> {
  const there = onOrigin(c);
  spawned.gh.length = 0;
  const r = await push(c);
  expect(r.code, r.out + r.err).toBe(2);
  expect(r.out).toBe('');
  expect(onOrigin(c)).toBe(there);
  expect(calls()).toEqual([]);
  return lines(r.err);
}

it('risk:regression both steps again after a new commit on the default branch replace the commit accord made and keep one pull request', async () => {
  const c = fresh();
  await bothSteps(c);
  const first = onOrigin(c);
  const o = c.others[0]!;
  writeFiles(o, { 'later.txt': 'later\n' });
  const tip = commitMsg(o, 'later');
  gitRun(o, 'push', '-q', 'origin', 'main');

  const r = await bothSteps(c);

  const second = onOrigin(c);
  expect(second).not.toBe(first);
  expect(second).toBe(heldCommit(c, v));
  expect(gitRun(c.remote, 'rev-parse', second + '^').trim()).toBe(tip);
  expect(lines(r.out).at(-1)).toBe(`pull request: ${URL7} (already open)`);
  expect(creates()).toHaveLength(1);
});

const OTHER_IDENTITIES: [string, (c: Clone) => void][] = [
  ['author.email differs from user.email', (c) => c.git('config', 'author.email', 'rev+author@example.invalid')],
  ['committer.email differs from user.email', (c) => c.git('config', 'committer.email', 'rev+committer@example.invalid')],
  ['the shell exports GIT_AUTHOR_EMAIL alone', () => vi.stubEnv('GIT_AUTHOR_EMAIL', 'agent@example.invalid')],
  ['the shell exports GIT_AUTHOR_DATE alone', () => vi.stubEnv('GIT_AUTHOR_DATE', '@1700000000 +0000')],
];

it.each(OTHER_IDENTITIES)('risk:regression a second push replaces the commit accord made when %s', async (_, setUp) => {
  const c = fresh();
  setUp(c);
  await bothSteps(c);
  const first = onOrigin(c);
  const o = c.others[0]!;
  writeFiles(o, { 'later.txt': 'later\n' });
  commitMsg(o, 'later');
  gitRun(o, 'push', '-q', 'origin', 'main');

  await bothSteps(c);
  expect(onOrigin(c)).not.toBe(first);
  expect(onOrigin(c)).toBe(heldCommit(c, v));
});

it('risk:regression a push origin took but git reported as failed goes on to the pull request', async () => {
  const c = fresh();
  await firstRun(c);
  spawned.dropReply = true;

  const r = await push(c);
  expect(r.code, r.err).toBe(0);
  expect(spawned.dropReply).toBe(false);
  expect(onOrigin(c)).toBe(heldCommit(c, v));
  expect(lines(r.out).at(-1)).toBe(`pull request: ${URL7}`);
});

it('risk:data-loss a fix a teammate pushed on top stays, and both commits are listed', async () => {
  const c = fresh();
  await bothSteps(c);
  const o = teammate(c);
  takeBranch(o);
  addCommit(o, 'fix.txt', 'fix: the lint of the upgrade');
  publish(o);
  await firstRun(c);
  expect(await refused(c)).toEqual([
    REFUSED,
    listed(c, BRANCH, 'Mate', 'fix: the lint of the upgrade'),
    listed(c, BRANCH + '^', 'fixture', TITLE),
    todo(c),
  ]);
});

it('risk:data-loss an upgrade a teammate made and pushed from another clone stays', async () => {
  const c = fresh();
  await firstRun(c);
  const o = teammate(c);
  await firstRun({ ...c, root: o });
  const theirs = await push({ ...c, root: o });
  expect(theirs.code, theirs.err).toBe(0);
  expect(await refused(c)).toEqual([REFUSED, listed(c, BRANCH, 'Mate', TITLE), todo(c)]);
});

it('risk:data-loss a commit this person amended stays', async () => {
  const c = fresh();
  await bothSteps(c);
  const o = c.others[0]!;
  takeBranch(o);
  // an hour on, so the two dates differ however fast the test runs
  vi.stubEnv('GIT_COMMITTER_DATE', `@${Math.floor(Date.now() / 1000) + 3600} +0000`);
  gitRun(o, 'commit', '-q', '--amend', '--no-edit');
  vi.unstubAllEnvs();
  publish(o);
  expect(await refused(c)).toEqual([REFUSED, listed(c, BRANCH, 'fixture', TITLE), todo(c)]);
});

/** The other clone, of this very person, on the upgrade commit accord pushed, with a change of their own staged in it. */
async function handFix(): Promise<{ c: Clone & { others: string[] }; o: string }> {
  const c = fresh();
  await bothSteps(c);
  const o = c.others[0]!;
  takeBranch(o);
  writeFiles(o, { 'fix.txt': 'a fix by hand\n' });
  gitRun(o, 'add', 'fix.txt');
  return { c, o };
}

/** The hand commit carries every identity sign of one accord made, so only its content can tell it apart; push it and expect the refusal. */
async function handFixStays(c: Clone, o: string): Promise<void> {
  expect(gitRun(o, 'log', '-1', '--format=%an|%ae|%aI|%s')).toBe(gitRun(o, 'log', '-1', `--format=%cn|%ce|%cI|${TITLE}`));
  publish(o);
  const held = c.git('for-each-ref', 'refs/accord-upgrade', 'refs/heads') + c.git('status', '--porcelain');
  expect(await refused(c)).toEqual([REFUSED, listed(c, BRANCH, 'fixture', TITLE), todo(c)]);
  expect(c.git('for-each-ref', 'refs/accord-upgrade', 'refs/heads') + c.git('status', '--porcelain')).toBe(held);
}

it('risk:data-loss a fix squashed into the upgrade commit by hand stays', async () => {
  const { c, o } = await handFix();
  gitRun(o, 'commit', '-q', '-m', 'fix the lint step');
  gitRun(o, 'reset', '-q', '--soft', 'HEAD~2');
  gitRun(o, 'commit', '-q', '-m', TITLE);
  await handFixStays(c, o);
});

it('risk:data-loss a fix amended into the upgrade commit with --date=now stays', async () => {
  const { c, o } = await handFix();
  // until the two dates fall in one second, so the case does not rest on the wall clock
  do gitRun(o, 'commit', '-q', '--amend', '--no-edit', '--date=now');
  while (gitRun(o, 'log', '-1', '--format=%aI') !== gitRun(o, 'log', '-1', '--format=%cI'));
  await handFixStays(c, o);
});

it('risk:data-loss a fix amended into the upgrade commit with --reset-author stays', async () => {
  const { c, o } = await handFix();
  gitRun(o, 'commit', '-q', '--amend', '--no-edit', '--reset-author');
  await handFixStays(c, o);
});

it('risk:data-loss a message body written into the upgrade commit by hand with --reset-author stays', async () => {
  const c = fresh();
  await bothSteps(c);
  const o = c.others[0]!;
  takeBranch(o);
  gitRun(o, 'commit', '-q', '--amend', '--reset-author', '-m', TITLE, '-m', 'why the lint step changed');
  await handFixStays(c, o);
});

it('risk:data-loss a commit whose upgrade cannot be built again on its parent stays', async () => {
  const c = fresh();
  await firstRun(c);
  const o = c.others[0]!;
  // the default branch fails lint at the parent of the hand commit and is fixed after it
  writeFiles(o, { 'accord/tickets/ST-BAD.md': 'no frontmatter\n' });
  commitMsg(o, 'a broken ticket');
  gitRun(o, 'push', '-q', 'origin', 'main');
  addCommit(o, 'mine.txt', TITLE);
  publish(o);
  gitRun(o, 'reset', '-q', '--hard', 'HEAD~1');
  gitRun(o, 'rm', '-q', 'accord/tickets/ST-BAD.md');
  commitMsg(o, 'fix the ticket');
  gitRun(o, 'push', '-q', 'origin', 'main');
  await firstRun(c);
  const said = await refused(c);
  expect(said.slice(0, 2)).toEqual([`accord could not build the upgrade again to compare it with ${BRANCH} on origin; nothing was pushed:`, '  the upgrade would fail lint on main:']);
  expect(said).toContainEqual(expect.stringMatching(/^ {2}accord\/tickets\/ST-BAD\.md: /));
  expect(said.slice(-3)).toEqual([
    'the commit that stands there:',
    listed(c, BRANCH, 'fixture', TITLE),
    `fix that, or delete that branch on the host if nobody needs it, then run ${pushLine(c)} again`,
  ]);
  expect(said.join('\n')).not.toContain('did not make');
});

it('risk:regression a commit that gave rule ids on an earlier day is still accord own and is replaced', async () => {
  const c = fresh();
  const o = c.others[0]!;
  const config = readFileSync(join(o, 'accord/config.yml'), 'utf8').replace(/\r\n/g, '\n');
  writeFiles(o, {
    'accord/config.yml': config + 'people:\n  fixture@example.invalid: AB\nlegacy_ids:\n  - ST-9\n',
    'accord/product/business-rules.md': '# Business rules\n\n- billing: Amounts are rounded half away from zero\n',
  });
  commitMsg(o, 'a rule with no id');
  gitRun(o, 'push', '-q', 'origin', 'main');
  // one second before midnight UTC, in a zone where the local day is already the next one
  vi.stubEnv('GIT_COMMITTER_DATE', '@1767398399 +0700');
  await bothSteps(c);
  vi.unstubAllEnvs();
  const first = onOrigin(c);
  expect(gitRun(c.remote, 'show', `${first}:accord/product/business-rules.md`)).toContain('- 20260102-AB.r1 billing: ');
  expect(gitRun(c.remote, 'log', '-1', '--format=%at', first).trim()).toBe('1767398399');
  writeFiles(o, { 'later.txt': 'later\n' });
  commitMsg(o, 'later');
  gitRun(o, 'push', '-q', 'origin', 'main');

  await bothSteps(c);
  expect(onOrigin(c)).not.toBe(first);
  expect(onOrigin(c)).toBe(heldCommit(c, v));
});

it('risk:data-loss one commit with the subject of the upgrade under another email stays', async () => {
  const c = fresh();
  await firstRun(c);
  const o = teammate(c, 'other@example.invalid', 'fixture');
  addCommit(o, 'mine.txt', TITLE);
  publish(o);
  expect(await refused(c)).toEqual([REFUSED, listed(c, BRANCH, 'fixture', TITLE), todo(c)]);
});

it('risk:data-loss one commit of this person under another subject stays', async () => {
  const c = fresh();
  await firstRun(c);
  const o = c.others[0]!;
  addCommit(o, 'mine.txt', 'work in progress');
  publish(o);
  expect(await refused(c)).toEqual([REFUSED, listed(c, BRANCH, 'fixture', 'work in progress'), todo(c)]);
});

it('risk:concurrency a commit that lands between the look and the push is kept: the lease refuses the push', async () => {
  const c = fresh();
  await bothSteps(c);
  const o = teammate(c);
  takeBranch(o);
  addCommit(o, 'late.txt', 'late fix');
  // an hour on, so this run holds another commit than the one on origin and there is something to push, however fast the test runs
  vi.stubEnv('GIT_COMMITTER_DATE', `@${Math.floor(Date.now() / 1000) + 3600} +0000`);
  await firstRun(c);
  vi.unstubAllEnvs();
  expect(heldCommit(c, v)).not.toBe(onOrigin(c));
  let theirs = '';
  spawned.beforePush = () => {
    publish(o);
    theirs = onOrigin(c);
  };
  spawned.gh.length = 0;
  const r = await push(c);
  expect(r.code, r.out + r.err).toBe(2);
  expect(r.out).toBe('');
  expect(theirs).not.toBe('');
  expect(onOrigin(c)).toBe(theirs);
  expect(r.err).toBe(moved(c) + '\n');
  expect(calls()).toEqual([]);
});

it('risk:concurrency a branch that appears between the look and the first push is not overwritten either', async () => {
  const c = fresh();
  await firstRun(c);
  const o = teammate(c);
  addCommit(o, 'theirs.txt', TITLE);
  let theirs = '';
  spawned.beforePush = () => {
    publish(o);
    theirs = onOrigin(c);
  };
  const r = await push(c);
  expect(r.code, r.out + r.err).toBe(2);
  expect(theirs).not.toBe('');
  expect(onOrigin(c)).toBe(theirs);
  expect(r.err).toBe(moved(c) + '\n');
});

it('risk:security commit text is printed without control characters, and at most twenty commits are listed', async () => {
  const c = fresh();
  await firstRun(c);
  const esc = String.fromCharCode(27);
  const o = teammate(c, 'mate@example.invalid', `Ma${esc}[31mte`);
  for (let i = 0; i < 21; i++) addCommit(o, `n${i}.txt`, 'fix ' + i);
  addCommit(o, 'last.txt', `last${esc}[2J fix`);
  publish(o);
  const out = await refused(c);
  expect(out).toHaveLength(23);
  expect(out.join('\n')).not.toContain(esc);
  expect(out[1]).toContain('Ma<U+001B>[31mte: last<U+001B>[2J fix');
  expect(out[21]).toBe('  and 2 more');
  expect(out[22]).toBe(todo(c));
});

it('risk:regression a first run over a branch already on origin says so instead of saying that none exists', async () => {
  const c = fresh();
  await bothSteps(c);
  const last = lines((await firstRun(c)).out).at(-1);
  expect(last).toBe(
    `not pushed: ${BRANCH} already stands on origin from before and this run did not change it, so run no gh pr create; show the changes, ask the owner once, and on yes run this, or let the owner type it in a terminal here: ${pushLine(c)}`,
  );
});
