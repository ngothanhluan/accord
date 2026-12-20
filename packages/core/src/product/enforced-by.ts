// A conventions line may name the check that enforces it: `- <convention> — enforced by: <rule id, path or prose>`. This is the one definition of that line's shape and of
// the lint check that a path a line names exists. `accord conventions write`, `accord lint` and `accord audit` all read it, so a line is judged the same way wherever it is
// read. Pure: no I/O and no `node:` import; a target is compared as a string with the repository's path list and is never resolved or opened.
import type { Finding } from '../model/finding.js';
import type { RepoSnapshot } from '../model/snapshot.js';
import { CONVENTIONS_FILE, trimLineEnd, visibleLines } from './lines.js';

/** The one shape a line takes: `- <convention> — enforced by: <rule id, path or prose>`, a rule id being what the linter config calls the rule. */
export const ENFORCED_BY_LINE = /^- (.+) — enforced by: ([A-Za-z0-9@/._:-]+)$/u;

const BOM = new RegExp('^' + String.fromCharCode(0xfeff));
const EXTENSION = /\.[A-Za-z0-9]{1,5}$/;

/** One line that names a check, at its 1-based line number of the file; the word `prose` names no check and is left out. */
export interface EnforcedByLine {
  line: number;
  target: string;
}

/** The lines of a conventions file that name a check, in line order. A BOM and CRLF ends are read away, and a closed HTML comment hides what it covers. */
export function enforcedByLines(text: string): EnforcedByLine[] {
  const raw = text.replace(BOM, '').replace(/\r\n?/g, '\n').split('\n');
  const out: EnforcedByLine[] = [];
  visibleLines(raw).visible.forEach((shown, i) => {
    const match = ENFORCED_BY_LINE.exec(trimLineEnd(shown));
    if (match !== null && match[2] !== 'prose') out.push({ line: i + 1, target: match[2] });
  });
  return out;
}

/** What a target names: a linter rule, a path, a test file, or only prose; `bare` is a target written without a prefix, read the way it was before prefixes existed. */
export type EnforcedByKind = 'lint' | 'path' | 'test' | 'prose' | 'bare';

export interface EnforcedByTarget {
  kind: EnforcedByKind;
  value: string;
}

const TYPED_TARGET = /^(lint|path|test):(.+)$/u;

/**
 * The one reading of the token after `enforced by:`. The prefixes `lint:`, `path:` and `test:` name a linter rule id, a repository path and a test file path; the word `prose` names no check.
 * Any other token, including one with a colon of its own and a prefix with nothing after it, is `bare` with the token unchanged, so a line written before the prefixes existed reads as it did.
 */
export function enforcedByTarget(token: string): EnforcedByTarget {
  if (token === 'prose') return { kind: 'prose', value: 'prose' };
  const typed = TYPED_TARGET.exec(token);
  if (typed !== null) return { kind: typed[1] as 'lint' | 'path' | 'test', value: typed[2] };
  return { kind: 'bare', value: token };
}

/**
 * True when a target reads as a path: it starts `./`, ends `/`, or holds a `/` and its last segment ends in a dot and one to five letters or digits. A target starting `@` is a scoped rule id.
 * A target with no `/` is a path only when `paths` (the tracked paths of the repository) holds it: a rule id such as `ruff.E501` ends the way a file name does, so its shape alone cannot tell it from one.
 * The cost is that an untracked file named without a folder, such as `Makefile.am`, gets no missing-path warning; the audit then reports it as a rule id that names no rule, so it is still named once.
 * A rule id such as `no-restricted-imports`, `import/no-cycle` or `E501` is not a path, and only a linter's own config text can say whether it names a rule.
 */
export function looksLikePath(target: string, paths: ReadonlySet<string>): boolean {
  if (target.startsWith('@')) return false;
  if (target.startsWith('./') || target.endsWith('/')) return true;
  if (!target.includes('/')) return paths.has(target);
  return EXTENSION.test(target.slice(target.lastIndexOf('/') + 1));
}

/** True when `target` names a path of `paths` (a `./` start dropped), or, for a target ending `/`, a folder holding at least one of them. */
export function targetPresent(paths: ReadonlySet<string>, target: string): boolean {
  const wanted = target.startsWith('./') ? target.slice(2) : target;
  if (wanted.endsWith('/')) {
    for (const p of paths) if (p.startsWith(wanted)) return true;
    return false;
  }
  return paths.has(wanted);
}

/**
 * The lint check of `lint.conventions-enforced-by`: one draft per line whose path-shaped target is no path of the repository, at that line. A rule id is not judged here,
 * because lint holds no linter config text; the audit reports a rule id that names no rule. An absent file has none.
 */
export function conventionsEnforcedBy(snapshot: RepoSnapshot): Omit<Finding, 'level' | 'rule'>[] {
  if (!Object.hasOwn(snapshot.files, CONVENTIONS_FILE)) return [];
  const paths = new Set(snapshot.tree);
  const out: Omit<Finding, 'level' | 'rule'>[] = [];
  for (const { line, target } of enforcedByLines(snapshot.files[CONVENTIONS_FILE])) {
    const named = enforcedByTarget(target);
    // a rule id, a test file and prose are not judged here; an explicit path: target is a path whatever its shape, a bare target only when it reads as one
    if (named.kind === 'lint' || named.kind === 'test' || named.kind === 'prose') continue;
    if (named.kind === 'bare' && !looksLikePath(named.value, paths)) continue;
    if (targetPresent(paths, named.value)) continue;
    out.push({
      file: CONVENTIONS_FILE,
      line,
      reason: `the line says it is enforced by "${named.value}", and no file of the repository holds that path - fix: add the check, or correct the path on the line`,
    });
  }
  return out;
}
