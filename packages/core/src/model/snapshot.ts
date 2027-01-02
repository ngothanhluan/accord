// D-28 input contract and the RepoSnapshot model (D-30 to D-32, D-42, D-46). Type-only file.
// Plain records and arrays, never Map/Set, so JSON.stringify of a snapshot is the golden (D-54).
import type { SubjectName } from '../commits/subjects.js';
import type { LensMode } from '../lens/spec.js';
import type { SliceRecords } from '../plan/slice-record.js';
import type { SlopHit } from '../slop/match.js';
import type { LoadFinding } from './finding.js';

export interface SnapshotInput {
  files: Record<string, string>; // repo-relative key -> text; everything under accord/ plus the tokens file (D-30)
  tree: string[]; // every path in the repository, content-free (D-30)
  // D-78: host-supplied git facts, following the D-72 precedent for `tests`. `authors` is keyed by
  // repo-relative posix path, plus one entry keyed by the value of `commit` carrying the gated commit's
  // author. Absent — not undefined — when the host cannot supply it, so the D-54 goldens are unchanged.
  git?: { commit: string; authors: Record<string, string> };
  // Spec §5: host-supplied claims, ticket id -> author of the tip of branch t/<id>. Absent when the host
  // has none, so the D-54 goldens are unchanged.
  claims?: Record<string, string>;
  // Ticket id -> newest committer time (unix seconds) over its records and claim branch. Absent when the host has none.
  lastActivity?: Record<string, number>;
  // Ticket id -> whether the branch its work is on (its claim branch, or its newest slice branch) is on a remote, from the remote-tracking refs the loader already lists. Absent when the host has none.
  claimOnOrigin?: Record<string, boolean>;
  // Host-supplied ancestry: plan baseline sha -> is it an ancestor of HEAD. Absent when the host supplies none.
  ancestors?: Record<string, boolean>;
  // Host-supplied: baseline sha -> the plans' non-new `files:` paths that exist at that commit. Absent when the host supplies none.
  baselineFiles?: Record<string, string[]>;
  // Host-supplied: a recorded verified_commit or verification commit, as written -> paths changed from it to HEAD.
  // Present only when the sha is an ancestor of HEAD.
  recordsSince?: Record<string, string[]>;
  // Host-supplied with recordsSince, under the same keys: the paths of that list whose mode before or after is neither a regular non-executable file nor absent (a symlink, an executable,
  // a submodule), so a committed map path holding one is not the map. A key is present only when its list is not empty.
  oddModesSince?: Record<string, string[]>;
  // Host-supplied by gate done for the gated ticket: a recorded verified_commit or verification commit that is not an ancestor of HEAD
  // (a rebase or a team script rewrote it), lower case -> what the contents of the ticket's files did since. Absent when the host supplies none.
  contentSince?: Record<string, ContentSince>;
  // Host-supplied by gate done for the gated ticket: each commit its ticks and review were made against (lower case) -> the product files as they stood there and at HEAD. Absent when the host supplies none.
  productSince?: Record<string, ProductSince>;
  // Claim branch templates in force ('t/{id}', 'feature/{id}'), each `{type}` already expanded to one template per word of branch_types (D-11). Absent when only the default applies.
  branchTemplates?: string[];
  // Ticket id -> short name of the winning claim ref ('feature/ST-AN-2'). Absent when no claim exists.
  claimBranches?: Record<string, string>;
  // The template a new claim is named by; absent when it is 't/{id}'.
  claimTemplate?: string;
  // Ticket id -> the subject of the last commit that touched its plan.md and whether plan.md has no uncommitted
  // change. A plan is ready when clean and the subject is exactly the `plan_ready` subject of the id (`plan: <id> ready`, or the current or a legacy template). Absent when the host supplies none.
  planFacts?: Record<string, { subject?: string; clean: boolean }>;
  // Phase 08.8.1 D-05: ticket id -> the first of its folder's plan.md and ledger.md that is on disk but git ignores (`ignored`), else its plan.md when git lists it as untracked (`untracked`; an untracked ledger.md is the normal state after task-done), for a ticket whose plan.md is on disk.
  // A ticket whose plan.md and ledger.md git holds has no entry. Absent when the host supplies none.
  trackFacts?: Record<string, { state: 'ignored' | 'untracked'; path: string }>;
  // Ticket id -> the commits after its start commit (verified_commit, else verification.md's commit) on its own tip
  // that the default ref does not hold, oldest first. Present only for a ticket whose start commit is not on the default ref.
  afterVerify?: Record<string, AfterVerifyCommit[]>;
  // Ticket id -> its review.md: `clean` when the file is committed with no uncommitted change; `files`, every path changed by
  // the review commit, the last commit whose change to review.md adds or removes a `## Round ` line; absent when the host supplies none.
  reviewFacts?: Record<string, { clean: boolean; files?: string[] }>;
  // ST-LN-62: ticket id -> its branch diff; host-supplied by gate done for a ticket with `lane:`. Absent when the host supplies none.
  branchFacts?: Record<string, BranchFact>;
  // ST-LN-17: ticket id -> each ## Return from verify sha in its review.md -> whether the host confirmed it. Absent when the host supplies none.
  returnFacts?: Record<string, Record<string, boolean>>;
  // ST-LN-57: ticket id -> the round facts the host read from git (heads, ranges, pin). Absent when the host supplies none.
  roundFacts?: Record<string, RoundFacts>;
  // ST-LN-94 CR-01, CR-02: lane R ticket id -> its research fact. Absent when the host supplies none, which counts no record as the result.
  researchFacts?: Record<string, ResearchFact>;
  // Phase 15 D-29: ids of tickets whose code merged into the default ref, host-supplied by the dashboard's claim view. Absent when the host supplies none.
  mergedClaims?: string[];
  // Host-supplied by a one-ticket load only, which reads the records of one ticket and its relations: the id of every ticket file in accord/tickets/. A reader that asks whether an id is a ticket
  // asks it too. Absent from a full load, whose `tickets` hold every one; lint, the audit and the dashboard load in full.
  ticketIds?: readonly string[];
  // Host-supplied by a one-ticket load only: every report case id that a scenario of a ticket left out of the load names with `@test:`. Absent from a full load, and when the host did not need it.
  namedElsewhere?: readonly string[];
  // Host-supplied texts of named archived tickets and, for show, their folders, keyed by their accord/archive/ path. Absent when no reader asked; a file outside accord/archive/ is ignored.
  archive?: Record<string, string>;
}

/**
 * ST-LN-94 CR-01, CR-02: what git says of a lane R ticket's research. `claimTime` is the author time (seconds, kept by a rebase: REVIEW2 WR-03)
 * of the claim commit accord budget clocks from; `changed` maps each listed record the branch added or changed after that commit to the time
 * (seconds) of its last change: the author time of the last commit that touched it, or the host's clock for a change not yet committed.
 * REVIEW2 CR-01: with no claim commit to read (the default branch after a squash merge), `claimTime` is absent and `changed` holds the records
 * changed from the commit that added the ticket file on. `error` when git could not say, or the ticket has neither commit.
 */
/** ST-LN-96 D-04: `changed` is the ticket's files whose contents differ between the recorded commit and HEAD (empty: none); `absent`: the commit is not in this clone. */
export type ContentSince = { changed: string[] } | { absent: true };

/**
 * What the host read of the five product files for one commit a ticket's ticks or review were made against: their texts there (`before`) and at HEAD (`after`), keyed by repo path, a file absent at one side
 * absent from that map. `added` holds the lines the ticket's branch adds to files a security content pattern reads and `paths` the paths it changes, read only when security.md differs between the two sides;
 * `error` when git could not say.
 */
export type ProductSince = { before: Record<string, string>; after: Record<string, string>; added?: string[]; paths?: string[] } | { error: string };

/**
 * What the host read of the business rules file (accord/product/business-rules.md) for the gated ticket: its text at HEAD, at the revision `gate done --base` names (the pull request's base tip) and at the ticket's
 * claim commit; a file absent at a revision that was read is the empty text, and a revision the host could not read has no key. `error` when git could not say.
 */
export type RuleTexts = { head?: string; base?: string; claim?: string } | { error: string };

/**
 * Phase 15 D-23, D-25: what the host read of one ticket's records at the merge base of HEAD with the default branch (`base`, a commit) and at HEAD. `done` is whether the ticket is done at `base`;
 * `records` and `head` map each path of the ticket's file and folder to its text there, a path absent at one side is absent from that map.
 */
export interface BaseRecords { base: string; done: boolean; records: Record<string, string>; head: Record<string, string> }

