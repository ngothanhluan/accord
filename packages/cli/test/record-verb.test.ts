// Phase 10 D-14, 10-ac-22, 10-ac-20, 10-ac-11, T-10-21, T-10-23: `accord record round <id> <reply> [--plan | --approach]` writes the next critic round of a record from an agent's reply file, on real git. It refuses, writing
// nothing, a reply the record grammar rejects or one that tries to forge a heading, a verdict, a Ruling or a version line, and two runs on one record never lose a write.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, makeLaneRepo, run, writeFiles } from './helpers/repo.js';
import { claimedRepo, codeCommit } from './helpers/review-budget.js';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';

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
    // the record reads: the one-round answer comes first, a record problem would be named instead
    const next = await run(['round', 'T-1', '--approach'], repo);
    expect(next.code).toBe(1);
    expect(next.out.split('\n')[0]).toContain('the one approach critique round (more rounds only from strictness.rounds.approach');
    expect(next.out).not.toContain('(D-');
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

// ---- plan and review rounds: Task 2 of plan 10-09 ----

const REVIEW = 'accord/tickets/T-1/review.md';
const DB = '---\npaths: [src/db/]\non_finding: block\n---\n\n- Every query uses parameters.\n';
const head12 = (repo: string): string => gitRun(repo, 'rev-parse', 'HEAD').trim().slice(0, 12);
/** A ticket claimed under `pin` with one code commit after the plan's baseline: the package of round 1. */
function reviewing(pin: string, extra: Record<string, string> = {}): string {
  const repo = claimedRepo(pin, extra);
  // Git for Windows sets core.autocrlf=true system-wide, so a branch switch would check the record out as CRLF, which the writer keeps; these tests read LF.
  gitRun(repo, 'config', 'core.autocrlf', 'false');
  codeCommit(repo, 'one');
  return repo;
}
const REVIEWER = [
  '1. Must — intent — the export drops the header — src/a.ts:1',
  '   violates: "Owners can export their report as CSV."',
  '   failing case: export of an empty report → no header row',
  '   rests on: ac-1',
  '2. Should — quality — the helper duplicates one — src/a.ts:1',
  '   rests on: ac-2',
  '3. Nice — quality — rename x — src/a.ts:1',
  '',
].join('\n');
const roundOne = (repo: string, ...lines: string[]): string => ['Round record: 2', '', `## Round 1 head ${head12(repo)}`, '', ...lines, ''].join('\n');

