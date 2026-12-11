// GitHub #523 (item 3): `accord pr wait` makes accord's marked block of the pull request body current when it sees a head newer than the block's, only when this checkout is at that head, once per head, and never
// outside the block. `gh` is intercepted as in pr-wait-closing.test.ts (a recorded argv array, never a spawn); git stays real in tmp sandboxes. The running release is mocked as 0.34.0, the cut-off of the block.
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { branch as branchOf, fakePull, headOf, liveBody, OLD, recordCheck } from './helpers/pr-body.js';
import { noTemplate } from './helpers/pr-body.js';
import type { Pull } from './helpers/pr-body.js';
import { cleanup, gitRun, commitMsg, run, writeFiles } from './helpers/repo.js';
import { CONFIG, pinned } from '../../../test/helpers/lane.js';
import { claimedRepo, codeCommit, SLICES } from './helpers/review-budget.js';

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
beforeEach(() => {
  gh.calls.length = 0;
  gh.answer = () => '';
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const MERGED = { state: 'MERGED', mergedAt: '2026-11-25T14:40:16Z' };
const lastLine = (out: string): string => out.trimEnd().split('\n').at(-1) ?? '';
const lines = (out: string, start: string): string[] => out.split('\n').filter((l) => l.startsWith(start));

function fakeClock(): void {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.spyOn(Atomics, 'wait').mockImplementation((_a, _i, _v, ms) => {
    vi.setSystemTime(Date.now() + Number(ms));
    return 'timed-out';
  });
}

/** Install a fake `gh` for the pull requests and give back what it saw. */
function pulls(p: Pull | Pull[]): ReturnType<typeof fakePull> {
  const fake = fakePull(p);
  gh.answer = fake.answer;
  return fake;
}

it('risk:regression a newer head at this checkout regenerates only the block once, prints the progress line and leaves the final line of the wait unchanged', async () => {
  fakeClock();
  const repo = branch();
  const live = await liveBody(repo);
  const head = headOf(repo);
  const fake = pulls({ head, bodies: [live], views: [{}, {}, MERGED] });
  const r = await run(['pr', 'wait', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(fake.edits()).toHaveLength(1);
  expect(fake.sent).toEqual([live.replace(OLD, head)]);
  expect(lines(r.out, 'pr-wait: body block')).toEqual([`pr-wait: body block regenerated at ${head.slice(0, 12)}; the prose was last checked at never: run accord pr --update T-1 to check it again`]);
  expect(lastLine(r.out)).toBe('pr-wait: merged #7');
}, 240_000);

it('risk:regression the progress line names the head the prose was last checked at', async () => {
  fakeClock();
  const repo = branch();
  const live = await liveBody(repo);
  const head = headOf(repo);
  recordCheck(repo, live, 'c'.repeat(40));
  pulls({ head, bodies: [live], views: [{}, MERGED] });
  const r = await run(['pr', 'wait', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(lines(r.out, 'pr-wait: body block')).toEqual([`pr-wait: body block regenerated at ${head.slice(0, 12)}; the prose was last checked at ${'c'.repeat(12)}: run accord pr --update T-1 to check it again`]);
}, 240_000);

it('risk:regression with no pull request template the body holds no prose of the session, so the progress line says the block was regenerated and nothing of prose', async () => {
  fakeClock();
  const repo = noTemplate(dirs);
  const live = await liveBody(repo);
  const head = headOf(repo);
  const fake = pulls({ head, bodies: [live], views: [{}, MERGED] });
  const r = await run(['pr', 'wait', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(fake.edits()).toHaveLength(1);
  expect(lines(r.out, 'pr-wait: body block')).toEqual([`pr-wait: body block regenerated at ${head.slice(0, 12)}`]);
}, 240_000);

it('risk:regression a pr.template that git no longer tracks at this head does not stop the block from being regenerated: the line asks for accord pr --update, since the prose cannot be read', async () => {
  fakeClock();
  const old = '.github/pull_request_template.md';
  const repo = branchOf(dirs, { 'accord/config.yml': `${CONFIG}pr:\n  template: ${old}\n` });
  const live = await liveBody(repo);
  gitRun(repo, 'rm', '-q', old);
  writeFiles(repo, { 'docs/pull_request_template.md': '## Description\n\n## Rollout notes\n', 'accord/tickets/T-1/ledger.md': `# Ledger\n\n## Rulings\n- Ruling: \`${old}\` moved — the sandbox moves its template — none, a test fixture\n- Ruling: \`docs/pull_request_template.md\` moved — the sandbox moves its template — none, a test fixture\n` });
  commitMsg(repo, 'chore: move the pull request template');
  const head = headOf(repo);
  const fake = pulls({ head, bodies: [live], views: [{}, MERGED] });
  const r = await run(['pr', 'wait', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(fake.edits()).toHaveLength(1);
  expect(lines(r.out, 'pr-wait: body block')).toEqual([`pr-wait: body block regenerated at ${head.slice(0, 12)}; the prose was last checked at never: run accord pr --update T-1 to check it again`]);
}, 240_000);

it('risk:data-loss a pull request at another head than this checkout is not regenerated: the line is said once for that head and no edit is made', async () => {
  fakeClock();
  const repo = branch();
  const live = await liveBody(repo);
  const head = headOf(repo);
  const fake = pulls({ head: 'b'.repeat(40), bodies: [live], views: [{}, {}, {}, MERGED] });
  const r = await run(['pr', 'wait', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(lines(r.out, 'pr-wait: body block')).toEqual([`pr-wait: body block not regenerated: this checkout is at ${head.slice(0, 12)}, the pull request at ${'b'.repeat(12)}`]);
  expect(fake.edits()).toHaveLength(0);
  expect(lastLine(r.out)).toBe('pr-wait: merged #7');
}, 240_000);

it('risk:data-loss a body whose markers are doubled or missing is not touched: one reason line and no edit', async () => {
  fakeClock();
  const repo = branch();
  const live = await liveBody(repo);
  const head = headOf(repo);
  const doubled = live.replace('## Rollout notes', `<!-- accord:begin head=${OLD} -->\n## Rollout notes`);
  const first = pulls({ head, bodies: [doubled], views: [{}, MERGED] });
  const a = await run(['pr', 'wait', 'T-1'], repo);
  expect(lines(a.out, 'pr-wait: body block')).toEqual(['pr-wait: body block not regenerated: the body holds more than one accord begin line']);
  expect(first.edits()).toHaveLength(0);

  const bare = live.slice(live.indexOf('<!-- accord:end -->') + '<!-- accord:end -->'.length);
  const second = pulls({ head, bodies: [bare], views: [{}, MERGED] });
  const b = await run(['pr', 'wait', 'T-1'], repo);
  expect(lines(b.out, 'pr-wait: body block')).toEqual(['pr-wait: body block not regenerated: the body holds no accord block']);
  expect(second.edits()).toHaveLength(0);
}, 300_000);

it('risk:fail-open a block with an Outside the criteria section is not replaced by one without it when the changed files cannot be read: one reason line and no edit', async () => {
  fakeClock();
  const repo = branch();
  writeFiles(repo, {
    'src/shared.ts': 'export type T = 1;\n',
    'accord/tickets/T-1/ledger.md': ['# Ledger', '', '## Rulings', '- Ruling: `src/shared.ts` holds the shared type — the plan did not foresee it — a second copy', ''].join('\n'),
  });
  commitMsg(repo, 'feat: the shared type');
  const live = await liveBody(repo);
  expect(live).toContain('Outside the criteria');
  const head = headOf(repo);
  gitRun(repo, 'update-ref', '-d', 'refs/remotes/origin/main');
  const fake = pulls({ head, bodies: [live], views: [{}, MERGED] });
  const r = await run(['pr', 'wait', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(lines(r.out, 'pr-wait: body block')).toHaveLength(1);
  expect(lines(r.out, 'pr-wait: body block')[0]).toContain('not regenerated: the files this pull request changes could not be read');
  expect(fake.edits()).toHaveLength(0);
}, 240_000);

it('risk:regression a ticket claimed before the block gets no body line and no edit from the wait', async () => {
  fakeClock();
  const repo = claimedRepo('0.33.1', {}, '');
  dirs.push(repo);
  const head = headOf(repo);
  const fake = pulls({ head, bodies: ['A person wrote this body.\n'], views: [{}, MERGED] });
  const r = await run(['pr', 'wait', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(lines(r.out, 'pr-wait: body block')).toEqual([]);
  expect(fake.edits()).toHaveLength(0);
  expect(lastLine(r.out)).toBe('pr-wait: merged #7');
}, 240_000);

const RULINGS = ['# Ledger', '', '## Rulings', '- Ruling: `src/two.ts` holds slice two — the plan did not foresee it — a second copy', ''].join('\n');
const DEFAULT = 'refs/remotes/origin/main';
const END = '<!-- accord:end -->';

/** Two slices of T-1: slice 1 on `t/T-1`, `slice/T-1/2` cut at its tip; the checkout is left on slice 2; the default branch `origin/main` is the base commit. */
function stacked(): string {
  const repo = claimedRepo('0.34.0', {}, SLICES);
  dirs.push(repo);
  gitRun(repo, 'update-ref', DEFAULT, gitRun(repo, 'rev-parse', 'main').trim());
  codeCommit(repo, 'one');
  gitRun(repo, 'switch', '-q', '-c', 'slice/T-1/2');
  writeFiles(repo, { 'src/two.ts': 'export const two = 2;\n', 'accord/tickets/T-1/ledger.md': RULINGS });
  commitMsg(repo, 'feat: slice two');
  return repo;
}

it('risk:regression a slice pull request on the default branch while slice 1 is not merged holds no Slice n of m block once regenerated, and keeps it once slice 1 is merged', async () => {
  fakeClock();
  const repo = stacked();
  const made = await run(['pr', 'T-1', '--slice', '2'], repo);
  expect(made.code, made.out + made.err).toBe(0);
  const live = readFileSync(`${repo}/.git/accord-pr-T-1.md`, 'utf8').replace(/head=[0-9a-f]{40}/, `head=${OLD}`) + '\nA reviewer wrote this.\n';
  expect(live).toContain('Slice 2 of 2');
  const head = headOf(repo);
  const tip1 = gitRun(repo, 'rev-parse', 't/T-1').trim();
  const stack = (merged: boolean): Pull[] => [
    { number: 11, branch: 't/T-1', head: tip1, bodies: [`<!-- accord:begin head=${tip1} -->\nslice one\n${END}\n`], views: merged ? [MERGED] : [{}, MERGED] },
    { number: 12, branch: 'slice/T-1/2', head, base: 'main', bodies: [live], views: [{}, MERGED] },
  ];

  const open = pulls(stack(false));
  const a = await run(['pr', 'wait', 'T-1'], repo);
  expect(a.code, a.out + a.err).toBe(0);
  expect(open.sent).toHaveLength(1);
  expect(open.sent[0]).not.toContain('Slice 2 of 2');
  expect(open.sent[0].slice(open.sent[0].indexOf(END))).toBe(live.slice(live.indexOf(END)));
  expect(open.sent[0]).toContain(`head=${head}`);
  expect(lines(a.out, "pr-wait: body block"), a.out).toHaveLength(1);

  gitRun(repo, 'update-ref', DEFAULT, tip1);
  const merged = pulls(stack(true));
  const b = await run(['pr', 'wait', 'T-1'], repo);
  expect(b.code, b.out + b.err).toBe(0);
  expect(merged.sent).toHaveLength(1);
  expect(merged.sent[0]).toContain('Slice 2 of 2');
}, 240_000);

/** True for the `gh pr view` that asks for the whole pull request (the poll), not for its body alone. */
const isPoll = (args: string[]): boolean => args[0] === 'pr' && args[1] === 'view' && !String(args[args.indexOf('--json') + 1]).startsWith('body');

it('risk:regression a checkout that catches up with the pull request after the heads differed is regenerated at a later poll, and the difference is said once', async () => {
  fakeClock();
  const repo = branch();
  const live = await liveBody(repo);
  const first = headOf(repo);
  gitRun(repo, 'switch', '-q', '-c', 'ahead');
  commitMsg(repo, 'feat: more', undefined, true);
  const ahead = headOf(repo);
  gitRun(repo, 'switch', '-q', 't/T-1');
  const fake = pulls({ head: ahead, bodies: [live], views: [{}, {}, MERGED] });
  const answer = gh.answer;
  let looks = 0;
  gh.answer = (args) => {
    // the person pulls the pull request's head into this checkout between the first poll and the second
    if (isPoll(args) && (looks += 1) === 2) gitRun(repo, 'merge', '-q', '--ff-only', 'ahead');
    return answer(args);
  };
  const r = await run(['pr', 'wait', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(lines(r.out, 'pr-wait: body block')).toEqual([
    `pr-wait: body block not regenerated: this checkout is at ${first.slice(0, 12)}, the pull request at ${ahead.slice(0, 12)}`,
    `pr-wait: body block regenerated at ${ahead.slice(0, 12)}; the prose was last checked at never: run accord pr --update T-1 to check it again`,
  ]);
  expect(fake.sent).toEqual([live.replace(OLD, ahead)]);
}, 240_000);

it('risk:regression the block made after the head moved during the wait is made from the ledger at that head, not from the one read when the wait started', async () => {
  fakeClock();
  const repo = branch();
  const ruling = (text: string): string => ['# Ledger', '', '## Rulings', `- Ruling: \`src/shared.ts\` holds the shared type — the plan did not foresee it — ${text}`, ''].join('\n');
  writeFiles(repo, { 'src/shared.ts': 'export type T = 1;\n', 'accord/tickets/T-1/ledger.md': ruling('a second copy') });
  commitMsg(repo, 'feat: the shared type');
  const live = await liveBody(repo);
  expect(live).toContain('a second copy');
  const fake = pulls({ head: 'b'.repeat(40), bodies: [live], views: [{}, MERGED] });
  const answer = gh.answer;
  let moved: string | undefined;
  gh.answer = (args) => {
    const out = answer(args);
    if (!isPoll(args) || typeof out !== 'string') return out;
    if (moved === undefined) {
      // the agent rewrites the Ruling and pushes a new head while the wait runs: the snapshot of the wait is older than this head
      writeFiles(repo, { 'accord/tickets/T-1/ledger.md': ruling('settled now as one shared copy') });
      commitMsg(repo, 'docs: the ruling is settled');
      moved = headOf(repo);
    }
    return JSON.stringify({ ...(JSON.parse(out) as object), headRefOid: moved });
  };
  const r = await run(['pr', 'wait', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(fake.sent).toHaveLength(1);
  expect(fake.sent[0]).toContain('settled now as one shared copy');
  expect(fake.sent[0]).not.toContain('a second copy');
  expect(fake.sent[0]).toContain(`head=${moved}`);
}, 240_000);

it('risk:fail-open a block is not made from an accord folder with uncommitted changes: it is said once, nothing is sent, and the block is made at a later poll once the folder is clean', async () => {
  fakeClock();
  const repo = branch();
  const live = await liveBody(repo);
  const head = headOf(repo);
  // a Ruling or an edit that no commit holds is not what the head being stamped says
  writeFiles(repo, { 'accord/notes.md': 'an uncommitted note\n' });
  const fake = pulls({ head, bodies: [live], views: [{}, {}, {}, MERGED] });
  const answer = gh.answer;
  let looks = 0;
  gh.answer = (args) => {
    if (isPoll(args) && (looks += 1) === 3) rmSync(join(repo, 'accord', 'notes.md'));
    return answer(args);
  };
  const r = await run(['pr', 'wait', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(lines(r.out, 'pr-wait: body block')).toEqual([
    `pr-wait: body block not regenerated: accord/ has uncommitted changes, so a block made now would not be the one of ${head.slice(0, 12)}`,
    `pr-wait: body block regenerated at ${head.slice(0, 12)}; the prose was last checked at never: run accord pr --update T-1 to check it again`,
  ]);
  expect(fake.sent).toEqual([live.replace(OLD, head)]);
}, 240_000);

/** The Ruling that names the config file, so a change of it is a ruled change and only the pin and the config themselves can stop the block. */
const CONFIG_RULING = ['# Ledger', '', '## Rulings', '- Ruling: `accord/config.yml` is merged from the default branch — the plan did not foresee it — nothing else', ''].join('\n');

it('risk:fail-open a block is not made under a pin or a config this build does not match: the head that moved the pin is said once and nothing is sent', async () => {
  fakeClock();
  const repo = branch();
  const live = await liveBody(repo);
  const fake = pulls({ head: 'b'.repeat(40), bodies: [live], views: [{}, {}, MERGED] });
  const answer = gh.answer;
  let moved: string | undefined;
  gh.answer = (args) => {
    const out = answer(args);
    if (!isPoll(args) || typeof out !== 'string') return out;
    if (moved === undefined) {
      // the branch merges the default branch, which pins a newer accord, and is pushed from this checkout while the wait runs
      writeFiles(repo, { 'accord/config.yml': pinned('9.9.9'), 'accord/tickets/T-1/ledger.md': CONFIG_RULING });
      commitMsg(repo, 'merge: the default branch');
      moved = headOf(repo);
    }
    return JSON.stringify({ ...(JSON.parse(out) as object), headRefOid: moved });
  };
  const r = await run(['pr', 'wait', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  const said = lines(r.out, 'pr-wait: body block');
  expect(said, r.out).toHaveLength(1);
  expect(said[0]).toContain('not regenerated: config.yml pins accord 9.9.9');
  expect(fake.edits()).toHaveLength(0);
}, 240_000);

it('risk:fail-open a block is not made from a config this build cannot read: there is no pin to compare, so the head is said once and nothing is sent', async () => {
  fakeClock();
  const repo = branch();
  const live = await liveBody(repo);
  const broken = pulls({ head: 'b'.repeat(40), bodies: [live], views: [{}, {}, MERGED] });
  const again = gh.answer;
  let second: string | undefined;
  gh.answer = (args) => {
    const out = again(args);
    if (!isPoll(args) || typeof out !== 'string') return out;
    if (second === undefined) {
      writeFiles(repo, { 'accord/config.yml': 'accord: [\n', 'accord/tickets/T-1/ledger.md': CONFIG_RULING });
      commitMsg(repo, 'feat: a config this build cannot read');
      second = headOf(repo);
    }
    return JSON.stringify({ ...(JSON.parse(out) as object), headRefOid: second });
  };
  const b = await run(['pr', 'wait', 'T-1'], repo);
  expect(b.code, b.out + b.err).toBe(0);
  expect(lines(b.out, 'pr-wait: body block')).toHaveLength(1);
  expect(lines(b.out, 'pr-wait: body block')[0]).toContain('not regenerated: accord/config.yml cannot be read');
  expect(broken.edits()).toHaveLength(0);
}, 240_000);