export type ResearchFact = { error: string } | { claimTime?: number; changed: Record<string, number> };

/** ST-LN-57: one commit of a round's range: its kind and the paths it changes (for a merge, the paths its remerge diff shows). */
/** `sliceBuild`: a later slice was built with this commit, between a round that holds nothing of the slice and the round after it, so it is no fix of the round before. */
export interface RangeCommit { sha: string; kind: 'commit' | 'merge' | 'episode'; files: string[]; sliceBuild?: true }
/** ST-LN-91 D-11: the pin in accord/config.yml at the commit that first added a `## Round` heading to plan-review.md or approach-review.md, and at that commit's merge base with the default ref; `error` when git could not say. */
export type RecordPin = { pin?: string; basePin?: string } | { error: string };
/**
 * ST-LN-91 D-15: the pin at a ticket's claim commit and at its merge base with the default ref; `{ error }` when git failed reading it.
 * ST-LN-96 D-02: `ruleset` is the string `ruleset` the ticket file first held on its branch (absent when no commit wrote one, or a non-string): the one at the claim commit, else the
 * one in the first commit since the claim that wrote it (the backfill of a ticket claimed before RULESET_FROM), `rulesetCommit` being that commit. A rebase rewrites the claim commit
 * onto the new base, so the config pin at it moves, and the ruleset the first commit wrote does not.
 */
export type ClaimPin = { sha?: string; pin?: string; basePin?: string; ruleset?: string; rulesetCommit?: string } | { error: string };
/** ST-LN-91 D-14: one hunk of `git diff -U0` between two texts of plan.md: the old and new first line and line count (a count of 0 places the hunk after the line named). */
export interface PlanHunk { oldStart: number; oldCount: number; newStart: number; newCount: number }
/** ST-LN-91 D-14: the planner's fix of plan.md as the host read it: the commit it started from, its hunks and both texts; `error` when git could not say. */
export type PlanFix = { base: string; hunks: PlanHunk[]; old?: string; new?: string } | { error: string };
/** ST-LN-57: round j's head as the host read it: `high` the nearest code commit below the round's record, `low` the previous head. */
export interface HeadFact { high: string; low?: string; bound?: boolean | 'unknown' } // bound: version 2 only; 'unknown': the head names no commit
export type RoundFacts =
  | { error: string }
  | { pin?: string; pinAt?: string; basePin?: string; baseAt?: string; skip?: 'on-default'; heads: HeadFact[]; ranges: RangeCommit[][] };
/**
 * ST-LN-36 D-05 (5): the security triggers of each recorded review round's own package, as the host read them from git: one entry per `## Round` of review.md in record order (cycles flattened),
 * `head` the round's typed head and `triggers` the rendered triggers of the package from the previous round's head (round 1: the first round's base) to it; empty for a final review. `error` when git
 * could not say.
 */
export type SecurityFacts =
  | { error: string }
  // `sensitive`: a changed path of that round's package is under `sensitive:` in accord/config.yml, which the reviewer dispatch of its refusal reads as the sensitive trigger
  // `error`: git could not read that round's package (its `triggers` are empty and mean nothing); the security rule refuses that round, and a lens refusal reads it as a trigger
  // `newer`: ids of the patterns that match the round's package under the checkout's accord/product/security.md and not under the list in force at the round's head (accord's defaults with that commit's file).
  // Absent when there is no such id, when the checkout has no such file, and when git could not read it at a round's head: a refusal then says nothing about time
  | { rounds: { head: string; triggers: string[]; sensitive?: true; error?: string; newer?: string[] }[] }
  // Phase 08.8 D-03: with the review stage off there are no rounds; `triggers` are those of the ticket's cumulative diff (round-one base to HEAD) and `sinceReview` those of the diff from the commit the
  // ledger records its security review at to HEAD, absent when the ledger names no commit
  // `sensitive`: a changed path of the ticket's whole diff is under `sensitive:` in accord/config.yml
  | { ticket: { triggers: string[]; sinceReview?: string[]; sensitive?: true } };
/**
 * Phase 11 D-05, Ruling R9: the team lenses each recorded review round's own package printed, as the host recomputed them from git and the lens files at the default branch: one entry per `## Round` of
 * review.md in record order (cycles flattened), `head` the round's typed head and `lenses` the names its package printed (empty for a round whose package names none: every round but the first of the
 * record and each `(final review)`). `modes` is each lens's `on_finding`, for the refusal text; `note` says the lens files were read from the checkout, as the package says. `error` when git could not say.
 */
export type LensFacts =
  | { error: string }
  // `sensitive`: a changed path of that round's package is under `sensitive:` in accord/config.yml, which the reviewer dispatch of its refusal reads as the sensitive trigger
  // `otherRepoOnly`: the names of the lenses whose `paths` are non-empty and all `<repository>:` entries; absent when there are none
  | { rounds: { head: string; lenses: string[]; sensitive?: true }[]; modes: Record<string, LensMode>; note?: 'no-default-ref'; otherRepoOnly?: string[] };
/**
 * Phase 8.5 D-19: one executor fix report (`.accord-reports/<id>/fix-<k>.md`) as the host read it: its file name and each `places checked: <n>: <place>, <place>…` line, `n` the finding's
 * number (`<n>` or `<round>.<n>`), `cycle` the cycle a line names (`<round>.<n> cycle <c>`, none for a line that names none: cycle 1) and `places` the listed places as written, trimmed.
 */
export interface FixReport {
  file: string;
  places: readonly { n: string; places: readonly string[]; cycle?: number }[];
}

/**
 * Phase 8.1 D-14, D-17, D-20: the slop hits of a ticket's cumulative diff as the host read them from git (the list `accord review-package` prints under `## Slop`), and how many lines of the team's
 * slop file did not read; `error` when git could not say or the ticket's plan records no baseline. gate.slop-unresolved fails closed on it.
 */
export type SlopFacts = { hits: SlopHit[]; unread: number } | { error: string };

/** Full shas, first parent first; `files` are the paths the commit changes (for a merge, the paths its remerge diff
 * shows), absent for a merge whose own changes git could not show. */
export interface AfterVerifyCommit {
  sha: string;
  parents: string[];
  files?: string[];
  oddModes?: string[]; // the paths of `files` the commit gave a mode other than a regular non-executable file or none, on either side; present only when there is one
}

/** ST-LN-62: one path the branch changes from its merge base with the default branch to HEAD, renames split. */
export interface BranchChange {
  path: string;
  kind: 'added' | 'deleted' | 'modified' | 'mode' | 'type'; // 'mode': status M with differing modes; 'type': status T
  lines: number; // the larger of lines added and lines removed under -b --ignore-blank-lines --ignore-cr-at-eol; 0 when binary
  binary?: true;
  calls?: string[]; // added lines, under the same whitespace flags, that the call sign matches; present only when non-empty
  oddMode?: true; // either mode is neither a regular non-executable file nor absent (a symlink, an executable, a submodule); present only then
  pkg?: { base?: string; head?: string }; // a file named package.json: its text at the merge base and at HEAD, each absent when the file is
}

/**
 * #466: what gate.test-untraced reads beyond the branch diff: the host's git status paths (`uncommitted`), and the texts of accord/tests-baseline.txt at the merge base with the default
 * branch and in the working tree, each null when the file is absent there; `error` when git could not read them.
 */
export type UntracedFacts = { uncommitted: string[]; baselineAtBase: string | null; baselineNow: string | null } | { error: string };

/** ST-LN-62: the branch diff of one lane ticket, or why the host could not read it. */
export type BranchFact =
  | { error: string }
  | {
      base: string;
      changes: BranchChange[];
      synced: string[];
      baseConfig?: string;
      scope?: { commit: string; paths: string[] };
      untracedFacts?: UntracedFacts; // #466: absent means not read, and gate.test-untraced answers as before
    };

export interface Line {
  line: number; // 1-based Markdown line
  text: string; // the line without its terminator
}

export interface Section {
  heading: string; // raw text after '## ', trailing #s stripped: 'Acceptance criteria'
  line: number; // Markdown line of the heading
  lines: Line[]; // every line after the heading up to the next '## ' heading, fences included
}

export interface ScenarioRef {
  name: string; // 'Connexion réussie'
  keyword: 'Scenario' | 'Scenario Outline'; // English name in every dialect (D-50)
  line: number; // Markdown line of the Scenario keyword (D-46)
  tags: string[]; // every tag on the scenario, raw: ['@ac-1', '@smoke']
  acTag?: string; // first tag matching @ac-n, without the '@': 'ac-1'
  steps: string[]; // Background steps then scenario steps, whitespace-collapsed (D-47, D-48)
}

