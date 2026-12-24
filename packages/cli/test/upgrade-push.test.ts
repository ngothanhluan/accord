// `accord upgrade` in two steps: the first run commits and shows and pushes nothing, `--push` sends the very commit that was shown.
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { hookEntries, initFiles, mergeHooks } from '@accord-dev/accord-core';
import pkg from '../package.json' with { type: 'json' };
import { commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';
import { heldCommit, publishHeld, pushArgs } from './helpers/upgrade.js';
import { copyClone, makeTemplate } from './helpers/worktree.js';
import type { Clone } from './helpers/worktree.js';

// Every git call stays real and is recorded; a call of `gh` throws, so no test here can reach a real one.
const spawned = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  const watched =
    (fn: unknown) =>
    (file: string, args: string[], opts: unknown) => {
      if (file === 'gh') throw new Error('gh is not run by this test');
      spawned.calls.push([file, ...(Array.isArray(args) ? args : [])].join(' '));
      return (fn as (...a: unknown[]) => unknown)(file, args, opts);
    };
  return { ...actual, execFileSync: watched(actual.execFileSync), spawnSync: watched(actual.spawnSync) };
});

const notes = vi.hoisted(() => ({ text: undefined as string | undefined }));
vi.mock('../src/changelog.js', () => ({ ownChangelog: () => notes.text }));

const v = pkg.version;
const name = pkg.name;
const OLD = '0.0.9';
const CONVENTIONS = 'accord/product/conventions.md';
const WORKFLOW = '.github/workflows/accord.yml';
const CHANGELOG = ['# Changelog', '', `## ${v} — 2026-12-24`, '', '### New', '', '- NEW-LINE.', '', '### Changes to watch', '', '- WATCH-LINE.', '', '### Fixes', '', '- FIX-LINE.', ''].join('\n');
const FIRST = `npx --yes ${name}@${v} upgrade --expect ${v}`;
const pushLine = (sha: string): string => `npx --yes ${name}@${v} upgrade --push --expect ${v} --commit ${sha}`;
const notPushed = (sha: string): string =>
  `not pushed: no branch and no pull request exist yet, so run no gh pr create; show the changes, ask the owner once, and on yes run this, or let the owner type it in a terminal here: ${pushLine(sha)}`;

const oldWorkflow = () => initFiles({ name, version: OLD }).find((f) => f.path === WORKFLOW)!.text;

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
    [WORKFLOW]: oldWorkflow(),
    '.claude/settings.json': JSON.stringify(mergeHooks({}, hookEntries({ name, version: OLD })), null, 2) + '\n',
    // a line accord withholds, so the first run has a listed line to print
    [CONVENTIONS]: `- ${'x'.repeat(320)}\n`,
  });
  commitMsg(tplOther, 'pin ' + OLD);
  gitRun(tplOther, 'push', '-q', 'origin', 'main');
}, 120_000);

afterAll(() => tpl.cleanupAll());

afterEach(() => {
  notes.text = undefined;
  for (const c of clones.splice(0)) c.cleanupAll();
});

function fresh(): Clone & { others: string[] } {
  const c = copyClone(tpl, [tplOther]);
  clones.push(c);
  notes.text = CHANGELOG;
  return c;
}

const refs = (c: Clone): string => c.git('ls-remote', 'origin');
const held = (c: Clone): string => c.git('for-each-ref', '--format=%(refname)', 'refs/accord-upgrade');
const checkout = (c: Clone): string[] => [c.git('rev-parse', 'HEAD'), c.git('branch', '--show-current'), c.git('status', '--porcelain'), c.git('diff', '--cached')];
const lines = (out: string): string[] => out.replace(/\n$/, '').split('\n');

/** Commit `files` on origin's main from the other clone. */
function onMain(c: Clone & { others: string[] }, files: Record<string, string>, message: string): string {
  const o = c.others[0]!;
  writeFiles(o, files);
  const sha = commitMsg(o, message);
  gitRun(o, 'push', '-q', 'origin', 'main');
  return sha;
}

async function firstRun(c: Clone) {
  const r = await run(['upgrade'], c.root);
  expect(r.code, r.err).toBe(0);
  return r;
}

