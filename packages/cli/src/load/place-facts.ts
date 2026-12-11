// Phase 10 D-14, 10-ac-21, T-10-07: whether each place a plan or approach finding answers `does not hold: <path>:<line>` exists in the working tree. The place comes from a record the planner writes, so it is read as untrusted: only
// a relative `/` path with no empty, `.` or `..` segment, no backslash and no control character, with no link on the way (every part is checked with `lstat`, so a link to a file or to a folder is neither a file nor a folder), that
// ends at a regular file with at least that many lines, exists. Reading stops after the cited line (and after PLACE_READ_CAP bytes), so a large file costs one line's worth of bytes. No git is spawned and nothing is written.
import { execFileSync } from 'node:child_process';
import { closeSync, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { APPROACH_ACCEPT_FROM, DOES_NOT_HOLD_FROM, approachRiskPlace, JUDGE_FROM, claimPinBefore, isSha, parseLedger, placeKey, placeKeyAt, workOf } from '@accord-dev/accord-core';
import type { RepoSnapshot } from '@accord-dev/accord-core';

/** The most bytes read to find a cited line; a file whose cited line lies further in is a place that does not exist. */
const PLACE_READ_CAP = 16 * 1024 * 1024;
const CHUNK = 64 * 1024;

/** True when `path` is a relative `/` path of plain segments: no empty, `.` or `..` segment, no backslash, no control character, no drive letter. */
function plainPath(path: string): boolean {
  if (path === '' || path.includes('\\') || /^[A-Za-z]:/.test(path)) return false;
  for (let i = 0; i < path.length; i++) if (path.charCodeAt(i) < 0x20 || path.charCodeAt(i) === 0x7f) return false;
  return path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

/** True when the file at `path` has a line `line` (1-based): `line` line breaks, or fewer and a last line with no break after it. Reads no further than that line. */
function hasLine(path: string, line: number): boolean {
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch {
    return false;
  }
  try {
    if (!fstatSync(fd).isFile()) return false;
    const buffer = Buffer.alloc(CHUNK);
    let breaks = 0;
    let read = 0;
    let last = 0;
    for (;;) {
      const n = readSync(fd, buffer, 0, CHUNK, null);
      if (n === 0) break;
      for (let i = 0; i < n; i++) if (buffer[i] === 10 && ++breaks >= line) return true;
      last = buffer[n - 1];
      read += n;
      if (read >= PLACE_READ_CAP) return false;
    }
    return read > 0 && last !== 10 && breaks + 1 >= line;
  } catch {
    return false;
  } finally {
    closeSync(fd);
  }
}

/** True when `file:line` names a line of a regular file inside the working tree at `root`, by a plain path with no link on the way. */
export function placeExists(root: string, file: string, line: number): boolean {
  if (!plainPath(file) || !Number.isSafeInteger(line) || line < 1) return false;
  const parts = file.split('/');
  for (let i = 0; i < parts.length; i++) {
    let found;
    try {
      found = lstatSync(join(root, ...parts.slice(0, i + 1)));
    } catch {
      return false;
    }
    if (i === parts.length - 1 ? !found.isFile() : !found.isDirectory()) return false; // lstat: a link is neither a file nor a folder
  }
  return hasLine(join(root, ...parts), line);
}

/**
 * True when `file:line` names a line of a regular file in the tree of commit `head`, by a plain path (git does not follow a link inside a tree path, and a link at the end is no regular file); false when it does not; undefined when
 * git cannot say (the commit is not in this clone, a shallow clone), so nothing is refused for a tree nobody could read. Reads no further than the file's size cap and writes nothing.
 */
export function placeExistsAtHead(root: string, head: string, file: string, line: number): boolean | undefined {
  if (!isSha(head) || !plainPath(file) || !Number.isSafeInteger(line) || line < 1) return isSha(head) ? false : undefined;
  const git = (args: string[]): string => execFileSync('git', ['-c', 'core.quotePath=false', ...args], { cwd: root, encoding: 'latin1', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: PLACE_READ_CAP + 1024 });
  try {
    git(['cat-file', '-e', `${head}^{commit}`]);
    const entry = git(['ls-tree', '-z', head, '--', file]).split('\0')[0];
    const found = /^(100644|100755) blob ([0-9a-f]{40,64})\t/.exec(entry);
    if (found === null) return false;
    // a blob over the read cap is read no further: the place is refused, as a line past the cap was in the working tree, not passed as unread
    if (Number(git(['cat-file', '-s', found[2]]).trim()) > PLACE_READ_CAP) return false;
    const text = git(['cat-file', 'blob', found[2]]);
    const breaks = text.split('\n').length - 1;
    return text.length > 0 && (breaks >= line || (!text.endsWith('\n') && breaks + 1 >= line));
  } catch {
    return undefined;
  }
}

/**
 * `snapshot` with `places[id]` set for every place the approach and plan records of ticket `id` cite in a `does not hold` answer (Phase 10 D-14), the review record cites in a `dropped by judge:` state (D-11) and in an `Approach risk <r>.<n>:` answer (GitHub #521), each `<path>:<line>`
 * mapped to whether it exists in the working tree at `root`; or `snapshot` itself for a ticket claimed before all three cut-offs (it reads the segment as an open finding, or as a line it cannot read, and needs no fact) and for a ticket
 * whose records cite no place. Core reads the fact in round/answers.ts, round/judge.ts and round/approach-risk.ts.
 */
function placeFactsOf(root: string, snapshot: RepoSnapshot, id: string): RepoSnapshot {
  if (!Object.hasOwn(snapshot.tickets, id)) return snapshot;
  const notHeldOn = !claimPinBefore(snapshot, id, DOES_NOT_HOLD_FROM);
  const droppedOn = !claimPinBefore(snapshot, id, JUDGE_FROM);
  const approachOn = !claimPinBefore(snapshot, id, APPROACH_ACCEPT_FROM);
  if (!notHeldOn && !droppedOn && !approachOn) return snapshot;
  const work = workOf(snapshot, id);
  const facts = new Map<string, boolean>();
  const cite = (file: string, line: number): void => {
    const key = placeKey(file, line);
    if (!facts.has(key)) facts.set(key, placeExists(root, file, line));
  };
  if (notHeldOn) {
    for (const rec of [work?.approachRounds, work?.planRounds]) {
      for (const cycle of rec?.cycles ?? []) {
        for (const round of cycle.rounds) {
          for (const f of round.findings) if (f.state === 'notHeld' && f.notHeld !== undefined) cite(f.notHeld.file, f.notHeld.line);
        }
      }
    }
  }
  if (droppedOn) {
    for (const cycle of work?.rounds?.cycles ?? []) {
      for (const round of cycle.rounds) {
        for (const f of round.findings) if (f.state === 'dropped' && f.dropped !== undefined) cite(f.dropped.file, f.dropped.line);
      }
    }
  }
  if (approachOn) {
    // an approach-risk answer is read in the tree of the head of the round that recorded it, so a later fix that changes the file does not unwrite what the reviewer cited
    for (const cycle of work?.rounds?.cycles ?? []) {
      for (const round of cycle.rounds) {
        for (const a of round.approachRisks ?? []) {
          // keyed by the place the rule checks (approachRiskPlace: the last line of a range)
          const cited = approachRiskPlace(a.place);
          if (round.head === undefined || cited === undefined) continue;
          const { file, line } = cited;
          const key = placeKeyAt(round.head, file, line);
          const found = facts.has(key) ? undefined : placeExistsAtHead(root, round.head, file, line);
          if (found !== undefined) facts.set(key, found);
        }
      }
    }
  }
  if (facts.size === 0) return snapshot;
  return { ...snapshot, places: { ...snapshot.places, [id]: Object.fromEntries(facts) } };
}

/**
 * `snapshot` with `roundOneAccepts[id]` set to the owner's approach accepts the ledger held at the head of the first review round of ticket `id` (read with `git cat-file` at that commit), for a ticket claimed at or after
 * APPROACH_ACCEPT_FROM whose review record holds a round with a head; or `snapshot` itself, where every accept is asked of round 1. An accept the owner wrote after round 1 was recorded (the plan gate that asks it can be off, so
 * the first ask is at Done) is not one round 1's package could list, so the round-1 answer rule leaves it out and the ticket can pass. A head git cannot read is no fact.
 */
export function withRoundOneAccepts(root: string, snapshot: RepoSnapshot, id: string): RepoSnapshot {
  if (!Object.hasOwn(snapshot.tickets, id) || claimPinBefore(snapshot, id, APPROACH_ACCEPT_FROM)) return snapshot;
  const head = workOf(snapshot, id)?.rounds?.cycles[0]?.rounds[0]?.head;
  if (head === undefined || !isSha(head)) return snapshot;
  const path = `accord/tickets/${id}/ledger.md`;
  const git = (args: string[]): string => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: PLACE_READ_CAP });
  try {
    git(['cat-file', '-e', `${head}^{commit}`]);
    const text = git(['ls-tree', '-z', head, '--', path]) === '' ? '' : git(['cat-file', 'blob', `${head}:${path}`]);
    const keys = (parseLedger(path, text).ownerDecisions ?? []).filter((d) => d.kind === 'approach').map((d) => `${d.round}.${d.n}.${d.cycle}`);
    return { ...snapshot, roundOneAccepts: { ...snapshot.roundOneAccepts, [id]: keys } };
  } catch {
    return snapshot;
  }
}

/** `placeFactsOf` and `withRoundOneAccepts`: the facts about places and about when the owner's accepts were written, as `accord round` and `accord gate done` read them. */
export function withPlaceFacts(root: string, snapshot: RepoSnapshot, id: string): RepoSnapshot {
  return withRoundOneAccepts(root, placeFactsOf(root, snapshot, id), id);
}
