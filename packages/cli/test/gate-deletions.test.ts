// `accord gate deletions` beside the shell it replaces. Each row builds one repository, runs the command on it and then runs this repository's committed
// workflow, which holds the shell of the pinned release, over the same repository. A row that expects two answers says so in `shell`: there the shell is weaker.
// Once the pin moves, the committed copy asks the command itself, and every row then expects the command's answer from it.
import { execFile, execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { cleanup, gitRun, makeEmptyRepo, run } from './helpers/repo.js';
import { CONFIG, pinned } from '../../../test/helpers/lane.js';

const REFUSED = (id: string): string =>
  `${id}: an approved or done ticket cannot be deleted before it is dropped - restore the file if this is the ticket's own branch, run accord drop ${id}, merge the pull request of the branch accord drop ${id} pushes, merge the default branch into this branch and push`;
const UNREADABLE = (id: string): string =>
  `${id}: dropped at the base but its ## Dropped reason cannot be read - fix the ## Dropped reason on the default branch, then merge the default branch into this branch and push`;
const NONE = 'no approved or done ticket is deleted';
const NOT_LISTED = 'could not list the files this pull request deletes - the check fails rather than let an approved ticket go unchecked';
const NOT_RUN = 'the deletion check was not run:';

const BASH = process.env.ACCORD_BASH ?? 'bash';
let noBash = false;
try {
  execFileSync(BASH, ['-c', 'exit 0'], { stdio: 'ignore' });
} catch {
  noBash = true;
}
const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const OWN = (
  parse(readFileSync(fileURLToPath(new URL('../../../.github/workflows/accord.yml', import.meta.url)), 'utf8')) as {
    jobs: { accord: { steps: Array<{ name?: string; run?: string }> } };
  }
).jobs.accord.steps.find((s) => s.name === 'lint and gate')?.run as string;
const OWN_ASKS = OWN.includes(' gate deletions --base "$BASE"');

const repos: string[] = [];
afterAll(() => {
  for (const repo of repos.splice(0)) cleanup(repo);
});

type Data = string | Buffer;
type Files = Record<string, Data>;
type Change = (repo: string) => void;

function put(repo: string, path: string, data: Data): void {
  const file = join(repo, ...path.split('/'));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
}
const remove = (repo: string, path: string): void => rmSync(join(repo, ...path.split('/')), { recursive: true });
const moveTo = (repo: string, from: string, to: string): void => {
  mkdirSync(dirname(join(repo, ...to.split('/'))), { recursive: true });
  renameSync(join(repo, ...from.split('/')), join(repo, ...to.split('/')));
};

const IDENTITY = ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false'];
/** Commit what the index holds, without reading the working tree again, and give the commit. */
function commitIndex(repo: string): string {
  gitRun(repo, ...IDENTITY, 'commit', '-q', '--allow-empty', '-m', 'step');
  return gitRun(repo, 'rev-parse', 'HEAD').trim();
}
function commit(repo: string): string {
  gitRun(repo, '-c', 'core.autocrlf=false', 'add', '-A');
  return commitIndex(repo);
}

/** A repository whose base commit holds `seed` (with line endings kept), and whose HEAD holds `change` on top. */
function sandbox(seed: Files, change: Change): { repo: string; base: string } {
  const repo = makeEmptyRepo();
  repos.push(repo);
  put(repo, '.gitattributes', '* -text\n');
  put(repo, 'accord/config.yml', CONFIG);
  put(repo, 'docs/readme.md', 'base\n');
  for (const [path, data] of Object.entries(seed)) put(repo, path, data);
  const base = commit(repo);
  change(repo);
  commit(repo);
  return { repo, base };
}

async function command(repo: string, args: string[]): Promise<{ code: number; lines: string[]; err: string }> {
  const r = await run(['gate', 'deletions', ...args], repo);
  return { code: r.code, lines: r.out.split('\n').filter((l) => l !== ''), err: r.err };
}

const execFileAsync = promisify(execFile);
/** The refusal lines of the deletion check of the committed shell over `base`; `accord archive --finished` and `accord gate deletions` are answered by the built CLI, every other call passes. */
async function shellRefusals(repo: string, base: string): Promise<string[]> {
  put(repo, '.shell/npx', '#!/bin/sh\nif [ "$3" = archive ] || [ "$3 $4" = "gate deletions" ]; then shift 2; exec node "$ACCORD_CLI" "$@"; fi\nexit 0\n');
  chmodSync(join(repo, '.shell', 'npx'), 0o755);
  put(repo, '.shell/script.sh', OWN);
  // the script runs from the repository, with the stub first on PATH for this call only
  const env = { ...process.env, BASE: base, ACCORD_CLI: CLI };
  let out: string;
  try {
    out = (await execFileAsync(BASH, ['--noprofile', '--norc', '-c', 'PATH="$PWD/.shell:$PATH" exec bash --noprofile --norc -eo pipefail .shell/script.sh'], { cwd: repo, encoding: 'utf8', env })).stdout;
  } catch (e) {
    out = String((e as { stdout?: string }).stdout ?? '');
  }
  return out.split('\n').filter((l) => /cannot be deleted before it is dropped|Dropped reason cannot be read|could not list the files this pull request deletes/.test(l));
}

interface Row {
  name: string;
  seed: Files;
  change: Change;
  /** The refusal lines of the command, in order; none means exit 0. */
  refused: string[];
  /** What the committed shell prints instead, where the two differ. */
  shell?: string[];
}

const HASH = '"fnv1a64:0000000000000000"';
const ticket = (id: string, keys: string, body = '## Intent\nold\n'): string => `---\nid: ${id}\n${keys}---\n\n${body}`;
const APPROVED = ticket('T-1', `status: open\napproved_hash: ${HASH}\n`);
const AT = 'accord/tickets/T-1.md';
const rm: Change = (r) => remove(r, AT);
const deleted = (name: string, text: string, refused: string[]): Row => ({ name, seed: { [AT]: text }, change: rm, refused });
const protectedOne = (name: string, text: string): Row => deleted(name, text, [REFUSED('T-1')]);
const free = (name: string, text: string): Row => deleted(name, text, []);
// A finished ticket the loader takes whole: without a title and a type its frontmatter is not read and it never counts as finished.
const finishedTicket = (id: string): string => ticket(id, `title: one\ntype: story\nstatus: closed\napproved_hash: ${HASH}\nverified: [ac-1]\n`);
const crlf = (t: string): string => '\uFEFF' + t.replace(/\n/g, '\r\n');
const droppedTicket = (body: string): string => ticket('T-1', `status: dropped\napproved_hash: ${HASH}\n`, body);

const PROTECTED_ROWS: Row[] = [
  protectedOne('risk:data-loss a lane R ticket with ac_hash', ticket('T-1', `status: open\nlane: R\nac_hash: ${HASH}\n`)),
  protectedOne('risk:data-loss an approved_hash key', APPROVED),
  protectedOne('risk:data-loss a verified list', ticket('T-1', 'status: open\nverified: [AC-1]\n')),
  protectedOne('risk:data-loss ac_hash on lane S', ticket('T-1', `status: open\nlane: "S"\nac_hash: ${HASH}\n`)),
  protectedOne('risk:data-loss ac_hash with no lane key', ticket('T-1', `status: open\nac_hash: ${HASH}\n`)),
  protectedOne('risk:data-loss ac_hash with the lane value off its key line', ticket('T-1', `status: open\nlane:\n  M\nac_hash: ${HASH}\n`)),
  {
    name: 'risk:data-loss a protected ticket renamed away',
    seed: { [AT]: APPROVED },
    change: (r) => {
      moveTo(r, AT, 'accord/tickets/T-2.md');
      put(r, 'accord/tickets/T-2.md', ticket('T-2', 'status: draft\n'));
    },
    refused: [REFUSED('T-1')],
  },
  protectedOne('risk:data-loss frontmatter with no closing line', '---\nid: T-1\n\n## Intent\nold\n'),
  protectedOne('risk:data-loss frontmatter with no opening line', 'id: T-1\n'),
  protectedOne('risk:data-loss flow YAML', '---\n{id: T-1, status: draft}\n---\n'),
  protectedOne('risk:data-loss tagged YAML', '---\n!!map {id: T-1}\n---\n'),
  protectedOne('risk:data-loss an indented first line', '---\n  id: T-1\n---\n'),
  protectedOne('risk:data-loss a byte order mark and Windows line endings on an approved ticket', crlf(APPROVED)),
  free('risk:regression a byte order mark and Windows line endings on a draft', crlf(ticket('T-1', 'status: draft\n'))),
  free('risk:regression a draft with commented keys', ticket('T-1', 'status: draft\n# approved_hash:\n# ac_hash:\n')),
  free('risk:regression verified [] and ac_hash on lane M', ticket('T-1', `status: open\nlane: M\nverified: []\nac_hash: ${HASH}\n`)),
  {
    name: 'risk:regression two refused tickets, in the order git lists them',
    seed: { [AT]: APPROVED, 'accord/tickets/A-9.md': APPROVED },
    change: (r) => {
      remove(r, AT);
      remove(r, 'accord/tickets/A-9.md');
    },
    refused: [REFUSED('A-9'), REFUSED('T-1')],
  },
];

const DROPPED_ROWS: Row[] = [
  free('risk:regression dropped with a reason', droppedTicket('## Dropped\nsuperseded by NEW-2\n')),
  deleted('risk:regression dropped with an empty reason', droppedTicket('## Dropped\n\n## Intent\nold\n'), [UNREADABLE('T-1')]),
  deleted('risk:regression dropped with no Dropped section', droppedTicket('## Intent\nold\n'), [UNREADABLE('T-1')]),
  deleted('risk:regression dropped with the reason inside a comment', droppedTicket('## Dropped\n<!-- note\nspanning lines -->\n'), [UNREADABLE('T-1')]),
  deleted('risk:regression dropped with the heading inside a fence', droppedTicket('```\n## Dropped\nwhy\n```\n'), [UNREADABLE('T-1')]),
];

// A finished ticket with a folder, as `accord archive` moves it.
const DONE_FILES: Files = {
  [AT]: finishedTicket('T-1'),
  'accord/tickets/T-1/plan.md': '# Plan\n',
  'accord/tickets/T-1/evidence/shot.bin': Buffer.from([0, 1, 255, 13, 10]),
};
const archived = (path: string): string => path.replace('accord/tickets/', 'accord/archive/');
const archiveMove = (files: Files, then: Change = () => {}): Change => (r) => {
  for (const path of Object.keys(files)) moveTo(r, path, archived(path));
  then(r);
};
const moved = (name: string, then: Change, refused: string[], files: Files = DONE_FILES): Row => ({ name, seed: files, change: archiveMove(files, then), refused });
const chmodInIndex = (path: string): Change => (r) => {
  gitRun(r, 'add', '-A');
  chmodSync(join(r, ...path.split('/')), 0o755);
  gitRun(r, 'update-index', '--chmod=+x', path);
  commitIndex(r);
};

const ARCHIVE_ROWS: Row[] = [
  moved('risk:regression an intact move of a finished ticket', () => {}, []),
  moved('risk:data-loss one changed byte in the ticket', (r) => put(r, archived(AT), String(DONE_FILES[AT]) + 'x'), [REFUSED('T-1')]),
  moved('risk:data-loss a folder file with one changed byte', (r) => put(r, 'accord/archive/T-1/plan.md', '# Plan!\n'), [REFUSED('T-1')]),
  moved('risk:data-loss a folder file with another mode', chmodInIndex('accord/archive/T-1/plan.md'), [REFUSED('T-1')]),
  moved('risk:data-loss a folder file that did not arrive', (r) => remove(r, 'accord/archive/T-1/plan.md'), [REFUSED('T-1')]),
  moved('risk:data-loss a file added to the archived folder', (r) => put(r, 'accord/archive/T-1/extra.md', 'added\n'), [REFUSED('T-1')]),
  moved('risk:data-loss a file left in the ticket folder', (r) => put(r, 'accord/tickets/T-1/extra.md', 'left\n'), [REFUSED('T-1')]),
  moved('risk:data-loss an intact move of a ticket that never finished', () => {}, [REFUSED('T-1')], { [AT]: APPROVED }),
  moved('risk:data-loss a folder file whose name holds a space, moved intact', () => {}, [], { ...DONE_FILES, 'accord/tickets/T-1/a b.md': 'x\n' }),
  // The shell compares the two blobs of the ticket file and not their mode; the command compares both.
  { ...moved('risk:data-loss the ticket file with another mode', chmodInIndex(archived(AT)), [REFUSED('T-1')]), shell: [] },
  moved('risk:data-loss an intact move of a ticket whose id accord archive never moves', () => {}, [REFUSED('ÉTÉ 1')], {
    'accord/tickets/ÉTÉ 1.md': finishedTicket('ÉTÉ 1'),
  }),
];

/** The base is moved on after the branch started, and both sides changed the ticket. */
function movedBase(onBase: Change, onBranch: Change): { repo: string; base: string } {
  const repo = makeEmptyRepo();
  repos.push(repo);
  put(repo, 'accord/config.yml', CONFIG);
  put(repo, AT, APPROVED);
  commit(repo);
  gitRun(repo, 'branch', '-M', 'main');
  gitRun(repo, 'switch', '-q', '-c', 'work');
  onBranch(repo);
  commit(repo);
  gitRun(repo, 'switch', '-q', 'main');
  onBase(repo);
  const base = commit(repo);
  gitRun(repo, 'switch', '-q', 'work');
  return { repo, base };
}

async function check(row: Row, built: { repo: string; base: string }): Promise<void> {
  const own = await command(built.repo, ['--base', built.base]);
  expect({ code: own.code, lines: own.lines }, own.err).toEqual({ code: row.refused.length === 0 ? 0 : 1, lines: row.refused.length === 0 ? [NONE] : row.refused });
  if (noBash) return;
  expect(await shellRefusals(built.repo, built.base), 'the committed shell').toEqual(OWN_ASKS ? row.refused : (row.shell ?? row.refused));
}

describe.concurrent('accord gate deletions gives the answer of the shell it replaces', { timeout: 120_000 }, () => {
  it('risk:regression the committed shell was lifted from the workflow', () => {
    expect(OWN).toContain('--diff-filter=D');
  });

  for (const row of [...PROTECTED_ROWS, ...DROPPED_ROWS, ...ARCHIVE_ROWS]) {
    it(row.name, async () => {
      await check(row, sandbox(row.seed, row.change));
    });
  }

  it('risk:regression a ticket the base deleted since the branch started is not protected there', async () => {
    const row: Row = { name: '', seed: {}, change: () => {}, refused: [] };
    await check(row, movedBase(rm, rm));
  });

  it('risk:regression a ticket dropped on the base since the branch started may be deleted', async () => {
    const row: Row = { name: '', seed: {}, change: () => {}, refused: [] };
    await check(row, movedBase((r) => put(r, AT, droppedTicket('## Dropped\nwhy\n')), rm));
  });
});

// Names a file system here may not hold are written into the index alone, so the same repositories exist on every host.
const ZERO = '0'.repeat(40);
function index(repo: string, lines: string[]): void {
  execFileSync('git', ['-c', 'core.protectNTFS=false', 'update-index', '-z', '--index-info'], { cwd: repo, input: lines.map((l) => l + '\0').join(''), stdio: ['pipe', 'pipe', 'pipe'] });
}
function oddRepo(files: Record<string, string>, change: (blob: (path: string) => string) => string[]): { repo: string; base: string } {
  const repo = makeEmptyRepo();
  repos.push(repo);
  put(repo, 'docs/readme.md', 'base\n');
  put(repo, 'accord/config.yml', CONFIG);
  gitRun(repo, 'add', '-A');
  const shas = new Map<string, string>();
  for (const [path, text] of Object.entries(files)) {
    shas.set(path, execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: repo, input: text, encoding: 'utf8' }).trim());
  }
  const blob = (path: string): string => shas.get(path) as string;
  index(repo, Object.keys(files).map((path) => `100644 ${blob(path)}\t${path}`));
  const base = commitIndex(repo);
  index(repo, change(blob));
  commitIndex(repo);
  return { repo, base };
}
const gone = (path: string): string => `0 ${ZERO}\t${path}`;

