// Phase 9 D-11, D-09: the scout run records and scores of the last scored tickets with records, read from this repository's default ref only; nothing is pooled, written or sent. Run only when `accord dashboard
// --suggestions` asks (T-09-15): the pane and the default dashboard never come here. One `ls-tree` of `accord/tickets/`, one blob batch for the record files and one `log --diff-filter=A` for their add times, then
// `ticketScore` for the tickets with records that are done on the default ref, newest first, stopping once `SCOUT_SUGGEST_MIN` are scored.
import { execFileSync } from 'node:child_process';
import { parseScoutRun, SCOUT_RUN_MAX_BYTES, SCOUT_SUGGEST_MIN } from '@accord-dev/accord-core';
import type { ScoutRunRecord, ScoutTicketStats } from '@accord-dev/accord-core';
import { catBatch } from './fs.js';
import { ticketScore } from './scout-truth.js';

function git(root: string, args: readonly string[]): string {
  return execFileSync('git', ['--literal-pathspecs', ...args], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
  });
}

const RECORD_PATH = /^accord\/tickets\/([^/]+)\/scout-runs\/[^/]+\.json$/;

// `ls-tree -l` prints `<mode> blob <sha> <size>\t<path>`; the size is padded, and a commit (a submodule) has `-` and no match
const TREE_LINE = /^\d+ blob [0-9a-f]+ +(\d+)\t([\s\S]*)$/;

/**
 * The record files of `accord/tickets/` at `ref`, grouped by the folder's ticket id, in path order. Review WR-04 (T-09-08): the size comes from the tree, so a blob over `SCOUT_RUN_MAX_BYTES` is left out here, as a malformed
 * record is left out later, and is never read.
 */
function recordPaths(root: string, ref: string): Map<string, string[]> {
  const listing = git(root, ['ls-tree', '-r', '-z', '-l', '--end-of-options', ref, '--', 'accord/tickets/']);
  const byTicket = new Map<string, string[]>();
  for (const line of listing.split('\0')) {
    const row = TREE_LINE.exec(line);
    if (row === null || Number(row[1]) > SCOUT_RUN_MAX_BYTES) continue;
    const path = row[2] as string;
    const m = RECORD_PATH.exec(path);
    if (m === null) continue;
    byTicket.set(m[1], [...(byTicket.get(m[1]) ?? []), path]);
  }
  return byTicket;
}

/** The commit time (seconds) at which each path under `accord/tickets/` was added on `ref`, the earliest when it was added more than once; one `log`. */
function addTimes(root: string, ref: string): Map<string, number> {
  const out = git(root, ['-c', 'log.showSignature=false', 'log', '--no-show-signature', '--diff-filter=A', '--no-renames', '--name-only', '--format=%x01%ct', '--end-of-options', ref, '--', 'accord/tickets/']);
  const times = new Map<string, number>();
  let at = 0;
  for (const line of out.split('\n')) {
    if (line.startsWith('\u0001')) {
      at = Number(line.slice(1)) || 0;
      continue;
    }
    if (line === '' || !RECORD_PATH.test(line)) continue;
    const seen = times.get(line);
    times.set(line, seen === undefined ? at : Math.min(seen, at));
  }
  return times;
}

/**
 * The last tickets that have scout run records and are done on `input.ref`, newest first (the latest add time of a ticket's record files, ties by id, descending), each with its records and its score, until
 * `SCOUT_SUGGEST_MIN` have a score. A record is kept only when `parseScoutRun` accepts its text and its `ticket` equals the folder's id. A ticket that is not done, or has no saved report or no commit on the ref, is
 * left out. `done` says whether a ticket id is done on the ref; `rendered` is the paths `accord skills sync` writes (for the missed kind `generated copy`). Never throws on a git failure: an empty list.
 */
export function scoutStats(root: string, input: { ref: string; rendered: readonly string[]; done: (id: string) => boolean }): ScoutTicketStats[] {
  try {
    const byTicket = recordPaths(root, input.ref);
    if (byTicket.size === 0) return [];
    const paths = [...byTicket.values()].flat();
    const texts = catBatch(root, paths.map((p) => input.ref + ':' + p), input.ref);
    const records = new Map<string, ScoutRunRecord[]>();
    paths.forEach((path, i) => {
      const text = texts[i];
      const record = text === undefined ? undefined : parseScoutRun(text);
      const id = (RECORD_PATH.exec(path) as RegExpExecArray)[1];
      if (record === undefined || record.ticket !== id) return;
      records.set(id, [...(records.get(id) ?? []), record]);
    });
    const times = addTimes(root, input.ref);
    const newest = (id: string): number => Math.max(0, ...(byTicket.get(id) ?? []).map((p) => times.get(p) ?? 0));
    const order = [...records.keys()].sort((a, b) => newest(b) - newest(a) || (a < b ? 1 : a > b ? -1 : 0));
    const stats: ScoutTicketStats[] = [];
    for (const id of order) {
      if (stats.length >= SCOUT_SUGGEST_MIN) break;
      if (!input.done(id)) continue;
      const score = ticketScore(root, { ref: input.ref, id, rendered: input.rendered });
      if (score === undefined) continue;
      stats.push({ id, records: records.get(id) as ScoutRunRecord[], score: { missed: score.missed.map((m) => ({ kind: m.kind })) } });
    }
    return stats;
  } catch {
    return [];
  }
}
