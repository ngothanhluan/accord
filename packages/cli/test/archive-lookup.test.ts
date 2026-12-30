// A live ticket that depends on an archived one: location in accord/archive/ means finished, so every reader that asks "is this id a ticket" resolves it.
// The table holds one row per id-resolving reader; a reader added later without the shared lookup fails its row.
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ARCHIVE_SIMILAR_CAP, archiveMatches, readArchived } from '../src/load/archive-facts.js';
import { cleanup, commitAll, commitMsg, gitRun, makeEmptyRepo, makeLaneRepo, makeRepo, run, writeFiles } from './helpers/repo.js';
import { CONFIG, done, laneTicket, P } from '../../../test/helpers/lane.js';
import type { Files } from '../../../test/helpers/lane.js';

// Counts the git spawns that search the archive, so "no searchable word, no search" is a measured fact.
const greps = vi.hoisted(() => ({ n: 0, args: [] as readonly string[] }));
vi.mock('../src/load/git-spawn.js', async (original) => {
  const real = await original<typeof import('../src/load/git-spawn.js')>();
  return {
    ...real,
    runGitSync: (...args: Parameters<typeof real.runGitSync>) => {
      if (args[0].includes('grep')) {
        greps.n++;
        greps.args = args[0];
      }
      return real.runGitSync(...args);
    },
  };
});

// Every read of a file under accord/archive/, so "read once in one run" is a measured fact.
const reads = vi.hoisted(() => ({ paths: [] as string[] }));
vi.mock('node:fs', async (original) => {
  const real = await original<typeof import('node:fs')>();
  return {
    ...real,
    readFileSync: (...args: Parameters<typeof real.readFileSync>) => {
      if (typeof args[0] === 'string' && /accord[\\/]archive[\\/]/.test(args[0])) reads.paths.push(args[0].replaceAll('\\', '/'));
      return real.readFileSync(...args);
    },
  };
});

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

// The related suggestions and the duplicate check look into the archive: one git grep for the request's words, then at most ARCHIVE_SIMILAR_CAP files read.
const titled = (id: string, title: string, o: { vetoes?: string[]; decisions?: string[]; intent?: string } = {}): string =>
  laneTicket(id, {
    body: ['## Intent', o.intent ?? 'Owners can export their invoices as CSV.', '', '## Vetoes', ...(o.vetoes ?? []), '', '## Decisions', ...(o.decisions ?? []), '', '## Corrections', ''].join('\n'),
  }).replace('title: "Export"', 'title: "' + title + '"');

/** A committed repository holding the archived A-1 and the live B-2, plus the people entry a split needs. */
function searchable(a1 = titled('A-1', 'Export invoices to CSV', { vetoes: ['- No semicolons.'], decisions: ['- D-01 Comma delimiter - "commas only"'] }), extra: Record<string, string> = {}): string {
  const repo = makeEmptyRepo();
  sandboxes.push(repo);
  writeFiles(repo, { 'accord/config.yml': CONFIG + 'people:\n  "an@example.com": AN\n', 'accord/archive/A-1.md': a1, [P('B-2')]: titled('B-2', 'Export invoices as CSV'), ...extra });
  commitAll(repo);
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  return repo;
}

describe('archiveMatches', () => {
  it('risk:regression no searchable word spawns no git grep, and a word spawns exactly one', () => {
    const repo = searchable();
    greps.n = 0;
    expect(archiveMatches(repo, [])).toEqual([]);
    expect(greps.n).toBe(0);
    expect(archiveMatches(repo, ['invoices'])).toEqual(['A-1']);
    expect(greps.n).toBe(1);
  });

  it('risk:security only accord/archive/<id>.md with a safe id is returned: a folder file, a dashed name and a word that is no option are inert', () => {
    const repo = searchable(undefined, {
      'accord/archive/A-1/notes.md': 'invoices in a note\n',
      'accord/archive/-x.md': 'invoices\n',
      'accord/archive/C-1.txt': 'invoices\n',
      'accord/tickets/D-1.md': 'invoices\n',
    });
    expect(archiveMatches(repo, ['invoices'])).toEqual(['A-1']);
    // a word that could be read as an option or a path is no search word, so it reaches no git call
    greps.n = 0;
    expect(archiveMatches(repo, ['--version', '../x', ':(top)', 'a b'])).toEqual([]);
    expect(greps.n).toBe(0);
  });

  it('risk:parsing a word of another script is found with its accents stored as one character or as two, by one git grep', () => {
    // Lower case on both sides: under a plain C locale git folds the case of ASCII letters only.
    const word = 'отчётов';
    const repo = searchable(undefined, {
      'accord/archive/N-1.md': 'x ' + word + ' y\n',
      'accord/archive/N-2.md': 'x ' + word.normalize('NFD') + ' y\n',
      'accord/archive/V-1.md': 'x h\u00e0ng y\n',
    });
    greps.n = 0;
    expect(archiveMatches(repo, [word])).toEqual(['N-1', 'N-2']);
    expect(greps.n).toBe(1);
    // git on macOS composes the accents of its arguments, so a word given as one would never find N-2 there
    expect(greps.args.filter((a) => /[^\x20-\x7e]/.test(a))).toEqual([]);
    expect(archiveMatches(repo, ['h\u00e0ng'])).toEqual(['V-1']);
  });

  it('risk:regression the answer is the first ARCHIVE_SIMILAR_CAP ids in order, found whether or not the file is committed, and a failing git gives none', () => {
    const repo = searchable();
    const many: Record<string, string> = {};
    for (let i = 1; i <= ARCHIVE_SIMILAR_CAP + 5; i++) many[`accord/archive/M-${String(i).padStart(2, '0')}.md`] = 'zebra\n';
    writeFiles(repo, many);
    const ids = archiveMatches(repo, ['zebra']);
    expect(ids).toHaveLength(ARCHIVE_SIMILAR_CAP);
    expect(ids).toEqual([...ids].sort());
    expect(archiveMatches(repo, ['zebra'], 3)).toHaveLength(3);
    expect(archiveMatches(join(repo, 'no-such-folder'), ['zebra'])).toEqual([]);
  });
  it('risk:regression a file that holds a searched word only inside a longer word takes none of the places, and one git grep still runs', () => {
    const inside: Record<string, string> = { 'accord/archive/Z-1.md': 'экспорт на склад\n' };
    for (let i = 1; i <= ARCHIVE_SIMILAR_CAP + 5; i++) inside[`accord/archive/A-${String(i).padStart(2, '0')}.md`] = `страна ${i}\n`;
    const repo = searchable(undefined, inside);
    greps.n = 0;
    expect(archiveMatches(repo, ['на'])).toEqual(['Z-1']);
    expect(greps.n).toBe(1);
  });
});

