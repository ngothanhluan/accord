// What a session's clean did by itself, and what it has already told, kept in the `accord` folder of this machine's git common folder, beside the holds file. Nothing here
// fails a session.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** The newest lines the log keeps. */
export const CLEAN_LOG_MAX = 200;
const LOG = 'clean.log';
const TOLD = 'told.json';
/** The most entries the told file holds; a larger one reads as nothing told. */
const TOLD_MAX = 2000;

/** A branch name, a folder name or git's words can carry a line break or a terminal escape: each control character is stored as a space. */
const plain = (line: string): string => line.replace(/\p{Cc}/gu, ' ');

/** The text of `file`, '' when there is none, undefined when it cannot be read. */
function textOf(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8');
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? '' : undefined;
  }
}

/** Temporary file, then rename, so a reader never sees half a file. A failed write never fails a session: false says it was not stored. */
function writeWhole(dir: string, name: string, text: string): boolean {
  const file = join(dir, name);
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(tmp, text);
    renameSync(tmp, file);
    return true;
  } catch {
    try {
      rmSync(tmp, { force: true });
    } catch {
      // the folder cannot be written at all
    }
    return false;
  }
}

/**
 * Adds `lines` to the log, oldest first, and drops the oldest past CLEAN_LOG_MAX, but never a line of this call: it can be the only record of the commit of a deleted branch,
 * so a run of more lines than that keeps them all until the next run. A line the log already holds moves to the newest place, so what stands at every session start takes
 * one entry and pushes no other out. With no line it writes nothing. False says the lines are not stored.
 */
export function appendCleanLog(accordDir: string, lines: readonly string[], now: Date): boolean {
  if (lines.length === 0) return true;
  const before = textOf(join(accordDir, LOG));
  if (before === undefined) return false;
  const added = new Set(lines.map(plain));
  const kept = before.split('\n').filter((l) => l !== '' && !added.has(l.slice(l.indexOf('\t') + 1)));
  const all = [...kept, ...[...added].map((l) => `${now.toISOString()}\t${l}`)];
  return writeWhole(accordDir, LOG, all.slice(-Math.max(CLEAN_LOG_MAX, added.size)).join('\n') + '\n');
}

/** The entries of the log, oldest first; a line with no tab is skipped, and a log that cannot be read is empty. */
export function readCleanLog(accordDir: string): { at: string; text: string }[] {
  return (textOf(join(accordDir, LOG)) ?? '').split('\n').flatMap((l) => {
    const tab = l.indexOf('\t');
    return tab < 0 ? [] : [{ at: l.slice(0, tab), text: l.slice(tab + 1) }];
  });
}

/** The state last told for each folder and branch. A file that is not an object of at most 2000 text values reads as nothing told, so its lines are told again. */
export function readTold(accordDir: string): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(accordDir, TOLD), 'utf8'));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const entries = Object.entries(parsed);
    return entries.length <= TOLD_MAX && entries.every((e): e is [string, string] => typeof e[1] === 'string') ? Object.fromEntries(entries) : {};
  } catch {
    return {};
  }
}

/** Writes `told` whole, its first 2000 entries; with nothing left to remember the file is removed. */
export function writeTold(accordDir: string, told: Record<string, string>): void {
  const entries = Object.entries(told).slice(0, TOLD_MAX);
  if (entries.length > 0) {
    writeWhole(accordDir, TOLD, JSON.stringify(Object.fromEntries(entries), null, 2) + '\n');
    return;
  }
  try {
    rmSync(join(accordDir, TOLD), { force: true });
  } catch {
    // a file that cannot be removed is read again, and at worst a line stays silent until its state changes
  }
}
