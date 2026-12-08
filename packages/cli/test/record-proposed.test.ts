// `accord record round` copies the `Proposed: <kind> <action line>` lines of a reviewer reply into the round as written, each checked first: a line that holds a key shape or a credentialed
// URL, names an unknown kind or is no action of its kind refuses the whole reply, with its reply line, and nothing is written. The loaded snapshot reads the recorded lines back.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { loadSnapshot } from '@accord-dev/accord-core';
import { cleanup, gitRun, run } from './helpers/repo.js';
import { claimedRepo, codeCommit, REVIEW } from './helpers/review-budget.js';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';

const SECURITY = 'Proposed: security add: a session cookie is never read by a path under src/logs';
const reply = (repo: string, ...lines: string[]): void => writeFileSync(join(repo, 'reply.md'), ['No findings', ...lines, ''].join('\n'));
const read = (repo: string): string => readFileSync(join(repo, REVIEW), 'utf8');

function reviewing(): string {
  const repo = claimedRepo('0.24.0');
  codeCommit(repo, 'one');
  return repo;
}

it('risk:regression a final review reply with a Proposed line is recorded verbatim before the verdict and the snapshot reads it back (D-07)', async () => {
  const repo = reviewing();
  try {
    reply(repo, SECURITY);
    const done = await run(['record', 'round', 'T-1', 'reply.md', '--final'], repo);
    expect(done.err).toBe('');
    expect(done.code, done.out).toBe(0);
    expect(read(repo)).toContain(`No findings\n${SECURITY}\n`);
    const files = { 'accord/config.yml': CONFIG, 'accord/tickets/T-1.md': laneTicket('T-1'), [REVIEW]: read(repo) };
    const proposed = loadSnapshot({ files, tree: Object.keys(files) }).work?.['T-1']?.review?.proposed;
    expect(proposed).toEqual([{ kind: 'security', action: 'add: a session cookie is never read by a path under src/logs', text: SECURITY, line: expect.any(Number) }]);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:security a Proposed line holding a key shape or a credentialed URL refuses the reply naming its line and the record stays unchanged (D-21)', async () => {
  const repo = reviewing();
  try {
    const key = 'AKIA' + 'ABCDEFGH12345678';
    for (const [text, why] of [
      [`Proposed: security add: the loader reads ${key} from the environment`, 'holds a key shape'],
      ['Proposed: conventions add: call https://user:pw@example.com/x for the export', 'holds a credentialed URL'],
    ]) {
      reply(repo, text);
      const refused = await run(['record', 'round', 'T-1', 'reply.md', '--final'], repo);
      expect(refused.code).toBe(1);
      expect(refused.out).toMatch(new RegExp(`^refused: line 2 of reply\\.md: .*${why}`));
      expect(refused.out).not.toContain(key);
      expect(() => read(repo)).toThrow();
    }
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:parsing a Proposed line with an unknown kind or an action its kind does not take is refused naming the kinds (D-07)', async () => {
  const repo = reviewing();
  try {
    reply(repo, 'Proposed: lore add: the export is slow');
    const unknown = await run(['record', 'round', 'T-1', 'reply.md', '--final'], repo);
    expect(unknown.code).toBe(1);
    expect(unknown.out).toContain('rules, glossary, candidates, conventions, security');
    reply(repo, 'Proposed: security change T-1.r1: a cookie is never read');
    const action = await run(['record', 'round', 'T-1', 'reply.md', '--final'], repo);
    expect(action.code).toBe(1);
    expect(action.out).toMatch(/^refused: line 2 of reply\.md: /);
    expect(() => read(repo)).toThrow();
    expect(gitRun(repo, 'status', '--porcelain', '--untracked-files=all').trim()).toBe('?? reply.md');
  } finally {
    cleanup(repo);
  }
}, 120_000);
