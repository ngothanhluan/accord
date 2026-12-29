// ST-LN-57: the accord release that cut over to version 2 review records, and the pin reads that decide which version a record may be.
import { normaliseText, splitFrontmatter } from '../load/frontmatter.js';
import { parseYamlMap } from '../load/yaml.js';
import type { RepoSnapshot, Ticket } from '../model/snapshot.js';

/** The release that ships version 2 records: a version 1 record is allowed only while its pin is below it. */
export const RECORD_V2_FROM = '0.3.1';

const PLAIN = /^(\d+)\.(\d+)\.(\d+)$/;

/** The top-level `accord:` string of a config.yml text, read even when the config fails its schema; undefined when there is none. */
export function pinOf(configText: string): string | undefined {
  const pin = parseYamlMap('accord/config.yml', normaliseText(configText), 0).map?.accord;
  return typeof pin === 'string' ? pin : undefined;
}

/** ST-LN-96 D-02: the top-level `ruleset:` string of a ticket's frontmatter text, read even when the ticket fails its schema; undefined when there is none or it is not a string. */
export function rulesetOfTicket(ticketText: string): string | undefined {
  const yaml = splitFrontmatter(ticketText).yaml;
  if (yaml === null) return undefined;
  const ruleset = parseYamlMap('accord/tickets', yaml, 0).map?.ruleset;
  return typeof ruleset === 'string' ? ruleset : undefined;
}

