// What a session's clean did by itself, kept in the `accord` folder of this machine's git common folder, beside the holds file. Nothing here fails a session.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** The newest lines the log keeps. */
export const CLEAN_LOG_MAX = 200;
const LOG = 'clean.log';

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

/** Temporary file, then rename, so a reader never sees half a file. A failed write is dropped: a log or a note of what was told never fails a session. */
function writeWhole(dir: string, name: string, text: string): void {
  const file = join(dir, name);
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(tmp, text);
    renameSync(tmp, file);
  } catch {
    try {
      rmSync(tmp, { force: true });
    } catch {
      // the folder cannot be written at all
    }
  }
}

/** Adds `lines` to the log, oldest first, and drops the oldest past CLEAN_LOG_MAX. With no line it writes nothing. */
export function appendCleanLog(accordDir: string, lines: readonly string[], now: Date): void {
  if (lines.length === 0) return;
  const before = textOf(join(accordDir, LOG));
  if (before === undefined) return;
  const all = [...before.split('\n').filter((l) => l !== ''), ...lines.map((l) => `${now.toISOString()}\t${plain(l)}`)];
  writeWhole(accordDir, LOG, all.slice(-CLEAN_LOG_MAX).join('\n') + '\n');
}

/** The entries of the log, oldest first; a line with no tab is skipped, and a log that cannot be read is empty. */
export function readCleanLog(accordDir: string): { at: string; text: string }[] {
  return (textOf(join(accordDir, LOG)) ?? '').split('\n').flatMap((l) => {
    const tab = l.indexOf('\t');
    return tab < 0 ? [] : [{ at: l.slice(0, tab), text: l.slice(tab + 1) }];
  });
}