export type Lane = 'S' | 'M' | 'L' | 'P' | 'R';

export interface TicketFrontmatter {
  id: string; // 'LOGIN-1', kept verbatim (D-34)
  title: string;
  type: 'epic' | 'story' | 'bug';
  status: 'draft' | 'open' | 'closed' | 'archived' | 'dropped';
  parent?: string; // 'EPIC-1'
  tracker?: Record<string, string>; // { shortcut: '1234' } — values are always strings
  ui: boolean; // defaults to false in the loader, not the schema (D-21)
  ui_repo?: string; // the `repos:` name of the repository that holds this ticket's screen when it is not this one (GitHub #549); no loader default
  design?: string; // 'https://www.figma.com/file/abc'
  assumptions?: { text: string; confirmed: boolean }[];
  lane?: Lane; // spec §3: present opts the ticket into the workflow-layer contract
  depends_on?: string[]; // spec §5: ticket ids that must reach done first
  related?: string[]; // ST-LN-22 D-08: ticket ids this ticket continues or builds on; a link only, outside every hash and every gate
  // ST-LN-13: repository paths of research records under accord/research/; optional
  research?: string[];
  priority?: 'high' | 'medium' | 'low';// how the dashboard ranks this ticket; absent means medium
  change?: string; // issue #341 D-04: the kind of change, one word of branch_types, which `{type}` in the claim branch template renders
  approved_hash?: string; // spec §4: written by `accord approve`, 'fnv1a64:<16 hex>'
  ac_hash?: string;
  ruleset?: string; // ST-LN-96 D-02: the accord pin the ticket was claimed under, written by the claim; 'x.y.z' (a pre-release is ignored by the readers)
  verified?: string[]; // ['ac-1']
  verified_hash?: string; // D-76: the AC hash the ticks were made against, 'fnv1a64:<16 hex>'
  verified_commit?: string; // D-76: the commit sha those ticks were made against, at least 7 hex characters
}

export interface Ticket {
  id: string; // file stem: 'LOGIN-1' (D-04)
  file: string; // 'accord/tickets/LOGIN-1.md'
  frontmatter?: TicketFrontmatter; // undefined when the document fails the schema (D-32)
  sections: Section[]; // every '## ' section in document order
  requirements: Line[]; // EARS lines under '## Requirements' (D-41)
  scenarios: ScenarioRef[]; // from gherkin fences under '## Acceptance criteria' (D-36)
}

export interface VerificationFrontmatter {
  ticket: string; // 'LOGIN-1'
  commit: string; // '1234567' — always a string
  reviewed_on: string; // '2026-09-01' — always a string
}

export interface EvidenceBlock {
  acTag: string; // 'ac-1' from '## @ac-1 <name>' (D-42)
  name: string; // the text after the tag, for humans
  line: number; // Markdown line of the block heading
  result?: 'pass' | 'fail' | 'blocked'; // undefined when missing or invalid (finding load.result-invalid)
  evidence: string; // text after 'Evidence:' to the end of the block, trimmed; may be ''
  evidenceWithLabels: string; // the same text with the Tier, Evidence commit, Owner and UI repository lines kept: what a ticket claimed before those labels were set aside reads as evidence; may be ''
  tier?: 'command' | 'verifier' | 'manual' | 'owner check'; // Phase 11 D-10, D-16: the `Tier:` line; undefined when absent or invalid (finding load.tier-invalid)
  evidenceCommit?: string; // Phase 11 D-11: the `Evidence commit:` line, 7 to 40 hexadecimal characters; undefined when absent or invalid (finding load.evidence-commit-invalid)
  owner?: string; // Phase 11 D-16: the words inside the quotes of the `Owner: "<words>"` line; undefined when absent, unquoted or empty
  ownerLineUnread?: number; // Markdown line of the `Owner:` line when it gives no owner (a double quote inside the words, no quotes, or no words); absent when the block has no such line or it reads, never set with owner
  answers?: { path: string; line: number }; // the `Answers: <path>` line of an owner-check block: where the owner's answers were written, and its Markdown line; absent when the block has no such line or it holds no path. Never evidence text
  uiRepo?: { name: string; sha: string }; // GitHub #549: the `UI repository: <name> <sha>` line of a block whose screen lives in another repository; undefined when absent or unreadable (finding load.ui-repository-invalid)
  uiRepoUnread?: number; // BUG-LN-29: Markdown line of the first `UI repository:` line when it does not read as <name> <sha>; absent when the block has no such line or its first one reads, never set with uiRepo
}

/**
 * Phase 08.9.3 D-07: one `## Repository <name>` section of verification.md, the verifier's record of another repository's part of the ticket. `suite` is its `Suite: passed|failed <command>` line; each `Slice: <n>` line opens a group
 * that the `PR: #<number>`, `Verified head: <40 hex>` and `Merged: <40 hex>` lines after it belong to (a value that does not read is not stored: its line is in `unread`). A group is listed as written, so two groups of one slice are both here.
 */
export interface RepoRecordSlice {
  n: number;
  line: number; // Markdown line of the `Slice:` line
  pr?: number;
  verifiedHead?: string; // 40 hexadecimal characters as written
  merged?: string;
}
export interface RepoRecord {
  name: string;
  line: number; // Markdown line of the section heading
  suite?: { result: 'passed' | 'failed'; command: string; line: number };
  slices: RepoRecordSlice[];
  // every label line that was not read, and why: `malformed` (its value does not read), `repeated` (the label is already read in its group, or the suite line already read) or `orphan` (it follows no `Slice:` line that reads: before the first
  // group, or after a `Slice:` line that did not read). `n` is the slice number of the group the line sits in; absent for the suite line and an orphan
  unread: { line: number; label: 'Suite' | 'Slice' | 'PR' | 'Verified head' | 'Merged'; text: string; why: 'malformed' | 'repeated' | 'orphan'; n?: number }[];
}

export interface Verification {
  ticket: string; // folder name: 'LOGIN-1'
  file: string; // 'accord/tickets/LOGIN-1/verification.md'
  frontmatter?: VerificationFrontmatter; // undefined when the document fails the schema (D-32)
  blocks: EvidenceBlock[];
  repos?: RepoRecord[]; // Phase 08.9.3 D-07: the `## Repository <name>` sections in document order, the first of a name only; absent when the file has none
  unfinished?: number; // ST-LN-72 D-11: 1-based line of the `<!-- accord: unfinished -->` marker in the raw text; absent when the file does not carry it
  proposed?: Proposal[]; // the `Proposed:` lines of the `## Proposed` section, the verifier's suggestions for the product files; absent when there are none
  proposedRefused?: { line: number; reason: string }[]; // the lines of that section that open as a proposal and fail its checks
}

/** The kinds of product line a proposal is for: the three product files, the team's conventions and its security triggers. */
export type ProposalKind = 'rules' | 'glossary' | 'candidates' | 'conventions' | 'security';

/** One `Proposed: <kind> <action line>` line of a record: the action as the product writer reads it, the whole line as written, and its line in the file. */
export interface Proposal {
  kind: ProposalKind;
  action: string;
  text: string;
  line: number;
}

export interface PlanTask {
  n: number; // 3, from '## Task 3: <title>'
  title: string;
  line: number; // Markdown line of the task heading
  covers: string[]; // tokens of the first 'covers:' line: ['@ac-1', 'D-02']
  files: string[]; // path tokens of the first 'files:' line, `(new)` dropped
  newFiles: string[]; // the paths of that line followed by `(new)`
  // ST-LN-10 D-12: one entry per newFiles path, in `files:` line order: `like` the model path of `(new, like <path>)`, `none` the reason of `(new, no model: <reason>)`, `unread` a `(new…` clause
  // that is neither form, as written; all absent for a bare `(new)`. The model path is never in `files`.
  models: { path: string; like?: string; none?: string; unread?: string }[];
  // Phase 08.9.3 D-05, D-09: the paths of `files:` written `<name>:<path>` (another repository's, in `repoFiles`; a new one also in `repoNewFiles`, with its clause in `repoModels`, where `like` stays as written,
  // `<name>:<path>` or a plain path), and `repo` the one other repository a task is built in (every path and model path in it, none in this repository). `files`, `newFiles` and `models` keep this repository's paths only. All four are
  // absent for a task that names no `<name>:<path>` token, so a plan without one parses to exactly the object it did before.
  repoFiles?: { repo: string; path: string }[];
  repoNewFiles?: { repo: string; path: string }[];
  repoModels?: { repo: string; path: string; like?: string; none?: string; unread?: string }[];
  repo?: string;
  verify: string[]; // report case ids of the first 'verify:' line, `(@ac-n)` markers dropped
  maps: { test: string; ac: string }[]; // each `(@ac-n)` marker with the test id before it: { test: 'a#x', ac: '@ac-1' }
  // Phase 10 D-13: each `manual: @ac-<n> — <reason>` line outside a fence and a comment, in file order: the criterion as written, the reason (empty when there is none) and the line; absent when the task holds none
  manual?: { ac: string; reason: string; line: number }[];
  // ST-LN-91 D-09: the first `after:` line outside a fence and a comment: the task numbers it names and the tokens it holds that are neither `none` nor a task number; absent with no such line or no token on it
  after?: { line: number; tasks: number[]; unread: string[] };
  lines: Line[]; // every line under the heading up to the next '## ' heading, fences included
}

