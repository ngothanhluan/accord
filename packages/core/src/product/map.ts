// The system map: a picture of the repository for the person, written by a tool in the person's own session. The map is the configured tool's committed files and nothing else: accord never reads
// them as accord text, never hands any of them to an agent, and never lets a refresh of them stale a ticket's review, while every other path in the tool's folder is ordinary code to reviewers.
// Pure: no I/O and no `node:` import.
import type { RepoSnapshot } from '../model/snapshot.js';

/**
 * Where one tool keeps its map, as repository-relative patterns of three shapes: an exact path, a folder ending in `/` that holds everything under it, and a last segment `*<suffix>` whose star never
 * crosses a `/`. `committed` are the files a team commits and the map is made of; `generated` are the files the tool rebuilds, which may hold local paths and must not be committed.
 */
export interface MapLayout {
  folder: string;
  committed: readonly string[];
  generated: readonly string[];
  /** The file names the tool itself writes, as a test of a committed path's last segment: a path under another name is never the map. Absent: any name a pattern takes. */
  names?: RegExp;
}

const layout = (folder: string, committed: string[], generated: string[], names?: RegExp): MapLayout =>
  Object.freeze({ folder, committed: Object.freeze(committed), generated: Object.freeze(generated), ...(names === undefined ? {} : { names }) });

/**
 * The names floorplan writes in its folder: its fixed file names, and a description file named by the id of an architecture.json part, which floorplan's schema allows as letters, digits, `_`, `-`
 * and `.`, with `--<n>` added when describe.mjs splits a part. Floorplan does not check that an id is ASCII, so a letter is any Unicode letter.
 */
const FLOORPLAN_NAME = /^[\p{L}\p{N}_.-]+\.json$/u;

/**
 * Each accepted value of `map.tool` and its layout. With none no tool writes a map, so nothing is committed as one: no path is left out of a reviewer package or keeps a review, and accord/map/ is
 * only the folder the loader leaves unread. The floorplan lists copy the Committed and Generated lines of the chosen tool in docs/benchmark/phase-14-map-tools.md, which a test holds equal.
 */
export const MAP_LAYOUTS: Readonly<{ none: MapLayout; floorplan: MapLayout }> = Object.freeze({
  none: layout('accord/map/', [], []),
  floorplan: layout(
    'floorplan/',
    ['floorplan/architecture.json', 'floorplan/descriptions/*.json', 'floorplan/custom-flows.json'],
    ['floorplan/graph.json', 'floorplan/index.html', 'floorplan/*.mjs', 'floorplan/.cache/', 'floorplan/recent-work.json'],
    FLOORPLAN_NAME,
  ),
});

/** The tools `map.tool` accepts: the keys of the layouts. The schema enum is this list. */
export const MAP_TOOLS: readonly string[] = Object.freeze(Object.keys(MAP_LAYOUTS));

const accepted = (tool: string | undefined): tool is keyof typeof MAP_LAYOUTS => typeof tool === 'string' && Object.hasOwn(MAP_LAYOUTS, tool);

/** The layout of a configured value: its own entry for an accepted value, and the none layout for no value and for every value that is not accepted, so an invalid word never names a path outside accord/. */
export const mapLayout = (tool: string | undefined): MapLayout => (accepted(tool) ? MAP_LAYOUTS[tool] : MAP_LAYOUTS.none);

/** The layout the snapshot's config names. */
export const mapLayoutOf = (snapshot: RepoSnapshot): MapLayout => mapLayout(snapshot.config?.map?.tool);

/** True when a tool is set: an accepted value other than `none`. With none set, no map text, warning or step appears anywhere. */
export const mapEnabled = (tool: string | undefined): boolean => accepted(tool) && tool !== 'none';

/** True when the path matches the pattern, in the three shapes a layout uses; no glob library, so a shape nobody wrote is never accepted. */
export function mapPathMatches(path: string, pattern: string): boolean {
  if (pattern.endsWith('/')) return path.startsWith(pattern);
  const cut = pattern.lastIndexOf('/') + 1;
  const last = pattern.slice(cut);
  if (!last.startsWith('*')) return path === pattern;
  const dir = pattern.slice(0, cut);
  const suffix = last.slice(1);
  if (!path.startsWith(dir)) return false;
  const rest = path.slice(dir.length);
  return !rest.includes('/') && rest.length >= suffix.length && rest.endsWith(suffix);
}

/**
 * File names a build tool, a package manager, an editor, a host or a runtime finds by name and reads as its own settings wherever they sit, compared in lower case since a file system may not tell
 * case apart: a manifest that runs scripts on install, a workspace or project file a monorepo tool runs targets from, a compiler, runtime or host config, and every dot name. A committed pattern with
 * a star could take such a name, so a file named so is never the map and a reviewer reads it, and a package that git would hide it from refuses. Each line is a family, not one name: a `.config.json`
 * or `.settings.json` suffix, an `rc.json` suffix with or without its dot, and a family's prefix with any rest (`package*.json`, `tsconfig*.json`, `deno.json*`).
 */
