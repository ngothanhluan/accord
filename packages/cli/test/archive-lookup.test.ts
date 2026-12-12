// A live ticket that depends on an archived one: location in accord/archive/ means finished, so every reader that asks "is this id a ticket" resolves it.
// The table holds one row per id-resolving reader; a reader added later without the shared lookup fails its row.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readArchived } from '../src/load/archive-facts.js';
import { cleanup, commitAll, commitMsg, gitRun, makeLaneRepo, makeRepo, run, writeFiles } from './helpers/repo.js';
import { done, laneTicket, P } from '../../../test/helpers/lane.js';
import type { Files } from '../../../test/helpers/lane.js';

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

describe('a parent that is no ticket anywhere', () => {
  it('risk:regression accord related S-3 --for scout still prints the not-an-epic line when the parent is neither live nor archived', async () => {
    const r = await run(['related', 'S-3', '--for', 'scout'], withParent('X-9'));
    expect(r.code, r.out + r.err).toBe(0);
    expect(r.out).toContain('parent X-9 is not an epic in this clone');
    expect(r.out).not.toContain('## Epic X-9');
  }, 120_000);
});

describe('readArchived', () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

  /** A committed repository holding the archived A-1 with a text record, a note and a binary evidence file in its folder, and B-2 (a sibling whose name starts like A-1's folder is not needed). */
  function archived(): string {
    const repo = makeRepo();
    sandboxes.push(repo);
    writeFiles(repo, {
      'accord/archive/A-1.md': laneTicket('A-1'),
      'accord/archive/A-1/verification.md': 'verification text\n',
      'accord/archive/A-1/notes/why.md': 'a note\n',
      'accord/archive/A-10.md': laneTicket('A-10'),
      'accord/archive/A-10/other.md': 'belongs to A-10\n',
    });
    mkdirSync(join(repo, 'accord/archive/A-1/evidence'), { recursive: true });
    writeFileSync(join(repo, 'accord/archive/A-1/evidence/shot.png'), PNG);
    gitRun(repo, 'config', 'user.email', 'an@example.com');
    gitRun(repo, 'config', 'user.name', 'an');
    commitMsg(repo, 'fixture');
    return repo;
  }

  it('risk:regression the ticket file only, by default: no folder, no neighbour whose id starts the same', () => {
    expect(Object.keys(readArchived(archived(), ['A-1']))).toEqual(['accord/archive/A-1.md']);
    expect(Object.keys(readArchived(archived(), ['A-1', 'A-10', 'NOPE-1'])).sort()).toEqual(['accord/archive/A-1.md', 'accord/archive/A-10.md']);
  });

  it('risk:regression folders adds the text files git lists under the id\'s folder and leaves a binary evidence file out', () => {
    const files = readArchived(archived(), ['A-1'], { folders: true });
    expect(Object.keys(files).sort()).toEqual(['accord/archive/A-1.md', 'accord/archive/A-1/notes/why.md', 'accord/archive/A-1/verification.md']);
    expect(files['accord/archive/A-1/verification.md']).toBe('verification text\n');
  });

  it('risk:regression at reads the ref, not the working tree, for the file and for the folder', () => {
    const repo = archived();
    writeFileSync(join(repo, 'accord/archive/A-1/verification.md'), 'edited after the commit\n');
    writeFileSync(join(repo, 'accord/archive/A-1.md'), 'edited too\n');
    const files = readArchived(repo, ['A-1'], { at: 'HEAD', folders: true });
    expect(files['accord/archive/A-1/verification.md']).toBe('verification text\n');
    expect(files['accord/archive/A-1.md']).toBe(laneTicket('A-1'));
    expect(Object.keys(files).some((k) => k.endsWith('shot.png'))).toBe(false);
    expect(readArchived(repo, ['A-1'], { folders: true })['accord/archive/A-1/verification.md']).toBe('edited after the commit\n');
    expect(() => readArchived(repo, ['A-1'], { at: '--output=x' })).toThrow();
  });

  it('risk:security an id that fails SAFE_ID returns nothing and builds no path', () => {
    const repo = archived();
    // `accord/archive/../x.md` would be accord/x.md: a file there must stay unread
    writeFiles(repo, { 'accord/x.md': 'outside the archive\n' });
    for (const bad of ['../x', '..', 'a/b', '', '-x', 'A-1/../../x']) expect(readArchived(repo, [bad], { folders: true }), bad).toEqual({});
    expect(readArchived(repo, ['../x'], { at: 'HEAD' })).toEqual({});
  });
});