/**
 * Phase 15 D-09: one `## Slice <n>: <title>` section of plan.md. `tasks` are the task numbers of its first `tasks:` line (a token that is not a task number goes to `unread`), `covers` the tokens of its first
 * `covers:` line, `estimate` the lines it expects to add plus delete, by kind, from its first `estimate:` line (`skills` is counted with `docs`; a part that does not read goes to `unread`).
 */
export interface PlanSlice {
  n: number; // 2, from '## Slice 2: <title>'
  title: string;
  line: number; // Markdown line of the slice heading
  tasks: number[]; // [3, 4], from 'tasks: 3, 4'
  covers: string[]; // ['@ac-2'], from 'covers: @ac-2'
  estimate?: { code?: number; test?: number; docs?: number }; // from 'estimate: code 300, test 600, docs 150'; absent with no such line
  unread: string[]; // tokens of tasks: and estimate: that are not read; Phase 08.9.3 D-09: a second token of repo: too
  repo?: string; // Phase 08.9.3 D-09: the first token of the first `repo:` line; absent means this repository
  estimateUnread?: string[]; // the estimate: tokens among them; absent when every token read (review B-WR-05)
}

export interface Plan {
  file: string; // 'accord/tickets/LOGIN-1/plan.md'
  tasks: PlanTask[];
  slices?: PlanSlice[]; // Phase 15 D-09: every '## Slice n' section in document order; absent when the plan has none
  beforeTasks?: Line[]; // every body line above the first '## Task n' heading, comments and slice headings included, with its line in the file; absent when no heading opens a task
  preamble: string; // the plan body above the first '## Task n' or '## Slice n' heading, verbatim
  baseline?: string; // frontmatter `baseline:`, a string as written; absent when there is none
  repoBaselines?: Record<string, string>; // Phase 08.9.3 D-05: every frontmatter `baseline_<name>:` string, keyed by the repository name as written; absent when there is none
  planHash?: string; // frontmatter `plan_hash:` as written, recorded by `gate plan`; absent when there is none
  bodyHash: string; // fnv1a64 of the normalised text below the frontmatter
  unfinished?: number; // ST-LN-72 D-11: 1-based line of the `<!-- accord: unfinished -->` marker in the raw text; absent when the file does not carry it
}

/** ST-LN-72 review round 1: debug.md, read only for the marker of its last open episode. */
export interface Debug {
  file: string; // 'accord/tickets/LOGIN-1/debug.md'
  unfinished?: number; // 1-based line of the `<!-- accord: unfinished -->` marker that is the first line under the last open `## Episode <n>` heading; absent otherwise
}

export interface Ledger {
  file: string; // 'accord/tickets/LOGIN-1/ledger.md'
  done: Record<string, string>; // task number -> commit sha of its first done line
  rulings: string[]; // every 'Ruling: …' line, list marker stripped
  rulingsSection?: string[]; // the '## Rulings' section's non-blank lines as written, comments stripped; absent without one
  wordingOnly?: { path: string; reason: string }[]; // every 'Wording-only: <path> — <reason>' line; absent when none
  // '- <review|plan|approach> <r>.<n>[ cycle <k>]: …' lines of the first '## Deferred' section; failingCase: the line holds ' — failing case: <case>' (ST-LN-91 D-12); absent when none
  deferred?: { kind: 'review' | 'plan' | 'approach'; round: number; n: number; cycle: number; failingCase?: true }[];
  // the owner's per-finding accepts, from the first '## Owner decisions' section: `- accepts <review|approach> <r>.<n>[ cycle <k>]: "<the owner's words>"[ — <what stays open>]`; cycle is 1
  // when absent, line is the file line; never a Ruling; absent when there are none
  ownerDecisions?: { kind: 'review' | 'approach'; round: number; n: number; cycle: number; words: string; open?: string; line: number }[];
  // every other non-blank line of that section (no quoted words, a bad id, an unknown kind, a `Ruling:` line), comments and fences left out, cut at 160 characters, so a refusal can name it; absent when there are none
  ownerDecisionsUnread?: { line: number; text: string }[];
  // the '## Epic lessons' section's non-blank lines with their file line numbers, closed comments removed; a line that opens a comment that never closes is kept as written, so the reader withholds it
  // (ST-LN-28 D-15, Phase 08.8 D-05); absent when there are none
  epicLessons?: Line[];
  // Phase 08.8 D-03: the record of the security review while the review stage is off: the last `Security: lens security ran at <sha>` line of the first `## Security` section (its file line and the
  // sha as written), and every other non-blank line of that section, comments stripped, as `securityUnread`; each absent when there is none
  securityReview?: { line: number; head: string };
  securityUnread?: { line: number; text: string }[];
  // the owner's answers to proposals, from the `## Product` section: `- yes: <proposed line>` and `- no: <proposed line> — <reason>` (the line is cut at the last ` — `; a proposal's own ` — ` is rejoined when it is matched); absent when there are none
  product?: { yes: string[]; no: { line: string; reason: string }[] };
  conventions?: string[]; // the non-blank lines of the `## Conventions` section as written, comments and fences left out; absent when there are none
  // the committed start and pull request of each slice (`- slice <n> start <sha>[ <repo>]`, `- slice <n> pr #<N>[ <repo>]`), keyed `<n>` or `<n> <repo>`, merged from the `## Slices` section of ledger.md and of every record file `slices/claim.md` / `slices/<k>.md` of the ticket; absent when none holds a valid line
  slices?: SliceRecords;
}

export interface Review {
  file: string; // 'accord/tickets/LOGIN-1/review.md'
  verdict?: string; // the value of the last 'verdict:' line
  line?: number; // its Markdown line
  trailing?: true; // a non-blank line follows the last verdict line
  confirmed?: string[]; // paths of 'Confirmed wording-only: <path>' lines in the last '## Round'; absent when none
  notInterface?: string[]; // paths of 'Not an interface: <path> — <reason>' lines in the last '## Round'; absent when none
  slopJustified?: { kind: string; path: string; line: number; reason: string }[]; // 'slop:<kind> <path>:<line> — <reason>' lines in the last '## Round' (Phase 8.1 D-17); absent when none
  proposed?: Proposal[]; // the 'Proposed: <kind> <action line>' lines of the last '## Round' that pass the proposal checks; absent when none
  proposedRefused?: { line: number; reason: string }[]; // the lines of that round that open as a proposal and fail them
}

