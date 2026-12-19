---
baseline: 1a00c87246d983e020fc9226dc7203266b860346
plan_hash: "fnv1a64:71f8d31cc2780325"
---

Review mode `outcome`: one branch and no slice section. The whole plan is about 150 lines of code and skill text, 350
of tests and 40 of docs, under `review.slice_lines`. The approach is the ticket's chosen option: fix each defect where
it lives, as the 0.36.1 patch (D-01).

Order. Task 1 is the bug's reproduction: one failing test per criterion, in the file each other task extends. Task 2
is the wiring: the new Ready row `gate.ui-repo-unknown` through `READY_RULES` and the floor (@ac-2). Task 3 keeps an
unreadable `UI repository:` line on its block (@ac-4). Task 4 narrows what counts as a screen word (@ac-1). Task 5
gives the verifier the folder in the skill and agent text and their generated copies (@ac-3, D-03). Task 6 is the
polish: the two warning texts (@ac-5), both changelogs and the design sentence. Tasks 2, 4 and 5 follow only Task 1;
Task 3 follows Task 2, which edits the same two files.

Rules for every task:
- Test ids. Every test this plan adds is a top-level `it(...)`, outside any `describe`, placed at the end of its file.
  Its report id is the file path from the repository root, `#`, then the title with each whitespace run turned into
  `-`. No title holds `@`, a comma, an apostrophe or a double quote.
- Core tests use the real loader and the real gates on in-memory files, as their files already do (`approved` of
  `packages/core/test/helpers/approve.ts`; `laneTicket`, `LANE_BODY`, `CONFIG` and `discussFor` of
  `test/helpers/lane.ts`; `issue549` and `ISSUE_549_CONFIG` of `packages/core/test/helpers/issue-549.ts`). The CLI
  test uses the sandboxes of `packages/cli/test/helpers/repos.ts`, with no network.
- No task changes `packages/core/src/load/gherkin.ts` or `packages/core/src/gate/hash.ts`, so every step string and
  every `ac_hash` stays byte for byte; nor `UI_WORDING_FROM` and `UI_EVIDENCE_FROM` in
  `packages/core/src/round/pin.ts`; nor the exports of `packages/core/src/index.ts`; nor any
  `packages/core/test/__golden__/*.snapshot.json`; nor the output of `accord repos status`.
- The 0.36.1 version and pin (`packages/cli/package.json`, `plugins/accord-setup/.claude-plugin/plugin.json`,
  `accord/config.yml`, `.github/workflows/accord.yml`) belong to the release and pin pull requests made after this
  ticket merges (ledger Ruling); no task edits them.
- `packages/core/test/gate.test.ts`, `strictness.test.ts`, `stage-skills.test.ts`, `rule-coverage.test.ts`,
  `skills.test.ts`, `changelog-format.test.ts` and `design-ui-sibling.test.ts` run at wave end and in CI, never on a
  `verify:` line; a task whose change they read says what they must still hold.

## Task 1: Failing tests for the five criteria

covers: @ac-1, @ac-2, @ac-3, @ac-4, @ac-5, D-02
files: packages/core/test/screen-unmarked.test.ts, packages/core/test/ui-repo-evidence.test.ts, packages/core/test/ui-skill-text.test.ts, packages/cli/test/ui-sibling-hint.test.ts
verify: packages/core/test/screen-unmarked.test.ts#ac-1-data-in-an-outcome-step-raises-no-screen-warning-at-ready-or-done-while-plain-prose-still-does (@ac-1), packages/core/test/ui-repo-evidence.test.ts#ac-2-gate-ready-refuses-a-ui_repo-that-repos-does-not-declare-naming-it-and-the-declared-names (@ac-2), packages/core/test/ui-skill-text.test.ts#ac-3-every-verifier-dispatch-gives-the-folder-of-the-ui_repo-screen-and-the-verifier-never-reads-this-repository-head-for-it (@ac-3), packages/core/test/ui-repo-evidence.test.ts#ac-4-a-malformed-ui-repository-line-is-one-load-finding-and-gate-done-adds-no-missing-line-refusal (@ac-4), packages/cli/test/ui-sibling-hint.test.ts#ac-5-the-screen-warning-fix-says-to-drop-the-test-tag-and-the-sibling-audit-gap-does-not-offer-to-leave-it (@ac-5)
after: none

