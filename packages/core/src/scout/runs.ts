// Phase 9 D-08 and Ruling R7: the record of one scout attempt, committed under `accord/tickets/<id>/scout-runs/` with the ticket's own PR. Pure: the CLI holds the sha256 and writes the files; this file names a record,
// writes its one canonical line and reads one back. The record is a format team repositories keep, so it carries a version from the start; the field holding the model is `asked`, never a top-level `model`.
import type { AttemptKind, Rung } from './ladder.js';

/** The version a record file carries in `v`; a reader skips a record of any other version. */
export const SCOUT_RUN_VERSION = 1;

/** One attempt of a scout's report: the ticket, the attempt number, its kind, the dispatch it was asked of, whether it passed, the failure kinds and the wiring candidate counts it was judged for. */
export interface ScoutRunRecord {
  v: number;
  ticket: string;
  attempt: number;
  kind: AttemptKind;
  asked: Rung;
  pass: boolean;
  kinds: string[];
  candidates: { listed: number; confirmed: number; rejected: number };
}

/** R7: `<NNN>-<hash8>.json`, the attempt number in at least three digits and the first 8 hex characters of the reply's sha256, so two slice branches that save different attempts never touch one path. */
export function scoutRunName(attempt: number, sha: string): string {
  return String(attempt).padStart(3, '0') + '-' + sha.slice(0, 8) + '.json';
}

/** The canonical text of a record: one JSON line, keys in the fixed order, ending in a newline. */
export function scoutRunText(r: ScoutRunRecord): string {
  return (
    JSON.stringify({
      v: r.v,
      ticket: r.ticket,
      attempt: r.attempt,
      kind: r.kind,
      asked: { model: r.asked.model, effort: r.asked.effort },
      pass: r.pass,
      kinds: r.kinds,
      candidates: { listed: r.candidates.listed, confirmed: r.candidates.confirmed, rejected: r.candidates.rejected },
    }) + '\n'
  );
}

/** A record read back from `text`, or undefined when it does not read as a version 1 record. */
export function parseScoutRun(text: string): ScoutRunRecord | undefined {
  try {
    const raw = JSON.parse(text) as Partial<ScoutRunRecord> | null;
    if (raw === null || typeof raw !== 'object' || raw.v !== SCOUT_RUN_VERSION) return undefined;
    return raw as ScoutRunRecord;
  } catch {
    return undefined;
  }
}
