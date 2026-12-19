// Phase 11 D-04, D-05, D-06: a team lens is a checklist a team writes at `accord/lenses/<name>.md`, optionally with `paths:` (the security file's entry forms) and an `on_finding:` mode. The CLI, never a
// model, decides which lenses a review package names: this file reads one lens file and matches it against the changed paths of a package. Pure: the host reads the files and the diff.
import { GLOB_ENTRY, GLOB_ENTRY_REASON, unmatchableEntry } from '../security/entry.js';
import { pathEntryMatches } from '../security/match.js';
import { loadFrontmatter, normaliseText, splitFrontmatter } from '../load/frontmatter.js';
import { templates } from '../generated/templates.js';

/** The folder of lens files, directly under which each `<name>.md` is one lens. */
export const LENS_DIR = 'accord/lenses/';

/** A lens file is `<name>.md` directly under the lens folder; a file deeper down or of another type is no lens. */
export const isLensFile = (path: string): boolean => path.startsWith(LENS_DIR) && /^[^/]+[.]md$/.test(path.slice(LENS_DIR.length));

/** The lenses accord's own review roles run; a team lens may not take one of these names. */
export const BUILT_IN_LENS_NAMES = ['intent', 'quality', 'security', 'integration', 'both', 'ui', 'smell', 'adversarial', 'slice-integration'] as const;

/** What a finding of the lens does (D-06): `block` stops the round, `ask` puts the finding to the owner, `warn` records it. */
export type LensMode = 'block' | 'ask' | 'warn';

export interface LensProblem {
  /** The file line, when the reader can name one. */
  line?: number;
  reason: string;
}

export interface LensFile {
  /** The file stem. */
  name: string;
  /** The entries of `paths:`; absent when the lens has none (it runs on every package) or when its frontmatter did not read. */
  paths?: string[];
  /** `on_finding:`, `ask` when absent or unreadable (D-06). */
  mode: LensMode;
  /** Set when the frontmatter did not read and `mode` is the value of a readable `on_finding: block` or `on_finding: ask` line; a ticket claimed before the recovery keeps `ask` (lensModeFor). */
  modeRecovered?: true;
  /** The checklist: the text after the frontmatter block. */
  body: string;
  problems: LensProblem[];
}

/** What a lens file's frontmatter may hold, as the fix every frontmatter problem names. */
const KEYS_FIX = 'a lens file may hold only paths (a list of repository paths) and on_finding (block, ask or warn)';

/** The part of one other repository a package carries: its name and the paths its diff changed. */
export interface OtherChange {
  name: string;
  changed: string[];
}

const NEWLINE = /\n/;

