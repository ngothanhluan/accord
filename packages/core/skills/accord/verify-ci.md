---
kind: reference
---

# CI on the pull request

Verify watches the pull request's CI while its own checks run, through `accord ci` calls that only read GitHub and
change no setting. Only GitHub Actions on a GitHub pull request is read; anything else is reported as CI not checked, with the reason.

## Start: step 2, before the suite

1. Read `git remote get-url origin`. No `origin`, or a host other than
   `github.com`: CI not checked, "no GitHub remote"; skip the rest of Start.
2. Run `gh auth status`, then
   `gh pr list --head <branch> --state open --json number,url`, where
   `<branch>` is the ticket's branch as `git branch --show-current` prints it in its
   worktree. gh missing, not logged in, or unable to reach the repository:
   CI not checked, with gh's message; skip the rest of Start.
3. Run `git push -u origin <branch>`. A rejected push: CI not checked,
   with git's message; skip the rest of Start. Note `<sha>`, from
   `git rev-parse HEAD`. A push that changed nothing still
   counts: the runs already on `<sha>` are used.
4. When that list was empty, run `accord pr <id>`; on exit 2: CI not
   checked, with its message; skip the rest of Start. Write each section a
   `remaining:` line names into the body file it printed, from what the
   ticket did and nothing more. When `accord pr` prints a `check:` line in place of `title:` and `body-file:`, follow `./judge.md` (pull request body check) before the pull request is opened: it prints those two lines once every sentence you wrote holds, and `accord pr <id>` is not run again, since that writes the body file anew. Then run the command on its
   `create:` line as it stands; for a slice, run `accord pr <id> --slice <n>`, as
   `./slices.md` says. An older accord prints no `create:` line: run
   `gh pr create --draft --title "<title>" --body-file "<body-file>"` with its
   `title:` and `body-file:` lines, adding its `repository:`, `head:` and `base:`
   lines as `--repo`, `--head` and `--base`, and from slice 2 `--base <the previous
   slice's branch>`. A pull
   request already open is left as it is, except for accord's block: after the push run `accord pr --update <id>` (with `--slice <n>` for a slice), which makes only the block between the accord markers current, and follow its `check:` line as for a new pull request, with `accord pr --update <id> --checked <reply>` in place of `accord pr <id> --checked <reply>`. A slice of another repository is opened from its own `create:` line, as `./repos.md` says. Never merge it: merging waits
   for the owner.

Then start `accord ci <id> --commit <sha>` in the background, with the Bash tool's `timeout` at 7200000 (its default stops the command too early), and run the suite and the verifier while it waits.

## Wait: step 4, before the report

- When Start was skipped, skip Wait; the report gives Start's reason.
- Read the last line of the background `accord ci <id> --commit <sha>` once it has ended. It waits with `gh`, keeps ten minutes for a run to appear and thirty for a run to finish, and ends with one of:
  - `ci: passed <sha>: <n> runs`: every check passed.
  - `ci: failed <sha>: <workflow names>`: give the owner one line, "CI failed on `<sha>`: <the failed workflows' names>", show no report, ask for no tick, and follow `./failure.md` with the ids of the runs of those workflows (`gh run list --commit <sha> --json databaseId,workflowName` names them, read once).
  - none of these lines: the command was stopped; CI not checked, with the reason "the wait was stopped".
  - `ci: not checked: <reason>` or `ci: unavailable: <reason>`: CI not checked, with that reason, and the workflow goes to no debug.
- `accord ci` leaves out the workflow whose `name:` is in `.github/workflows/accord.yml`: do not wait for it here and never send it to debug, because its run on `<sha>` is red by construction (`verification.md` and the tick are committed only at step 6). Finish step 4 waits for it on the tick commit.
- When `accord/tickets/<id>/debug.md` has an open episode (no
  `## Resolved` follows its last `## Episode` heading): every check passed, append
  `## Resolved` with one line naming `<sha>` and the passing runs, and commit
  `debug.md` alone; Wait skipped or ending with its checks not checked, the report's not-checked line says "the fix
  for episode <n> was not seen passing on the other operating system".
- Otherwise the report gives the line `accord ci` printed, then the one
  line the next section gives.

## Required check: step 4, in the report

When Start was skipped, skip it and put Start's reason on the line. It only reads GitHub: verify changes no GitHub setting.
Run `accord ci <id> --required` and give the owner the one line it prints, as it prints it:
`accord check required: yes|no|not checked (<reason>); branches must be up to date: yes|no|not checked (<reason>)`.
It is yes only when the accord check's job name equals, character for character, a required check of the default branch, and a failed read is `not checked`, never `no`.
When either answer is no, the line ends with the words "- make it a
merge gate as the README's 'Make the accord check a merge gate' section
or accord init says".

## Finish: step 6, after the tick is committed

The tick commit of step 6 carries `status: closed` with the ticks (`review: human`: the person sets it): the same commit, made before the ticket's own branch is pushed, so it travels in the ticket's own pull request and nothing is written after the merge. `status: closed` marks the ticket finished once that pull request merges; it is in no hash, so nothing goes stale. A sliced ticket gets it once, as `./slices.md` says.

1. When `debug.md` still has an open episode, append `## Resolved`
   with one line, "the owner's decision: ticked with CI not checked",
   and commit `debug.md` alone.
2. Run `accord lint`, then `accord gate deletions`. It refuses each ticket the
   branch deletes that was approved or done on the default branch, since
   an approved or done ticket cannot be deleted before it is dropped.
   Exit 0: go on. Exit 1: show its lines and stop, nothing is pushed.
   Exit 2: the check did not run, which is no failure: the report says
   `deletion check: not checked` with the line the command printed, and
   this step goes on. An accord older than the command exits 2 as well,
   and CI still runs its own check there.
   `<def>` is the first of `origin/HEAD`, `origin/main` and
   `origin/master` that `git rev-parse --verify -q` resolves. Run
   `accord gate done <t>` for every ticket file
   `git -c core.quotePath=false diff --name-only --diff-filter=d <def>...HEAD` lists as
   `accord/tickets/<t>.md`; when none resolves, run
   `accord gate done <id>` alone. For `<id>` on a slice before the last, run
   `accord gate done <id> --slice <n>`. Any failure: show it and stop; nothing
   is pushed.
3. Run `git status --porcelain --branch`. When it names an upstream on
   `origin` and `origin` is a GitHub remote: when it shows the branch
   ahead, run `git push`; then, unless
   `gh pr view --json isDraft --jq .isDraft` prints `false`, run
   `gh pr ready`. This step also finishes a session that stopped after
   the tick commit. For a plan that names another repository, mark every slice ready with
   `accord pr ready <id> --slice <n>`, never `gh pr ready`, as `./repos.md` says.
4. Wait for the accord check on the tick commit. `<tick>` is
   `git rev-parse HEAD` after step 3; Wait read the other workflows.
   - When Start was skipped, run nothing: not checked, with Start's reason.
   - Run `accord ci <id> --commit <tick> --only-accord` in the background, as
     Start does, and copy its last line into the report. It is
     `accord check on <tick>: passed`,
     `accord check on <tick>: failed: <rule ids>`, or
     `accord check on <tick>: not checked: <reason>`. A quoted line of the log
     may stand after the ids or in place of them. `ci: unavailable: <reason>`,
     or none of these, is not checked, with that reason.
   - On failed, follow `./failure.md` with the id on its `run:` line: the pull
     request cannot merge while the check is required, and the fix commit
     leaves the tick bound to an older commit, so verify runs again.
   - An accord older than `--only-accord` exits 2 on it: not checked, "this
     accord cannot read it".
