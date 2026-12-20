// `accord pr --update` reads the sentences of a live pull request body that a session wrote. When the template's headings of the live body cannot be placed (a teammate deleted or moved one), every line accord did not write
// is judged, and the evidence line accord wrote when the pull request was opened (`(not recorded)`, or the result of an earlier verify) no longer equals today's fill. These tests make those lines accord's own through the
// template filled before verify and the body file `accord pr` kept. `gh` is intercepted as in pr-update.test.ts; git stays real in tmp sandboxes. The running release is mocked as 0.34.0.
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LANE_BODY, laneTicket } from '../../../test/helpers/lane.js';
import { bodyFile, branch as branchOf, fakePull, headOf, OLD } from './helpers/pr-body.js';
import type { Pull } from './helpers/pr-body.js';
import { cleanup, commitMsg, run, writeFiles } from './helpers/repo.js';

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
const TEMPLATE = ['## Description', '', '## Test plan', '', '## Rollout notes', ''].join('\n');
// the first scenario carries a test tag, the second has neither a tag nor a verification block until verify writes one
const TICKET = laneTicket('T-1', { body: LANE_BODY.replace('@test:export#writes-csv', '@test:cart-coupon').replace('@ac-2 @test:export#escapes-commas', '@ac-2') });
const verification = (result: string): string => ['---', 'ticket: T-1', 'commit: abc1234', 'reviewed_on: 2026-11-20', '---', '', '## @ac-2 commas are escaped', `Result: ${result}`, 'Evidence: ran it', ''].join('\n');
const generatedFile = (repo: string): string => join(repo, '.git', 'accord-pr-T-1.generated.md');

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

/** A lane M ticket on `t/T-1` whose pull request body was written by `accord pr` (with `before` as its verification, none when undefined) and then verified as `after`; the body as the open pull request holds it. */
async function opened(before: string | undefined, after: string): Promise<{ repo: string; created: string }> {
  const repo = branchOf(dirs, { '.github/pull_request_template.md': TEMPLATE, 'accord/tickets/T-1.md': TICKET, ...(before === undefined ? {} : { 'accord/tickets/T-1/verification.md': verification(before) }) });
  const made = await run(['pr', 'T-1'], repo);
  expect(made.code, made.out + made.err).toBe(0);
  const created = readFileSync(bodyFile(repo), 'utf8').replace(/head=[0-9a-f]{40}/, `head=${OLD}`);
  writeFiles(repo, { 'accord/tickets/T-1/verification.md': verification(after) });
  commitMsg(repo, 'docs: verified');
  return { repo, created };
}

it('risk:regression --update on a body written before verify judges none of accord\'s own lines: the creation-time evidence line is no claim, the body is sent and no claims file is asked for', async () => {
  const { repo, created } = await opened(undefined, 'pass');
  expect(created).toContain('(not recorded)');
  rmSync(generatedFile(repo));
  // a teammate deleted the Description heading on GitHub, so the session's sections cannot be placed and the whole body is read
  const live = created.replace('## Description\n', '');
  const head = headOf(repo);
  const fake = pull({ head, bodies: [live] });
  const r = await run(['pr', '--update', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).not.toContain('claims:');
  expect(r.out).toContain(`updated: #7 block at ${head.slice(0, 7)}\n`);
  expect(fake.edits()).toHaveLength(1);
  expect(fake.sent[0]).toContain('(not recorded)');
}, 300_000);

it('risk:regression --update reads the body file accord pr kept as accord\'s own too: an evidence line of an earlier verify that neither today\'s fill nor the creation-look fill holds is no claim', async () => {
  const { repo, created } = await opened('fail', 'pass');
  expect(created).toContain('Result: fail');
  // the Description heading moved to the end: the template's headings are no longer in order
  const live = `${created.replace('## Description\n', '')}\n## Description\n`;
  const head = headOf(repo);
  const fake = pull({ head, bodies: [live] });
  const r = await run(['pr', '--update', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).not.toContain('claims:');
  expect(fake.edits()).toHaveLength(1);

  // without the kept file the same body is judged: that line is a sentence nobody can back
  rmSync(generatedFile(repo));
  const again = pull({ head, bodies: [live] });
  const alone = await run(['pr', '--update', 'T-1'], repo);
  expect(alone.code, alone.out + alone.err).toBe(0);
  expect(alone.out).toContain('claims:');
  expect(readFileSync(join(repo, '.git', 'accord-pr-T-1.claims.md'), 'utf8')).toContain('Result: fail');
  expect(again.edits()).toHaveLength(0);
}, 300_000);

it('risk:regression a second --update of the same body changes nothing and asks the judge about no line either time', async () => {
  const { repo, created } = await opened(undefined, 'pass');
  const live = created.replace('## Description\n', '');
  const head = headOf(repo);
  const first = pull({ head, bodies: [live] });
  const one = await run(['pr', '--update', 'T-1'], repo);
  expect(one.code, one.out + one.err).toBe(0);
  expect(one.out).not.toContain('claims:');
  expect(first.sent).toHaveLength(1);

  const second = pull({ head, bodies: [first.sent[0]] });
  const two = await run(['pr', '--update', 'T-1'], repo);
  expect(two.code, two.out + two.err).toBe(0);
  expect(two.out).not.toContain('claims:');
  expect(two.out).toContain(`updated: #7 block at ${head.slice(0, 7)} (already)\n`);
  expect(second.edits()).toHaveLength(0);
}, 300_000);

it('risk:regression the kept body file removed between two runs is no error: the creation-look fill still applies', async () => {
  const { repo, created } = await opened(undefined, 'pass');
  const live = created.replace('## Description\n', '');
  const head = headOf(repo);
  const first = pull({ head, bodies: [live] });
  expect((await run(['pr', '--update', 'T-1'], repo)).code).toBe(0);
  expect(first.sent).toHaveLength(1);

  rmSync(generatedFile(repo));
  const second = pull({ head, bodies: [first.sent[0]] });
  const r = await run(['pr', '--update', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.err).toBe('');
  expect(r.out).not.toContain('claims:');
  expect(r.out).toContain('(already)');
  expect(second.edits()).toHaveLength(0);
}, 300_000);
