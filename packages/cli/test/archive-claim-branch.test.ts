// A claim branch outlives its ticket's move into accord/archive/: audit, the hook, worktree open, worktree clean and the id history keep answering as for a finished ticket.
import { existsSync, mkdirSync } from 'node:fs';
import { afterEach, expect, it } from 'vitest';
import { laneTicket } from '../../../test/helpers/lane.js';
import { commitMsg, run, writeFiles } from './helpers/repo.js';
import { makeClone } from './helpers/worktree.js';
import type { Clone } from './helpers/worktree.js';

const made: Clone[] = [];
afterEach(() => {
  while (made.length > 0) made.pop()!.cleanupAll();
});

/** Moves the ticket file and its folder to accord/archive/ in one commit on main (the move `accord archive` makes), without pushing. */
function archive(c: Clone, id: string): void {
  mkdirSync(`${c.root}/accord/archive`, { recursive: true });
  c.git('mv', `accord/tickets/${id}.md`, `accord/archive/${id}.md`);
  if (existsSync(`${c.root}/accord/tickets/${id}`)) c.git('mv', `accord/tickets/${id}`, `accord/archive/${id}`);
  commitMsg(c.root, `archive ${id}`);
}

/** A clone whose main holds the archived A-1 (moved out of accord/tickets/) and the live A-2; the claim branches t/A-1 and t/Z-9 are cut from it and exist locally and on origin. */
function withArchivedClaim(): Clone {
  const c = makeClone({ tickets: ['A-1', 'A-2'] });
  made.push(c);
  // the archive move comes first, so no claim branch holds the ticket file at its tip: only the archive tells the branch's ticket exists
  archive(c, 'A-1');
  c.git('push', '-q', 'origin', 'main');
  for (const id of ['A-1', 'Z-9']) {
    c.git('switch', '-q', '-c', `t/${id}`, 'main');
    writeFiles(c.root, { [`${id}.txt`]: id + '\n' });
    c.git('add', '-A');
    c.git('commit', '-q', '-m', id);
    c.git('push', '-q', '-u', 'origin', `t/${id}`);
    c.git('switch', '-q', 'main');
  }
  return c;
}

const orphans = (out: string): string[] => out.split('\n').filter((l) => l.startsWith('gap: branch-orphan:'));

it('risk:regression accord audit names no branch-orphan for the claim branch of an archived ticket, local or on origin, and still names one for an id in neither folder', async () => {
  const c = withArchivedClaim();
  const r = await run(['audit'], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  const found = orphans(r.out);
  expect(found.filter((l) => l.includes('t/A-1')), r.out).toEqual([]);
  expect(found.filter((l) => l.includes('t/Z-9 (local) names ticket Z-9, and no accord/tickets/Z-9.md is in the checkout, on origin/main or on the branch;')), r.out).toHaveLength(1);
  expect(found.filter((l) => l.includes('t/Z-9 (origin)')), r.out).toHaveLength(1);
}, 120_000);
