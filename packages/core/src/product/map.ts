// The system map: a picture of the repository for the person, written by a tool in the person's own session and committed under one fixed folder. Accord never reads that folder as accord text, never
// hands any of it to an agent, and never lets a refresh of it stale a ticket's review. Pure: no I/O and no `node:` import.

/** The fixed folder the committed map lives in. */
export const MAP_FOLDER = 'accord/map/';

/** True for a path inside the map folder: the folder with its slash, so `accord/map.md` and `accord/mapx/a.md` are not under it. */
export const underMapFolder = (path: string): boolean => path.startsWith(MAP_FOLDER);

/** The tools `map.tool` accepts. Only `none` (no system map) is accepted until a tool has been run on real repositories and chosen; the schema enum is this list. */
export const MAP_TOOLS: readonly string[] = ['none'];
