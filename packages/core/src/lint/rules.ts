// CORE-04 rule matrix (D-57): one row per rule id with its level and profiles. The engine stamps
// `rule` and `level` from the row (D-58), so a level literal for a `lint.*` rule appears nowhere else.
import type { Finding, Level } from '../model/finding.js';
import type { RepoSnapshot } from '../model/snapshot.js';
import { agentsConfig } from './agents.js';
import { branchTypeRoot, commandBlank, commitRule, configFloor, modelRetired, subjectDuplicate, templateSection } from './config.js';
import { dependsCycle, dependsUnknown } from './depends.js';
import { idConvention, initialsDuplicate } from './ids.js';
import { dependsDropped, droppedReason } from './dropped.js';
import { earsUnclassified } from './ears.js';
import {
  acTagDuplicate,
  acTagMissing,
  acTagMultiple,
  noScenarios,
  reportMissing,
  stepEmpty,
  testIdUnknown,
  testTagDuplicate,
  testTagMissing,
  testTagOnUi,
} from './gherkin.js';
import {
  assumptionUnconfirmed,
  headingMissing,
  idMismatch,
  laneSLaneMRecords,
  reviewWithoutPlan,
  intentOversize,
  noteOrphan,
  notesNotLast,
  openQuestion,
  planEmpty,
  planStepUntagged,
  planTagsDiffer,
  requirementsOversize,
  scenariosOversize,
  sentinel,
  tickOrphan,
  ticketTitle,
  trackerEmpty,
  vagueWording,
} from './ticket.js';
import { securityFile } from '../security/spec.js';
import { lensFile } from './lens.js';
import { cycleFile } from './cycle.js';
import { riskSentence } from './risk-sentence.js';
import { sliceStartConflict } from './slice-start.js';
import { slopFile } from '../slop/spec.js';
import { conventionsFile } from '../product/lines.js';
import { conventionsEnforcedBy } from '../product/enforced-by.js';
import { productCap } from '../product/cap.js';
import { glossaryDuplicate, glossaryEntry } from '../product/glossary.js';
import { mapGenerated } from '../product/map.js';
import { productRuleDuplicate, productRuleId, productRuleOrigin } from '../product/rules.js';
import { researchReference } from './research.js';
import { testUntraced } from './tests.js';
import { prototypeDerivation, tokenHardcoded, tokensMissing } from './tokens.js';

/** What a check returns; the engine adds `rule` and `level` from the table row. */
export type Draft = Omit<Finding, 'level' | 'rule'> & { ceiling?: 'warning' }; // `ceiling: 'warning'` lowers one finding of an error row to a warning

export interface Rule {
  id: `lint.${string}`; // D-59: mirrors the loader's `load.<name>` ids
  level: Level; // D-56
  profiles: readonly ('build' | 'maintain')[]; // D-57: both, for every rule in v0.1
  check: (snapshot: RepoSnapshot) => Draft[]; // pure; reads the snapshot only
}

