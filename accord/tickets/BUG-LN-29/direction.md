# Direction: BUG-LN-29

## Impact list

Product code
- `packages/core/src/gate/screen.ts:12` the screen-word regex: today it ends a word only at a letter, so `display_name` and `show_archived` match (@ac-1).
- `packages/core/src/gate/screen.ts:14` `QUOTED` strips only `"…"` and backtick spans. `:30-36` `screenWord` applies it to each outcome step (@ac-1).
- `packages/core/src/gate/screen.ts:67-71` the two fix texts. Neither says to drop the `@test:` tag (@ac-5).
- `packages/core/src/gate/screen.ts:1-3` and `:39-42`: the header and doc comment that describe what counts. They change with the rule.
- `packages/core/src/load/gherkin.ts:23-28` `stepText` flattens keyword, text, `"""<doc string>"""` and `| row |` cells into one string. It is read here and stays unchanged, because `packages/core/src/gate/hash.ts:48` hashes `acTag` plus these strings into `ac_hash`.
- `packages/core/src/gate/ui-evidence.ts:49-55` the undeclared-`ui_repo` check, which runs only at done. Its reason does not list the declared names (@ac-2).
- `packages/core/src/gate/ui-evidence.ts:79-82` the second refusal ("with no UI repository: line"). It fires when `b.uiRepo` is undefined, including when the line exists but is malformed (@ac-4).
- `packages/core/src/load/verification.ts:128-137` the loader reports `load.ui-repository-invalid` and stores no `uiRepo`, so the gate cannot tell a malformed line from a missing one (@ac-4).
- `packages/core/src/model/snapshot.ts:266` `EvidenceBlock.uiRepo`. The precedent for keeping an unreadable line is `RepoRecordSlice` `unread`, `snapshot.ts:270-271` (@ac-4).
- `packages/core/src/gate/rules.ts:212-232` `READY_RULES` has no `ui_repo` check. `:359` shows the done row stays as it is (@ac-2).
- `packages/core/src/gate/floor.ts:52-58` the LOCKED group "which rules apply, which lane a ticket is in and what the config says", where the new ready id goes. `:153` the OVERRIDABLE list does not take it (@ac-2, discuss Ruling).
- `packages/core/src/load/work.ts:56` `REPO_NAME`, used to print a name. `packages/core/schemas/ticket.schema.json:20` already refuses a `ui_repo` that is not a name.
- `packages/core/src/gate/done.ts:120-124` `stageLaneTicket` limits a check to lanes M, L and P. The new ready check must not use it, because the discuss Ruling applies it to every lane.
- `packages/core/src/index.ts:135` exports `uiEvidenceMissing`. A new export is needed only if a test imports the new check directly.
- `packages/cli/src/commands/audit.ts:125` the `ui-screenshots-sibling` fix text "…or leave it and verify uses…" (@ac-5).
- `packages/cli/src/commands/repos.ts:148-158` `accord repos status <id>` prints `clone:` and `worktree:` for each repository that has a slice. `:62-80` with no id it prints `<name>: <path> (<how>)` per declared repository. Both are read, and both are the folder sources the dispatch text names (@ac-3, D-03).