describe('a ticket name git quotes', () => {
  // The shell reads git's quoted form of these names, which matches no ticket path, so it lets each of them be deleted or moved.
  it.each([
    ['a quote', 'T"1', 'T"1'],
    ['a backslash', 'T\\1', 'T\\1'],
    ['a line feed', 'T\n1', 'T<U+000A>1'],
    ['an escape byte', 'T\x1b[2K', 'T<U+001B>[2K'],
  ])('risk:security %s: deleted or moved intact it is refused, and printed without control characters', async (_what, id, printed) => {
    const path = `accord/tickets/${id}.md`;
    const files = { [path]: finishedTicket('T-1') };
    const row: Row = { name: '', seed: {}, change: () => {}, refused: [REFUSED(printed)], shell: [] };
    await check(row, oddRepo(files, () => [gone(path)]));
    await check(row, oddRepo(files, (blob) => [gone(path), `100644 ${blob(path)}\taccord/archive/${id}.md`]));
  }, 60_000);

  it('risk:security a folder file whose name holds a quote makes the move not intact', async () => {
    const files = { [AT]: String(DONE_FILES[AT]), 'accord/tickets/T-1/a"b.md': 'x\n' };
    const row: Row = { name: '', seed: {}, change: () => {}, refused: [REFUSED('T-1')] };
    await check(row, oddRepo(files, (blob) => Object.keys(files).flatMap((path) => [gone(path), `100644 ${blob(path)}\t${archived(path)}`])));
  }, 60_000);
});

