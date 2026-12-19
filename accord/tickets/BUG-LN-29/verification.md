---
ticket: "BUG-LN-29"
commit: "8b9cf9a7704bf7af685f29c542e0ee8153773fec"
reviewed_on: "2026-12-19"
---

## @ac-1 Data in a step is not read as a claim about the screen

Result: pass

Evidence: Exists: packages/core/src/gate/screen.ts:11-13 (SCREEN_WORDS lookarounds reject a word touching `_`, a digit, or a dot joined to a letter or digit) and :15 (QUOTED strips double quotes, backticks and name-shaped `<placeholders>`); :24-28 `prose()` cuts a trailing `"""` doc string and a trailing ` |` table row. Substantive: `screenWord` runs `SCREEN_WORDS` on `prose(step)` only for outcome steps, so plain prose ("the chat shows ...") still matches; a hyphen, slash and single quotes are not stripped. Wired: `screenUnmarked` is the check of SCREEN_UNMARKED, a READY rule that also runs at gate done (the same rule table the screen-unmarked test drives through `gateReady` and `gateDone`). Data flows: the step strings come from the loaded ticket scenarios (`s.steps`), and `ac_hash` is untouched because the stripping happens on a copy in `prose()`. Ran `npx vitest run packages/core/test/screen-unmarked.test.ts packages/core/test/ui-repo-evidence.test.ts packages/core/test/ui-skill-text.test.ts`: 3 files, 50 tests passed. The test `ac-1 data in an outcome step raises no screen warning at ready or done while plain prose still does` is in node_modules/.cache/accord/junit.xml with no failure (223 tests, 0 failures, 0 skipped).

## @ac-2 A ui_repo name that repos does not declare stops at ready

Result: pass

Evidence: Exists: `uiRepoUnknown` at packages/core/src/gate/ui-evidence.ts:33-52 and the rule row `gate.ui-repo-unknown` at packages/core/src/gate/rules.ts:224 (level error, profiles build and maintain). Substantive: it returns one finding with pointer `/ui_repo` whose reason names the quoted unknown repository and every declared name sorted (or "declares no repository"); silent when the config is unreadable, so a declared name never looks undeclared. Wired: it is in `READY_RULES`, so `gate ready` runs it for every lane with no claim cut-off; packages/core/src/gate/floor.ts:58-59 lists it in the locked floor so no team strictness setting lowers it; gate done reuses it at packages/core/src/gate/ui-evidence.ts:70 inside `gate.ui-evidence-missing`. Data flows: reads `snapshot.tickets[id].frontmatter.ui_repo` and `snapshot.config.repos` from the loaded files. The refusal is at ready, before any build stage. Test `ac-2 gate ready refuses a ui_repo that repos does not declare naming it and the declared names` passed in my run and in junit.xml; packages/core/test/strictness.test.ts and packages/core/test/__golden__/rule-lines.txt were updated for the new rule and are in the 223 passing tests.

## @ac-3 The verifier is handed the folder of the other repository's screen

Result: pass

Evidence: Exists and agree across copies. packages/core/skills/accord/verify.md:15 step 3 says to dispatch the verifier with "for `ui_repo`, the folder or clone (`./verify-ui.md`)"; packages/core/skills/accord/verify-ui.md:33 item 4 gives the `owner check mode` dispatch the same folder, and :54 says to give it "at every dispatch": the `worktree:` folder `accord repos status <id>` prints when the plan holds a slice in that repository, else the clone folder, and `worktree: none` means the clone. packages/core/skills/shared/resume.md:14-20 gives the resumed or restarted verifier that folder. packages/core/agents/verifier.md:47 says `owner check mode` keeps the line and reads `<sha>` again in the folder the caller gives, and that with no folder given, in either mode, the block is `Result: blocked` and this repository's HEAD is never read. Generated copies: the same phrases are present in .claude/skills/accord/verify.md, .claude/skills/accord/verify-ui.md, .claude/skills/accord/resume.md, .claude/skills/accord-debug/resume.md, .claude/agents/accord-verifier.md and in packages/core/src/generated/skills.ts and packages/core/src/generated/agents.ts (grep counts of the new phrases found 1 or more in each). They differ from the sources byte for byte only by the rendering (frontmatter and includes), not by these sentences. Wired: the `accord repos status` output the text relies on really prints `clone:` and `worktree: <path|none>` (packages/cli/src/commands/repos.ts:148-158). Data flows: skill text, so the check is the rendered text; the test `ac-3 every verifier dispatch gives the folder of the ui_repo screen and the verifier never reads this repository head for it` (packages/core/test/ui-skill-text.test.ts:337-373) checks every rendered copy and passed. Limit: step 3 of verify.md is terse ("the folder or clone") and the exact worktree-else-clone rule sits in verify-ui.md and resume.md; both are reachable by the cross-reference, so I count it as met.

