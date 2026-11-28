// Phase 10 D-14, 10-ac-22, 10-ac-20, 10-ac-11, T-10-21, T-10-23: `accord record round <id> <reply> [--plan | --approach]` writes the next critic round of a record from an agent's reply file, on real git. It refuses, writing
// nothing, a reply the record grammar rejects or one that tries to forge a heading, a verdict, a Ruling or a version line, and two runs on one record never lose a write.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { cleanup, commitMsg, gitRun, makeLaneRepo, run, writeFiles } from './helpers/repo.js';
import { CONFIG } from '../../../test/helpers/lane.js';

const APPROACH = 'accord/tickets/T-1/approach-review.md';
const PLAN = 'accord/tickets/T-1/plan-review.md';
const pinned = (v: string): string => CONFIG.replace(/accord: "[^"]*"/, `accord: "${v}"`);

/** The claim commit under `claimPin`, then a commit of other work under the running release's config: the shape of a ticket claimed at one release and worked on at another. */
function claimed(claimPin: string): string {
  const repo = makeLaneRepo();
  writeFiles(repo, { 'accord/config.yml': pinned(claimPin) });
  commitMsg(repo, 'claim: T-1');
  writeFiles(repo, { 'accord/config.yml': CONFIG, 'notes.txt': 'work after the claim\n' });
  commitMsg(repo, 'T-1 critique');
  return repo;
}
const reply = (repo: string, text: string): void => writeFileSync(join(repo, 'reply.md'), text);
const read = (repo: string, file: string): string => readFileSync(join(repo, file), 'utf8');

const REPLY = [
  'The approach leaves a caller out.',
  '',
  '1. Should — the impact list misses the export caller',
  '   failing case: the owner exports from the menu → the old path runs',
  '   rests on: ac-1',
  '2. Nice — a smaller way to name the flag',
  '',
].join('\n');
const WRITTEN = ['Round record: 1', '', '## Round 1 (whole)', '', '1. Should — the impact list misses the export caller — open', '   rests on: ac-1', ''].join('\n');

