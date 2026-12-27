// `accord round <id> --plan` says whether the next plan critic reads the whole plan or only the change, and `accord record round` writes the same word into the round's heading, on real git.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { PLAN_CAP_FROM } from '@accord-dev/accord-core';
import { cleanup, commitAll, commitMsg, makeLaneRepo, run, writeDoneFolder, writeFiles } from './helpers/repo.js';
import { doneTicket, makeClone } from './helpers/worktree.js';
import { CONFIG, pinned } from '../../../test/helpers/lane.js';

const PLAN = 'accord/tickets/T-1/plan-review.md';
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const done of cleanups.splice(0)) done();
});

/** The claim commit under `claimPin`, then other work under `config`: a ticket claimed at one release and worked on at the running one. */
function claimed(claimPin: string, config = CONFIG): string {
  const repo = makeLaneRepo();
  cleanups.push(() => cleanup(repo));
  writeFiles(repo, { 'accord/config.yml': pinned(claimPin) });
  commitMsg(repo, 'claim: T-1');
  writeFiles(repo, { 'accord/config.yml': config, 'notes.txt': 'work after the claim\n' });
  commitMsg(repo, 'T-1 plan');
  return repo;
}

const finding = (severity: string, what: string): string => `1. ${severity} — task 1 drops ${what}\n   rests on: ac-1\n`;
const MUST = finding('Must', 'a header');
const SHOULD = finding('Should', 'a footer');

const asked = (repo: string) => run(['round', 'T-1', '--plan'], repo);
/** Records `reply` as the next round (or into the last one) and commits it; returns the record. */
async function record(repo: string, reply: string, ...flags: string[]): Promise<string> {
  writeFileSync(join(repo, 'reply.md'), reply);
  const out = await run(['record', 'round', 'T-1', 'reply.md', '--plan', ...flags], repo);
  expect(out.code, out.out + out.err).toBe(0);
  commitMsg(repo, 'T-1 plan critique');
  return readFileSync(join(repo, PLAN), 'utf8');
}
const headings = (text: string): string[] => text.split('\n').filter((l) => l.startsWith('## '));
async function mark(repo: string, ...answer: string[]): Promise<void> {
  const out = await run(['record', 'mark', 'T-1', ...answer, '--plan'], repo);
  expect(out.code, out.out + out.err).toBe(0);
  commitMsg(repo, 'T-1 plan critique answer');
}

it('risk:data-loss the round recorded carries the printed kind, --append changes no heading, and a whole round after round 1 reads back with no fault', async () => {
  const repo = claimed(PLAN_CAP_FROM);
  expect(await asked(repo)).toEqual({ code: 0, out: 'Round: 1 of 3\nKind: whole\nCycle: 1\nCritics: plan checker\n', err: '' });
  expect(headings(await record(repo, MUST))).toEqual(['## Round 1 (whole)']);
  expect(headings(await record(repo, SHOULD, '--append'))).toEqual(['## Round 1 (whole)']);

  expect(await asked(repo)).toEqual({ code: 0, out: 'Round: 2 of 3\nKind: whole\nCycle: 1\n', err: '' });
  expect(headings(await record(repo, SHOULD))).toEqual(['## Round 1 (whole)', '## Round 2 (whole)']);

  // Round 2 reports no Must, and the Must of round 1 is still open: the whole plan again, until a critic's `fixed:` closes it.
  expect(await asked(repo)).toEqual({ code: 0, out: 'Round: 3 of 3\nKind: whole\nCycle: 1\n', err: '' });
  await mark(repo, '1.1', 'fixed');
  expect(await asked(repo)).toEqual({ code: 0, out: 'Round: 3 of 3\nKind: diff\nCycle: 1\n', err: '' });

  const gate = await run(['gate', 'plan', 'T-1', '--json'], repo);
  expect((JSON.parse(gate.out).findings as { rule: string }[]).filter((f) => f.rule === 'gate.plan-rounds')).toEqual([]);
  const text = await record(repo, 'No findings\n');
  expect(headings(text)).toEqual(['## Round 1 (whole)', '## Round 2 (whole)', '## Round 3 (diff)']);
  const after = await asked(repo);
  expect(after.out).toContain('the loop has ended');
  expect(after.out).not.toContain('Kind:');

  // The same record under a finished ticket on the default branch: archive lints it and moves the folder.
  const c = makeClone({ tickets: [] });
  cleanups.push(() => c.cleanupAll());
  writeDoneFolder(c.root, 'A-1', (id) => doneTicket(id, 'abc1234'));
  writeFiles(c.root, { 'accord/tickets/A-1/plan-review.md': text });
  commitAll(c.root, 'tickets');
  c.git('push', '-q', 'origin', 'main');
  const archived = await run(['archive', '--dry-run'], c.root);
  expect(archived.code, archived.out + archived.err).toBe(0);
  expect(archived.out).toContain('moved: A-1 (done)');
}, 240_000);