The bug's reproduction. This task writes tests only and changes no source or text file. Each test fails at the
baseline by an assertion on the behaviour its criterion names, never by a setup error: every precondition it checks
passes at the baseline. The titles and the text fragments below are the contract Tasks 2 to 6 build to, and no task
weakens them.

Consumes: in `screen-unmarked.test.ts` its `build`, `ready`, `done`, `screen`, `withGherkin` and `scenario`; in
`ui-repo-evidence.test.ts` its `done`, `ui`, `text`, `block`, `LABEL` and `FULL`; in `ui-skill-text.test.ts` its
`rendered`, `agentsNamed`, `between`, `flat` and `bytes`; in `ui-sibling-hint.test.ts` its `pair`, `pkgOf`,
`surfaces` and `lines`, and `run` of `packages/cli/test/helpers/repo.ts`.
Produces: the five tests on the `verify:` line, each a top-level `it` at the end of its file.

Tests, written first:
- `ac-1 data in an outcome step raises no screen warning at ready or done while plain prose still does` (D-02: a lane
  M ticket). One lane M ticket with no marker, claimed at `UI_WORDING_FROM` (the file's `build`), holding eight
  scenarios not tagged `@ui`, each with the `@test:` tag `scenario` gives it. Their outcome steps:
  `Then the response holds display_name`; `Then the filter show_archived is off`; `Then the field user.display is set`;
  `Then the reply is "shown"`; `Then the body is` with a `"""` doc string whose content is `the list shows rows`;
  `Then the rows are` with the data table `| state |` and `| shown |`; `Then the field <display> is set` in a
  `Scenario Outline` whose `Examples:` table has one row; and the one plain-prose case,
  `Then the list shows three rows`. `gateReady` and `gateDone` each report exactly one `gate.screen-unmarked`
  finding, at the line of the plain-prose scenario.
- `ac-2 gate ready refuses a ui_repo that repos does not declare naming it and the declared names`. Two snapshots built
  as `screen-unmarked.test.ts`'s `build` builds one (the ticket approved, `discussFor('T-1')`, a claim pin at
  `UI_EVIDENCE_FROM`), both with `ISSUE_549_CONFIG`, which declares `web`: `issue549({ marked: true })`, and the same
  ticket with `ui_repo: mobile`. Precondition, asserted first: the first result holds no error finding (when it holds
  one at the baseline, give the ticket what it lacks; never filter errors away). The second result has verdict `fail`
  and exactly one `gate.ui-repo-unknown` finding: level `error`, file `accord/tickets/T-1.md`, pointer `/ui_repo`, its
  reason holding `"mobile"` and `"web"`; it is the only error finding of that result.
- `ac-3 every verifier dispatch gives the folder of the ui_repo screen and the verifier never reads this repository
  head for it`. Over every runtime the file renders, collect every miss, then `expect(bad).toEqual([])`:
  - each rendered `verify.md`: its step 3, from `3. **Verifier.**` to `4. **Report.**`, holds `` `ui_repo` ``,
    `folder` and `clone`; the raw file is under 5975 bytes.
  - each rendered `verify-ui.md`: the section `## A screen in another repository` holds
    `` `accord repos status <id>` ``, `` `worktree:` `` and `` `worktree: none` ``; in `## The owner check`, item 3
    is, flattened, the text of `packages/core/test/__golden__/rule-lines-base.txt:413` after its
    `packages/core/skills/accord/verify-ui.md: ` prefix, and the line right after item 3 starts `4. ` and holds
    `` `ui_repo` ``, `folder` and `clone`; the raw file is at most 6000 bytes.
  - each rendered `resume.md` beside the verify stage: its `**Verify.**` paragraph, up to `**Debug.**`, holds
    `` `ui_repo` ``, `folder` and `clone`.
  - each rendered `accord-verifier`: holds `` `owner check mode` keeps it `` and `again in the folder your caller gives
    you`, and one sentence of it holds `no folder`, `` `Result: blocked` ``, `never` and `HEAD`.
- `ac-4 a malformed ui repository line is one load finding and gate done adds no missing-line refusal`. The file's
  `done` with `text(block(2, 'leaves reply', 'UI repository: Web abc1234'), block(3, 'no reply yet', LABEL),
  block(4, 'running', LABEL))`: the result holds exactly one `load.ui-repository-invalid` finding, file
  `accord/tickets/T-1/verification.md`, at line 11 (the label's line: heading 7, `Result:` 8, `Tier:` 9,
  `Evidence commit:` 10), and no `gate.ui-evidence-missing` finding. Precondition: `done()` with `FULL` gives neither.