describe('the duplicate check and an archived ticket', () => {
  // accord assigns the id: the fixture's config has a people entry.
  const NEW = ['new', 'ticket', '--lane', 'M', '--title', 'Export invoices as CSV'];

  it('risk:regression new ticket prints the archived similar ticket as archived and refuses, writing nothing', async () => {
    const repo = searchable();
    const before = readdirSync(join(repo, 'accord', 'tickets')).sort();
    const r = await run(NEW, repo);
    expect(r.code, r.out + r.err).toBe(2);
    expect(r.out).toContain('similar: A-1 "Export invoices to CSV" (archived)');
    expect(r.err).toContain('--related');
    expect(readdirSync(join(repo, 'accord', 'tickets')).sort()).toEqual(before);
  }, 120_000);

  it('risk:regression --related lets the creation through and the archived line stays as the record', async () => {
    const repo = searchable();
    const r = await run([...NEW, '--related', 'A-1'], repo);
    expect(r.code, r.out + r.err).toBe(0);
    expect(r.out).toContain('similar: A-1 "Export invoices to CSV" (archived)');
  }, 120_000);

  it('risk:regression the same Russian title finds an archived ticket whose file stores separate accents', async () => {
    const title = 'Экспорт отчётов в таблицу';
    const stored = title.normalize('NFD');
    expect(stored).not.toBe(title);
    const repo = searchable(titled('A-1', stored, { intent: 'Выгрузка строк.'.normalize('NFD') }), { 'accord/config.yml': CONFIG + 'people:\n  "an@example.com": AN\ntitles:\n  language: any\n' });
    const before = readdirSync(join(repo, 'accord', 'tickets')).sort();
    const r = await run(['new', 'ticket', '--lane', 'M', '--title', title], repo);
    expect(r.code, r.out + r.err).toBe(2);
    expect(r.out).toContain(`similar: A-1 "${stored}" (archived)`);
    expect(readdirSync(join(repo, 'accord', 'tickets')).sort()).toEqual(before);
  }, 120_000);

  it('risk:regression a short Russian word finds the archived ticket that holds it, past files that hold it only inside a longer word', async () => {
    const extra: Record<string, string> = { 'accord/config.yml': CONFIG + 'people:\n  "an@example.com": AN\ntitles:\n  language: any\n', 'accord/archive/Z-1.md': titled('Z-1', 'Экспорт на склад', { intent: 'Выгрузка строк.' }) };
    for (let i = 1; i <= ARCHIVE_SIMILAR_CAP + 5; i++) {
      const id = `A-${String(i + 1).padStart(2, '0')}`;
      extra[`accord/archive/${id}.md`] = titled(id, `Страна ${i}`, { intent: 'Страна.' });
    }
    const repo = searchable(undefined, extra);
    const r = await run(['new', 'ticket', '--lane', 'M', '--title', 'Отчёт на складе'], repo);
    expect(r.out, r.err).toContain('similar: Z-1 "Экспорт на склад" (archived)');
    expect(r.code, r.out + r.err).toBe(2);
  }, 120_000);

  it('risk:regression a title with no searchable word runs no archive search and finds no archived ticket', async () => {
    const repo = searchable();
    greps.n = 0;
    const r = await run(['new', 'ticket', '--lane', 'M', '--title', 'The and of'], repo);
    expect(r.out).toContain('similar: none');
    expect(greps.n).toBe(0);
  }, 120_000);

  it('risk:regression a split story that resembles an archived ticket is listed and the split waits for --related', async () => {
    const repo = searchable();
    writeFileSync(join(repo, 'split.yml'), ['title: Billing', 'intent:', '  - Money moves.', 'stories:', '  - title: Export invoices as CSV', '    intent: [Owners export invoices.]', '  - title: Zebra crossing paint', '    intent: [Paint the crossing.]', ''].join('\n'));
    const r = await run(['new', 'ticket', '--type', 'epic', '--lane', 'L', '--split', 'split.yml'], repo);
    expect(r.code, r.out + r.err).toBe(2);
    expect(r.out, r.err).toContain('similar: A-1 "Export invoices to CSV" (archived)');
    expect(r.err).toContain('--related');
  }, 120_000);
});