it('risk:regression accord record round alone, with no accord round before it, writes the same kind', async () => {
  const cases = [
    { reply: MUST, second: '## Round 2 (whole)' },
    { reply: SHOULD, second: '## Round 2 (diff)' },
  ];
  for (const { reply, second } of cases) {
    const repo = claimed(PLAN_CAP_FROM);
    await record(repo, reply);
    expect(headings(await record(repo, 'No findings\n'))[1]).toBe(second);
  }
}, 240_000);

it('risk:data-loss print and record read the same answers: a does-not-hold place that exists no longer asks for the whole plan', async () => {
  const repo = claimed('0.24.0', CONFIG + 'strictness:\n  rounds:\n    plan: "5"\n');
  await record(repo, MUST);
  await mark(repo, '1.1', 'does-not-hold', 'src/export.ts:1');
  expect((await asked(repo)).out).toBe('Round: 2 of 5\nKind: whole\nCycle: 1\n');
  expect(headings(await record(repo, 'No findings\n'))[1]).toBe('## Round 2 (whole)');
  expect((await asked(repo)).out).toBe('Round: 3 of 5\nKind: diff\nCycle: 1\n');
  expect(headings(await record(repo, 'No findings\n'))[2]).toBe('## Round 3 (diff)');
}, 240_000);

it('risk:regression a stop and an approach round print no Kind line', async () => {
  const repo = claimed(PLAN_CAP_FROM);
  await record(repo, SHOULD);
  await record(repo, SHOULD);
  const stop = await asked(repo);
  expect(stop.out.startsWith('stop: report to owner\n')).toBe(true);
  expect(stop.out).not.toContain('Kind:');
  expect(await run(['round', 'T-1', '--approach'], repo)).toEqual({ code: 0, out: 'Round: 1 of 2\nCycle: 1\n', err: '' });
}, 240_000);

it('risk:regression a plan record written with (diff) after a Must still reads with no fault, and the next round gets the kind of the rule', async () => {
  const repo = claimed(PLAN_CAP_FROM);
  const before =
    'Round record: 1\n\n## Round 1 (whole)\n\n1. Must — task 1 drops a header — open — rests on: ac-1\n2. Should — task 2 drops a footer — open — rests on: ac-1\n\n' +
    '## Round 2 (diff)\n\n1. Should — task 2 drops a column — open — rests on: ac-1\n';
  writeFiles(repo, { [PLAN]: before });
  commitMsg(repo, 'T-1 plan critique of an earlier release');

  expect(await asked(repo)).toEqual({ code: 0, out: 'Round: 3 of 3\nKind: whole\nCycle: 1\n', err: '' });
  const gate = await run(['gate', 'plan', 'T-1', '--json'], repo);
  expect((JSON.parse(gate.out).findings as { rule: string }[]).filter((f) => f.rule === 'gate.plan-rounds')).toEqual([]);
  const text = await record(repo, 'No findings\n');
  expect(text.startsWith(before)).toBe(true);
  expect(headings(text)).toEqual(['## Round 1 (whole)', '## Round 2 (diff)', '## Round 3 (whole)']);
}, 240_000);

it('risk:regression a second cycle after ## Closed starts at whole', async () => {
  const repo = claimed(PLAN_CAP_FROM);
  await record(repo, MUST);
  await mark(repo, '1.1', 'fixed');
  await record(repo, 'No findings\n');
  const closed = await run(['record', 'close', 'T-1', 'the', 'critique', 'ended', '--plan'], repo);
  expect(closed.code, closed.out + closed.err).toBe(0);
  commitMsg(repo, 'T-1 plan critique closed');

  expect(await asked(repo)).toEqual({ code: 0, out: 'Round: 1 of 3\nKind: whole\nCycle: 2\nCritics: plan checker\n', err: '' });
  expect(headings(await record(repo, SHOULD))).toEqual(['## Round 1 (whole)', '## Round 2 (whole)', '## Closed the critique ended', '## Round 1 (whole)']);
  expect(await asked(repo)).toEqual({ code: 0, out: 'Round: 2 of 3\nKind: diff\nCycle: 2\n', err: '' });
}, 240_000);
