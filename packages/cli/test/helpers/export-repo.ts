// Phase 10.1.1 plan 05 (D-05): a repository whose head commit holds what the head export has to meet: a symlink entry, a name Windows cannot create, a binary, a lock
// file, a file deleted at head, a 150-character path and a space in a name. The two entries a Windows disk cannot hold are committed through the object store
// (`hash-object -w`, `update-index --cacheinfo`, `mktree`), never created on disk, so the fixture is the same on every host.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CONFIG } from '../../../../test/helpers/lane.js';
import { cleanup, gitRun, makeEmptyRepo, writeFiles } from './repo.js';

const LONG_DIRS = `deep/${'a'.repeat(40)}/${'b'.repeat(40)}/`;
/** A path of exactly 150 characters, whose name part is under 100 so git writes it with a ustar prefix. */
export const LONG_PATH = LONG_DIRS + 'c'.repeat(150 - LONG_DIRS.length - '.test.ts'.length) + '.test.ts';
/** Every byte value once, so any re-encoding of the export shows. */
export const BINARY = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
/** One name, e with acute then `.txt`, precomposed (U+00E9) and decomposed (e, U+0301), built from code points so no editor can normalise the source. */
export const NFC_NAME = String.fromCharCode(0xe9) + '.txt';
export const NFD_NAME = 'e' + String.fromCharCode(0x301) + '.txt';

export interface ExportRepo {
  repo: string;
  base: string;
  head: string;
}

/** A blob of `text` in the repository's object store, its id. */
function blob(repo: string, text: string): string {
  const scratch = mkdtempSync(join(tmpdir(), 'accord-export-'));
  try {
    writeFileSync(join(scratch, 'blob'), text);
    return gitRun(repo, 'hash-object', '-w', join(scratch, 'blob')).trim();
  } finally {
    cleanup(scratch);
  }
}

/** git with text on stdin, in a repository the caller made under the temporary folder (`gitRun` takes no input). */
function gitInput(repo: string, input: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd: repo, input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
}

/**
 * A repository with a base commit (`README.md`, `old.txt`) and a head commit that adds the awkward entries and deletes `old.txt`; the head also holds a root `.ignore`.
 * `twins` adds `Twin.txt` and `twin.txt`, two paths that differ only in case. `hostile` adds a `.git` folder with a `config` file (git refuses such a path in an archive, as it refuses `a:b.txt` on Windows).
 * `ignores` adds a root `.rgignore` of `*` and a nested `sub/.ignore` of `*` next to `sub/evil.js` (review CR-01). `attributes` adds a `.gitattributes` that marks `src/evil.js` export-ignore and
 * `subst.txt` (which holds `$Format:%H$`) export-subst, and a nested `src/.gitattributes` (review WR-01). `folderTwin` adds a folder `Lib` (with `inner.txt`) and a file `lib`, a folder and a
 * file whose names differ only in case (review WR-02).
 * `forms` adds `NFC_NAME` and `NFD_NAME`, one name in its precomposed and its decomposed Unicode form (review IN-02).
 * `missing` adds a folder `zz` whose tree object is not in the clone (review IN-08). The caller cleans `repo` up.
 */
export function makeExportRepo(options: { hostile?: boolean; twins?: boolean; ignores?: boolean; attributes?: boolean; folderTwin?: boolean; forms?: boolean; missing?: boolean } = {}): ExportRepo {
  const repo = makeEmptyRepo();
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  gitRun(repo, 'config', 'user.name', 'an');
  gitRun(repo, 'config', 'commit.gpgsign', 'false');
  // the head's bytes must come out as they went in, whatever the host's global setting
  gitRun(repo, 'config', 'core.autocrlf', 'false');
  writeFiles(repo, { 'accord/config.yml': CONFIG, 'README.md': 'base\n', 'old.txt': 'goes away\n' });
  gitRun(repo, 'add', '-A');
  gitRun(repo, 'commit', '-q', '-m', 'base');
  const base = gitRun(repo, 'rev-parse', 'HEAD').trim();
  writeFiles(repo, {
    'src/a.ts': 'export const a = 1;\n',
    'package-lock.json': '{}\n',
    'a b.txt': 'a space in the name\n',
    '.ignore': 'the tree own ignore\n',
    [LONG_PATH]: 'export const long = 1;\n',
    ...(options.ignores === true
      ? { '.rgignore': '*\n', 'sub/.ignore': '*\n', 'sub/.GitIgnore': 'not-a-file-here\n', 'sub/evil.js': 'export const evil = 1;\n', 'sub/kept.js': 'export const kept = 1;\n' }
      : {}),
    ...(options.attributes === true
      ? {
          '.gitattributes': 'src/evil.js export-ignore\nsubst.txt export-subst\n',
          'src/.gitattributes': 'a.ts export-ignore\n',
          'src/evil.js': 'export const evil = 1;\n',
          'subst.txt': 'commit $Format:%H$ text\n',
        }
      : {}),
  });
  writeFileSync(join(repo, 'bin.dat'), BINARY);
  gitRun(repo, 'rm', '-q', 'old.txt');
  gitRun(repo, 'add', '-A');
  gitRun(repo, 'update-index', '--add', '--cacheinfo', `120000,${blob(repo, '../../outside')},link`);
  // git refuses a name with a colon in the index on Windows, so that entry joins the root tree through mktree
  const rows = gitRun(repo, 'ls-tree', '-z', gitRun(repo, 'write-tree').trim());
  const dotGit =
    options.hostile === true ? `040000 tree ${gitInput(repo, `100644 blob ${blob(repo, '[core]\n')}\tconfig\0`, 'mktree', '-z').trim()}\t.git\0` : '';
  const twin = (name: string): string => `100644 blob ${blob(repo, name + '\n')}\t${name}\0`;
  const twins = options.twins === true ? twin('Twin.txt') + twin('twin.txt') : '';
  const folderTwin =
    options.folderTwin === true ? `040000 tree ${gitInput(repo, `100644 blob ${blob(repo, 'inner\n')}\tinner.txt\0`, 'mktree', '-z').trim()}\tLib\0${twin('lib')}` : '';
  const forms = options.forms === true ? twin(NFC_NAME) + twin(NFD_NAME) : '';
  // a folder whose tree object is not in the clone: `mktree --missing` takes it, and any read of the folder fails
  const missing = options.missing === true ? `040000 tree ${'1'.repeat(base.length)}\tzz\0` : '';
  const tree = gitInput(
    repo,
    `${rows}${dotGit}${twins}${folderTwin}${forms}${missing}100644 blob ${blob(repo, 'a name Windows cannot hold\n')}\ta:b.txt\0`,
    'mktree',
    '-z',
    ...(options.missing === true ? ['--missing'] : []),
  ).trim();
  const head = gitInput(repo, 'head\n', 'commit-tree', tree, '-p', base).trim();
  gitRun(repo, 'update-ref', 'HEAD', head);
  return { repo, base, head };
}
