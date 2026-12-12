// One lookup for "is this id a ticket": live in accord/tickets/, or archived as a name accord/archive/<id>.md in the snapshot's tree.
// Location in the archive means finished, never the status a file says, so an archived id is known and never blocks a dependant.
// The archived ids come from names only: nothing here reads an archived file, and no archived ticket joins snapshot.tickets.
import type { RepoSnapshot } from '../model/snapshot.js';

/** The folder finished tickets move to, with its trailing slash so a sibling that shares the prefix is not inside it. */
export const ARCHIVE_DIR = 'accord/archive/';

/** True for a repo-relative posix path inside the archive folder. */
export const isArchivePath = (path: string): boolean => path.startsWith(ARCHIVE_DIR);

const ARCHIVED_NAME = /^accord\/archive\/([^/]+)\.md$/;

// Keyed by the snapshot object: one scan of the tree per snapshot, however many readers ask.
const cache = new WeakMap<RepoSnapshot, ReadonlySet<string>>();

/** The ids named by `accord/archive/<id>.md` in the tree, minus any id that also has a live ticket: a live copy wins. */
export function archivedIds(snapshot: RepoSnapshot): ReadonlySet<string> {
  const known = cache.get(snapshot);
  if (known !== undefined) return known;
  const ids = new Set<string>();
  for (const path of snapshot.tree) {
    const id = ARCHIVED_NAME.exec(path)?.[1];
    if (id !== undefined && !Object.hasOwn(snapshot.tickets, id)) ids.add(id);
  }
  cache.set(snapshot, ids);
  return ids;
}

/** True when `id` is archived and has no live ticket. */
export const isArchivedId = (snapshot: RepoSnapshot, id: string): boolean => archivedIds(snapshot).has(id);

/** True when `id` names a ticket, live or archived. */
export const knownTicketId = (snapshot: RepoSnapshot, id: string): boolean => Object.hasOwn(snapshot.tickets, id) || isArchivedId(snapshot, id);