export type Severity = 'Must' | 'Should' | 'Nice';
export interface RoundFinding {
  severity: Severity;
  line: number;
  text: string; // the line trimmed, as written
  // Version 2 only (ST-LN-57): the parts of the finding line the form names.
  n?: number;
  file?: string; // absent for `none`
  repo?: string; // the repository `file` is in when the location is written `<name>:<path>[:<line>]`; absent for this repository
  // withdrawn, repeated, owner: version 1 plan and approach lines only (ST-LN-91). notHeld (`does not hold: <path>:<line>`, Phase 10 D-14): version 1 plan and approach lines only. accepted (`accepted risk: <why>`, D-15): version 1 plan and approach lines
  // and version 2 review lines. ambiguous (`ambiguous ac-<n>: built "<reading>"`, D-15 (a)): version 2 review lines only. Whether an answer closes the finding is decided by round/answers.ts, by the claim pin, never by the reader.
  state?: 'open' | 'fixed' | 'deferred' | 'withdrawn' | 'repeated' | 'owner' | 'notHeld' | 'accepted' | 'ambiguous' | 'dropped';
  carried?: { round: number; n: number };
  notHeld?: { repo?: string; file: string; line: number }; // state 'notHeld' whose place reads `<path>:<line>`; absent when the segment names none (a record problem for a ticket claimed from the does-not-hold cut-off)
  why?: string; // state 'accepted': the reason after `accepted risk:`; absent when there is none
  ambiguous?: { ac: number; reading: string }; // state 'ambiguous': the criterion `ac-<n>` (its number) and the reading that was built
  dropped?: { repo?: string; file: string; line: number; evidence: string }; // state 'dropped' (Phase 10 D-11, version 2 review lines only): `dropped by judge: <path>:<line> "<evidence>"`, the place that shows the finding false and the judge's evidence; whether it closes the finding is decided by round/judge.ts
  repeatedAs?: { round: number; n: number }; // state 'repeated' with a target (ST-LN-91 RR-CR-01): the round.n the finding was repeated as
  risk?: 'data-loss' | 'security';
  test?: string;
  command?: string;
  restsOn?: { kind: 'ac' | 'decision' | 'Veto' | 'Correction' | 'Intent' | 'Understood' | 'Done when' | 'rule' | 'Rejected'; ref: string }; // ref: ac-<n>, D-<nn>, a rule id (kind rule), or the quote without its quotes
  restsOnAlso?: NonNullable<RoundFinding['restsOn']>[]; // ST-LN-91 round 7 CR-02: the further, different grounds the critic's block names after the first (never a record problem)
  // Version 2 review records only (ST-LN-56 D-08, D-10): the marks of a fixed finding.
  checked?: string[]; // `checked: <place>, <place>…`: each place `<path>` or `<path>:<line>`, at least one
  addressed?: { repo?: string; file: string; line: number }; // the re-reviewer's `addressed: <path>:<line>`
  notAddressed?: { repo?: string; file: string; line: number }; // the re-reviewer's `not addressed: <path>:<line>`
  judge?: 'holds' | 'unclear'; // Phase 10 D-11: ` — judge: holds` or ` — judge: unclear`, the verdict of the fresh accord-judge that checked the finding; whether it is honoured is decided by round/judge.ts (the claim pin), never by the reader
  owner?: string; // Phase 10 D-11: ` — owner: "<words>"`, the owner's words that close a risk finding the judge dropped (without them it keeps blocking); only honoured in the dropped state
  lens?: string; // Phase 11 D-06: ` — lens: <name>`, the team lens the reviewer of that lens made the finding for; honoured only for a lens the finding's own round printed (round/lens.ts)
  lensSection?: string; // the name of the `### Lens` heading the finding stands under in its round; set only when it stands under one
  kind?: string; // version 2 review lines: ` — kind: <id>`, the kind of defect as one id; whether the id is on the list is decided by round/kinds.ts, never by the reader
}
export interface RecordedRound {
  line: number; // of its ## Round heading
  findings: RoundFinding[];
  noFindings: boolean;
  head?: string; // version 2 only (ST-LN-57): the commit the round reviewed up to, lower case
  added?: true; // version 2 only: the heading says (added code round 1)
  final?: true; // version 2 only: the heading says (final review)
  security?: 'none' | 'ran'; // version 2 review records only (ST-LN-36 D-05 (3)): `Security: no pattern matched` or `Security: lens security ran`; 'ran' wins when a round holds both
  securityUnread?: { line: number; text: string }[]; // version 2 review records only: a line starting `Security:` that is neither form
  lenses?: string[]; // version 2 review records only (Phase 11 D-05): the names of each `Lens: <name> ran` line, in line order, each once
  lensUnread?: { line: number; text: string }[]; // version 2 review records only: a line starting `Lens:` that is not `Lens: <name> ran` with a lens name
  approachRisks?: { line: number; round: number; n: number; cycle: number; holds: boolean; place: string }[]; // version 2 review records only (GitHub #521): each `Approach risk <r>.<n>[ cycle <k>]: holds|does not hold — <path>:<line>` line (or a line range `<path>:<a>-<b>`), in line order; `place` is the place as written, `holds` false for `does not hold`
  approachRiskUnread?: { line: number; text: string }[]; // version 2 review records only: a line starting `Approach risk` that is not that form
  safeAlone?: { line: number; value: 'yes' | 'no'; reason: string }[]; // version 2 review records only (GitHub #523): each `Safe alone: yes|no — <reason>` line, in line order
  safeAloneUnread?: { line: number; text: string }[]; // version 2 review records only: a line starting `Safe alone:` that is not that form
  delivered?: { id: string; hash: string; added?: true }[]; // version 2 review, plan and approach records: the rules the host's `Delivered: <id> <hash>[; ...]` lines name, in line order, each id once
  tips?: { repo: string; slice: number; sha: string }[]; // version 2 review records only: each `Repository tip: <name> slice <n> <sha40>` line the host wrote, in line order, each repository and slice once; a line that does not read whole names none
  markUnread?: { line: number; text: string; lazy?: true }[]; // `lazy`: a risk slot written as the next line, no deeper than the finding (BUG-LN-22 WR-02); version 1 plan and approach records (ST-LN-91 round 5): the mark slots of the round (a segment or a block line that starts with a mark key) whose value does not parse
}
export interface RoundVerdict { value: string; quoted: boolean; line: number } // quoted: accepted-by-owner followed by a "sentence"
export interface RoundCycle { line: number; marker?: string; rounds: RecordedRound[]; verdicts: RoundVerdict[]; closed?: number }
export interface RoundRecord {
  file: string;
  kind: 'review' | 'plan' | 'approach';
  versioned: boolean; // a `Round record: 1` or `Round record: 2` line above the first ## heading
  version?: 2; // ST-LN-57: set only for `Round record: 2`
  cycles: RoundCycle[]; // always at least one; review: split at ## Return from verify; plan: split after ## Closed
  unreadable: { line: number; reason: string }[];
  // Phase 10 D-15, D-11, 10-ac-11: a version 2 review record that holds an `accepted risk:`, `ambiguous ac-<n>:` or `dropped by judge:` state, or a `judge:` or `owner:` mark: what `unreadable` was before those were read, for a ticket claimed before their cut-off. Absent when the record holds neither.
  legacyUnreadable?: { line: number; reason: string }[];
  // A plan or approach record only, and only when it has one: the lines whose `risk:` value starts with a security or data-loss kind and goes on as a sentence, which the reader takes as prose (no risk mark). `accord round` and `accord lint` warn about them.
  sentenceRisks?: { line: number; value: string }[];
}

/** ST-LN-91 D-04: one gray area of discuss.md: its group, its text, and the `D-nn` ids its answer became. */
export interface DiscussArea {
  line: number; // Markdown line of the list item
  group: string; // the part before the first ' — ', as written
  text: string; // the gray area in plain words
  decisions: string[]; // ['D-07', 'D-08']; empty when the line names none
  // Phase 10 D-12: a gray area that took its default ends ` — Ruling: <default> — <cost if wrong>` in place of a D-nn; `decisions` is empty whatever the default or the cost say, and either part may read empty (the gate refuses it).
  ruling?: { default: string; cost: string };
  // Present only with `ruling`: the reading of the same line before D-12, so a ticket claimed before DISCUSS_RULINGS_FROM gets its old reasons byte for byte (10-ac-11).
  legacy?: { text: string; decisions: string[] };
}
/** ST-LN-91 D-04: accord/tickets/<id>/discuss.md, the ticket's record of every gray area and the Decision it became. */
export interface Discuss {
  file: string; // 'accord/tickets/LOGIN-1/discuss.md'
  areas: DiscussArea[]; // the column-0 list items under every '## Gray areas' heading, in order
  extraHeadings?: number[]; // the lines of every heading of gray areas but the first exact '## Gray areas' (a repeat, or '## Gray areas (cont.)'); absent when there is none
}

export interface TicketWork {
  discuss?: Discuss; // discuss.md (ST-LN-91)
  plan?: Plan;
  debug?: Debug; // debug.md (ST-LN-72)
  ledger?: Ledger;
  review?: Review;
  rounds?: RoundRecord; // review.md as round records (ST-LN-17)
  planRounds?: RoundRecord; // plan-review.md as round records (ST-LN-17)
  approachRounds?: RoundRecord; // approach-review.md as round records (ST-LN-80)
}

export type RouteKey =
  | 'scout' | 'critic' | 'planner'
  | 'executor' | 'reviewer' | 'reviewer.final' | 'verifier' | 'debugger' | 'researcher' | 'judge';