describe('what the command compares with, and what it says when it cannot', { timeout: 60_000 }, () => {
  it('risk:regression a branch that deletes no ticket, and a base equal to HEAD, say so in one line', async () => {
    const { repo, base } = sandbox({ [AT]: APPROVED }, (r) => put(r, 'docs/note.md', 'new\n'));
    for (const rev of [base, 'HEAD']) expect(await command(repo, ['--base', rev]), rev).toEqual({ code: 0, lines: [NONE], err: '' });
  });

  it('risk:regression without --base the tip of the default branch of origin is used', async () => {
    const { repo, base } = sandbox({ [AT]: APPROVED }, rm);
    gitRun(repo, 'update-ref', 'refs/remotes/origin/main', base);
    expect(await command(repo, [])).toEqual({ code: 1, lines: [REFUSED('T-1')], err: '' });
    gitRun(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    expect(await command(repo, [])).toEqual({ code: 0, lines: [NONE], err: '' });
  });

  it('risk:data-loss a base git cannot read, and no default branch, exit 2 with one line and never pass', async () => {
    const { repo } = sandbox({ [AT]: APPROVED }, rm);
    for (const args of [['--base', '0'.repeat(40)], ['--base', 'nowhere'], ['--base', ''], []]) {
      const r = await command(repo, args);
      expect({ code: r.code, lines: r.lines }, args.join(' ')).toEqual({ code: 2, lines: [] });
      const said = r.err.split('\n').filter((l) => l !== '');
      expect(said.length, r.err).toBe(1);
      expect(said[0].startsWith(NOT_RUN), r.err).toBe(true);
    }
    expect((await command(repo, [])).err).toContain('default branch');
  });

  it('risk:data-loss a listing of deleted files git cannot give fails the check with the sentence the shell prints', async () => {
    const { repo } = sandbox({ [AT]: APPROVED }, rm);
    // a commit of another history: the base reads, and no merge base exists to diff from
    const other = gitRun(repo, ...IDENTITY, 'commit-tree', gitRun(repo, 'rev-parse', 'HEAD^{tree}').trim(), '-m', 'other').trim();
    expect(await command(repo, ['--base', other])).toEqual({ code: 1, lines: [NOT_LISTED], err: '' });
    if (!noBash) expect(await shellRefusals(repo, other)).toEqual([NOT_LISTED]);
  });

  it('risk:regression an uncommitted deletion, and a ticket changed in the working tree, change nothing', async () => {
    const kept = sandbox({ [AT]: APPROVED }, (r) => put(r, 'docs/note.md', 'new\n'));
    remove(kept.repo, AT);
    expect(await command(kept.repo, ['--base', kept.base])).toEqual({ code: 0, lines: [NONE], err: '' });

    const gone = sandbox({ [AT]: APPROVED }, rm);
    put(gone.repo, AT, ticket('T-1', 'status: draft\n'));
    expect(await command(gone.repo, ['--base', gone.base])).toEqual({ code: 1, lines: [REFUSED('T-1')], err: '' });

    const draft = sandbox({ [AT]: ticket('T-1', 'status: draft\n') }, rm);
    put(draft.repo, AT, APPROVED);
    expect(await command(draft.repo, ['--base', draft.base])).toEqual({ code: 0, lines: [NONE], err: '' });
  });

  it('risk:security a version pin that is not this one stops the command before it answers', async () => {
    const { repo, base } = sandbox({ [AT]: APPROVED }, rm);
    put(repo, 'accord/config.yml', pinned('0.0.1'));
    const r = await command(repo, ['--base', base]);
    expect(r.code).toBe(2);
    expect(r.lines).toEqual([]);
    expect(r.err).toContain('0.0.1');
  });
});
