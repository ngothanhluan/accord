import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';

type Spec = {
  dir: string;
  ticket: string;
  base: string;
  mode: 'snapshot' | 'history';
  remove?: string[];
  apply?: { path: string; from: string }[];
  claim?: { version: string };
  setup?: boolean;
  sync?: boolean;
  cli?: string;
};
type Replay = {
  prepareReplay: (main: string, spec: Spec) => { dir: string; head: string; base: string; mode: string };
  leakCheck: (dir: string, texts: string[]) => string[];
  removeReplay: (dir: string) => void;
};
const replayMod = async () => (await import(new URL('../../../scripts/r3-replay.mjs', import.meta.url).href)) as Replay;

const ANSWER = 'planted text that is the known answer';
const LATER = 'later answer text from the fix commit';

// A repository `<t>/repo`: A0 holds the config, a ticket and p.md; B (the base) adds the plan record that holds the answer; D comes after B and holds a later text.
// A tag marks D. The identity and the signing switch are given on every call, so the host's git config never matters.
function replayFixture(t: string, config = '# kept comment\naccord: "0.3.0"\nprofile: maintain\nsetup: []\n') {
  const repo = t + '/repo';
  mkdirSync(repo, { recursive: true });
  const git = (cwd: string, ...a: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'log.showSignature=false', ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const commit = (text: string) => {
    writeFileSync(t + '/msg.txt', text);
    git(repo, 'commit', '-q', '--no-verify', '-F', t + '/msg.txt', '--cleanup=verbatim');
    return git(repo, 'rev-parse', 'HEAD');
  };
  git(repo, 'init', '-q', '-b', 'main');
  mkdirSync(repo + '/accord/tickets/T-1', { recursive: true });
  writeFileSync(repo + '/accord/config.yml', config);
  writeFileSync(repo + '/accord/tickets/T-1.md', '---\nid: "T-1"\nui: false\n---\n\n## Intent\nx\n');
  writeFileSync(repo + '/p.md', 'plain\n');
  git(repo, 'add', '.');
  const A0 = commit('root');
  writeFileSync(repo + '/accord/tickets/T-1/plan-review.md', `Round record: 1\n\n## Round 1\n1. Must — ${ANSWER}\n`);
  git(repo, 'add', '.');
  const B = commit('plan: T-1 round 1, 1 Must');
  writeFileSync(repo + '/p.md', `plain\n${LATER}\n`);
  writeFileSync(repo + '/later.md', LATER + '\n');
  git(repo, 'add', '.');
  const D = commit('later fix');
  git(repo, 'tag', 'v-later', D);
  const cli = t + '/fake-cli.js';
  writeFileSync(cli, "if (process.argv[2] === '--version') console.log('9.9.9');\n");
  return { repo, git, A0, B, D, cli };
}

const slash = (p: string) => resolve(p).split('\\').join('/');
const inReplay = (dir: string, ...a: string[]) =>
  execFileSync('git', ['-c', 'log.showSignature=false', ...a], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const withTmp = async (body: (t: string) => Promise<void> | void) => {
  const t = mkdtempSync(join(tmpdir(), 'r3-replay-'));
  try { await body(t); } finally { rmSync(t, { recursive: true, force: true, maxRetries: 5 }); }
};

it('risk:data-loss a snapshot replay holds one root commit made from the base tree without its remove list, then the claim commit at the named version (10.1-ac-5)', async () => {
  const { prepareReplay, removeReplay } = await replayMod();
  await withTmp((t) => {
    const f = replayFixture(t);
    const dir = t + '/replay';
    const out = prepareReplay(f.repo, { dir, ticket: 'T-1', base: f.B, mode: 'snapshot', remove: ['accord/tickets/T-1/plan-review.md'], claim: { version: '9.9.9' } });
    expect(out.dir).toBe(slash(dir));
    expect(out.mode).toBe('snapshot');
    expect(out.base).toBe(f.B);
    expect(out.head).toBe(inReplay(dir, 'rev-parse', 'HEAD'));
    expect(inReplay(dir, 'rev-list', '--all', '--count')).toBe('2');
    expect(existsSync(dir + '/accord/tickets/T-1/plan-review.md')).toBe(false);
    expect(readFileSync(dir + '/p.md', 'utf8')).toBe('plain\n');
    expect(inReplay(dir, 'log', '-1', '--format=%s')).toBe('claim: T-1');
    expect(inReplay(dir, 'log', '--format=%s', '--reverse').split('\n')[0]).toBe(`bench r3 snapshot of T-1 at ${f.B}`);
    // the claim commit changes the pin and nothing else of the config, byte for byte
    expect(readFileSync(dir + '/accord/config.yml', 'utf8')).toBe('# kept comment\naccord: "9.9.9"\nprofile: maintain\nsetup: []\n');
    expect(readFileSync(dir + '/accord/tickets/T-1.md', 'utf8')).toBe('---\nid: "T-1"\nui: false\nruleset: "9.9.9"\n---\n\n## Intent\nx\n');
    // nothing after the base and no object of the real history survives the drop
    expect(() => inReplay(dir, 'cat-file', '-e', f.B)).toThrow();
    expect(() => inReplay(dir, 'cat-file', '-e', f.D)).toThrow();
    expect(inReplay(dir, 'remote')).toBe('');
    expect(inReplay(dir, 'tag')).toBe('');
    expect(readFileSync(dir + '/.git/accord-bench-r3', 'utf8')).toBe(slash(dir));
    removeReplay(dir);
    expect(existsSync(dir)).toBe(false);
  });
});

it('risk:data-loss a snapshot replay takes an apply file as it is at its commit, then drops the remove list, in the one root commit, and no object of the real history survives (10.1-ac-5)', async () => {
  const { prepareReplay, leakCheck } = await replayMod();
  await withTmp((t) => {
    const f = replayFixture(t);
    const dir = t + '/replay';
    // later.md exists only at D, p.md changes at D; the remove list goes after the apply files, as in history mode
    const out = prepareReplay(f.repo, {
      dir, ticket: 'T-1', base: f.B, mode: 'snapshot', remove: ['accord/tickets/T-1/plan-review.md', 'no/such.md'],
      apply: [{ path: 'later.md', from: f.D }, { path: 'p.md', from: f.D }], claim: { version: '9.9.9' },
    });
    expect(out.mode).toBe('snapshot');
    expect((out as unknown as { missing: string[] }).missing).toEqual(['no/such.md']);
    expect(readFileSync(dir + '/later.md', 'utf8')).toBe(LATER + '\n');
    expect(readFileSync(dir + '/p.md', 'utf8')).toBe(`plain\n${LATER}\n`);
    expect(existsSync(dir + '/accord/tickets/T-1/plan-review.md')).toBe(false);
    // the snapshot stays one root commit plus the claim commit
    expect(inReplay(dir, 'rev-list', '--all', '--count')).toBe('2');
    expect(inReplay(dir, 'rev-list', '--all', '--max-parents=0', '--count')).toBe('1');
    expect(inReplay(dir, 'log', '--format=%s', '--reverse').split('\n')).toEqual([`bench r3 snapshot of T-1 at ${f.B}`, 'claim: T-1']);
    expect(inReplay(dir, 'show', '--format=', '--name-status', 'HEAD~1').split('\n')).toContain('A\tlater.md');
    // the real history is gone: the commit the files came from, the base and the tag
    expect(() => inReplay(dir, 'cat-file', '-e', f.D)).toThrow();
    expect(() => inReplay(dir, 'cat-file', '-e', f.B)).toThrow();
    expect(inReplay(dir, 'tag')).toBe('');
    expect(leakCheck(dir, [ANSWER])).toEqual([]);
    // an apply that names no commit of the real repository is refused with nothing left behind
    expect(() => prepareReplay(f.repo, { dir: t + '/bad', ticket: 'T-1', base: f.B, mode: 'snapshot', apply: [{ path: 'later.md', from: 'b'.repeat(40) }], claim: { version: '9.9.9' } })).toThrow();
    expect(existsSync(t + '/bad')).toBe(false);
  });
});

it('risk:data-loss the claim commit keeps an unquoted pin unquoted, replaces a ruleset the ticket holds, and the version comes from the named CLI when none is given (10.1-ac-5)', async () => {
  const { prepareReplay } = await replayMod();
  await withTmp((t) => {
    const f = replayFixture(t, 'accord: 0.3.0   # pin\nsetup: []\n');
    writeFileSync(f.repo + '/accord/tickets/T-1.md', '---\nid: "T-1"\nruleset: "0.1.0"\nui: false\n---\n\n## Intent\nx\n');
    f.git(f.repo, 'add', '.');
    writeFileSync(t + '/m2.txt', 'ticket with a ruleset');
    f.git(f.repo, 'commit', '-q', '--no-verify', '-F', t + '/m2.txt', '--cleanup=verbatim');
    const base = f.git(f.repo, 'rev-parse', 'HEAD');
    const dir = t + '/replay';
    prepareReplay(f.repo, { dir, ticket: 'T-1', base, mode: 'snapshot', cli: f.cli });
    expect(readFileSync(dir + '/accord/config.yml', 'utf8')).toBe('accord: 9.9.9   # pin\nsetup: []\n');
    expect(readFileSync(dir + '/accord/tickets/T-1.md', 'utf8')).toBe('---\nid: "T-1"\nruleset: "9.9.9"\nui: false\n---\n\n## Intent\nx\n');
    expect(inReplay(dir, 'rev-list', '--all', '--count')).toBe('2');
  });
});

it('risk:data-loss prepareReplay refuses a folder that exists, a remove path that is absolute or holds .., and a version it cannot learn; nothing is made (10.1-ac-5)', async () => {
  const { prepareReplay } = await replayMod();
  await withTmp((t) => {
    const f = replayFixture(t);
    mkdirSync(t + '/taken');
    writeFileSync(t + '/taken/keep.txt', 'mine');
    const base = { ticket: 'T-1', base: f.B, mode: 'snapshot' as const, claim: { version: '9.9.9' } };
    expect(() => prepareReplay(f.repo, { ...base, dir: t + '/taken' })).toThrow(/already exists/);
    expect(readFileSync(t + '/taken/keep.txt', 'utf8')).toBe('mine');
    for (const bad of ['/etc/passwd', 'C:/x/y', 'a/../b', '../up', 'a\\b']) {
      expect(() => prepareReplay(f.repo, { ...base, dir: t + '/r2', remove: [bad] })).toThrow(/remove/);
      expect(existsSync(t + '/r2')).toBe(false);
    }
    expect(() => prepareReplay(f.repo, { dir: t + '/r3', ticket: 'T-1', base: f.B, mode: 'snapshot' })).toThrow(/version/);
    expect(existsSync(t + '/r3')).toBe(false);
    expect(() => prepareReplay(f.repo, { ...base, dir: t + '/r4', mode: 'other' as 'snapshot' })).toThrow(/mode/);
  });
});

it('risk:data-loss removeReplay deletes a replay it made and refuses a folder with no marker or a marker that names another folder, leaving both intact (10.1-ac-5)', async () => {
  const { prepareReplay, removeReplay } = await replayMod();
  await withTmp((t) => {
    const f = replayFixture(t);
    const plain = t + '/plain';
    mkdirSync(plain);
    writeFileSync(plain + '/keep.txt', 'mine');
    expect(() => removeReplay(plain)).toThrow(/marker/);
    expect(readFileSync(plain + '/keep.txt', 'utf8')).toBe('mine');
    expect(() => removeReplay(t + '/nothing-here')).toThrow(/marker/);
    // a git repository that is not a replay is refused too, the real repository included
    expect(() => removeReplay(f.repo)).toThrow(/marker/);
    expect(existsSync(f.repo + '/p.md')).toBe(true);
    // a marker copied from another replay does not make a folder removable
    const dir = t + '/replay';
    prepareReplay(f.repo, { dir, ticket: 'T-1', base: f.B, mode: 'snapshot', claim: { version: '9.9.9' } });
    writeFileSync(f.repo + '/.git/accord-bench-r3', t + '/elsewhere');
    expect(() => removeReplay(f.repo)).toThrow(/marker/);
    expect(existsSync(f.repo + '/p.md')).toBe(true);
    removeReplay(dir);
    expect(existsSync(dir)).toBe(false);
  });
});

it('risk:security a replay has no remote, and the real repository keeps its refs and its config (10.1-ac-5)', async () => {
  const { prepareReplay } = await replayMod();
  await withTmp((t) => {
    const f = replayFixture(t);
    const refs = () => f.git(f.repo, 'for-each-ref');
    const config = readFileSync(f.repo + '/.git/config', 'utf8');
    const before = refs();
    for (const mode of ['snapshot', 'history'] as const) {
      const dir = t + '/replay-' + mode;
      prepareReplay(f.repo, { dir, ticket: 'T-1', base: f.B, mode, claim: { version: '9.9.9' } });
      expect(inReplay(dir, 'remote')).toBe('');
      expect(inReplay(dir, 'config', '--local', '--list').split('\n').filter((l) => /^(remote|branch)\./.test(l))).toEqual([]);
      expect(inReplay(dir, 'branch', '--format=%(refname)')).toBe('refs/heads/bench');
    }
    expect(refs()).toBe(before);
    expect(readFileSync(f.repo + '/.git/config', 'utf8')).toBe(config);
    expect(f.git(f.repo, 'for-each-ref', 'refs/bench-r3/')).toBe('');
  });
});

it('risk:security a history replay fetches only the base ancestry: a later commit and its tag are not in it, apply files land in one commit before the claim, and the remove list goes in that commit (10.1-ac-5)', async () => {
  const { prepareReplay } = await replayMod();
  await withTmp((t) => {
    const f = replayFixture(t);
    const one = t + '/history';
    const out = prepareReplay(f.repo, { dir: one, ticket: 'T-1', base: f.B, mode: 'history', claim: { version: '9.9.9' } });
    expect(out.mode).toBe('history');
    expect(['upload-pack', 'temp-ref']).toContain((out as unknown as { fetch: string }).fetch);
    // A0, B and the claim commit; no apply commit when there is nothing to apply or remove
    expect(inReplay(one, 'rev-list', '--all', '--count')).toBe('3');
    expect(inReplay(one, 'log', '--format=%s').split('\n')).toEqual(['claim: T-1', 'plan: T-1 round 1, 1 Must', 'root']);
    expect(() => inReplay(one, 'cat-file', '-e', f.D)).toThrow();
    expect(inReplay(one, 'tag')).toBe('');
    expect(existsSync(one + '/later.md')).toBe(false);
    expect(inReplay(one, 'rev-parse', 'HEAD~1')).toBe(f.B);
    expect(inReplay(one, 'remote')).toBe('');
    // apply: a file read at a commit of the real repository, then a remove, in one commit before the claim
    const two = t + '/applied';
    prepareReplay(f.repo, { dir: two, ticket: 'T-1', base: f.B, mode: 'history', remove: ['accord/tickets/T-1/plan-review.md'], apply: [{ path: 'later.md', from: f.D }], claim: { version: '9.9.9' } });
    expect(inReplay(two, 'rev-list', '--all', '--count')).toBe('4');
    expect(inReplay(two, 'log', '--format=%s', '-3').split('\n')).toEqual(['claim: T-1', 'bench r3 apply', 'plan: T-1 round 1, 1 Must']);
    expect(readFileSync(two + '/later.md', 'utf8')).toBe(LATER + '\n');
    expect(existsSync(two + '/accord/tickets/T-1/plan-review.md')).toBe(false);
    expect(inReplay(two, 'show', '--format=', '--name-status', 'HEAD~1').split('\n').sort()).toEqual(['A\tlater.md', 'D\taccord/tickets/T-1/plan-review.md']);
    expect(() => inReplay(two, 'cat-file', '-e', f.D)).toThrow();
    // a base that is not a commit of the real repository, and an apply that names none, are refused with nothing left behind
    expect(() => prepareReplay(f.repo, { dir: t + '/bad1', ticket: 'T-1', base: 'a'.repeat(40), mode: 'history', claim: { version: '9.9.9' } })).toThrow(/not a commit/);
    expect(() => prepareReplay(f.repo, { dir: t + '/bad2', ticket: 'T-1', base: f.B, mode: 'history', apply: [{ path: 'later.md', from: 'b'.repeat(40) }], claim: { version: '9.9.9' } })).toThrow();
    expect(existsSync(t + '/bad1')).toBe(false);
    expect(existsSync(t + '/bad2')).toBe(false);
  });
});

it('risk:security leakCheck returns the known texts found in the tree or in any reachable commit, and nothing after a replay cut before them (10.1-ac-5)', async () => {
  const { prepareReplay, leakCheck } = await replayMod();
  await withTmp((t) => {
    const f = replayFixture(t);
    const claim = { version: '9.9.9' };
    const make = (name: string, base: string, mode: 'snapshot' | 'history', remove?: string[]) => {
      const dir = t + '/' + name;
      prepareReplay(f.repo, { dir, ticket: 'T-1', base, mode, remove, claim });
      return dir;
    };
    const planted = ['accord/tickets/T-1/plan-review.md'];
    // the tree and the history of a replay at B hold the planted text
    expect(leakCheck(make('h-b', f.B, 'history'), [ANSWER, 'absent text nobody wrote'])).toEqual([ANSWER]);
    // removed from the tree, still in the history it keeps
    expect(leakCheck(make('h-rm', f.B, 'history', planted), [ANSWER])).toEqual([ANSWER]);
    // a snapshot with the file removed holds it nowhere
    expect(leakCheck(make('s-rm', f.B, 'snapshot', planted), [ANSWER, LATER])).toEqual([]);
    // a snapshot that kept the file holds it in the tree
    expect(leakCheck(make('s-keep', f.B, 'snapshot'), [ANSWER])).toEqual([ANSWER]);
    // a replay cut before the text was written
    expect(leakCheck(make('h-a0', f.A0, 'history'), [ANSWER, LATER])).toEqual([]);
    // a text spanning two lines is looked for as a whole, in the tree and in the history; the order of the input is kept
    const two = 'Round record: 1\n\n## Round 1';
    expect(leakCheck(make('h-two', f.B, 'history'), [LATER, two, ANSWER])).toEqual([two, ANSWER]);
    expect(leakCheck(make('s-two', f.B, 'snapshot', planted), [two])).toEqual([]);
    // an empty text would match everything: refused
    expect(() => leakCheck(t + '/h-b', [''])).toThrow(/empty/);
  });
});

it('risk:regression setup runs the replay config setup commands and sync runs the named CLI, each in the replay; sync without a CLI is refused before anything is made (10.1-ac-5)', async () => {
  const { prepareReplay } = await replayMod();
  await withTmp((t) => {
    const f = replayFixture(t, 'accord: "0.3.0"\nsetup:\n  - echo ran > setup-ran.txt\n');
    writeFileSync(f.cli, "const fs = require('node:fs');\nif (process.argv[2] === '--version') console.log('9.9.9');\nif (process.argv[2] === 'skills' && process.argv[3] === 'sync') fs.writeFileSync('synced.txt', process.cwd());\n");
    const dir = t + '/ready';
    prepareReplay(f.repo, { dir, ticket: 'T-1', base: f.B, mode: 'history', setup: true, sync: true, cli: f.cli });
    expect(existsSync(dir + '/setup-ran.txt')).toBe(true);
    expect(slash(readFileSync(dir + '/synced.txt', 'utf8'))).toBe(slash(realpathSync(dir)));
    expect(() => prepareReplay(f.repo, { dir: t + '/nocli', ticket: 'T-1', base: f.B, mode: 'history', sync: true, claim: { version: '9.9.9' } })).toThrow(/cli/);
    expect(existsSync(t + '/nocli')).toBe(false);
    // a failing setup command removes the folder this call made
    const bad = replayFixture(t + '-bad', 'accord: "0.3.0"\nsetup:\n  - node -e "process.exit(3)"\n');
    expect(() => prepareReplay(bad.repo, { dir: t + '/failed', ticket: 'T-1', base: bad.B, mode: 'history', setup: true, claim: { version: '9.9.9' } })).toThrow();
    expect(existsSync(t + '/failed')).toBe(false);
    rmSync(t + '-bad', { recursive: true, force: true, maxRetries: 5 });
  });
});
