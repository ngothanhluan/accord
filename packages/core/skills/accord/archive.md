---
kind: reference
---

`/accord` follows this file on the archive route of `./route.md` and on an `archive-due` gap of `/accord-audit`; it moves finished tickets into `accord/archive/` on a branch of their own. It never runs on its own, no hook, session step, gate or audit starts it, and it does not run the session check.

Read before you start: `./ask.md` before any question to the owner. Done when the owner has seen the moves and answered, and, on a yes, the branch is pushed and its pull request is open or its `branch:` line is shown.

## Archive finished tickets

1. Run `accord archive --dry-run`. On exit 2 show its message and stop. Show its lines verbatim in a code block: a `moved:` line is a ticket that would move and a `held:` line is one that stays, with its reason. Stop at `nothing to archive`.
2. Ask the owner one question, as `./ask.md` says, whether to archive the listed tickets now. On no, run nothing.
3. On yes run `accord archive`. On exit 2 show its message and stop; it prints the `branch:`, `base:` and `title:` lines and has pushed the branch.
4. Open the pull request when `gh` is available with `gh pr create --head <branch> --base <base> --title "<title>" --body "<the moved: lines>"`, using the lines it printed; otherwise show the `branch:` line and ask the owner to open it. The owner merges the pull request.

## Rules

- A `held:` line stays where it is until what it names is settled, and is never moved by hand.
- A move is renames only: no file under `accord/archive/` is edited, and no ticket file is edited here.
- Never merge the pull request, never push by hand, and never run `accord archive` without the owner's yes to the question of step 2.