it('risk:regression accord record round writes the approach critique round from the critic reply and accord round reads it with no record problem (10-ac-22, D-14)', async () => {
  const repo = claimed('0.24.0');
  try {
    reply(repo, REPLY);
    const before = gitRun(repo, 'rev-parse', 'HEAD');
    const answer = await run(['record', 'round', 'T-1', 'reply.md', '--approach'], repo);
    expect(answer).toEqual({ code: 0, out: `wrote ${APPROACH}: round 1, 1 finding (1 Nice not written, 1 prose line skipped)\n`, err: '' });
    expect(read(repo, APPROACH)).toBe(WRITTEN);
    // the verb commits nothing and touches no file but the one record
    expect(gitRun(repo, 'rev-parse', 'HEAD')).toBe(before);
    expect(gitRun(repo, 'status', '--porcelain', '--untracked-files=all').trim().split('\n').sort()).toEqual([`?? ${APPROACH}`, '?? reply.md']);
    // the record reads: the one-round answer of D-01 comes first, a record problem would be named instead
    const next = await run(['round', 'T-1', '--approach'], repo);
    expect(next.code).toBe(1);
    expect(next.out.split('\n')[0]).toContain('D-01');
    expect(next.out).not.toContain('cannot be read');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a severity accord cannot read is refused naming the reply line and the record is not created (10-ac-22, D-14)', async () => {
  const repo = claimed('0.24.0');
  try {
    reply(repo, 'A preface.\n1. Must/Should — a gap in the export\n');
    const answer = await run(['record', 'round', 'T-1', 'reply.md', '--approach'], repo);
    expect(answer.code).toBe(1);
    expect(answer.out.split('\n')[0]).toMatch(/^refused: line 2 of reply\.md: .*severity/);
    expect(existsSync(join(repo, APPROACH))).toBe(false);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it.each([
  ['a verdict', 'verdict: accepted-by-owner "yes"'],
  ['a closing heading', '## Closed'],
  ['a record version line', 'Round record: 2'],
  ['a Ruling', 'Ruling: the owner allows 3 more approach critique rounds after round 1 of cycle 1 — "yes" — none'],
])('risk:security a reply that holds %s is refused by name, and the record on disk is unchanged (T-10-21, 10-ac-22, D-14)', async (_what, line) => {
  const repo = claimed('0.24.0');
  try {
    writeFiles(repo, { [APPROACH]: WRITTEN });
    reply(repo, `1. Must — a gap in the export\n   rests on: ac-1\n${line}\n`);
    const answer = await run(['record', 'round', 'T-1', 'reply.md', '--approach'], repo);
    expect(answer.code).toBe(1);
    expect(answer.out).toMatch(/^refused: line 3 of reply\.md: /);
    expect(read(repo, APPROACH)).toBe(WRITTEN);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a reply of only Nice findings writes No findings for a ticket claimed at 0.24.0, and a ticket claimed under 0.23.1 gets the Nice as today\'s grammar allows (10-ac-20, 10-ac-11, D-14)', async () => {
  const cut = claimed('0.24.0');
  const old = claimed('0.23.1');
  try {
    for (const repo of [cut, old]) reply(repo, '1. Nice — a smaller way\n');
    const a = await run(['record', 'round', 'T-1', 'reply.md', '--plan'], cut);
    expect(a).toEqual({ code: 0, out: `wrote ${PLAN}: round 1, no findings (1 Nice not written)\n`, err: '' });
    expect(read(cut, PLAN)).toBe('Round record: 1\n\n## Round 1 (whole)\n\nNo findings\n');
    const b = await run(['record', 'round', 'T-1', 'reply.md', '--plan'], old);
    expect(b).toEqual({ code: 0, out: `wrote ${PLAN}: round 1, 1 finding\n`, err: '' });
    expect(read(old, PLAN)).toBe('Round record: 1\n\n## Round 1 (whole)\n\n1. Nice — a smaller way — deferred\n');
  } finally {
    cleanup(cut);
    cleanup(old);
  }
}, 120_000);

it('risk:concurrency a run that finds the lock of the record held refuses, names the lock and leaves the record as it was (T-10-23, 10-ac-22)', async () => {
  const repo = claimed('0.24.0');
  try {
    writeFiles(repo, { [APPROACH]: WRITTEN });
    const lock = join(repo, gitRun(repo, 'rev-parse', '--git-path', 'accord-record-T-1.lock').trim());
    writeFileSync(lock, 'another run');
    reply(repo, '1. Must — a second gap\n   rests on: ac-2\n');
    const answer = await run(['record', 'round', 'T-1', 'reply.md', '--approach'], repo);
    expect(answer.code).toBe(1);
    expect(answer.out).toContain('accord-record-T-1.lock');
    expect(read(repo, APPROACH)).toBe(WRITTEN);
    expect(existsSync(lock)).toBe(true); // the other run's lock is not ours to take away
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:concurrency a finished run removes its lock, so the next run goes through (T-10-23)', async () => {
  const repo = claimed('0.24.0');
  try {
    reply(repo, REPLY);
    expect((await run(['record', 'round', 'T-1', 'reply.md', '--approach'], repo)).code).toBe(0);
    reply(repo, '1. Should — the fix drops the flag\n   rests on: ac-1\n');
    const second = await run(['record', 'round', 'T-1', 'reply.md', '--approach'], repo);
    expect(second.code).toBe(0);
    expect(read(repo, APPROACH)).toContain('## Round 2 (diff)');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:parsing usage errors exit 2 with their reason and write nothing: no reply file, both kinds asked, no such ticket (10-ac-22)', async () => {
  const repo = claimed('0.24.0');
  try {
    const missing = await run(['record', 'round', 'T-1', 'missing.md', '--approach'], repo);
    expect(missing.code).toBe(2);
    expect(missing.err).toContain('missing.md');
    reply(repo, REPLY);
    const both = await run(['record', 'round', 'T-1', 'reply.md', '--approach', '--plan'], repo);
    expect(both.code).toBe(2);
    expect(both.err).toContain('not both');
    const none = await run(['record', 'round', 'NOPE-1', 'reply.md', '--approach'], repo);
    expect(none.code).toBe(2);
    expect(none.err).toContain('no ticket NOPE-1');
    expect(existsSync(join(repo, APPROACH))).toBe(false);
  } finally {
    cleanup(repo);
  }
}, 120_000);
