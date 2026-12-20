// `accord review-rounds` tells a git failure from a head the clone does not hold, and refuses a reviews file that is not JSON with a position only: no character of the
// file's text, no code point and no part of the parser's own message reaches the terminal.
import { expect, it, vi } from 'vitest';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';
import { CONFIG } from '../../../test/helpers/lane.js';
import { spawnLog } from './helpers/git-spawns.js';
import { jsonStopOffset } from '../src/commands/review-rounds.js';

vi.mock('node:child_process', async (orig) => (await import('./helpers/git-spawns.js')).wrapChildProcess(await orig()));

/** A repository with commits A then B (B's parent is A). */
function fixture(): { repo: string; a: string; b: string } {
  const repo = makeEmptyRepo();
  writeFiles(repo, { 'accord/config.yml': CONFIG, 'src/a.txt': '1\n' });
  const a = commitMsg(repo, 'a');
  writeFiles(repo, { 'src/a.txt': '2\n' });
  const b = commitMsg(repo, 'b');
  return { repo, a, b };
}

const mark = (head: string): string => `<!-- accord-review: round=1 head=${head} -->`;
const reviews = (head: string, commit: string): string =>
  JSON.stringify([[{ id: 1, user: { login: 'x' }, body: `Findings.\n\n${mark(head)}`, commit_id: commit, submitted_at: '2026-12-01T10:00:00Z', state: 'COMMENTED' }]]);

it('risk:regression a failing git head check ends the counted line with "head not checked: git failed" (P20 IN-02)', async () => {
  const { repo, a, b } = fixture();
  try {
    writeFiles(repo, { 'reviews.json': reviews(a, b) });
    spawnLog.fail = (args) => args.includes('--quiet') && args.includes('rev-parse');
    spawnLog.on = true;
    let out;
    try {
      out = await run(['review-rounds', 'reviews.json', '--head', b], repo);
    } finally {
      spawnLog.on = false;
      spawnLog.fail = undefined;
    }
    expect(out.code).toBe(0);
    expect(out.out).toContain(`on ${b} head ${a} (head not checked: git failed)\n`);
    expect(out.out).not.toContain('head not in this clone');
  } finally {
    cleanup(repo);
  }
});

it('risk:regression a head the clone does not hold ends the counted line with "head not in this clone" (P20 IN-02)', async () => {
  const { repo, b } = fixture();
  try {
    const gone = 'f'.repeat(40);
    writeFiles(repo, { 'reviews.json': reviews(gone, b) });
    const out = await run(['review-rounds', 'reviews.json', '--head', b], repo);
    expect(out.code).toBe(0);
    expect(out.out).toContain(`on ${b} head ${gone} (head not in this clone)\n`);
    expect(gitRun(repo, 'rev-parse', 'HEAD').trim()).toBe(b);
  } finally {
    cleanup(repo);
  }
});

it('risk:security a reviews file holding an escape sequence is refused naming line 1 column 1 and none of its text (item 20)', async () => {
  const { repo, b } = fixture();
  try {
    writeFiles(repo, { 'reviews.json': '\u001b[31mabc' });
    const out = await run(['review-rounds', 'reviews.json', '--head', b], repo);
    expect(out.code).toBe(2);
    expect(out.err).toContain('line 1 column 1');
    expect(out.err).not.toContain('\u001b');
    expect(out.err).not.toContain('abc');
    expect(out.err).not.toContain('U+');
  } finally {
    cleanup(repo);
  }
});

it('risk:security a parser message with no position is replaced by the position jsonStopOffset finds (item 20)', async () => {
  const { repo, b } = fixture();
  try {
    writeFiles(repo, { 'reviews.json': '[1,\n x]' });
    const out = await run(['review-rounds', 'reviews.json', '--head', b], repo);
    expect(out.code).toBe(2);
    expect(out.err).toContain('line 2 column 2');
    expect(out.err).not.toContain('x]');
    expect(out.err).not.toContain('[1,');
  } finally {
    cleanup(repo);
  }
});

it('risk:parsing a cut-off array is refused naming line 1 column 5 (item 20)', async () => {
  const { repo, b } = fixture();
  try {
    writeFiles(repo, { 'reviews.json': '[1,2' });
    const out = await run(['review-rounds', 'reviews.json', '--head', b], repo);
    expect(out.code).toBe(2);
    expect(out.err).toContain('line 1 column 5');
    expect(out.err).not.toContain('[1,2');
  } finally {
    cleanup(repo);
  }
});

it('risk:parsing an empty file is refused with "the text ends before the JSON does", and an empty array prints round 1 (item 20, edge empty)', async () => {
  const { repo, b } = fixture();
  try {
    writeFiles(repo, { 'reviews.json': '' });
    const empty = await run(['review-rounds', 'reviews.json', '--head', b], repo);
    expect(empty.code).toBe(2);
    expect(empty.err).toContain('the text ends before the JSON does');
    writeFiles(repo, { 'reviews.json': '[]' });
    const none = await run(['review-rounds', 'reviews.json', '--head', b], repo);
    expect(none.code).toBe(0);
    expect(none.out).toMatch(/^round: 1$/m);
  } finally {
    cleanup(repo);
  }
});

it('risk:parsing jsonStopOffset agrees with the position Node prints where Node prints one (item 20)', () => {
  expect(jsonStopOffset('[1,2')).toBe(4);
  expect(jsonStopOffset('[01]')).toBe(2);
  expect(jsonStopOffset('{"a" 1}')).toBe(5);
  expect(jsonStopOffset('\u001b[31mabc')).toBe(0);
  expect(jsonStopOffset('[1,\n x]')).toBe(5);
});

it('risk:parsing jsonStopOffset accepts the whole JSON grammar and stops on a bare control character in a string (item 20)', () => {
  const ok = '{"a": [1, -2.5e+3, true, false, null, "x\\n\\u00e9\\"y"], "b": {}, "c": []}\r\n';
  expect(jsonStopOffset(ok)).toBe(ok.length);
  expect(jsonStopOffset('["a\tb"]')).toBe(3);
  expect(jsonStopOffset('[1,]')).toBe(3);
  expect(jsonStopOffset('[1] 2')).toBe(4);
  expect(jsonStopOffset('tru')).toBe(3);
  expect(jsonStopOffset('nul!')).toBe(3);
});
