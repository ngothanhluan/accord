// D-55 public API: loadSnapshot, lintSnapshot, gateReady, gateDone, statusRows, renderText, the skill
// renderer and its target list, the model types, and the Phase 1 exports.
// load/*, lint/*, gate/*, and skills/* internals (the rule tables, `scoped`, the marker literal, and
// `skillLoads`) stay private: the CLI recognises a marker through `markerHash`/`withoutMarker` and never
// through a regex of its own (D-107).
export type { Finding, Level, LoadFinding, SchemaFinding } from './model/finding.js';
export type {
  SnapshotInput,
  RepoSnapshot,
  Ticket,
  TicketFrontmatter,
  Lane,
  ScenarioRef,
  Verification,
  VerificationFrontmatter,
  EvidenceBlock,
  RepoRecord,
  RepoRecordSlice,
  Section,
  Line,
  AccordConfig,
  ReviewerLeaf,
  ReviewerRouteConfig,
  ReviewerRouteKey,
  RouteKey,
  Effort,
  AgentAdditions,
  McpDefinition,
  McpEntry,
  PlanTask,
  Plan,
  Ledger,
  Review,
  Proposal,
  ProposalKind,
  TicketWork,
  Severity,
  RoundFinding,
  RecordedRound,
  RoundVerdict,
  RoundCycle,
  RoundRecord,
  BranchChange,
  BranchFact,
  UntracedFacts,
  ContentSince,
  ProductSince,
  RuleTexts,
  BaseRecords,
  ResearchFact,
  RangeCommit,
  HeadFact,
  RoundFacts,
  SecurityFacts,
  LensFacts,
  FixReport,
  SlopFacts,
  RecordPin,
  ClaimPin,
  Discuss,
  DiscussArea,
  PlanFix,
  PlanHunk,
} from './model/snapshot.js';
export { FULL_SHA, FULL_SHA_SOURCE } from './model/sha.js';
export { loadSnapshot, withArchive } from './load/snapshot.js';
export { debugHeadings, debugOpen, UNFINISHED_MARKER, unfinishedEpisode, unfinishedLine } from './load/unfinished.js';
export { isResearchPath, isResearchRecord, recordHeaderFaults, RESEARCH_DIR } from './load/research.js';
export { formatRepoTips, parseRepoTip } from './round/repo-tip.js';
export type { RepoTip } from './round/repo-tip.js';
export { parseRounds, approachRiskPlace, cycleOpen, ROUND_RECORD_LINE, ROUND_RECORD_LINE_2 } from './round/record.js';
export { ACCEPTED_RISK_FROM, ADVERSARIAL_LENS_FROM, AMBIGUOUS_FROM, ANSWERS_PATH_FROM, APPROACH_ACCEPT_FROM, APPROACH_CAP_FROM, claimPinBefore, claimPinError, COMMIT_MESSAGE_FROM, CONVERGED_MUST_FROM, CRITIC_ONCE_FROM, DEFERRED_MARK_FROM, DESIGN_FIRST_FROM, DISCUSS_FROM, DISCUSS_RULINGS_FROM, DOES_NOT_HOLD_FROM, FINAL_SECURITY_FROM, FINDING_KIND_FROM, FIX_RECORD_FROM, FIX_REPORT_KEY_FROM, GENERIC_KINDS_FROM, GROUNDS_V2_FROM, JUDGE_FROM, JUDGE_PLACE_FROM, LAST_PASS_FROM, LENSES_FROM, LENS_BLOCK_FROM, LENS_MARK_FROM, LENS_SECTION_FROM, NO_NICE_FROM, PACKAGE_RECORDS_FROM, PLAN_CAP_FROM, PLAN_FORMAT_FROM, PLAN_GROUNDS_FROM, PLAN_LARGE_FROM, PLAN_MODEL_FROM, PLAN_SIZE_FROM, PLAN_TOP_CODE_FROM, PLAN_WAVES_FROM, PR_BODY_BLOCK_FROM, PRODUCT_RULES_FROM, PRODUCT_TEXT_FROM, RECORD_V2_FROM, RED_FIRST_FROM, REPOS_FROM, REPO_SLICE_BASELINE_FROM, REPO_TIPS_FROM, REVIEWER_ROUTE_FROM, REVIEW_BUDGET_FROM, RULESET_FROM, SECURITY_OFF_FROM, SECURITY_TRIGGER_FROM, SLICE_CHECKS_FROM, SLICES_FROM, SLOP_FROM, SMELL_LENS_FROM, TASK_REPORT_FROM, THREAD_FIX_FROM, TITLE_RULE_FROM, UI_EVIDENCE_FROM, UI_WORDING_FROM, pinAllowsV1, pinBefore, pinOf, rulesetFrom, rulesetOfTicket } from './round/pin.js';
export { parseDiscuss, REPO_NAME, SLOP_OK, splitRepoPath, taskRepos } from './load/work.js';
export { FIX_REPORT_CONTRACT, fixReportContract, REPORT_CONTRACT, reportReasons } from './gate/task-report.js';
export { groundsDeferred, groundsFrom, groundsOn, groundsProblems, groundsV2 } from './round/grounds.js';
export { fixScopeProblems } from './round/fixscope.js';
export { fixOn, fixProblems } from './round/fix.js';
export type { FixProblem } from './round/fix.js';
export { pendingAddedCode, scopeProblems, skipped as reviewSkipped } from './round/scope.js';
export { slopOn, slopUnresolved } from './slop/gate.js';
export { securityExempt, securityExemptRounds, securityHints, securityOn, securityProblems, securityUnreviewed } from './round/security.js';
export type { SecurityProblem } from './round/security.js';
export { judgeBlocking, judgeDropped, judgeOn, judgeProblems, judgeWaitingReason } from './round/judge.js';
export type { JudgeProblem, JudgeWaiting } from './round/judge.js';
export { adversarialAsks, lensAsks, lensDeferred, lensFindings, lensMarkProblems, lensModeFor, lensOn, lensProblems, lensUnreviewed, lensWarns } from './round/lens.js';
export type { LensFinding, LensRecordProblem } from './round/lens.js';
export { FINDING_KINDS, KIND_SYNTAX, OTHER_KIND, countedKinds, kindListText, kindProblems, kindValid } from './round/kinds.js';
export {
  APPROACH_CAP,
  APPROACH_ONCE,
  LEGACY_CAP,
  PLAN_CAP,
  PLAN_ONCE,
  REVIEW_BUDGET,
  ROUND_CAP,
  allowancesOf,
  approvalBlockers,
  approvalFindings,
  approvalWaiting,
  approvalProblems,
  blockingFindings,
  capRulesOf,
  convergedOverMust,
  cycleState,
  fixModel,
  modelFamily,
  nextRound,
  openFindings,
  planStopOf,
  recheckOf,
  recordProblems,
  roundCount,
  roundText,
} from './round/next.js';
export type { Allowance, CapRules, ConvergedMust, RoundAnswer, RoundKind } from './round/next.js';
export { answersClosed, placeKey, placeKeyAt } from './round/answers.js';
export { planRoundKind } from './round/plan-kind.js';
export type { PlanKind } from './round/plan-kind.js';
export { siblingDerivations } from './lint/tokens.js';
export { placeText, splitPlace } from './round/place.js';
export type { Place } from './round/place.js';
export { appendClosed, appendLedger, appendRound, appendVerdict, markFinding } from './round/write.js';
export type { AppendFault, AppendOptions, AppendResult, LedgerAdd, LineResult, MarkAnswer, MarkFault, MarkOptions, MarkResult } from './round/write.js';
export { PRESETS, resolveStrictness } from './config/strictness.js';
export type { Strictness } from './config/strictness.js';
export { FLOOR_STAGES, LOCKED, NO_OFF, OVERRIDABLE, STAGE_OF, SWITCHABLE_STAGES, effectiveLevel, floorProblems, levelRefusal, stageOff } from './gate/floor.js';
export type { ConfigStage, RuleLevel, StageName } from './gate/floor.js';
export { checkFixDispatch } from './round/dispatch.js';
export { checkReviewerDispatch, LENS_DEFAULTS, packageTriggers, reviewerDispatchLine, reviewerRoute, triggerKeys } from './round/reviewer-route.js';
export type { ReviewerAt, ReviewerPick, ReviewerTrigger } from './round/reviewer-route.js';
export { approachUnaccepted, ownerDecisionFor, ownerDecisionLine, ownerUnreadNote } from './round/owner.js';
export { approachRiskProblems, approachRiskUnanswered, approachRisksListed } from './round/approach-risk.js';
export { safeAloneAsked, safeAloneMissing, safeAloneProblems, sliceIntegrationProblems, sliceIntegrationUnreviewed } from './round/slice-checks.js';
export type { OwnerDecision, OwnerDecisionAt } from './round/owner.js';
export { configPin, loadConfig } from './load/config.js';
export { lintSnapshot } from './lint/index.js';
export { agentsConfig } from './lint/agents.js';
export { lensFile } from './lint/lens.js';
export { cycleFile } from './lint/cycle.js';
export type { LintResult } from './lint/index.js';
export { doneNotChecked, gateDone, gatePlan, gateReady } from './gate/index.js';
export { deletionLine, droppedState, isProtectedText } from './gate/deletions.js';
export type { DroppedState } from './gate/deletions.js';
export { sliceScope } from './gate/slice.js';
export type { SliceScope } from './gate/slice.js';
export { isEvidenceFile, UI_TIERS, uiEvidenceMissing } from './gate/ui-evidence.js';
export { uiRuleApplies, uiTags } from './gate/ui-scope.js';
export { changedTestLine, changedTestNote, isSha, notCheckedLine, ownRecordsOnly, repoRecordComplete, shaEqual } from './gate/done.js';
export { PRODUCT_FILES, productAfterReview, writableConventions } from './gate/product-lines.js';
export { afterMergeMismatches, citedRuleIds, productRuleChanged, productRuleNotice } from './gate/rule-hash.js';
export type { ChangedTestRow, NotChecked } from './gate/done.js';
export { approvedHash, laneRHash } from './gate/hash.js';
export {
  budgetVerdict,
  LANE_R_SECTIONS,
  laneR,
  parseSpent,
  readTimebox,
  readTokenBudget,
  researchBudgetUnanswered,
  researchFieldMissing,
  researchOverBudget,
  sectionValue,
  spentLine,
} from './gate/lane-r.js';
export { parseScoutReport, scoutRepoNames } from './scout/report.js';
export { citationFailures, expandPath, printedClaim, SCOUT_FAILURE_KINDS, scoutCheck } from './scout/check.js';
export { CANDIDATE_PASSES, MAX_REPAIRS, nextStep, repairPlan, SCOUT_LADDER, scoutStart } from './scout/ladder.js';
export type { AttemptKind, LadderStep, Rung } from './scout/ladder.js';
export { parseScoutRun, SCOUT_RUN_MAX_BYTES, SCOUT_RUN_VERSION, scoutRunName, scoutRunText } from './scout/runs.js';
export type { ScoutRunRecord } from './scout/runs.js';
export { buildCandidates, CANDIDATE_CAP, CODE_EXTENSIONS, isTestFile, isTestFolder } from './scout/candidates.js';
export type { Candidate, CandidateInput, CandidateList } from './scout/candidates.js';
export { MISSED_KINDS, missedKind, namesPath, ownCommit, parseNameStatus, recallOf, scoutScore, ticketTruth, ticketTruthArgs } from './scout/score.js';
export type { MissedKind, NameStatus, ScoutScore } from './scout/score.js';
export { SCOUT_SUGGEST_FIRST_TRY_MAX, SCOUT_SUGGEST_MISSED_MIN, SCOUT_SUGGEST_MIN, scoutSuggestions } from './status/scout-suggest.js';
export type { ScoutSuggestion, ScoutTicketStats } from './status/scout-suggest.js';
export type { AbsentRow, Citation, ScoutReport, WiringAnswer } from './scout/report.js';
export type { ScoutFacts, ScoutFailureKind, ScoutLane, ScoutResult } from './scout/check.js';
export type { GateResult } from './gate/index.js';
export { taskVerdict, ticketTaskVerdict } from './gate/task.js';
export { nextLines } from './gate/task-next.js';
export type { OtherReport } from './gate/task.js';
// Phase 10.1.1 D-05: the pure tar entry reader and its name-safety rules.
export { tarEntries, unsafeEntryReason, type TarEntry, type TarEntryType } from './tar/entries.js';
// Phase 10.1.1 D-10, D-12, D-13: the review marker and the round reading over GitHub's reviews JSON.
export { formatMarker, parseMarker, REVIEW_MARKER_PREFIX, reviewRounds, staleMarkerHead, uncountedState, type AncestorProbe, type CountedReview, type ReviewRounds } from './review/marker.js';
export { scanJUnit, scanJUnitFailures } from './load/junit.js';
export type { FailureKind } from './load/junit.js';
export type { TestStatus } from './load/junit.js';
export { forbiddenLines, trailerReason } from './gate/trailers.js';
export { planFile, undeclaredFiles, workOf } from './gate/work.js';
export { rulesetChanged, rulesetMissing } from './gate/ruleset.js';
export { PLAN_LARGE_TASKS, redFirstTasks, SIZE_MULTIPLE, sizeRefusal, SLICE_LINES_DEFAULT, sliceBudget, SLICES_MANY, TASK_LINE_CAP, taskLength } from './gate/plan.js';
export { afterCycles, buildWaves, DEFAULT_PARALLEL, parallelOf, sequentialReason } from './plan/waves.js';
// Phase 08.9.3 D-14: where a slice lives, said once for every slice reader.
export { firstMainSlice, sliceBranchName, sliceHome, sliceInWork } from './plan/slice-home.js';
export type { SliceHome } from './plan/slice-home.js';
export { CALL_SIGN, interfaceSigns, matches, outsideScope, scopeLines } from './gate/scope.js';
export { DEFAULT_SECURITY, parseSecurityFile, SECURITY_FILE, securityFile, securitySpec } from './security/spec.js';
export type { SecurityCheck, SecurityPattern, SecuritySpec } from './security/spec.js';
export { diffFiles, matchedHunks, pathEntryMatches, patternHits, SCAN_LINE_LIMIT, scannedAddedLines, securityTriggers, triggerText } from './security/match.js';
export { ADVERSARIAL_LENS, BUILT_IN_LENS_NAMES, LENS_DIR, SLICE_INTEGRATION_LENS, SMELL_LENS, UI_LENS, isLensFile, isRepoEntry, isRunnableLens, lensMatches, lensesFor, parseLens } from './lens/spec.js';
export type { LensFile, LensMode, LensProblem, OtherChange } from './lens/spec.js';
export { FIND_CAP, capHits, findFacts, hitLine, orderHits, safeLine, safePath } from './find/format.js';
export type { FindFacts, FindHit, FindSource } from './find/format.js';
export { CYCLE_DIR, CYCLE_NAME, cyclesOf, isCycleFile, newCycleText, parseCycle } from './cycle/spec.js';
export { closeEdits, closeProblems, leftAtClose, unfinishedChildren } from './cycle/close.js';
export { carriedThrough, claimedWithin, workLine } from './cycle/report.js';
export type { ClaimedWork } from './cycle/report.js';
export type { CloseAnswers, CloseFacts, CloseResult } from './cycle/close.js';
export type { CycleFile, CycleProblem } from './cycle/spec.js';
export { currentCycle, cycleView } from './cycle/view.js';
export type { ArchivedGoal, CycleView, GoalRow, LiveGoal } from './cycle/view.js';
export { LOCK_FILES, PR_LENS_IDS, PR_LENSES, checkCoverage, coverageOf, coverageSection, exemptCounts, exemptSection, lensesSection, readCoverage, INTEGRATION_LINES, reviewersSection } from './lens/pr.js';
export type { ChangedFile, ExemptFile, PrLensId } from './lens/pr.js';
export type { DiffFile, DiffHunk, Trigger } from './security/match.js';
export { DEFAULT_SLOP, parseSlop, SLOP_FILE, slopFile, slopSpec, STRUCTURAL_KINDS } from './slop/spec.js';
export type { SlopPattern, SlopSpec } from './slop/spec.js';
export { CONVENTIONS_FILE, FINDING_MAX_LINE, PRODUCT_MAX_LINE, RESERVED_HEADINGS, RESERVED_PREFIXES, checkProductText, commentProblems, conventionsFile, conventionsProblems, lineProblem, notReadLine, printable, trimLineEnd, visibleLines, withheldFindingLine, withheldLine, withheldTicketLine } from './product/lines.js';
export type { LineProblem, LineProblemKind, LineVerdict, ProductLine } from './product/lines.js';
export { ENFORCED_BY_LINE, conventionsEnforcedBy, enforcedByLines, enforcedByTarget, looksLikePath, targetPresent } from './product/enforced-by.js';
export type { EnforcedByKind, EnforcedByLine, EnforcedByTarget } from './product/enforced-by.js';
export {
  BUSINESS_RULES_FILE, LEGACY_RULE_SAMPLES, REJECTED_NOT_A_RULE_LINE, REJECTED_RULE_LINE, RETIRED_HEADING, RULE_ID, RULE_LINE, TOMBSTONE_LINE, productRuleDuplicate, productRuleId, productRuleOrigin,
  assignRuleIds, deliveredLines, formatDelivered, idlessRuleLines, parseDelivered, ruleHash, ruleIdParts, ruleIndex, ruleLineHash, ruleLines, ticketlessNumber, DELIVERED_MAX_LINE,
} from './product/rules.js';
export type { DeliveredRule, RuleIdParts, RuleKind, RuleLine } from './product/rules.js';
export { GLOSSARY_FILE, GLOSSARY_LINE, LEGACY_GLOSSARY_SAMPLES, glossaryDuplicate, glossaryEntries, glossaryEntry, glossaryNonEntryLines } from './product/glossary.js';
export type { GlossaryEntry } from './product/glossary.js';
export { CANDIDATES_FILE, CANDIDATE_LINE, candidateLines } from './product/candidates.js';
export type { CandidateLine, CandidateProblem } from './product/candidates.js';
export { PRODUCT_CAP_DEFAULT, PRODUCT_CAP_FILES, PRODUCT_CAP_MAX, PRODUCT_CAP_MIN, capOf, productBytes, productCap, productSizes } from './product/cap.js';
export type { CeilingDraft } from './product/cap.js';
export { applyProductActions, nextRuleNumber, parseProductActions } from './product/write.js';
export type { AppliedActions, ApplyOptions, ParsedActions, ProductAction, ProductKind, ProductOrigin, WrittenLine } from './product/write.js';
export { PRODUCT_KINDS, PROPOSED_LINE, checkProposed, parseProposed, proposalAnswers, proposalsOf } from './product/proposed.js';
export type { ParsedProposal, ProposalAnswers, ProposalSource, ProposedResult, RecordedProposal } from './product/proposed.js';
export { MAP_LAYOUTS, MAP_TOOLS, mapEnabled, mapExcludes, mapGenerated, mapLayout, mapLayoutOf, mapPathMatches, mapPathOf, mapPathspecs, mapStale, plainMapMode, plainMapPath } from './product/map.js';
export type { MapLayout, MapStaleDraft, MapStaleInput } from './product/map.js';
export { SECRET_FIX, secretProblem } from './product/secret.js';
export type { SecretProblem } from './product/secret.js';
export { PRODUCT_PR_HEADING, PRODUCT_PR_INTRO, productPrBlock } from './product/pr-block.js';
export type { ProductTexts } from './product/pr-block.js';
export {
  ADDED_RULE_PREFIX, AGENT_CHANNELS, BLOCK_ORDER, CHANGED_DUTY, CHANGED_HEADING, CHANGED_WITHHELD_LINE, CONVENTIONS_HEADING, EPIC_DUTY, FINDINGS_DUTY, FINDINGS_HEADING, GLOSSARY_DUTY, GLOSSARY_HEADING, JUDGE_DUTY, NO_DEFAULT_REF_LINE, REJECTED_DUTY,
  REJECTED_HEADING, RELATED_DUTY, ROLE_BLOCKS, RULES_HEADING, RULES_INTENT_DUTY, RULES_JUDGE_DUTY, RULES_WRITER_DUTY, TEST_ONLY_LINE, WRITER_DUTY, WRITER_ROLES, briefText, changedBlock, changedWithheldLine, conventionsBlock, deliveredRules, findingsBlock, glossaryBlock,
  otherRepositoryLine, productBlocks, rulesBlock, subagentContext,
  unknownRepositoryLine,
} from './product/assemble.js';
export { NOT_A_PULL_LINK, ORIGIN_UNREADABLE, PROGRESS_REF_PROVEN, fetchLine, parseRepoUrl, progressPushTarget, pullRequestOf, repositoryOf, sameRepository } from './product/repo.js';
export type { ProgressConfig, ProvenHost, PullRequest, RepositoryOf } from './product/repo.js';
export type { BlockKind, ProductChange, ProductInputs, ProductRead, ProductRole, RelatedParts } from './product/assemble.js';
export { DEFAULT_MAX_FILE_LINES, growthHits, isManifest, maxFileLines, newDependencies, orphanCandidates, orphanHits, orphanTerms } from './slop/structural.js';
export type { NewDependency } from './slop/structural.js';
export { isLockfile, LOCKFILES, slopHits, slopHitsOfText, slopLine, slopSkipped, sortHits, UNSCANNED } from './slop/match.js';
export type { SlopHit } from './slop/match.js';
export { compilePattern, DEFAULT_PATTERN, ID_PREFIX, initialsHolder, initialsOf, initialsOnRefs, nextTicketId, peopleOf, prefixOf, TRACKER_KEY, trackerKeyOk } from './lint/ids.js';
export type { CompiledPattern, IdsConfig } from './lint/ids.js';
export { namedTestIds, removableBaseline, untracedTests } from './lint/tests.js';
export { appendedBlocks, baselineMarker, isBaselineMarker, markedIds, markedLines, TESTS_BASELINE } from './lint/baseline-blocks.js';
export { parseBaseline, parseLedger } from './load/work.js';
export { caseFile, splitUntraced } from './gate/untraced.js';
export type { RemovableWhy } from './lint/tests.js';
export type { TaskVerdict } from './gate/task.js';
export type { ReasonClass } from './gate/task-next.js';
export { recordTaskDone } from './write/ledger.js';
export { writeTestTags } from './write/testtag.js';
export {
  ACCORD_BRANCH_ROOTS,
  branchFieldsOf,
  branchGlob,
  branchIdCandidates,
  branchIdOf,
  branchTemplateOf,
  branchTypesOf,
  changeProblem,
  DEFAULT_BRANCH_TEMPLATE,
  DEFAULT_BRANCH_TYPES,
  expandBranchTypes,
  pickBranchId,
  renderBranch,
  slugOf,
} from './status/branch.js';
export type { BranchId } from './status/branch.js';
export { isSideBranchTip, sideBranchName, sideBranchSubject } from './status/side-branch.js';
export type { SideKind } from './status/side-branch.js';
export { auditLines, CONVENTIONS_THIN, conventionLines, conventionsEmpty } from './audit/conventions.js';
export type { AuditFact, AuditGap } from './audit/conventions.js';
export { CANDIDATE_STALE_DAYS, candidateStatus, decisionsOf, emptyProduct, glossaryCode, missingCode, missingTerms, testTargets } from './audit/product.js';
export type { CandidateFacts, CandidateReady, CandidateState, CodeRef, ProductEmpty, TermFinding, TestTarget } from './audit/product.js';
export { CONFIG_KEYS, newKeys, setKeysOf } from './audit/keys.js';
export type { ConfigKeyRow } from './audit/keys.js';
export { CONFIG_AREAS } from './audit/config-areas.js';
export { mergeProposals } from './config/proposals.js';
export type { ConfigProposal, DroppedProposal, MergedProposals } from './config/proposals.js';
export type { ConfigArea, ConfigAreaKey } from './audit/config-areas.js';
export { subjectRuleProblems } from './lint/config.js';
export type { SubjectRuleProblem } from './lint/config.js';
export { DEFAULT_SUBJECTS, effectiveSubject, matchesSubject, OFF_TICKET_BRANCH, renderSubject, SUBJECT_NAMES, subjectCollisions, subjectsFor } from './commits/subjects.js';
export type { SubjectCollision, SubjectName } from './commits/subjects.js';
export { commitRuleLine, commitRuleNotInForce, commitRuleOf, commitRuleProblem, commitRuleRefusal, CONVENTIONAL_EXAMPLE, CONVENTIONAL_PATTERN, visible } from './commits/rule.js';
export type { CommitRule, CommitRuleOf } from './commits/rule.js';
// Phase 8.1 D-01, D-03: the pull request body from the team's template, every heading kept.
export { ACCORD_BEGIN, ACCORD_END, blockChange, blockHead, earlierSlicesSection, earlierSlicesWarning, isCiFile, outsideCriteria, ownerAcceptsSection, renderBlock, replaceBlock, reviewFinding, rulingFor, rulingTokens } from './pr/block.js';
export type { TouchedSlices } from './pr/block.js';
export { claimsFileHash, claimsHash, claimsOf, claimsReplyHash, claimsReplyHead, claimsText, readClaimsReply } from './pr/claims.js';
export type { Claim, ClaimVerdict } from './pr/claims.js';
export { deployOrderBlock, epicBody, fillTemplate, findTemplate, plain as plainLine, prFacts, prTitle, prTitleProblem, restrictedSliceTitle, sliceBlock, sliceFacts, sliceTitle, templateSections, titleWithKey, todaysBody } from './pr/template.js';
export type { PrFacts, SlicePart, TemplateSection } from './pr/template.js';
export { createLine } from './pr/create-line.js';
export type { CreateLineParts } from './pr/create-line.js';
export { closingWord, ISSUE_LINK_MAX, ISSUE_NUMBER, ISSUE_REPO, issueLink, issueRepoOk, trackerKeyOf, trackerLine, withTrackerLine } from './pr/tracker-line.js';
export type { ClosingWord } from './pr/tracker-line.js';
// Phase 15 D-06: the measured size of a slice.
export { sizeKind, sliceSizeOf, sliceSplit } from './pr/size.js';
export type { NumstatLine, SizeKind, SliceSize } from './pr/size.js';
// One classification of who wrote a piece of pull request feedback, and what of it still waits for an answer.
export { mayDrive, postingOf, REPLY_KINDS, replyRule, resolveRule, reviewRule } from './pr/levels.js';
export type { Allowed, ConfigLevel, FixRecord, PostLevel, Posting, ReplyFacts, ReplyKind, ResolveFacts, ReviewFacts, ReviewFinding } from './pr/levels.js';
export { answeredBy, draftMark, emptyWork, formatWork, itemKey, parseWork, REPLY_MAX, undismissed, withDismissed, withHeld, withListed, withLoop, withoutDismissed, withoutHeld, withSelf, withShown, WORK_HELD_MAX, WORK_PULLS_MAX } from './pr/work.js';
export type { HeldReply, PrWork, PullWork } from './pr/work.js';
export { countedLoop, levelFor, levelInstead, levelsIn, loopBotItem, loopEnd, loopYes, nextRound as nextBotRound, ranAtMax, REVIEW_LEVELS, sameRounds, withDeclined, withNoPoint, withoutDeclined } from './pr/loop.js';
export type { BotRoundFacts, DeclinedItem, Instead, LoopEnd, LoopEndFacts, LoopRound, NextRound as NextBotRound, PrLoop, RefusalFacts, ReviewLevel } from './pr/loop.js';
// The held drafts of a session whose machine is thrown away, in the ticket's ledger.
export { heldFromLedger, heldSection } from './pr/work-ledger.js';
export type { Dismissed, HeldChange, HeldLedger, LedgerDraft, LedgerLoop } from './pr/work-ledger.js';
export { botName, shownLogin, TRUSTED, whoOf } from './pr/author.js';
export { botVerdict, UNABLE } from './pr/bot.js';
export type { BotItem, BotRound, BotVerdict } from './pr/bot.js';
export type { Author, Who } from './pr/author.js';
export { decidingComment, inboxLines, resolvePrWorks, PULLS_READ, unhandledItems } from './pr/inbox.js';
export type { InboxPull, InboxRead, PrItem, PullFacts } from './pr/inbox.js';
// `startOf` of the slice records holds the plain name here
export { startLine, startOf as prStartOf } from './pr/start.js';
export type { NamedWhy, Start, StartFacts } from './pr/start.js';
export { approvalsOf, awaiting, feedbackFile, feedbackItems, feedbackOf, itemMark, leftOutOf, roundFeedback } from './pr/feedback.js';
export { postable, verdictsOf } from './pr/review-post.js';
export type { FindingVerdicts } from './pr/review-post.js';
export type { Allows, FeedbackComment, FeedbackNote, FeedbackReview, FeedbackThread, Reviewer, PrFeedback, RawFeedback, RawInline, RawNote, RawReview, RawThread } from './pr/feedback.js';
export { baseMovable, checkName, GH_COMMIT_CAP, headCommitDate, newestCommitDate, newestPr, prWaitVerdict } from './pr/wait.js';
export type { InlineComment, PrRef, PrView, WaitGate, WaitVerdict } from './pr/wait.js';
export { recordThreadAnswer, THREAD_ANSWER, THREAD_REF, threadAnswerLine, threadAnswers } from './pr/thread.js';
export type { ReadThreadAnswer, ThreadAnswer } from './pr/thread.js';
// The committed record of a slice's start and pull request, in the ticket's ledger.
export { dropsOnlyPrLines, isSliceRecordSubject, linesAbove, linkStep, noSliceRecords, prOf, recordSlicePr, recordSliceStart, SLICES_SECTION, sliceOfPr, sliceRecords, startOf } from './plan/slice-record.js';
export type { SliceRecords, SliceStart } from './plan/slice-record.js';
// The record file of each writing branch (`slices/claim.md`, `slices/<k>.md`) and the merge of the records of several files.
export { mergeSliceRecords, SLICE_RECORD_FILE, sliceRecordFile } from './plan/slice-record.js';
// Phase 10 D-14, 10-ac-23: the verdict of accord ci and the line of accord ci --required.
export { accordJobOf, accordRunVerdict, CI_APPEAR_LIMIT_MS, CI_COMPLETE_LIMIT_MS, ciVerdict, failingRules, requiredLine, usableBranch, workflowNameOf } from './pr/ci.js';
export type { AccordVerdict, CiOptions, CiRun, CiVerdict, Read, RequiredReads } from './pr/ci.js';
export { anchorText, stageFileOf } from './status/anchor.js';
export type { AnchorSlice } from './status/anchor.js';
export { EPIC_LESSONS, EPIC_ROLES, epicBlock } from './status/epic.js';
export { ticketDetail, ticketWarnings } from './status/show.js';
export { finishedStages, LONG_GAP_SECONDS, stageTimes, stageTimeText } from './status/stage-times.js';
export type { StageBoundaries, StageTime } from './status/stage-times.js';
export { approvalShort, approvalView } from './status/approval.js';
export type { CriterionDetail, CriterionLabel, TicketDetail, TicketLogEntry, TicketTask, TicketWarning } from './status/show.js';
// Phase 08.7 D-04: the review rounds of one ticket, counted for the flightdeck pane.
export { reviewSummary } from './status/review.js';
export type { FindingTally, ReviewRoundSummary, ReviewSummary } from './status/review.js';
export { rulesetText, sessionLine } from './status/session.js';
export { nextRows, statusRows, waitingAge } from './status/rows.js';
export { dashboard, inWork, isOpenWork } from './status/dashboard.js';
export { CLOSED_STATUSES, isClosedStatus, isTerminalStatus } from './status/closed.js';
export { ARCHIVE_DIR, archivedIds, archivedTicket, isArchivedId, isArchivePath, knownTicketId } from './archive/lookup.js';
export { finishedWhy, selectArchive } from './archive/select.js';
export type { ArchiveHeld, ArchiveMove, ArchiveWhy } from './archive/select.js';
export { setupSteps, trackerMcpMissing } from './status/setup.js';
export type { SetupFacts } from './status/setup.js';
export { changelogEntries, upgradeBody, upgradeNotes, UPGRADE_BODY_CAP } from './changelog/sections.js';
export type { ChangelogEntry, ChangelogParts } from './changelog/sections.js';
export { archiveDueGaps, BASELINE_LISTED, baselineGap, branchGaps, cycleCarriedGaps, deferredGaps, draftAge, draftStaleGaps, leftoverGaps, NO_COMMAND_BRANCH, SAFE_BRANCH, SAFE_ID, ticketIdleGaps } from './audit/hygiene.js';
export type { ClaimRefFact, OldDraft } from './audit/hygiene.js';
export { existingKinds, KIND_IDS_SHOWN, kindGaps, repeatedKinds } from './audit/repeated-kinds.js';
export { CODE_LISTED, codeGaps, worstFiles } from './audit/code.js';
export type { CodeInput } from './audit/code.js';
export { deferredMark, ownerDeferred, ratingOf } from './tickets/deferred.js';
export type { DeferredMark, DeferredRating, OwnerDeferred } from './tickets/deferred.js';
export { rejectedLines, relatedIds, relatedParts, relatedText } from './tickets/related.js';
export type { RelatedProduct } from './tickets/related.js';
export { requestWords, similarTickets, STOP_WORDS, ticketFacts, ticketRequest } from './tickets/similar.js';
export { DEFAULT_TITLE_RULE, TITLE_PLACEHOLDER, titleProblem, titleRuleLine, titleRuleOf } from './tickets/title.js';
export type { TitleRule } from './tickets/title.js';
export { approachLine, parseSplit } from './tickets/split.js';
export type { Split, SplitStory } from './tickets/split.js';
export type { SimilarFact, SimilarTicket } from './tickets/similar.js';
export type { Dashboard, DashboardSection, DashboardSummary, EpicRow } from './status/dashboard.js';
export type { Stage } from './status/stage.js';
// Phase 08.8.1 D-02: true when the BUG-LN-2 hold keeps a gated plan at plan; display only, the stage rule is unchanged.
export { isDone, planChanged, progressOf, sliceStage } from './status/stage.js';
export type { StatusRow } from './status/rows.js';
export { renderText } from './lint/render.js';
export { validate, schemaIds } from './validate/index.js';
export type { SchemaId } from './validate/index.js';
export { templates } from './generated/templates.js';
export type { TemplateName } from './generated/templates.js';
export { setFrontmatterKey } from './write/frontmatter.js';
export { markDropped } from './write/dropped.js';
export type { FrontmatterValue } from './write/frontmatter.js';
export { contentHash, markerHash, renderSkill, withoutMarker } from './skills/render.js';
export { pluginDir, pluginTargets } from './skills/plugin.js';
export { AGENT_DEFAULTS, AGENT_LOCKS, agentDir, agentFields, agentsProblems, agentsRefusal, agentTargets, EXECUTOR_AGENTS, isIntactRender, NO_ADDITIONS, renderAgent, RETIRED_FILES, RETIRED_SKILL_FOLDERS, REVIEWER_AGENTS, UI_EXECUTOR, UI_FINAL_REVIEWER, UI_REVIEWER } from './skills/agents.js';
export type { AgentExtra, AgentProblem } from './skills/agents.js';
export { allSkillDirs, installedName, REVIEW_OFF_FILE, skillDirs, skillTargets, STAGE_FILES, stageFile, STAGES } from './skills/targets.js';
export type { StageFileFacts } from './skills/targets.js';
export type { SkillFile } from './skills/targets.js';
// `ScaffoldFile` is structurally identical to `SkillFile` and deliberately separate: a scaffold file is
// skipped when its path exists (D-130), a skill file is re-rendered against its marker and hash (D-131).
// Borrowing one name for both write contracts would make one of the two doc comments false.
export { initFiles } from './scaffold/init.js';
export { ACCORD_CHECK_NAME, requiredCheckSteps } from './scaffold/workflow.js';
export type { ScaffoldFile } from './scaffold/init.js';
// CLI-03: not a `ScaffoldFile`, deliberately. The pointer's text depends on what the file already holds
// (D-142), which is the one thing the skip-if-exists write contract above never looks at.
export { POINTER_END, POINTER_FILES, POINTER_START, pointerText } from './scaffold/pointer.js';
export { refreshLintStep, repinConfig, repinWorkflow } from './scaffold/repin.js';
export type { StepRefresh } from './scaffold/repin.js';
export { insertTeamSections, reservedSections, TEAM_HINT, teamSectionProblems } from './scaffold/sections.js';
export type { TeamSection } from './scaffold/sections.js';
export { addPersonEntry, appendConfigList, flowValue, getConfigValue, idConsequences, parseValue, resolveKeyPath, setConfigValue, unsetConfigValue } from './scaffold/configEdit.js';
export { mergePanel, panelSettings } from './scaffold/panel.js';
export { hookEntries, hookText, isAccordHookCommand, mergeHooks, mergeHooksWithNotes, runsAccordHook } from './scaffold/hooks.js';
export type { HookEntries } from './scaffold/hooks.js';
export { skills } from './generated/skills.js';
export type { SkillKey } from './generated/skills.js';
export { agents } from './generated/agents.js';
export type { AgentKey } from './generated/agents.js';
export { OFF_LINE, QUIET_LINE, QUIET_MODE } from './generated/launcher-lines.js';
// The read-back that `skills sync` compares against a hash must normalise exactly as the write did
// (RESEARCH.md Pitfall 1); re-exported so the CLI reuses this one, rather than hand-rolling a fourth copy.
export { normaliseText } from './load/frontmatter.js';
// The slashed form the loader keys a configured path under (D-51), so the CLI prints the same one.
export { normaliseKey } from './load/snapshot.js';