export const RULES: readonly Rule[] = [
  { id: 'lint.id-mismatch', level: 'error', profiles: ['build', 'maintain'], check: idMismatch },
  { id: 'lint.depends-unknown', level: 'error', profiles: ['build', 'maintain'], check: dependsUnknown },
  { id: 'lint.depends-cycle', level: 'error', profiles: ['build', 'maintain'], check: dependsCycle },
  { id: 'lint.research-reference', level: 'error', profiles: ['build', 'maintain'], check: researchReference },
  { id: 'lint.depends-dropped', level: 'error', profiles: ['build', 'maintain'], check: dependsDropped },
  { id: 'lint.dropped-reason', level: 'error', profiles: ['build', 'maintain'], check: droppedReason },
  { id: 'lint.id-convention', level: 'error', profiles: ['build', 'maintain'], check: idConvention },
  { id: 'lint.initials-duplicate', level: 'error', profiles: ['build', 'maintain'], check: initialsDuplicate },
  { id: 'lint.test-tag-missing', level: 'warning', profiles: ['build', 'maintain'], check: testTagMissing },
  { id: 'lint.ticket-title', level: 'error', profiles: ['build', 'maintain'], check: ticketTitle },
  { id: 'lint.heading-missing', level: 'error', profiles: ['build', 'maintain'], check: headingMissing },
  { id: 'lint.review-without-plan', level: 'error', profiles: ['build', 'maintain'], check: reviewWithoutPlan },
  { id: 'lint.lane-s-lane-m-records', level: 'error', profiles: ['build', 'maintain'], check: laneSLaneMRecords },
  { id: 'lint.tracker-empty', level: 'warning', profiles: ['build', 'maintain'], check: trackerEmpty },
  { id: 'lint.tick-orphan', level: 'warning', profiles: ['build', 'maintain'], check: tickOrphan },
  { id: 'lint.assumption-unconfirmed', level: 'warning', profiles: ['build', 'maintain'], check: assumptionUnconfirmed },
  { id: 'lint.sentinel', level: 'warning', profiles: ['build', 'maintain'], check: sentinel },
  { id: 'lint.open-question', level: 'warning', profiles: ['build', 'maintain'], check: openQuestion },
  { id: 'lint.vague-wording', level: 'warning', profiles: ['build', 'maintain'], check: vagueWording },
  { id: 'lint.intent-oversize', level: 'warning', profiles: ['build', 'maintain'], check: intentOversize },
  { id: 'lint.requirements-oversize', level: 'warning', profiles: ['build', 'maintain'], check: requirementsOversize },
  { id: 'lint.scenarios-oversize', level: 'warning', profiles: ['build', 'maintain'], check: scenariosOversize },
  { id: 'lint.plan-step-untagged', level: 'warning', profiles: ['build', 'maintain'], check: planStepUntagged },
  { id: 'lint.plan-tags-differ', level: 'warning', profiles: ['build', 'maintain'], check: planTagsDiffer },
  { id: 'lint.plan-empty', level: 'warning', profiles: ['build', 'maintain'], check: planEmpty },
  { id: 'lint.note-orphan', level: 'warning', profiles: ['build', 'maintain'], check: noteOrphan },
  { id: 'lint.notes-not-last', level: 'warning', profiles: ['build', 'maintain'], check: notesNotLast },
  { id: 'lint.ears-unclassified', level: 'warning', profiles: ['build', 'maintain'], check: earsUnclassified },
  { id: 'lint.ac-tag-missing', level: 'error', profiles: ['build', 'maintain'], check: acTagMissing },
  { id: 'lint.ac-tag-multiple', level: 'error', profiles: ['build', 'maintain'], check: acTagMultiple },
  { id: 'lint.ac-tag-duplicate', level: 'error', profiles: ['build', 'maintain'], check: acTagDuplicate },
  { id: 'lint.step-empty', level: 'error', profiles: ['build', 'maintain'], check: stepEmpty },
  { id: 'lint.no-scenarios', level: 'error', profiles: ['build', 'maintain'], check: noScenarios },
  { id: 'lint.test-tag-duplicate', level: 'error', profiles: ['build', 'maintain'], check: testTagDuplicate },
  { id: 'lint.test-tag-on-ui', level: 'warning', profiles: ['build', 'maintain'], check: testTagOnUi },
  { id: 'lint.test-id-unknown', level: 'warning', profiles: ['build', 'maintain'], check: testIdUnknown },
  { id: 'lint.report-missing', level: 'warning', profiles: ['build', 'maintain'], check: reportMissing },
  { id: 'lint.test-untraced', level: 'warning', profiles: ['build', 'maintain'], check: testUntraced },
  { id: 'lint.token-hardcoded', level: 'warning', profiles: ['build', 'maintain'], check: tokenHardcoded },
  { id: 'lint.tokens-missing', level: 'warning', profiles: ['build', 'maintain'], check: tokensMissing },
  { id: 'lint.prototype-derivation', level: 'warning', profiles: ['build', 'maintain'], check: prototypeDerivation },
  { id: 'lint.model-retired', level: 'warning', profiles: ['build', 'maintain'], check: modelRetired },
  { id: 'lint.branch-type-root', level: 'warning', profiles: ['build', 'maintain'], check: branchTypeRoot },
  // A warning only: a schema error for one blank command would make accord read the whole config as missing. Overridable (a team may turn it off or raise it), and no claim cut-off: it reads the team's file, not a ticket.
  { id: 'lint.command-blank', level: 'warning', profiles: ['build', 'maintain'], check: commandBlank },
  { id: 'lint.subject-duplicate', level: 'error', profiles: ['build', 'maintain'], check: subjectDuplicate },
  { id: 'lint.commit-rule', level: 'error', profiles: ['build', 'maintain'], check: commitRule },
  { id: 'lint.config-floor', level: 'error', profiles: ['build', 'maintain'], check: configFloor },
  { id: 'lint.security-file', level: 'error', profiles: ['build', 'maintain'], check: securityFile },
  // Phase 11 D-02, D-17 (11-ac-2): an `agents:` entry that gives a role a tool its rule forbids, or an inline stdio server, is an error. LOCKED (gate/floor.ts); config-level, so no claim cut-off.
  { id: 'lint.agents-config', level: 'error', profiles: ['build', 'maintain'], check: agentsConfig },
  // Phase 8.1 D-15: overridable (a team may lower it), and no claim cut-off: it reads the team's file, not a ticket.
  { id: 'lint.slop-file', level: 'error', profiles: ['build', 'maintain'], check: slopFile },
  // Phase 8.5 D-09, D-11, R-4: an unsafe line of accord/product/conventions.md is an error over the whole file, lines written before the upgrade included, with no claim cut-off.
  // LOCKED (gate/floor.ts): a team that could lower it would hide a forged line from its own CI; delivery withholds the line whatever the level.
  { id: 'lint.conventions-file', level: 'error', profiles: ['build', 'maintain'], check: conventionsFile },
  // Overridable (a team may raise it to an error), and no claim cut-off: it reads the team's file, not a ticket. Only a path-shaped target is judged; a rule id is the audit's to check against the linter config.
  { id: 'lint.conventions-enforced-by', level: 'warning', profiles: ['build', 'maintain'], check: conventionsEnforcedBy },
  // LOCKED (gate/floor.ts): a rule line with no id binds no agent and no gate, and a team that could lower this check would lose that without a word. No claim cut-off: it reads the team's file, not a ticket.
  { id: 'lint.product-rule-id', level: 'error', profiles: ['build', 'maintain'], check: productRuleId },
  // LOCKED (gate/floor.ts): two rules sharing an id let a citation, a ground and a hash check each pick a different rule. No claim cut-off: it reads the team's file, not a ticket.
  { id: 'lint.product-rule-duplicate', level: 'error', profiles: ['build', 'maintain'], check: productRuleDuplicate },
  // Overridable (a team may lower it or turn it off): the id stays unique and citable without its ticket, and a team that deletes finished tickets or copies rules in has a reason. No claim cut-off: it reads the team's file.
  { id: 'lint.product-rule-origin', level: 'error', profiles: ['build', 'maintain'], check: productRuleOrigin },
  // Overridable (a team may lower it or turn it off), and no claim cut-off: it reads the team's files, not a ticket. An error only for a change that grows a total already over the cap; otherwise a warning.
  { id: 'lint.product-cap', level: 'error', profiles: ['build', 'maintain'], check: productCap },
  // Overridable, and no claim cut-off: it reads the team's file, not a ticket. Two live entries naming one term leave a reader and an agent two meanings for it.
  { id: 'lint.glossary-duplicate', level: 'error', profiles: ['build', 'maintain'], check: glossaryDuplicate },
  // Overridable, and no claim cut-off: it reads the team's file, not a ticket. A line that is no entry reaches no agent; an error only for a line the change adds, a warning for one already on the base.
  { id: 'lint.glossary-entry', level: 'error', profiles: ['build', 'maintain'], check: glossaryEntry },
  { id: 'lint.template-section', level: 'error', profiles: ['build', 'maintain'], check: templateSection },
  // Phase 11 D-05 (11-ac-5): a malformed lens file is an error, LOCKED (gate/floor.ts): a team that could lower it would lose a review check without a word. No claim cut-off: it reads the team's files, not a ticket.
  { id: 'lint.lens-file', level: 'error', profiles: ['build', 'maintain'], check: lensFile },
  // Overridable (a team may lower it or turn it off), and no claim cut-off: it reads the team's files, not a ticket. A cycle file read wrongly sends a view or a close to the wrong days or goals.
  { id: 'lint.cycle-file', level: 'error', profiles: ['build', 'maintain'], check: cycleFile },
  // Overridable (a team may lower it), and no claim cut-off: it reads the team's tree, not a ticket. A rebuilt map file may hold local paths and the origin URL.
  { id: 'lint.map-generated', level: 'error', profiles: ['build', 'maintain'], check: mapGenerated },
  // Overridable, and no claim cut-off: it reads the team's records, not a ticket's claim. An old sentence-form risk value reads as no risk mark, so the warning names the line; it never blocks.
  { id: 'lint.risk-sentence', level: 'warning', profiles: ['build', 'maintain'], check: riskSentence },
  // Overridable, and no claim cut-off: it reads the team's records, not a ticket's claim. Two different starts for one slice read as none, so the warning names the lines and which to keep; it never blocks.
  { id: 'lint.slice-start-conflict', level: 'warning', profiles: ['build', 'maintain'], check: sliceStartConflict },
];
