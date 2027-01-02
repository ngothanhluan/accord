// `accord pr auto-start off` and `on`, a person's own switch for one clone: off leaves the lines of the pull requests that wait and takes away the start, so a session opened for other work stays with that work
// without the team changing anything. The marker `<git common dir>/accord-auto-start-off` is the whole switch: it covers every worktree of the clone and no file git tracks is read or written. It only ever
// turns down, so nothing here reads or changes `review.auto_start`.
import { existsSync, rmSync } from 'node:fs';
import { autoStartMarkerPath, hooksElsewhere, writeAtomic } from '../load/gitdir.js';
import type { OffIo } from './off.js';

export type AutoStartState = 'off' | 'on';

const shown = (p: string): string => p.replace(/\\/g, '/');
const oneLine = (e: unknown): string => String((e as Error).message ?? e).split('\n')[0] as string;

export function prAutoStart(io: OffIo, state: AutoStartState): number {
  const name = `accord pr auto-start ${state}`;
  // the same refusal as `accord off`: a marker written in a nested repository without accord/ is one no hook reads
  const around = hooksElsewhere(io.root);
  if (around !== undefined) {
    io.stderr.write(`${name}: ${shown(io.root)} is a git repository without accord/, and its hooks follow the accord repository around it, so nothing was changed - run node .claude/accord.mjs pr auto-start ${state} in ${shown(around)}\n`);
    return 2;
  }
  const marker = autoStartMarkerPath(io.root);
  if (marker === undefined) {
    io.stderr.write(`${name}: cannot find the git folder of ${shown(io.root)}\n`);
    return 2;
  }
  const isThere = existsSync(marker);
  if (state === 'off') {
    if (isThere) {
      io.stdout.write('the automatic start is already off for you in this clone\n');
      return 0;
    }
    // `since` is only for a person who opens the file: nothing reads it back
    const failed = writeAtomic(marker, JSON.stringify({ since: new Date().toISOString() }, null, 2) + '\n');
    if (failed !== undefined) {
      io.stderr.write(`${name}: cannot write the marker ${shown(marker)}: ${failed}\n`);
      return 2;
    }
    io.stdout.write('the automatic start is off for you in this clone: a session names the pull requests that wait and starts none; node .claude/accord.mjs pr auto-start on switches it back\n');
    return 0;
  }
  if (!isThere) {
    io.stdout.write('the automatic start is not off for you in this clone\n');
    return 0;
  }
  try {
    rmSync(marker, { force: true });
  } catch (e) {
    io.stderr.write(`${name}: cannot remove the marker ${shown(marker)}: ${oneLine(e)}; the automatic start is still off for you in this clone, so try again\n`);
    return 2;
  }
  io.stdout.write('the automatic start is on again for you in this clone; review.auto_start of the team still applies\n');
  return 0;
}
