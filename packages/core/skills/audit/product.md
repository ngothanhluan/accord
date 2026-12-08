---
kind: reference
---

# Promoting a candidate: `/accord-audit`

A candidate is behaviour the code showed on the day its line was written. No person decided it, it may be a bug, and no agent receives the file. Only the owner's yes makes one a rule, and a rule is written on a pull request of its own, never inside a ticket.

1. Take the `candidate-ready` and `candidate-stale` gaps of `accord audit` one at a time. Each names a line of `accord/product/candidates.md`. Read that line and the file its `evidence:` names first, and tell the owner if the code no longer shows the behaviour.
2. Ask the owner one line at a time, as `./ask.md` says. Show the line, why it is listed (its test file exists, a Rejected line holds three words of it, its source ticket holds the decision, or it was seen more than 90 days ago) and offer yes (recommended when the code still shows it), an edited rule line, or no.
3. On a yes, write one action to a file outside the repository, `promote <line>: <domain>: <rule text>`, the line being the number of the candidate line and the domain one lower-case word, with ` — enforced by: <target>` added only when a check enforces it. Run `accord rules write <file>`. On exit 2 show the message, fix the line it names with the owner, and run it again. It prints `branch:`, `base:` and `title:`, pushes a branch of its own and removes the candidate line there. Never put the promotion into a ticket.
4. A no leaves the line where it is, ready or stale: nothing is retired and nothing is written. Say that the audit lists it again, and that the owner may remove the line with an edit on a pull request of the owner's own.
5. Open the pull request when `gh` is available with `gh pr create --head <branch> --base <base> --title "<title>" --body "Candidate promoted into the business rules in /accord-audit, on the owner's yes."`, using the lines it printed; otherwise show the `branch:` line and ask the owner to open it. Say the pull request waits for the owner. Do not merge it, with or without admin rights: once merged the rule reaches every executor brief.
