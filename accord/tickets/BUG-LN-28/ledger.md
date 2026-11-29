# Ledger: BUG-LN-28

## Rulings

- Ruling: the new sentence keeps "which copies, commits and pushes it" and points to `./scout.md` step 4 with "as `./scout.md` step 4 says", dropping only the replaced copy, add, commit and push — it is the smallest rewording that matches step 4, which describes `--save` copying, committing and pushing — cost if wrong: one more wording round on this sentence.
- Ruling: the one `tests.affected` failure, `packages/cli/test/publish-workflow.test.ts` "one hung npx is cut at its own cap and counts as the network class", is not this change's — the case reads only `.github/workflows/publish.yml` and a fake npx, neither of which this branch changes (`git diff --name-only origin/main...HEAD` lists only the ticket's records and its five Scope files), it fails the same way when run alone in the Linux container, and on the Windows host the file passes with that case skipped — cost if wrong: a publish smoke-step regression ships unnoticed; CI's Linux run shows it either way.