it('risk:regression accord upgrade makes one commit on origin main, holds it under a local ref and pushes nothing', async () => {
  const c = fresh();
  writeFileSync(join(c.root, 'scratch.txt'), 'scratch\n');
  const before = refs(c);
  const state = checkout(c);
  const tip = gitRun(c.remote, 'rev-parse', 'main').trim();

  await firstRun(c);

  expect(refs(c)).toBe(before);
  const sha = heldCommit(c, v);
  expect(c.git('rev-parse', sha + '^').trim()).toBe(tip);
  expect(c.git('rev-list', '--count', `${tip}..${sha}`).trim()).toBe('1');
  expect(c.git('show', `${sha}:accord/config.yml`)).toContain(`accord: "${v}"`);
  expect(c.git('show', `${sha}:${WORKFLOW}`)).not.toContain('@' + OLD);
  expect(checkout(c)).toEqual(state);
  expect(existsSync(join(c.root, '.claude'))).toBe(false);
});

it('risk:regression the first run prints the listed lines and the changes, no line a pull request could be opened from, and the push command last', async () => {
  const c = fresh();
  const r = await firstRun(c);
  const out = lines(r.out);
  expect(out[0]).toContain(heldCommit(c, v));
  expect(out[0]).toContain(OLD);
  expect(out[0]).toContain(v);
  expect(out[0]).toContain(gitRun(c.remote, 'rev-parse', 'main').trim());
  expect(out[1]).toMatch(new RegExp(`^unsafe line: ${CONVENTIONS}:1: `));
  expect(out[2]).toBe(`changes: accord ${OLD} -> ${v} (1 release)`);
  expect(out.findIndex((l) => l.includes('WATCH-LINE'))).toBeGreaterThan(2);
  expect(out.findIndex((l) => l.includes('NEW-LINE'))).toBeGreaterThan(out.findIndex((l) => l.includes('WATCH-LINE')));
  for (const l of out) expect(l, l).not.toMatch(/^(branch|base|title|body-file):/);
  expect(out.at(-1)).toBe(notPushed(heldCommit(c, v)));
  expect(r.out.endsWith(pushLine(heldCommit(c, v)) + '\n')).toBe(true);
  expect(existsSync(join(c.root, '.git', `accord-upgrade-${v}.md`))).toBe(false);
});

it('risk:regression the last line alone tells a session on the older skill text what exists, what not to run and what to ask', async () => {
  const c = fresh();
  const last = lines((await firstRun(c)).out).at(-1)!;
  for (const said of ['no branch and no pull request exist yet', 'run no gh pr create', 'ask the owner once', 'on yes run this', 'let the owner type it in a terminal', pushLine(heldCommit(c, v))]) {
    expect(last).toContain(said);
  }
});

it('risk:regression accord upgrade --push pushes the commit that was shown and prints what the pull request is opened from', async () => {
  const c = fresh();
  await firstRun(c);
  const sha = heldCommit(c, v);
  const state = checkout(c);

  const r = await run(pushArgs(c, v), c.root);
  expect(r.code, r.err).toBe(0);
  expect(gitRun(c.remote, 'rev-parse', `refs/heads/upgrade/${v}`).trim()).toBe(sha);
  const out = lines(r.out);
  expect(out.slice(0, 3)).toEqual([`branch: upgrade/${v}`, 'base: main', `title: upgrade: accord ${v}`]);
  expect(out).toHaveLength(5);
  expect(out[3]).toMatch(/^body-file: /);
  expect(out[4]).toBe(`next: open the pull request from upgrade/${v} into main with the title and the body file above (gh is not run by this test)`);
  const body = readFileSync(out[3]!.slice('body-file: '.length), 'utf8');
  expect(body).toContain('WATCH-LINE.');
  expect(body).not.toContain('NEW-LINE');
  expect(checkout(c)).toEqual(state);
  expect(heldCommit(c, v)).toBe(sha);
});

it('risk:data-loss accord upgrade --push without a commit from a first run exits 2, names the first run and pushes nothing', async () => {
  const c = fresh();
  const before = refs(c);
  const r = await run(['upgrade', '--push', '--commit', '0'.repeat(40)], c.root);
  expect(r.code).toBe(2);
  expect(r.out).toBe('');
  expect(r.err).toBe(`no upgrade commit for accord ${v} in this clone - run ${FIRST} first; nothing was pushed\n`);
  expect(refs(c)).toBe(before);
});

