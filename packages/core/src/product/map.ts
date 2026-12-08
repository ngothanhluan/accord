// The system map: a picture of the repository for the person, written by a tool in the person's own session and committed under one fixed folder. Accord never reads that folder as accord text, never
// hands any of it to an agent, and never lets a refresh of it stale a ticket's review. Pure: no I/O and no `node:` import.

/** The fixed folder the committed map lives in. */
export const MAP_FOLDER = 'accord/map/';

/** True for a path inside the map folder: the folder with its slash, so `accord/map.md` and `accord/mapx/a.md` are not under it. */
export const underMapFolder = (path: string): boolean => path.startsWith(MAP_FOLDER);

/** The tools `map.tool` accepts. Only `none` (no system map) is accepted until a tool has been run on real repositories and chosen; the schema enum is this list. */
export const MAP_TOOLS: readonly string[] = ['none'];

/** True when a tool is set: the key holds a word other than `none`. With none set, no map text, warning or step appears anywhere. */
export const mapEnabled = (tool: string | undefined): boolean => tool !== undefined && tool !== '' && tool !== 'none';

/** What the repository's history says of the map: `enabled` is true only when a tool is set, `lastMapCommit` the last commit that changed the map folder, `laterCommits` the commits since then that changed a path outside accord/. */
export interface MapStaleInput {
  enabled: boolean;
  lastMapCommit?: string;
  laterCommits: number;
}

/** A warning of the audit: the text and the one step that clears it. It never blocks anything. */
export interface MapStaleDraft {
  text: string;
  fix: string;
}

const FIX = 'refresh the map with the configured map tool in your own session and commit accord/map/ in the pull request of a ticket; nothing is blocked';

/** The stale-map warning, or undefined when no tool is set or the map is as new as the code. The main repository only: a ticket's changes in another repository are not counted. */
export function mapStale(input: MapStaleInput): MapStaleDraft | undefined {
  if (!input.enabled) return undefined;
  if (input.lastMapCommit === undefined) return { text: 'no map is committed under ' + MAP_FOLDER + ' yet', fix: FIX };
  if (input.laterCommits <= 0) return undefined;
  const n = input.laterCommits;
  return { text: `the map was last committed at ${input.lastMapCommit} and ${n} ${n === 1 ? 'commit has' : 'commits have'} changed the repository outside accord/ since`, fix: FIX };
}
