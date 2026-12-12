// The one host reader of accord/archive/. A finished ticket is moved there and no loader walk opens a file under it; a reader that names an archived ticket asks for exactly that
// ticket here, passes the texts as SnapshotInput.archive, and core parses them into snapshot.archive, never into the live tickets.
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ARCHIVE_DIR, SAFE_ID } from '@accord-dev/accord-core';

/** The text of a regular file, or undefined when it is absent, a link or not a file: the walkers read regular files only, and so does this. */
function regularText(path: string): string | undefined {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  return stat?.isFile() === true ? readFileSync(path, 'utf8') : undefined;
}

/**
 * The texts of `accord/archive/<id>.md` for each of `ids`, keyed by that repo-relative posix path; an id that is not archived has no key. An id that does not pass SAFE_ID is
 * skipped before any path is built, so a `parent:` or `depends_on:` value read from a hostile file can never name a file outside the archive.
 */
export function readArchived(root: string, ids: readonly string[]): Record<string, string> {
  const files: Record<string, string> = {};
  for (const id of ids) {
    if (!SAFE_ID.test(id)) continue;
    const path = ARCHIVE_DIR + id + '.md';
    const text = regularText(join(root, path));
    if (text !== undefined) files[path] = text;
  }
  return files;
}
