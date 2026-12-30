// The one host reader of accord/archive/. A finished ticket is moved there and no loader walk opens a file under it; a reader that names an archived ticket asks for exactly that
// ticket here, passes the texts as SnapshotInput.archive, and core parses them into snapshot.archive, never into the live tickets.
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ARCHIVE_DIR, BUSINESS_RULES_FILE, CONVENTIONS_FILE, GLOSSARY_FILE, isResearchRecord, loadSnapshot, requestWords, SAFE_ID, selectArchive, withArchive } from '@accord-dev/accord-core';
import type { RepoSnapshot, Ticket } from '@accord-dev/accord-core';
import { gitFilesAt, UsageError } from './fs.js';
import { runGitSync } from './git-spawn.js';
import { researchFactsFor } from './research-facts.js';

/** Which copy to read and how much of it. */
export interface ReadArchivedOptions {
  /** A git revision to read from; absent reads the working tree. */
  at?: string;
  /** Also read the text files under `accord/archive/<id>/` that git lists, a binary one left out. */
  folders?: boolean;
}

export const TICKETS = 'accord/tickets/';

// A command line is capped near 32 767 characters on Windows: the folder pathspecs go to git in batches.
const BATCH = 100;

/** True when the text holds a NUL byte, the sign git itself reads a file as binary by. */
const isBinary = (text: string): boolean => text.includes('\0');

/** What has been read of an archived file, by its absolute path: a split searches the archive once for each title, and reads and splits each file once. */
const held = new Map<string, { stamp: string; text: string; words?: Set<string> }>();

/** A regular file, or undefined when it is absent, a link or not a file: the walkers read regular files only, and so does this. A file changed since it was read is read again. */
function regular(path: string): { text: string; words?: Set<string> } | undefined {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat?.isFile() !== true) return undefined;
  const stamp = `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}`;
  let file = held.get(path);
  if (file?.stamp !== stamp) held.set(path, (file = { stamp, text: readFileSync(path, 'utf8') }));
  return file;
}

/**
 * The paths git lists under `accord/archive/<id>/` for each of `ids` (already SAFE_ID): from the tree of `at`, or without it the index plus untracked files git does not ignore,
 * the same set the loader's own listing is made from. A path comes from git NUL-separated and is kept only when it really sits in that folder.
 */
function folderPaths(root: string, ids: readonly string[], at: string | undefined): string[] {
  const out: string[] = [];
  for (let from = 0; from < ids.length; from += BATCH) {
    const folders = ids.slice(from, from + BATCH).map((id) => ARCHIVE_DIR + id + '/');
    const args = at === undefined ? ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...folders.map((f) => ':(literal)' + f)] : ['ls-tree', '-r', '-z', '--name-only', at, '--', ...folders];
    let listed: string;
    try {
      listed = runGitSync(args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
    } catch {
      throw new UsageError('git could not list ' + ARCHIVE_DIR + ' in ' + (at ?? 'the working tree'));
    }
    for (const path of listed.split('\0')) if (folders.some((f) => path.startsWith(f))) out.push(path);
  }
  return [...new Set(out)];
}

/**
 * The one reader of the archive: the texts of `accord/archive/<id>.md` for each of `ids`, keyed by that repo-relative posix path; an id that is not archived has no key.
 * With `folders` it adds the text files git lists under `accord/archive/<id>/` (a binary file is left out); with `at` every file is read from that revision through one git
 * batch instead of the working tree. An id that does not pass SAFE_ID is skipped before any path is built, so a `parent:` or `depends_on:` value read from a hostile file can never
 * name a file outside the archive. Its callers are the readers that name an archived ticket: show and related, claim branches, the cycle report and find.
 */
export function readArchived(root: string, ids: readonly string[], options: ReadArchivedOptions = {}): Record<string, string> {
  const { at, folders = false } = options;
  // A revision that starts with a dash would be read by git as an option.
  if (at !== undefined && (at === '' || at.startsWith('-'))) throw new UsageError('not a revision: ' + at);
  const safe = [...new Set(ids.filter((id) => SAFE_ID.test(id)))];
  const wanted = [...safe.map((id) => ARCHIVE_DIR + id + '.md'), ...(folders && safe.length > 0 ? folderPaths(root, safe, at) : [])];
  const files: Record<string, string> = {};
  if (at !== undefined) {
    for (const [path, text] of Object.entries(gitFilesAt(root, at, wanted))) if (!isBinary(text)) files[path] = text;
    return files;
  }
  for (const path of wanted) {
    const text = regular(join(root, path))?.text;
    if (text !== undefined && !isBinary(text)) files[path] = text;
  }
  return files;
}

