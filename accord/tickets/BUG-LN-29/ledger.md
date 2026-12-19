# Ledger

## Rulings

- Ruling: the approach ladder is 1. fix each defect where it lives: the screen rule, a new ready rule, an unread-line flag and text changes; 2. keep each step's prose apart from its doc string and table: the loader adds a field to every scenario; 3. the CLI prints the UI folder: `accord repos status` gains a `ui-dir:` line; fix each defect where it lives is Recommended because it meets all five criteria with the least change and the other two each answer a case the existing data and printed lines already cover — kept so a resumed or revised round critiques the option ## Approach names and nobody picks again — a ruled-out option comes back
- Ruling: step strings, `stepText` and `ac_hash` stay unchanged; the screen warning cuts the doc string and table from the flattened string — an approved ticket must keep its hash — cost if wrong: every approved ticket's `ac_hash` moves and its approval goes stale.
- Ruling: a flattened step that ends in ` |` is cut at its first `|` as a data table — a pipe in step prose is rare — cost if wrong: a screen word written after a `|` in step prose loses its warning.
- Ruling: the new ready check judges every string `ui_repo` with the done check's escaping and lists the declared names sorted, or says none is declared; the done reason gains the declared names too — one text for one problem — cost if wrong: a name the schema already refuses gets a second error at ready, and one assertion text changes.
- Ruling: the verify step 3 phrase names the slice worktree folder `accord repos status <id>` prints when the plan has a slice there, else the clone; when the rendered file crosses its byte bound, shorten the phrase to a pointer first and move the bound only as a last step — cost if wrong: about 25 bytes of headroom are lost.
- Ruling: the verifier text says that with no folder given the `@ui` block is written `blocked` and never reads this repository's HEAD — ac-3 asks for "never the commit of this repository" — cost if wrong: one more owner-check round on a dispatch that left out the folder.
- Ruling: the 0.36.1 version bump and pin are made by the release and pin pull requests after this ticket merges; this ticket writes `## Unreleased` in both changelogs — a pin ahead of the published CLI refuses every command — cost if wrong: the verifier records "shipped as 0.36.1" as a Gap until the release.
- Ruling: the owner-check folder goes in a new item 4 after the owner-check dispatch step, not inside that step — that step is a locked base rule line — cost if wrong: one extra short line in the rendered verify-ui text.
- Ruling: in owner check mode with no folder given the block stays `blocked` rather than becoming a pass with no `UI repository:` line — the done gate refuses that pass anyway — cost if wrong: one more owner-check dispatch.
- Ruling: when `accord repos status <id>` prints `worktree: none` for the `ui_repo` repository, the verifier dispatch gives the clone folder, as when the plan has no slice there — D-03 says otherwise the clone, and with no worktree recorded on this machine the clone is the only folder the screen can have run from — cost if wrong: the verifier records the clone's HEAD, a commit the screen may not have run at.
- Ruling: the plan-stage baseline read is the ci run on the default branch at 2acc55c6 (conclusion success), not a local `tests.full` — the branch holds no change outside `accord/` since that commit, and the owner wants CI rather than a 30-minute local full run — cost if wrong: a failing case that only the host shows is found at build instead of here.
- Ruling: the declared names in the `gate.ui-repo-unknown` reason are sorted with the default string order, not strict code-point order — the two differ only for non-BMP repository names — cost if wrong: such a name is listed in another order.
- Ruling: in the screen warning a table step is cut at its first pipe, so prose after a `|` in a step that also carries a table is not read — the Approach lists this risk — cost if wrong: a missed warning on a rare step shape.
- Ruling: an outline parameter is `<` followed by a non-space character up to `>`, so `a < b and c > d` stays prose and a parameter written with a leading space reads as prose too — cost if wrong: a parameter written that odd way keeps a warning it could turn off.
- Ruling: the rendered verify.md was 5971 bytes against its 5975 cap, so step 3 was shortened by dropping the clause ", as step 2 may move HEAD" and rewording "in a fresh context" and "which nothing else writes" without losing their meaning, instead of stopping as blocked; the cap stays — the plan allowed shortening before moving a bound — cost if wrong: the reason for running accord anchor again at step 3 is no longer written there.
- Ruling: the new item 4 of verify-ui points to "the last section below" instead of naming its heading — the GitHub 549 test finds that section by the heading text and a named heading placed too early would confuse it — cost if wrong: the pointer is less exact for a reader.
- Ruling: the fix commit 055eb523 changes only a comment in packages/core/src/gate/ui-evidence.ts, the file of review finding 1.1, closed by the owner's answer A; it is not marked fixed because the finding is closed, not open, and no separate re-review round is run for a comment-only change — the final review reads the whole ticket once — cost if wrong: the comment is read only once, at the final review.
- Ruling: a screen word glued to a digit (display2, show2fa) is part of an identifier and does not count, as ac-1 says an identifier such as display_name; the owner answered "A" to the question whether it counts — the owner's answer extends the identifier rule of the discuss Rulings — cost if wrong: a screen sentence that glues a digit to a screen word loses its warning, which is rare.
- Ruling: an outline parameter is an angle-bracket span whose inside starts with a letter or underscore and holds only letters, digits, underscores and spaces, so a comparison sign in prose such as qty <10 ... >= 10 stays prose; this replaces the earlier outline-parameter Ruling — fixes review finding 2.3 — cost if wrong: a parameter written with other characters keeps a warning it could turn off.
- Ruling: the undeclared ui_repo check returns nothing when the config could not be read, as repoUnknown does in the plan gate, because the config finding already names the cause — fixes review finding 2.4 — cost if wrong: an undeclared ui_repo is first reported once the config loads.

## Owner decisions

- accepts approach 1.1: "Yes, I accept the risk" — the fix for the owner-check dispatch folder was not re-read by a critic, because the approach critique ends after one round; the build tests must prove it

## Tasks
- task 1 done cbd99f25a13f
- task 2 done 44dc5e93de00
- task 4 done e36c11b99538
- task 5 done 99443f5d60b9
- task 3 done ebfebb8c3382
- task 6 done afad5f3e21b6
