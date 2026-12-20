import { closeSync, existsSync, linkSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';

/** What `takeLock` returns: the lock is held by this run (`release` removes it), or another run holds it (`held`, with its pid when the file names one). */
export type TakenLock = { release(): void } | { held: true; pid?: number };

/**
 * Whether a lock is left over: older than `staleMs` (a lock that lives seconds is never this old), or naming a pid that no longer runs. A lock with no readable pid is judged by age alone.
 * The age is compared with `>`, so a lock exactly `staleMs` old is still live.
 */
export function staleLock(o: { pid: number | undefined; ageMs: number; staleMs: number; alive: (pid: number) => boolean }): boolean {
  if (o.ageMs > o.staleMs) return true;
  return o.pid !== undefined && Number.isInteger(o.pid) && o.pid > 0 && !o.alive(o.pid);
}

/** Whether a process with this pid runs: `ESRCH` is gone, `EPERM` is a live process of another user, no error is live. */
export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

function readLock(file: string): { text: string; pid: number | undefined } | undefined {
  try {
    const text = readFileSync(file, 'utf8');
    const pid = Number.parseInt(text.trim(), 10);
    return { text, pid: Number.isInteger(pid) && pid > 0 ? pid : undefined };
  } catch {
    return undefined;
  }
}

function tryCreate(file: string): { release(): void } | undefined {
  let fd: number;
  try {
    fd = openSync(file, 'wx');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return undefined;
    throw e;
  }
  try {
    writeFileSync(fd, String(process.pid));
  } catch (e) {
    closeSync(fd);
    rmSync(file, { force: true });
    throw e;
  }
  return {
    release: () => {
      closeSync(fd);
      // a run that outlived the age bound may have had its lock taken over as stale: the file then holds the new owner's pid and is not this run's to remove
      if (readLock(file)?.text === String(process.pid)) rmSync(file, { force: true });
    },
  };
}

let asides = 0;

/** Moves `file` to a name no other run uses. The rename is atomic, so of several runs that mean to remove one lock exactly one moves it; the others find it gone. */
function moveAside(file: string): { moved: string; text: string | undefined } | undefined {
  const moved = `${file}.stale-${process.pid}-${Date.now().toString(36)}-${asides++}`;
  try {
    renameSync(file, moved);
  } catch {
    return undefined;
  }
  return { moved, text: readLock(moved)?.text };
}

/** Puts a lock moved aside by mistake back, without replacing a lock another run has made since: a hard link fails when the name is taken, where a rename would overwrite it. */
function putBack(moved: string, file: string): void {
  try {
    linkSync(moved, file);
  } catch (e) {
    // a filesystem without hard links: a rename is the next best, tried only while the name is free
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST' && !existsSync(file)) {
      try {
        renameSync(moved, file);
        return;
      } catch {
        // the lock stays moved aside and is removed below; the next run takes the file
      }
    }
  }
  rmSync(moved, { force: true });
}

/**
 * A lock file created exclusively, holding this run's pid. A lock that exists is judged by both its pid and its age: a run killed between taking the lock and removing it leaves a file nobody removes, and a pid
 * alone is not enough because a pid can be reused (on Windows a dead run's pid soon names an unrelated process and reads as alive), so the age bound ends a lock whatever its pid says. A stale lock is moved aside
 * by an atomic rename, which one run wins, and is deleted only when the moved file holds the text just read; a lock another run made in the meantime is put back and counts as held. Then the exclusive open is
 * tried once more. A run removes its own lock on release only while the file still holds its pid. A missing or unreadable modification time reads as age 0, so the lock stays live rather than being removed on a guess.
 */
export function takeLock(file: string, staleMs: number): TakenLock {
  for (let attempt = 0; attempt < 2; attempt++) {
    const made = tryCreate(file);
    if (made !== undefined) return made;
    const seen = readLock(file);
    if (seen === undefined) continue;
    const mtime = statSync(file, { throwIfNoEntry: false })?.mtimeMs;
    const ageMs = mtime === undefined || !Number.isFinite(mtime) ? 0 : Math.max(0, Date.now() - mtime);
    if (!staleLock({ pid: seen.pid, ageMs, staleMs, alive: pidAlive })) return { held: true, ...(seen.pid === undefined ? {} : { pid: seen.pid }) };
    const aside = moveAside(file);
    if (aside === undefined) continue;
    if (aside.text === seen.text) rmSync(aside.moved, { force: true });
    else putBack(aside.moved, file);
  }
  const last = readLock(file);
  return { held: true, ...(last?.pid === undefined ? {} : { pid: last.pid }) };
}

/** A holds lock older than this is left over whatever its pid says; no accord command holds the holds file for two minutes. */
export const HOLDS_LOCK_STALE_MS = 120_000;

/**
 * Runs `fn` with `<dir>/holds.lock` held, the one lock that guards the holds file, the worktree record, the slice record, the repository paths and the scout store, so no two accord commands write them at once.
 * The lock is taken through `takeLock`, which judges a lock that exists by its pid and by its age: a command killed between taking the lock and removing it leaves a file nobody removes, and the next command takes it
 * over once the pid is gone or the file is older than `HOLDS_LOCK_STALE_MS`. A lock held by a live, young command is waited for about two seconds and then refused with the sentence every accord command has printed,
 * the path always with forward slashes. `fail` builds the error a caller wants thrown (a command passes one that exits 2); without it a plain Error is thrown. The lock is removed when `fn` returns or throws.
 */
export function withHoldsLock<T>(dir: string, fn: (dir: string) => T, fail?: (message: string, cause: unknown) => Error): T {
  mkdirSync(dir, { recursive: true });
  const lock = (dir + '/holds.lock').replace(/\\/g, '/');
  const stop = Date.now() + 2000;
  let taken = takeLock(lock, HOLDS_LOCK_STALE_MS);
  while (!('release' in taken)) {
    if (Date.now() > stop) {
      const message = 'the hold file is locked by another accord command: ' + lock + ' - if none is running, delete that file';
      const cause = new Error(taken.pid === undefined ? 'the lock file exists' : 'the lock file names pid ' + taken.pid);
      throw fail === undefined ? new Error(message, { cause }) : fail(message, cause);
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    taken = takeLock(lock, HOLDS_LOCK_STALE_MS);
  }
  try {
    return fn(dir);
  } finally {
    taken.release();
  }
}
