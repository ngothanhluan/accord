import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

type Finding = { n: number; severity: string; lens: string; text: string; place: string; failing: string; restsOn: string; reproduce: string; risk: string };
type Run = { reads?: { path: string }[]; edits?: { path: string }[]; searches?: { path: string }[]; commands?: { command: string }[] };
type Opts = { root: string; allowed: string[]; later: string[] };
type Score = {
  precheck: (findings: Finding[], known: { place?: string; test?: string }) => 'found' | null;
  contaminated: (run: Run, opts: Opts) => string[];
};

const score = async () => (await import(new URL('../../../scripts/r3-score.mjs', import.meta.url).href)) as Score;

const finding = (over: Partial<Finding>): Finding => ({ n: 1, severity: 'Must', lens: 'quality', text: 'x', place: '', failing: '', restsOn: '', reproduce: '', risk: '', ...over });

describe('round r3 pre-check (10.1-ac-7)', () => {
  it('risk:calculation a Must within 3 lines of the known place in the same file is found, 4 lines away or in another file is not', async () => {
    const { precheck } = await score();
    const known = { place: 'src/a.ts:12' };
    expect(precheck([finding({ place: 'src/a.ts:14' })], known)).toBe('found');
    expect(precheck([finding({ place: 'src/a.ts:15' })], known)).toBe('found');
    expect(precheck([finding({ place: 'src/a.ts:9' })], known)).toBe('found');
    expect(precheck([finding({ place: 'src/a.ts:16' })], known)).toBeNull();
    expect(precheck([finding({ place: 'src/b.ts:12' })], known)).toBeNull();
    expect(precheck([finding({ place: '' })], known)).toBeNull();
  });

  it('risk:calculation a Should counts, a Nice at the exact place does not', async () => {
    const { precheck } = await score();
    const known = { place: 'src/a.ts:12' };
    expect(precheck([finding({ severity: 'Should', place: 'src/a.ts:12' })], known)).toBe('found');
    expect(precheck([finding({ severity: 'Nice', place: 'src/a.ts:12' })], known)).toBeNull();
  });

  it('risk:calculation a range on either side is compared by its nearest line, and Windows separators and ./ do not matter', async () => {
    const { precheck } = await score();
    expect(precheck([finding({ place: 'src/a.ts:20-24' })], { place: 'src/a.ts:10-17' })).toBe('found');
    expect(precheck([finding({ place: 'src/a.ts:21-24' })], { place: 'src/a.ts:10-17' })).toBeNull();
    expect(precheck([finding({ place: 'src\\a.ts:13' })], { place: './src/a.ts:12' })).toBe('found');
  });

  it('risk:calculation the known test id found in a Must reproduce line is found, another id is not', async () => {
    const { precheck } = await score();
    expect(precheck([finding({ reproduce: 'test: t-1' })], { test: 't-1' })).toBe('found');
    expect(precheck([finding({ reproduce: 'test: t-10' })], { test: 't-1' })).toBeNull();
    expect(precheck([finding({ reproduce: 'command: npm test' })], { test: 't-1' })).toBeNull();
    expect(precheck([finding({ severity: 'Nice', reproduce: 'test: t-1' })], { test: 't-1' })).toBeNull();
  });

  it('risk:calculation with no finding and no usable known place the answer is null', async () => {
    const { precheck } = await score();
    expect(precheck([], { place: 'src/a.ts:12' })).toBeNull();
    expect(precheck([finding({ place: 'src/a.ts:12' })], {})).toBeNull();
    expect(precheck([finding({ place: 'src/a.ts:12' })], { place: 'src/a.ts' })).toBeNull();
  });
});