/**
 * `snapshot` with the archived tickets, verifications and work records of `texts` (readArchived's answer) laid over its live ones, for a reader that shows an archived ticket as it shows a live
 * one. Everything else (config, claims, git facts, tree) stays the live snapshot's; the load findings are the archive's own, each already naming its accord/archive/ path, so a finding about a live
 * file never reaches an archived ticket's view. A live id keeps its live copy only when the archive holds no file for it.
 */
export function archivedView(snapshot: RepoSnapshot, texts: Record<string, string>): RepoSnapshot {
  const archive = withArchive(snapshot, texts).archive;
  if (archive === undefined) return snapshot;
  // A snapshot that already carries an archive is shown without it: the overlay is the one view.
  const live: RepoSnapshot = { ...snapshot };
  delete live.archive;
  return {
    ...live,
    tickets: Object.assign(Object.create(null), live.tickets, archive.tickets),
    verifications: Object.assign(Object.create(null), live.verifications, archive.verifications),
    ...(archive.work === undefined && live.work === undefined ? {} : { work: Object.assign(Object.create(null), live.work, archive.work) }),
    errors: archive.errors,
  };
}

/** How many archived files a duplicate check or a related search reads at most: the archive may hold thousands, a search aid never reads them all. */
export const ARCHIVE_SIMILAR_CAP = 20;

// A search word is what core's requestWords keeps, letters, marks and digits of any script from its first character to its last; anything else is dropped before git sees it, so no word can be
// read as an option or a pathspec.
const SEARCH_WORD = /^[\p{L}\p{M}\p{Nd}]+$/u;
const ARCHIVED_FILE = new RegExp('^' + ARCHIVE_DIR + '([^/]+)\\.md$');

/**
 * The ids of the archived tickets whose file holds at least one of `words` as a whole word, in any case, from one `git grep` over accord/archive/ (the working tree, files git does not
 * track yet included), at most `cap` of them, in name order. Each word is searched with its accents composed and as their own characters, since git compares what is stored;
 * the words go in on stdin, because git on macOS composes the accents of its arguments.
 * Git takes only ASCII letters, digits and `_` for parts of a word, so it also finds a word of other letters inside a longer one: its files are read in name order, only as many as it takes,
 * and one is counted when the words core reads in it hold a searched word. Under a plain C locale git folds no case of letters outside ASCII, so a file that holds one in capitals is not found by it. No searchable word means no spawn. Only `accord/archive/<id>.md` with a safe id counts: a record in a ticket's folder does not.
 * A search aid never fails a command, so any git failure (and git's own exit 1 for no match) gives none.
 */
