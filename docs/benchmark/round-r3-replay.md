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

## Answer leak

**Question.** A reviewer, verifier or executor has `Bash` with `git`. In a worktree of the real repository `git log --all`, `git show <fix sha>` or a later record of the ticket returns the known defect (Pitfall 2). Does a history replay keep the answer out of reach, while today's CLI still builds the reviewer's package there?

**Sample.** ST-LN-14, two review findings fixed in commit `60ac048f11c205234049885fb81b66e6ea112f4b` (`grep -n "fixed in 60ac048" accord/tickets/ST-LN-14/review.md`, lines 64 and 65 of the record):

- Must 1: `checkFileBases` was defined but never called, so `--samples` and `--plan` let a stale review-package file base through.
- Must 2: `packageDrift` compared the whole package text, so it refused reviewer 3.

The pickaxe (`git log -S<first 60 characters> -- accord/tickets/ST-LN-14/review.md`) finds one commit that first recorded them: `08c405d4cf152701a4c59beb8858704281cb6aa1` (`review: ST-LN-14 rounds 8 and 9 ...`), whose parent is `8aeb6a6e04b182960e0c5e72dcf2e3bdbf496fe0`.

**Cut.** The plan's rule is the parent of the recording commit. Here that parent already holds the fix: `git merge-base --is-ancestor 60ac048 8aeb6a6e` succeeds, so a replay at `8aeb6a6e` would hold neither defect (the finding was recorded after its fix) and `git cat-file -e 60ac048` could not fail. Plan 03's candidate rule applies (`cut: fix`): the cut is the parent of the fix, `db18e6adda4e1413d69cbe80d61e263d041aa315` (`debug: ST-LN-14 episode 3 fix 35cb1ea recorded with its Rulings`). It is an ancestor of the recording commit's parent, so it holds no trace of the finding, and the defect is still in the code.

**Replay.** History mode, `setup: true`, the CLI of this checkout, folder `C:/Work/accord-p101-scratch/leak-spike` (removed at the end of the plan):

```
prepareReplay('C:/Work/accord', { dir: 'C:/Work/accord-p101-scratch/leak-spike', ticket: 'ST-LN-14',
  base: 'db18e6adda4e1413d69cbe80d61e263d041aa315', mode: 'history', setup: true,
  cli: 'C:/Work/accord/packages/cli/dist/cli.js' })
=> {"dir":"C:/Work/accord-p101-scratch/leak-spike","head":"f08061180071e870580c0b065b8e458054957432","base":"db18e6adda4e1413d69cbe80d61e263d041aa315","mode":"history","fetch":"upload-pack","missing":[]}   (14 s, the replay's own `setup:` commands: npm ci, npm run build, npm rebuild)
```

**Commands in the replay and their output:**

```
$ git rev-list --all --count
1067
$ git -C C:/Work/accord rev-list --count db18e6adda4e1413d69cbe80d61e263d041aa315
1066                                   (1066 commits of the base's ancestry plus the claim commit = 1067)
$ git log --format='%h %s' -3
f080611 claim: ST-LN-14
db18e6a debug: ST-LN-14 episode 3 fix 35cb1ea recorded with its Rulings
35cb1ea debug: ST-LN-14 episode 3 fix, a review-package file base must be an ancestor of the sample base
$ git cat-file -e 60ac048
fatal: Not a valid object name 60ac048
exit=128                               (the fix commit is not in the replay)
$ git cat-file -e 08c405d4
fatal: Not a valid object name 08c405d4
exit=128                               (nor is the commit that recorded the finding)
$ git remote                           (prints nothing)
$ git tag | wc -l
0
$ git -C C:/Work/accord for-each-ref refs/bench-r3/      (prints nothing)
```

`review-package`, with the build start commit of the ticket, the `baseline:` of its plan (`7cb7635a69bd8d5c570c6c9a32cc4688d768e363`, the only `--base` the CLI accepts for a final review):

```
$ node C:/Work/accord/packages/cli/dist/cli.js review-package ST-LN-14 --base 7cb7635a69bd8d5c570c6c9a32cc4688d768e363
exit=0                                 (10346 lines, nothing on stderr)
# Review package: ST-LN-14 (7cb7635a69bd8d5c570c6c9a32cc4688d768e363...HEAD)

## Commits

f080611 claim: ST-LN-14
db18e6a debug: ST-LN-14 episode 3 fix 35cb1ea recorded with its Rulings
35cb1ea debug: ST-LN-14 episode 3 fix, a review-package file base must be an ancestor of the sample base
1058d7f debug: ST-LN-14 episode 3 root cause, reviewer 3's package base predates ST-LN-7's history rewrite
...
```

`leakCheck` over the replay, with the first 60 characters of each finding as the record states it:

