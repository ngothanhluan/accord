import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
    for (const mode of ['snapshot'] as const) {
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
