import { closeSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';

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
      rmSync(file, { force: true });
    },
  };
}

/**
 * A lock file created exclusively, holding this run's pid. A lock that exists is judged by both its pid and its age: a run killed between taking the lock and removing it leaves a file nobody removes, and a pid
 * alone is not enough because a pid can be reused (on Windows a dead run's pid soon names an unrelated process and reads as alive), so the age bound ends a lock whatever its pid says. A stale lock is removed
 * only when the file still holds the text just read, then the exclusive open is tried once more; two runs that judge one lock stale race only for that open, which the exclusive create settles. A missing or
 * unreadable modification time reads as age 0, so the lock stays live rather than being removed on a guess.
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
    if (readLock(file)?.text !== seen.text) continue;
    rmSync(file, { force: true });
  }
  const last = readLock(file);
  return { held: true, ...(last?.pid === undefined ? {} : { pid: last.pid }) };
}