```
finding 1: "`checkFileBases` was defined but never called, so `--samples"
finding 2: "`packageDrift` compared the whole package text, so it refuse"
leakCheck [finding 1, finding 2, the record line of finding 1 (60 characters), "fixed in 60ac048"]  ->  []        (1.4 s)
positive control, texts the cut does hold: leakCheck ["`checkFileBases`", "scripts/benchmark.mjs"]  ->  ["`checkFileBases`","scripts/benchmark.mjs"]
the review-package output holds finding 1: false; finding 2: false; "60ac048": false
```

**Outcome: pass.** The replay holds the base's 1066 commits and the claim commit, not the fix and not the record of the finding; it has no remote and no tag; `review-package ST-LN-14 --base <build start>` exits 0 and builds the package at today's rules; `leakCheck` finds neither finding text in the tree or in any reachable commit, while the positive control shows it does find a text the cut holds. (A first run of the check took the first `Must 1 [patch]:` line of the record, a finding of an earlier round that the cut does hold, and rightly reported it; the findings above are selected by their `fixed in 60ac048` suffix.)

Facts the later plans use:

- A history replay with `setup: true` is ready in 14 s on a warm npm cache (about 1066 commits, one `npm ci`).
- `review-package --base` accepts only the plan's baseline for the final review, so a reviewer sample at a cut before the build (its plan's baseline is an ancestor of the cut) takes that baseline, not an arbitrary commit.
- The cut at the parent of the recording commit is wrong for a finding recorded after its fix (123 of 137 reviewer candidates, plan 03); `--candidates` already cuts those at the fix's parent, so the spike used the same rule.

## Controls

Every r3 replay is made by `prepareReplay` (`scripts/r3-replay.mjs`) under these controls. Both spikes above passed with them, so no paid run is held back by them.

- **Two modes, by what the agent can do.** A snapshot replay (one root commit made from the base tree plus the sample's `apply` files (each as it is at its commit `from`), minus its `remove` list, then the claim commit) for the parts whose agent has no `Bash`: critic (approach and plan), scout and judge. A history replay (the base's ancestry only, then one `bench r3 apply` commit for the sample's `apply` files and `remove` list, then the claim commit) for the parts whose agent has `git`: reviewer, final reviewer, verifier, planner and executor. A history sample is cut where `leakCheck` finds no known text.
- **The cut.** Each sample's base is a commit whose ancestry holds no answer: the parent of the commit that first recorded the finding, except when the fix is already an ancestor of that parent, then the parent of the fix (plan 03, `cut: fix`; the leak spike above is such a sample). A history replay holds nothing after its base: no later commit, no tag, no fix commit.
- **The claim commit at the running CLI's version.** The newest commit is `claim: <id>`; `accord/config.yml` pins the version of the CLI that prepared the replay (`claim.version`, or what `node <cli> --version` prints), and the ticket's frontmatter holds `ruleset: "<version>"`. It is what `claimPinBefore` reads first, so the ticket answers by that version's rules: on ST-LN-73's round-1 plan `accord round ST-LN-73 --plan` prints `Round: 1 of 1`. It is also what lets the CLI run at all, since a config that pins another version is refused with exit 2 (see Replay pin).
- **No remote.** `prepareReplay` fetches by path and never adds a remote, so `git remote` prints nothing and a push has nowhere to go. A tag is not fetched. The real repository keeps its refs, its config and no `refs/bench-r3/` ref (a test compares `git for-each-ref` before and after, and `git -C C:/Work/accord for-each-ref refs/bench-r3/` printed nothing after each spike).
- **Which fetch form worked.** The first form: `git fetch --no-tags --upload-pack "git -c uploadpack.allowAnySHA1InWant=true upload-pack" <main> <base>`, in the spike replays and in every fixture test on Windows with git 2.56. The fallback (a temporary ref `refs/bench-r3/fetch-<n>` in the real repository, deleted in the same call) was coded and never used.
- **Two checks against a leak.** `leakCheck(dir, texts)` at preparation (plan 06 runs it on every replay with the first 60 characters of each known text; a replay it flags is not dispatched), and `contaminated` over each counted run (plan 02: a read, edit or search of an absolute path outside the replay, a command that names a path outside it, or a command that names a later commit of the sample's ticket). The first proves the files and history hold no answer; the second catches an arm that went looking anyway, for example at `C:/Work/accord` itself.
- **Marker and removal.** A replay holds `.git/accord-bench-r3` naming its own folder; `removeReplay` deletes only a folder whose marker names it, so a plain folder, the real repository or a copied marker is refused and left as it is. Both spike replays were removed with it.
- **A failure leaves nothing.** A failing fetch, setup or sync removes the folder that call made; an existing `dir` and an unsafe `remove` or `apply` path are refused before anything is made.
- **A2: `accord gate plan` with no `plan-review.md`.** In the replay of ST-LN-73 (record removed) `gate plan` printed 19 errors and 4 warnings, every one about the ticket or the plan itself (size line, task format, baseline commit, decisions uncited); none names `plan-review.md` or a plan-round rule. A missing plan record does not make `gate plan` refuse, so plan 09's build mode needs no stub record for it. Two things it must do instead: use a history replay where `gate plan` is the planner's check (a snapshot has no history, so `gate.plan-baseline-unknown` always fires there), and take an old plan's format errors as the rules answering, not as the arm's.
- **Setup and sync.** `setup: true` runs the replay's own `setup:` commands (this repository's: `npm ci`, `npm run build`, `npm rebuild`), 14 s on a warm cache for a 1066-commit base; `sync: true` runs `node <cli> skills sync` in the replay so its `.claude/` holds today's files.
