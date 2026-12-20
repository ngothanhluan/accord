// lint.risk-sentence: a plan or approach record written before the risk mark was a kind alone may hold `risk: data-loss when the old file is overwritten`. The reader takes that as prose, so the finding reads as having no risk
// mark and approval is not held, with nothing said. One warning per such line names the file and the line and says what to write; nothing is refused and the record reads as before. Reads the snapshot's parsed records only.
import type { RepoSnapshot } from '../model/snapshot.js';
import { sentenceRiskReason } from '../round/record.js';
import type { Draft } from './rules.js';

/** The lint check of `lint.risk-sentence`: one draft per sentence-form risk line of every ticket's approach and plan record. */
export function riskSentence(snapshot: RepoSnapshot): Draft[] {
  const out: Draft[] = [];
  for (const id of Object.keys(snapshot.work ?? {}).sort()) {
    const work = snapshot.work?.[id];
    for (const rec of [work?.approachRounds, work?.planRounds]) {
      for (const s of rec?.sentenceRisks ?? []) out.push({ file: rec!.file, line: s.line, reason: sentenceRiskReason(s.value) });
    }
  }
  return out;
}
