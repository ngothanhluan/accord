---
kind: reference
---

`/accord` reads this file when a lane M ticket sits at the approach stage, as the `## A ticket at a stage` section of `/accord` says.

This stage chooses how the ticket will be built, lightest first, and takes the owner's yes before anyone plans. You run it in the main session. It is done when the owner has said yes and `accord gate ready <id>` passes.

Read `./approach-critique.md` for step 3 and `./approach-approval.md` for step 5. Every agent receives the ticket verbatim, by file path, never a summary.

## Steps

1. Run `accord anchor`. When it prints `stages off for lane <L>:` naming approach, do not run this stage:
   tell the owner so in one line, skip steps 2 to 4, and run only the approval (step 5, `./approach-approval.md`),
   because the owner's yes stays. When a Correction or D-nn is not yet in the Intent or the criteria, do steps 6 and 7 of `./intent.md` first.

2. **Options.**
   - Run `accord related <id> --for planner --out planner-input.md` before every dispatch of the planner, here and in
     `./approach-critique.md`.
   - Dispatch `accord-planner` in its `direction` mode with the path of
     `accord/tickets/<id>.md` and the path its `file:` line printed. It writes only `accord/tickets/<id>/direction.md`, which the critic never reads. Its report holds an impact
     list naming file and line, two or three options in ladder order with the
     lightest that works first, each added layer naming the criterion or
     constraint that requires it, and, when the ticket touches auth, money,
     migration, data deletion, or a path under `sensitive:` in
     `accord/config.yml`, three failure scenarios in total with how each is undone.
   - Before proposing an option, compare it with the `## Rejected` lines of `planner-input.md`,
     and name a matching line to the owner first; the owner decides whether that option stays.
   - The chosen option is the one the report marks `Recommended`,
     unless the owner has already picked another. Write into `## Approach`
     only the chosen option's name, what it does, the impact list and its three
     labelled lines `- Layers and ports:`, `- Follows:` and `- New pattern:` as
     the planner drafted them, never its reasons, its risk line, the other
     options or the `Recommended` line, so the critic's review stays independent.
   - Write the ladder Ruling of `./approach-critique.md` into `accord/tickets/<id>/ledger.md`. When a new session
     or a revision needs the planner again, dispatch it in `direction` mode
     with the `planner-input.md` path and the name of the option `## Approach` names: it keeps that option,
     and nobody picks again.
   - Commit `accord/tickets/<id>.md`, its `direction.md` and
     `accord/tickets/<id>/ledger.md`; keep the report for steps 3 and 4. For a `ui: true` ticket whose `design.tokens` is empty or names
     no file, also follow `./approach-ui.md` here: two or three visual options, and the owner's pick before `accord approve`.
     For any other `ui: true` ticket, run `accord gate ready <id>`: when it reports a missing design reference, build `accord/assets/<id>/prototype.html` as
     `./prototype.md` says, commit it here, and show it to the owner before the yes.

3. **Critique.** Run the loop in `./approach-critique.md`, running
   `accord round <id> --approach` before each round. One `accord-critic` in a
   fresh context, mode `approach`, argues the strongest case against the
   chosen option and checks it against Vetoes, Decisions, and Corrections,
   for every ticket in lane M and above. A Must that would break a Veto,
   Decision, or Correction ends the round, as `./approach-critique.md` says.

4. **Write `## Approach`** in `accord/tickets/<id>.md`, in full, about fifteen lines:

   - a `- Chosen:` line, the option and why;
   - one `- Rejected: <option> — <why>` line per other option the ladder
     Ruling names, the why taken from its `## Closed` heading or the
     Ruling's `Recommended` line;
   - affected areas, from the impact list;
   - the three labelled lines of step 2, `- Layers and ports:`, `- Follows:` and `- New pattern:`, each a value or
     `none — <reason>`, which `accord gate ready` warns about when one is missing or empty;
   - risks: every critic finding the chosen option keeps, Must findings
     first, so the owner approves with them in view; for a ticket that
     touches auth, money, migration, data deletion, or a path under
     `sensitive:` in `accord/config.yml`, each of the three failure scenarios and how it is undone;
   - test strategy: which criterion is tested at which layer.

   Commit `accord/tickets/<id>.md` and `accord/tickets/<id>/approach-review.md`, with the ledger if it changed.

5. **The owner's yes.** The owner approves once, from the short view of the ticket, and
   the yes covers the whole ticket as written. Follow `./approach-approval.md`: it checks the scout file (`./scout.md`),
   asks for the yes, and on yes runs `accord approve <id>`, then `accord gate ready <id>`.

6. Run `accord anchor <id>` and read the file its `Stage file:` line names. Do it only once `accord gate ready <id>` passes. While it
   fails, the commit in step 5 carries `approved_hash:` alone; after its push,
   stop and tell the owner that asking to continue `<id>` plans the ticket once
   the gate passes.

## Rules

- A later change to Intent, acceptance criteria, Vetoes, Decisions,
  Corrections, or Approach needs a new yes from the owner and a new
  `accord approve <id>`.
- Every other decision is a Ruling in `accord/tickets/<id>/ledger.md` under `## Rulings`:
  `Ruling: <what> — <why> — <cost if wrong>`.
  Read `./ask.md` before any question to the owner.
- A decision whose cost if wrong loses, skips or duplicates user data or leaves a
  resource in a failed state asks the owner: never a Ruling.
