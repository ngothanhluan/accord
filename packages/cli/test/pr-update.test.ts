// GitHub #523 (item 3): `accord pr --update <id>` reads the open pull request with `gh`, rebuilds accord's marked block and replaces only that span, keeping every other byte of the body, and sends it with
// `gh pr edit --body-file` after reading the body again just before sending. `gh` is intercepted as in pr-wait-closing.test.ts (a recorded argv array, never a spawn); git stays real in tmp sandboxes. The running release
// is mocked as 0.34.0, the cut-off of the block and of the claim check.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { branch as branchOf, fakePull, headOf, liveBody, OLD, recordCheck } from './helpers/pr-body.js';
import type { Pull } from './helpers/pr-body.js';
import { cleanup, run } from './helpers/repo.js';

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
  expect(existsSync(join(repo, '.git', 'accord-body-7-was.md'))).toBe(false);
}, 240_000);

