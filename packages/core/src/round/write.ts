// Phase 10 D-14, 10-ac-22: stub; the writer of critic and review rounds follows in the green commit.
import type { RoundRecord } from '../model/snapshot.js';
import type { RoundKind } from './next.js';

export interface AppendFault { line: number; reason: string; of: 'reply' | 'record' }
export interface AppendOptions {
  file: string;
  noNice: boolean;
  check?: (rec: RoundRecord) => { line: number; reason: string }[];
}
export type AppendResult = { text: string; round: number; findings: number; niceNotWritten: number; proseSkipped: number } | { faults: AppendFault[] };

export function appendRound(_kind: RoundKind, _recordText: string | undefined, _replyText: string, _opts: AppendOptions): AppendResult {
  return { faults: [{ line: 0, reason: 'not written yet', of: 'record' }] };
}