## @ac-4 A malformed UI repository line is reported once

Result: pass

Evidence: Exists: packages/core/src/model/snapshot.ts:267 adds `uiRepoUnread` to `EvidenceBlock`; packages/core/src/load/verification.ts:163 sets it to the line number when a `UI repository:` line exists but did not read, and the loader's own finding `load.ui-repository-invalid` (packages/core/src/load/verification.ts:134, :139) is unchanged. Substantive and wired: packages/core/src/gate/ui-evidence.ts:95 skips the "no UI repository: line" refusal when `b.uiRepoUnread` is set, so the loader finding is the single report. Data flows: the line number comes from the parsed verification.md of the snapshot, and a block with no such line still gets the missing-line refusal (the condition is `uiRepo === undefined && uiRepoUnread === undefined`). Test `ac-4 a malformed ui repository line is one load finding and gate done adds no missing-line refusal` and packages/core/test/verification-ui-repo.test.ts passed in my run and in junit.xml.

## @ac-5 The warning texts say what to do and nothing false

Result: pass

Evidence: Exists and substantive: packages/core/src/gate/screen.ts:82-83 fix text now reads "tag the scenario @ui and drop its @test: tag" in both the unmarked and marked branches; packages/cli/src/commands/audit.ts:125 now reads "...a command that finds the clone and starts the stack; until one is set verify uses a person's screenshots or the owner's check" with "or leave it" removed. Wired: both strings are emitted by `screenUnmarked` (a READY rule) and the `audit` command's `ui-screenshots-sibling` gap. Data flows: the gap text is printed from the real audit run; the CLI test `ac-5 the screen warning fix says to drop the test tag and the sibling audit gap does not offer to leave it` (packages/cli/test/ui-sibling-hint.test.ts) runs one sandbox `gate ready` and `audit`, and passed in junit.xml (13 tests in that file, 0 failures).

## Intent

Holds: "the review of accord 0.36.0 found that the new screen warning fires on API data and a ticket can name a screen repository that does not exist until the build is over." — @ac-1 and @ac-2 above close both defects, and their tests pass.
Holds: "teams that pin 0.36.0 and keep backend tickets next to a screen in another repository." — @ac-2 and @ac-3 above cover the ui_repo path from ready to the verifier dispatch, with the worktree-or-clone rule in the rendered skill text.
Holds: "an API-only ticket gets no screen warning, a wrong `ui_repo` name stops at ready, and the verifier is told which folder holds the other repository's screen" — @ac-1, @ac-2, @ac-3 above; packages/core/src/gate/screen.ts:24-28 strips values from every outcome step, not only the first.
Gap: "shipped as 0.36.1." — no version bump or tag is present at this commit: CHANGELOG.md and packages/cli/CHANGELOG.md carry the entries under `## Unreleased` only, so the release is still to do.
Holds: "a new rule that proves which repository a recorded commit came from, and the cut-off version of the warning, which stays 0.36.0." — no such rule was added, and `UI_WORDING_FROM` is imported unchanged at packages/core/src/gate/screen.ts:5 and used at :58.