/** A line of an unreadable frontmatter that still says `on_finding: block` or `on_finding: ask`, with an optional trailing comment. */
const RECOVERED_MODE = /^\s*on_finding\s*:\s*(block|ask)\s*(#.*)?$/;

const stemOf = (path: string): string => {
  const file = path.slice(path.lastIndexOf('/') + 1);
  return file.endsWith('.md') ? file.slice(0, -3) : file;
};

/** The lens name rule: lower-case letters, digits and dashes, starting with a letter or a digit. */
const NAME = /^[a-z0-9][a-z0-9-]*$/;

/**
 * WR-02: whether a lens file's name is one a review round can run: `Lens: <name> ran` and `accord review-package --lens <name>` both take only the name rule. A lens named otherwise is neither printed in a
 * package nor required of a round (it could never be recorded or dispatched); `lint.lens-file` is the one place that reports it.
 */
export const isRunnableLens = (lens: Pick<LensFile, 'name'>): boolean => NAME.test(lens.name);

/** The problems of the `paths:` entries: the security file's rules (shared, never a second set), applied to the path part of an entry, with the line of the entry where it can be found. */
function entryProblems(paths: string[], lines: string[], bodyOffset: number, tree?: readonly string[]): LensProblem[] {
  const out: LensProblem[] = [];
  const inFrontmatter = lines.slice(0, Math.max(bodyOffset - 1, 0));
  const keyLine = inFrontmatter.findIndex((l) => /^\s*paths\s*:/.test(l)) + 1;
  let known: Set<string> | undefined; // the folders of the tree, built once and only when an entry ends without a /
  const isFolder = (entry: string): boolean => {
    if (tree === undefined || entry.endsWith('/')) return false;
    known ??= new Set(tree.flatMap((p) => p.toLowerCase().split('/').slice(0, -1).map((_, n, dirs) => dirs.slice(0, n + 1).join('/'))));
    return known.has(entry.toLowerCase());
  };
  for (const entry of paths) {
    const r = REPO_ENTRY.exec(entry);
    const rest = r === null ? entry : r[2];
    let reason = GLOB_ENTRY.test(rest) ? `the path entry "${entry}" ${GLOB_ENTRY_REASON}` : unmatchableEntry(rest, entry);
    // WR-03: the matcher (the security file's, shared) reads only an entry ending in / as a folder, so `src/db` matches the one path `src/db` and a lens meant for the folder is never printed. Only an entry of this
    // repository is checked, against the tree the host gave (the folders any tracked path lies under); the matcher itself is not changed, so both files read an entry the same way.
    if (reason === undefined && r === null && isFolder(rest)) {
      reason = `the path entry "${entry}" is a folder in this repository, and an entry matches a folder only when it ends in /, so this lens would never be printed for a change under it; write ${entry}/`;
    }
    if (reason === undefined) continue;
    const at = inFrontmatter.findIndex((l, n) => n > 0 && l.includes(entry)) + 1;
    const line = at > 0 ? at : keyLine > 0 ? keyLine : undefined;
    out.push({ ...(line === undefined ? {} : { line }), reason });
  }
  return out;
}

/**
 * Read one lens file. Never throws: a file that does not read well gives its reasons in `problems`, each naming the fix, and `accord lint` reports them (lint.lens-file). It still runs on every package rather
 * than silently not at all: a frontmatter that does not read, or a `paths:` entry that can never match, gives no `paths` and mode `ask`. A file with no frontmatter block is a lens with no paths. The name
 * must match the name rule and may not be a built-in lens (BUILT_IN_LENS_NAMES). Ruling R8: no checklist line starts with `#`, so a lens cannot open a heading inside the package; the body is not empty.
 * With `tree` (the repository's tracked paths, which only lint.lens-file gives) an entry of this repository that names a folder without the trailing / is a problem too (WR-03).
 * An unreadable frontmatter that still holds a plain `on_finding: block` or `on_finding: ask` line keeps that mode and sets `modeRecovered`, so a typo elsewhere does not silently lower a blocking lens; the last such line wins.
 */
export function parseLens(path: string, text: string, tree?: readonly string[]): LensFile {
  const name = stemOf(path);
  const split = splitFrontmatter(text);
  const lines = normaliseText(text).split(NEWLINE);
  const problems: LensProblem[] = [];
  if (!NAME.test(name)) problems.push({ reason: `the lens name "${name}" (the file name without .md) must match ^[a-z0-9][a-z0-9-]*$; rename the file with lower-case letters, digits and dashes` });
  else if ((BUILT_IN_LENS_NAMES as readonly string[]).includes(name)) {
    problems.push({ reason: `the lens name "${name}" is one of accord's own review lenses (${BUILT_IN_LENS_NAMES.join(', ')}); rename the file` });
  }
  let paths: string[] | undefined;
  let mode: LensMode = 'ask';
  let modeRecovered = false;
  // no block, or a block with nothing in it (blank lines and comments), is a lens with no paths
  if (split.yaml !== null && !split.yaml.split(NEWLINE).every((l) => l.trim() === '' || l.trim().startsWith('#'))) {
    const loaded = loadFrontmatter<{ paths?: string[]; on_finding?: LensMode }>(path, text, 'lens');
    if (loaded.value === undefined) {
      // a typo elsewhere in the frontmatter must not turn a lens the team wrote as blocking into an asking one with no word: the one readable on_finding line is kept
      for (const l of split.yaml.split(NEWLINE)) {
        const m = RECOVERED_MODE.exec(l);
        if (m !== null) {
          mode = m[1] as LensMode;
          modeRecovered = true;
        }
      }
      // the fix goes with every reason: the schema's own text ("must NOT have additional properties") names neither the key nor what a lens file may hold
      for (const f of loaded.findings) {
        if (f.rule === 'load.yaml-syntax') problems.push({ line: f.line, reason: f.reason });
        else {
          const key = f.line === undefined ? undefined : /^\s*([A-Za-z0-9_-]+)\s*:/.exec(lines[f.line - 1] ?? '')?.[1];
          problems.push({ line: f.line, reason: `${key === undefined ? '' : `the key "${key}": `}${f.reason}; ${KEYS_FIX}` });
        }
      }
    } else {
      mode = loaded.value.on_finding ?? 'ask';
      const bad = loaded.value.paths === undefined ? [] : entryProblems(loaded.value.paths, lines, split.bodyOffset, tree);
      problems.push(...bad);
      if (bad.length === 0) paths = loaded.value.paths;
    }
  }
  if (split.body.trim() === '') problems.push({ line: Math.max(split.bodyOffset, 1), reason: 'the checklist is empty: write one check per list item after the frontmatter' });
  split.body.split(NEWLINE).forEach((l, n) => {
    if (l.trimStart().startsWith('#')) problems.push({ line: split.bodyOffset + n + 1, reason: 'a checklist line starts with #, which would open a heading inside the review package: write the check as a list item ("- ...")' });
  });
  problems.sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
  return { name, ...(paths === undefined ? {} : { paths }), mode, ...(modeRecovered ? { modeRecovered: true as const } : {}), body: split.body, problems };
}

/** An entry `<repository>:<path>` names another repository (a repository name never holds a `/`, a `\` or a `:`); anything else is a path of this one. */
const REPO_ENTRY = /^([A-Za-z0-9][A-Za-z0-9._-]*):(.+)$/;

/**
 * Whether a `paths` entry is `<repository>:<path>`, a path of another repository. review-package prints such a lens for that repository's changes, while the round and Done checks receive only this
 * repository's changes, so nothing checks that the lens ran there. Matching, the package note and the lint note all read an entry through this one function.
 */
export function isRepoEntry(entry: string): boolean {
  return REPO_ENTRY.test(entry);
}

/**
 * D-05: whether `lens` runs for a package whose diff changed `changed` (this repository's paths) and `others` (each other repository's). A lens with no `paths` runs always. An entry matches by the
 * security file's matcher; an entry with a `<name>:` prefix is tried only against the paths of that repository, and a plain entry only against this repository's.
 */
export function lensMatches(lens: LensFile, changed: string[], others: OtherChange[]): boolean {
  if (lens.paths === undefined) return true;
  return lens.paths.some((entry) => {
    if (!isRepoEntry(entry)) return changed.some((p) => pathEntryMatches(entry, p));
    const r = REPO_ENTRY.exec(entry) as RegExpExecArray;
    const other = others.find((o) => o.name === r[1]);
    return other !== undefined && other.changed.some((p) => pathEntryMatches(r[2], p));
  });
}

/** Code point order of the name, so the list is the same on every runtime. */
const byName = (a: LensFile, b: LensFile): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/**
 * Phase 11 D-08, Ruling R18: the built-in `ui` lens, the checklist of `templates/lens-ui.md` (core data, never a scaffolded repository file), run on every `ui: true` ticket. It is read through the same parser as a
 * team lens under the stem `lens-ui`, because the name `ui` is a built-in one that `parseLens` refuses for a file; the lens is then named `ui`. No `paths`, mode `block`, and no problem: it is shipped text.
 */
export const UI_LENS: LensFile = { ...parseLens(`${LENS_DIR}lens-ui.md`, templates['lens-ui.md']), name: 'ui' };

/**
 * Phase 10.1.1 D-18 and its ruleset Ruling: the built-in `smell` lens, the wider code-smell checklist of `templates/lens-smell.md` (core data, never a scaffolded repository file), run on every lane M, L or P ticket
 * claimed at or after SMELL_LENS_FROM (the host decides that through claimPinBefore; this file holds no pin). Read through the same parser as a team lens under the stem `lens-smell`, because the name `smell` is a built-in one
 * that `parseLens` refuses for a file; the lens is then named `smell`. No `paths`, mode `block`, and no problem: it is shipped text.
 */
export const SMELL_LENS: LensFile = { ...parseLens(`${LENS_DIR}lens-smell.md`, templates['lens-smell.md']), name: 'smell' };

/**
 * GitHub #520: the built-in `adversarial` lens, the critic's stance applied to the built code, from `templates/lens-adversarial.md` (core data, never a scaffolded repository file). It runs once per ticket, in the
 * final review of a lane M, L or P ticket claimed at or after ADVERSARIAL_LENS_FROM (the host decides that through claimPinBefore; this file holds no pin), and its findings go to the owner (`on_finding: ask`). Read
 * through the same parser as a team lens under the stem `lens-adversarial`, because the name `adversarial` is a built-in one that `parseLens` refuses for a file; the lens is then named `adversarial`. No `paths`, and no problem: it is shipped text.
 */
export const ADVERSARIAL_LENS: LensFile = { ...parseLens(`${LENS_DIR}lens-adversarial.md`, templates['lens-adversarial.md']), name: 'adversarial' };

/**
 * GitHub #523 (item 3): the built-in `slice-integration` lens, the checklist of `templates/lens-slice-integration.md` (core data, never a scaffolded repository file). It runs in round 1 of slice 2 or later of a sliced lane M, L
 * or P ticket claimed at or after SLICE_CHECKS_FROM (the host decides that through claimPinBefore; this file holds no pin) when that slice changed a file an earlier slice delivered, and its findings block as any built-in finding does
 * (`on_finding: block`). Read through the same parser as a team lens under the stem `lens-slice-integration`, because the name `slice-integration` is a built-in one that `parseLens` refuses for a file; the lens is then named
 * `slice-integration`. No `paths`, and no problem: it is shipped text.
 */
export const SLICE_INTEGRATION_LENS: LensFile = { ...parseLens(`${LENS_DIR}lens-slice-integration.md`, templates['lens-slice-integration.md']), name: 'slice-integration' };

/**
 * D-04, Ruling R5: the lenses a package of a ticket in `lane` names: those of `lenses` that match, in name order; none for lane S (it has no dispatched reviewer), lane R or a ticket with no lane. D-08, Ruling R18:
 * with `ui` true the built-in UI_LENS comes first, and D-18: with `smell` true the built-in SMELL_LENS follows it; with `adversarial` true the built-in ADVERSARIAL_LENS follows those, and with `sliceIntegration` true the built-in SLICE_INTEGRATION_LENS follows it, before the team lenses. A file of
 * `lenses` named `ui`, `smell`, `adversarial` or `slice-integration` (a lint error) is never run, so no repository text replaces or weakens a built-in checklist.
 */
export function lensesFor(lenses: LensFile[], at: { lane: string | undefined; changed: string[]; others: OtherChange[]; ui?: boolean; smell?: boolean; adversarial?: boolean; sliceIntegration?: boolean }): LensFile[] {
  if (at.lane !== 'M' && at.lane !== 'L' && at.lane !== 'P') return [];
  const builtIn = [UI_LENS.name, SMELL_LENS.name, ADVERSARIAL_LENS.name, SLICE_INTEGRATION_LENS.name];
  const team = lenses.filter((l) => !builtIn.includes(l.name) && isRunnableLens(l) && lensMatches(l, at.changed, at.others)).sort(byName);
  return [...(at.ui === true ? [UI_LENS] : []), ...(at.smell === true ? [SMELL_LENS] : []), ...(at.adversarial === true ? [ADVERSARIAL_LENS] : []), ...(at.sliceIntegration === true ? [SLICE_INTEGRATION_LENS] : []), ...team];
}
