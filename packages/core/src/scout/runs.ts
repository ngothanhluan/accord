// Phase 9 D-08 and Ruling R7: the record of one scout attempt, committed under `accord/tickets/<id>/scout-runs/` with the ticket's own PR. Pure: the CLI holds the sha256 and writes the files; this file names a record,
// writes its one canonical line and reads one back. The record is a format team repositories keep, so it carries a version from the start; the field holding the model is `asked`, never a top-level `model`.
import { LEGACY_ID } from '../lint/ids.js';
import { SCOUT_FAILURE_KINDS } from './check.js';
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

/**
 * The canonical text of a record: one JSON line, keys in the fixed order, ending in a newline. Review WR-03: each failure kind is written once, in the order first seen (a check with 500 failures names the same 14 kinds at most),
 * so a record never passes the reader's 2 KiB cap; the reader still takes a version 1 record that repeats a kind.
 */
export function scoutRunText(r: ScoutRunRecord): string {
  return (
    JSON.stringify({
      v: r.v,
      ticket: r.ticket,
      attempt: r.attempt,
      kind: r.kind,
      asked: { model: r.asked.model, effort: r.asked.effort },
      pass: r.pass,
      kinds: [...new Set(r.kinds)],
      candidates: { listed: r.candidates.listed, confirmed: r.candidates.confirmed, rejected: r.candidates.rejected },
    }) + '\n'
  );
}

/** T-09-08: the most bytes a record may hold; a longer text is skipped before it is parsed. */
export const SCOUT_RUN_MAX_BYTES = 2048;
const ATTEMPT_KINDS: readonly string[] = ['first', 'repair', 'candidates'];
const EFFORTS: readonly string[] = ['low', 'medium', 'high', 'xhigh', 'max'];
// The model pattern of the config schema (packages/core/schemas/config.schema.json, `models`), so a record never holds a model the config could not name.
const MODEL = /^(haiku|sonnet|opus|inherit|claude-[a-z0-9-]+)$/;
// eslint-disable-next-line no-control-regex -- the point: a C0 control character (ESC included) or DEL in any string
const CONTROL = /[\u0000-\u001f\u007f]/;

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isCount = (x: unknown, min: number): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= min;

/** True when a string anywhere in the parsed value holds a control character; an unknown key's value is checked too. */
function hasControl(x: unknown): boolean {
  if (typeof x === 'string') return CONTROL.test(x);
  if (Array.isArray(x)) return x.some(hasControl);
  if (isRecord(x)) return Object.entries(x).some(([k, v]) => CONTROL.test(k) || hasControl(v));
  return false;
}

/**
 * A record read back from `text`, or undefined when it is not a well-formed version 1 record. Bounds (T-09-08): at most `SCOUT_RUN_MAX_BYTES` bytes, one non-empty line, `v` equal to `SCOUT_RUN_VERSION`, every field present
 * and of its type, a ticket that is a safe id, a whole attempt of at least 1, a kind of `AttemptKind`, failure kinds of `SCOUT_FAILURE_KINDS`, a model matching the config schema's pattern, an effort of the schema's enum,
 * whole non-negative candidate counts, and no control character in any string. The result is a fresh object of the known fields only (a key a later version adds is dropped), so nothing read from a committed record
 * carries a string the CLI did not write.
 */
export function parseScoutRun(text: string): ScoutRunRecord | undefined {
  if (new TextEncoder().encode(text).length > SCOUT_RUN_MAX_BYTES) return undefined;
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
  if (lines.length !== 1) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(lines[0] as string);
  } catch {
    return undefined;
  }
  if (!isRecord(raw) || raw.v !== SCOUT_RUN_VERSION || hasControl(raw)) return undefined;
  const { ticket, attempt, kind, asked, pass, kinds, candidates } = raw;
  if (typeof ticket !== 'string' || !LEGACY_ID.test(ticket) || !isCount(attempt, 1)) return undefined;
  if (typeof kind !== 'string' || !ATTEMPT_KINDS.includes(kind) || typeof pass !== 'boolean') return undefined;
  if (!isRecord(asked) || typeof asked.model !== 'string' || !MODEL.test(asked.model) || typeof asked.effort !== 'string' || !EFFORTS.includes(asked.effort)) return undefined;
  if (!Array.isArray(kinds) || !kinds.every((k) => typeof k === 'string' && (SCOUT_FAILURE_KINDS as readonly string[]).includes(k))) return undefined;
  if (!isRecord(candidates) || !isCount(candidates.listed, 0) || !isCount(candidates.confirmed, 0) || !isCount(candidates.rejected, 0)) return undefined;
  return {
    v: SCOUT_RUN_VERSION,
    ticket,
    attempt,
    kind: kind as AttemptKind,
    asked: { model: asked.model, effort: asked.effort as Rung['effort'] },
    pass,
    kinds: [...(kinds as string[])],
    candidates: { listed: candidates.listed, confirmed: candidates.confirmed, rejected: candidates.rejected },
  };
}
