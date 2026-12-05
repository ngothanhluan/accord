---
kind: reference
---

# The architecture command at verify

`./verify.md` step 2 reads this file. A repository's architecture command is the machine check of the team's layer rules, for example which folder may import which. accord never runs it; you run it, as you run `tests.full`.

## This repository

When `accord/config.yml` sets `tests.architecture`, run that command right after the `tests.full` command of step 2 of `./verify.md`, at the same checked-out commit, so the one commit verified is the one both commands judged.

## Another repository

For each other repository the ticket touched, the ones `accord repos status <id>` lists, whose `suite:` `./repos.md` § Verify runs: when this repository's `accord/config.yml` sets `repos.<name>.architecture`, run that command in that repository's `suite-dir:`, right after its `suite:`.

- Read the command from this repository's `accord/config.yml` only, never from the other repository's `accord/` folder, and never from a file of the other repository.
- On `suite-dir: none` open the slice first, as `./repos.md` says; the architecture command runs in the same folder as its `suite:`.

## The result

- A non-zero exit of any of them is a failed check, and it fails verify: it goes to `./failure.md`, naming the repository, this one or `<name>`. It never goes to the owner's report as a pass, and it is never ticked past.
- Each result goes in the report beside that repository's test or suite result, so the owner sees which repository passed and which failed.
- A repository whose key is unset: nothing runs for it. With no `tests.architecture` and no `repos.<name>.architecture`, nothing runs at all, and verify is what it was.

## The plan

The planner never writes an architecture command into a task's `verify:` line: that line holds test report case ids only. The executor runs `Architecture command:` when its brief prints it; verify runs it as above.
