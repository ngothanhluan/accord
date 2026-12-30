---
kind: reference
---

# The security reviewer

A round of review adds one more reviewer when the repository's list of risky patterns matches the round's diff. The list
is `accord/product/security.md` (accord's defaults when the repository has none): a team adds a pattern under a new id,
and removes a default only with a `- Removed: <id> — <reason>` line written on the owner's yes. A finding marked
`risk: security` blocks in every round, whatever the list says.

## Steps, in every round but a final review exempted below

1. **Read the list.** The round's review package, from `accord review-package <id>`, has a `## Security triggers`
   section. In round 1 you always read it. A later round's package is the last fix's diff, so it lists a trigger only when that
   fix touched a matched line or path.

2. **No trigger.** When the section says `(none: no pattern matched)`, dispatch no security reviewer; `accord record round`
   writes `Security: no pattern matched` in the round's section of `review.md`. When `accord round` then prints a `hint:` line, a
   reviewer marked a finding `risk: security` that no pattern matched: ask the owner one standalone question as `./ask.md` says,
   naming the file and the finding and asking whether to add a trigger pattern for it to `accord/product/security.md`. Only on a
   yes write one pattern line with a new id, in the form the file's other pattern lines use, as the settings walk writes a new
   pattern; on a no write nothing.

3. **A trigger.** Any trigger, a `(cannot tell: …)` line included, means: run `accord review-package <id> --security --out security-<n>.md`,
   and dispatch one more fresh `accord-reviewer`, lens `security`, with the model and effort the `reviewer:` line it printed names, beside the
   round's other reviewers. Give it the paths of the ticket file, the `file:` path it printed and `accord/tickets/<id>/ledger.md`. It
   checks every hunk under `## Matched hunks` against every item under `## Checklist`. Record its reply with
   `accord record round <id> <reply file> --lens security --append`, which writes `Security: lens security ran` in the round's section.

4. **Its findings** join the round's like any reviewer's, a security defect marked `risk: security`, and are fixed and
   re-reviewed like the round's other findings. When a fix touches a matched line or path, the re-review round's package lists the
   trigger again, and the security reviewer runs again.

## The final review

A `(final review)` round with no earlier round in its stretch (a stretch ends at the cycle's last round or where an owner
allowance starts a new one), a ticket's only round for one, is asked like any round: follow the steps above for it.

One that follows a round of its stretch is exempt (no security reviewer, no `Security:` line) when its ticket was claimed
before 0.40.0, whatever changed, or when the change since that round was read and lists no trigger. For a ticket claimed
from 0.40.0, a change that lists a trigger or cannot be read is not exempt, and the final package says so in a
`security review:` line. Before you record the round, run step 3: the command that line names,
`accord review-package <id> --security`, with step 3's `--out`, and dispatch. Record the security reply after the final
review's, as step 3 says.

A fix the final review makes is reviewed at the re-review round after it, whose package lists that fix's triggers and
which follows the steps above.

## With the review stage off

The security review is on the floor: a lane M, L or P ticket with the review stage off gets it once, after its last task and before
`./verify.md`. The `Stage file:` line of `accord anchor` sends you here.

1. Run `accord review-package <id> --security --out security-off.md`. When its `## Security triggers` section says
   `(none: no pattern matched)`, write nothing and go to `./verify.md`.
2. Any trigger, a `(cannot tell: …)` line included: dispatch one fresh `accord-reviewer`, lens `security`, with the model and effort the `reviewer:` line it printed names and the paths of the
   ticket file, the `file:` path it printed and `accord/tickets/<id>/ledger.md`, as step 3 above does.
3. Write its Must and Should findings, numbered, to a findings file outside the working tree, run
   `accord brief <id> --fix <findings file> --out security-fix-brief.md`, dispatch a fresh `accord-executor` with the path it
   prints, and run the tests the brief names. Run the package and the lens once more over the fix. After two fixes with a Must or Should
   still open, stop and ask the owner: accept them, written as a Ruling with the owner's words, or one more fix, which repeats this step once.
4. Write `Security: lens security ran at <sha>` under `## Security` in `accord/tickets/<id>/ledger.md`, with the sha of HEAD
   after the fixes, and commit. No `review.md` exists to hold it.

`accord gate done` reads that line against the triggers since its sha, so a later code change needs this review again.

## The record

Every round section but an exempt final review carries exactly one `Security:` line, so that the record shows the
decision was made. From accord 0.7.0:

- `accord round` and `accord gate done` refuse a round whose package had triggers and whose section lacks
  `Security: lens security ran`, naming the triggers. Run `accord review-package <id> --security --round <k> --out security-<n>.md` for the
  round they name and dispatch the security reviewer on it. When that round is the last one and no verdict follows it,
  record the reply as step 3 says. Otherwise `--append` cannot reach it: once the reviewer has run, write
  `Security: lens security ran` into that round's section by hand, in place of a `Security: no pattern matched` line.
  Its findings, when it has any: with no verdict after the last round, record them with
  `accord record round <id> <reply file> --append`, without `--lens`; when a verdict follows the last round, a Must or
  Should of the reply is a failure found at verify, and `./failure.md` says how it goes on. Commit.
- They also refuse a round section with no `Security:` line, an exempt final review excepted. The refusal says the package
  had no trigger: write `Security: no pattern matched` and commit.

A ticket claimed before 0.7.0 keeps its earlier rules, one claimed before 0.40.0 its earlier rule for a final review, and a claim git cannot read is checked as a new one.
