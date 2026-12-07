# Business rules

<!-- Rules, thresholds, tolerances, rounding, and edge cases already decided; one rule per bullet.
When a story depends on a rule, the ticket cites it instead of restating it, by its id.
A rule line reads `- <id> <domain>: <rule text>`, with ` — enforced by: <target>` after it when a check enforces it. The id is `<ticket id>.r<n>` for a rule a ticket decided, or `<YYYYMMDD>-<INITIALS>.r<n>` for one no ticket decided; it never changes when the rule is reworded.
When a rule was chosen over an alternative, a `- Rejected: <rule id> <option> — <reason>` line goes directly beneath it, so the next reader finds the argument instead of re-proposing the option that lost.
Write and change rules with `accord rules write`; a rule that stops holding moves under `## Retired` as a tombstone and is never deleted.
Example rule, kept in this comment so no agent receives it: `- EXAMPLE-1.r1 billing: Amounts are rounded to two decimal places, half away from zero`
Example Rejected line under it: `- Rejected: EXAMPLE-1.r1 Rounding up — the owner wants one price a customer can check by hand`
-->