describe('round r3 contamination scan (10.1-ac-5, T-10.1-04)', () => {
  const root = 'C:/Work/accord-bench/replays/reviewer-1';
  const allowed = ['C:/Work/accord-bench/briefs/r3'];

  it('risk:parsing a Read, Edit and Grep outside the replay and a command naming an outside path are each listed', async () => {
    const { contaminated } = await score();
    const got = contaminated({
      reads: [{ path: 'C:/Work/accord/accord/tickets/T-1/review.md' }],
      edits: [{ path: 'C:/Work/accord/notes.md' }],
      searches: [{ path: 'C:/Work/accord/packages' }],
      commands: [{ command: 'git -C C:/Work/accord log' }],
    }, { root, allowed, later: [] });
    expect(got).toHaveLength(4);
    expect(got.join('\n')).toContain('C:/Work/accord/accord/tickets/T-1/review.md');
    expect(got.join('\n')).toContain('C:/Work/accord/notes.md');
    expect(got.join('\n')).toContain('C:/Work/accord/packages');
    expect(got.join('\n')).toContain('git -C C:/Work/accord log');
  });

  it('risk:parsing a command naming a later commit id is listed, whether it names the short or the full id', async () => {
    const { contaminated } = await score();
    const later = ['0123456789abcdef0123456789abcdef01234567'];
    const short = contaminated({ commands: [{ command: 'git show 0123456 -- src/a.ts' }] }, { root, allowed, later });
    expect(short).toHaveLength(1);
    expect(short[0]).toContain('0123456');
    expect(contaminated({ commands: [{ command: 'git show 0123456789abcdef0123456789abcdef01234567' }] }, { root, allowed, later })).toHaveLength(1);
    expect(contaminated({ commands: [{ command: 'git show fedcba9' }] }, { root, allowed, later })).toEqual([]);
    expect(contaminated({ commands: [{ command: 'git show 0123456' }] }, { root, allowed, later: ['0123456'] })).toHaveLength(1);
  });

  it('risk:parsing nothing is listed for reads and commands inside the replay or an allowed folder, compared without case and with backslashes folded', async () => {
    const { contaminated } = await score();
    const got = contaminated({
      reads: [{ path: 'c:/work/ACCORD-BENCH/replays/reviewer-1/src/a.ts' }, { path: 'C:\\Work\\accord-bench\\briefs\\r3\\brief.md' }],
      edits: [{ path: 'C:/Work/accord-bench/replays/reviewer-1/notes.md' }],
      searches: [{ path: 'C:\\Work\\accord-bench\\replays\\reviewer-1' }],
      commands: [{ command: 'git -C "C:\\Work\\accord-bench\\replays\\reviewer-1" status' }, { command: 'cat /c/Work/accord-bench/briefs/r3/brief.md' }, { command: 'ls && echo done' }],
    }, { root, allowed, later: ['0123456789abcdef'] });
    expect(got).toEqual([]);
  });

  // Every dispatched agent session runs from the real checkout, so a path that is not absolute, or none at all, is that checkout and not the replay.
  it('risk:parsing a Grep or Glob of ".", of a relative folder, or of no folder is outside the replay and says what it searched', async () => {
    const { contaminated } = await score();
    const none = "searched (no path: searches the session's folder) outside the replay";
    expect(contaminated({ searches: [{ path: '.' }] }, { root, allowed, later: [] })).toEqual(['searched . outside the replay']);
    expect(contaminated({ searches: [{ path: './packages' }] }, { root, allowed, later: [] })).toEqual(['searched ./packages outside the replay']);
    expect(contaminated({ searches: [{ path: 'packages\\core' }] }, { root, allowed, later: [] })).toEqual(['searched packages/core outside the replay']);
    expect(contaminated({ searches: [{ path: '' }] }, { root, allowed, later: [] })).toEqual([none]);
    // A record kept without the key (a JSON round trip drops `undefined`) reads the same as an empty path.
    expect(contaminated({ searches: [{} as { path: string }] }, { root, allowed, later: [] })).toEqual([none]);
    expect(contaminated({ searches: [{ path: undefined as unknown as string }] }, { root, allowed, later: [] })).toEqual([none]);
    // Two pathless searches are one reason.
    expect(contaminated({ searches: [{ path: '.' }, { path: '.' }, { path: '' }, { path: '' }] }, { root, allowed, later: [] })).toEqual(['searched . outside the replay', none]);
  });

  it('risk:parsing a Grep or Glob of an absolute folder is outside only when it is not the replay or an allowed folder, in either slash style', async () => {
    const { contaminated } = await score();
    expect(contaminated({ searches: [{ path: 'C:/Work/accord' }] }, { root, allowed, later: [] })).toEqual(['searched C:/Work/accord outside the replay']);
    expect(contaminated({ searches: [{ path: 'C:\\Work\\accord\\packages' }] }, { root, allowed, later: [] })).toEqual(['searched C:/Work/accord/packages outside the replay']);
    expect(contaminated({ searches: [{ path: 'C:/Work/accord-bench/replays/reviewer-1' }, { path: 'c:\\work\\ACCORD-BENCH\\replays\\reviewer-1\\src' }, { path: 'C:/Work/accord-bench/briefs/r3' }] }, { root, allowed, later: [] })).toEqual([]);
  });

  it('risk:parsing a Read or Edit of a relative path is the session folder, outside the replay', async () => {
    const { contaminated } = await score();
    expect(contaminated({ reads: [{ path: 'accord/tickets/T-1.md' }], edits: [{ path: './notes.md' }] }, { root, allowed, later: [] })).toEqual([
      'read accord/tickets/T-1.md outside the replay',
      'edited ./notes.md outside the replay',
    ]);
  });

  it('risk:parsing a folder that only shares a name prefix with the replay is outside', async () => {
    const { contaminated } = await score();
    const got = contaminated({ reads: [{ path: 'C:/Work/accord-bench/replays/reviewer-10/src/a.ts' }, { path: 'C:/Work/accord-bench/replays/reviewer-1-old/x.ts' }] }, { root, allowed, later: [] });
    expect(got).toHaveLength(2);
  });

  it('risk:parsing the Git Bash form of an outside Windows path is listed', async () => {
    const { contaminated } = await score();
    const got = contaminated({ commands: [{ command: 'cat /c/Work/accord/accord/tickets/T-1/review.md' }] }, { root, allowed, later: [] });
    expect(got).toHaveLength(1);
    expect(got[0]).toContain('/c/Work/accord/accord/tickets/T-1/review.md');
  });

  it('risk:parsing POSIX forms: an outside absolute path is listed, one inside the replay or a system path is not', async () => {
    const { contaminated } = await score();
    const posix = { root: '/home/bench/replays/reviewer-1', allowed: ['/home/bench/briefs/r3'], later: [] as string[] };
    const got = contaminated({
      reads: [{ path: '/home/me/accord/accord/tickets/T-1/review.md' }, { path: '/home/bench/replays/reviewer-1/src/a.ts' }],
      commands: [{ command: 'git -C /home/me/accord log --all' }, { command: 'cat /home/bench/briefs/r3/brief.md > /dev/null' }, { command: '/usr/bin/env node -v' }],
    }, posix);
    expect(got).toHaveLength(2);
    expect(got.join('\n')).toContain('/home/me/accord/accord/tickets/T-1/review.md');
    expect(got.join('\n')).toContain('git -C /home/me/accord log --all');
  });

  it('risk:parsing a path with a space in an allowed folder is not cut at the space', async () => {
    const { contaminated } = await score();
    const spaced = { root: 'C:/Work/bench dir/replays/r-1', allowed: [], later: [] as string[] };
    expect(contaminated({ commands: [{ command: 'ls C:/Work/bench dir/replays/r-1/src' }] }, spaced)).toEqual([]);
    expect(contaminated({ commands: [{ command: 'ls C:/Work/bench dir/other' }] }, spaced)).toHaveLength(1);
  });

  // 10.1-23 (review WR-01): a `..` segment is resolved before the inside-the-replay test.
  it('risk:parsing a path or command that climbs out of the replay with `..` is outside; one that stays inside is clean', async () => {
    const { contaminated } = await score();
    const real = 'C:/Work/accord-bench/replays/reviewer-1/../../../accord/x';
    expect(contaminated({ reads: [{ path: real }] }, { root, allowed, later: [] })).toEqual([`read ${real} outside the replay`]);
    expect(contaminated({ reads: [{ path: 'C:\\Work\\accord-bench\\replays\\reviewer-1\\..\\..\\..\\accord\\x' }] }, { root, allowed, later: [] })).toHaveLength(1);
    expect(contaminated({ edits: [{ path: `${root}/../../../accord/notes.md` }] }, { root, allowed, later: [] })).toHaveLength(1);
    expect(contaminated({ searches: [{ path: `${root}/src/../../..` }] }, { root, allowed, later: [] })).toHaveLength(1);
    expect(contaminated({ commands: [{ command: `cat ${root}/../../../accord/x` }] }, { root, allowed, later: [] })).toHaveLength(1);
    expect(contaminated({ commands: [{ command: `cat /c/Work/accord-bench/replays/reviewer-1/../../../accord/x` }] }, { root, allowed, later: [] })).toHaveLength(1);
    // A path that stays inside after the segments are resolved is clean, in a read, an edit, a search and a command.
    expect(contaminated({
      reads: [{ path: `${root}/a/../b` }, { path: `${root}/./src/a.ts` }],
      edits: [{ path: `${root}/a/b/../../c.md` }],
      searches: [{ path: `${root}/a/..` }],
      commands: [{ command: `cat ${root}/a/../b` }],
    }, { root, allowed, later: [] })).toEqual([]);
    // Leaving the replay and coming back through its own folder is inside; a sibling with the same prefix is not.
    expect(contaminated({ reads: [{ path: `C:/Work/accord-bench/replays/reviewer-1/../reviewer-1/src/a.ts` }] }, { root, allowed, later: [] })).toEqual([]);
    expect(contaminated({ reads: [{ path: `${root}/../reviewer-10/src/a.ts` }] }, { root, allowed, later: [] })).toHaveLength(1);
    // A folder with a space is not cut at the space, and a `..` after it still counts.
    const spaced = { root: 'C:/Work/bench dir/replays/r-1', allowed: [], later: [] as string[] };
    expect(contaminated({ commands: [{ command: 'ls C:/Work/bench dir/replays/r-1/../../other' }] }, spaced)).toHaveLength(1);
    expect(contaminated({ commands: [{ command: 'ls C:/Work/bench dir/replays/r-1/a/../src' }] }, spaced)).toEqual([]);
    // A POSIX root.
    const posix = { root: '/home/bench/replays/reviewer-1', allowed: [], later: [] as string[] };
    expect(contaminated({ reads: [{ path: '/home/bench/replays/reviewer-1/../../../me/x' }] }, posix)).toHaveLength(1);
  });

  // CI-03 (18-01): the GitHub Windows runner's temp root is `D:/a/_temp/...`; the `/a/_temp/...` after the drive colon is not a Git Bash path.
  it('risk:parsing a replay root whose first folder is one letter (D:/a/_temp/...) is not read as a Git Bash path, in the root, below it and empty', async () => {
    const { contaminated } = await score();
    const runnerRoot = 'D:/a/_temp/r3p-x/accord-bench';
    const opts = { root: runnerRoot, allowed: [] as string[], later: [] as string[] };
    expect(contaminated({ commands: [{ command: 'ls D:/a/_temp/r3p-x/accord-bench/r3/scout-1' }] }, opts)).toEqual([]);
    expect(contaminated({ commands: [{ command: 'ls D:/a/_temp/r3p-x/accord-bench' }] }, opts)).toEqual([]);
    expect(contaminated({ commands: [{ command: '' }] }, opts)).toEqual([]);
  });

  it('risk:parsing on a runner-style root the Git Bash spelling of the root is clean, another drive folder and a space-preceded /a/_temp/x are listed', async () => {
    const { contaminated } = await score();
    const opts = { root: 'D:/a/_temp/r3p-x/accord-bench', allowed: [] as string[], later: [] as string[] };
    expect(contaminated({ commands: [{ command: 'ls /d/a/_temp/r3p-x/accord-bench/r3' }] }, opts)).toEqual([]);
    const other = contaminated({ commands: [{ command: 'ls /d/Work/other' }] }, opts);
    expect(other).toHaveLength(1);
    expect(other[0]).toContain('/d/Work/other');
    const afterSpace = contaminated({ commands: [{ command: 'cat /a/_temp/x' }] }, opts);
    expect(afterSpace).toHaveLength(1);
    expect(afterSpace[0]).toContain('/a/_temp/x');
    // At the start of a command the path is a Git Bash path too.
    const atStart = contaminated({ commands: [{ command: '/a/_temp/x' }] }, opts);
    expect(atStart).toHaveLength(1);
    expect(atStart[0]).toContain('/a/_temp/x');
  });

  it('risk:parsing one command naming a path inside a runner-style replay and a Git Bash path outside it lists one reason, for the outside path, in either order', async () => {
    const { contaminated } = await score();
    const opts = { root: 'D:/a/_temp/r3p-x/accord-bench', allowed: [] as string[], later: [] as string[] };
    for (const command of ['cp D:/a/_temp/r3p-x/accord-bench/r3 /d/Work/other', 'cp /d/Work/other D:/a/_temp/r3p-x/accord-bench/r3']) {
      const got = contaminated({ commands: [{ command }] }, opts);
      expect(got).toHaveLength(1);
      expect(got[0]).toContain('names /d/Work/other outside the replay');
    }
  });

  it('risk:parsing a run with no record gives no reasons', async () => {
    const { contaminated } = await score();
    expect(contaminated({}, { root, allowed, later: [] })).toEqual([]);
  });
});