describe('a split over the archive', () => {
  it('risk:resource a split with several stories reads each archived file at most once', async () => {
    const repo = searchable(undefined, { 'accord/archive/Z-1.md': 'экспорт на склад\n', 'accord/archive/P-9.md': titled('P-9', 'Zebra crossing paint', { intent: 'Paint the crossing.' }) });
    const story = (title: string): string[] => [`  - title: ${title}`, '    intent: [Owners export invoices.]'];
    writeFileSync(join(repo, 'split.yml'), ['title: Billing', 'intent:', '  - Owners export invoices.', 'stories:', ...story('Export invoices as CSV'), ...story('Export invoices as PDF'), ...story('Zebra crossing paint'), ''].join('\n'));
    reads.paths.length = 0;
    const r = await run(['new', 'ticket', '--type', 'epic', '--lane', 'L', '--split', 'split.yml'], repo);
    expect(r.code, r.out + r.err).toBe(2);
    expect(r.out, r.err).toContain('similar: A-1 "Export invoices to CSV" (archived)');
    expect(r.out, r.err).toContain('similar: P-9 "Zebra crossing paint" (archived)');
    const read = reads.paths.map((p) => p.slice(p.indexOf('accord/archive/')));
    expect(read).toContain('accord/archive/A-1.md');
    expect([...read].sort(), 'no file twice').toEqual([...new Set(read)].sort());
  }, 120_000);
});

describe('accord related and an archived ticket', () => {
  it('risk:regression accord related B-2 lists the archived A-1 with its Vetoes and Decisions', async () => {
    const r = await run(['related', 'B-2'], searchable());
    expect(r.code, r.out + r.err).toBe(0);
    expect(r.out).toContain(['## A-1 "Export invoices to CSV" (archived)', '### Vetoes', '- No semicolons.', '### Decisions', '- D-01 Comma delimiter - "commas only"'].join('\n'));
  }, 120_000);

  it('risk:regression accord related B-2 --for scout carries the same block into the scout file', async () => {
    const r = await run(['related', 'B-2', '--for', 'scout'], searchable());
    expect(r.code, r.out + r.err).toBe(0);
    expect(r.out).toContain('## A-1 "Export invoices to CSV" (archived)');
    expect(r.out).toContain('- No semicolons.');
  }, 120_000);

  it('risk:regression accord related A-1 and --for critic accept an archived id and print its related tickets', async () => {
    const repo = searchable();
    for (const args of [['related', 'A-1'], ['related', 'A-1', '--for', 'critic']]) {
      const r = await run(args, repo);
      expect(r.code, args.join(' ') + r.out + r.err).toBe(0);
      expect(r.out).toContain('## B-2 "Export invoices as CSV" (open)');
    }
  }, 120_000);

  it('risk:regression accord related NOPE-1 exits 2 and names both folders', async () => {
    const r = await run(['related', 'NOPE-1'], searchable());
    expect(r.code).toBe(2);
    expect(r.err).toContain('no ticket NOPE-1 in accord/tickets/ or accord/archive/');
  }, 120_000);

  it('risk:security a hostile archived line is withheld naming the archive path and its title control character prints as a space', async () => {
    const hostile = titled('A-1', 'Export invoices to\u001b[31m CSV', { vetoes: ['- hidden \u202e text'] });
    const r = await run(['related', 'B-2'], searchable(hostile));
    expect(r.code, r.out + r.err).toBe(0);
    expect(r.out).toContain('accord/archive/A-1.md');
    expect(r.out).not.toContain('hidden');
    expect(r.out).toContain('## A-1 "Export invoices to [31m CSV" (archived)');
  }, 120_000);

  it('risk:regression a request with no searchable word reads no archived file', async () => {
    const repo = searchable(undefined, { [P('B-2')]: titled('B-2', 'The and of', { intent: 'It is so.' }) });
    greps.n = 0;
    const r = await run(['related', 'B-2'], repo);
    expect(r.code, r.out + r.err).toBe(0);
    expect(greps.n).toBe(0);
    expect(r.out).not.toContain('A-1');
  }, 120_000);
});
