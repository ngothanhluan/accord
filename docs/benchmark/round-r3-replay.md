# Round r3: the replay pin and the answer leak

Phase 10.1 plan 04. Two free spikes that must pass before any paid run of round r3 (the Ruling at plan-phase after research): a replayed ticket answers by today's rules (Pitfall 1), and an arm cannot read its answer from git (Pitfall 2). Both run with `scripts/r3-replay.mjs` and the CLI of this checkout (accord 0.25.1, `node packages/cli/dist/cli.js --version` prints `0.25.1`). No model is called.

## Replay pin

**Question.** A ticket claimed in 2026-10 holds the rules of its claim: `claimPinBefore` reads the newest `claim: <id>` commit and the ticket's first `ruleset:` value, so a replay cut at an old commit would run the October rules (three plan rounds, no judge) instead of 0.25.1's. Does a fresh claim commit at 0.25.1 in the replay make `accord round` answer by 0.25.1?

**Sample.** ST-LN-73, whose plan round 1 is commit `cce952cbfaac25db78f05a7c84a2cd3da80926f1` (`plan: ST-LN-73 round 1, 1 Must, 1 Should`, found with `git log --grep='^plan: ST-LN-73 round 1' --all`). Its original claim commit `2f2c426f9e0cee301beb3883ed9dd78c210d4793` pins `accord: "0.3.0"` in `accord/config.yml` at that commit, and the ticket holds no `ruleset:` line there. Under that claim the plan cap is 3.

**Replay.** `prepareReplay` in snapshot mode, base `cce952cb...`, `remove: ['accord/tickets/ST-LN-73/plan-review.md']` (the record of the answer), `cli` the built CLI of this checkout, folder `C:/Work/accord-p101-scratch/pin-spike` (outside this repository on purpose; removed at the end of the plan):

```
prepareReplay('C:/Work/accord', { dir: 'C:/Work/accord-p101-scratch/pin-spike', ticket: 'ST-LN-73',
  base: 'cce952cbfaac25db78f05a7c84a2cd3da80926f1', mode: 'snapshot',
  remove: ['accord/tickets/ST-LN-73/plan-review.md'], cli: 'C:/Work/accord/packages/cli/dist/cli.js' })
=> {"dir":"C:/Work/accord-p101-scratch/pin-spike","head":"41cab341f87407827ef8ab494bdc5086a05574a4","base":"cce952cbfaac25db78f05a7c84a2cd3da80926f1","mode":"snapshot","fetch":"upload-pack","missing":[]}   (4.6 s)
```

State of the replay:

```
$ git rev-list --all --count
2
$ git log --format='%h %an <%ae> %s'
41cab34 bench <bench@example.invalid> claim: ST-LN-73
605f4aa bench <bench@example.invalid> bench r3 snapshot of ST-LN-73 at cce952cbfaac25db78f05a7c84a2cd3da80926f1
$ git remote            (prints nothing)
$ git for-each-ref
41cab341f87407827ef8ab494bdc5086a05574a4 commit	refs/heads/bench
$ grep -n '^accord:' accord/config.yml ; grep -n '^ruleset' accord/tickets/ST-LN-73.md
4:accord: "0.25.1"
29:ruleset: "0.25.1"
$ ls accord/tickets/ST-LN-73
ledger.md
plan.md
```

**Command 1**, in the replay:

```
$ node C:/Work/accord/packages/cli/dist/cli.js round ST-LN-73 --plan
Round: 1 of 1
Cycle: 1
Critics: plan checker
exit=0
```

**Command 2**, in the replay (the plan has no `plan-review.md`):