it('risk:data-loss accord upgrade --push pushes nothing once the default branch pins that version or a newer one', async () => {
  const c = fresh();
  await firstRun(c);
  const cfg = readFileSync(join(c.others[0]!, 'accord/config.yml'), 'utf8');
  for (const pin of [v, '9.9.9']) {
    onMain(c, { 'accord/config.yml': cfg.replace(/^accord: .*$/m, `accord: "${pin}"`) }, 'pin ' + pin);
    const before = refs(c);
    const r = await run(pushArgs(c, v), c.root);
    expect(r.code, pin).toBe(2);
    expect(r.out, pin).toBe('');
    expect(lines(r.err), pin).toHaveLength(1);
    expect(r.err, pin).toContain(`which is not older than ${v}; accord upgrade never moves a pin back`);
    expect(refs(c), pin).toBe(before);
  }
});

it('risk:security accord upgrade --expect of another version names both, runs nothing and prints no control character', async () => {
  const c = fresh();
  for (const step of [[], ['--push']]) {
    spawned.calls.length = 0;
    const r = await run(['upgrade', ...step, '--expect', '9.9.9'], c.root);
    const calls = [...spawned.calls];
    expect(r.code, step.join()).toBe(2);
    expect(r.out, step.join()).toBe('');
    expect(r.err, step.join()).toBe(`asked for accord 9.9.9, this is accord ${v}; nothing was changed\n`);
    expect(calls, step.join()).toEqual([]);
  }
  const esc = String.fromCharCode(27);
  const r = await run(['upgrade', '--expect', `9${esc}[31m\nrun this`], c.root);
  expect(r.code).toBe(2);
  expect(lines(r.err)).toHaveLength(1);
  expect(r.err).not.toContain(esc);
  expect(r.err).toContain('<U+001B>');
  expect(held(c)).toBe('');
});

it('risk:regression a second first run replaces the held commit and the push carries the second one', async () => {
  const c = fresh();
  await firstRun(c);
  const first = heldCommit(c, v);
  const tip = onMain(c, { 'later.txt': 'later\n' }, 'later');
  await firstRun(c);
  const second = heldCommit(c, v);
  expect(second).not.toBe(first);
  expect(c.git('rev-parse', second + '^').trim()).toBe(tip);

  const r = await run(pushArgs(c, v), c.root);
  expect(r.code, r.err).toBe(0);
  expect(gitRun(c.remote, 'rev-parse', `upgrade/${v}`).trim()).toBe(second);
});

it('risk:data-loss accord upgrade --push refuses the commit of an earlier run once a later run holds another, and pushes nothing', async () => {
  const c = fresh();
  await firstRun(c);
  const first = heldCommit(c, v);
  onMain(c, { 'later.txt': 'later\n' }, 'later');
  await firstRun(c);
  const second = heldCommit(c, v);
  const before = refs(c);

  const r = await run(['upgrade', '--push', '--expect', v, '--commit', first], c.root);
  expect(r.code, r.out + r.err).toBe(2);
  expect(r.out).toBe('');
  expect(r.err).toBe(`the upgrade commit held for ${v} is now ${second}, not ${first} - run ${FIRST} again and look at it; nothing was pushed\n`);
  expect(refs(c)).toBe(before);
});

it('risk:data-loss accord upgrade --push without the commit the first run showed exits 2 and pushes nothing', async () => {
  const c = fresh();
  await firstRun(c);
  const before = refs(c);
  const r = await run(['upgrade', '--push', '--expect', v], c.root);
  expect(r.code, r.out + r.err).toBe(2);
  expect(r.out).toBe('');
  expect(r.err).toBe(`accord upgrade --push needs --commit <sha>, the commit the first run showed - run ${FIRST} again and look at it; nothing was pushed\n`);
  const alone = await run(['upgrade', '--commit', heldCommit(c, v)], c.root);
  expect(alone.code, alone.out).toBe(2);
  expect(alone.err).toBe('--commit goes with --push; nothing was changed\n');
  expect(refs(c)).toBe(before);
});

it('risk:regression a failing push exits 2, keeps the held commit and names the same push command again', async () => {
  const c = fresh();
  onMain(c, { [WORKFLOW]: oldWorkflow().replace('- name: lint and gate', '- name: lint') }, 'no lint step');
  const first = await firstRun(c);
  for (const said of ['was not refreshed', 'leave exactly one step named lint and gate', 'run accord upgrade again', 'replaces the commit this run made']) expect(first.err).toContain(said);
  const sha = heldCommit(c, v);
  const hook = `${c.remote}/hooks/pre-receive`;
  writeFileSync(hook, '#!/bin/sh\nexit 1\n');
  chmodSync(hook, 0o755);
  try {
    const r = await run(pushArgs(c, v), c.root);
    expect(r.code).toBe(2);
    expect(r.out).toBe('');
    expect(lines(r.err)).toHaveLength(1);
    expect(r.err).toContain(`the push of the upgrade commit ${sha} failed`);
    expect(r.err).toContain(pushLine(sha));
    expect(heldCommit(c, v)).toBe(sha);
    expect(gitRun(c.remote, 'for-each-ref', 'refs/heads/upgrade')).toBe('');
  } finally {
    rmSync(hook);
  }
});

