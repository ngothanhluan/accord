---
kind: reference
---

# UI evidence of the verify stage

A `ui: true` ticket needs evidence for each `@ui` scenario: screenshots in `accord/tickets/<id>/evidence`, each named
`ac-<n>-<state>.<ext>` (`<n>` the scenario's number, `<state>` the screen state in lower case, as in `ac-2-empty.png`). Take the first tier
below that gives them; the verifier writes its name on the criterion's `Tier:` line of `verification.md`. The CLI checks that the files
exist and names the tier; it never checks which tool made them.

## Tiers

1. **Command.** When `accord/config.yml` sets `ui.screenshots`, run `accord screenshots <id>` at step 2 of `./verify.md`, right after
   `tests.full` at the same commit. On `screenshots: <command>`, run only that command yourself, exactly as printed (`{dir}` is already
   replaced by `accord/tickets/<id>/evidence`). On `screenshots refused:`, tell the owner it needs `accord trust` and go on
   to the next tier. accord never runs it, as it never runs `tests.full`; a command that needs a running server starts it in its own
   script. `Tier: command`.
2. **Verifier.** Else, when `accord-verifier` has a browser tool, it runs each `@ui` scenario headless and saves each screenshot there
   itself. `Tier: verifier`.
3. **Manual.** Else a person takes the screenshots into that folder. `Tier: manual`.
4. **Owner check.** When none of them gives screenshots for a `@ui` scenario, the owner check below follows. `Tier: owner check`.

The verifier first records such a scenario as `Result: blocked`. A screenshot tier also records `Evidence commit: <sha>`, the commit
verified: a screenshot of another commit is no evidence.

## The owner check

1. For each `@ui` criterion recorded `blocked`, ask the owner whether it held, one criterion at a time, as `./ask.md` says. Name the
   criterion, the commit verified and what to open, run or look at.
2. Write each answer with the owner's own words to a file outside the working tree, in the operating system's temporary folder, never
   in the repository.
3. Dispatch a fresh `accord-verifier` in `owner check mode` with the path of `accord/tickets/<id>.md` and that file. Only a fresh
   verifier writes `verification.md` (`./verify-writer.md`); you never edit it. It rewrites only the `@ui` blocks the answers name, and records that file's path as `Answers: <path>` in each; `accord gate done` refuses a path inside the repository.
4. For a `ui_repo` ticket, the `owner check mode` dispatch of item 3 also gets the folder that screen ran from, the clone when there is no worktree, as the last bullet of the last section below says.

A criterion that held is written `Result: pass` with `Tier: owner check`, `Owner: "<the owner's words>"` and, as its evidence, the files the
check exercised. One that did not hold is `Result: fail`, and step 5 of `./verify.md` goes on to `./failure.md`.

## In the report and in git

- The owner's report names the tier of each `@ui` criterion. An owner check is weaker than a screenshot: it is the owner's word, with
  nothing to look at later. Say so beside it.
- The evidence files are committed with `verification.md` at step 6 of `./verify.md`, so the files the record cites are in the commit
  the owner approves.
- A screenshot committed to a public repository is public. Take it from test data, never from a real person's or customer's.

## A screen in another repository

A ticket whose frontmatter sets `ui_repo: <name>` changes no screen here: its `@ui` scenarios describe a screen of the repository that `repos:` in `accord/config.yml` names `<name>`. Each needs the evidence above, taken against the running stack: this repository at the commit verified, and the screen of `<name>` from its clone on this machine.

- `accord repos status` prints where that clone is.
- With `Tier: command`, this repository's `ui.screenshots` is the command: it finds that clone and starts the stack itself, and accord never tells it where the clone is.
- With `Tier: verifier` or `Tier: manual`, the verifier or a person opens that screen; with the owner check, the owner does.
- `Evidence commit:` stays the commit of this repository that the verifier checked.
- Each `@ui` pass block also records `UI repository: <name> <sha>`, at every tier: `<name>` as `ui_repo` gives it, `<sha>` the commit of that clone the screen ran at. Give the verifier the folder that screen ran from, at every dispatch: the `worktree:` folder that `accord repos status <id>` prints when the plan holds a slice in that repository, else the clone folder `accord repos status` prints; a line `worktree: none` means the clone. The verifier reads that commit there with one git call that changes nothing.