- `ac-5 the screen warning fix says to drop the test tag and the sibling audit gap does not offer to leave it`. One
  sandbox `pair(pkgOf({ react: '19.0.0' }))`. The seeded ticket `ST-9` is rewritten as a lane M `laneTicket('ST-9')`
  whose one scenario, untagged `@ui` with its `@test:` tag, has the outcome `Then the list shows three rows`;
  `accord gate ready ST-9` runs; then the ticket gains `ui_repo: tools` (declared by `REPOS_CONFIG`) and it runs
  again. Each run exits below 2 and prints exactly one line holding `gate.screen-unmarked` (precondition), and that
  line holds `drop its @test: tag`. `surfaces(r).audit` holds one `gap: ui-screenshots-sibling:` line, which holds
  `accord config set ui.screenshots` and does not hold `leave it`.

## Task 2: Refuse a ui_repo that repos does not declare at gate ready

covers: @ac-2
files: packages/core/src/gate/ui-evidence.ts, packages/core/src/gate/rules.ts, packages/core/src/gate/floor.ts, packages/core/test/gate.test.ts, packages/core/test/strictness.test.ts, packages/core/test/ui-repo-evidence.test.ts
verify: packages/core/test/ui-repo-evidence.test.ts#ac-2-gate-ready-refuses-a-ui_repo-that-repos-does-not-declare-naming-it-and-the-declared-names, packages/core/test/ui-repo-evidence.test.ts#risk:complex-branching-the-ready-refusal-holds-on-every-lane-and-claim-and-names-the-declared-repositories-or-none, packages/core/test/ui-repo-evidence.test.ts#risk:security-the-ready-refusal-escapes-a-control-character-and-no-team-level-lowers-it
after: 1

The wiring, end to end: a new Ready row that reuses the undeclared-name check gate done already runs
(`packages/core/src/gate/ui-evidence.ts:49-55`), so a wrong `ui_repo` stops before the build. The row follows the
`READY_RULES` row shape (`packages/core/src/gate/rules.ts:212-232`) and goes in the LOCKED floor group "which rules
apply, which lane a ticket is in and what the config says" (`packages/core/src/gate/floor.ts:52-58`), so no
`strictness.levels` key lowers it (discuss Ruling). It judges every lane and reads no claim pin: `ui_repo` exists only
from 0.36.0, so there is no cut-off to keep (discuss Ruling). Gate done keeps its finding inside
`gate.ui-evidence-missing`.

```interfaces
packages/core/src/gate/ui-evidence.ts
  uiRepoUnknown: GateRule['check']
    (snapshot, id) => GateDraft[]: one draft { file: 'accord/tickets/<id>.md', pointer: '/ui_repo', reason } when
    the ticket exists, its frontmatter ui_repo is a string, and snapshot.config?.repos does not own that key; []
    otherwise; any lane, no claim pin read
    reason: the ui_repo as JSON.stringify gives it, then the names repos: declares, sorted by code point, each as
    JSON.stringify gives it, or that repos: declares no repository; then how to fix it (declare it under repos:
    with its remote, or name a declared repository)
  uiEvidenceMissing: signature and guards unchanged; its undeclared-name draft is the draft uiRepoUnknown builds
packages/core/src/gate/rules.ts
  READY_RULES gains { id: 'gate.ui-repo-unknown', level: 'error', profiles: ['build', 'maintain'],
    check: uiRepoUnknown }, right after SCREEN_UNMARKED; no other table gains it
packages/core/src/gate/floor.ts
  FLOOR['which rules apply, which lane a ticket is in and what the config says'] gains 'gate.ui-repo-unknown'
```