/** The files of a done lane M ticket `id`, every key moved from accord/tickets/ to accord/archive/ (byte copies of the done fixture). */
function archivedDone(id: string, title = 'Export'): Files {
  const files: Files = {};
  done(files, id);
  files[P(id)] = files[P(id)].replace('title: "Export"', 'title: "' + title + '"');
  return Object.fromEntries(Object.entries(files).map(([path, text]) => [path.replace('accord/tickets/', 'accord/archive/'), text]));
}

describe('accord show of an archived ticket', () => {
  /** A committed repository whose only A-1 is archived (T-1 stays live). */
  function withArchivedShow(title?: string): string {
    const repo = makeLaneRepo(archivedDone('A-1', title));
    sandboxes.push(repo);
    commitAll(repo);
    return repo;
  }

  it('risk:regression accord show A-1 prints the archived ticket and every path it prints is under accord/archive/', async () => {
    const r = await run(['show', 'A-1'], withArchivedShow());
    expect(r.code, r.out + r.err).toBe(0);
    expect(r.out).toContain('A-1 Export');
    expect(r.out).toContain('Lane: M');
    expect(r.out).toContain('Stage: done');
    expect(r.out).not.toContain('accord/tickets/A-1');
    expect(r.out).not.toContain('\\');
    for (const m of r.out.matchAll(/accord\/[a-z]+\/[^\s]*/g)) expect(m[0].startsWith('accord/archive/'), m[0]).toBe(true);
  }, 120_000);

  it('risk:regression accord show A-1 --json gives the same fields as JSON', async () => {
    const repo = withArchivedShow();
    const json = JSON.parse((await run(['show', 'A-1', '--json'], repo)).out);
    expect(json).toMatchObject({ id: 'A-1', title: 'Export', lane: 'M', stage: 'done' });
    expect(json.criteria.map((c: { id: string }) => c.id)).toEqual(['ac-1', 'ac-2']);
    const text = await run(['show', 'A-1'], repo);
    expect(text.out.split('\n')[0]).toBe('A-1 ' + json.title);
  }, 120_000);

  it('risk:regression accord show A-1 --approval prints the archived ticket\'s approval view', async () => {
    const repo = withArchivedShow();
    for (const args of [['show', 'A-1', '--approval'], ['show', 'A-1', '--approval', '--short']]) {
      const r = await run(args, repo);
      expect(r.code, r.out + r.err).toBe(0);
      expect(r.out, args.join(' ')).toContain('export writes a csv');
      expect(r.out).not.toContain('accord/tickets/A-1');
    }
  }, 120_000);

  it('risk:regression accord show NOPE-1 exits 2 and names both folders', async () => {
    const r = await run(['show', 'NOPE-1'], withArchivedShow());
    expect(r.code).toBe(2);
    expect(r.err).toContain('no ticket NOPE-1 in accord/tickets/ or accord/archive/');
  }, 120_000);

  it('risk:security an archived title with a control character prints it as a space', async () => {
    const r = await run(['show', 'A-1'], withArchivedShow('Bad\u001b[31m x\u202ey'));
    expect(r.code, r.out + r.err).toBe(0);
    expect(r.out.split('\n')[0]).toBe('A-1 Bad [31m x y');
  }, 120_000);
});
