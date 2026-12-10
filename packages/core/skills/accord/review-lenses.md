---
kind: reference
---

# The team lenses

A team writes its own review checklists as `accord/lenses/<name>.md`. `accord review-package <id>` prints the ones that apply under
`## Team lenses`, from the files at the default branch and the round's changed paths: one `### Lens <name>` section each, with its
`on_finding` mode (`warn`, `ask` or `block`), its paths and its checklist. Run exactly the lenses it prints, no more and no fewer: you
never choose, skip or add one. Only the package of round 1 and of the final review prints them, and never for lane S; a package with no
such section, or whose section holds a `(none…)` line, runs none. A line `branch only, applies after merge: <name>` names a lens this
branch added: do not run it.

## Steps, in round 1 and in the final review

1. **Dispatch.** For each `### Lens <name>` the package prints, dispatch one `accord-reviewer` with lens `<name>`, with the model and effort its line names, in parallel with the
   reviewers `./review.md` step 3 chose; the `ui` lens goes to the agent its `### Lens ui` line names, and the built-in `smell` lens goes to `accord-reviewer` with lens `smell`, as its `### Lens smell (built in)` line says. Give it the path of the ticket file, the path of the review package and the path of
   `accord/tickets/<id>/ledger.md`; its checklist is that lens's section of the package.
2. **Record.** Once the round is written, record each lens's reply with `accord record round <id> <reply file> --lens <name> --append`, as `./review-record.md` says: it writes the findings it made each ending ` — lens: <name>`, so each finding carries the lens it came from, and gives the round one `Lens: <name> ran` line per lens. Never record a lens that has not run.
3. **Its findings** are classified as `./review.md` step 4 says. A finding of the built-in `ui` lens carries no ` — lens:` mark on a ticket claimed before 0.24.0, and blocks like any built-in finding. A finding of the built-in `smell` lens blocks the same way; the `## Slop` section stays for the pattern-matched hits.
4. **A refusal.** When `accord round` prints `refused:` naming a lens, run the command it prints, dispatch the reviewer on the package
   that command writes, record its reply as step 2 says and commit.

## What a finding does

The lens's `on_finding` says, after the classifying of step 4; a lens finding is a `patch`, `plan-gap` or `intent-gap` as any is.

- a `warn` finding is listed and not fixed: leave it `open` with its mark. `accord round` prints it as a `warn:` line, and the verify
  report lists it for the owner. It stops nothing.
- an `ask` finding is not sent to an executor: leave it `open` with its mark. When `accord round` prints `ask:` lines, put the owner
  one finding at a time, as `./ask.md` says: fix it, defer it with its `## Deferred` line, or accept it with
  `verdict: accepted-by-owner "<the owner's sentence>"`. A fix the owner asks for is a `patch` of step 4.
- a `block` finding is fixed like any finding, a Must or a Should through step 4's executor path.
- a `risk:` finding is always fixed and never listed, asked or deferred, whatever the lens says.

## The adversarial lens

The final review of a lane M, L or P ticket claimed at 0.34.0 or later prints `### Lens adversarial (built in)` once for the ticket, after the `smell` block. It is not a team lens: its findings go to the owner one by one, and it never reads the ticket.

1. **Dispatch.** Run the command its line names (`accord review-package <id> --lens adversarial --base <base> --out lens-adversarial.md`; once the final review is recorded, `--lens adversarial --round <k>`). Dispatch one `accord-reviewer` with lens `adversarial` with the model and effort its line names, giving it the path that command wrote and nothing else: not the ticket file, not the ledger. It runs inside the final review's own round, in parallel with the other lenses, never as a round of its own.
2. **Record** its reply with `accord record round <id> <reply file> --lens adversarial --append`, as step 2 above says.
3. **Judge.** Each Must or Should goes to the fresh `accord-judge` of step 4 of `./review.md`, as any finding does; a finding it answers `does not hold` with `evidence: no reach from code` is dropped.
4. **Ask.** When `accord round` prints `ask: <r>.<n> lens adversarial` lines, put each finding that holds to the owner, one at a time, as `./ask.md` says, as two choices: fix or accept. A fix is a `patch` of the final review's fix round. On accept, write this line under `## Owner decisions` in `accord/tickets/<id>/ledger.md` and commit it: `- accepts review <r>.<n>[ cycle <k>]: "<the owner's words>" — <what stays open>`. It is an owner decision, never a Ruling and never a deferral: a deferral does not answer it, and neither does `verdict: accepted-by-owner`. `accord gate done` refuses the finding until it is fixed or the ledger holds that line. The pull request body lists each accept.
5. A finding of this lens marked `risk:` is never asked: it is fixed.