// Phase 10 D-11: the judge's route key is a key of `models:` only; `agents:` takes every other route key (AgentRole), never the judge (Phase 11 Security Ruling).
export type AgentRole = Exclude<RouteKey, 'judge'>;
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
// the two reviewer routes. `model` and `effort` are the route's own level; `lens`, `lane` and `trigger` each hold a leaf per name (lane M, L or P; trigger security or sensitive). A nested-only route has no `model`.
export type ReviewerRouteKey = 'reviewer' | 'reviewer.final';
export type ReviewerLeaf = { model: string; effort?: Effort };
export interface ReviewerRouteConfig {
  model?: string;
  effort?: Effort;
  lens?: Record<string, ReviewerLeaf>;
  lane?: Partial<Record<'M' | 'L' | 'P', ReviewerLeaf>>;
  trigger?: Partial<Record<'security' | 'sensitive', ReviewerLeaf>>;
}

// Phase 11 D-01, D-17: what a team adds to one agent. An MCP entry is a server name the session already knows, or an inline definition: one key, the server name,
// holding its type and its url (http, sse, ws) or command (stdio). The schema allows no env, headers or credential, so a committed config never carries a secret.
export interface McpDefinition {
  type: 'stdio' | 'http' | 'sse' | 'ws';
  url?: string;
  command?: string;
  args?: string[];
}
export type McpEntry = string | Record<string, McpDefinition>;
export interface AgentAdditions {
  mcp?: McpEntry[];
  skills?: string[];
  tools?: string[];
}

export interface AccordConfig {
  accord: string; // '0.1.0'
  profile: 'build' | 'maintain';
  tracker: { adapter: 'none' | 'github-issues' | 'jira' | 'linear' | 'script'; repo?: string; url?: string; command?: string }; // ST-LN-97 D-12: each adapter's own key, enforced by the schema: repo (github-issues), url (jira, https only), command (script)
  design: { tokens: string }; // 'src/styles/tokens.css' or ''
  roles: ('ba' | 'dev' | 'designer')[];
  runtimes: ('claude' | 'codex' | 'cursor' | 'copilot')[];
  tests?: { report: string; affected?: string; full?: string; baseline?: 'flexible' | 'strict'; architecture?: string }; // Phase 10.1.1 D-19 amended: architecture is the one-line command that checks layer rules; `accord brief` prints it, the executor runs it when its task touches a layer, verify runs it after tests.full; never written into a plan's `verify:` line // #466 R17: baseline is the tests.baseline setting, absent means flexible // D-72: repo-relative path of the test report; commands the skills run
  build?: { parallel?: string; regenerate?: string }; // ST-LN-92 D-05: parallel, the executors that run at once, '1'..'99', absent means 3; YAML numerics stay strings. D-06: regenerate, the command the build skill runs on a conflict only in generated files; the CLI never runs it
  review?: { mode: 'human' | 'outcome'; post?: 'draft' | 'post' | 'auto'; resolve?: 'on' | 'off'; attribution?: 'on' | 'off'; auto_start?: 'start' | 'notice' | 'off'; bot_replies?: 'ask' | 'auto'; bot_rounds?: string; bot_effort_first?: 'lite' | 'balanced'; bot_effort_later?: 'lite' | 'balanced'; post_floor?: 'must' | 'should' | 'nice'; slice_lines?: string; judge?: 'on' | 'off' }; // Phase 10.1.1 D-07: post_floor is the lowest severity /accord-review-pr posts after the owner's yes and sends to a judge; absent means should // Phase 10 D-11: judge is the one switch of the judge step for the whole review stage, no setting per round; absent means on. Phase 15 D-32: post is how far accord posts without the owner's yes, draft (the default) holding everything; resolve and attribution are the two switches beside it, and `postingOf` of pr/levels.ts is their only reader, and of auto_start, how a session begins when a pull request waits, and of the four bot_ keys, how a bot review loop asks (bot_rounds is a number from 1 to 99 kept as text, and no level is max); // spec §7: absent means 'human', the 0.1.0 behaviour
  models?: Partial<Record<Exclude<RouteKey, ReviewerRouteKey> | 'architect' | 'auditor', { model: string; effort?: Effort }>> & { reviewer?: ReviewerRouteConfig; 'reviewer.final'?: ReviewerRouteConfig }; // the two reviewer routes also take lens (reviewer only), lane and trigger keys, and may hold only those; // absent entries use the default routing; architect and auditor are still accepted and have no effect (ST-LN-80, Phase 08.6 D-05)
  agents?: Partial<Record<AgentRole, AgentAdditions>>; // Phase 11 D-01, D-17: per role, MCP servers, skills and tools added to that agent's file by `skills sync`; keyed by the route keys of models (reviewer.final is the final reviewer), and the judge and the foreign reviewer take none (Security Ruling)
  ui?: { direction?: string; build?: string; review?: string; screenshots?: string }; // Phase 11 D-07: the skill of each UI role (a name of [a-z0-9:_-], the bare or the plugin form, rendered verbatim) and the one-line command that takes screenshots (may hold {dir}); build and review each render one extra agent file (accord-executor-ui, accord-reviewer-ui) that `accord brief` and the review dispatch name for UI work
  escalation?: { fix_round_tier_up: string }; // '1'..'5'; YAML numerics stay strings
  stale_days?: string; // digits; YAML numerics stay strings
  hook_mode?: 'full' | 'quiet'; // Phase 08.9.2 D-02: quiet makes a session start print one line until /accord or a ticket's branch wakes accord; absent means full
  stale_draft_days?: string; // digits, default '90': an unclaimed ticket untouched longer is an old draft in accord audit
  archive_after_days?: string; // digits, default '30': a finished ticket with no activity longer is named by accord audit as due for accord archive
  people?: Record<string, string>; // email -> 2 to 4 capital letters (IDS-1)
  legacy_ids?: string[]; // ticket ids exempt from the id convention (IDS-1)
  branch?: string; // claim branch template with exactly one {id} and at most one {type} and one {slug}; absent means 't/{id}'
  branch_types?: string[]; // issue #341 D-04: the words {type} may take, set by a ticket's `change:`; absent means DEFAULT_BRANCH_TYPES
  branch_slug_length?: string; // issue #341 D-03: digits '1'..'99', the longest {slug}; absent means '40'; YAML numerics stay strings
  setup?: string[]; // D-07: commands run in order in a new worktree
  commits?: {
    trailers?: 'allow' | 'forbid'; // ST-LN-8 D-01: absent or allow is off
    message?: { preset?: 'conventional'; pattern?: string; example?: string; command?: string }; // Phase 8.1 D-04: the rule every ticket-branch commit's first line follows: the `conventional` preset or a team regex (source, no flags) with a passing example; command is the team script that builds the message, run behind accord trust
    subjects?: Partial<Record<SubjectName, string>>; // ST-LN-50 D-06: the subject template of each commit accord writes, one `{id}`; absent means today's text
    legacy_subjects?: Partial<Record<SubjectName, string[]>>; // ST-LN-50 D-06: earlier templates accord still reads back (claim and plan_ready)
  };
  queue?: { merge?: 'owner' | 'at-once' }; // ST-LN-83 D-03: whether the pull request of a queued draft waits for the owner (the default) or is merged at once, with the merge method of git.merge
  progress?: { push?: 'auto' | 'ref' | 'off' }; // Phase 15 D-12, D-13, D-33: whether `accord worktree push` sends progress to refs/accord/<id> before verify: off (the default) sends nothing, auto only on a host a recorded test proved (PROGRESS_REF_PROVEN), ref on any host
  generated?: string[]; // ST-LN-62: paths a lane S ticket may change without listing them in ## Scope; an entry ending in / matches the folder
  repos?: Record<string, { remote: string; tests?: string; affected?: string; architecture?: string; report?: string; disposable?: string[] }>; // Phase 10.1.1 D-19 widened: architecture is that repository's architecture command, declared in THIS repository's config like its tests, the other repository's accord folder never read (Phase 08.9.3 D-03, D-06); disposable is that repository's own list of throwaway folder names, read for its worktrees only, the global disposable applying when it is unset; // Phase 08.9.3 D-01, D-06: another repository a ticket may change, by name (2 or more of a-z, 0-9, -): remote is its URL in a form product/repo.ts reads, never a path (where its clone lives is per clone, in <git common dir>/accord/repos); tests is its full suite (what verify runs), affected a {files} command like tests.affected, report its JUnit report path relative to its checkout; each command is one line
  sensitive?: Record<string, string[]>; // ST-LN-62: area name -> paths whose change fails a lane S ticket; an entry ending in / matches the folder
  git?: { merge?: 'merge' | 'rebase' | 'squash'; sync?: string }; // ST-LN-96 D-14: how `accord worktree sync` takes main; absent means merge, and squash names the team's PR merge style (the sync is still a merge). D-03: sync is the team's script, one command line
  ids?: { mode?: 'pattern' | 'tracker'; pattern?: string; types?: Partial<Record<'story' | 'bug' | 'epic', string>>; projects?: string[] }; // ST-LN-50 D-05: absent means ST/BUG/EP-<initials>-<n> while people exists; tracker mode takes the Jira or Linear key as the id
  disposable?: string[]; // ST-LN-55 D-08, D-12: file and folder names an ignored path may hold at any depth and still be deleted with its worktree; absent means node_modules, dist, .DS_Store, Thumbs.db; accord's .accord-reports folder is disposable either way (ST-LN-59)
  template?: { sections?: { name: string; after?: string }[] }; // ST-LN-50 D-10: a team's own sections in every new story and bug ticket (scaffold/sections.ts); outside every hash
  titles?: { rule?: string; max_length?: string; language?: 'english' | 'any' }; // ST-LN-22 D-08b: the rule a ticket's title follows (tickets/title.ts), each key falling back on its own: rule is one line of guidance, max_length digits ('1'..'999', absent means 80, YAML numerics stay strings), language english (the default, refusing a letter outside A-Z) or any
  pr?: { template?: string; command?: string; wait_minutes?: string; ci_paths?: string[] }; // GitHub #523: ci_paths names the CI files a team keeps beyond .github/workflows/, each a path or a folder ending in a slash; // Phase 15 D-22: wait_minutes is the limit of `accord pr wait`, a numeric string '1'..'120', absent means '120'; // Phase 8.1 D-01: template names one tracked pull request template (a repository-relative path) when the folder holds several; command is the team script that builds the title and body instead of the template, run behind accord trust
  product?: { max_bytes?: string }; // the most bytes of conventions, glossary and business rules that `accord lint` accepts before it warns (1024 to 1048576, a digit string like every numeric key); absent means 24576
  map?: { tool?: string }; // the tool that draws the system map, none or floorplan; absent or none means no map, and the map's committed files follow the value (product/map.ts)
  slop?: { max_file_lines?: string }; // Phase 8.1 D-14: the line bound of the file-growth slop kind, a digit string of one to six digits that does not start with zero (YAML numerics stay strings); absent means 500
  audit?: { command?: string }; // Phase 8.1 D-19: the team's own audit script, run by `accord audit` behind accord trust; its first output line is a team-audit gap when it exits non-zero
  strictness?: { rounds?: Partial<Record<'approach' | 'plan' | 'review', string>>; levels?: Record<string, 'error' | 'warning' | 'off'>; stages?: Partial<Record<'M' | 'L' | 'P' | 'S' | 'R', Partial<Record<string, 'on' | 'off'>>>> }; // ST-LN-50 D-07: the round cap of each critic record, '1'..'99'; YAML numerics stay strings. D-08: levels maps a rule id to its level; only an overridable rule takes one (gate/floor.ts). D-08: stages maps a lane to the stages a team turned off (`off`); only a stage that is not on the floor, of lane M, L or P, takes effect (gate/floor.ts). All three are read through resolveStrictness
}

