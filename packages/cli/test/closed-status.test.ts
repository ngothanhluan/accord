// `closed` in the CLI readers: `accord status` lists a closed row like any done row while archived and dropped stay hidden with the same
// wording, and the claim view never lets a claim branch copy supersede a checkout copy that says closed.
import { describe, expect, it } from 'vitest';
import type { StatusRow } from '@accord-dev/accord-core';
import { done, LANE_BODY, laneTicket, P, type Files } from '../../../test/helpers/lane.js';
import { cleanup, commitAll, gitRun, makeLaneRepo, run, writeFiles } from './helpers/repo.js';

/** The files of a lane M ticket T-1 that is done and says `closed`, plus whatever else the case adds. */
function closedDone(extra: Files = {}): Files {
  const files: Files = {};
  done(files, 'T-1', { frontmatter: ['status: closed'] });
  return { ...files, ...extra };
}

const archived = (id: string): Files => ({ [P(id)]: laneTicket(id, { frontmatter: ['status: archived'] }) });
const dropped = (id: string): Files => ({ [P(id)]: laneTicket(id, { frontmatter: ['status: dropped'], body: LANE_BODY + '\n## Dropped\nNot needed.\n' }) });

describe('accord status with closed tickets', () => {
  it('risk:regression a closed done ticket is shown as a done row while archived and dropped tickets stay hidden with the same wording', async () => {
    const repo = makeLaneRepo(closedDone({ ...archived('A-1'), ...dropped('D-1') }));
    try {
      const plain = await run(['status'], repo);
      expect(plain.code).toBe(0);
      const row = plain.out.split('\n').find((l) => l.startsWith('T-1'));
      expect(row).toBeDefined();
      expect(row).toContain('done');
      expect(plain.out).not.toContain('A-1');
      expect(plain.out).not.toContain('D-1');
      expect(plain.out).toContain('1 ticket shown, 2 dropped or archived tickets hidden (--all shows them)');
      const json = JSON.parse((await run(['status', '--json'], repo)).out) as StatusRow[];
      expect(json).toHaveLength(1);
      expect(json[0]).toMatchObject({ id: 'T-1', status: 'closed', stage: 'done' });
    } finally {
      cleanup(repo);
    }
  });

  it('risk:regression with only an archived ticket hidden the line still reads as before', async () => {
    const repo = makeLaneRepo(closedDone(archived('A-1')));
    try {
      expect((await run(['status'], repo)).out).toContain('1 ticket shown, 1 archived ticket hidden (--all shows them)');
    } finally {
      cleanup(repo);
    }
  });
});

describe('the claim view and a closed checkout copy', () => {
  /** T-1 committed with `checkoutStatus` on the default branch, and a branch t/T-1 (not merged) that holds the same ticket under another title; the title `accord status` shows says which copy won. */
  async function shownTitle(checkoutStatus: string): Promise<string | undefined> {
    const repo = makeLaneRepo();
    try {
      const ticket = (status: string, title: string) => laneTicket('T-1').replace(/^status: .*$/m, `status: ${status}`).replace(/^title: .*$/m, `title: "${title}"`);
      writeFiles(repo, { [P('T-1')]: ticket(checkoutStatus, 'Checkout copy') });
      commitAll(repo, 'base');
      gitRun(repo, 'switch', '-q', '-c', 't/T-1');
      writeFiles(repo, { [P('T-1')]: ticket('open', 'Branch copy') });
      commitAll(repo, 'branch change');
      gitRun(repo, 'switch', '-q', '-');
      const rows = JSON.parse((await run(['status', '--json'], repo)).out) as StatusRow[];
      return rows.find((r) => r.id === 'T-1')?.title;
    } finally {
      cleanup(repo);
    }
  }

  it('risk:regression a claim branch copy supersedes an open checkout copy but never one that says closed', async () => {
    expect(await shownTitle('open')).toBe('Branch copy');
    expect(await shownTitle('closed')).toBe('Checkout copy');
  });
});