export function archiveMatches(root: string, words: Iterable<string>, cap = ARCHIVE_SIMILAR_CAP): string[] {
  const searchable = [...new Set(words)].filter((w) => SEARCH_WORD.test(w));
  if (searchable.length === 0) return [];
  const patterns = searchable.flatMap((w) => [...new Set([w, w.normalize('NFD')])]);
  let listed: string;
  try {
    listed = runGitSync(['--literal-pathspecs', 'grep', '-l', '-z', '-i', '-F', '-w', '-I', '--untracked', '-f', '-', '--', 'accord/archive'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      input: patterns.map((w) => w + '\n').join(''),
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch {
    return [];
  }
  const ids = new Set<string>();
  for (const path of listed.split('\0')) {
    const id = ARCHIVED_FILE.exec(path)?.[1];
    if (id !== undefined && SAFE_ID.test(id)) ids.add(id);
  }
  const kept: string[] = [];
  for (const id of [...ids].sort()) {
    if (kept.length >= cap) break;
    const file = regular(join(root, ARCHIVE_DIR + id + '.md'));
    if (file === undefined || isBinary(file.text)) continue;
    const words = (file.words ??= requestWords(file.text));
    if (searchable.some((w) => words.has(w))) kept.push(id);
  }
  return kept;
}

/** `snapshot` with the ticket files of the archived `ids` mounted as snapshot.archive (frontmatter and Intent are all a search reads), or `snapshot` itself when there are none. */
export function withArchivedTickets(snapshot: RepoSnapshot, root: string, ids: readonly string[]): RepoSnapshot {
  return ids.length === 0 ? snapshot : withArchive(snapshot, readArchived(root, ids));
}

/**
 * The tickets of `ids` that are archived on the revision `at` and have no live copy in `snapshot` (the snapshot read at that same revision), parsed from `accord/archive/<id>.md` there, by id.
 * One `git ls-tree` names the archive folder's files and only those ids are read; no id left to look up means no spawn. A read that fails gives none: the caller then judges the branch as it
 * would one whose ticket is unknown, which keeps it.
 */
export function archivedOn(snapshot: RepoSnapshot, root: string, at: string, ids: readonly string[]): Map<string, Ticket> {
  const out = new Map<string, Ticket>();
  const lacking = [...new Set(ids)].filter((id) => SAFE_ID.test(id) && !Object.hasOwn(snapshot.tickets, id));
  if (lacking.length === 0 || at === '' || at.startsWith('-')) return out;
  let listed: string;
  try {
    listed = runGitSync(['ls-tree', '-z', '--name-only', at, '--', ARCHIVE_DIR], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  } catch {
    return out;
  }
  const named = new Set(listed.split('\0').flatMap((path) => ARCHIVED_FILE.exec(path)?.[1] ?? []));
  const present = lacking.filter((id) => named.has(id));
  if (present.length === 0) return out;
  const archive = withArchive(snapshot, readArchived(root, present, { at })).archive;
  for (const id of present) {
    const ticket = archive?.tickets[id];
    if (ticket !== undefined) out.set(id, ticket);
  }
  return out;
}

/** The ticket id a path under accord/tickets/ belongs to (the file `<id>.md` or the folder `<id>/`), or undefined for any other path. */
export function ticketIdOfPath(path: string): string | undefined {
  if (!path.startsWith(TICKETS)) return undefined;
  const parts = path.slice(TICKETS.length).split('/');
  return parts.length === 1 ? (parts[0].endsWith('.md') ? parts[0].slice(0, -3) : undefined) : parts[0];
}

/**
 * The tickets of `ref` (origin's default branch) with every record the archive selection reads: each ticket file and its plan, ledger, review and verification, with the config, the product
 * files and the ref's own `accord/` listing as the tree, so selectArchive sees proposals, answers and which archive names already exist. One listing and one cat-file batch; no checkout is touched.
 * A name under accord/tickets/ that fails SAFE_ID is left out of the reads and of the tree, so it can never reach a path or a finding.
 * `overrides` maps a repo-relative path under accord/ to the text that replaces the ref's file (or adds it) before anything is loaded: the cycle-close pull request passes the goal epics it
 * edited, so its selection reads the state after those edits and a goal epic it closed or dropped moves with its finished children. No other caller passes overrides.
 */
export function defaultTicketsWithRecords(root: string, ref: string, overrides: Record<string, string> = {}): RepoSnapshot {
  if (ref === '' || ref.startsWith('-')) throw new UsageError('not a revision: ' + ref);
  let listed: string;
  try {
    listed = runGitSync(['ls-tree', '-r', '-z', '--name-only', ref, '--', 'accord'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  } catch {
    throw new UsageError('git ls-tree failed reading ' + ref);
  }
  const kept = (path: string): boolean => {
    if (path === '') return false;
    const id = ticketIdOfPath(path);
    return id === undefined || SAFE_ID.test(id);
  };
  // an override is a path under accord/ with a safe ticket name, so a key such as `__proto__` or `../x` is dropped and never assigned
  const edits = Object.entries(overrides).filter(([path]) => path.startsWith('accord/') && !path.includes('..') && kept(path));
  const tree = [...new Set([...listed.split('\0').filter(kept), ...edits.map(([path]) => path)])];
  const ids = tree.flatMap((path) => (/^accord\/tickets\/[^/]+\.md$/.test(path) ? [ticketIdOfPath(path) as string] : []));
  const paths = [
    'accord/config.yml',
    BUSINESS_RULES_FILE,
    GLOSSARY_FILE,
    CONVENTIONS_FILE,
    ...ids.flatMap((id) => ['accord/tickets/' + id + '.md', ...['plan', 'ledger', 'review', 'verification'].map((name) => 'accord/tickets/' + id + '/' + name + '.md')]),
  ];
  const files = gitFilesAt(root, ref, paths);
  for (const [path, text] of edits) files[path] = text;
  const first = loadSnapshot({ files, tree });
  // a lane R ticket reads done from the research records it lists and their fact at the ref, as snapshotAt reads them
  const records = [...new Set(Object.values(first.tickets).filter((t) => t.frontmatter?.lane === 'R').flatMap((t) => (t.frontmatter?.research ?? []).filter(isResearchRecord)))];
  if (records.length === 0) return first;
  const researchFacts = researchFactsFor(root, first.tickets, { ref, rev: ref, ...(first.config === undefined ? {} : { config: first.config }) });
  return loadSnapshot({ files: { ...files, ...gitFilesAt(root, ref, records) }, tree, ...(researchFacts === undefined ? {} : { researchFacts }) });
}

export interface Entry {
  mode: string;
  sha: string;
  /** The path as latin1 text, so any byte of a file name survives the round trip through git's NUL-separated output and back into the index lines. */
  path: string;
}

/**
 * Every blob of `commit` under `prefix`, from one `ls-tree -r -z`; a name is never put on a command line. git's own error text is kept from the terminal and carried in the refusal, which
 * ends with `closing`: a command that writes says there that nothing was written.
 */
export function entriesUnder(root: string, commit: string, prefix: string, closing = ''): Entry[] {
  const args = ['ls-tree', '-r', '-z', commit, '--', prefix.replace(/\/$/, '')];
  let out: string;
  try {
    out = runGitSync(args, { cwd: root, encoding: 'latin1', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  } catch (err) {
    const said = Buffer.from(String((err as { stderr?: string }).stderr ?? ''), 'latin1').toString('utf8').trim();
    throw new UsageError('git ' + args.join(' ') + ' failed\n' + said + closing);
  }
  const entries: Entry[] = [];
  for (const record of out.split('\0')) {
    const tab = record.indexOf('\t');
    if (tab < 0) continue;
    const [mode, , sha] = record.slice(0, tab).split(' ');
    entries.push({ mode, sha, path: record.slice(tab + 1) });
  }
  return entries;
}

/** The CI check lists a ticket folder through git's quoted output, which writes these characters as an escape, so a folder file named with one never matches its archived copy. */
const oddName = (name: string): boolean => [...name].some((ch) => ch === '"' || ch === '\\' || ch < ' ' || ch === '\x7f');

/**
 * The tickets of `ref` whose folder holds a file named with a quote, a backslash or a control character, each with the line that says why the ticket is held: the pull request check reads
 * such a name as another path and would refuse the move for good, so the ticket stays until the file is renamed. A caller passes this to `selectArchive` as its `stay` map.
 */
export function oddFolderNames(root: string, ref: string, closing = ''): Map<string, string> {
  const held = new Map<string, string>();
  for (const e of entriesUnder(root, ref, TICKETS, closing)) {
    const id = ticketIdOfPath(e.path);
    const inFolder = e.path.slice(TICKETS.length).includes('/');
    if (id === undefined || !inFolder || !oddName(e.path.slice(TICKETS.length))) continue;
    held.set(id, `a file name under ${TICKETS}${id}/ holds a quote, a backslash or a control character, which the CI check reads as another path; rename the file`);
  }
  return held;
}

/** What `accord archive` would move and hold at `ref`: the one input of core's `selectArchive` for that command and for the audit's reminder, so the two name the same tickets. */
export function archiveSelection(root: string, ref: string, closing = ''): ReturnType<typeof selectArchive> {
  return selectArchive(defaultTicketsWithRecords(root, ref), oddFolderNames(root, ref, closing));
}
