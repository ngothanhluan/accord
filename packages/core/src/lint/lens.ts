// Phase 11 D-05, 11-ac-5: lint.lens-file. A lens file a team writes wrongly would be a review check that goes missing without a word, so every problem `parseLens` returns is one error naming the file, the line
// where it can and the fix. Reads the snapshot only: the lens files kept at `accord/lenses/<name>.md` and, for the files that are no lens, the tree. One more finding is a warning, never an error: a lens whose
// `paths` all name another repository's paths is read correctly, but nothing in this repository's round or Done checks can tell that it ran there, so the file says so where the team reads it. A lens with
// a path of this repository too can be checked here, so it gets no such note.
import type { RepoSnapshot } from '../model/snapshot.js';
import { LENS_DIR, isLensFile, isRepoEntry, parseLens } from '../lens/spec.js';
import type { Draft } from './rules.js';

/** A placeholder that keeps an empty folder in git is no lens file and no mistake (Ruling R9). */
const KEEP = LENS_DIR + '.gitkeep';

/**
 * The lint check of `lint.lens-file`: one draft per lens-file problem, and one per file under the folder that is no lens (only `<name>.md` directly under it is read). A repository with no lens folder has none.
 * A lens whose kept `paths` are non-empty and every one a `<repository>:<path>` entry gets one more draft with a warning ceiling, so `accord lint` still exits 0 for it: the problems stay errors, this note is not
 * one. A lens with any path of this repository, an empty list or no paths gets none.
 */
export function lensFile(snapshot: RepoSnapshot): Draft[] {
  const out: Draft[] = [];
  for (const file of Object.keys(snapshot.files).sort()) {
    if (!isLensFile(file)) continue;
    const lens = parseLens(file, snapshot.files[file], snapshot.tree);
    for (const p of lens.problems) out.push({ file, ...(p.line === undefined ? {} : { line: p.line }), reason: p.reason });
    const others = lens.paths ?? [];
    if (others.length > 0 && others.every(isRepoEntry)) {
      const named = others.map((e) => `"${e}"`).join(', ');
      out.push({
        file,
        reason: `the paths of this lens name another repository: ${named}; accord review-package prints the lens for that repository's changes, but accord round and accord gate done do not check that it ran on them, so make sure the reviewer ran it`,
        ceiling: 'warning',
      });
    }
  }
  for (const file of snapshot.tree) {
    if (!file.startsWith(LENS_DIR) || isLensFile(file) || file === KEEP) continue;
    out.push({ file, reason: `${file} is ignored: only <name>.md directly under ${LENS_DIR} is a lens; rename it to <name>.md in that folder, or move it out of the folder` });
  }
  return out.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : (a.line ?? 0) - (b.line ?? 0)));
}