Skill and agent text (sources, then the generated copies)
- `packages/core/skills/accord/verify.md:15` step 3 dispatches `accord-verifier` "with the path of `accord/tickets/<id>.md`" only. This is the dispatch defect (@ac-3, D-03).
- `packages/core/skills/accord/verify-ui.md:53` already says to give the verifier the folder (the clone, or the slice's worktree). It stays, or is only tightened to name the `worktree:` line. `:31` (the owner-check dispatch) is base rule line `packages/core/test/__golden__/rule-lines-base.txt:413` and must not be reworded.
- `packages/core/skills/shared/resume.md:14-16` the "resume the verifier" dispatch is also path-only (@ac-3). It renders to `.claude/skills/accord/resume.md` and `.claude/skills/accord-debug/resume.md`.
- `packages/core/agents/verifier.md:47` reads `<sha>` "in the folder your caller gives you". It says nothing for the case where no folder is given, so a verifier can fall back to this repository's HEAD (@ac-3, second line).
- `packages/core/skills/accord/repos.md:9` the one-read exception at verify. It is read and stays unchanged.
- Generated copies, rewritten by `npm run gen`, `npm run build` and `node packages/cli/dist/cli.js skills sync`: `packages/core/src/generated/skills.ts`, `packages/core/src/generated/agents.ts`, `.claude/skills/accord/verify.md:13`, `.claude/skills/accord/verify-ui.md:51`, `.claude/skills/accord/resume.md`, `.claude/skills/accord-debug/resume.md`, `.claude/agents/accord-verifier.md:49`. `accord/config.yml:13` sets `runtimes: [claude]`, so this checkout holds no `.agents/skills` copy. `skills sync` writes one for any other runtime listed.

Tests and goldens
- `packages/core/test/screen-unmarked.test.ts:204-228` the parsing cases (@ac-1 and the risk:parsing cases go here). `:11` and `:69-78` hold the fix-text assertions (@ac-5).
- `packages/core/test/ui-repo-evidence.test.ts:72-83` the done-side undeclared case. Its reason text gains the declared names. `:122-132` the escaping case for a hostile name, which the ready reason must also pass (@ac-2).
- `packages/core/test/verification-ui-repo.test.ts:21-27` asserts that a malformed line leaves no `uiRepo`, and `:48-51` that a block with no label parses to an exact object. The new optional field must be absent in both (@ac-4).
- `packages/core/test/gate.test.ts:509-536` `GATE01` clause map and `READY_WARNINGS`. A new ready id needs a clause entry, or `:539-545` fails.
- `packages/core/test/strictness.test.ts:21-101` the literal `LOCKED_LIST`, which gains the new id in code-point order.
- `packages/core/test/ui-skill-text.test.ts:267-314` the rendered verify-ui and verifier text cases, where the @ac-3 test goes. `:291` sets a 6000-byte cap on verify-ui.
- `packages/core/test/stage-skills.test.ts:2718-2720` the rendered verify.md must stay under 5975 bytes. By my rough count it is about 5900 today.
- `packages/core/test/skills.test.ts:617-622` and `packages/core/test/intent-ui-question.test.ts:71-86` refuse a rule id in skill text. The new step-3 text names no rule id.
- `packages/core/test/__golden__/rule-lines.txt` the snapshot, regenerated with `vitest -u` when a rule line changes. `rule-lines-base.txt` and `rule-cover.json` need an entry only if a base line is reworded, which the recommended option avoids.
- `packages/cli/test/ui-sibling-hint.test.ts:116-123` the audit gap case (@ac-5).
- `packages/core/test/design-ui-sibling.test.ts:23-30` reads the `## 0.36.0 — ` section first, so a new `## Unreleased` section does not disturb it.

Docs and release
- `CHANGELOG.md:3-5` and `packages/cli/CHANGELOG.md` take a `## Unreleased` section with New, Changes to watch and Fixes: the new ready refusal, and the narrower warning.
- `docs/design.md:328` the **UI tickets.** paragraph says an undeclared `ui_repo` is judged at done only. It gains one sentence for the ready refusal.
- `packages/cli/package.json:3`, `plugins/accord-setup/.claude-plugin/plugin.json:3`, `accord/config.yml:4` and `.github/workflows/accord.yml:135,242,393` hold the version and pins, which are 0.36.1 at release (see Rulings).
- `packages/core/src/round/pin.ts:365` `UI_WORDING_FROM` stays `'0.36.0'` (Intent, Not in scope).

## Options

### Option 1: fix each defect where it lives (Recommended)
- What: @ac-1 is fixed in `screen.ts` only. Before matching an outcome step, it cuts the trailing `"""…"""` doc string and the trailing `| … |` data-table rows of the flattened step, strips `"…"`, backtick spans and outline `<placeholder>`s, and tightens the word bounds so a word touching `_`, or joined by a dot to a letter or digit, does not count. A hyphen and a slash still join nothing. @ac-2 is a new ready row, `gate.ui-repo-unknown` (error, LOCKED, in `READY_RULES` only). Its check reuses the done check's draft from `ui-evidence.ts`, judges every lane with no claim cut-off, and names the unknown repository and the declared names (or that none is declared). @ac-4 adds an optional `uiRepoUnread` line number to `EvidenceBlock`, set by the loader when a `UI repository:` line is present but unreadable, and `ui-evidence.ts:79` skips its "no line" refusal when that is set. @ac-5 changes two strings. @ac-3 is a text change to verify.md step 3, the resume dispatch and the verifier's folder sentence.
- Cost: about 6 tasks. One public model field (optional, so no snapshot golden changes), one new rule id, and text changes with their generated copies.
- Risk: the flattened step string is a lossy input. A step whose own text holds a `|` and also carries a table loses the prose after the pipe. The verify.md addition may cross the 5975-byte bound (see Rulings).
- Serves: @ac-1, @ac-2, @ac-3, @ac-4, @ac-5, D-01, D-02, D-03.
- Layers and ports: core gate rules and tables (`gate/screen.ts`, `gate/ui-evidence.ts`, `gate/rules.ts`, `gate/floor.ts`), the core load parser and model (`load/verification.ts`, `model/snapshot.ts`), CLI command text (`commands/audit.ts`), and skill and agent text with its generated copies. No port is added or changed.
- Follows: the undeclared-name check at `packages/core/src/gate/ui-evidence.ts:49-55` for the ready row, the `READY_RULES` row shape at `rules.ts:212-232`, the `RepoRecordSlice` `unread` field at `snapshot.ts:270-271` for keeping an unreadable line, and `QUOTED` at `screen.ts:14` for the strip.
- New pattern: none. Each change extends an existing rule, table row, model field or text.

### Option 2: keep each step's prose apart from its doc string and table
- What: as Option 1, except `load/gherkin.ts` also records each step's prose (keyword and text only) in a new optional `ScenarioRef` field, and `screen.ts` reads that instead of cutting the flattened string. `steps`, and so `ac_hash`, stay byte for byte.
- Cost: Option 1 plus a public model field on every scenario, which regenerates the 14 `packages/core/test/__golden__/*.snapshot.json` goldens, and plus a loader test.
- Risk: golden churn hides a real change in a large diff, and the hub-facing snapshot shape changes.
- Serves: @ac-1 only. It removes the pipe-in-prose and quote-in-doc-string ambiguity of the flattened string. The constraint it answers is exact data-table detection, which @ac-1's data-table clause asks for, but a step text with a `|` is rare.
- Layers and ports: Option 1's, plus `load/gherkin.ts` and `model/snapshot.ts` `ScenarioRef`.
- Follows: `leadSteps` at `packages/core/src/load/gherkin.ts:137-142`, a second per-scenario reading kept beside `steps`.
- New pattern: none. It is one more field filled by the existing parser walk.

### Option 3: the CLI prints the UI folder
- What: as Option 1, except `accord repos status <id>` also prints a `ui-dir:` line for the ticket's `ui_repo`: the slice's worktree when the plan has a slice there, else the clone, including when the plan has no slice in another repository (today that case returns early at `repos.ts:133-136`). Step 3 then names that one line.
- Cost: Option 1 plus a CLI change in `repos.ts`, with real-git sandbox tests in `packages/cli/test`.
- Risk: it changes the output of a command teams already script against.
- Serves: @ac-3 and D-03. It makes the folder an accord fact, as `repos.md:7` asks for every fact about another repository. That gain is small, because both folders are already printed by `accord repos status` (`repos.ts:76`, `:149`, `:158`).
- Layers and ports: Option 1's, plus the CLI `repos` command.
- Follows: the `suite-dir:` line at `packages/cli/src/commands/repos.ts:165`.
- New pattern: none.

Recommended: Option 1. It meets all five criteria with the least change. Option 2's exact table split and Option 3's CLI line each answer a case that the existing data and printed lines already cover.

## Failure scenarios

None. The ticket touches no auth, money, migration or data deletion. The new ready refusal only stops a ticket earlier than gate done would have.

## Rulings

- Ruling: the step strings, `stepText` and `ac_hash` are unchanged. The warning cuts the doc string and table from the flattened string inside `screen.ts` — because `hash.ts:48` hashes `steps`, and an approved ticket must keep its hash — cost if wrong: every approved ticket's `ac_hash` moves and its approval goes stale.
- Ruling: a flattened step that ends in ` |` is cut at its first `|` as a data table — because `stepText` writes the rows after the text and a pipe in step prose is rare — cost if wrong: a screen word written after a `|` in a step's prose loses its warning.
- Ruling: the new ready check judges every string `ui_repo` with the same escaping as the done check (`JSON.stringify`), and lists the declared names in sorted order, or says none is declared — because the done test at `ui-repo-evidence.test.ts:122-132` sets the escaping rule — cost if wrong: a name the schema already refuses gets a second error at ready.
- Ruling: the done-side reason at `ui-evidence.ts:53` gains the declared names too, through the shared draft — because one text for one problem keeps both gates in step — cost if wrong: one assertion text in `ui-repo-evidence.test.ts` changes.
- Ruling: verify.md step 3 adds a short phrase. For a ticket with `ui_repo`, it names the `worktree:` folder `accord repos status <id>` prints when the plan has a slice there, else the clone `accord repos status` prints. If the rendered file then crosses the `< 5975` bound at `stage-skills.test.ts:2720`, the executor shortens the new phrase to a pointer to `./verify-ui.md:53` first, and moves that bound to the existing 6000 cap only as a last step, without loosening the cap itself — because the `step6` assertion beside it still proves the old move — cost if wrong: about 25 bytes of headroom are lost for a later edit.
- Ruling: the verifier sentence at `verifier.md:47` adds that, with no folder given, the `@ui` block is written `blocked` and never reads this repository's HEAD — because ac-3's second line asks for "never the commit of this repository" — cost if wrong: one more owner-check round on a dispatch that left out the folder.
- Ruling: the version bump to 0.36.1 (`packages/cli/package.json`, `plugin.json`) and the pin (`accord/config.yml:4`, `.github/workflows/accord.yml`) are made by the release and pin pull requests after this ticket merges, and the ticket writes `## Unreleased` in both changelogs — because a pin ahead of the published CLI refuses every command — cost if wrong: the verifier records the "shipped as 0.36.1" Intent sentence as a Gap until the release.