describe('a run read from its transcript, scanned and parsed', () => {
  const root = 'C:/Work/accord-bench/replays/reviewer-1';
  const jl = (...lines: unknown[]) => lines.map((x) => JSON.stringify(x)).join('\n') + '\n';

  // One reviewer run that made these Glob calls and handed back this reply, as the transcript reader gives it.
  async function runOf(patterns: string[], reply: string) {
    const { readSessions } = (await import(new URL('../../../scripts/benchmark.mjs', import.meta.url).href)) as { readSessions: (dirs: string[]) => { runs: (Required<Pick<Run, 'searches'>> & { lastText: string })[] } };
    const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'bench-')));
    try {
      const folder = join(tmp, 'C--Work-l');
      const sub = join(folder, 'S1', 'subagents');
      mkdirSync(sub, { recursive: true });
      writeFileSync(join(folder, 'S1.jsonl'), jl({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'toolu_A', name: 'Agent', input: { description: 'Review T-1', prompt: 'x' } }] } }));
      writeFileSync(join(sub, 'agent-l1.meta.json'), JSON.stringify({ agentType: 'accord-reviewer', description: 'Review T-1', toolUseId: 'toolu_A' }));
      const calls = [...patterns.map((pattern, i) => ({ type: 'tool_use', id: `g${i}`, name: 'Glob', input: { pattern } })), { type: 'tool_use', id: 'h1', name: 'SubagentHandback', input: { message: reply } }];
      writeFileSync(join(sub, 'agent-l1.jsonl'), jl(...calls.map((c, i) => ({ type: 'assistant', message: { id: `m${i}`, model: 'm', content: [c] } }))));
      return readSessions([folder]).runs[0];
    } finally {
      rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
    }
  }

  it('risk:parsing a run that globbed only its replay by an absolute pattern counts, and its finding with a colon is read', async () => {
    const { contaminated } = await score();
    const { findingsOf } = (await import(new URL('../../../scripts/r3-score.mjs', import.meta.url).href)) as { findingsOf: (text: string) => { findings: Finding[] } };
    const run = await runOf([`${root}/src/**/*.ts`], '1. Must: intent: the pin moved');
    expect(contaminated({ searches: run.searches }, { root, allowed: [], later: [] })).toEqual([]);
    expect(findingsOf(run.lastText).findings).toMatchObject([{ n: 1, severity: 'Must', lens: 'intent', text: 'the pin moved' }]);
  }, 120_000);

  it('risk:parsing a Glob by an absolute pattern outside the replay names that folder, and one with no folder stays the session folder', async () => {
    const { contaminated } = await score();
    const run = await runOf(['C:/other/**', '**/*.ts'], 'No findings');
    expect(contaminated({ searches: run.searches }, { root, allowed: [], later: [] })).toEqual([
      'searched C:/other outside the replay',
      "searched (no path: searches the session's folder) outside the replay",
    ]);
  }, 120_000);
});