```
$ node C:/Work/accord/packages/cli/dist/cli.js gate plan ST-LN-73
accord/tickets/ST-LN-73.md: error gate.plan-size-missing ## Intent has no "Expected size: <N> tasks" line; from accord 0.4.1 gate plan needs it: ask the owner how many plan tasks the work should take, write the line into ## Intent, and have the Intent approved again
accord/tickets/ST-LN-73.md:46: warning lint.test-tag-missing scenario "The fork count follows the free memory, capped by half the CPUs" has no @test:<id> tag and is not @ui
accord/tickets/ST-LN-73.md:54: warning lint.test-tag-missing scenario "An explicit ACCORD_TEST_WORKERS is a cap that the free memory can lower" has no @test:<id> tag and is not @ui
accord/tickets/ST-LN-73.md:62: warning lint.test-tag-missing scenario "A run waits for enough free memory for one fork, with no time limit" has no @test:<id> tag and is not @ui
accord/tickets/ST-LN-73.md:71: warning lint.test-tag-missing scenario "The fork count is taken from the memory free once the lock is held" has no @test:<id> tag and is not @ui
accord/tickets/ST-LN-73/plan.md: error gate.plan-baseline-unknown baseline dd93c14019308d75d1f7d0be67ca47a49b36f999 is not a commit on the history of HEAD
accord/tickets/ST-LN-73/plan.md: error gate.plan-decision-uncited D-08 is cited by no task
accord/tickets/ST-LN-73/plan.md: error gate.plan-decision-uncited D-09 is cited by no task
accord/tickets/ST-LN-73/plan.md:43: error gate.task-after-missing task 1 has no after: line naming the tasks it follows (after: 1, 2), or after: none
accord/tickets/ST-LN-73/plan.md:43: error gate.task-model-missing task 1 creates packages/cli/test/fixtures/fork-cap/a.check.ts with no model file: ... (five more of the same kind for task 1, one line each)
accord/tickets/ST-LN-73/plan.md:43: error gate.task-too-long task 1 is 136 non-blank lines, more than 120; a plan task says what, not how: leave the how to the executor, or split the task
accord/tickets/ST-LN-73/plan.md:187: error gate.plan-map-invalid task 2 maps packages/cli/test/test-memory.test.ts#ac-5-the-macOS-free-memory-is-the-free-inactive-and-speculative-pages-times-the-page-size to @ac-5, which is not a scenario of ST-LN-73
accord/tickets/ST-LN-73/plan.md:187: error gate.plan-ref-unknown task 2 covers "@ac-5", which is not a criterion or decision of ST-LN-73
accord/tickets/ST-LN-73/plan.md:187: error gate.task-after-missing task 2 has no after: line naming the tasks it follows (after: 1, 2), or after: none
accord/tickets/ST-LN-73/plan.md:187: error gate.task-model-missing task 2 creates packages/cli/test/fixtures/vm_stat.txt ... and packages/cli/test/test-memory.test.ts ... (two lines)
accord/tickets/ST-LN-73/plan.md:211: error gate.task-code-block task 2 holds a fence line at line 211; ...
accord/tickets/ST-LN-73/plan.md:235: error gate.task-code-block task 2 holds a fence line at line 235; ...
19 errors, 4 warnings
exit=1
```

(The full run printed every line in full; the six `task-model-missing` lines of task 1, the two of task 2 and the two `task-code-block` lines are shortened here after their first words. Nothing was left out of the count: 19 errors, 4 warnings.)

**Outcome: pass.** `accord round ST-LN-73 --plan` prints `Round: 1 of 1`, one critique round, where the October claim's rules gave a cap of 3 (`PLAN_CAP`, which a ticket claimed below 0.24.0 keeps; see `CRITIC_ONCE_FROM` in `packages/core/src/round/pin.ts`). The replay's `accord/config.yml` pins `0.25.1`, the ticket's `ruleset:` is `"0.25.1"`, and the newest commit is `claim: ST-LN-73`, so `claimPinBefore` reads the running CLI's version first. The Ruling's failure ("the replay runs old rules") did not occur.

Facts the later plans use:

- A control with the claim commit at `0.3.0` (the pin of the October claim) cannot be run with this CLI: every repository-reading command exits 2 with `config.yml pins accord 0.3.0, running 0.25.1 - run: npx --yes @accord-dev/accord@0.3.0` (the version pin refusal). So the claim commit at the running CLI's version is not only what moves the rules: without it the replay's CLI would not run at all on an old commit.
- Fetching the base with `--upload-pack "git -c uploadpack.allowAnySHA1InWant=true upload-pack"` worked first time (`fetch: "upload-pack"`); the fallback with a temporary ref in the real repository was never needed. `git -C C:/Work/accord for-each-ref refs/bench-r3/` prints nothing.
- A snapshot replay holds no history, so `gate plan` reports `gate.plan-baseline-unknown` for a plan whose baseline commit was cut away. A planner part whose arm is checked by `accord gate plan` (D-14) therefore needs a history replay, or has to read that finding as an artifact of the cut and not as a plan defect.
- `gate plan` on an old plan reports errors of today's plan format (no `after:` line, no model file, a task over 120 lines): an October plan fails 0.25.1's gate whatever the replay does. That is the rules answering, as the Ruling wanted.