export interface RepoSnapshot {
  config?: AccordConfig; // undefined when accord/config.yml is missing or invalid (D-31)
  tickets: Record<string, Ticket>; // keyed by file stem
  verifications: Record<string, Verification>; // keyed by folder name
  tree: string[]; // sorted, forward slashes (D-29, D-30)
  errors: LoadFinding[]; // every loader and schema finding, in file order; lint stamps the level (D-58)
  files: Record<string, string>; // D-65: normalised text of every accord/assets/<id>/prototype.html, the config.design.tokens file, and the config.tests.report file, and every accord/research/ file some ticket lists under research:, and accord/product/security.md (ST-LN-36), accord/product/slop.md (Phase 8.1) and accord/product/conventions.md (Phase 8.5), and every `accord/cycles/<name>.md` cycle file; nothing else
  tests?: Record<string, 'passed' | 'failed' | 'skipped'>; // D-72: absent when no report is in files
  // D-78: carried through from SnapshotInput. Host-supplied, `authors` keyed by repo-relative posix path
  // plus one entry keyed by the value of `commit`; absent, not undefined, when the host cannot supply it.
  git?: { commit: string; authors: Record<string, string> };
  work?: Record<string, TicketWork>; // spec §7-§10, keyed by ticket folder; absent when no record exists
  testsBaseline?: string[]; // spec §9: ids in accord/tests-baseline.txt; absent when the file does not exist
  claims?: Record<string, string>; // carried through from SnapshotInput
  lastActivity?: Record<string, number>; // carried through from SnapshotInput
  claimOnOrigin?: Record<string, boolean>; // carried through from SnapshotInput
  ancestors?: Record<string, boolean>; // carried through from SnapshotInput
  baselineFiles?: Record<string, string[]>; // carried through from SnapshotInput
  recordsSince?: Record<string, string[]>; // carried through from SnapshotInput
  oddModesSince?: Record<string, string[]>; // carried through from SnapshotInput
  contentSince?: Record<string, ContentSince>; // carried through from SnapshotInput
  productSince?: Record<string, ProductSince>; // carried through from SnapshotInput
  ruleTexts?: Record<string, RuleTexts>; // ticket id -> the business rules text at HEAD, at the base and at the claim commit; host-supplied by gate done, absent when the host cannot say
  baseRecords?: Record<string, BaseRecords>; // Phase 15 D-25: ticket id -> its records at the merge base and at HEAD; host-supplied by gate done, absent when the host cannot say
  doneSlice?: Record<string, readonly string[]>; // Phase 15 D-31: ticket id -> the `ac-n` tags of the slice `gate done --slice n` judges (n below the last slice); set by gateDone, never loaded. Absent: the full set
  sliceSize?: Record<string, { n: number; code: number; test: number; docs: number; total: number }>; // Phase 15 D-06: ticket id -> the measured size of slice n (lines added plus deleted, split); host-supplied by `gate done --slice n`, absent when it was not asked or git could not say
  doneSliceTasks?: Record<string, readonly number[]>; // Phase 15 D-31: ticket id -> the task numbers of slices 1..n that the same run requires in the ledger; set with doneSlice
  doneSliceN?: Record<string, number>; // Phase 08.9.3 D-13: ticket id -> n, the slice `gate done --slice n` judges (n below the last slice); set by gateDone with doneSlice, never loaded. Absent: the whole ticket, every record in full
  commits?: { sha: string; message: string; merge?: boolean }[]; // ST-LN-8: host-supplied by gate done when commits.trailers is forbid; Phase 8.1 D-06: or commits.message is set, with merge true for a commit of two or more parents
  branchTemplates?: string[]; // carried through from SnapshotInput
  claimBranches?: Record<string, string>; // carried through from SnapshotInput
  claimTemplate?: string; // carried through from SnapshotInput
  planFacts?: Record<string, { subject?: string; clean: boolean }>; // carried through from SnapshotInput
  trackFacts?: Record<string, { state: 'ignored' | 'untracked'; path: string }>; // Phase 08.8.1 D-05: carried through from SnapshotInput
  afterVerify?: Record<string, AfterVerifyCommit[]>; // carried through from SnapshotInput
  reviewFacts?: Record<string, { clean: boolean; files?: string[] }>; // carried through from SnapshotInput
  branchFacts?: Record<string, BranchFact>; // carried through from SnapshotInput
  returnFacts?: Record<string, Record<string, boolean>>; // carried through from SnapshotInput
  roundFacts?: Record<string, RoundFacts>; // carried through from SnapshotInput
  securityFacts?: Record<string, SecurityFacts>; // ST-LN-36: host-supplied by gate done after load; absent when the host supplies none (no review record with a round, no git, a ticket claimed before the security record rule's cut-off)
  lensFacts?: Record<string, LensFacts>; // Phase 11 D-05: host-supplied by `accord round` (and `accord gate done`, plan 11-07) after load; absent when the host supplies none (no lane M, L or P ticket, no version 2 record with a round, no lens file, no git, a ticket claimed before the lens cut-off)
  // Phase 8.5 D-19: host-supplied by `accord round` only, for a ticket claimed at or after PRODUCT_TEXT_FROM and not in lane S, whose review record holds a fixed finding with a `checked:` mark; absent otherwise.
  // `accord gate done` and CI never read it: the reports are machine-local, as the task report is.
  fixReports?: Record<string, readonly FixReport[]>;
  // Host-supplied by `accord gate done` only, for a ticket the screenshot rule judges that was claimed at or after the answers-path cut-off: each owner-check `Answers:` path that lies inside the repository, and the operating system's temporary folder (forward slashes) to write it under instead. Only paths are judged, never files.
  answersFacts?: Record<string, { tmp: string; inside: { acTag: string; line: number; path: string }[] }>;
  // Host-supplied by `accord gate done` only, for a ticket the screenshot rule judges: the first bytes of each evidence screenshot (a tree path) judged ok, empty, or unknown-type (not a PNG, JPEG or WebP image); a file that could not be read is left out.
  evidenceBytes?: Record<string, 'ok' | 'empty' | 'unknown-type'>;
  slopFacts?: Record<string, SlopFacts>; // Phase 8.1 D-17: host-supplied by gate done after load; absent when the host supplies none (no review record with a round, no git, review skipped, a ticket claimed before the slop gate's cut-off)
  researchFacts?: Record<string, ResearchFact>; // carried through from SnapshotInput
  // BUG-LN-13 D-01: host-supplied after load: the default ref as git names it ('refs/remotes/origin/main', or
  // 'refs/heads/main' in a clone without origin) and a snapshot of the records of the view's tickets and every
  // depends_on entry as that ref holds them. Only the done readers read it; absent when no default ref resolves.
  defaultRef?: { ref: string; snapshot: RepoSnapshot };
  // ST-LN-93 D-08: host-supplied by gate plan for the gated ticket: the pin in accord/config.yml at the plan's
  // baseline: commit, and at that commit's merge base with the default ref. Absent when the host supplies none.
  planPins?: Record<string, { pin?: string; basePin?: string }>;
  // ST-LN-91 D-15: host-supplied for the ticket (gate ready, accord round --approach, accord approve, accord show --approval --short): the pin in
  // accord/config.yml at its claim commit (the newest commit whose subject is exactly `claim: <id>` that is not on the default ref, else the newest
  // one overall), and at that commit's merge base with the default ref. A ticket with no `claim: <id>` commit has no fact: the commit that added its
  // ticket file is no evidence of when work began. Absent when the host supplies none (no such commit, no git); read only through claimPinBefore.
  claimPins?: Record<string, ClaimPin>;
  // Phase 10 D-06 (per slice), T-10-05: host-supplied by `accord round` and `accord gate done` for a lane M ticket claimed at or after REVIEW_BUDGET_FROM whose plan has `## Slice` sections: `before` is the number of review round heads (record
  // order, every cycle) at or before the start of the slice in work, so the budget counts only the rounds after them; `error` from a host that could not place the start at all (the budget then counts every round of the cycle, and the slice checks take the newest round as round 1 of the slice; the CLI reads the rounds instead and gives `before`). Absent when the
  // host supplies none (no slices, no version 2 record, a ticket claimed earlier, a slice of another repository).
  sliceRounds?: Record<string, { before: number } | { error: string }>;
  // GitHub #523 (item 3), from SLICE_CHECKS_FROM: host-supplied by `accord review-package` on a slice branch and by `accord gate done` for slice `n` (2 or more) of a sliced lane M, L or P ticket: for each earlier slice of this repository whose
  // delivered files slice `n`'s own diff changes, the slice number, those files (ticket records and the config's `generated:` paths left out) and whether that slice's tip is already an ancestor of the default ref (`merged`, a git proxy). `n` is
  // the slice the fact was read for. `round` is the record index (1-based, every cycle) of the first round of that slice whose recorded head already changes those files, so the slice-integration lens is asked of the round whose range holds the change;
  // absent when only commits after the last recorded round change them. `warnings` holds one line for each earlier slice whose branch and pull request head could not be read, and then every file slice `n` changes is listed as touching it; set only when non-empty. `error` when a slice has no place in the plan, no start can be said or git fails, and then every earlier slice counts as touched (fail closed). Absent when the host supplies none (no slices, a claim before the cut-off, a slice of another repository).
  sliceTouched?: Record<string, { n: number; touched: { slice: number; files: string[]; merged: boolean; round?: number }[]; warnings?: string[] } | { error: string }>;
  // Phase 10 D-14, T-10-07: host-supplied by `accord round --approach` and `--plan` for a ticket claimed at or after DOES_NOT_HOLD_FROM: for each `<path>:<line>` a finding of its plan or approach record answers `does not hold`, whether the place exists in
  // the working tree (a relative path inside it, no `..`, no link, a regular file with at least that many lines). A place with no entry is not known to exist. Absent when the host supplies none.
  places?: Record<string, Record<string, boolean>>;
  // host-supplied by `accord lint`: for each `Derived from: <name>:<path>` of a prototype whose name `repos:` declares (the key is `<name>:<path>`), whether the file is a regular file in that repository's clone. An entry is absent when no clone could be read,
  // and then the path is not a finding. Absent when the host supplies none.
  derivedFiles?: Record<string, boolean>;
  // GitHub #521 (last item): host-supplied by `accord round` and `accord gate done` for a ticket claimed at or after APPROACH_ACCEPT_FROM whose review record holds a round 1: the owner's approach accepts (`<round>.<n>.<cycle>`) the ledger held at the head round 1
  // recorded. An accept written after that is not one the round 1 package could list, so round 1 is not asked to answer it. A ticket with no entry has every accept asked of round 1.
  roundOneAccepts?: Record<string, string[]>;
  // ST-LN-91 D-11: host-supplied by accord round for the ticket it counts: the pin at the first round of its plan-review.md or
  // approach-review.md, else HEAD's, and at that commit's merge base with the default ref. A record with no entry keeps the older grounds rule.
  recordPins?: Record<string, { plan?: RecordPin; approach?: RecordPin }>;
  // ST-LN-91 D-14: host-supplied by accord round --plan: the last commit that changed plan-review.md, the -U0 hunks of plan.md from it to the
  // working tree, and both texts. A ticket with no entry (no such commit, or a pin below the cut-off) is not checked.
  planFix?: Record<string, PlanFix>;
  // ST-LN-16 D-19: host-supplied by the dashboard: ticket id -> the `backlog/*` branch that queued it, for each ticket of `tickets` that no checkout or default branch holds and that was read from that branch's tip. Such a row has no claim.
  queued?: Record<string, { branch: string }>;
  // Phase 15 D-29, D-21: host-supplied by the dashboard: the ids of tickets whose code merged into the default ref (their claim branch merged by ancestry or by equal record blobs, or no branch is left and the default ref's
  // records show review or verify); read from git, never written. The dashboard lists such a ticket under `mergedWaiting` while it is not done on the default ref. Absent when the host supplies none.
  mergedClaims?: readonly string[];
  ticketIds?: readonly string[]; // carried through from SnapshotInput
  namedElsewhere?: readonly string[]; // carried through from SnapshotInput
  // Phase 08.9.3 D-05, D-06: host-supplied by `accord gate plan` only, keyed by repository name: the baseline sha the host read for that repository (the one plan.md names as `baseline_<name>`), whether it is a commit on the history of that
  // repository's default branch, and the tracked paths at it. Absent in CI and for every other command: the rules that read it stay silent without it.
  repoFacts?: Record<string, { baseline: string; onDefault: boolean; files: string[] }>;
  // Phase 08.9.3 Pitfall 9: host-supplied by `accord gate done` on a machine that has the clone of the other repository (plan 08.9.3-11): repository name -> slice number (as a string) -> the tip of that slice's branch there.
  // Absent in CI and wherever the host cannot read it: gate.repo-head-moved is silent without it.
  repoHeads?: Record<string, Record<string, string>>;
  // Host-supplied by `accord gate done` only: for each slice of the judged scope whose ledger holds a pull request link and a recorded start, whether the linked pull request's head holds the slice, read with git alone (no host
  // API, no token). `held` is `holds` when the head descends from the recorded start and differs from it, `not` when it was read and does not, `unread` when no head or no start could be read (`why` says so, and nothing is refused
  // for it). `hint` is another pull request git showed to hold the slice, which the refusal prints as the `accord pr link` line to run. Set only when it has an entry; absent elsewhere, and gate.slice-link-unheld is silent without it.
  sliceLinkHeld?: Record<string, Array<{ n: number; repo?: string; pr: number; held: 'holds' | 'not' | 'unread'; start?: string; head?: string; why?: string; hint?: number }>>;
  // Host-supplied by `accord lint`: the deliverable bytes of the three product files at the revision a pull request merges into (`--base`, else the default ref's tip) and the text of its glossary when it has one, or why the host could not read them. Absent when the host supplies none.
  productBase?: { bytes: number; glossary?: string } | { error: string };
  // The files of SnapshotInput.archive parsed like a repository's own, every `file` still under accord/archive/. Archived tickets live only here, never in `tickets`, so no reader of the live tickets sees one; read it through archivedTicket. Absent when the host supplied none.
  archive?: RepoSnapshot;
}
