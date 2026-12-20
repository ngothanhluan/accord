// One reader for a place in a round record: a finding's location, a fix's checked places, a place answer and a judge drop all read their `<path>[:<line>]` through splitPlace. Pure string work.
import { REPO_NAME } from '../load/work.js';

/** A place as a record names it: the repository (absent for this one), the path inside it, and the line or line range when one is given. */
export interface Place {
  repo?: string;
  path: string;
  line?: number;
  end?: number;
}

// The two spellings of the part after an optional `<name>:`. `place` (a fix place, an answer, a drop): the path is backticked or holds no white space, comma, backtick or colon, and the line is one number. `location` (a
// finding's own location): the path may hold any text and a colon, and the line may be a range. Both end at the end of the text.
const PLACE_FORM = /^(?:`([^`]+)`|([^\s,`:]+))(?::([1-9][0-9]*))?$/;
const LOCATION_FORM = /^(?:`([^`]+)`|([^\s`](?:.*?[^\s`])?))(?::([1-9][0-9]*)(?:-([1-9][0-9]*))?)?$/;
// `<name>:<rest>`; a rest that starts with a separator is a URL or an absolute path, never a path in a repository.
const PREFIXED = /^([a-z][a-z0-9-]+):([^\s/\\].*)$/;
// A rest that is only a line number or a line range: the whole text is then a bare `<path>:<line>` whose path happens to look like a name.
const LINE_ONLY = /^[1-9][0-9]*(?:-[1-9][0-9]*)?$/;

function bare(text: string, form: 'place' | 'location'): Place | undefined {
  const m = (form === 'place' ? PLACE_FORM : LOCATION_FORM).exec(text);
  if (m === null) return undefined;
  const path = m[1] ?? m[2];
  return {
    path,
    ...(m[3] === undefined ? {} : { line: Number(m[3]) }),
    ...(form === 'location' && m[4] !== undefined ? { end: Number(m[4]) } : {}),
  };
}

/** A path inside a repository: relative, posix, with no empty, `.` or `..` segment and no backslash (the rule splitRepoPath applies to a plan task's path). */
const insideRepo = (path: string): boolean => !path.includes('\\') && !path.startsWith('/') && !path.split('/').some((seg) => seg === '' || seg === '.' || seg === '..');

/**
 * The place a record text names, or undefined when it is none. The forms are `<path>`, `<path>:<line>` and, since a record can name the sibling repository of a slice, `<name>:<path>` and `<name>:<path>:<line>`.
 * The name is two or more lower-case ASCII letters, digits and hyphens, starting with a letter, so `Web:src/a.ts` and a drive such as `C:/src/a.ts` or `c:src/a.ts` are never a repository; a path that is not inside
 * the repository (`web:src/../x`, `web:/etc/x`, `web:src\a.ts`) is not a repository place either, and then only the `location` form reads the whole text as one bare path, as it always did. `<name>:<number>` stays the
 * path `<name>` at that line. `form` is `place` for a fix place or an answer and `location` for a finding's own location.
 */
export function splitPlace(text: string, form: 'place' | 'location' = 'place'): Place | undefined {
  const prefixed = PREFIXED.exec(text);
  if (prefixed !== null && REPO_NAME.test(prefixed[1]) && !LINE_ONLY.test(prefixed[2])) {
    const rest = bare(prefixed[2], form);
    if (rest !== undefined && insideRepo(rest.path)) return { repo: prefixed[1], ...rest };
  }
  return bare(text, form);
}

/** A place written as a record reads it back through splitPlace: the repository prefix when there is one, the path in backticks when it holds white space (or when `quote` asks for it), then the line. */
export function placeText(place: Place, quote = false): string {
  const path = quote || /[\s`,]/.test(place.path) ? '`' + place.path + '`' : place.path;
  return `${place.repo === undefined ? '' : place.repo + ':'}${path}${place.line === undefined ? '' : ':' + place.line}${place.end === undefined ? '' : '-' + place.end}`;
}
