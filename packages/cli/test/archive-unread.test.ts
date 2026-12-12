// The archive folder is skipped unread by every loader walk, as accord/map/ is: no file under accord/archive/ is opened as accord text, however large or however broken, so a command pays
// nothing for it and answers as without it. Git's tree still names the files, which is all the shared id lookup reads.
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ARCHIVE_DIR } from '@accord-dev/accord-core';
import { cleanup, commitMsg, gitRun, makeRepo, run, writeFiles } from './helpers/repo.js';
import { loadFromFs, loadLight, loadNarrow } from '../src/load/fs.js';
import { laneTicket, P } from '../../../test/helpers/lane.js';

const sandboxes: string[] = [];
afterEach(() => {
  while (sandboxes.length > 0) cleanup(sandboxes.pop() as string);
});

const BIG = join('accord', 'archive', 'A-1', 'evidence', 'big.bin');
// invalid YAML in the frontmatter, and a body line holding U+202E (a bidi control character), so a read of the file would raise findings
const BROKEN = '---\nid: "Z-9"\ntitle: [unclosed\nstatus: : :\n---\n\nbody \u202e hidden\n';

/** A tracked repository: the valid fixture, a live B-2 depending on the archived A-1, and A-1 with its folder; `hostile` adds a 5 MB binary and an invalid archived ticket. */
function repoWith(hostile: boolean): string {
  const repo = makeRepo();
  sandboxes.push(repo);
  writeFiles(repo, {
    'accord/archive/A-1.md': laneTicket('A-1', { frontmatter: ['status: closed'] }),
    'accord/archive/A-1/ledger.md': '## Conventions\n',
    [P('B-2')]: laneTicket('B-2', { frontmatter: ['depends_on: [A-1]'] }),
  });
  if (hostile) {
    mkdirSync(dirname(join(repo, BIG)), { recursive: true });
    writeFileSync(join(repo, BIG), randomBytes(5 * 1024 * 1024));
    writeFiles(repo, { 'accord/archive/Z-9.md': BROKEN });
  }
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  gitRun(repo, 'config', 'user.name', 'an');
  commitMsg(repo, 'fixture');
  return repo;
}

const COMMANDS: string[][] = [['status', '--json'], ['dashboard', '--json', '--no-fetch'], ['lint', '--json'], ['gate', 'ready', 'B-2'], ['audit']];

describe('accord/archive/ is never read by a loader walk', () => {
  it('risk:regression status, dashboard, lint, gate ready and audit print the same stdout and exit code with a 5 MB file and an invalid ticket under the archive as without them', async () => {
    const plain = repoWith(false);
    const hostile = repoWith(true);
    for (const argv of COMMANDS) {
      const a = await run(argv, plain);
      const b = await run(argv, hostile);
      expect(b.code, `${argv.join(' ')}: ${b.err}`).toBe(a.code);
      expect(b.out, argv.join(' ')).toBe(a.out);
    }
  }, 300_000);

  it('risk:regression the checkout, narrow and light loads hold no key under accord/archive/ in files, while the tree lists accord/archive/A-1.md', () => {
    const repo = repoWith(true);
    const loads = { checkout: loadFromFs(repo).files, stage: loadFromFs(repo, { stage: true }).files, narrow: loadNarrow(repo, 'B-2').input.files, light: loadLight(repo).input.files };
    for (const [name, files] of Object.entries(loads)) expect(Object.keys(files).filter((k) => k.startsWith(ARCHIVE_DIR)), name).toEqual([]);
    expect(loadFromFs(repo).tree).toContain('accord/archive/A-1.md');
    expect(loadNarrow(repo, 'B-2').input.tree).toContain('accord/archive/A-1.md');
  });

  it('risk:regression the live files are still read: the skip is the folder with its slash, so accord/archive.md and accord/archived/x.md stay read', () => {
    const repo = repoWith(false);
    writeFiles(repo, { 'accord/archive.md': 'text\n', 'accord/archived/x.md': 'text\n' });
    const keys = Object.keys(loadFromFs(repo).files);
    expect(keys).toContain('accord/archive.md');
    expect(keys).toContain('accord/archived/x.md');
    expect(keys).toContain('accord/config.yml');
  });
});