const SETTINGS_NAME =
  /^(\..*|.*rc\.json|.*\.config\.json|.*\.settings\.json|.*\.code-workspace|(package|tsconfig|jsconfig|appsettings).*\.json|deno\.json.*|(project|workspace|angular|nx|turbo|lerna|biome|renovate|vercel|firebase|app|manifest|composer|global|nuget|launchsettings)\.jsonc?)$/;

/** The matcher of the map: true exactly for a path that matches one of the layout's committed patterns, whose file name the tool writes and is not a settings name. */
export const mapPathOf =
  (layout: MapLayout): ((path: string) => boolean) =>
  (path: string): boolean => {
    const name = path.slice(path.lastIndexOf('/') + 1);
    return (layout.names === undefined || layout.names.test(name)) && !SETTINGS_NAME.test(name.toLowerCase()) && layout.committed.some((pattern) => mapPathMatches(path, pattern));
  };

/**
 * A side of a change git reports by mode may leave a committed map path the map only as a regular file that is not executable (100644), or as no file (000000, the side of an add or a delete).
 * A symlink (120000), an executable (100755) or a submodule (160000) at a map path is never the map, so a reviewer sees it and it stales a review.
 */
export const plainMapMode = (mode: string): boolean => mode === '100644' || mode === '000000';

/** The matcher of the map less `odd`, the paths a change gave a mode `plainMapMode` refuses on either side; the matcher itself when there is none. */
export const plainMapPath = (isMapPath: (path: string) => boolean, odd: readonly string[] | undefined): ((path: string) => boolean) =>
  odd === undefined || odd.length === 0 ? isMapPath : (path: string): boolean => isMapPath(path) && !odd.includes(path);

const SPECIAL = new Set(['*', '?', '[', ']']);
/** A character meant literally in glob magic: a special one as its one-character class; never a backslash, which git for Windows reads as a path separator in a pathspec. */
const literal = (text: string): string => [...text].map((c) => (SPECIAL.has(c) ? `[${c}]` : c)).join('');

/**
 * One committed pattern as glob-magic text that selects the same paths the matcher accepts. A folder gets `**` added. A star pattern keeps its leading star, which never crosses a `/` in glob magic.
 * An exact path has its last character written as a one-character class, because git also selects every path under the plain text of a pathspec, and a branch can replace a map file with a directory
 * of that name; a last character that is special is already its class.
 */
function globOf(pattern: string): string {
  if (pattern.endsWith('/')) return literal(pattern) + '**';
  const cut = pattern.lastIndexOf('/') + 1;
  const last = pattern.slice(cut);
  if (last.startsWith('*')) return literal(pattern.slice(0, cut)) + '*' + literal(last.slice(1));
  const head = pattern.slice(0, -1);
  const end = pattern.slice(-1);
  return literal(head) + (SPECIAL.has(end) ? literal(end) : `[${end}]`);
}

/** The git pathspecs that select the layout's committed map paths. */
export const mapPathspecs = (layout: MapLayout): string[] => layout.committed.map((p) => ':(glob)' + globOf(p));

/** The git pathspecs that leave the layout's committed map paths out of a diff, a log or a count. */
export const mapExcludes = (layout: MapLayout): string[] => layout.committed.map((p) => ':(exclude,glob)' + globOf(p));

/** The lint check of a rebuilt map file: one draft per path of the tree that matches a generated pattern of the configured layout. With none, or no key, there is none. */
export function mapGenerated(snapshot: RepoSnapshot): { file: string; reason: string }[] {
  const { generated } = mapLayoutOf(snapshot);
  if (generated.length === 0) return [];
  return snapshot.tree
    .filter((path) => generated.some((pattern) => mapPathMatches(path, pattern)))
    .map((path) => ({
      file: path,
      reason: `the map file ${path} is rebuilt by the map tool and may hold local paths and the origin URL - fix: git rm --cached ${path}, and commit only the files the map setting lists`,
    }));
}

/** What the repository's history says of the map: `enabled` is true only when a tool is set, `folder` the configured tool's folder, `lastMapCommit` the last commit that changed a committed map file, `laterCommits` the commits since then that changed a path outside accord/ and outside the committed map files. */
export interface MapStaleInput {
  enabled: boolean;
  folder: string;
  lastMapCommit?: string;
  laterCommits: number;
}

/** A warning of the audit: the text and the one step that clears it. It never blocks anything. */
export interface MapStaleDraft {
  text: string;
  fix: string;
}

const fixOf = (folder: string): string =>
  `refresh the map with the tool's own update steps in your own session and commit the files the map setting lists under ${folder} in the pull request of a ticket; nothing is blocked`;

/** The stale-map warning, or undefined when no tool is set or the map is as new as the code. The main repository only: a ticket's changes in another repository are not counted. */
export function mapStale(input: MapStaleInput): MapStaleDraft | undefined {
  if (!input.enabled) return undefined;
  const fix = fixOf(input.folder);
  if (input.lastMapCommit === undefined) return { text: 'no map is committed under ' + input.folder + ' yet', fix };
  if (input.laterCommits <= 0) return undefined;
  const n = input.laterCommits;
  return { text: `the map was last committed at ${input.lastMapCommit} and ${n} ${n === 1 ? 'commit has' : 'commits have'} changed the repository outside accord/ since`, fix };
}