Tests written first, failing before this task's code, beside Task 1's ac-2 test:
- `risk:complex-branching the ready refusal holds on every lane and claim and names the declared repositories or
  none`. With `ui_repo: mobile` and `ISSUE_549_CONFIG`, gate ready gives the one `gate.ui-repo-unknown` refusal on
  lanes M, L, P, S and R and with no lane line (the lane line replaced as `screen-unmarked.test.ts:136-144` does),
  with a claim pin `0.35.0`, with no claim fact and with a failed claim read (`{ error: 'git failed' }`). `ui_repo:
  web` and a ticket with no `ui_repo` give none. With `CONFIG` (no `repos:` key) the reason says no repository is
  declared. With `repos:` declaring `web` and `api`, the reason holds `"api"` before `"web"`. Gate done's
  `gate.ui-evidence-missing` refusal of `ui_repo: mobile` (the file's `done`) holds `"web"` too.
- `risk:security the ready refusal escapes a control character and no team level lowers it`. A `ui_repo` holding an
  ESC character, set through `mutate` as `ui-repo-evidence.test.ts:122-132` does, gives a ready reason with no ESC and
  with `\u001b`. `strictness.levels` setting `gate.ui-repo-unknown` to `warning`, and to `off`, leaves the refusal at
  level `error` and the verdict `fail`, and `lintSnapshot` of that snapshot reports `lint.config-floor`.

Behaviour that must not change:
- `ui-evidence.ts`: `uiEvidenceMissing` judges what it judges today (lanes M, L and P, a claim from
  `UI_EVIDENCE_FROM`, each pass block's tier, files, commit, owner words and label); its undeclared-name refusal stays
  one finding at the ticket file with pointer `/ui_repo`, its reason gaining only the declared names. Every existing
  test of `ui-repo-evidence.test.ts` passes unchanged (its reasons keep `repos:`, the names and no backslash).
- `rules.ts`: `DONE_RULES` and every other table; the existing Ready rows keep their order and levels.
- `floor.ts`: `OVERRIDABLE` and `STAGE_OF`; the new id is in no other class (`strictness.test.ts:104-109`). The
  comment beside it states its reason in words: a ticket naming a screen repository nobody declared would reach the
  build and be refused only at done.
- `gate.test.ts`: `GATE01` gains one clause that names `gate.ui-repo-unknown`, not in `READY_WARNINGS`, so the test
  at `:539-545` holds. `strictness.test.ts`: `LOCKED_LIST` gains the id between `gate.ui-evidence-missing` and
  `gate.verification-missing`, in code-point order.

## Task 3: Keep an unreadable UI repository line on its evidence block

covers: @ac-4
files: packages/core/src/model/snapshot.ts, packages/core/src/load/verification.ts, packages/core/src/gate/ui-evidence.ts, packages/core/test/verification-ui-repo.test.ts
verify: packages/core/test/ui-repo-evidence.test.ts#ac-4-a-malformed-ui-repository-line-is-one-load-finding-and-gate-done-adds-no-missing-line-refusal, packages/core/test/verification-ui-repo.test.ts#risk:parsing-an-unreadable-first-ui-repository-line-is-kept-as-its-line-and-a-readable-or-absent-one-is-not
after: 2

Today the loader reports `load.ui-repository-invalid` and stores no `uiRepo`
(`packages/core/src/load/verification.ts:128-137`), so `ui-evidence.ts:79-82` cannot tell a malformed line from a
missing one and adds a second refusal. The block keeps the line number of an unreadable line, as `RepoRecordSlice`
keeps its `unread` lines (`packages/core/src/model/snapshot.ts:287`), and the gate skips its "no line" refusal for it.

```interfaces
packages/core/src/model/snapshot.ts
  EvidenceBlock.uiRepoUnread?: number
    the Markdown line of the block's first UI repository: line when that line does not read as <name> <sha>;
    absent when the block has no such line or its first one reads; never set together with uiRepo
packages/core/src/load/verification.ts
  parseVerification(id, file, text): sets uiRepoUnread on exactly the blocks where it reports
    load.ui-repository-invalid for the first UI repository: line; its findings are unchanged
packages/core/src/gate/ui-evidence.ts
  uiEvidenceMissing: a pass block with uiRepoUnread gets no "with no UI repository: line" refusal
```

Test written first, failing before this task's code:
`risk:parsing an unreadable first ui repository line is kept as its line and a readable or absent one is not`. It
reads with the file's `read`, valid spellings first: `UI repository: web abc1234`, a 40-character upper-case sha,
two spaces between name and sha, and the line before, between and after the evidence lines each give `uiRepo` and no
`uiRepoUnread`. Then each unreadable spelling the file lists at `:22` (empty value, a name alone, a sha alone, an
upper-case name, a sha that is not hexadecimal, a third word, a sha of five characters) gives `uiRepoUnread` 9 (the
label's line) and no `uiRepo`. A readable first line with an unreadable second gives `uiRepo` and no
`uiRepoUnread`; an unreadable first line with a readable second gives `uiRepoUnread` at the first line and no
`uiRepo`, because the first is used. A block with no label has neither.

Behaviour that must not change: every finding `parseVerification` reports, with its rule, line and reason, the
second-line finding included; `uiRepo` as today; a block with no label parses to the exact object
`verification-ui-repo.test.ts:48-51` asserts; the refusal of a label that names another repository
(`ui-evidence.ts:76-78`); the "no UI repository: line" refusal of a block that has no such line
(`ui-repo-evidence.test.ts:48-54` and `:97-104`). No snapshot golden changes, since none holds such a line.

## Task 4: Count only screen words in the prose of an outcome step

covers: @ac-1
files: packages/core/src/gate/screen.ts, packages/core/test/screen-unmarked.test.ts
verify: packages/core/test/screen-unmarked.test.ts#ac-1-data-in-an-outcome-step-raises-no-screen-warning-at-ready-or-done-while-plain-prose-still-does, packages/core/test/screen-unmarked.test.ts#risk:parsing-doc-strings-table-rows-identifiers-and-outline-parameters-are-values-while-hyphens-slashes-single-quotes-and-a-final-dot-stay-prose
after: 1

The change lives in `packages/core/src/gate/screen.ts` only. Consumes: each scenario's flattened step strings,
which `stepText` (`packages/core/src/load/gherkin.ts:23-28`) writes as the keyword, the text, then
`"""<content>"""` for a doc string of either delimiter, then `| a | b |` per data-table row, whitespace collapsed;
they are read, never changed. Produces: the same findings with the same reasons; only which outcome steps count
changes. What counts, from the Approach and the ledger Rulings:
- a flattened outcome step that ends in `"""` holds a doc string: from its first `"""` on it is a value;
- otherwise one that ends in ` |` holds a data table: from its first `|` on it is a value;
- then double-quoted spans and backtick spans are values, as `QUOTED` (`screen.ts:14`) treats them today, and so is
  each outline parameter such as `<display>`;
- a screen word that touches `_` on either side, or is joined by a dot to a letter or digit on either side, does not
  count; a hyphen, a slash, single quotes and a dot followed by a space or the end of the step stay prose.

Test written first, failing before this task's code:
`risk:parsing doc strings table rows identifiers and outline parameters are values while hyphens slashes single quotes
and a final dot stay prose`. It uses the file's `wording` and `withGherkin`, and covers the valid spellings first:
- doc strings: a `"""` delimiter; a three-backtick delimiter inside a gherkin fence opened with four backticks; a
  media type (`"""json`); content holding `"`; content holding `"""` (inside a three-backtick doc string); content
  of several lines; content ending in `|`; empty content. The step text names no screen word, each content but the
  empty one does, and none gives a finding.
- data tables: one row; several rows; the word in the header row and in a body row; an empty cell; a cell with an
  escaped pipe `\|`. None gives a finding.
- identifiers: `display_name`, `show_archived`, `is_shown`, `_displayed`, `user.display`, `display.name`,
  `item2.shows` and `shows.2` give none.
- outline parameters: `Then the field <display> is set` and `Then the value <shown value> is kept` give none;
  `Then the <field> is shown` still gives one.
- prose that still gives one each: `show-more`, `show/hide`, `'shows'`, `Then the badge appears.`, `Shows`, and
  `Then the list shows a | b`, whose pipe does not end the step.

Behaviour that must not change: every existing case of `screen-unmarked.test.ts` (showcase, disappears, displayer
and an accented letter before shows give none; Shows, `appears.` and `leaves  only` warn; Given, When, Background and
the Examples step never count; quotes and backticks are values); a reason holds a scenario name and a word of the
fixed list, never step text; the marker finding; the claim cut-off; `--slice`; the two fix texts, which Task 6 owns.
The comments at `screen.ts:1-3`, `:11`, `:13` and `:39-42` say what counts after the change.

## Task 5: Give the verifier the folder of the other repository's screen

covers: @ac-3, D-03
files: packages/core/skills/accord/verify.md, packages/core/skills/accord/verify-ui.md, packages/core/skills/shared/resume.md, packages/core/agents/verifier.md, packages/core/src/generated/skills.ts, packages/core/src/generated/agents.ts, .claude/skills/accord/verify.md, .claude/skills/accord/verify-ui.md, .claude/skills/accord/resume.md, .claude/skills/accord-debug/resume.md, .claude/agents/accord-verifier.md, packages/core/test/__golden__/rule-lines.txt, packages/core/test/ui-skill-text.test.ts
verify: packages/core/test/ui-skill-text.test.ts#ac-3-every-verifier-dispatch-gives-the-folder-of-the-ui_repo-screen-and-the-verifier-never-reads-this-repository-head-for-it
after: 1

Text only (D-03): every dispatch of `accord-verifier` for a ticket with `ui_repo` hands it the folder the screen ran
from: the `worktree:` folder `accord repos status <id>` prints when the plan has a slice in the `ui_repo` repository
(`packages/cli/src/commands/repos.ts:148-158`); otherwise the clone: when the plan has no slice there, the clone
folder `accord repos status` prints for it (`repos.ts:62-80`), and when that `worktree:` line says `none` (no
worktree recorded on this machine, `repos.ts:151-158`), the clone its `clone:` line prints (`repos.ts:149`), the
only folder the screen can have run from here (main session Ruling on plan finding 1.1). The test written first is
Task 1's ac-3 test; its fragments are the contract. State the folder rule in full once, in the last bullet of
`## A screen in another repository` of `verify-ui.md`, and have each dispatch point to it, with no pointer that leads
back to its own place.
- `verify.md` step 3: for a ticket with `ui_repo`, the dispatch also gives that folder, the worktree or else the
  clone. Use the shortest phrase that holds `` `ui_repo` ``, `folder` and `clone`, a pointer to `./verify-ui.md`
  (ledger Ruling).
- `verify-ui.md`, last bullet: it names the `worktree:` line of `accord repos status <id>`, says that a line
  `` `worktree: none` `` means the clone, and keeps the phrases `ui-skill-text.test.ts:279-288` asserts.
  `## The owner check`: item 3 stays byte for byte (it is base rule line
  `packages/core/test/__golden__/rule-lines-base.txt:413`); a new item 4 right after it says that for a `ui_repo`
  ticket the `owner check mode` dispatch of item 3 also gets that folder, the clone when there is no worktree
  (critic finding 1.1, ledger Ruling).
- `resume.md`, `**Verify.**`: the resumed or restarted verifier gets that folder too, the clone when there is no
  worktree. This source renders into both `accord` and `accord-debug`, so it points to no `./` file the
  `accord-debug` folder lacks; it can name step 3 of the verify stage.
- `verifier.md`, the `UI repository:` paragraph (`:47`): keeps `` `owner check mode` keeps it ``, adds that this mode
  reads `<sha>` again in the folder your caller gives you, and that with no folder given, in either mode, the block
  is `Result: blocked` and you never read this repository's HEAD for `<sha>` (ledger Rulings).

Then, in this order, `npm run gen`, `npm run build` and `node packages/cli/dist/cli.js skills sync`, which rewrite the
generated files on the `files:` line; no other generated file may change. Then regenerate the rule-line golden with
`npx vitest run packages/core/test/rule-coverage.test.ts -u`: this task owns `rule-lines.txt`, whose diff may touch
only lines of the four edited sources (the verifier line gains "never"); `rule-lines-base.txt` and `rule-cover.json`
stay unchanged, and the cover cases of `rule-coverage.test.ts` still pass.

Byte caps, which this task owns: the rendered `verify.md` stays under 5975 bytes (`stage-skills.test.ts:2718-2720`)
and every rendered `verify-ui.md` at most 6000 (`ui-skill-text.test.ts:291`); the ac-3 test asserts both. When even
the shortest pointer takes `verify.md` to 5975 bytes or more, stop and report `blocked` with the byte count: the
bound in `stage-skills.test.ts` is the main session's to move (ledger Ruling), and this task does not edit that file.

Behaviour that must not change: no skill text names a rule id (`skills.test.ts:617-622`); every other step of
`verify.md`, step 6 and its phrases included (`stage-skills.test.ts:2710-2717`); every phrase the existing
`ui-skill-text.test.ts` cases assert, the verifier's tools line and its format block; the `**Plan.**` and
`**Debug.**` paragraphs of `resume.md`; `packages/core/skills/accord/repos.md`.

## Task 6: The two warning texts, both changelogs and the design sentence

covers: @ac-5, D-01
files: packages/core/src/gate/screen.ts, packages/cli/src/commands/audit.ts, CHANGELOG.md, packages/cli/CHANGELOG.md, docs/design.md
verify: packages/cli/test/ui-sibling-hint.test.ts#ac-5-the-screen-warning-fix-says-to-drop-the-test-tag-and-the-sibling-audit-gap-does-not-offer-to-leave-it
after: 2, 3, 4, 5

The polish, and the notes of the 0.36.1 patch (D-01). The test written first is Task 1's ac-5 test.
- `packages/core/src/gate/screen.ts:67-71`: both fix texts of the wording finding say that tagging the scenario
  `@ui` means dropping its `@test:` tag, with the fragment `drop its @test: tag`, in plain text as the rest of the
  reason (Ruling). The rest of each fix text, and the marker finding's text, stay as they are.
- `packages/cli/src/commands/audit.ts:125`: the `ui-screenshots-sibling` fix no longer offers to leave the gap. It
  still names `accord config set ui.screenshots <command>`, a command that finds the clone and starts the stack, what
  verify uses until one is set (a person's screenshots or the owner's check), and that the audit changes nothing.
- `CHANGELOG.md`: a `## Unreleased` section right above `## 0.36.0 — 2026-12-18`, holding `### New` (`- None.`),
  `### Changes to watch` and `### Fixes` in that order, with nothing before New.
  - Changes to watch: `accord gate ready` refuses, with the error `gate.ui-repo-unknown` that no `strictness.levels`
    setting lowers, a ticket whose `ui_repo` names a repository that `repos:` does not declare, on every lane and
    whatever accord the ticket was claimed with, naming the declared names, so a ticket in flight with such a name
    stops at ready instead of at `accord gate done`. The verifier writes the `@ui` block of a `ui_repo` ticket as
    `Result: blocked` when its dispatch gives no folder for the other repository's screen.
  - Fixes: `gate.screen-unmarked` no longer reads an identifier such as `display_name`, a quoted value, a doc
    string, a data-table row or an outline parameter as a claim about the screen; a malformed `UI repository:` line
    is reported once, by `load.ui-repository-invalid`, with no second refusal from `accord gate done`; the verify
    stage, the owner check and a resumed verifier hand the verifier the folder of the other repository's screen (the
    slice's worktree when the plan has a slice there, else the clone); the warning's fix says to drop the `@test:`
    tag; the `ui-screenshots-sibling` gap no longer offers to leave it unset.
  `changelog-format.test.ts` reads this section at wave end: no Changes to watch bullet starts with a pronoun, and
  the section names no private planning id (no ticket id, decision, finding or phase number); GitHub #549 may be
  named.
- `packages/cli/CHANGELOG.md` is generated from the root changelog by `npm run gen`
  (`packages/cli/scripts/gen-changelog.mjs`); run it after the edit and never edit that file by hand.
- `docs/design.md:328`, the **UI tickets.** paragraph: one sentence after the one on the evidence rule for
  `ui_repo`, saying that `gate.ui-repo-unknown`, a Ready error no strictness setting lowers, refuses on every lane a
  `ui_repo` that `repos:` does not declare and names the declared ones, while the Done gate keeps that refusal inside
  `gate.ui-evidence-missing`.

Behaviour that must not change: the `## 0.36.0 — 2026-12-18` section and every older one, byte for byte
(`design-ui-sibling.test.ts` reads the 0.36.0 section); every phrase `design-ui-sibling.test.ts:65-86` asserts in
`docs/design.md`; every other gap and fix of `accord audit` and its `gaps: <n>` count; the version lines named in the
preamble.

## Failure modes

- A step whose own prose holds a `|` and that also carries a data table, or whose prose ends in `|`, loses the prose
  after its first pipe, so a screen word there gets no warning (ledger Ruling). Owner: Task 4.
- An API step that names a field with a hyphen or a slash (`show-more`) or quotes a value in single quotes still gets
  the warning (discuss Ruling); the team turns the rule off with `strictness.levels`. Owner: Task 4.
- A team whose tickets in flight name an undeclared `ui_repo`, lanes S and R included, which done never judged, is
  stopped at gate ready right after the upgrade. Owner: Task 2.
- A session that dispatches the verifier from copies generated before this change, or leaves out the folder, gets
  every `@ui` block of a `ui_repo` ticket written `blocked`, and the owner check runs once more. Owner: Task 5.
- The rendered `verify.md` has only a few bytes left under 5975; the next edit that crosses it fails
  `stage-skills.test.ts` at wave end. Owner: Task 5.