/** -1, 0 or 1; both arguments are plain x.y.z. */
function compare(a: string, b: string): number {
  const x = PLAIN.exec(a)!.slice(1).map(Number);
  const y = PLAIN.exec(b)!.slice(1).map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

/** ST-LN-93 D-08: the release that ships the plan size rule: a ticket with no `Expected size:` line is allowed only while its pin is below it. */
export const PLAN_SIZE_FROM = '0.4.1';

/**
 * ST-LN-91 D-11 and D-14: the release from which a Must or Should of round 2 or later cites a ticket line (or a test, a command or a risk tag), and a
 * planner's fix stays inside the tasks its findings name. A record whose first round was recorded under a pin below it keeps the older rules.
 */
export const GROUNDS_V2_FROM = '0.4.1';

/**
 * ST-LN-91 D-04 and D-12: the release that ships the discuss stage: a lane M ticket claimed under a pin below it needs no
 * `accord/tickets/<id>/discuss.md`, and one claimed at or after it does. Read through claimPinBefore, never the working-tree pin.
 */
export const DISCUSS_FROM = '0.4.1';

/**
 * ST-LN-91 D-02, D-12 and D-15: the release that caps the approach critic at two rounds: a ticket whose claim pin is below it keeps five
 * approach rounds and the stop from round 3, whatever pin its approach record began under. Read through claimPinBefore.
 */
export const APPROACH_CAP_FROM = '0.4.1';

/**
 * ST-LN-91 D-09, D-12 and D-15: the release that ships the plan format rules (an `after:` line per task, no fenced block other than an interfaces
 * block, at most TASK_LINE_CAP non-blank lines per task). A ticket whose claim pin is below it keeps the older plan format, whatever pin its
 * plan baseline holds. Read through claimPinBefore.
 */
export const PLAN_FORMAT_FROM = '0.4.1';

/**
 * ST-LN-91 D-07, D-12 and D-15: the release that caps plan critique at three rounds, stops it after a round whose Must + Should count did not fall, and
 * has the plan skill dispatch one plan checker at round 1 (`Critics: plan checker`). A ticket whose claim pin is below it keeps five plan critique rounds,
 * the stop from round 3 and the 0.4.0 round 1, whatever pin its plan-review.md began under. Read through claimPinBefore.
 */
export const PLAN_CAP_FROM = '0.4.1';

/**
 * ST-LN-91 D-19, D-12 and D-15: the release from which the plan checker's round 1 is asked for grounds. A lane ticket other than lane S whose claim pin is not before it has
 * the Must and Should of its plan record's round 1 rest on a ticket line, a test, a command or a risk tag, or be written deferred with a failing case; a ticket claimed earlier
 * keeps GROUNDS_V2_FROM's rule from round 2, read from the pin at the record's first round. Read through claimPinBefore.
 */
export const PLAN_GROUNDS_FROM = '0.4.1';

/**
 * ST-LN-96 D-02: the release from which the claim writes `ruleset: "<pin>"` into the ticket, in the claim commit, and every claimPinBefore reader reads it first. A ticket claimed
 * under a pin below it has no such field and keeps the claim-commit reader. A repository pinned below it is never given the field (its published schema refuses it).
 */
export const RULESET_FROM = '0.5.0';

/**
 * ST-LN-10 D-12 and D-16: the release from which a new path of a plan task names a model file: `<path> (new, like <an existing file>)`, or `<path> (new, no model: <reason>)`.
 * A lane ticket other than lane S whose claim pin is not before it has a bare `(new)`, and a model that does not exist at the plan baseline, refused by gate plan. A ticket
 * claimed earlier keeps the bare `(new)`. Read through claimPinBefore.
 */
export const PLAN_MODEL_FROM = '0.6.0';

/**
 * ST-LN-59 D-07 and D-16: the release from which `accord task-done` refuses a task whose executor report file is missing, written before HEAD's commit, or without its
 * red-reason and self-review lines, and from which `accord brief` names the report file, prints the report contract and clears the task's old report. A ticket claimed under
 * a pin below it records as before and gets today's brief, with nothing written. Read through claimPinBefore, one read for the brief and the check.
 */
export const TASK_REPORT_FROM = '0.6.0';

/**
 * ST-LN-56 D-08, D-10, D-16 and D-17: the release from which a review finding recorded as `fixed in <sha>` carries `checked: <place>, <place>…`, the places the same claim or pattern was
 * checked, refused by `accord gate done` without it (lane M and lane S), and from which a fix counts closed only with the re-reviewer's `addressed:` mark. A ticket claimed under a pin below it,
 * and every version 1 record, answer as before. Read through claimPinBefore.
 */
export const FIX_RECORD_FROM = '0.6.0';

/**
 * ST-LN-92 cycle Ruling and D-16: the release from which `accord gate plan` refuses a self reference or a cycle in the plan's `after:` lines
 * (gate.task-after-cycle), naming the tasks. A ticket claimed under a pin below it answers as before (its waves still fall back to one task at a time).
 * Read through claimPinBefore.
 */
export const PLAN_WAVES_FROM = '0.6.0';

/**
 * ST-LN-36 D-05, D-10, the cut-off Ruling and the orchestrator Ruling of 2026-11-17: the release from which a review round whose package had security triggers needs `Security: lens security ran`,
 * and every round but a `(final review)` needs a `Security:` line (`Security: no pattern matched` when no pattern matched), both refused by `accord gate done` (gate.security-unreviewed, lane M and
 * lane S) and by `accord round`. A ticket claimed under a pin below it, and every version 1 record, answer as before and start no security-fact git read. Read through claimPinBefore.
 */
export const SECURITY_TRIGGER_FROM = '0.7.0';

/**
 * ST-LN-22 D-08b and CONTEXT Ruling "Release": the release from which a ticket's title must keep the title rule (tickets/title.ts), refused by `accord gate ready`
 * (gate.ticket-title, read through claimPinBefore: a ticket claimed under a pin below it is not judged) and by `accord lint` (lint.ticket-title, read through rulesetFrom: only a ticket whose own
 * `ruleset` is not below it is judged). It is the next minor after the newest released heading of CHANGELOG.md (0.7.1 when it was set); the release that ships these rules sets it to its own
 * version if another release came first, and PHASE7 in migration-pin.test.ts follows.
 */
export const TITLE_RULE_FROM = '0.8.0';

/**
 * ST-LN-28 D-17 and CONTEXT Ruling "Release": the release from which `accord gate plan` warns (gate.plan-large) about a lane M plan of PLAN_LARGE_TASKS tasks or more and names the epic split. Read only through
 * claimPinBefore: a ticket claimed under a pin below it is not judged, so no plan that exists when the rule ships gets the warning. Written as a literal beside TITLE_RULE_FROM, because both ship in
 * the one release that carries Phase 7: the release PR that moves TITLE_RULE_FROM moves this, and PHASE7 in migration-pin.test.ts follows.
 */
export const PLAN_LARGE_FROM = '0.8.0';

/**
 * Phase 8.1 D-06, D-07 and CONTEXT Ruling "Release": the release from which `accord task-done` and `accord gate done` (gate.commit-message) refuse a ticket-branch commit that breaks
 * `commits.message`. Read only through claimPinBefore: a ticket claimed under a pin below it is not judged, so no branch that exists when the rule ships is refused. It is the next minor after
 * the newest released heading of CHANGELOG.md (at planning); the release that ships these rules sets it to its own version if another release came first, and PHASE8_1 in
 * migration-pin.test.ts follows. `lint.commit-rule` reads config, not a ticket, and takes no cut-off.
 */
export const COMMIT_MESSAGE_FROM = '0.9.0';

/**
 * Phase 8.1 D-17 and CONTEXT Ruling "Release": the release from which `accord gate done` refuses a slop hit of the ticket's cumulative diff that is neither fixed nor justified by a
 * `slop:<kind> <path>:<line> — <reason>` line in the last review round (gate.slop-unresolved). Read only through claimPinBefore, in the loader that reads the slop facts: a ticket claimed under a
 * pin below it is not judged and starts no slop read. It is the next minor after the newest released heading of CHANGELOG.md (at planning); the release that ships these rules sets it to
 * its own version if another release came first, and PHASE8_1 in migration-pin.test.ts follows.
 */
export const SLOP_FROM = '0.9.0';

/**
 * Phase 8.2 D-04, D-10 and CONTEXT Ruling "Cut-off value": the release from which a verify writes the owner's answer on each deferred item's ledger line (`→ <id>` or `→ declined`). `accord audit`
 * judges only a done ticket claimed at or after it, on every lane, so no ticket finished before the marks existed is listed for ever; it is read only through claimPinBefore, in the loader that
 * reads the deferred items. It is the next minor after the newest released heading of CHANGELOG.md (at planning); the release that ships these rules sets it to its own version if another
 * release came first, and PHASE8_2 in migration-pin.test.ts follows.
 */
export const DEFERRED_MARK_FROM = '0.10.0';

/**
 * Phase 8.5 D-19, D-22 and R-8: the release from which `accord brief` gives a ticket's task brief the shared layout (the ruleset first, the conventions under `## Conventions`, the lines the CLI
 * writes last) and from which `accord round` refuses a fix with no executor fix report behind its `checked:` mark. A ticket claimed under a pin below it keeps today's brief byte for byte,
 * with the line checks applied to its raw conventions append, and is never refused for a report; `accord brief --fix` has one layout for any claim pin (D-31). Read only through claimPinBefore.
 * It is the next minor after the newest released heading of CHANGELOG.md at planning, 0.12.2; the release that ships these rules sets it to its own version if another release came
 * first, and PHASE8_5 in migration-pin.test.ts follows.
 */
export const PRODUCT_TEXT_FROM = '0.13.0';

/**
 * Phase 08.8 D-03 and its cut-off Ruling: the release from which `accord gate done` asks for the security review of a lane M, L or P ticket whose review stage is off, recorded as `Security: lens security ran at <sha>`
 * under `## Security` in the ticket's ledger (gate.security-unreviewed). A ticket claimed under a pin below it answers as before and starts no security read. Read only through claimPinBefore. It is the next minor
 * after the newest released heading of CHANGELOG.md at planning, 0.15.0; the release that ships these rules sets it to its own version if another release came first, and PHASE8_8 in migration-pin.test.ts follows.
 */
export const SECURITY_OFF_FROM = '0.16.0';

/**
 * Phase 15 D-09, D-03, D-06: the release from which `accord gate plan` reads the `## Slice <n>` sections of plan.md: the errors gate.slice-tasks, gate.slice-ac-missing, gate.slice-ac-uncovered and
 * gate.slice-order, and the warnings gate.slice-many and gate.slice-large. Read only through claimPinBefore: a ticket claimed under a pin below it is judged by none of them, so no plan that exists when
 * the rules ship gets a finding. It is the next minor after the newest released heading of CHANGELOG.md at planning, 0.20.3; the release that ships these rules sets it to its own version if another
 * release came first, and migration-pin.test.ts follows.
 */
export const SLICES_FROM = '0.21.0';

/**
 * Phase 08.9.3 D-05, D-06, D-08, D-09, D-14: the release from which `accord gate plan` reads the other repositories a plan names (`<name>:<path>` in `files:`, `repo:` on a slice, `baseline_<name>:` in the frontmatter): the errors
 * gate.repo-unknown, gate.repo-tests-missing, gate.repo-baseline-missing, gate.repo-baseline-unknown, gate.task-repo-mixed, gate.slice-repo-mixed and gate.repo-slices, and the check of a `<name>:<path>` against that repository's baseline
 * by gate.task-file-unknown and gate.task-model-unknown. Read only through claimPinBefore: a ticket claimed under a pin below it is judged by none of them, and its `<name>:<path>` tokens are checked as the plain paths they were. It is the next
 * minor after the newest released heading of CHANGELOG.md at planning, 0.21.1; the release that ships these rules sets it to its own version if another release came first, and migration-pin.test.ts follows.
 */
export const REPOS_FROM = '0.22.0';

/**
 * Phase 11 D-05 and its cut-off Ruling: the release from which a version 2 review round whose package printed a team lens (`accord/lenses/<name>.md`) needs `Lens: <name> ran`, refused by `accord round` and,
 * from plan 11-07, by `accord gate done` (gate.lens-unreviewed, lane M, L and P). A ticket claimed under a pin below it answers as before and starts no lens-fact git read. Read only through claimPinBefore. It is
 * the next minor after the newest released heading of CHANGELOG.md at planning, 0.22.0; the release plan checks it equals the shipped version, and migration-pin.test.ts follows.
 */
export const LENSES_FROM = '0.23.0';

/**
 * Phase 11 D-10, D-11, D-16 and the Ruling "Cut-off value": the release from which `accord gate done` refuses a `Result: pass` block of a `@ui` scenario on a `ui: true` lane M, L or P ticket that names no tier, or whose tier lacks
 * its evidence (gate.ui-evidence-missing: a screenshot file and `Evidence commit:` for the tiers command, verifier and manual; an `Owner:` line and a cited path for `owner check`). A ticket claimed under a pin below it is judged as before.
 * Read only through claimPinBefore. One constant for the one rule, written as a literal beside LENSES_FROM: both ship in the release that carries Phase 11, and the release plan checks both equal the shipped version.
 */
export const UI_EVIDENCE_FROM = '0.23.0';

/**
 * Phase 10 D-01 and 10-ac-3: the release from which the approach critic and the plan checker run one round (`accord round --approach` and `--plan` refuse an ordinary round 2), with one scoped re-check round
 * for a finding marked `risk: data-loss` or `risk: security`, and more rounds only from a team's `strictness.rounds.<kind>`. A ticket claimed under a pin below it keeps the two approach rounds
 * (APPROACH_CAP) and the three plan rounds (PLAN_CAP) it was claimed under (a ticket keeps the rule it was claimed under). Read only through claimPinBefore. It is the next minor after the newest released heading of CHANGELOG.md at planning,
 * 0.23.2; the release plan checks it equals the shipped version, and PHASE10 in migration-pin.test.ts follows.
 */
export const CRITIC_ONCE_FROM = '0.24.0';

/**
 * Phase 10 D-06 (as amended per slice 2026-11-28), D-15 and 10-ac-4, 10-ac-30, 10-ac-31: the release from which the review loop of a lane M ticket has a budget of three rounds per slice with a
 * count-fall stop (`accord round` prints `stop: report to owner` before a fourth round and after a round whose Must + Should count did not fall), the final review gets one fix and one re-check outside
 * that budget, and a budget stop names the round-1 findings still open as a possible intent problem. A ticket claimed under a pin below it keeps the five rounds and the stop from round 3 it was claimed
 * under (LEGACY_CAP; a ticket keeps the rule it was claimed under); lanes S and R keep their caps whatever the pin. Read only through claimPinBefore. It is the next minor after the newest released heading of CHANGELOG.md at planning,
 * 0.23.2; the release plan checks it equals the shipped version, and PHASE10 in migration-pin.test.ts follows.
 */
export const REVIEW_BUDGET_FROM = '0.24.0';

/**
 * Phase 10 D-14 and 10-ac-21: the release from which the planner may answer a critic finding of the approach or plan record `does not hold: <path>:<line>`: `accord round --approach` and `--plan` count it closed when that place exists in
 * the working tree, and refuse it when the place does not exist; a finding marked `risk: data-loss` or `risk: security` answered so goes to the owner. A ticket claimed under a pin below it reads the segment as an open finding
 * (a ticket keeps the rule it was claimed under). Read only through claimPinBefore. It is the next minor after the newest released heading of CHANGELOG.md at planning, 0.23.2; the release plan checks it equals the shipped version, and PHASE10 in
 * migration-pin.test.ts follows.
 */
export const DOES_NOT_HOLD_FROM = '0.24.0';

/**
 * Phase 10 D-15 and 10-ac-29: the release from which a finding answered `accepted risk: <why>` (approach and plan by the planner, review by the session) is closed when the ledger holds `Ruling: accepted risk — <record> <r>.<n>[ cycle <k>]: <why> — <failing case>`,
 * is listed on an `accepted:` line of `accord round` for the verify report, and is refused for a finding marked data-loss or security. A ticket claimed under a pin below it reads the answer as an open finding at approach and plan and as a line accord cannot read in a review record
 * (a ticket keeps the rule it was claimed under). Read only through claimPinBefore. It is the next minor after the newest released heading of CHANGELOG.md at planning, 0.23.2; the release plan checks it equals the shipped version, and PHASE10 in migration-pin.test.ts follows.
 */
export const ACCEPTED_RISK_FROM = '0.24.0';

/**
 * Phase 10 D-15 (a) and 10-ac-31: the release from which a review finding answered `ambiguous ac-<n>: built "<reading>"` opens no fix round, is not counted open and becomes a `warn:` line for the verify report, and is refused for a risk finding and where a Decision settles the reading.
 * A ticket claimed under a pin below it reads the answer as a line accord cannot read (a ticket keeps the rule it was claimed under). Read only through claimPinBefore. It is the next minor after the newest released heading of CHANGELOG.md at planning, 0.23.2; the release plan checks it equals the shipped
 * version, and PHASE10 in migration-pin.test.ts follows.
 */
export const AMBIGUOUS_FROM = '0.24.0';

/**
 * Phase 10 D-11 and 10-ac-15: the release from which the review stage of a lane M ticket has a judge before any fix: a fresh `accord-judge` checks each new Must or Should of a round, `accord round`, `accord brief --fix` and `accord gate done` refuse
 * while one has no verdict (` — judge: holds`, ` — judge: unclear` or the state `dropped by judge: <path>:<line> "<evidence>"`), a dropped finding whose place exists is not counted open and gets no executor, and one marked `risk: data-loss`
 * or `risk: security` stays blocking until the owner's words are on its line. A ticket claimed under a pin below it needs no verdict and reads no dropped state (10-ac-11). Read only through claimPinBefore. It is the next minor after the
 * newest released heading of CHANGELOG.md at planning, 0.23.2; the release plan checks it equals the shipped version, and PHASE10 in migration-pin.test.ts follows. The switch that turns the step off and the judge's model key are config keys of their own (`review.judge`, `models.judge`), not set by this cut-off.
 */
export const JUDGE_FROM = '0.24.0';

/**
 * Phase 10 D-12 (as amended 2026-11-28), 10-ac-18 and 10-ac-19, superseding Phase 3 D-05 (a gray area names a `D-nn` and no discuss.md may list none) for tickets claimed at or after it: the release from which `accord gate ready` takes a gray area that ends
 * ` — Ruling: <default> — <cost if wrong>` in place of a `D-nn`, refuses a Ruling with an empty default or no cost on its line, and no longer refuses a discuss.md that lists no gray area (a missing discuss.md is still refused). A ticket claimed under a pin below it
 * keeps the `gate.discuss-unmapped` and `gate.discuss-missing` answers it was claimed under (a ticket keeps the rule it was claimed under). Read only through claimPinBefore. It is the next minor after the newest released heading of CHANGELOG.md at planning, 0.23.2; the release plan checks it equals
 * the shipped version, and PHASE10 in migration-pin.test.ts follows.
 */
export const DISCUSS_RULINGS_FROM = '0.24.0';

/**
 * Phase 10 D-13 (shrinking D-02), 10-ac-5r, 10-ac-6r and 10-ac-7r: the release from which `accord gate plan` refuses a lane M plan whose first task (of each slice, on a sliced plan) does not cover every criterion with a test id mapped `(@ac-n)` or a
 * `manual: @ac-<n> — <reason>` line (`gate.plan-red-first`). A ticket claimed under a pin below it gets no such finding and a `manual:` line covers nothing (10-ac-11). Read only through claimPinBefore. It is the next minor after the newest released heading of
 * CHANGELOG.md at planning, 0.23.2; the release plan checks it equals the shipped version, and PHASE10 in migration-pin.test.ts follows.
 */
export const RED_FIRST_FROM = '0.24.0';

/**
 * Phase 10 D-14 and 10-ac-24: the release from which `accord task-done <id> <n>` takes the test report of the executor's own run as fresh when it was written after the author time of the task's last commit in its work root (the
 * commits a merge or the ledger adds later no longer make it stale), and reads that report in the task's worktree while one exists, so the session runs no test again; a report older than that commit is refused, naming the report and the commit.
 * A ticket claimed under a pin below it keeps the rule of 0.23.1: the report newer than HEAD's commit (a ticket keeps the rule it was claimed under). Read only through claimPinBefore. It is the next minor after the newest released heading of CHANGELOG.md at planning,
 * 0.23.2; the release plan checks it equals the shipped version, and PHASE10 in migration-pin.test.ts follows.
 */
export const LAST_PASS_FROM = '0.24.0';

/**
 * Phase 10 D-14 and 10-ac-20: the release from which a critic or reviewer Nice finding is no longer written to a record: `accord record round` leaves a Nice out of a reply, and a reply that holds only Nice findings writes `No findings`.
 * A ticket claimed under a pin below it keeps the Nice findings its rules wrote (a Nice that carries a risk mark is written whatever the pin, as it is never dropped), and `accord round` still reads a Nice line of any record without counting it
 * (a ticket keeps the rule it was claimed under). Read only through claimPinBefore. It is the next minor after the newest released heading of CHANGELOG.md at planning, 0.23.2; the release plan checks it equals the shipped version, and PHASE10 in
 * migration-pin.test.ts follows.
 */
export const NO_NICE_FROM = '0.24.0';

/**
 * Backlog 999.60 and 10-ac-11: the release from which each review finding records the lens it came from: `accord record round ... --lens <name>` writes ` — lens: <name>` on each finding of the reply, a built-in lens (intent, quality,
 * security, integration, both, ui) included, and `accord round` and `accord gate done` accept a built-in lens mark with no `on_finding` mode (the finding blocks as any built-in finding does). A team lens mark keeps its Phase 11 rule.
 * A ticket claimed under a pin below it keeps the rule of 0.23.1: a built-in lens finding carries no mark, and the mark is refused (round/lens.ts). Read only through claimPinBefore. It is the next minor after the newest released
 * heading of CHANGELOG.md at planning, 0.23.2; the release plan checks it equals the shipped version, and PHASE10 in migration-pin.test.ts follows.
 */
export const LENS_MARK_FROM = '0.24.0';

/**
 * GitHub #465, Phase 10.1.1 D-15 and D-16: the release from which `accord gate ready` warns (`gate.approach-design-missing`) when the `## Approach` of a lane M or P ticket lacks the three labelled lines
 * `- Layers and ports:`, `- Follows:` and `- New pattern:`. A ticket claimed under a pin below it gets no new warning. Read only through claimPinBefore. It is the next minor after 0.28.1, the newest released
 * heading of CHANGELOG.md at planning; the release plan checks it equals the shipped version, and PHASE10_1_1 in migration-pin.test.ts follows.
 */
export const DESIGN_FIRST_FROM = '0.29.0';

/**
 * Phase 10.1.1 D-18 and its ruleset Ruling: the release from which the review package of a lane M, L or P ticket names the built-in `smell` lens in round 1 and the final review, and `accord round` and `accord gate done` refuse
 * such a round that records no `Lens: smell ran`. A ticket claimed under a pin below it keeps the lenses it was claimed under: no smell lens and no new refusal. Read only through claimPinBefore. It is the next minor after 0.28.1, the
 * newest released heading of CHANGELOG.md at planning; the release plan checks it equals the shipped version, and PHASE10_1_1 in migration-pin.test.ts follows.
 */
export const SMELL_LENS_FROM = '0.29.0';

/**
 * The release from which each Must and Should of a review record carries a ` — kind: <id>` mark with an id of the fixed list (round/kinds.ts): `accord record round` and `accord gate done` refuse a missing or unlisted
 * kind. A ticket claimed under a pin below it is not held to a kind, and the reader still reads the mark on any version 2 review finding. Read only through claimPinBefore. It is the next minor after 0.29.1, the newest
 * released heading of CHANGELOG.md at planning; the release pull request checks it equals the shipped version.
 */
export const FINDING_KIND_FROM = '0.30.0';

/**
 * The release from which the glossary and the whole rule index of a repository reach the agents that build, plan and judge: the executor's task brief and fix brief, the related output and the review packages, and from which the gate rules
 * that read the business rules and the glossary apply (the rule-ground check of a record, the rule citations of a plan and the product proposal at verify). A ticket claimed under a pin below it keeps today's text byte for byte: no glossary
 * block, no rules block and none of those gate rules. Read only through claimPinBefore. It is the next minor after 0.31.0, the newest released heading of CHANGELOG.md at planning; the release that ships these rules sets it to its own
 * version if another release came first, and migration-pin.test.ts follows.
 */
export const PRODUCT_RULES_FROM = '0.32.0';

/**
 * GitHub #522: the release from which the `## Diff` of a review package, and of a lens package, leaves out accord's own ticket records (the ticket file, plan, ledger, review, verification and the other record files of
 * `accord/tickets/`, and the test baseline when the change of it is an exact marked append). A ticket claimed under a pin below it keeps today's package byte for byte, so a ticket in flight is not handed a
 * different package between two rounds. Read only through claimPinBefore. It is the next release after 0.33.0, the newest released heading of CHANGELOG.md at planning; the release that ships it sets it to its own
 * version if another release came first, and migration-pin.test.ts follows.
 */
export const PACKAGE_RECORDS_FROM = '0.33.1';

/**
 * GitHub #523: the release from which the five generic defect kinds (`quality:poison-item`, `quality:unbounded-expansion`, `quality:stale-snapshot`, `quality:partial-failure-replay` and `quality:one-not-many`) are ids of the
 * list. A review finding of a ticket claimed under a pin below it, and not before FINDING_KIND_FROM, that carries one of them is refused by the kind check, as an id outside the list was; a ticket claimed before FINDING_KIND_FROM
 * is held to no kind. Read only through claimPinBefore. It is the next release after 0.33.0, the newest released heading of CHANGELOG.md at planning; the release that ships it sets it to its own version if another release
 * came first, and migration-pin.test.ts follows.
 */
export const GENERIC_KINDS_FROM = '0.33.1';

/**
 * GitHub #520: the release from which the built-in `adversarial` lens runs in the final review of a lane M, L or P ticket, its `Lens: adversarial ran` line is required, its ask findings are answered per finding, and the owner decisions that accept one are printed in the pull request body. A ticket claimed under a pin below it keeps the rules it was claimed under. Read only through claimPinBefore. It is the next minor after 0.33.1, the newest released heading of CHANGELOG.md at planning; the release pull request sets it to the shipped version if another release ships first, and PHASE17 in migration-pin.test.ts follows.
 */
export const ADVERSARIAL_LENS_FROM = '0.34.0';

/**
 * GitHub #520: the release from which a reviewer dispatch line prints `model=<m> effort=<e>` and the PreToolUse reviewer guard checks the dispatch against it. A ticket claimed under a pin below it keeps the rules it was claimed under. Read only through claimPinBefore. It is the next minor after 0.33.1, the newest released heading of CHANGELOG.md at planning; the release pull request sets it to the shipped version if another release ships first, and PHASE17 in migration-pin.test.ts follows.
 */
export const REVIEWER_ROUTE_FROM = '0.34.0';

/**
 * GitHub #523: the release from which round 1 of each slice records a `Safe alone:` line, a review package names `## Earlier slices touched` and warns of a later slice's change to an earlier open one, the `slice-integration` lens runs, and `gate done --slice` widens its scope. A ticket claimed under a pin below it keeps the rules it was claimed under. Read only through claimPinBefore. It is the next minor after 0.33.1, the newest released heading of CHANGELOG.md at planning; the release pull request sets it to the shipped version if another release ships first, and PHASE17 in migration-pin.test.ts follows.
 */
export const SLICE_CHECKS_FROM = '0.34.0';

/**
 * GitHub #523: the release from which `accord pr thread-fix` records a thread's fixed answer in the ledger only when the fix commit is on the thread's pull request branch, and refuses otherwise. A ticket claimed under a pin below it keeps the rules it was claimed under. Read only through claimPinBefore. It is the next minor after 0.33.1, the newest released heading of CHANGELOG.md at planning; the release pull request sets it to the shipped version if another release ships first, and PHASE17 in migration-pin.test.ts follows.
 */
export const THREAD_FIX_FROM = '0.34.0';

/**
 * GitHub #523: the release from which the pull request body holds accord's marked block, lists its `Outside the criteria` section and refuses while a listed file has no Ruling, and `accord pr` withholds `title:` and `body-file:` until the body's claim check is recorded. A ticket claimed under a pin below it keeps the rules it was claimed under. Read only through claimPinBefore. It is the next minor after 0.33.1, the newest released heading of CHANGELOG.md at planning; the release pull request sets it to the shipped version if another release ships first, and PHASE17 in migration-pin.test.ts follows.
 */
export const PR_BODY_BLOCK_FROM = '0.34.0';

/**
 * GitHub #521: the release from which the owner's accept line of each open approach finding is required at approval and the `Approach risk` answers are required at review round 1. A ticket claimed under a pin below it keeps the rules it was claimed under. Read only through claimPinBefore. It is the next minor after 0.33.1, the newest released heading of CHANGELOG.md at planning; the release pull request sets it to the shipped version if another release ships first, and PHASE17 in migration-pin.test.ts follows.
 */
export const APPROACH_ACCEPT_FROM = '0.34.0';

/**
 * GitHub #549: the release from which `gate ready` and `gate done` warn of a scenario that says what a user sees but carries no `@ui` tag, and of a `@ui` scenario on a ticket that sets neither `ui: true` nor `ui_repo`. A ticket claimed under a pin below it gets no new warning. Read only through claimPinBefore. It is the next minor after 0.35.0, the newest released heading of CHANGELOG.md at planning; the release pull request sets it to the shipped version if another release ships first, and PHASE19 in migration-pin.test.ts follows.
 */
export const UI_WORDING_FROM = '0.36.0';

/**
 * The release from which a lens mark (` — lens: <name>`) on a finding counts only when the finding stands under a `### Lens <name>` heading of its own round with the same name, which `accord record round --lens` writes; a mark anywhere else is ignored and the finding blocks as a built-in finding does. From the same release a reply's own trailing mark of the lens it is recorded with is not written twice. A ticket claimed under a pin below it keeps the reading and the record lines it was claimed under. Read only through claimPinBefore. It is the next minor after 0.36.1, the newest released heading of CHANGELOG.md at planning; the release pull request sets it to the shipped version if another release ships first, and migration-pin.test.ts follows.
 */
export const LENS_SECTION_FROM = '0.37.0';

/**
 * The release from which a fix report names a finding with its round and, from the second cycle, its cycle (`1.2`, then `1.2 cycle 2`); a bare number matches no finding and is refused with the form that does. A ticket claimed under a pin below it keeps the matching it was claimed under. Read only through claimPinBefore. It equals LENS_SECTION_FROM while the CLI is below that release; the release pull request sets it to the shipped version if another release ships first.
 */
export const FIX_REPORT_KEY_FROM = '0.37.0';

/**
 * The release from which the place a judge drop or a does-not-hold answer names must be a tracked file outside `.git/`. A ticket claimed under a pin below it keeps the place check it was claimed under. Read only through claimPinBefore. It equals LENS_SECTION_FROM while the CLI is below that release; the release pull request sets it to the shipped version if another release ships first.
 */
export const JUDGE_PLACE_FROM = '0.37.0';

/**
 * The release from which a team lens whose frontmatter does not read keeps the `block` it declares. A ticket claimed under a pin below it keeps the reading it was claimed under. Read only through claimPinBefore. It equals LENS_SECTION_FROM while the CLI is below that release; the release pull request sets it to the shipped version if another release ships first.
 */
export const LENS_BLOCK_FROM = '0.37.0';

/**
 * The release from which `accord gate done` refuses an owner-check answers file recorded inside the repository. A ticket claimed under a pin below it keeps the acceptance it was claimed under. Read only through claimPinBefore. It equals LENS_SECTION_FROM while the CLI is below that release; the release pull request sets it to the shipped version if another release ships first.
 */
export const ANSWERS_PATH_FROM = '0.37.0';

/**
 * The release from which `gate done` refuses a repository whose `Verified head:` differs from the newest tip a review round recorded for it. A ticket claimed under a pin below it keeps the reading it was claimed under. Read only through claimPinBefore. It equals LENS_SECTION_FROM while the CLI is below that release; the release pull request sets it to the shipped version if another release ships first.
 */
export const REPO_TIPS_FROM = '0.37.0';

/**
 * The release from which `gate.repo-baseline-missing` counts every repository a slice names, not only the ones its task paths name. A ticket claimed under a pin below it keeps the count it was claimed under. Read only through claimPinBefore. It equals LENS_SECTION_FROM while the CLI is below that release; the release pull request sets it to the shipped version if another release ships first.
 */
export const REPO_SLICE_BASELINE_FROM = '0.37.0';

/**
 * The release from which `accord gate plan` reads the text above the first task of a plan by the no-code rule of its tasks (gate.task-code-block): the only block it may hold is an interfaces block. A ticket claimed under a pin below it keeps the plan it was claimed under. Read only through claimPinBefore. It stands above the CLI's version until the release; the release pull request sets it to the shipped version if another release ships first.
 */
export const PLAN_TOP_CODE_FROM = '0.40.0';

/**
 * The release from which a `(final review)` round that follows a round of its stretch needs a security review when its change since the previous round matches a security pattern, or cannot be read. A ticket claimed under a pin below it keeps the whole exemption. Read only through claimPinBefore. It stands above the CLI's version until the release; the release pull request sets it to the shipped version if another release ships first.
 */
export const FINAL_SECURITY_FROM = '0.40.0';

/**
 * The release from which `accord record verdict <id> converged` and `accord gate done` refuse a review cycle that ends `verdict: converged` while a Must is open. A ticket claimed under a pin below it keeps the verdict as it was. Read only through claimPinBefore. It stands above the CLI's version until the release; the release pull request sets it to the shipped version if another release ships first.
 */
export const CONVERGED_MUST_FROM = '0.40.0';

/** True only when `pin` is a plain x.y.z below `from` and, when `basePin` is a plain x.y.z, not below `basePin`: the rules before `from` hold. */
export function pinBefore(from: string, pin: string | undefined, basePin?: string): boolean {
  if (pin === undefined || !PLAIN.test(pin) || compare(pin, from) >= 0) return false;
  return basePin === undefined || !PLAIN.test(basePin) || compare(pin, basePin) >= 0;
}

/**
 * ST-LN-91 D-15: true when the ticket `id` was claimed under rules older than `from`, so it keeps them until it is done, whatever the
 * working-tree pin says after an upgrade. The reader of the claim pin for every Phase 3 rule that follows the claim: the discuss rule (DISCUSS_FROM), the
 * approach cap with its `## Closed` and no-allowance rules and the approval block that goes with it (APPROACH_CAP_FROM), the plan format rules (PLAN_FORMAT_FROM:
 * the `after:` line, the interfaces block, the task length), the plan cap with its count stop and the plan checker at round 1 (PLAN_CAP_FROM), and the plan
 * checker's round-1 grounds rule (PLAN_GROUNDS_FROM, D-19). ST-LN-96 D-02, CR-01: the read order is fixed. A failed claim read is false first. Then the claim fact's `ruleset`, the first
 * value the branch held (written at the claim from RULESET_FROM, so a rebase, which rewrites the claim commit, cannot change the rules the ticket was claimed under). Then, only when git
 * holds no claim fact with a pin (a squash merge dropped the claim commit), the ticket's own frontmatter `ruleset`, which is all there is there. A hand edit of the working-tree field never
 * outranks what git read, because `accord approve` runs no gate that could catch it, and with no fact it counts only on a ticket that is done (it holds `verified_hash` and `verified_commit`). A `ruleset` that is not a plain x.y.z is ignored. Then the chain below. The five constants are one release, and a test names the equality (D-15). Other rules follow the record or the plan instead and do not ask this pin: the Phase 2 grounds rule (which a ticket claimed earlier keeps) and the plan fix scope read the pin at the first round of the record
 * (GROUNDS_V2_FROM, `recordPins`, and the round facts of review.md), the version 2 review record reads it at the first review round (RECORD_V2_FROM),
 * and the plan size rule reads the pin at the plan's baseline commit (PLAN_SIZE_FROM, `planPins`). So a record begun after an upgrade, on a ticket
 * claimed before it, gets the grounds rule and keeps the five approach rounds. The chain: the host's claim fact (`claimPins[id]`: the pin at the
 * ticket's claim commit, the newest `claim: <id>` commit that is not on the default ref, else the newest overall, and at that commit's merge base with the
 * default ref; a ticket with no claim commit has no fact); a fact with `error` is false (the new rules apply, fail closed); with no fact (no claim commit, no git)
 * the working-tree pin decides, as `planSizeMissing` falls back.
 */
export function claimPinBefore(snapshot: RepoSnapshot, id: string, from: string): boolean {
  const fact = Object.hasOwn(snapshot.claimPins ?? {}, id) ? snapshot.claimPins![id] : undefined;
  if (fact !== undefined && 'error' in fact) return false; // fail closed first: a hand edit cannot lower the rules past a failed read
  if (fact?.ruleset !== undefined && PLAIN.test(fact.ruleset)) return pinBefore(from, fact.ruleset); // what the branch first held
  // CR-01: a claim fact with a pin is what git says, and nothing in the working tree outranks it. The field decides only when git has no usable fact AND the ticket is done: that is a finished
  // ticket whose claim commit a squash or rebase merge dropped (D-02), where the field is all there is. With no fact on a ticket that is not done, the ticket was never claimed (`accord approve`
  // requires no claim) or is still in flight, and a field there is a hand edit that nothing checks (a later claim overwrites it): the working-tree pin decides, so the new rules apply.
  const ticket = Object.hasOwn(snapshot.tickets, id) ? snapshot.tickets[id] : undefined;
  const finished = ticket?.frontmatter?.verified_commit !== undefined && ticket.frontmatter.verified_hash !== undefined;
  const own = fact?.pin !== undefined || !finished ? undefined : ticket?.frontmatter?.ruleset;
  if (own !== undefined && PLAIN.test(own)) return pinBefore(from, own);
  const { pin, basePin } = fact ?? { pin: snapshot.config?.accord, basePin: undefined };
  return pinBefore(from, pin, basePin);
}

/**
 * ST-LN-22 D-08b: true only when the ticket's own frontmatter `ruleset` is a plain x.y.z not before `from`. Lint has no claim facts, so a Phase 7 rule that lint holds reads the release the ticket was
 * created or claimed under here: a ticket with no `ruleset` (every ticket older than RULESET_FROM, and a hand-written draft) or an older one is not judged, so no existing ticket is refused by a rule
 * that ships later. A hand edit that lowers the field only skips lint's early warning; the gate reads the claim fact, which outranks it (claimPinBefore). Read only for a Phase 7 cut-off.
 */
export function rulesetFrom(ticket: Ticket | undefined, from: string): boolean {
  const ruleset = ticket?.frontmatter?.ruleset;
  return ruleset !== undefined && PLAIN.test(ruleset) && compare(ruleset, from) >= 0;
}

/** ST-LN-91 WR-01: the git error text when the host failed to read the claim pin of `id` (the new rules then apply), else undefined. */
export function claimPinError(snapshot: RepoSnapshot, id: string): string | undefined {
  const fact = Object.hasOwn(snapshot.claimPins ?? {}, id) ? snapshot.claimPins![id] : undefined;
  return fact !== undefined && 'error' in fact ? fact.error : undefined;
}

/**
 * ST-LN-91 WR-04: the sentence a plan answer (`accord round --plan`, `accord gate plan`) adds when git failed reading the claim pin of `id`: the git error, and that
 * the new plan rules apply because of it (fail closed). Undefined when the claim pin was read, so a ticket that has one is answered as before.
 */
export function claimPinNote(snapshot: RepoSnapshot, id: string): string | undefined {
  const error = claimPinError(snapshot, id);
  return error === undefined ? undefined : `${error}; the claim pin could not be read, so the new plan rules apply`;
}

/** True only when `pin` is a plain x.y.z below RECORD_V2_FROM and, when `basePin` is a plain x.y.z, not below `basePin`. */
export function pinAllowsV1(pin: string | undefined, basePin?: string): boolean {
  return pinBefore(RECORD_V2_FROM, pin, basePin);
}