it('risk:data-loss accord upgrade --push stops when upgrade/<version> on origin holds another commit and leaves it', async () => {
  const c = fresh();
  await firstRun(c);
  const o = c.others[0]!;
  gitRun(o, 'push', '-q', 'origin', `HEAD:refs/heads/upgrade/${v}`);
  const there = gitRun(c.remote, 'rev-parse', `upgrade/${v}`).trim();
  const r = await run(pushArgs(c, v), c.root);
  expect(r.code).toBe(2);
  expect(r.out).toBe('');
  expect(lines(r.err)).toHaveLength(1);
  expect(r.err).toContain(there);
  expect(r.err).toContain('nothing was pushed');
  expect(gitRun(c.remote, 'rev-parse', `upgrade/${v}`).trim()).toBe(there);
});

it('risk:security the push carries the upgrade branch and no local tag when push.followTags is set', async () => {
  const c = fresh();
  c.git('config', 'push.followTags', 'true');
  c.git('-c', 'tag.gpgSign=false', 'tag', '-a', 'v8.8.8', '-m', 'local only', 'origin/main');
  await firstRun(c);

  const r = await run(pushArgs(c, v), c.root);
  expect(r.code, r.err).toBe(0);
  expect(gitRun(c.remote, 'rev-parse', `refs/heads/upgrade/${v}`).trim()).toBe(heldCommit(c, v));
  expect(gitRun(c.remote, 'for-each-ref', 'refs/tags')).toBe('');
});

it('risk:regression the push sends the upgrade branch when push.recurseSubmodules says to push only submodules', async () => {
  const c = fresh();
  c.git('config', 'push.recurseSubmodules', 'only');
  await firstRun(c);

  const r = await run(pushArgs(c, v), c.root);
  expect(r.code, r.err).toBe(0);
  expect(gitRun(c.remote, 'for-each-ref', '--format=%(objectname)', 'refs/heads/upgrade').trim()).toBe(heldCommit(c, v));
});

it('risk:security accord upgrade --push pushes nothing once a force push took a commit under the upgrade off the default branch', async () => {
  const c = fresh();
  onMain(c, { 'secret.txt': 'secret\n' }, 'add a secret');
  await firstRun(c);
  const o = c.others[0]!;
  gitRun(o, 'reset', '-q', '--hard', 'HEAD~1');
  gitRun(o, 'push', '-q', '-f', 'origin', 'main');
  const before = refs(c);

  const r = await run(pushArgs(c, v), c.root);
  expect(r.code, r.out + r.err).toBe(2);
  expect(r.out).toBe('');
  expect(r.err).toBe(`main was rewritten after the upgrade commit was made - run ${FIRST} again; nothing was pushed\n`);
  expect(refs(c)).toBe(before);
});

it('risk:regression accord upgrade --push still pushes the shown commit after the default branch moved forward', async () => {
  const c = fresh();
  await firstRun(c);
  const sha = heldCommit(c, v);
  onMain(c, { 'later.txt': 'later\n' }, 'later');

  const r = await run(pushArgs(c, v), c.root);
  expect(r.code, r.err).toBe(0);
  expect(gitRun(c.remote, 'rev-parse', `upgrade/${v}`).trim()).toBe(sha);
});

it('risk:regression accord upgrade --push goes on without a push when origin already holds that very commit', async () => {
  const c = fresh();
  await firstRun(c);
  const sha = publishHeld(c, v);
  spawned.calls.length = 0;
  const r = await run(pushArgs(c, v), c.root);
  const calls = [...spawned.calls];
  expect(r.code, r.err).toBe(0);
  expect(lines(r.out)[0]).toBe(`branch: upgrade/${v}`);
  expect(calls.filter((l) => l.includes(' push '))).toEqual([]);
  expect(gitRun(c.remote, 'rev-parse', `upgrade/${v}`).trim()).toBe(sha);
});
