Round record: 1

## Round 1 (whole)

1. Should — Only the pin is read from the ticket's claimed branch. The team cap still comes from the checkout where `show` runs. `capRulesOf` lays `resolveStrictness(snapshot.config).rounds.review` over whatever rules the pin picked (packages/core/src/round/next.ts:103-104). In every claim view, `snapshot.config` is the working tree's accord/config.yml: the claim view lays only the ticket's record files over the checkout's own files (packages/cli/src/load/fs.ts:1680-1706), and config.yml is not one of them. `accord round` in the ticket's own checkout reads that checkout's config (packages/cli/src/commands/round.ts:70). Under this approach, the pane opened from main reads main's `strictness.rounds.review`, not the branch's. — unverified: the planner revised Option 1 to read the team cap from the claimed branch's config; no critic round is left to check the fix
   rests on: Intent "in any checkout, equals the cap `accord round` enforces for it in the ticket's own checkout, team `strictness.rounds.review` included"