it('risk:regression a reviewer reply becomes round 1 of review.md: the head of this checkout, the lens on each finding, the Security line from the round\'s package, no Nice (10-ac-22, 999.60, D-14)', async () => {
  const repo = reviewing('0.24.0');
  try {
    reply(repo, REVIEWER);
    const before = gitRun(repo, 'rev-parse', 'HEAD');
    const answer = await run(['record', 'round', 'T-1', 'reply.md', '--lens', 'both'], repo);
    expect(answer).toEqual({ code: 0, out: `wrote ${REVIEW}: round 1, 2 findings (1 Nice not written)\n`, err: '' });
    expect(read(repo, REVIEW)).toBe(
      roundOne(
        repo,
        'Must 1: the export drops the header — src/a.ts:1 — open — rests on: ac-1 — lens: both',
        'Should 2: the helper duplicates one — src/a.ts:1 — open — rests on: ac-2 — lens: both',
        'Security: no pattern matched',
      ),
    );
    expect(gitRun(repo, 'rev-parse', 'HEAD')).toBe(before);
    // accord round reads the record: what it asks next is the judge's verdict on each new finding (D-11), no problem of the record's lines
    const next = await run(['round', 'T-1'], repo);
    expect(next.out).toContain('1.1 needs a verdict');
    expect(next.out).not.toMatch(/version 2 record reads|is not a heading|cannot be read|is not read/);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression --lens security --append adds the security reviewer\'s findings after the first reply\'s and replaces the no-trigger line, and a team lens --append adds its Lens line (10-ac-22, 999.60, D-14)', async () => {
  const repo = reviewing('0.24.0', { 'accord/lenses/db.md': DB });
  try {
    reply(repo, REVIEWER);
    expect((await run(['record', 'round', 'T-1', 'reply.md', '--lens', 'both'], repo)).code).toBe(0);
    reply(repo, '1. Must — security — the token reaches the log — src/a.ts:1\n   risk: security\n');
    const sec = await run(['record', 'round', 'T-1', 'reply.md', '--lens', 'security', '--append'], repo);
    expect(sec).toEqual({ code: 0, out: `wrote ${REVIEW}: added to round 1, 1 finding\n`, err: '' });
    expect(read(repo, REVIEW)).toBe(
      roundOne(
        repo,
        'Must 1: the export drops the header — src/a.ts:1 — open — rests on: ac-1 — lens: both',
        'Should 2: the helper duplicates one — src/a.ts:1 — open — rests on: ac-2 — lens: both',
        'Must 3: the token reaches the log — src/a.ts:1 — open — risk: security — lens: security',
        'Security: lens security ran',
      ),
    );
    reply(repo, '1. Should — db — a query is built from a string — src/a.ts:1\n   rests on: ac-1\n');
    const team = await run(['record', 'round', 'T-1', 'reply.md', '--lens', 'db', '--append'], repo);
    expect(team.code).toBe(0);
    expect(read(repo, REVIEW)).toContain('Should 4: a query is built from a string — src/a.ts:1 — open — rests on: ac-1 — kind: lens:db — lens: db\n');
    expect(read(repo, REVIEW).trimEnd().endsWith('Lens: db ran')).toBe(true);
    // a lens with no file at the default branch is a usage error and writes nothing
    const before = read(repo, REVIEW);
    expect((await run(['record', 'round', 'T-1', 'reply.md', '--lens', 'perf', '--append'], repo)).code).toBe(2);
    expect(read(repo, REVIEW)).toBe(before);
  } finally {
    cleanup(repo);
  }
}, 180_000);

it('risk:regression a round whose package has a security trigger gets no Security line from the verb and is told what to run; the security reply then joins it (10-ac-22, D-14)', async () => {
  const repo = claimedRepo('0.24.0');
  try {
    writeFiles(repo, { '.github/workflows/ci.yml': 'name: ci\n' });
    commitMsg(repo, 'code ci');
    reply(repo, '1. Should — intent — a gap in the export — src/a.ts:1\n   rests on: ac-1\n');
    const answer = await run(['record', 'round', 'T-1', 'reply.md'], repo);
    expect(answer.code).toBe(0);
    expect(answer.out).toContain(`wrote ${REVIEW}: round 1, 1 finding`);
    expect(answer.out).toContain('note: the round\'s package had security triggers');
    expect(answer.out).toContain('accord record round T-1 <reply> --lens security --append');
    expect(read(repo, REVIEW)).not.toContain('Security:');
    reply(repo, 'No findings\n');
    expect((await run(['record', 'round', 'T-1', 'reply.md', '--lens', 'security', '--append'], repo)).code).toBe(0);
    expect(read(repo, REVIEW)).toContain('Security: lens security ran');
  } finally {
    cleanup(repo);
  }
}, 180_000);

it('risk:regression --final writes (final review) on the heading, --head names another commit after git verifies it, and an unknown head is a usage error (10-ac-22, D-14)', async () => {
  const repo = reviewing('0.24.0');
  try {
    reply(repo, REVIEWER);
    const first = gitRun(repo, 'rev-parse', 'HEAD').trim();
    codeCommit(repo, 'two');
    const bad = await run(['record', 'round', 'T-1', 'reply.md', '--head', 'deadbeef12345678'], repo);
    expect(bad.code).toBe(2);
    expect(existsSync(join(repo, REVIEW))).toBe(false);
    const done = await run(['record', 'round', 'T-1', 'reply.md', '--final', '--head', first], repo);
    expect(done.code).toBe(0);
    expect(read(repo, REVIEW)).toContain(`## Round 1 head ${first.slice(0, 12)} (final review)\n`);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression after a merge whose conflict resolution added code no round reviewed, the next round is headed (added code round 1), as accord round says (10-ac-22, D-14)', async () => {
  const repo = reviewing('0.24.0');
  try {
    reply(repo, 'No findings\n');
    expect((await run(['record', 'round', 'T-1', 'reply.md', '--lens', 'both'], repo)).code).toBe(0);
    commitMsg(repo, 'T-1 review round 1');
    gitRun(repo, 'switch', '-q', 'main');
    writeFiles(repo, { 'src/a.ts': 'export const a = "main";\n' });
    commitMsg(repo, 'main changes the same line');
    gitRun(repo, 'switch', '-q', 't/T-1');
    expect(() => gitRun(repo, 'merge', '--no-ff', '--no-commit', 'main')).toThrow(); // the conflict is the merge's own change
    writeFiles(repo, { 'src/a.ts': 'export const a = "resolved";\n' });
    commitMsg(repo, 'merge main');
    expect((await run(['round', 'T-1'], repo)).out).toContain('Added code:');
    const answer = await run(['record', 'round', 'T-1', 'reply.md', '--lens', 'both'], repo);
    expect(answer.code).toBe(0);
    expect(read(repo, REVIEW)).toContain(`## Round 2 head ${head12(repo)} (added code round 1)\n`);
    // a final review is headed as one, whatever code was added
    reply(repo, 'No findings\n');
    const final = await run(['record', 'round', 'T-1', 'reply.md', '--final'], repo);
    expect(final.code).toBe(0);
    expect(read(repo, REVIEW)).toContain(`## Round 3 head ${head12(repo)} (final review)\n`);
  } finally {
    cleanup(repo);
  }
}, 180_000);

it('risk:regression a ticket claimed under 0.23.1 gets no lens mark from --lens, the Nice as its grammar allows, and its Security line (10-ac-11, 10-ac-22, D-14)', async () => {
  const repo = reviewing('0.23.1');
  try {
    reply(repo, REVIEWER);
    const answer = await run(['record', 'round', 'T-1', 'reply.md', '--lens', 'both'], repo);
    expect(answer).toEqual({ code: 0, out: `wrote ${REVIEW}: round 1, 3 findings\n`, err: '' });
    expect(read(repo, REVIEW)).toBe(
      roundOne(
        repo,
        'Must 1: the export drops the header — src/a.ts:1 — open — rests on: ac-1',
        'Should 2: the helper duplicates one — src/a.ts:1 — open — rests on: ac-2',
        'Nice 3: rename x — src/a.ts:1 — deferred',
        'Security: no pattern matched',
      ),
    );
    expect(read(repo, REVIEW)).not.toContain('lens:');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a plan-checker reply becomes plan-review.md round 1 and the security critic\'s reply recorded with --append joins the same round (10-ac-22, D-14)', async () => {
  const repo = claimed('0.24.0');
  try {
    reply(repo, '1. Should — task 1 drops a header\n   rests on: ac-1\n');
    expect((await run(['record', 'round', 'T-1', 'reply.md', '--plan'], repo)).code).toBe(0);
    reply(repo, '1. Must — the export overwrites the old file\n   rests on: risk: data-loss\n');
    const joined = await run(['record', 'round', 'T-1', 'reply.md', '--plan', '--append'], repo);
    expect(joined).toEqual({ code: 0, out: `wrote ${PLAN}: added to round 1, 1 finding\n`, err: '' });
    expect(read(repo, PLAN)).toBe(
      ['Round record: 1', '', '## Round 1 (whole)', '', '1. Should — task 1 drops a header — open', '   rests on: ac-1', '2. Must — the export overwrites the old file — open', '   rests on: risk: data-loss', ''].join('\n'),
    );
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:parsing review-only flags with a critique kind, and --head or --final with --append, are usage errors that write nothing (10-ac-22)', async () => {
  const repo = reviewing('0.24.0');
  try {
    reply(repo, REVIEWER);
    for (const flags of [['--approach', '--final'], ['--plan', '--lens', 'both'], ['--approach', '--head', 'abcdef1']]) {
      const answer = await run(['record', 'round', 'T-1', 'reply.md', ...flags], repo);
      expect(answer.code, flags.join(' ')).toBe(2);
      expect(answer.err, flags.join(' ')).toContain('apply to a review round');
    }
    const start = await run(['record', 'round', 'T-1', 'reply.md', '--append', '--final'], repo);
    expect(start.code).toBe(2);
    expect(start.err).toContain('start a round');
    expect(existsSync(join(repo, REVIEW))).toBe(false);
    expect(existsSync(join(repo, APPROACH))).toBe(false);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression the note of record round names the missing default branch with the plan stage off, and the plan baseline with it on', async () => {
  const off = 'the plan stage is off, and no default branch: none of origin/HEAD, origin/main, origin/master, main or master resolves';
  for (const [stages, reason] of [['strictness:\n  stages:\n    M:\n      plan: "off"\n', off], ['', 'the plan records no baseline']] as const) {
    const repo = makeEmptyRepo();
    try {
      writeFiles(repo, { 'accord/config.yml': CONFIG + stages, 'accord/tickets/T-1.md': laneTicket('T-1'), 'src/a.ts': 'export const a = 0;\n' });
      commitMsg(repo, 'base');
      gitRun(repo, 'branch', '-M', 'trunk');
      gitRun(repo, 'switch', '-q', '-c', 't/T-1');
      commitMsg(repo, 'claim: T-1', undefined, true);
      writeFiles(repo, { 'src/a.ts': 'export const a = 1;\n' });
      commitMsg(repo, 'code');
      reply(repo, 'No findings\n');
      const answer = await run(['record', 'round', 'T-1', 'reply.md'], repo);
      expect(answer.code, answer.err).toBe(0);
      expect(answer.out).toContain(`note: the security triggers of this round could not be read (review round 1 has no base: ${reason}); no Security: line was written`);
    } finally {
      cleanup(repo);
    }
  }
}, 180_000);

// From 0.40.0 a final review whose change since the previous round matches a security pattern needs a security review: the verb reads that change and agrees with `accord gate done`.
const SPAWN = { 'src/run.ts': "spawnSync('git', ['status']);\n" };
const securityFindings = async (repo: string): Promise<string[]> =>
  (JSON.parse((await run(['gate', 'done', 'T-1', '--json'], repo)).out).findings as { rule: string; reason: string }[]).filter((f) => f.rule === 'gate.security-unreviewed').map((f) => f.reason);
/** A ticket claimed under `pin` with round 1 recorded and committed. */
async function afterRoundOne(pin: string): Promise<string> {
  const repo = reviewing(pin);
  reply(repo, 'No findings\n');
  expect((await run(['record', 'round', 'T-1', 'reply.md'], repo)).code).toBe(0);
  commitMsg(repo, 'round 1');
  return repo;
}
const finalRound = (repo: string): string => read(repo, REVIEW).slice(read(repo, REVIEW).indexOf('## Round 2 '));

it('risk:security record round --final after a risky fix names the security reviewer and writes no line, and the security reply then joins that round', async () => {
  const repo = await afterRoundOne('0.40.0');
  try {
    writeFiles(repo, SPAWN);
    commitMsg(repo, 'fix');
    const answer = await run(['record', 'round', 'T-1', 'reply.md', '--final'], repo);
    expect(answer.code).toBe(0);
    expect(answer.out).toContain("note: the round's package had security triggers (src/run.ts:1: spawn (process spawn)); no Security: line was written.");
    expect(answer.out).toContain('accord review-package T-1 --security --round 2');
    expect(finalRound(repo)).not.toContain('Security:');
    commitMsg(repo, 'final review');
    const refused = await securityFindings(repo);
    expect(refused).toHaveLength(1);
    expect(refused[0]).toContain('round 2 of cycle 1');
    expect((await run(['record', 'round', 'T-1', 'reply.md', '--lens', 'security', '--append'], repo)).code).toBe(0);
    expect(finalRound(repo)).toContain('Security: lens security ran');
    commitMsg(repo, 'security review');
    expect(await securityFindings(repo)).toEqual([]);
  } finally {
    cleanup(repo);
  }
}, 180_000);

it('risk:regression record round --final writes no line and no note after a harmless fix, or for a ticket claimed at 0.39.0', async () => {
  const harmless = await afterRoundOne('0.40.0');
  const old = await afterRoundOne('0.39.0');
  try {
    codeCommit(harmless, 'two');
    writeFiles(old, SPAWN);
    commitMsg(old, 'fix');
    for (const repo of [harmless, old]) {
      const answer = await run(['record', 'round', 'T-1', 'reply.md', '--final'], repo);
      expect(answer.code).toBe(0);
      expect(answer.out).not.toContain('note: ');
      expect(finalRound(repo)).not.toContain('Security:');
      commitMsg(repo, 'final review');
      expect(await securityFindings(repo)).toEqual([]);
    }
  } finally {
    cleanup(harmless);
    cleanup(old);
  }
}, 180_000);

it('risk:security a commit between the final review package and its record is judged: the record and gate done read the longer range', async () => {
  const repo = await afterRoundOne('0.40.0');
  try {
    codeCommit(repo, 'two');
    const base = /^baseline: (\S+)$/m.exec(read(repo, 'accord/tickets/T-1/plan.md'))![1];
    const pkg = await run(['review-package', 'T-1', '--base', base], repo);
    expect(pkg.code).toBe(0);
    expect(pkg.out).not.toContain('accord review-package T-1 --security');
    writeFiles(repo, SPAWN);
    commitMsg(repo, 'a risky commit after the package');
    const answer = await run(['record', 'round', 'T-1', 'reply.md', '--final'], repo);
    expect(answer.out).toContain("note: the round's package had security triggers (src/run.ts:1: spawn (process spawn))");
    commitMsg(repo, 'final review');
    const refused = await securityFindings(repo);
    expect(refused).toHaveLength(1);
    expect(refused[0]).toContain('src/run.ts:1: spawn');
  } finally {
    cleanup(repo);
  }
}, 180_000);
