// A live ticket that depends on an archived one: location in accord/archive/ means finished, so every reader that asks "is this id a ticket" resolves it.
// The table holds one row per id-resolving reader; a reader added later without the shared lookup fails its row.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, commitMsg, gitRun, makeRepo, run, writeFiles } from './helpers/repo.js';
import { laneTicket, P } from '../../../test/helpers/lane.js';

const sandboxes: string[] = [];
afterEach(() => {
  while (sandboxes.length > 0) cleanup(sandboxes.pop() as string);
});

/** A tracked repository holding the archived A-1 (never done by any record, status draft) and the live B-2 that depends on `deps`. */
function withArchive(deps: string[]): string {
  const repo = makeRepo();
  sandboxes.push(repo);
  writeFiles(repo, {
    'accord/archive/A-1.md': laneTicket('A-1', { frontmatter: ['status: draft'] }),
    [P('B-2')]: laneTicket('B-2', { frontmatter: [`depends_on: [${deps.join(', ')}]`] }),
  });
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  gitRun(repo, 'config', 'user.name', 'an');
  commitMsg(repo, 'fixture');
  return repo;
}

type Reader = { name: string; resolves: (repo: string) => Promise<string[]> };
// each reader answers with what it holds against B-2's dependencies: the ids it did not resolve
const READERS: Reader[] = [
  {
    name: 'accord lint --json (lint.depends-unknown)',
    resolves: async (repo) => {
      const r = await run(['lint', '--json'], repo);
      return (JSON.parse(r.out).findings as { rule: string; pointer?: string }[]).filter((f) => f.rule === 'lint.depends-unknown').map((f) => f.pointer ?? '');
    },
  },
  {
    name: 'accord status --json (blockedBy)',
    resolves: async (repo) => {
      const r = await run(['status', '--json'], repo);
      return (JSON.parse(r.out) as { id: string; blockedBy?: string[] }[]).find((row) => row.id === 'B-2')?.blockedBy ?? ['no row'];
    },
  },
];

describe('an archived id resolves in every reader of ids', () => {
  for (const reader of READERS) {
    it(`risk:regression ${reader.name}: an archived dependency is not unknown and does not block`, async () => {
      expect(await reader.resolves(withArchive(['A-1']))).toEqual([]);
    }, 120_000);

    it(`risk:regression ${reader.name}: an id that is neither live nor archived is still reported`, async () => {
      expect((await reader.resolves(withArchive(['A-1', 'NOPE']))).length).toBe(1);
    }, 120_000);
  }
});

const epicFile = (id: string, vetoes: string[], decisions: string[]): string =>
  laneTicket(id, { lane: 'L', body: ['## Intent', 'Group the checkout stories.', '', '## Vetoes', ...vetoes, '', '## Decisions', ...decisions, '', '## Corrections', ''].join('\n') })
    .replace('type: story', 'type: epic')
    .replace('title: "Export"', 'title: "Checkout epic"');

/** A tracked repository holding the live story S-3 under `parent` and, when `epic` is given, that epic's file at `epicAt`. */
function withParent(parent: string, epic?: { at: string; text: string }): string {
  const repo = makeRepo();
  sandboxes.push(repo);
  writeFiles(repo, { [P('S-3')]: laneTicket('S-3', { frontmatter: [`parent: "${parent}"`] }), ...(epic === undefined ? {} : { [epic.at]: epic.text }) });
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  gitRun(repo, 'config', 'user.name', 'an');
  commitMsg(repo, 'fixture');
  return repo;
}

describe('a story whose parent epic is archived', () => {
  it('risk:regression accord related S-3 --for scout prints the epic block built from the archived epic', async () => {
    const repo = withParent('E-1', { at: 'accord/archive/E-1.md', text: epicFile('E-1', ['- No new dependency.'], ['- D-01 One cart — "one cart per user"']) });
    const r = await run(['related', 'S-3', '--for', 'scout'], repo);
    expect(r.code, r.out + r.err).toBe(0);
    expect(r.out).toContain(['## Epic E-1 "Checkout epic"', '### Vetoes', '- No new dependency.', '### Decisions', '- D-01 One cart — "one cart per user"'].join('\n'));
    expect(r.out).not.toContain('is not an epic in this clone');
  }, 120_000);
});
