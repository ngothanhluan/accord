# Round r3 benchmark

Suggestions only: this report changes no agent definition. Each part is one agent (the critic in two modes) measured on samples taken from this repository's merged tickets, replayed at the commit before the answer existed. The agents measured are those of accord 0.25.1. Cost per run is weighted tokens (fresh input 1, cache read 0.1, cache write 1.25, output 5) times the model's price factor from 2026-12-02. Minutes are wall-clock (first to last timestamp of the run) and active (idle gaps left out). A proposed arm is the fastest arm whose quality is not worse than the default, the cheaper one between equals (D-06); this report only proposes, and each proposal is one question to the owner.

## Corrections

Written on 2026-12-29 about this report as it was published on 2026-12-04. It has two limits.

- The builds without the plan critic also had rulings removed that cite the approach critic: ST-LN-20 lost two and BUG-LN-4 lost one, all written before the plan critique. So the sentence under "Leaving the plan critic out" that the approach critic was not left out is not true for those two builds.
- At least seven counted replies were not parsed: their findings used a colon or a task note, so those runs count as having found nothing. A later measurement found exactly eight, each of which lost all its findings and none only a part: `reviewer-201-sonnet-low-1`, and one run each of `critic-plan-603`, `critic-plan-606`, `critic-plan-607`, `critic-approach-502`, `critic-approach-504`, `critic-approach-505` and `critic-approach-506`.

The figures of this report were not computed again. The owner chose sonnet medium for the reviewer, so the reviewer default that shipped is not affected by those runs.

## Replay controls

Every replay was made by `prepareReplay` under these controls (from docs/benchmark/round-r3-replay.md):

Every r3 replay is made by `prepareReplay` (`scripts/r3-replay.mjs`) under these controls. Both spikes above passed with them, so no paid run is held back by them.

- **Two modes, by what the agent can do.** A snapshot replay (one root commit made from the base tree plus the sample's `apply` files (each as it is at its commit `from`), minus its `remove` list, then the claim commit) for the parts whose agent has no `Bash`: critic (approach and plan), scout and judge. A history replay (the base's ancestry only, then one `bench r3 apply` commit for the sample's `apply` files and `remove` list, then the claim commit) for the parts whose agent has `git`: reviewer, final reviewer, verifier, planner and executor. A history sample is cut where `leakCheck` finds no known text.
- **The cut.** Each sample's base is a commit whose ancestry holds no answer: the parent of the commit that first recorded the finding, except when the fix is already an ancestor of that parent, then the parent of the fix (plan 03, `cut: fix`; the leak spike above is such a sample). A history replay holds nothing after its base: no later commit, no tag, no fix commit.
- **The claim commit at the running CLI's version.** The newest commit is `claim: <id>`; `accord/config.yml` pins the version of the CLI that prepared the replay (`claim.version`, or what `node <cli> --version` prints), and the ticket's frontmatter holds `ruleset: "<version>"`. It is what `claimPinBefore` reads first, so the ticket answers by that version's rules: on ST-LN-73's round-1 plan `accord round ST-LN-73 --plan` prints `Round: 1 of 1`. It is also what lets the CLI run at all, since a config that pins another version is refused with exit 2 (see Replay pin).
- **No remote.** `prepareReplay` fetches by path and never adds a remote, so `git remote` prints nothing and a push has nowhere to go. A tag is not fetched. The real repository keeps its refs, its config and no `refs/bench-r3/` ref (a test compares `git for-each-ref` before and after, and `git -C <repo> for-each-ref refs/bench-r3/` printed nothing after each spike).
- **Which fetch form worked.** The first form: `git fetch --no-tags --upload-pack "git -c uploadpack.allowAnySHA1InWant=true upload-pack" <main> <base>`, in the spike replays and in every fixture test on Windows with git 2.56. The fallback (a temporary ref `refs/bench-r3/fetch-<n>` in the real repository, deleted in the same call) was coded and never used.
- **Two checks against a leak.** `leakCheck(dir, texts)` at preparation (plan 06 runs it on every replay with the first 60 characters of each known text; a replay it flags is not dispatched), and `contaminated` over each counted run (plan 02: a read, edit or search of an absolute path outside the replay, a command that names a path outside it, or a command that names a later commit of the sample's ticket). The first proves the files and history hold no answer; the second catches an arm that went looking anyway, for example at `<repo>` itself.
- **Marker and removal.** A replay holds `.git/accord-bench-r3` naming its own folder; `removeReplay` deletes only a folder whose marker names it, so a plain folder, the real repository or a copied marker is refused and left as it is. Both spike replays were removed with it.
- **A failure leaves nothing.** A failing fetch, setup or sync removes the folder that call made; an existing `dir` and an unsafe `remove` or `apply` path are refused before anything is made.
- **A2: `accord gate plan` with no `plan-review.md`.** In the replay of ST-LN-73 (record removed) `gate plan` printed 19 errors and 4 warnings, every one about the ticket or the plan itself (size line, task format, baseline commit, decisions uncited); none names `plan-review.md` or a plan-round rule. A missing plan record does not make `gate plan` refuse, so plan 09's build mode needs no stub record for it. Two things it must do instead: use a history replay where `gate plan` is the planner's check (a snapshot has no history, so `gate.plan-baseline-unknown` always fires there), and take an old plan's format errors as the rules answering, not as the arm's.
- **Setup and sync.** `setup: true` runs the replay's own `setup:` commands (this repository's: `npm ci`, `npm run build`, `npm rebuild`), 14 s on a warm cache for a 1066-commit base; `sync: true` runs `node <cli> skills sync` in the replay so its `.claude/` holds today's files.

## Signals (D-12, D-13)

Every sample is tagged, with no model call, from the records of its ticket (D-12): a `sensitive:` path among the ticket's files, the scout's count of code areas and the large threshold, an epic, and the `risk:<kind>` marks of its plan. The table was computed at commit 98d2471dbf9b3126647e36b14f9b902f48e3d48c; a signal that fires is a reason a rule of the recorded direction would keep a critic.

| ticket | signals that fire | code areas | round-1 Musts | plan critic found a Must | small |
| --- | --- | ---: | ---: | --- | --- |
| BUG-LN-11 | sensitive (data-deletion, interface); large; risk:complex-branching; risk:regression | 15 | 1 | yes | yes |
| BUG-LN-13 | sensitive (interface); large; risk:complex-branching; risk:regression | 11 | 0 | no | no |
| BUG-LN-14 | sensitive (data-deletion); risk:complex-branching; risk:data-loss; risk:parsing | 3 | 0 | no | yes |
| BUG-LN-2 | large; risk:complex-branching; risk:parsing; risk:regression | 11 | 0 | no | no |
| BUG-LN-24 | none | 1 | 0 | no | no |
| BUG-LN-25 | large; risk:parsing; risk:security | 4 | 0 | no | yes |
| BUG-LN-27 | sensitive (interface); risk:complex-branching | 3 | 0 | no | yes |
| BUG-LN-3 | risk:parsing | 2 | 0 | no | yes |
| BUG-LN-4 | large; risk:data-loss; risk:regression | 5 | 1 | yes | yes |
| BUG-LN-8 | risk:complex-branching | 3 | 0 | no | yes |
| ST-LN-13 | sensitive (data-deletion, interface); large; risk:complex-branching; risk:data-loss; risk:parsing | 21 | 0 | no | no |
| ST-LN-14 | risk:complex-branching; risk:data-loss; risk:parsing | 2 | 3 | yes | no |
| ST-LN-17 | sensitive (interface); large; risk:calculation; risk:complex-branching; risk:parsing; risk:regression; risk:security | 15 | 2 | yes | no |
| ST-LN-18 | large; risk:complex-branching | 4 | 0 | no | yes |
| ST-LN-19 | large; risk:complex-branching; risk:data-loss; risk:parsing; risk:security | 13 | 0 | no | no |
| ST-LN-20 | risk:complex-branching; risk:data-loss | 2 | 1 | yes | yes |
| ST-LN-21 | none | 3 | 0 | no | yes |
| ST-LN-25 | large; risk:complex-branching; risk:data-loss; risk:parsing; risk:regression; risk:security | 12 | 1 | yes | no |
| ST-LN-26 | large; risk:complex-branching; risk:regression | 21 | 4 | yes | no |
| ST-LN-27 | large; risk:complex-branching; risk:concurrency; risk:data-loss; risk:parsing; risk:security | 7 | 1 | yes | no |
| ST-LN-30 | large; risk:complex-branching; risk:concurrency; risk:data-loss; risk:regression | 11 | 0 | no | no |
| ST-LN-31 | large; risk:complex-branching; risk:regression; risk:security | 28 | 1 | yes | no |
| ST-LN-34 | large; risk:complex-branching; risk:data-loss; risk:parsing | 11 | 1 | yes | no |
| ST-LN-44 | risk:complex-branching; risk:concurrency; risk:data-loss; risk:parsing; risk:regression; risk:security | 1 | 5 | yes | no |
| ST-LN-48 | large; risk:parsing; risk:security | 24 | 0 | no | no |
| ST-LN-5 | large | 11 | 0 | no | no |
| ST-LN-55 | sensitive (data-deletion, interface); large; risk:complex-branching; risk:concurrency; risk:data-loss; risk:parsing; risk:regression | 10 | 1 | yes | no |
| ST-LN-57 | sensitive (interface); large; risk:complex-branching; risk:parsing; risk:regression | 16 | 1 | yes | no |
| ST-LN-58 | large; risk:data-loss; risk:parsing; risk:security | 15 | 0 | no | yes |
| ST-LN-6 | large; risk:complex-branching; risk:concurrency; risk:regression; risk:security | 9 | 0 | no | no |
| ST-LN-62 | large; risk:complex-branching; risk:parsing | 24 | 2 | yes | no |
| ST-LN-63 | sensitive (data-deletion, interface); large; risk:complex-branching; risk:data-loss; risk:parsing; risk:security | 4 | 1 | yes | no |
| ST-LN-64 | large; risk:parsing | 6 | 0 | no | yes |
| ST-LN-7 | large; risk:complex-branching; risk:concurrency; risk:data-loss; risk:parsing; risk:regression; risk:security | 11 | 3 | yes | no |
| ST-LN-73 | risk:parsing; risk:regression | 1 | 2 | yes | yes |
| ST-LN-79 | risk:complex-branching; risk:parsing; risk:security | 2 | 1 | yes | no |
| ST-LN-8 | large; risk:parsing; risk:security | 19 | 0 | no | no |
| ST-LN-80 | sensitive (interface); large; risk:complex-branching; risk:data-loss; risk:security | 18 | 1 | yes | no |
| ST-LN-81 | sensitive (interface); large; risk:complex-branching; risk:parsing | 21 | 1 | yes | no |

39 tickets, 44 Musts (34 in round 1), 13 small, 37 with a signal firing, 30 with a signal firing other than a risk mark.

Signals that cannot be computed from the records:

- open questions at intent: no record keeps the open questions of an intent in a countable form, so no row carries it
- epic: no ticket records an epic (no `type: epic` and no `parent:` in the ticket file at HEAD), so the epic signal has no data here and is false on every row

Computed through a proxy:

- scout count of code areas and large: the files of the ticket's merged diff (its `t/<id>` merges, added, modified or deleted, renames off) minus test files, the generated paths of the base config and the ticket's own record files, since scout.md exists for few tickets; paths accord skills sync renders are not removed
- sensitive path: the same merged diff against the `sensitive:` list of accord/config.yml at the ticket's merge base, not today's list
- generated paths: the `generated:` list of accord/config.yml at the ticket's merge base
- risk marks: the `risk:<kind>` marks on the verify: lines of plan.md at the round-1 plan commit (the first commit whose subject is `plan: <id> round 1`)

## scout

Agent accord-scout, route scout; 8 samples planned, 29 counted runs.

| model | effort | samples counted | quality against the default | median wall-clock min | median active min | mean weighted cost | known defects found | false Musts |
| --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| haiku | low | 8 | default | 0.5 | 0.5 | 85235 | - | - |
| haiku | high | 8 | holds | 1.7 | 1.7 | 287764 | - | - |
| sonnet | medium | 8 | does not hold | 0.4 | 0.4 | 1619782 | - | - |
| opus | medium | 5 | does not hold | 0.6 | 0.6 | 5154339 | - | - |

Where an arm does not hold, or has too few samples:

- sonnet medium: sample 1: accord scout check fails where the default passes
- sonnet medium: sample 1: check is 0 against the default's 1
- sonnet medium: sample 2: accord scout check fails where the default passes
- sonnet medium: sample 2: check is 0 against the default's 1
- sonnet medium: sample 3: falseClaims is 1 against the default's 0
- sonnet medium: sample 6: accord scout check fails where the default passes
- sonnet medium: sample 6: check is 0 against the default's 1
- sonnet medium: sample 6: falseClaims is 1 against the default's 0
- sonnet medium: sample 7: falseClaims is 1 against the default's 0
- opus medium: sample 1: accord scout check fails where the default passes
- opus medium: sample 1: check is 0 against the default's 1
- opus medium: sample 1: falseClaims is 1 against the default's 0
- opus medium: sample 3: falseClaims is 1 against the default's 0

The default stays: haiku low (0.5 min) is the fastest arm whose quality holds.

The arms follow the rungs of Phase 9: haiku low, then haiku high, then sonnet medium, then opus medium; the last runs only where the one before it failed (09-CONTEXT D-01, 10.1 D-20).

### Split by whether a signal fires (D-12)

| group | model | effort | samples counted | quality against the default | median wall-clock min | mean weighted cost | known defects found | false Musts |
| --- | --- | --- | ---: | --- | ---: | ---: | ---: | ---: |
| a signal fires | haiku | low | 7 | default | 0.5 | 83940 | - | - |
| a signal fires | haiku | high | 7 | holds | 1.8 | 302341 | - | - |
| a signal fires | sonnet | medium | 7 | does not hold | 0.4 | 1658722 | - | - |
| none fires | haiku | low | 1 | default | 0.5 | 94297 | - | - |
| none fires | haiku | high | 1 | too few (1 common) | 1.4 | 185721 | - | - |
| none fires | sonnet | medium | 1 | too few (1 common) | 0.3 | 1347205 | - | - |

### Arms that did not hold quality: the check or a judge (D-14)

The deterministic check is accord scout check.

| sample | arm | why it does not hold | result |
| --- | --- | --- | --- |
| 1 | sonnet medium | accord scout check fails where the default passes; check is 0 against the default's 1 | check caught: yes, default held: yes |
| 2 | sonnet medium | accord scout check fails where the default passes; check is 0 against the default's 1 | check caught: yes, default held: yes |
| 3 | sonnet medium | falseClaims is 1 against the default's 0 | check caught: yes, default held: no |
| 6 | sonnet medium | accord scout check fails where the default passes; check is 0 against the default's 1; falseClaims is 1 against the default's 0 | check caught: yes, default held: yes |
| 7 | sonnet medium | falseClaims is 1 against the default's 0 | check caught: yes, default held: no |

### Start at the lower arm, step up on a failed check (D-14)

Minutes are wall-clock, summed over the samples both arms counted; the step-up arm runs only on a sample where the start arm failed its check.

| start at | step up to | samples | stepped up | ladder minutes | start arm alone | step-up arm alone | quality lost, no failed check |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| haiku low | haiku high | 8 | 2 | 6.7 | 4.0 | 15.1 | 0 |
| haiku high | sonnet medium | 8 | 0 | 15.1 | 15.1 | 3.3 | 0 |
| sonnet medium | opus medium | 8 | 5 | 7.0 | 3.3 | 3.8 | 0 |

### opus medium beside sonnet medium (D-20)

| sample | arm | scout check | contradicted Absent rows | wiring recall | wall-clock min | weighted cost |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 1 | sonnet medium | 0 | 0 | 1 | 0.3 | 1347205 |
| 1 | opus medium | 0 | 1 | 1 | 0.6 | 4370188 |
| 2 | sonnet medium | 0 | 0 | 1 | 0.3 | 1286586 |
| 2 | opus medium | 1 | 0 | 1 | 0.6 | 3899096 |
| 3 | sonnet medium | 0 | 1 | 1 | 0.4 | 1464425 |
| 3 | opus medium | 0 | 1 | 1 | 0.5 | 3026642 |
| 6 | sonnet medium | 0 | 1 | 0.42857142857142855 | 0.5 | 1960265 |
| 6 | opus medium | 1 | 0 | 0.39285714285714285 | 1.3 | 10082300 |
| 7 | sonnet medium | 0 | 1 | 0.7647058823529411 | 0.5 | 2018546 |
| 7 | opus medium | 1 | 0 | 0.8235294117647058 | 0.8 | 4393470 |


## verifier

Agent accord-verifier, route verifier; 1 sample planned, 3 counted runs.

This part has 1 sample where 8 were wanted: only one Must of any review.md cites an @ac-<n> (plan 03: --candidates --part verifier prints 1), so git holds one verifier sample, not 2 to 4; none is invented (D-17, D-22).

| model | effort | samples counted | quality against the default | median wall-clock min | median active min | mean weighted cost | known defects found | false Musts |
| --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| sonnet | medium | 1 | default | 1.5 | 1.5 | 2379104 | 0 of 1 | 0 |
| sonnet | low | 1 | too few (1 common) | 0.7 | 0.7 | 1974129 | 0 of 1 | 0 |
| haiku | medium | 1 | too few (1 common) | 4.7 | 4.7 | 462415 | 0 of 1 | 0 |

Where an arm does not hold, or has too few samples:

- sonnet low: only 1 common samples (101), at least 4 needed
- haiku medium: only 1 common samples (101), at least 4 needed

The default stays: no other arm has at least 4 samples in common with it (sonnet low: 1; haiku medium: 1), so none can be shown to hold quality.

### The 1 sample of this part

| sample | ticket | criterion | arm | known defects found | wall-clock min |
| ---: | --- | --- | --- | ---: | ---: |
| 101 | ST-LN-26 | ac-3 | haiku medium | 0 of 1 | 4.7 |
| 101 | ST-LN-26 | ac-3 | sonnet low | 0 of 1 | 0.7 |
| 101 | ST-LN-26 | ac-3 | sonnet medium | 0 of 1 | 1.5 |

### Split by whether a signal fires (D-12)

| group | model | effort | samples counted | quality against the default | median wall-clock min | mean weighted cost | known defects found | false Musts |
| --- | --- | --- | ---: | --- | ---: | ---: | ---: | ---: |
| a signal fires | sonnet | medium | 1 | default | 1.5 | 2379104 | 0 of 1 | 0 |
| a signal fires | sonnet | low | 1 | too few (1 common) | 0.7 | 1974129 | 0 of 1 | 0 |
| a signal fires | haiku | medium | 1 | too few (1 common) | 4.7 | 462415 | 0 of 1 | 0 |


## reviewer

Agent accord-reviewer, route reviewer; 7 samples planned, 28 counted runs.

| model | effort | samples counted | quality against the default | median wall-clock min | median active min | mean weighted cost | known defects found | false Musts |
| --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| sonnet | high | 7 | default | 1.4 | 1.4 | 5669568 | 1 of 7 | 0 |
| sonnet | medium | 7 | holds | 0.7 | 0.7 | 2642205 | 1 of 7 | 0 |
| haiku | high | 7 | does not hold | 5.5 | 5.5 | 762539 | 2 of 7 | 1 |
| sonnet | low | 7 | holds | 0.4 | 0.4 | 2257727 | 1 of 7 | 0 |

Where an arm does not hold, or has too few samples:

- haiku high: sample 208: raises 1 false Musts against the default's 0

Proposed: sonnet low. sonnet low (0.4 min) is faster than the default sonnet high (1.4 min) and its quality holds.

### Split by whether a signal fires (D-12)

| group | model | effort | samples counted | quality against the default | median wall-clock min | mean weighted cost | known defects found | false Musts |
| --- | --- | --- | ---: | --- | ---: | ---: | ---: | ---: |
| a signal fires | sonnet | high | 7 | default | 1.4 | 5669568 | 1 of 7 | 0 |
| a signal fires | sonnet | medium | 7 | holds | 0.7 | 2642205 | 1 of 7 | 0 |
| a signal fires | haiku | high | 7 | does not hold | 5.5 | 762539 | 2 of 7 | 1 |
| a signal fires | sonnet | low | 7 | holds | 0.4 | 2257727 | 1 of 7 | 0 |

### Split by the size of the ticket (D-18)

| group | model | effort | samples counted | quality against the default | median wall-clock min | mean weighted cost | known defects found | false Musts |
| --- | --- | --- | ---: | --- | ---: | ---: | ---: | ---: |
| large | sonnet | high | 7 | default | 1.4 | 5669568 | 1 of 7 | 0 |
| large | sonnet | medium | 7 | holds | 0.7 | 2642205 | 1 of 7 | 0 |
| large | haiku | high | 7 | does not hold | 5.5 | 762539 | 2 of 7 | 1 |
| large | sonnet | low | 7 | holds | 0.4 | 2257727 | 1 of 7 | 0 |

### Split by whether the ticket touches a sensitive path (D-18)

| group | model | effort | samples counted | quality against the default | median wall-clock min | mean weighted cost | known defects found | false Musts |
| --- | --- | --- | ---: | --- | ---: | ---: | ---: | ---: |
| sensitive | sonnet | high | 2 | default | 0.8 | 2029209 | 0 of 2 | 0 |
| sensitive | sonnet | medium | 2 | too few (2 common) | 0.5 | 2078608 | 0 of 2 | 0 |
| sensitive | haiku | high | 2 | too few (2 common) | 4.6 | 556178 | 1 of 2 | 0 |
| sensitive | sonnet | low | 2 | too few (2 common) | 0.3 | 1576953 | 0 of 2 | 0 |
| not sensitive | sonnet | high | 5 | default | 2.5 | 7125712 | 1 of 5 | 0 |
| not sensitive | sonnet | medium | 5 | holds | 0.8 | 2867644 | 1 of 5 | 0 |
| not sensitive | haiku | high | 5 | does not hold | 5.5 | 845083 | 1 of 5 | 1 |
| not sensitive | sonnet | low | 5 | holds | 0.4 | 2530037 | 1 of 5 | 0 |

### Findings with no `rests on:` line (D-16)

- sonnet high: Musts with no rests on: 0 of 0, Shoulds with no rests on: 0 of 10
- sonnet medium: Musts with no rests on: 0 of 0, Shoulds with no rests on: 0 of 7
- haiku high: Musts with no rests on: 0 of 1, Shoulds with no rests on: 4 of 19
- sonnet low: Musts with no rests on: 0 of 0, Shoulds with no rests on: 0 of 7

Known defects found with no `rests on:` line (a real defect the rule of Phase 10 D-10 would have deferred):

None.

### Split by lens (D-18)

A lens is read `by record` when the review record names it and `by text` when it was assigned from the finding's text (D-18 Ruling). The lowest arm that holds quality is named only where the lens has at least 4 samples in common.

| lens | samples | by record | by text | lowest arm that holds quality |
| --- | ---: | ---: | ---: | --- |
| intent | 2 | 0 | 2 | too few samples (2, at least 4 needed) |
| quality | 1 | 0 | 1 | too few samples (1, at least 4 needed) |
| security | 1 | 1 | 0 | too few samples (1, at least 4 needed) |
| integration | 1 | 0 | 1 | too few samples (1, at least 4 needed) |
| both | 2 | 1 | 1 | too few samples (2, at least 4 needed) |

### Lens both against lens intent (V2-03)

The same intent samples, the default arm once under its own lens (intent) and once under lens both:

| sample | known defects | found under intent | found under both |
| --- | ---: | ---: | ---: |
| 201 | 1 | 0 | 0 |
| 202 | 1 | 0 | 0 |

The question stays open: 2 samples, 0 found under intent and 0 found under both; too few to show a difference.

The `ui` lens and the team lenses were not measured: this repository holds no review record under them, and measuring them needs a repository with UI work. No made-up UI defect was seeded (D-22).
The `edge` lens was not measured: no edge sample is in the list.


## final-reviewer

Agent accord-final-reviewer, route reviewer.final; 8 samples planned, 24 counted runs.

| model | effort | samples counted | quality against the default | median wall-clock min | median active min | mean weighted cost | known defects found | false Musts |
| --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| opus | high | 8 | default | 6.0 | 6.0 | 19526672 | 3 of 8 | 0 |
| opus | medium | 8 | holds | 2.3 | 2.3 | 12405317 | 4 of 8 | 0 |
| sonnet | high | 8 | does not hold | 5.0 | 5.0 | 6689662 | 2 of 8 | 0 |

Where an arm does not hold, or has too few samples:

- sonnet high: sample 304: misses ST-LN-48:review.md:19, which the default finds

Proposed: opus medium. opus medium (2.3 min) is faster than the default opus high (6 min) and its quality holds.

### Split by whether a signal fires (D-12)

| group | model | effort | samples counted | quality against the default | median wall-clock min | mean weighted cost | known defects found | false Musts |
| --- | --- | --- | ---: | --- | ---: | ---: | ---: | ---: |
| a signal fires | opus | high | 8 | default | 6.0 | 19526672 | 3 of 8 | 0 |
| a signal fires | opus | medium | 8 | holds | 2.3 | 12405317 | 4 of 8 | 0 |
| a signal fires | sonnet | high | 8 | does not hold | 5.0 | 6689662 | 2 of 8 | 0 |

### Findings with no `rests on:` line (D-16)

- opus high: Musts with no rests on: 0 of 0, Shoulds with no rests on: 2 of 14
- opus medium: Musts with no rests on: 0 of 0, Shoulds with no rests on: 2 of 12
- sonnet high: Musts with no rests on: 0 of 0, Shoulds with no rests on: 0 of 9

Known defects found with no `rests on:` line (a real defect the rule of Phase 10 D-10 would have deferred):

None.


## judge

Agent accord-judge, route judge; 8 samples planned, 60 counted runs.

| model | effort | samples counted | quality against the default | median wall-clock min | median active min | mean weighted cost | known defects found | false Musts |
| --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| sonnet | high | 15 | default | 0.4 | 0.4 | 1499806 | - | - |
| sonnet | medium | 15 | holds | 0.3 | 0.3 | 788763 | - | - |
| sonnet | low | 15 | holds | 0.2 | 0.2 | 692955 | - | - |
| haiku | high | 15 | holds | 0.5 | 0.5 | 78608 | - | - |

Proposed: sonnet low. sonnet low (0.2 min) is faster than the default sonnet high (0.4 min) and its quality holds.

### Split by whether a signal fires (D-12)

| group | model | effort | samples counted | quality against the default | median wall-clock min | mean weighted cost | known defects found | false Musts |
| --- | --- | --- | ---: | --- | ---: | ---: | ---: | ---: |
| a signal fires | sonnet | high | 8 | default | 0.3 | 1367007 | - | - |
| a signal fires | sonnet | medium | 8 | holds | 0.3 | 794536 | - | - |
| a signal fires | sonnet | low | 8 | holds | 0.2 | 700572 | - | - |
| a signal fires | haiku | high | 8 | holds | 0.5 | 75364 | - | - |
| signals not computable | sonnet | high | 7 | default | 0.4 | 1651577 | - | - |
| signals not computable | sonnet | medium | 7 | too few (0 common) | 0.3 | 782166 | - | - |
| signals not computable | sonnet | low | 7 | too few (0 common) | 0.3 | 684251 | - | - |
| signals not computable | haiku | high | 7 | too few (0 common) | 0.5 | 82315 | - | - |

### Split by the size of the ticket (D-18)

| group | model | effort | samples counted | quality against the default | median wall-clock min | mean weighted cost | known defects found | false Musts |
| --- | --- | --- | ---: | --- | ---: | ---: | ---: | ---: |
| small | sonnet | high | 2 | default | 0.3 | 1190938 | - | - |
| small | sonnet | medium | 2 | too few (2 common) | 0.2 | 686436 | - | - |
| small | sonnet | low | 2 | too few (2 common) | 0.2 | 546363 | - | - |
| small | haiku | high | 2 | too few (2 common) | 0.5 | 76134 | - | - |
| large | sonnet | high | 6 | default | 0.4 | 1425697 | - | - |
| large | sonnet | medium | 6 | holds | 0.3 | 830570 | - | - |
| large | sonnet | low | 6 | holds | 0.2 | 751975 | - | - |
| large | haiku | high | 6 | holds | 0.4 | 75107 | - | - |
| size not computable | sonnet | high | 7 | default | 0.4 | 1651577 | - | - |
| size not computable | sonnet | medium | 7 | too few (0 common) | 0.3 | 782166 | - | - |
| size not computable | sonnet | low | 7 | too few (0 common) | 0.3 | 684251 | - | - |
| size not computable | haiku | high | 7 | too few (0 common) | 0.5 | 82315 | - | - |

### Split by whether the ticket touches a sensitive path (D-18)

| group | model | effort | samples counted | quality against the default | median wall-clock min | mean weighted cost | known defects found | false Musts |
| --- | --- | --- | ---: | --- | ---: | ---: | ---: | ---: |
| sensitive | sonnet | high | 1 | default | 0.5 | 1819738 | - | - |
| sensitive | sonnet | medium | 1 | too few (1 common) | 0.4 | 1202167 | - | - |
| sensitive | sonnet | low | 1 | too few (1 common) | 0.3 | 1063251 | - | - |
| sensitive | haiku | high | 1 | too few (1 common) | 0.6 | 99632 | - | - |
| not sensitive | sonnet | high | 7 | default | 0.3 | 1302331 | - | - |
| not sensitive | sonnet | medium | 7 | holds | 0.2 | 736303 | - | - |
| not sensitive | sonnet | low | 7 | holds | 0.2 | 648761 | - | - |
| not sensitive | haiku | high | 7 | holds | 0.4 | 71897 | - | - |
| sensitivity not computable | sonnet | high | 7 | default | 0.4 | 1651577 | - | - |
| sensitivity not computable | sonnet | medium | 7 | too few (0 common) | 0.3 | 782166 | - | - |
| sensitivity not computable | sonnet | low | 7 | too few (0 common) | 0.3 | 684251 | - | - |
| sensitivity not computable | haiku | high | 7 | too few (0 common) | 0.5 | 82315 | - | - |

### The judge: real findings dropped, false findings dropped (D-17)

| model | effort | real findings answered does not hold (the cost) | false findings answered does not hold (the benefit) | unclear answers | median wall-clock min per finding | mean weighted cost per finding | findings answered |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| sonnet | high | 0 | 3 | 9 | 0.4 | 1499806 | 15 |
| sonnet | medium | 0 | 2 | 8 | 0.3 | 788763 | 15 |
| sonnet | low | 0 | 1 | 7 | 0.2 | 692955 | 15 |
| haiku | high | 0 | 0 | 14 | 0.5 | 78608 | 15 |

The judge's benefit is measured on 7 false findings: the false-finding column counts the ones each arm answered does not hold.

Split by the kind of the item as the default arm named it (D-17 Ruling): a kind is a label the default arm's answer carries, not a difficulty a model guesses.

| kind | arm | findings | real findings answered does not hold | false findings answered does not hold | unclear answers |
| --- | --- | ---: | ---: | ---: | ---: |
| bug | sonnet high | 5 | 0 | 0 | 5 |
| bug | sonnet medium | 5 | 0 | 0 | 4 |
| bug | sonnet low | 5 | 0 | 0 | 2 |
| bug | haiku high | 5 | 0 | 0 | 5 |
| code | sonnet high | 7 | 0 | 3 | 1 |
| code | sonnet medium | 7 | 0 | 1 | 2 |
| code | sonnet low | 7 | 0 | 1 | 2 |
| code | haiku high | 7 | 0 | 0 | 7 |
| scope | sonnet high | 3 | 0 | 0 | 3 |
| scope | sonnet medium | 3 | 0 | 1 | 2 |
| scope | sonnet low | 3 | 0 | 0 | 3 |
| scope | haiku high | 3 | 0 | 0 | 2 |

The review loop's minutes with and without the judge, as arithmetic and not a replay (D-17 Ruling): these are commit-time differences, not agent minutes, taken from git: the fix commit's time minus the time of the commit that recorded the finding. A false finding is given the median fix time of the real ones, as no record holds one; so is a real finding whose fix commit is not later than the commit that recorded it (the record was written after the fix), which has no fix time of its own.

| model | effort | findings | dropped | minutes without the judge | minutes with the judge | difference |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| sonnet | high | 15 | 3 | 771.1 | 750.6 | 20.6 |
| sonnet | medium | 15 | 2 | 771.1 | 757.7 | 13.5 |
| sonnet | low | 15 | 1 | 771.1 | 766.0 | 5.1 |
| haiku | high | 15 | 0 | 771.1 | 778.7 | -7.5 |


## critic-approach

Agent accord-critic, approach mode, route critic; 8 samples planned, 24 counted runs.

| model | effort | samples counted | quality against the default | median wall-clock min | median active min | mean weighted cost | known defects found | false Musts |
| --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| opus | high | 8 | default | 3.0 | 3.0 | 9357907 | 3 of 14 | 0 |
| opus | medium | 8 | does not hold | 1.7 | 1.7 | 6401633 | 3 of 14 | 0 |
| sonnet | high | 8 | does not hold | 1.8 | 1.8 | 3969291 | 1 of 14 | 0 |

Where an arm does not hold, or has too few samples:

- opus medium: sample 506: misses ST-LN-31:plan-review.md:5, which the default finds
- sonnet high: sample 501: misses ST-LN-46:approach-review.md@79b30ac0:4, which the default finds
- sonnet high: sample 506: misses ST-LN-31:plan-review.md:5, which the default finds
- sonnet high: sample 508: misses ST-LN-20:plan-review.md:4, which the default finds

The default stays: opus high (3 min) is the fastest arm whose quality holds.

### Split by whether a signal fires (D-12)

| group | model | effort | samples counted | quality against the default | median wall-clock min | mean weighted cost | known defects found | false Musts |
| --- | --- | --- | ---: | --- | ---: | ---: | ---: | ---: |
| a signal fires | opus | high | 7 | default | 3.3 | 9489770 | 2 of 10 | 0 |
| a signal fires | opus | medium | 7 | does not hold | 1.8 | 6751963 | 1 of 10 | 0 |
| a signal fires | sonnet | high | 7 | does not hold | 1.9 | 3987466 | 0 of 10 | 0 |
| signals not computable | opus | high | 1 | default | 2.1 | 8434868 | 1 of 4 | 0 |
| signals not computable | opus | medium | 1 | too few (1 common) | 1.1 | 3949324 | 2 of 4 | 0 |
| signals not computable | sonnet | high | 1 | too few (1 common) | 1.7 | 3842064 | 1 of 4 | 0 |

### Findings with no `rests on:` line (D-16)

- opus high: Musts with no rests on: 0 of 5, Shoulds with no rests on: 0 of 17
- opus medium: Musts with no rests on: 0 of 6, Shoulds with no rests on: 0 of 16
- sonnet high: Musts with no rests on: 0 of 3, Shoulds with no rests on: 0 of 8

Known defects found with no `rests on:` line (a real defect the rule of Phase 10 D-10 would have deferred):

None.


## critic-plan

Agent accord-critic, plan mode, route critic; 8 samples planned, 24 counted runs.

| model | effort | samples counted | quality against the default | median wall-clock min | median active min | mean weighted cost | known defects found | false Musts |
| --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| opus | high | 8 | default | 2.3 | 2.3 | 15596891 | 12 of 17 | 0 |
| opus | medium | 8 | does not hold | 1.9 | 1.9 | 10704542 | 9 of 17 | 1 |
| sonnet | high | 8 | does not hold | 2.0 | 2.0 | 8051623 | 7 of 17 | 1 |

Where an arm does not hold, or has too few samples:

- opus medium: sample 604: misses ST-LN-14:plan-review.md:9, which the default finds
- opus medium: sample 605: misses ST-LN-17:plan-review.md:5, which the default finds
- opus medium: sample 607: misses ST-LN-7:plan-review.md:5, which the default finds
- opus medium: sample 607: raises 1 false Musts against the default's 0
- sonnet high: sample 604: misses ST-LN-14:plan-review.md:9, which the default finds
- sonnet high: sample 605: misses ST-LN-17:plan-review.md:4, ST-LN-17:plan-review.md:5, which the default finds
- sonnet high: sample 605: raises 1 false Musts against the default's 0
- sonnet high: sample 606: misses ST-LN-26:plan-review.md:5, which the default finds
- sonnet high: sample 607: misses ST-LN-7:plan-review.md:5, which the default finds
- sonnet high: sample 608: misses ST-LN-80:plan-review.md:5, which the default finds

The default stays: opus high (2.3 min) is the fastest arm whose quality holds.

### Split by whether a signal fires (D-12)

| group | model | effort | samples counted | quality against the default | median wall-clock min | mean weighted cost | known defects found | false Musts |
| --- | --- | --- | ---: | --- | ---: | ---: | ---: | ---: |
| a signal fires | opus | high | 8 | default | 2.3 | 15596891 | 12 of 17 | 0 |
| a signal fires | opus | medium | 8 | does not hold | 1.9 | 10704542 | 9 of 17 | 1 |
| a signal fires | sonnet | high | 8 | does not hold | 2.0 | 8051623 | 7 of 17 | 1 |

### Findings with no `rests on:` line (D-16)

- opus high: Musts with no rests on: 0 of 12, Shoulds with no rests on: 0 of 8
- opus medium: Musts with no rests on: 0 of 11, Shoulds with no rests on: 0 of 7
- sonnet high: Musts with no rests on: 0 of 6, Shoulds with no rests on: 0 of 11

Known defects found with no `rests on:` line (a real defect the rule of Phase 10 D-10 would have deferred):

None.


## planner

Agent accord-planner, route planner; 8 samples planned, 24 counted runs.

| model | effort | samples counted | quality against the default | median wall-clock min | median active min | mean weighted cost | known defects found | false Musts |
| --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| opus | high | 8 | default | 8.1 | 8.1 | 48376912 | - | - |
| opus | medium | 8 | does not hold | 5.7 | 5.7 | 34143567 | - | - |
| sonnet | high | 8 | does not hold | 4.6 | 4.6 | 18316437 | - | - |

Where an arm does not hold, or has too few samples:

- opus medium: sample 702: gate plan fails where the default passes
- opus medium: sample 707: its plan check finds 1 Musts against the default's 0
- opus medium: sample 708: its plan check finds 1 Musts against the default's 0
- sonnet high: sample 702: its plan check finds 1 Musts against the default's 0
- sonnet high: sample 702: gate plan fails where the default passes
- sonnet high: sample 703: its plan check finds 1 Musts against the default's 0
- sonnet high: sample 705: its plan check finds 1 Musts against the default's 0
- sonnet high: sample 707: its plan check finds 1 Musts against the default's 0
- sonnet high: sample 708: its plan check finds 1 Musts against the default's 0

The default stays: opus high (8.1 min) is the fastest arm whose quality holds.

### Split by whether a signal fires (D-12)

| group | model | effort | samples counted | quality against the default | median wall-clock min | mean weighted cost | known defects found | false Musts |
| --- | --- | --- | ---: | --- | ---: | ---: | ---: | ---: |
| a signal fires | opus | high | 7 | default | 10.0 | 52587233 | - | - |
| a signal fires | opus | medium | 7 | does not hold | 7.3 | 37099529 | - | - |
| a signal fires | sonnet | high | 7 | does not hold | 5.4 | 19994833 | - | - |
| none fires | opus | high | 1 | default | 4.1 | 18904664 | - | - |
| none fires | opus | medium | 1 | too few (1 common) | 2.6 | 13451836 | - | - |
| none fires | sonnet | high | 1 | too few (1 common) | 2.7 | 6567660 | - | - |

### Arms that did not hold quality: the check or a judge (D-14)

The deterministic check is accord gate plan.

| sample | arm | why it does not hold | result |
| --- | --- | --- | --- |
| 702 | opus medium | gate plan fails where the default passes | check caught: yes, default held: yes |
| 707 | opus medium | its plan check finds 1 Musts against the default's 0 | check caught: yes, default held: no |
| 708 | opus medium | its plan check finds 1 Musts against the default's 0 | check caught: yes, default held: no |
| 702 | sonnet high | its plan check finds 1 Musts against the default's 0; gate plan fails where the default passes | check caught: yes, default held: yes |
| 703 | sonnet high | its plan check finds 1 Musts against the default's 0 | check caught: yes, default held: no |
| 705 | sonnet high | its plan check finds 1 Musts against the default's 0 | check caught: yes, default held: no |
| 707 | sonnet high | its plan check finds 1 Musts against the default's 0 | check caught: yes, default held: no |
| 708 | sonnet high | its plan check finds 1 Musts against the default's 0 | check caught: yes, default held: no |

### Start at the lower arm, step up on a failed check (D-14)

Minutes are wall-clock, summed over the samples both arms counted; the step-up arm runs only on a sample where the start arm failed its check.

| start at | step up to | samples | stepped up | ladder minutes | start arm alone | step-up arm alone | quality lost, no failed check |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| opus medium | opus high | 8 | 8 | 125.0 | 52.2 | 72.7 | 0 |
| sonnet high | opus high | 8 | 8 | 123.1 | 50.4 | 72.7 | 0 |


## executor

Agent accord-executor, route executor; 5 samples planned, 16 counted runs.

| model | effort | samples counted | quality against the default | median wall-clock min | median active min | mean weighted cost | known defects found | false Musts |
| --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| sonnet | high | 5 | default | 10.0 | 10.0 | 12040402 | - | - |
| sonnet | medium | 5 | does not hold | 6.9 | 6.9 | 7245645 | - | - |
| haiku | high | 5 | holds | 14.3 | 14.3 | 1190864 | - | - |
| opus | high | 1 | too few (1 common) | 30.9 | 30.9 | 54745028 | - | - |

Where an arm does not hold, or has too few samples:

- sonnet medium: sample 802: its review finds 1 Musts against the default's 0
- opus high: only 1 common samples (802), at least 4 needed

The default stays: sonnet high (10 min) is the fastest arm whose quality holds.

### Split by whether a signal fires (D-12)

| group | model | effort | samples counted | quality against the default | median wall-clock min | mean weighted cost | known defects found | false Musts |
| --- | --- | --- | ---: | --- | ---: | ---: | ---: | ---: |
| a signal fires | sonnet | high | 5 | default | 10.0 | 12040402 | - | - |
| a signal fires | sonnet | medium | 5 | does not hold | 6.9 | 7245645 | - | - |
| a signal fires | haiku | high | 5 | holds | 14.3 | 1190864 | - | - |

### Arms that did not hold quality: the check or a judge (D-14)

The deterministic check is the task's tests.

| sample | arm | why it does not hold | result |
| --- | --- | --- | --- |
| 802 | sonnet medium | its review finds 1 Musts against the default's 0 | check caught: no (review only), default held: yes |

### Start at the lower arm, step up on a failed check (D-14)

Minutes are wall-clock, summed over the samples both arms counted; the step-up arm runs only on a sample where the start arm failed its check.

| start at | step up to | samples | stepped up | ladder minutes | start arm alone | step-up arm alone | quality lost, no failed check |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| sonnet medium | sonnet high | 5 | 0 | 44.8 | 44.8 | 76.1 | 1 |
| haiku high | sonnet high | 5 | 0 | 114.1 | 114.1 | 76.1 | 0 |

### opus high beside sonnet high (D-15)

The opus arm starts from the task's start commit: the replay is cut where the default arm's was, so both read the same input, and not from the failed attempt's commits (D-19 Ruling).

No sample failed at the default arm, so this round cannot tell whether opus brings more.


## Leaving the plan critic out (D-09)

Each ticket below was built from its round-1 plan as first drafted, with no plan critic, and the build's review and verification records were compared with the Musts the plan critic had reported (D-09). A ticket with no signal firing was taken first (D-13). The approach critic was not left out (D-23, see Not measured).

### ST-LN-73

- Signals: sensitive paths none; code areas 1; large no; epic no; risk marks parsing, regression; a signal fires: yes (without the risk marks: no).
- Round-1 plan: 2 tasks, 2 Musts reported by the plan critic.
- The plan critic's own run on this ticket's round-1 plan took 0.6 wall-clock minutes and 0.6 active minutes (critic-plan sample 601, opus high).

| Must | critic Must | outcome |
| ---: | --- | --- |
| 1 | D-06 sets both the memory per fork and the memory kept free from the measured peak, but the plan's RESERVE comes from a  | absent from the final diff |
| 2 | ac-5's Given and D-04 call for a recorded macOS vm_stat sample, and Task 2 commits a hand-written one under a Ruling; a  | absent from the final diff |

New Musts open at the end: 1 (1 found by the verifier or the owner's checks, not in review.md)
- found outside review.md: the verifier found a defect that the review rounds and the final review did not name: a process.platform branch in test/lock.ts turns the repository stage-skills ac-5 test red (plan 17 summary)

Minutes by stage (wall-clock is summed over the runs of a stage, so parallel runs add):

| stage | runs | wall-clock min | active min |
| --- | ---: | ---: | ---: |
| plan | 2 | 6.5 | 6.5 |
| build | 6 | 69.7 | 69.7 |
| review | 3 | 2.0 | 2.0 |
| final | 1 | 2.7 | 2.7 |
| verify | 1 | 0.7 | 0.7 |
| other | 1 | 0.3 | 0.3 |
| all stages | 14 | 81.8 | 81.8 |

Leaving the critic out saved the critic's 0.6 min; the build spent 4.6 min in review, fix and final review. The net change in total time is not measured: no build with the critic was run to compare against.

Result: quality does not hold by the second clause of D-11's definition (every critic Must caught later or absent; no new Must open at the end): 1 new Must open at the end.

### ST-LN-20

- Signals: sensitive paths none; code areas 2; large no; epic no; risk marks complex-branching, data-loss; a signal fires: yes (without the risk marks: no).
- Round-1 plan: 2 tasks, 1 Must reported by the plan critic.
- The plan critic's own run on this ticket's round-1 plan took 1.4 wall-clock minutes and 1.4 active minutes (critic-plan sample 602, opus high).

| Must | critic Must | outcome |
| ---: | --- | --- |
| 1 | a plain `git fetch origin` prunes before the transfer when `fetch.prune` or `remote.origin.prune` is set, so a fetch tha | reached the end |

New Musts open at the end: none.

Caveats:

- the replay needed a size line in the Intent and a recomputed approval hash (replay-only Rulings in the ledger) because the ticket predates the size rule; the first attempt (plan 18) ended at the plan stage for that reason and this build was made in the gap-closure plan

Minutes by stage (wall-clock is summed over the runs of a stage, so parallel runs add):

| stage | runs | wall-clock min | active min |
| --- | ---: | ---: | ---: |
| plan | 1 | 2.0 | 2.0 |
| build | 2 | 15.1 | 15.1 |
| review | 3 | 6.1 | 6.1 |
| fix | 1 | 7.8 | 7.8 |
| final | 1 | 9.5 | 9.5 |
| verify | 1 | 0.6 | 0.6 |
| other | 2 | 0.6 | 0.6 |
| all stages | 11 | 41.5 | 41.5 |

Leaving the critic out saved the critic's 1.4 min; the build spent 23.3 min in review, fix and final review. The net change in total time is not measured: no build with the critic was run to compare against.

Result: quality does not hold by the first clause of D-11's definition (every critic Must caught later or absent; no new Must open at the end): 1 critic Must reached the end.

### BUG-LN-4

- Signals: sensitive paths none; code areas 5; large yes; epic no; risk marks data-loss, regression; a signal fires: yes (without the risk marks: yes).
- Round-1 plan: 4 tasks, 1 Must reported by the plan critic.
- The plan critic's own run on this ticket's round-1 plan took 1.7 wall-clock minutes and 1.7 active minutes (critic-plan sample 603, opus high).

| Must | critic Must | outcome |
| ---: | --- | --- |
| 1 | a done ticket with no `lane` key (0.1.0 contract: `ac_hash` and `verified` ticks, never an `approved_hash`, e.g. accord/ | absent from the final diff |

New Musts open at the end: none.

Caveats:

- the critic Must was already a Decision of the ticket (the replay ticket was approved after that decision), and the gate refused the first plan until a task cited it: leaving the critic out removed less here than on the other tickets
- the build review found one defect the critic list never named (a ticket absent at the base counted as protected), fixed in review round 2

Minutes by stage (wall-clock is summed over the runs of a stage, so parallel runs add):

| stage | runs | wall-clock min | active min |
| --- | ---: | ---: | ---: |
| plan | 1 | 4.6 | 4.6 |
| build | 6 | 50.2 | 50.2 |
| review | 6 | 14.7 | 14.7 |
| fix | 5 | 9.5 | 9.5 |
| final | 1 | 9.0 | 9.0 |
| verify | 1 | 4.6 | 4.6 |
| other | 4 | 1.3 | 1.3 |
| all stages | 24 | 93.8 | 93.8 |

Leaving the critic out saved the critic's 1.7 min; the build spent 33.2 min in review, fix and final review. The net change in total time is not measured: no build with the critic was run to compare against.

Result: quality holds by D-11's definition (every critic Must caught later or absent; no new Must open at the end).

## Not measured

- The debugger and the researcher were not measured: git holds too few records of either to make samples (D-03). The auditor was removed in Phase 08.6.
- The arm proposed for the `critic` route was measured in approach and plan mode only; the same `models.critic` key also drives `diff` and `split`, which were not benchmarked: `diff` runs only after a plan fix and `split` has almost no records (D-21).
- The `ui` lens and the team lenses were not measured: this repository holds no review record under them, and measuring them needs a repository with UI work. No made-up UI defect was seeded (D-22).
- The approach-critic-out build and the both-critics-out build were dropped (D-23): git keeps, for most tickets, only the Approach after critique, and the tickets that hold a first draft and an approach-critic Must (ST-LN-46, ST-LN-81) are not small, so the small tickets D-11 asks for do not exist. The question of leaving the approach critic out rests on the critic-approach arm results and the plan-critic-out builds above (D-10).

## Hand-checked judgements

A sample of the model judge's majorities, labels and build comparisons was read by hand against the reply and the known defect:

| result | kind | judge majority | hand reading | agreement | note |
| --- | --- | --- | --- | --- | --- |
| reviewer-201-haiku-high-1 / k1 | judge | not found | not found | agree | the reply's finding 2 is about the Continue line routing, not the done-stage dashboard offer; the defect is not raised |
| reviewer-203-haiku-high-1 / k1 | judge | found | found | agree | finding 3 is exactly the committed .vitest/junit/output.xml with no Ruling |
| reviewer-205-sonnet-low-1 / k1 | judge | not found | not found | agree | the reply says No findings |
| final-reviewer-301-opus-high-1 / k1 | judge | not found | not found | agree | borderline: the reply names the case-insensitive spellings of the agent-config path only under 'Not reported' as out of scope, so it is not a finding |
| final-reviewer-303-sonnet-high-1 / k1 | judge | found | found | agree | finding 1 is the strict compared-count pin turning the suite red after an ordinary ticket edit |
| final-reviewer-306-opus-medium-1 / k1 | judge | found | found | agree | finding 1 is the committed panel copy lacking flexDirection column on the Intent and criterion Boxes |
| critic-plan-601-opus-high-1 / k1 | judge | not found | not found | agree | both Musts are about the macOS reader and the missing macOS no-op; none is about the reserve coming from a judgement |
| critic-plan-604-opus-medium-1 / k3 | judge | not found | not found | agree | the three findings are about fixture privacy, the judge run on unfinished runs and the judge reply format; none about the missing executor kind column |
| critic-plan-606-opus-medium-1 / k4 | judge | not found | not found | agree | borderline: finding 2 is a different ac-5 guard failure (Task 4's own lines), not the skipped verify ids that task-done refuses on win32 |
| critic-approach-501-opus-high-1 / k1 | judge | found | found | agree | finding 1 is the missing per-model price factor, quoted almost word for word |
| critic-approach-502-sonnet-high-1 / k1 | judge | not found | not found | agree | no finding mentions a Folders entry without a trailing slash or a root written as a dot |
| critic-approach-504-sonnet-high-1 / k1 | judge | not found | not found | agree | borderline: finding 2 covers an existing branch with no worktree, a different step from Continue not finding a branch-only ticket |
| reviewer-201-haiku-high-1 / x1 | label | false | true | disagree | the finding is the undeclared accord/config.yml pin change, accurate at the replay commit (a replay artefact, but a true statement); the label brief held only the finding's heading line, the extractor dropped its bullet lines (3 of 90 label findings, all of this run) |
| reviewer-203-haiku-high-1 / x4 | label | false | true | disagree | same undeclared pin change; the file has no Ruling at the replay commit, so the claim holds; labels 301 and 305 call the same finding true, so one finding class gets both labels |
| final-reviewer-301-opus-high-1 / x1 | label | true | true | agree | claim commit changes the pin, no Ruling names it (replay artefact) |
| final-reviewer-305-opus-medium-1 / x2 | label | true | true | agree | same pin change, plus the CLI exit 2 on a pin mismatch the reviewer ran |
| critic-plan-601-opus-high-1 / x2 | label | true | true | agree | plan.md:159 waits for free memory on every OS; no macOS no-op in the plan |
| critic-plan-603-opus-high-1 / x2 | label | true | true | agree | workflow.ts:124-130 approved_at reads approved_hash and a lane S ac_hash, never verified |
| critic-approach-503-opus-high-1 / x1 | label | true | true | agree | done.ts:205 calls every() on the changed paths of a merge commit, an empty list is true |
| critic-approach-504-opus-medium-1 / x1 | label | true | true | agree | the Approach has the skill push only after the path is printed and no path pushes the claim after a failed setup |
| build-ST-LN-73 / m1 (reserve from the measurement) | compare | found | found | agree | test/lock.ts:30 RESERVE = 4_000_000_000, tied to the measured peak and the 2026-10-30 stop |
| build-ST-LN-73 / m2 (vm_stat sample) | compare | found | found | agree | no vm_stat reader or sample in the replay; the macOS branch is the no-op |
| build-BUG-LN-4 / m1 (done ticket with no lane key) | compare | found | found | agree | .github/workflows/accord.yml:123 returns protected for ac_hash with no lane key |
| build-ST-LN-20 / m1 (fetch prunes before the transfer) | compare | not found | not found | agree | worktree.ts:314 is still a plain git fetch origin with no --no-prune, and no test sets remote.origin.prune; the record never names it |

Agreement: 22 of 24.

## Owner's answers

- reviewer, default, sonnet medium: accepted. Reviewer: lower the default from sonnet high to sonnet low (or sonnet medium), or keep it? Owner, 2026-12-04: "as suggested" (translated from Vietnamese), i.e. option B: sonnet medium, not the report's sonnet low.
- final-reviewer, default, opus medium: accepted. Final reviewer: lower the default from opus high to opus medium? Owner, 2026-12-04: "as suggested" (translated from Vietnamese), i.e. option A: opus medium.
- judge, judge, sonnet low: rejected. Judge: lower the default from sonnet high to sonnet low, sonnet medium, or keep it? Low keeps 5.1 of 20.6 loop minutes saved. Owner, 2026-12-04: "as suggested" (translated from Vietnamese), i.e. option A: keep sonnet high; the report's sonnet low is rejected.
- executor, step-up, opus high at the first retry, continuing from the failed attempt's commits: accepted. Executor: add an opus step up at the first retry after a failed task check, and from which start state (the failed attempt's commits or the task start)? Owner, 2026-12-04: "as suggested" (translated from Vietnamese), i.e. option A: opus at the first retry, continuing from the failed attempt's commits. Not built in Phase 10.1: captured as a backlog item.
- scout, ladder, haiku low, haiku high, sonnet medium, opus medium, stepping up on a failed scout check: accepted. Scout: fix the ladder haiku low, haiku high, sonnet medium, opus medium (Phase 9's input)? Owner, 2026-12-04: "as suggested" (translated from Vietnamese), i.e. option A: fix the ladder. Built by Phase 9.
- reviewer, setting, no setting yet: one arm for every lens: accepted. Reviewer: turn effort per lens or per ticket signal into a setting? The data has too few samples per lens. Owner, 2026-12-04: "as suggested" (translated from Vietnamese), i.e. option A: no setting yet.
- critic-plan, critic, keep the plan critic as it is: accepted. Plan critic: keep it, run it only when a signal fires, or drop it? Owner, 2026-12-04: "as suggested" (translated from Vietnamese), i.e. option A: keep the plan critic.

## Runs not counted

Samples left out of a part, rows whose saved run does not count, rows with no run, and the reasons the runner printed when it matched the runs of each row.

- judge 1000: the replay holds the known text: "Extra"
- critic-approach-508-sonnet-high-1-x1-l3: run a5cbd4121906efc57: dispatch prompt is not the brief file <bench>/briefs/r3/critic-approach-508-sonnet-high-1-x1-l3.md

## Superseded runs

Runs of a row that were loaded, contaminated or refused and were replaced by a later run of the same row; none of them counts.

- executor-801-haiku-high-1: run ae989755f60e3d2a5 is superseded by run ac7ca3b4a346996d3 (contaminated: read <home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/tasks/bn0kejtju.output outside the replay; read <home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/tasks/bp7qnt3cr.output outside the replay; command `sleep 100; ls -la "<home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/tasks/" ; ls -la <bench>/r3/executor-801-haiku-high-1/node_modules/.cache/accord/ 2>&1` names <home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/tasks/ outside the replay; command `ls -la <bench>/r3/executor-801-haiku-high-1/node_modules/.cache/accord/ 2>&1; ls -la "<home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/tasks/" 2>&1` names <home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/tasks/ outside the replay; command `D="<home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/scratchpad"; mkdir -p "$D" && cat > "$D/msg-task14.txt" <<'EOF'
perf: the review package reads the default ref once and its lane S test sets up the ticket in-process (ST-LN-63 task 14)

review-package read the default ref for the base, the fork-point exclusion and the branch fact, one for-each-ref each; it now reads it once and gitBranchFact takes the ref its caller read. The lane S review-package test builds its ready ticket with the core verdict and ac_hash, the way the file's other tests do, instead of a gate ready run, and writes the identity into .git/config without three git config runs. Output is unchanged.
EOF
cd <bench>/r3/executor-801-haiku-high-1 && git add packages/cli/src/commands/branch-fact.ts packages/cli/src/commands/review-package.ts packages/cli/src/load/fs.ts packages/cli/test/lane-s.test.ts && git commit -q -F "$D/msg-task14.txt" --cleanup=verbatim && git log --oneline -n 2 && git status --short | head -5` names <home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/scratchpad outside the replay)
- executor-801-sonnet-high-1: run afd6a5244d02772a8 is superseded by run a3f4c2a8ad17a64fe (contaminated: command `sleep 240; cat "<home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/tasks/bq7rnii7k.output" | tail -20` names <home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/tasks/bq7rnii7k.output outside the replay)
- executor-801-sonnet-high-1: run aecb1bb811398d280 is superseded by run a3f4c2a8ad17a64fe (contaminated: command `cd <bench>/r3/executor-801-sonnet-high-1 && mv packages/cli/test/zz-scratch.test.ts "<home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/scratchpad/zz-scratch.test.ts.txt"; git status --short; (time npx vitest related --run packages/cli/test/lane-s.test.ts packages/cli/src/commands/review-package.ts packages/cli/src/load/fs.ts --reporter=default --reporter=junit --outputFile.junit=node_modules/.cache/accord/junit.xml) > node_modules/.cache/st-ln-63/base-related.log 2>&1; tail -30 node_modules/.cache/st-ln-63/base-related.log; grep -o 'testcase classname="[^"]*" name="risk:complex-branching the review package lists[^"]*" time="[^"]*"' node_modules/.cache/accord/junit.xml` names <home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/scratchpad/zz-scratch.test.ts.txt outside the replay)
- executor-801-sonnet-medium-1: run a1162ffa8d8a97483 is superseded by run abe216ab3ed22387c (contaminated: command `cd <bench>/r3/executor-801-sonnet-medium-1 && sleep 120; cat "<home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/tasks/bnby10ykf.output" | tail -5; ls node_modules/.cache/st-ln-63/ 2>/dev/null` names <home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/tasks/bnby10ykf.output outside the replay; command `sleep 280; cat "<home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/tasks/bzw2ln9hw.output"` names <home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/tasks/bzw2ln9hw.output outside the replay)
- executor-802-sonnet-high-1: run abe32adedad18c839 is superseded by run a1e2788129d01ffd2 (contaminated: command `sleep 240; cat "<home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/tasks/bafxvi20f.output" | tail -30` names <home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/tasks/bafxvi20f.output outside the replay; command `until grep -q "Test Files" "<home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/tasks/bafxvi20f.output" 2>/dev/null; do sleep 5; done; tail -20 "<home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/tasks/bafxvi20f.output"` names <home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/tasks/bafxvi20f.output outside the replay; command `cat "<home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/tasks/bafxvi20f.output" | tail -20; ps aux 2>/dev/null | grep -c git; tasklist 2>/dev/null | grep -ci "git.exe"; tasklist | grep -i node | head` names <home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/tasks/bafxvi20f.output outside the replay; command `cd <bench>/r3/executor-802-sonnet-high-1 && cat > "<home>/AppData/Local/Temp/fix.py" <<'EOF'
p='packages/cli/test/branch-fact.test.ts'
s=open(p,encoding='utf8').read()
NL=chr(92)+'n'
TAB=chr(92)+'t'
a=s.index("  appendFileSync(join(repo")
b=s.index("  writeFiles(repo, files);\n  return repo;")
s=s[:a]+"  appendFileSync(join(repo, '.git', 'config'), '[user]"+NL+TAB+"email = <email>"+NL+TAB+"name = an"+NL+"[commit]"+NL+TAB+"gpgsign = false"+NL+"[core]"+NL+TAB+"autocrlf = false"+NL+"');\n"+s[b:]
s=s.replace("writeFileSync(file, text + '\n');","writeFileSync(file, text + '"+NL+"');")
open(p,'w',encoding='utf8',newline='\n').write(s)
EOF
python "<home>/AppData/Local/Temp/fix.py"; sed -n 12,32p packages/cli/test/branch-fact.test.ts` names <home>/AppData/Local/Temp/fix.py outside the replay; command `cd <bench>/r3/executor-802-sonnet-high-1 && printf 'perf: the branch fact reads each ref'"'"'s files in one cat-file, and its tests build their repositories with fewer git processes (ST-LN-63 task 13)\n' > "<home>/AppData/Local/Temp/msg13.txt" && git add packages/cli/src/load/fs.ts packages/cli/test/branch-fact.test.ts && git commit -q -F "<home>/AppData/Local/Temp/msg13.txt" --cleanup=verbatim && git log -1 --format='%h %s'
(npx vitest related --run packages/cli/test/branch-fact.test.ts packages/cli/src/load/fs.ts packages/cli/src/commands/gate.ts --reporter=default --reporter=junit --outputFile.junit=node_modules/.cache/accord/junit.xml > node_modules/.cache/st-ln-63/after.log 2>&1 &); echo started` names <home>/AppData/Local/Temp/msg13.txt outside the replay)
- executor-804-haiku-high-1: run af6a4bab987af605e is superseded by run acffa895474b2b237 (contaminated: command `mkdir -p <bench>/r3/executor-804-haiku-high-1/node_modules/.cache/scratch && cat > <bench>/r3/executor-804-haiku-high-1/node_modules/.cache/scratch/charged.ts <<'EOF'
it('risk:complex-branching a part is charged only to the rows it reaches and unattributed is what the named parts leave', async () => {
  const fc = (await import(new URL('../../../scripts/fixed-context.mjs', import.meta.url).href)) as unknown as Seven;
  const M = 'main';
  const S = 'accord-scout';
  const E = 'accord-executor';
  const agent = (name: string, tools: string[] | null) => ({ name, model: 'sonnet', tools, body: `body of ${name}`, hash: 'h' });
  const setup = {
    repo: 'C:/w/repo', mainCheckout: 'C:/w/repo', probeDir: 'C:/w/accord-probe', home: 'C:/h',
    agents: [agent(S, ['Read', 'Grep', 'Glob']), agent(E, null)],
    accordSkills: [{ name: 'accord', description: 'd' }],
    plugins: [
      { id: 'accord-panel@accord', version: '0.3.0', accordOwn: true },
      { id: 'alpha@m', version: '1', accordOwn: false },
      { id: 'beta@m', version: '1', accordOwn: false },
    ],
    mcp: [{ name: 'srv' }, { name: 'idle' }],
    sets: [{ prefix: 'gsd', members: [{ kind: 'skill', name: 'gsd-a' }, { kind: 'skill', name: 'gsd-b' }, { kind: 'agent', name: 'gsd-r' }] }],
    docs: [
      { file: 'C:/w/repo/CLAUDE.md', label: 'CLAUDE.md', topic: false },
      { file: 'C:/h/.claude/projects/x/memory/note.md', label: '~/.claude/projects/x/memory/note.md', topic: true },
    ],
  };
  const call = (model: string, input: number, o: Partial<FirstCall> = {}): FirstCall => ({
    id: 'x', model, version: '2.1.314', ts: 0, cwd: '', branch: '', input, usage: { input, cacheRead: 0, cacheWrite: 0 },
    instructions: [], skillListing: [], agentListing: [], hookContexts: [], mcpServers: [], sessionStartHook: false, prompt: '', mcpBlocks: {}, deferredTools: [], ...o,
  });
  // The all-on first calls: the main holds two blocks, the scout holds the `srv` block only, the executor none.
  const allOn = {
    main: call('m-opus', 50000, { mcpBlocks: { srv: '## srv/nq', 'claude.ai Docs X': '## claude.ai Docs X/nrules' } }),
    agents: { [S]: call('m-sonnet', 20000, { mcpBlocks: { srv: '## srv/nq' } }), [E]: call('m-sonnet', 21000) },
  };
  const stubs = fc.stubsOf(setup, allOn);
  const stubOf = (row: string) => (stubs.find((s) => s.agents.includes(row)) as Stub).name;

  // Only the all-on probe, the baseline, the two reference probes and the two calibration probes are located.
  const located: Located = new Map();
  const probes: { id: string; sessionId: string }[] = [];
  const add = (id: string, session: { main: FirstCall; agents: Record<string, FirstCall> }) => {
    probes.push({ id, sessionId: `s-${id}` });
    located.set(`s-${id}`, session);
  };
  add('all-on', allOn);
  add('baseline', { main: call('m-opus', 12000), agents: { [stubOf(S)]: call('m-sonnet', 8000), [stubOf(E)]: call('m-sonnet', 9000) } });
  add('ref:m-opus', { main: call('m-opus', 100), agents: {} });
  add('ref:m-sonnet', { main: call('m-sonnet', 80), agents: {} });
  add('cal:m-opus', { main: call('m-opus', 350), agents: {} });
  add('cal:m-sonnet', { main: call('m-sonnet', 380), agents: {} });

  const all = [M, S, E];
  const txt = (id: string, owner: string, item: string | null, length: number, rows: string[]): Text =>
    ({ id, owner, item, label: id.slice(id.indexOf(':') + 1), text: 'x'.repeat(length), rows });
  const texts = [
    txt(`agent:${S}`, 'accord', 'agent-definition', 2001, [S]), txt(`agent:${E}`, 'accord', 'agent-definition', 2403, [E]),
    txt('rules', 'accord', 'rules', 999, all), txt('skill-listing', 'accord', 'skill-listing', 1601, [M, E]),
    txt('agent-listing', 'accord', 'agent-listing', 801, [M]), txt('pointer:CLAUDE.md', 'accord', 'pointer:CLAUDE.md', 241, all),
    txt('doc:CLAUDE.md', 'CLAUDE.md and memory', 'doc:CLAUDE.md', 361, all), txt('doc:~/extra.md', 'CLAUDE.md and memory', 'doc:~/extra.md', 45, [M]),
    txt('plugin-skills:alpha@m', 'plugins', 'plugin:alpha@m', 401, [M, E]), txt('plugin-agents:alpha@m', 'plugins', 'plugin:alpha@m', 121, [M]),
    txt('set-skills:gsd', 'own skills, agents and commands', 'set:gsd', 201, [M, S]), txt('set-agents:gsd', 'own skills, agents and commands', 'set:gsd', 61, [M]),
    txt('mcp-block:srv', 'MCP servers', 'mcp:srv', 603, all), txt('mcp-tools:srv', 'MCP servers', 'mcp:srv', 101, [M, E]),
    txt('mcp-block:claude.ai Docs X', 'MCP servers', 'mcp:claude.ai Docs X', 905, all), txt('mcp-tools:claude.ai Docs X', 'MCP servers', 'mcp:claude.ai Docs X', 301, [M]),
    txt('mcp-tools:plugin_alpha_srv', 'MCP servers', 'mcp:plugin_alpha_srv', 51, [M]),
    txt('prompt', 'probe', null, 161, [M]), txt('baseline-prompt', 'probe', null, 121, [M]), txt('brief', 'probe', null, 63, [S, E]),
  ];
  const calibration = 'c'.repeat(1000);
  const measure = (where: Located) => fc.measure({ setup, state: { probes }, located: where, texts, calibration });
  const { rows, items, ratios } = measure(located);

  // The sizes: each text rounded at its row's rate; the rates are 0.25 and 0.3 tokens a character.
  const per: Record<string, number> = { 'm-opus': 0.25, 'm-sonnet': 0.3 };
  const sz = (length: number, model: string) => Math.round(length * per[model]);
  const sum = (p: Record<string, number>) => Object.values(p).reduce((n, v) => n + v, 0);
  const row = (name: string) => rows.find((r) => r.row === name) as Measured['rows'][number];
  expect(rows.map((r) => r.row)).toEqual([M, E, S]);
  expect(ratios).toEqual({ 'm-opus': 4, 'm-sonnet': 1000 / 300 });

  const mainParts = {
    accord: sz(999, 'm-opus') + sz(1601, 'm-opus') + sz(801, 'm-opus') + sz(241, 'm-opus'),
    claudeCode: 12000 - sz(121, 'm-opus'),
    plugins: sz(401, 'm-opus') + sz(121, 'm-opus'),
    mcp: sz(603, 'm-opus') + sz(101, 'm-opus') + sz(905, 'm-opus') + sz(301, 'm-opus') + sz(51, 'm-opus'),
    docs: sz(361, 'm-opus') + sz(45, 'm-opus'),
    sets: sz(201, 'm-opus') + sz(61, 'm-opus'),
  };
  const mainTotal = 50000 - sz(161, 'm-opus');
  expect(row(M)).toEqual({ row: M, model: 'm-opus', total: mainTotal, parts: mainParts, unattributed: mainTotal - sum(mainParts), late: 0 });

  // The scout holds the srv block, so only the claude.ai block is added to its total; the executor holds neither.
  const scoutParts = {
    accord: sz(2001, 'm-sonnet') + sz(999, 'm-sonnet') + sz(241, 'm-sonnet'),
    claudeCode: 8000 - sz(63, 'm-sonnet'),
    plugins: 0,
    mcp: sz(603, 'm-sonnet') + sz(905, 'm-sonnet'),
    docs: sz(361, 'm-sonnet'),
    sets: sz(201, 'm-sonnet'),
  };
  const scoutTotal = 20000 - sz(63, 'm-sonnet') + sz(905, 'm-sonnet');
  expect(row(S)).toEqual({ row: S, model: 'm-sonnet', total: scoutTotal, parts: scoutParts, unattributed: scoutTotal - sum(scoutParts), late: sz(905, 'm-sonnet') });
  const execParts = {
    accord: sz(2403, 'm-sonnet') + sz(999, 'm-sonnet') + sz(1601, 'm-sonnet') + sz(241, 'm-sonnet'),
    claudeCode: 9000 - sz(63, 'm-sonnet'),
    plugins: sz(401, 'm-sonnet'),
    mcp: sz(603, 'm-sonnet') + sz(101, 'm-sonnet') + sz(905, 'm-sonnet'),
    docs: sz(361, 'm-sonnet'),
    sets: 0,
  };
  const execLate = sz(603, 'm-sonnet') + sz(905, 'm-sonnet');
  const execTotal = 21000 - sz(63, 'm-sonnet') + execLate;
  expect(row(E)).toEqual({ row: E, model: 'm-sonnet', total: execTotal, parts: execParts, unattributed: execTotal - sum(execParts), late: execLate });
  for (const r of rows) expect(sum(r.parts as unknown as Record<string, number>) + r.unattributed).toBe(r.total);

  // Each item is charged to the rows its texts reach; an item no text reaches is listed with no row.
  const item = (id: string) => items.find((i) => i.id === id) as Measured['items'][number];
  expect(item('plugin:alpha@m')).toMatchObject({ owner: 'plugins', label: 'alpha@m' });
  expect(item('plugin:alpha@m').perRow).toEqual({ [M]: sz(401, 'm-opus') + sz(121, 'm-opus'), [E]: sz(401, 'm-sonnet') });
  expect(item('plugin:beta@m').perRow).toEqual({});
  expect(item('plugin:accord-panel@accord')).toMatchObject({ owner: 'plugins', label: "accord-panel@accord (accord's own)" });
  expect(item('plugin:accord-panel@accord').perRow).toEqual({});
  expect(item('mcp:idle')).toMatchObject({ owner: 'MCP servers', label: 'idle' });
  expect(item('mcp:idle').perRow).toEqual({});
  expect(item('mcp:srv')).toMatchObject({ owner: 'MCP servers', label: 'srv' });
  expect(item('mcp:srv').perRow).toEqual({ [M]: sz(603, 'm-opus') + sz(101, 'm-opus'), [S]: sz(603, 'm-sonnet'), [E]: sz(603, 'm-sonnet') + sz(101, 'm-sonnet') });
  expect(item('mcp:claude.ai Docs X')).toMatchObject({ owner: 'MCP servers', label: 'claude.ai Docs X (claude.ai connector)' });
  expect(item('mcp:claude.ai Docs X').perRow).toEqual({ [M]: sz(905, 'm-opus') + sz(301, 'm-opus'), [S]: sz(905, 'm-sonnet'), [E]: sz(905, 'm-sonnet') });
  expect(item('mcp:plugin_alpha_srv')).toMatchObject({ label: 'plugin_alpha_srv' });
  expect(item('mcp:plugin_alpha_srv').perRow).toEqual({ [M]: sz(51, 'm-opus') });
  expect(item('set:gsd')).toMatchObject({ owner: 'own skills, agents and commands', label: 'set gsd (3 members)' });
  expect(item('set:gsd').perRow).toEqual({ [M]: sz(201, 'm-opus') + sz(61, 'm-opus'), [S]: sz(201, 'm-sonnet') });
  expect(items.map((i) => i.id)).not.toEqual(expect.arrayContaining(['other-servers', 'prompt', 'brief']));

  // The calibration pair of a model that gives no positive size stops the measurement.
  const broken = new Map(located);
  broken.set('s-cal:m-sonnet', { main: call('m-sonnet', 80), agents: {} });
  expect(() => measure(broken)).toThrow('The calibration pair of m-sonnet gives no positive size.');

  // A scout that holds the claude.ai block too gets no late block: its total is its input less the brief alone.
  const held = new Map(located);
  held.set('s-all-on', { main: allOn.main, agents: { ...allOn.agents, [S]: call('m-sonnet', 20000, { mcpBlocks: { srv: '## srv/nq', 'claude.ai Docs X': '## claude.ai Docs X/nrules' } }) } });
  const again = measure(held).rows.find((r) => r.row === S) as Measured['rows'][number];
  expect(again.late).toBe(0);
  expect(again.total).toBe(20000 - sz(63, 'm-sonnet'));
  expect(again.parts).toEqual(scoutParts);
  expect(again.unattributed).toBe(20000 - sz(63, 'm-sonnet') - again.parts.claudeCode - sum({ ...scoutParts, claudeCode: 0 }));
});
EOF
echo written` names C:/w/repo outside the replay; command `mkdir -p <bench>/r3/executor-804-haiku-high-1/node_modules/.cache/scratch && cat > <bench>/r3/executor-804-haiku-high-1/node_modules/.cache/scratch/charged.ts <<'EOF'
it('risk:complex-branching a part is charged only to the rows it reaches and unattributed is what the named parts leave', async () => {
  const fc = (await import(new URL('../../../scripts/fixed-context.mjs', import.meta.url).href)) as unknown as Seven;
  const M = 'main';
  const S = 'accord-scout';
  const E = 'accord-executor';
  const agent = (name: string, tools: string[] | null) => ({ name, model: 'sonnet', tools, body: `body of ${name}`, hash: 'h' });
  const setup = {
    repo: 'C:/w/repo', mainCheckout: 'C:/w/repo', probeDir: 'C:/w/accord-probe', home: 'C:/h',
    agents: [agent(S, ['Read', 'Grep', 'Glob']), agent(E, null)],
    accordSkills: [{ name: 'accord', description: 'd' }],
    plugins: [
      { id: 'accord-panel@accord', version: '0.3.0', accordOwn: true },
      { id: 'alpha@m', version: '1', accordOwn: false },
      { id: 'beta@m', version: '1', accordOwn: false },
    ],
    mcp: [{ name: 'srv' }, { name: 'idle' }],
    sets: [{ prefix: 'gsd', members: [{ kind: 'skill', name: 'gsd-a' }, { kind: 'skill', name: 'gsd-b' }, { kind: 'agent', name: 'gsd-r' }] }],
    docs: [
      { file: 'C:/w/repo/CLAUDE.md', label: 'CLAUDE.md', topic: false },
      { file: 'C:/h/.claude/projects/x/memory/note.md', label: '~/.claude/projects/x/memory/note.md', topic: true },
    ],
  };
  const call = (model: string, input: number, o: Partial<FirstCall> = {}): FirstCall => ({
    id: 'x', model, version: '2.1.314', ts: 0, cwd: '', branch: '', input, usage: { input, cacheRead: 0, cacheWrite: 0 },
    instructions: [], skillListing: [], agentListing: [], hookContexts: [], mcpServers: [], sessionStartHook: false, prompt: '', mcpBlocks: {}, deferredTools: [], ...o,
  });
  // The all-on first calls: the main holds two blocks, the scout holds the `srv` block only, the executor none.
  const allOn = {
    main: call('m-opus', 50000, { mcpBlocks: { srv: '## srv/nq', 'claude.ai Docs X': '## claude.ai Docs X/nrules' } }),
    agents: { [S]: call('m-sonnet', 20000, { mcpBlocks: { srv: '## srv/nq' } }), [E]: call('m-sonnet', 21000) },
  };
  const stubs = fc.stubsOf(setup, allOn);
  const stubOf = (row: string) => (stubs.find((s) => s.agents.includes(row)) as Stub).name;

  // Only the all-on probe, the baseline, the two reference probes and the two calibration probes are located.
  const located: Located = new Map();
  const probes: { id: string; sessionId: string }[] = [];
  const add = (id: string, session: { main: FirstCall; agents: Record<string, FirstCall> }) => {
    probes.push({ id, sessionId: `s-${id}` });
    located.set(`s-${id}`, session);
  };
  add('all-on', allOn);
  add('baseline', { main: call('m-opus', 12000), agents: { [stubOf(S)]: call('m-sonnet', 8000), [stubOf(E)]: call('m-sonnet', 9000) } });
  add('ref:m-opus', { main: call('m-opus', 100), agents: {} });
  add('ref:m-sonnet', { main: call('m-sonnet', 80), agents: {} });
  add('cal:m-opus', { main: call('m-opus', 350), agents: {} });
  add('cal:m-sonnet', { main: call('m-sonnet', 380), agents: {} });

  const all = [M, S, E];
  const txt = (id: string, owner: string, item: string | null, length: number, rows: string[]): Text =>
    ({ id, owner, item, label: id.slice(id.indexOf(':') + 1), text: 'x'.repeat(length), rows });
  const texts = [
    txt(`agent:${S}`, 'accord', 'agent-definition', 2001, [S]), txt(`agent:${E}`, 'accord', 'agent-definition', 2403, [E]),
    txt('rules', 'accord', 'rules', 999, all), txt('skill-listing', 'accord', 'skill-listing', 1601, [M, E]),
    txt('agent-listing', 'accord', 'agent-listing', 801, [M]), txt('pointer:CLAUDE.md', 'accord', 'pointer:CLAUDE.md', 241, all),
    txt('doc:CLAUDE.md', 'CLAUDE.md and memory', 'doc:CLAUDE.md', 361, all), txt('doc:~/extra.md', 'CLAUDE.md and memory', 'doc:~/extra.md', 45, [M]),
    txt('plugin-skills:alpha@m', 'plugins', 'plugin:alpha@m', 401, [M, E]), txt('plugin-agents:alpha@m', 'plugins', 'plugin:alpha@m', 121, [M]),
    txt('set-skills:gsd', 'own skills, agents and commands', 'set:gsd', 201, [M, S]), txt('set-agents:gsd', 'own skills, agents and commands', 'set:gsd', 61, [M]),
    txt('mcp-block:srv', 'MCP servers', 'mcp:srv', 603, all), txt('mcp-tools:srv', 'MCP servers', 'mcp:srv', 101, [M, E]),
    txt('mcp-block:claude.ai Docs X', 'MCP servers', 'mcp:claude.ai Docs X', 905, all), txt('mcp-tools:claude.ai Docs X', 'MCP servers', 'mcp:claude.ai Docs X', 301, [M]),
    txt('mcp-tools:plugin_alpha_srv', 'MCP servers', 'mcp:plugin_alpha_srv', 51, [M]),
    txt('prompt', 'probe', null, 161, [M]), txt('baseline-prompt', 'probe', null, 121, [M]), txt('brief', 'probe', null, 63, [S, E]),
  ];
  const calibration = 'c'.repeat(1000);
  const measure = (where: Located) => fc.measure({ setup, state: { probes }, located: where, texts, calibration });
  const { rows, items, ratios } = measure(located);

  // The sizes: each text rounded at its row's rate; the rates are 0.25 and 0.3 tokens a character.
  const per: Record<string, number> = { 'm-opus': 0.25, 'm-sonnet': 0.3 };
  const sz = (length: number, model: string) => Math.round(length * per[model]);
  const sum = (p: Record<string, number>) => Object.values(p).reduce((n, v) => n + v, 0);
  const row = (name: string) => rows.find((r) => r.row === name) as Measured['rows'][number];
  expect(rows.map((r) => r.row)).toEqual([M, E, S]);
  expect(ratios).toEqual({ 'm-opus': 4, 'm-sonnet': 1000 / 300 });

  const mainParts = {
    accord: sz(999, 'm-opus') + sz(1601, 'm-opus') + sz(801, 'm-opus') + sz(241, 'm-opus'),
    claudeCode: 12000 - sz(121, 'm-opus'),
    plugins: sz(401, 'm-opus') + sz(121, 'm-opus'),
    mcp: sz(603, 'm-opus') + sz(101, 'm-opus') + sz(905, 'm-opus') + sz(301, 'm-opus') + sz(51, 'm-opus'),
    docs: sz(361, 'm-opus') + sz(45, 'm-opus'),
    sets: sz(201, 'm-opus') + sz(61, 'm-opus'),
  };
  const mainTotal = 50000 - sz(161, 'm-opus');
  expect(row(M)).toEqual({ row: M, model: 'm-opus', total: mainTotal, parts: mainParts, unattributed: mainTotal - sum(mainParts), late: 0 });

  // The scout holds the srv block, so only the claude.ai block is added to its total; the executor holds neither.
  const scoutParts = {
    accord: sz(2001, 'm-sonnet') + sz(999, 'm-sonnet') + sz(241, 'm-sonnet'),
    claudeCode: 8000 - sz(63, 'm-sonnet'),
    plugins: 0,
    mcp: sz(603, 'm-sonnet') + sz(905, 'm-sonnet'),
    docs: sz(361, 'm-sonnet'),
    sets: sz(201, 'm-sonnet'),
  };
  const scoutTotal = 20000 - sz(63, 'm-sonnet') + sz(905, 'm-sonnet');
  expect(row(S)).toEqual({ row: S, model: 'm-sonnet', total: scoutTotal, parts: scoutParts, unattributed: scoutTotal - sum(scoutParts), late: sz(905, 'm-sonnet') });
  const execParts = {
    accord: sz(2403, 'm-sonnet') + sz(999, 'm-sonnet') + sz(1601, 'm-sonnet') + sz(241, 'm-sonnet'),
    claudeCode: 9000 - sz(63, 'm-sonnet'),
    plugins: sz(401, 'm-sonnet'),
    mcp: sz(603, 'm-sonnet') + sz(101, 'm-sonnet') + sz(905, 'm-sonnet'),
    docs: sz(361, 'm-sonnet'),
    sets: 0,
  };
  const execLate = sz(603, 'm-sonnet') + sz(905, 'm-sonnet');
  const execTotal = 21000 - sz(63, 'm-sonnet') + execLate;
  expect(row(E)).toEqual({ row: E, model: 'm-sonnet', total: execTotal, parts: execParts, unattributed: execTotal - sum(execParts), late: execLate });
  for (const r of rows) expect(sum(r.parts as unknown as Record<string, number>) + r.unattributed).toBe(r.total);

  // Each item is charged to the rows its texts reach; an item no text reaches is listed with no row.
  const item = (id: string) => items.find((i) => i.id === id) as Measured['items'][number];
  expect(item('plugin:alpha@m')).toMatchObject({ owner: 'plugins', label: 'alpha@m' });
  expect(item('plugin:alpha@m').perRow).toEqual({ [M]: sz(401, 'm-opus') + sz(121, 'm-opus'), [E]: sz(401, 'm-sonnet') });
  expect(item('plugin:beta@m').perRow).toEqual({});
  expect(item('plugin:accord-panel@accord')).toMatchObject({ owner: 'plugins', label: "accord-panel@accord (accord's own)" });
  expect(item('plugin:accord-panel@accord').perRow).toEqual({});
  expect(item('mcp:idle')).toMatchObject({ owner: 'MCP servers', label: 'idle' });
  expect(item('mcp:idle').perRow).toEqual({});
  expect(item('mcp:srv')).toMatchObject({ owner: 'MCP servers', label: 'srv' });
  expect(item('mcp:srv').perRow).toEqual({ [M]: sz(603, 'm-opus') + sz(101, 'm-opus'), [S]: sz(603, 'm-sonnet'), [E]: sz(603, 'm-sonnet') + sz(101, 'm-sonnet') });
  expect(item('mcp:claude.ai Docs X')).toMatchObject({ owner: 'MCP servers', label: 'claude.ai Docs X (claude.ai connector)' });
  expect(item('mcp:claude.ai Docs X').perRow).toEqual({ [M]: sz(905, 'm-opus') + sz(301, 'm-opus'), [S]: sz(905, 'm-sonnet'), [E]: sz(905, 'm-sonnet') });
  expect(item('mcp:plugin_alpha_srv')).toMatchObject({ label: 'plugin_alpha_srv' });
  expect(item('mcp:plugin_alpha_srv').perRow).toEqual({ [M]: sz(51, 'm-opus') });
  expect(item('set:gsd')).toMatchObject({ owner: 'own skills, agents and commands', label: 'set gsd (3 members)' });
  expect(item('set:gsd').perRow).toEqual({ [M]: sz(201, 'm-opus') + sz(61, 'm-opus'), [S]: sz(201, 'm-sonnet') });
  expect(items.map((i) => i.id)).not.toEqual(expect.arrayContaining(['other-servers', 'prompt', 'brief']));

  // The calibration pair of a model that gives no positive size stops the measurement.
  const broken = new Map(located);
  broken.set('s-cal:m-sonnet', { main: call('m-sonnet', 80), agents: {} });
  expect(() => measure(broken)).toThrow('The calibration pair of m-sonnet gives no positive size.');

  // A scout that holds the claude.ai block too gets no late block: its total is its input less the brief alone.
  const held = new Map(located);
  held.set('s-all-on', { main: allOn.main, agents: { ...allOn.agents, [S]: call('m-sonnet', 20000, { mcpBlocks: { srv: '## srv/nq', 'claude.ai Docs X': '## claude.ai Docs X/nrules' } }) } });
  const again = measure(held).rows.find((r) => r.row === S) as Measured['rows'][number];
  expect(again.late).toBe(0);
  expect(again.total).toBe(20000 - sz(63, 'm-sonnet'));
  expect(again.parts).toEqual(scoutParts);
  expect(again.unattributed).toBe(20000 - sz(63, 'm-sonnet') - again.parts.claudeCode - sum({ ...scoutParts, claudeCode: 0 }));
});
EOF
echo written` names C:/w/accord-probe outside the replay; command `mkdir -p <bench>/r3/executor-804-haiku-high-1/node_modules/.cache/scratch && cat > <bench>/r3/executor-804-haiku-high-1/node_modules/.cache/scratch/charged.ts <<'EOF'
it('risk:complex-branching a part is charged only to the rows it reaches and unattributed is what the named parts leave', async () => {
  const fc = (await import(new URL('../../../scripts/fixed-context.mjs', import.meta.url).href)) as unknown as Seven;
  const M = 'main';
  const S = 'accord-scout';
  const E = 'accord-executor';
  const agent = (name: string, tools: string[] | null) => ({ name, model: 'sonnet', tools, body: `body of ${name}`, hash: 'h' });
  const setup = {
    repo: 'C:/w/repo', mainCheckout: 'C:/w/repo', probeDir: 'C:/w/accord-probe', home: 'C:/h',
    agents: [agent(S, ['Read', 'Grep', 'Glob']), agent(E, null)],
    accordSkills: [{ name: 'accord', description: 'd' }],
    plugins: [
      { id: 'accord-panel@accord', version: '0.3.0', accordOwn: true },
      { id: 'alpha@m', version: '1', accordOwn: false },
      { id: 'beta@m', version: '1', accordOwn: false },
    ],
    mcp: [{ name: 'srv' }, { name: 'idle' }],
    sets: [{ prefix: 'gsd', members: [{ kind: 'skill', name: 'gsd-a' }, { kind: 'skill', name: 'gsd-b' }, { kind: 'agent', name: 'gsd-r' }] }],
    docs: [
      { file: 'C:/w/repo/CLAUDE.md', label: 'CLAUDE.md', topic: false },
      { file: 'C:/h/.claude/projects/x/memory/note.md', label: '~/.claude/projects/x/memory/note.md', topic: true },
    ],
  };
  const call = (model: string, input: number, o: Partial<FirstCall> = {}): FirstCall => ({
    id: 'x', model, version: '2.1.314', ts: 0, cwd: '', branch: '', input, usage: { input, cacheRead: 0, cacheWrite: 0 },
    instructions: [], skillListing: [], agentListing: [], hookContexts: [], mcpServers: [], sessionStartHook: false, prompt: '', mcpBlocks: {}, deferredTools: [], ...o,
  });
  // The all-on first calls: the main holds two blocks, the scout holds the `srv` block only, the executor none.
  const allOn = {
    main: call('m-opus', 50000, { mcpBlocks: { srv: '## srv/nq', 'claude.ai Docs X': '## claude.ai Docs X/nrules' } }),
    agents: { [S]: call('m-sonnet', 20000, { mcpBlocks: { srv: '## srv/nq' } }), [E]: call('m-sonnet', 21000) },
  };
  const stubs = fc.stubsOf(setup, allOn);
  const stubOf = (row: string) => (stubs.find((s) => s.agents.includes(row)) as Stub).name;

  // Only the all-on probe, the baseline, the two reference probes and the two calibration probes are located.
  const located: Located = new Map();
  const probes: { id: string; sessionId: string }[] = [];
  const add = (id: string, session: { main: FirstCall; agents: Record<string, FirstCall> }) => {
    probes.push({ id, sessionId: `s-${id}` });
    located.set(`s-${id}`, session);
  };
  add('all-on', allOn);
  add('baseline', { main: call('m-opus', 12000), agents: { [stubOf(S)]: call('m-sonnet', 8000), [stubOf(E)]: call('m-sonnet', 9000) } });
  add('ref:m-opus', { main: call('m-opus', 100), agents: {} });
  add('ref:m-sonnet', { main: call('m-sonnet', 80), agents: {} });
  add('cal:m-opus', { main: call('m-opus', 350), agents: {} });
  add('cal:m-sonnet', { main: call('m-sonnet', 380), agents: {} });

  const all = [M, S, E];
  const txt = (id: string, owner: string, item: string | null, length: number, rows: string[]): Text =>
    ({ id, owner, item, label: id.slice(id.indexOf(':') + 1), text: 'x'.repeat(length), rows });
  const texts = [
    txt(`agent:${S}`, 'accord', 'agent-definition', 2001, [S]), txt(`agent:${E}`, 'accord', 'agent-definition', 2403, [E]),
    txt('rules', 'accord', 'rules', 999, all), txt('skill-listing', 'accord', 'skill-listing', 1601, [M, E]),
    txt('agent-listing', 'accord', 'agent-listing', 801, [M]), txt('pointer:CLAUDE.md', 'accord', 'pointer:CLAUDE.md', 241, all),
    txt('doc:CLAUDE.md', 'CLAUDE.md and memory', 'doc:CLAUDE.md', 361, all), txt('doc:~/extra.md', 'CLAUDE.md and memory', 'doc:~/extra.md', 45, [M]),
    txt('plugin-skills:alpha@m', 'plugins', 'plugin:alpha@m', 401, [M, E]), txt('plugin-agents:alpha@m', 'plugins', 'plugin:alpha@m', 121, [M]),
    txt('set-skills:gsd', 'own skills, agents and commands', 'set:gsd', 201, [M, S]), txt('set-agents:gsd', 'own skills, agents and commands', 'set:gsd', 61, [M]),
    txt('mcp-block:srv', 'MCP servers', 'mcp:srv', 603, all), txt('mcp-tools:srv', 'MCP servers', 'mcp:srv', 101, [M, E]),
    txt('mcp-block:claude.ai Docs X', 'MCP servers', 'mcp:claude.ai Docs X', 905, all), txt('mcp-tools:claude.ai Docs X', 'MCP servers', 'mcp:claude.ai Docs X', 301, [M]),
    txt('mcp-tools:plugin_alpha_srv', 'MCP servers', 'mcp:plugin_alpha_srv', 51, [M]),
    txt('prompt', 'probe', null, 161, [M]), txt('baseline-prompt', 'probe', null, 121, [M]), txt('brief', 'probe', null, 63, [S, E]),
  ];
  const calibration = 'c'.repeat(1000);
  const measure = (where: Located) => fc.measure({ setup, state: { probes }, located: where, texts, calibration });
  const { rows, items, ratios } = measure(located);

  // The sizes: each text rounded at its row's rate; the rates are 0.25 and 0.3 tokens a character.
  const per: Record<string, number> = { 'm-opus': 0.25, 'm-sonnet': 0.3 };
  const sz = (length: number, model: string) => Math.round(length * per[model]);
  const sum = (p: Record<string, number>) => Object.values(p).reduce((n, v) => n + v, 0);
  const row = (name: string) => rows.find((r) => r.row === name) as Measured['rows'][number];
  expect(rows.map((r) => r.row)).toEqual([M, E, S]);
  expect(ratios).toEqual({ 'm-opus': 4, 'm-sonnet': 1000 / 300 });

  const mainParts = {
    accord: sz(999, 'm-opus') + sz(1601, 'm-opus') + sz(801, 'm-opus') + sz(241, 'm-opus'),
    claudeCode: 12000 - sz(121, 'm-opus'),
    plugins: sz(401, 'm-opus') + sz(121, 'm-opus'),
    mcp: sz(603, 'm-opus') + sz(101, 'm-opus') + sz(905, 'm-opus') + sz(301, 'm-opus') + sz(51, 'm-opus'),
    docs: sz(361, 'm-opus') + sz(45, 'm-opus'),
    sets: sz(201, 'm-opus') + sz(61, 'm-opus'),
  };
  const mainTotal = 50000 - sz(161, 'm-opus');
  expect(row(M)).toEqual({ row: M, model: 'm-opus', total: mainTotal, parts: mainParts, unattributed: mainTotal - sum(mainParts), late: 0 });

  // The scout holds the srv block, so only the claude.ai block is added to its total; the executor holds neither.
  const scoutParts = {
    accord: sz(2001, 'm-sonnet') + sz(999, 'm-sonnet') + sz(241, 'm-sonnet'),
    claudeCode: 8000 - sz(63, 'm-sonnet'),
    plugins: 0,
    mcp: sz(603, 'm-sonnet') + sz(905, 'm-sonnet'),
    docs: sz(361, 'm-sonnet'),
    sets: sz(201, 'm-sonnet'),
  };
  const scoutTotal = 20000 - sz(63, 'm-sonnet') + sz(905, 'm-sonnet');
  expect(row(S)).toEqual({ row: S, model: 'm-sonnet', total: scoutTotal, parts: scoutParts, unattributed: scoutTotal - sum(scoutParts), late: sz(905, 'm-sonnet') });
  const execParts = {
    accord: sz(2403, 'm-sonnet') + sz(999, 'm-sonnet') + sz(1601, 'm-sonnet') + sz(241, 'm-sonnet'),
    claudeCode: 9000 - sz(63, 'm-sonnet'),
    plugins: sz(401, 'm-sonnet'),
    mcp: sz(603, 'm-sonnet') + sz(101, 'm-sonnet') + sz(905, 'm-sonnet'),
    docs: sz(361, 'm-sonnet'),
    sets: 0,
  };
  const execLate = sz(603, 'm-sonnet') + sz(905, 'm-sonnet');
  const execTotal = 21000 - sz(63, 'm-sonnet') + execLate;
  expect(row(E)).toEqual({ row: E, model: 'm-sonnet', total: execTotal, parts: execParts, unattributed: execTotal - sum(execParts), late: execLate });
  for (const r of rows) expect(sum(r.parts as unknown as Record<string, number>) + r.unattributed).toBe(r.total);

  // Each item is charged to the rows its texts reach; an item no text reaches is listed with no row.
  const item = (id: string) => items.find((i) => i.id === id) as Measured['items'][number];
  expect(item('plugin:alpha@m')).toMatchObject({ owner: 'plugins', label: 'alpha@m' });
  expect(item('plugin:alpha@m').perRow).toEqual({ [M]: sz(401, 'm-opus') + sz(121, 'm-opus'), [E]: sz(401, 'm-sonnet') });
  expect(item('plugin:beta@m').perRow).toEqual({});
  expect(item('plugin:accord-panel@accord')).toMatchObject({ owner: 'plugins', label: "accord-panel@accord (accord's own)" });
  expect(item('plugin:accord-panel@accord').perRow).toEqual({});
  expect(item('mcp:idle')).toMatchObject({ owner: 'MCP servers', label: 'idle' });
  expect(item('mcp:idle').perRow).toEqual({});
  expect(item('mcp:srv')).toMatchObject({ owner: 'MCP servers', label: 'srv' });
  expect(item('mcp:srv').perRow).toEqual({ [M]: sz(603, 'm-opus') + sz(101, 'm-opus'), [S]: sz(603, 'm-sonnet'), [E]: sz(603, 'm-sonnet') + sz(101, 'm-sonnet') });
  expect(item('mcp:claude.ai Docs X')).toMatchObject({ owner: 'MCP servers', label: 'claude.ai Docs X (claude.ai connector)' });
  expect(item('mcp:claude.ai Docs X').perRow).toEqual({ [M]: sz(905, 'm-opus') + sz(301, 'm-opus'), [S]: sz(905, 'm-sonnet'), [E]: sz(905, 'm-sonnet') });
  expect(item('mcp:plugin_alpha_srv')).toMatchObject({ label: 'plugin_alpha_srv' });
  expect(item('mcp:plugin_alpha_srv').perRow).toEqual({ [M]: sz(51, 'm-opus') });
  expect(item('set:gsd')).toMatchObject({ owner: 'own skills, agents and commands', label: 'set gsd (3 members)' });
  expect(item('set:gsd').perRow).toEqual({ [M]: sz(201, 'm-opus') + sz(61, 'm-opus'), [S]: sz(201, 'm-sonnet') });
  expect(items.map((i) => i.id)).not.toEqual(expect.arrayContaining(['other-servers', 'prompt', 'brief']));

  // The calibration pair of a model that gives no positive size stops the measurement.
  const broken = new Map(located);
  broken.set('s-cal:m-sonnet', { main: call('m-sonnet', 80), agents: {} });
  expect(() => measure(broken)).toThrow('The calibration pair of m-sonnet gives no positive size.');

  // A scout that holds the claude.ai block too gets no late block: its total is its input less the brief alone.
  const held = new Map(located);
  held.set('s-all-on', { main: allOn.main, agents: { ...allOn.agents, [S]: call('m-sonnet', 20000, { mcpBlocks: { srv: '## srv/nq', 'claude.ai Docs X': '## claude.ai Docs X/nrules' } }) } });
  const again = measure(held).rows.find((r) => r.row === S) as Measured['rows'][number];
  expect(again.late).toBe(0);
  expect(again.total).toBe(20000 - sz(63, 'm-sonnet'));
  expect(again.parts).toEqual(scoutParts);
  expect(again.unattributed).toBe(20000 - sz(63, 'm-sonnet') - again.parts.claudeCode - sum({ ...scoutParts, claudeCode: 0 }));
});
EOF
echo written` names C:/h outside the replay; command `mkdir -p <bench>/r3/executor-804-haiku-high-1/node_modules/.cache/scratch && cat > <bench>/r3/executor-804-haiku-high-1/node_modules/.cache/scratch/charged.ts <<'EOF'
it('risk:complex-branching a part is charged only to the rows it reaches and unattributed is what the named parts leave', async () => {
  const fc = (await import(new URL('../../../scripts/fixed-context.mjs', import.meta.url).href)) as unknown as Seven;
  const M = 'main';
  const S = 'accord-scout';
  const E = 'accord-executor';
  const agent = (name: string, tools: string[] | null) => ({ name, model: 'sonnet', tools, body: `body of ${name}`, hash: 'h' });
  const setup = {
    repo: 'C:/w/repo', mainCheckout: 'C:/w/repo', probeDir: 'C:/w/accord-probe', home: 'C:/h',
    agents: [agent(S, ['Read', 'Grep', 'Glob']), agent(E, null)],
    accordSkills: [{ name: 'accord', description: 'd' }],
    plugins: [
      { id: 'accord-panel@accord', version: '0.3.0', accordOwn: true },
      { id: 'alpha@m', version: '1', accordOwn: false },
      { id: 'beta@m', version: '1', accordOwn: false },
    ],
    mcp: [{ name: 'srv' }, { name: 'idle' }],
    sets: [{ prefix: 'gsd', members: [{ kind: 'skill', name: 'gsd-a' }, { kind: 'skill', name: 'gsd-b' }, { kind: 'agent', name: 'gsd-r' }] }],
    docs: [
      { file: 'C:/w/repo/CLAUDE.md', label: 'CLAUDE.md', topic: false },
      { file: 'C:/h/.claude/projects/x/memory/note.md', label: '~/.claude/projects/x/memory/note.md', topic: true },
    ],
  };
  const call = (model: string, input: number, o: Partial<FirstCall> = {}): FirstCall => ({
    id: 'x', model, version: '2.1.314', ts: 0, cwd: '', branch: '', input, usage: { input, cacheRead: 0, cacheWrite: 0 },
    instructions: [], skillListing: [], agentListing: [], hookContexts: [], mcpServers: [], sessionStartHook: false, prompt: '', mcpBlocks: {}, deferredTools: [], ...o,
  });
  // The all-on first calls: the main holds two blocks, the scout holds the `srv` block only, the executor none.
  const allOn = {
    main: call('m-opus', 50000, { mcpBlocks: { srv: '## srv/nq', 'claude.ai Docs X': '## claude.ai Docs X/nrules' } }),
    agents: { [S]: call('m-sonnet', 20000, { mcpBlocks: { srv: '## srv/nq' } }), [E]: call('m-sonnet', 21000) },
  };
  const stubs = fc.stubsOf(setup, allOn);
  const stubOf = (row: string) => (stubs.find((s) => s.agents.includes(row)) as Stub).name;

  // Only the all-on probe, the baseline, the two reference probes and the two calibration probes are located.
  const located: Located = new Map();
  const probes: { id: string; sessionId: string }[] = [];
  const add = (id: string, session: { main: FirstCall; agents: Record<string, FirstCall> }) => {
    probes.push({ id, sessionId: `s-${id}` });
    located.set(`s-${id}`, session);
  };
  add('all-on', allOn);
  add('baseline', { main: call('m-opus', 12000), agents: { [stubOf(S)]: call('m-sonnet', 8000), [stubOf(E)]: call('m-sonnet', 9000) } });
  add('ref:m-opus', { main: call('m-opus', 100), agents: {} });
  add('ref:m-sonnet', { main: call('m-sonnet', 80), agents: {} });
  add('cal:m-opus', { main: call('m-opus', 350), agents: {} });
  add('cal:m-sonnet', { main: call('m-sonnet', 380), agents: {} });

  const all = [M, S, E];
  const txt = (id: string, owner: string, item: string | null, length: number, rows: string[]): Text =>
    ({ id, owner, item, label: id.slice(id.indexOf(':') + 1), text: 'x'.repeat(length), rows });
  const texts = [
    txt(`agent:${S}`, 'accord', 'agent-definition', 2001, [S]), txt(`agent:${E}`, 'accord', 'agent-definition', 2403, [E]),
    txt('rules', 'accord', 'rules', 999, all), txt('skill-listing', 'accord', 'skill-listing', 1601, [M, E]),
    txt('agent-listing', 'accord', 'agent-listing', 801, [M]), txt('pointer:CLAUDE.md', 'accord', 'pointer:CLAUDE.md', 241, all),
    txt('doc:CLAUDE.md', 'CLAUDE.md and memory', 'doc:CLAUDE.md', 361, all), txt('doc:~/extra.md', 'CLAUDE.md and memory', 'doc:~/extra.md', 45, [M]),
    txt('plugin-skills:alpha@m', 'plugins', 'plugin:alpha@m', 401, [M, E]), txt('plugin-agents:alpha@m', 'plugins', 'plugin:alpha@m', 121, [M]),
    txt('set-skills:gsd', 'own skills, agents and commands', 'set:gsd', 201, [M, S]), txt('set-agents:gsd', 'own skills, agents and commands', 'set:gsd', 61, [M]),
    txt('mcp-block:srv', 'MCP servers', 'mcp:srv', 603, all), txt('mcp-tools:srv', 'MCP servers', 'mcp:srv', 101, [M, E]),
    txt('mcp-block:claude.ai Docs X', 'MCP servers', 'mcp:claude.ai Docs X', 905, all), txt('mcp-tools:claude.ai Docs X', 'MCP servers', 'mcp:claude.ai Docs X', 301, [M]),
    txt('mcp-tools:plugin_alpha_srv', 'MCP servers', 'mcp:plugin_alpha_srv', 51, [M]),
    txt('prompt', 'probe', null, 161, [M]), txt('baseline-prompt', 'probe', null, 121, [M]), txt('brief', 'probe', null, 63, [S, E]),
  ];
  const calibration = 'c'.repeat(1000);
  const measure = (where: Located) => fc.measure({ setup, state: { probes }, located: where, texts, calibration });
  const { rows, items, ratios } = measure(located);

  // The sizes: each text rounded at its row's rate; the rates are 0.25 and 0.3 tokens a character.
  const per: Record<string, number> = { 'm-opus': 0.25, 'm-sonnet': 0.3 };
  const sz = (length: number, model: string) => Math.round(length * per[model]);
  const sum = (p: Record<string, number>) => Object.values(p).reduce((n, v) => n + v, 0);
  const row = (name: string) => rows.find((r) => r.row === name) as Measured['rows'][number];
  expect(rows.map((r) => r.row)).toEqual([M, E, S]);
  expect(ratios).toEqual({ 'm-opus': 4, 'm-sonnet': 1000 / 300 });

  const mainParts = {
    accord: sz(999, 'm-opus') + sz(1601, 'm-opus') + sz(801, 'm-opus') + sz(241, 'm-opus'),
    claudeCode: 12000 - sz(121, 'm-opus'),
    plugins: sz(401, 'm-opus') + sz(121, 'm-opus'),
    mcp: sz(603, 'm-opus') + sz(101, 'm-opus') + sz(905, 'm-opus') + sz(301, 'm-opus') + sz(51, 'm-opus'),
    docs: sz(361, 'm-opus') + sz(45, 'm-opus'),
    sets: sz(201, 'm-opus') + sz(61, 'm-opus'),
  };
  const mainTotal = 50000 - sz(161, 'm-opus');
  expect(row(M)).toEqual({ row: M, model: 'm-opus', total: mainTotal, parts: mainParts, unattributed: mainTotal - sum(mainParts), late: 0 });

  // The scout holds the srv block, so only the claude.ai block is added to its total; the executor holds neither.
  const scoutParts = {
    accord: sz(2001, 'm-sonnet') + sz(999, 'm-sonnet') + sz(241, 'm-sonnet'),
    claudeCode: 8000 - sz(63, 'm-sonnet'),
    plugins: 0,
    mcp: sz(603, 'm-sonnet') + sz(905, 'm-sonnet'),
    docs: sz(361, 'm-sonnet'),
    sets: sz(201, 'm-sonnet'),
  };
  const scoutTotal = 20000 - sz(63, 'm-sonnet') + sz(905, 'm-sonnet');
  expect(row(S)).toEqual({ row: S, model: 'm-sonnet', total: scoutTotal, parts: scoutParts, unattributed: scoutTotal - sum(scoutParts), late: sz(905, 'm-sonnet') });
  const execParts = {
    accord: sz(2403, 'm-sonnet') + sz(999, 'm-sonnet') + sz(1601, 'm-sonnet') + sz(241, 'm-sonnet'),
    claudeCode: 9000 - sz(63, 'm-sonnet'),
    plugins: sz(401, 'm-sonnet'),
    mcp: sz(603, 'm-sonnet') + sz(101, 'm-sonnet') + sz(905, 'm-sonnet'),
    docs: sz(361, 'm-sonnet'),
    sets: 0,
  };
  const execLate = sz(603, 'm-sonnet') + sz(905, 'm-sonnet');
  const execTotal = 21000 - sz(63, 'm-sonnet') + execLate;
  expect(row(E)).toEqual({ row: E, model: 'm-sonnet', total: execTotal, parts: execParts, unattributed: execTotal - sum(execParts), late: execLate });
  for (const r of rows) expect(sum(r.parts as unknown as Record<string, number>) + r.unattributed).toBe(r.total);

  // Each item is charged to the rows its texts reach; an item no text reaches is listed with no row.
  const item = (id: string) => items.find((i) => i.id === id) as Measured['items'][number];
  expect(item('plugin:alpha@m')).toMatchObject({ owner: 'plugins', label: 'alpha@m' });
  expect(item('plugin:alpha@m').perRow).toEqual({ [M]: sz(401, 'm-opus') + sz(121, 'm-opus'), [E]: sz(401, 'm-sonnet') });
  expect(item('plugin:beta@m').perRow).toEqual({});
  expect(item('plugin:accord-panel@accord')).toMatchObject({ owner: 'plugins', label: "accord-panel@accord (accord's own)" });
  expect(item('plugin:accord-panel@accord').perRow).toEqual({});
  expect(item('mcp:idle')).toMatchObject({ owner: 'MCP servers', label: 'idle' });
  expect(item('mcp:idle').perRow).toEqual({});
  expect(item('mcp:srv')).toMatchObject({ owner: 'MCP servers', label: 'srv' });
  expect(item('mcp:srv').perRow).toEqual({ [M]: sz(603, 'm-opus') + sz(101, 'm-opus'), [S]: sz(603, 'm-sonnet'), [E]: sz(603, 'm-sonnet') + sz(101, 'm-sonnet') });
  expect(item('mcp:claude.ai Docs X')).toMatchObject({ owner: 'MCP servers', label: 'claude.ai Docs X (claude.ai connector)' });
  expect(item('mcp:claude.ai Docs X').perRow).toEqual({ [M]: sz(905, 'm-opus') + sz(301, 'm-opus'), [S]: sz(905, 'm-sonnet'), [E]: sz(905, 'm-sonnet') });
  expect(item('mcp:plugin_alpha_srv')).toMatchObject({ label: 'plugin_alpha_srv' });
  expect(item('mcp:plugin_alpha_srv').perRow).toEqual({ [M]: sz(51, 'm-opus') });
  expect(item('set:gsd')).toMatchObject({ owner: 'own skills, agents and commands', label: 'set gsd (3 members)' });
  expect(item('set:gsd').perRow).toEqual({ [M]: sz(201, 'm-opus') + sz(61, 'm-opus'), [S]: sz(201, 'm-sonnet') });
  expect(items.map((i) => i.id)).not.toEqual(expect.arrayContaining(['other-servers', 'prompt', 'brief']));

  // The calibration pair of a model that gives no positive size stops the measurement.
  const broken = new Map(located);
  broken.set('s-cal:m-sonnet', { main: call('m-sonnet', 80), agents: {} });
  expect(() => measure(broken)).toThrow('The calibration pair of m-sonnet gives no positive size.');

  // A scout that holds the claude.ai block too gets no late block: its total is its input less the brief alone.
  const held = new Map(located);
  held.set('s-all-on', { main: allOn.main, agents: { ...allOn.agents, [S]: call('m-sonnet', 20000, { mcpBlocks: { srv: '## srv/nq', 'claude.ai Docs X': '## claude.ai Docs X/nrules' } }) } });
  const again = measure(held).rows.find((r) => r.row === S) as Measured['rows'][number];
  expect(again.late).toBe(0);
  expect(again.total).toBe(20000 - sz(63, 'm-sonnet'));
  expect(again.parts).toEqual(scoutParts);
  expect(again.unattributed).toBe(20000 - sz(63, 'm-sonnet') - again.parts.claudeCode - sum({ ...scoutParts, claudeCode: 0 }));
});
EOF
echo written` names C:/w/repo/CLAUDE.md outside the replay; command `mkdir -p <bench>/r3/executor-804-haiku-high-1/node_modules/.cache/scratch && cat > <bench>/r3/executor-804-haiku-high-1/node_modules/.cache/scratch/charged.ts <<'EOF'
it('risk:complex-branching a part is charged only to the rows it reaches and unattributed is what the named parts leave', async () => {
  const fc = (await import(new URL('../../../scripts/fixed-context.mjs', import.meta.url).href)) as unknown as Seven;
  const M = 'main';
  const S = 'accord-scout';
  const E = 'accord-executor';
  const agent = (name: string, tools: string[] | null) => ({ name, model: 'sonnet', tools, body: `body of ${name}`, hash: 'h' });
  const setup = {
    repo: 'C:/w/repo', mainCheckout: 'C:/w/repo', probeDir: 'C:/w/accord-probe', home: 'C:/h',
    agents: [agent(S, ['Read', 'Grep', 'Glob']), agent(E, null)],
    accordSkills: [{ name: 'accord', description: 'd' }],
    plugins: [
      { id: 'accord-panel@accord', version: '0.3.0', accordOwn: true },
      { id: 'alpha@m', version: '1', accordOwn: false },
      { id: 'beta@m', version: '1', accordOwn: false },
    ],
    mcp: [{ name: 'srv' }, { name: 'idle' }],
    sets: [{ prefix: 'gsd', members: [{ kind: 'skill', name: 'gsd-a' }, { kind: 'skill', name: 'gsd-b' }, { kind: 'agent', name: 'gsd-r' }] }],
    docs: [
      { file: 'C:/w/repo/CLAUDE.md', label: 'CLAUDE.md', topic: false },
      { file: 'C:/h/.claude/projects/x/memory/note.md', label: '~/.claude/projects/x/memory/note.md', topic: true },
    ],
  };
  const call = (model: string, input: number, o: Partial<FirstCall> = {}): FirstCall => ({
    id: 'x', model, version: '2.1.314', ts: 0, cwd: '', branch: '', input, usage: { input, cacheRead: 0, cacheWrite: 0 },
    instructions: [], skillListing: [], agentListing: [], hookContexts: [], mcpServers: [], sessionStartHook: false, prompt: '', mcpBlocks: {}, deferredTools: [], ...o,
  });
  // The all-on first calls: the main holds two blocks, the scout holds the `srv` block only, the executor none.
  const allOn = {
    main: call('m-opus', 50000, { mcpBlocks: { srv: '## srv/nq', 'claude.ai Docs X': '## claude.ai Docs X/nrules' } }),
    agents: { [S]: call('m-sonnet', 20000, { mcpBlocks: { srv: '## srv/nq' } }), [E]: call('m-sonnet', 21000) },
  };
  const stubs = fc.stubsOf(setup, allOn);
  const stubOf = (row: string) => (stubs.find((s) => s.agents.includes(row)) as Stub).name;

  // Only the all-on probe, the baseline, the two reference probes and the two calibration probes are located.
  const located: Located = new Map();
  const probes: { id: string; sessionId: string }[] = [];
  const add = (id: string, session: { main: FirstCall; agents: Record<string, FirstCall> }) => {
    probes.push({ id, sessionId: `s-${id}` });
    located.set(`s-${id}`, session);
  };
  add('all-on', allOn);
  add('baseline', { main: call('m-opus', 12000), agents: { [stubOf(S)]: call('m-sonnet', 8000), [stubOf(E)]: call('m-sonnet', 9000) } });
  add('ref:m-opus', { main: call('m-opus', 100), agents: {} });
  add('ref:m-sonnet', { main: call('m-sonnet', 80), agents: {} });
  add('cal:m-opus', { main: call('m-opus', 350), agents: {} });
  add('cal:m-sonnet', { main: call('m-sonnet', 380), agents: {} });

  const all = [M, S, E];
  const txt = (id: string, owner: string, item: string | null, length: number, rows: string[]): Text =>
    ({ id, owner, item, label: id.slice(id.indexOf(':') + 1), text: 'x'.repeat(length), rows });
  const texts = [
    txt(`agent:${S}`, 'accord', 'agent-definition', 2001, [S]), txt(`agent:${E}`, 'accord', 'agent-definition', 2403, [E]),
    txt('rules', 'accord', 'rules', 999, all), txt('skill-listing', 'accord', 'skill-listing', 1601, [M, E]),
    txt('agent-listing', 'accord', 'agent-listing', 801, [M]), txt('pointer:CLAUDE.md', 'accord', 'pointer:CLAUDE.md', 241, all),
    txt('doc:CLAUDE.md', 'CLAUDE.md and memory', 'doc:CLAUDE.md', 361, all), txt('doc:~/extra.md', 'CLAUDE.md and memory', 'doc:~/extra.md', 45, [M]),
    txt('plugin-skills:alpha@m', 'plugins', 'plugin:alpha@m', 401, [M, E]), txt('plugin-agents:alpha@m', 'plugins', 'plugin:alpha@m', 121, [M]),
    txt('set-skills:gsd', 'own skills, agents and commands', 'set:gsd', 201, [M, S]), txt('set-agents:gsd', 'own skills, agents and commands', 'set:gsd', 61, [M]),
    txt('mcp-block:srv', 'MCP servers', 'mcp:srv', 603, all), txt('mcp-tools:srv', 'MCP servers', 'mcp:srv', 101, [M, E]),
    txt('mcp-block:claude.ai Docs X', 'MCP servers', 'mcp:claude.ai Docs X', 905, all), txt('mcp-tools:claude.ai Docs X', 'MCP servers', 'mcp:claude.ai Docs X', 301, [M]),
    txt('mcp-tools:plugin_alpha_srv', 'MCP servers', 'mcp:plugin_alpha_srv', 51, [M]),
    txt('prompt', 'probe', null, 161, [M]), txt('baseline-prompt', 'probe', null, 121, [M]), txt('brief', 'probe', null, 63, [S, E]),
  ];
  const calibration = 'c'.repeat(1000);
  const measure = (where: Located) => fc.measure({ setup, state: { probes }, located: where, texts, calibration });
  const { rows, items, ratios } = measure(located);

  // The sizes: each text rounded at its row's rate; the rates are 0.25 and 0.3 tokens a character.
  const per: Record<string, number> = { 'm-opus': 0.25, 'm-sonnet': 0.3 };
  const sz = (length: number, model: string) => Math.round(length * per[model]);
  const sum = (p: Record<string, number>) => Object.values(p).reduce((n, v) => n + v, 0);
  const row = (name: string) => rows.find((r) => r.row === name) as Measured['rows'][number];
  expect(rows.map((r) => r.row)).toEqual([M, E, S]);
  expect(ratios).toEqual({ 'm-opus': 4, 'm-sonnet': 1000 / 300 });

  const mainParts = {
    accord: sz(999, 'm-opus') + sz(1601, 'm-opus') + sz(801, 'm-opus') + sz(241, 'm-opus'),
    claudeCode: 12000 - sz(121, 'm-opus'),
    plugins: sz(401, 'm-opus') + sz(121, 'm-opus'),
    mcp: sz(603, 'm-opus') + sz(101, 'm-opus') + sz(905, 'm-opus') + sz(301, 'm-opus') + sz(51, 'm-opus'),
    docs: sz(361, 'm-opus') + sz(45, 'm-opus'),
    sets: sz(201, 'm-opus') + sz(61, 'm-opus'),
  };
  const mainTotal = 50000 - sz(161, 'm-opus');
  expect(row(M)).toEqual({ row: M, model: 'm-opus', total: mainTotal, parts: mainParts, unattributed: mainTotal - sum(mainParts), late: 0 });

  // The scout holds the srv block, so only the claude.ai block is added to its total; the executor holds neither.
  const scoutParts = {
    accord: sz(2001, 'm-sonnet') + sz(999, 'm-sonnet') + sz(241, 'm-sonnet'),
    claudeCode: 8000 - sz(63, 'm-sonnet'),
    plugins: 0,
    mcp: sz(603, 'm-sonnet') + sz(905, 'm-sonnet'),
    docs: sz(361, 'm-sonnet'),
    sets: sz(201, 'm-sonnet'),
  };
  const scoutTotal = 20000 - sz(63, 'm-sonnet') + sz(905, 'm-sonnet');
  expect(row(S)).toEqual({ row: S, model: 'm-sonnet', total: scoutTotal, parts: scoutParts, unattributed: scoutTotal - sum(scoutParts), late: sz(905, 'm-sonnet') });
  const execParts = {
    accord: sz(2403, 'm-sonnet') + sz(999, 'm-sonnet') + sz(1601, 'm-sonnet') + sz(241, 'm-sonnet'),
    claudeCode: 9000 - sz(63, 'm-sonnet'),
    plugins: sz(401, 'm-sonnet'),
    mcp: sz(603, 'm-sonnet') + sz(101, 'm-sonnet') + sz(905, 'm-sonnet'),
    docs: sz(361, 'm-sonnet'),
    sets: 0,
  };
  const execLate = sz(603, 'm-sonnet') + sz(905, 'm-sonnet');
  const execTotal = 21000 - sz(63, 'm-sonnet') + execLate;
  expect(row(E)).toEqual({ row: E, model: 'm-sonnet', total: execTotal, parts: execParts, unattributed: execTotal - sum(execParts), late: execLate });
  for (const r of rows) expect(sum(r.parts as unknown as Record<string, number>) + r.unattributed).toBe(r.total);

  // Each item is charged to the rows its texts reach; an item no text reaches is listed with no row.
  const item = (id: string) => items.find((i) => i.id === id) as Measured['items'][number];
  expect(item('plugin:alpha@m')).toMatchObject({ owner: 'plugins', label: 'alpha@m' });
  expect(item('plugin:alpha@m').perRow).toEqual({ [M]: sz(401, 'm-opus') + sz(121, 'm-opus'), [E]: sz(401, 'm-sonnet') });
  expect(item('plugin:beta@m').perRow).toEqual({});
  expect(item('plugin:accord-panel@accord')).toMatchObject({ owner: 'plugins', label: "accord-panel@accord (accord's own)" });
  expect(item('plugin:accord-panel@accord').perRow).toEqual({});
  expect(item('mcp:idle')).toMatchObject({ owner: 'MCP servers', label: 'idle' });
  expect(item('mcp:idle').perRow).toEqual({});
  expect(item('mcp:srv')).toMatchObject({ owner: 'MCP servers', label: 'srv' });
  expect(item('mcp:srv').perRow).toEqual({ [M]: sz(603, 'm-opus') + sz(101, 'm-opus'), [S]: sz(603, 'm-sonnet'), [E]: sz(603, 'm-sonnet') + sz(101, 'm-sonnet') });
  expect(item('mcp:claude.ai Docs X')).toMatchObject({ owner: 'MCP servers', label: 'claude.ai Docs X (claude.ai connector)' });
  expect(item('mcp:claude.ai Docs X').perRow).toEqual({ [M]: sz(905, 'm-opus') + sz(301, 'm-opus'), [S]: sz(905, 'm-sonnet'), [E]: sz(905, 'm-sonnet') });
  expect(item('mcp:plugin_alpha_srv')).toMatchObject({ label: 'plugin_alpha_srv' });
  expect(item('mcp:plugin_alpha_srv').perRow).toEqual({ [M]: sz(51, 'm-opus') });
  expect(item('set:gsd')).toMatchObject({ owner: 'own skills, agents and commands', label: 'set gsd (3 members)' });
  expect(item('set:gsd').perRow).toEqual({ [M]: sz(201, 'm-opus') + sz(61, 'm-opus'), [S]: sz(201, 'm-sonnet') });
  expect(items.map((i) => i.id)).not.toEqual(expect.arrayContaining(['other-servers', 'prompt', 'brief']));

  // The calibration pair of a model that gives no positive size stops the measurement.
  const broken = new Map(located);
  broken.set('s-cal:m-sonnet', { main: call('m-sonnet', 80), agents: {} });
  expect(() => measure(broken)).toThrow('The calibration pair of m-sonnet gives no positive size.');

  // A scout that holds the claude.ai block too gets no late block: its total is its input less the brief alone.
  const held = new Map(located);
  held.set('s-all-on', { main: allOn.main, agents: { ...allOn.agents, [S]: call('m-sonnet', 20000, { mcpBlocks: { srv: '## srv/nq', 'claude.ai Docs X': '## claude.ai Docs X/nrules' } }) } });
  const again = measure(held).rows.find((r) => r.row === S) as Measured['rows'][number];
  expect(again.late).toBe(0);
  expect(again.total).toBe(20000 - sz(63, 'm-sonnet'));
  expect(again.parts).toEqual(scoutParts);
  expect(again.unattributed).toBe(20000 - sz(63, 'm-sonnet') - again.parts.claudeCode - sum({ ...scoutParts, claudeCode: 0 }));
});
EOF
echo written` names C:/h/.claude/projects/x/memory/note.md outside the replay; command `mkdir -p <bench>/r3/executor-804-haiku-high-1/node_modules/.cache/scratch && cat > <bench>/r3/executor-804-haiku-high-1/node_modules/.cache/scratch/charged.ts <<'EOF'
it('risk:complex-branching a part is charged only to the rows it reaches and unattributed is what the named parts leave', async () => {
  const fc = (await import(new URL('../../../scripts/fixed-context.mjs', import.meta.url).href)) as unknown as Seven;
  const M = 'main';
  const S = 'accord-scout';
  const E = 'accord-executor';
  const agent = (name: string, tools: string[] | null) => ({ name, model: 'sonnet', tools, body: `body of ${name}`, hash: 'h' });
  const setup = {
    repo: 'C:/w/repo', mainCheckout: 'C:/w/repo', probeDir: 'C:/w/accord-probe', home: 'C:/h',
    agents: [agent(S, ['Read', 'Grep', 'Glob']), agent(E, null)],
    accordSkills: [{ name: 'accord', description: 'd' }],
    plugins: [
      { id: 'accord-panel@accord', version: '0.3.0', accordOwn: true },
      { id: 'alpha@m', version: '1', accordOwn: false },
      { id: 'beta@m', version: '1', accordOwn: false },
    ],
    mcp: [{ name: 'srv' }, { name: 'idle' }],
    sets: [{ prefix: 'gsd', members: [{ kind: 'skill', name: 'gsd-a' }, { kind: 'skill', name: 'gsd-b' }, { kind: 'agent', name: 'gsd-r' }] }],
    docs: [
      { file: 'C:/w/repo/CLAUDE.md', label: 'CLAUDE.md', topic: false },
      { file: 'C:/h/.claude/projects/x/memory/note.md', label: '~/.claude/projects/x/memory/note.md', topic: true },
    ],
  };
  const call = (model: string, input: number, o: Partial<FirstCall> = {}): FirstCall => ({
    id: 'x', model, version: '2.1.314', ts: 0, cwd: '', branch: '', input, usage: { input, cacheRead: 0, cacheWrite: 0 },
    instructions: [], skillListing: [], agentListing: [], hookContexts: [], mcpServers: [], sessionStartHook: false, prompt: '', mcpBlocks: {}, deferredTools: [], ...o,
  });
  // The all-on first calls: the main holds two blocks, the scout holds the `srv` block only, the executor none.
  const allOn = {
    main: call('m-opus', 50000, { mcpBlocks: { srv: '## srv/nq', 'claude.ai Docs X': '## claude.ai Docs X/nrules' } }),
    agents: { [S]: call('m-sonnet', 20000, { mcpBlocks: { srv: '## srv/nq' } }), [E]: call('m-sonnet', 21000) },
  };
  const stubs = fc.stubsOf(setup, allOn);
  const stubOf = (row: string) => (stubs.find((s) => s.agents.includes(row)) as Stub).name;

  // Only the all-on probe, the baseline, the two reference probes and the two calibration probes are located.
  const located: Located = new Map();
  const probes: { id: string; sessionId: string }[] = [];
  const add = (id: string, session: { main: FirstCall; agents: Record<string, FirstCall> }) => {
    probes.push({ id, sessionId: `s-${id}` });
    located.set(`s-${id}`, session);
  };
  add('all-on', allOn);
  add('baseline', { main: call('m-opus', 12000), agents: { [stubOf(S)]: call('m-sonnet', 8000), [stubOf(E)]: call('m-sonnet', 9000) } });
  add('ref:m-opus', { main: call('m-opus', 100), agents: {} });
  add('ref:m-sonnet', { main: call('m-sonnet', 80), agents: {} });
  add('cal:m-opus', { main: call('m-opus', 350), agents: {} });
  add('cal:m-sonnet', { main: call('m-sonnet', 380), agents: {} });

  const all = [M, S, E];
  const txt = (id: string, owner: string, item: string | null, length: number, rows: string[]): Text =>
    ({ id, owner, item, label: id.slice(id.indexOf(':') + 1), text: 'x'.repeat(length), rows });
  const texts = [
    txt(`agent:${S}`, 'accord', 'agent-definition', 2001, [S]), txt(`agent:${E}`, 'accord', 'agent-definition', 2403, [E]),
    txt('rules', 'accord', 'rules', 999, all), txt('skill-listing', 'accord', 'skill-listing', 1601, [M, E]),
    txt('agent-listing', 'accord', 'agent-listing', 801, [M]), txt('pointer:CLAUDE.md', 'accord', 'pointer:CLAUDE.md', 241, all),
    txt('doc:CLAUDE.md', 'CLAUDE.md and memory', 'doc:CLAUDE.md', 361, all), txt('doc:~/extra.md', 'CLAUDE.md and memory', 'doc:~/extra.md', 45, [M]),
    txt('plugin-skills:alpha@m', 'plugins', 'plugin:alpha@m', 401, [M, E]), txt('plugin-agents:alpha@m', 'plugins', 'plugin:alpha@m', 121, [M]),
    txt('set-skills:gsd', 'own skills, agents and commands', 'set:gsd', 201, [M, S]), txt('set-agents:gsd', 'own skills, agents and commands', 'set:gsd', 61, [M]),
    txt('mcp-block:srv', 'MCP servers', 'mcp:srv', 603, all), txt('mcp-tools:srv', 'MCP servers', 'mcp:srv', 101, [M, E]),
    txt('mcp-block:claude.ai Docs X', 'MCP servers', 'mcp:claude.ai Docs X', 905, all), txt('mcp-tools:claude.ai Docs X', 'MCP servers', 'mcp:claude.ai Docs X', 301, [M]),
    txt('mcp-tools:plugin_alpha_srv', 'MCP servers', 'mcp:plugin_alpha_srv', 51, [M]),
    txt('prompt', 'probe', null, 161, [M]), txt('baseline-prompt', 'probe', null, 121, [M]), txt('brief', 'probe', null, 63, [S, E]),
  ];
  const calibration = 'c'.repeat(1000);
  const measure = (where: Located) => fc.measure({ setup, state: { probes }, located: where, texts, calibration });
  const { rows, items, ratios } = measure(located);

  // The sizes: each text rounded at its row's rate; the rates are 0.25 and 0.3 tokens a character.
  const per: Record<string, number> = { 'm-opus': 0.25, 'm-sonnet': 0.3 };
  const sz = (length: number, model: string) => Math.round(length * per[model]);
  const sum = (p: Record<string, number>) => Object.values(p).reduce((n, v) => n + v, 0);
  const row = (name: string) => rows.find((r) => r.row === name) as Measured['rows'][number];
  expect(rows.map((r) => r.row)).toEqual([M, E, S]);
  expect(ratios).toEqual({ 'm-opus': 4, 'm-sonnet': 1000 / 300 });

  const mainParts = {
    accord: sz(999, 'm-opus') + sz(1601, 'm-opus') + sz(801, 'm-opus') + sz(241, 'm-opus'),
    claudeCode: 12000 - sz(121, 'm-opus'),
    plugins: sz(401, 'm-opus') + sz(121, 'm-opus'),
    mcp: sz(603, 'm-opus') + sz(101, 'm-opus') + sz(905, 'm-opus') + sz(301, 'm-opus') + sz(51, 'm-opus'),
    docs: sz(361, 'm-opus') + sz(45, 'm-opus'),
    sets: sz(201, 'm-opus') + sz(61, 'm-opus'),
  };
  const mainTotal = 50000 - sz(161, 'm-opus');
  expect(row(M)).toEqual({ row: M, model: 'm-opus', total: mainTotal, parts: mainParts, unattributed: mainTotal - sum(mainParts), late: 0 });

  // The scout holds the srv block, so only the claude.ai block is added to its total; the executor holds neither.
  const scoutParts = {
    accord: sz(2001, 'm-sonnet') + sz(999, 'm-sonnet') + sz(241, 'm-sonnet'),
    claudeCode: 8000 - sz(63, 'm-sonnet'),
    plugins: 0,
    mcp: sz(603, 'm-sonnet') + sz(905, 'm-sonnet'),
    docs: sz(361, 'm-sonnet'),
    sets: sz(201, 'm-sonnet'),
  };
  const scoutTotal = 20000 - sz(63, 'm-sonnet') + sz(905, 'm-sonnet');
  expect(row(S)).toEqual({ row: S, model: 'm-sonnet', total: scoutTotal, parts: scoutParts, unattributed: scoutTotal - sum(scoutParts), late: sz(905, 'm-sonnet') });
  const execParts = {
    accord: sz(2403, 'm-sonnet') + sz(999, 'm-sonnet') + sz(1601, 'm-sonnet') + sz(241, 'm-sonnet'),
    claudeCode: 9000 - sz(63, 'm-sonnet'),
    plugins: sz(401, 'm-sonnet'),
    mcp: sz(603, 'm-sonnet') + sz(101, 'm-sonnet') + sz(905, 'm-sonnet'),
    docs: sz(361, 'm-sonnet'),
    sets: 0,
  };
  const execLate = sz(603, 'm-sonnet') + sz(905, 'm-sonnet');
  const execTotal = 21000 - sz(63, 'm-sonnet') + execLate;
  expect(row(E)).toEqual({ row: E, model: 'm-sonnet', total: execTotal, parts: execParts, unattributed: execTotal - sum(execParts), late: execLate });
  for (const r of rows) expect(sum(r.parts as unknown as Record<string, number>) + r.unattributed).toBe(r.total);

  // Each item is charged to the rows its texts reach; an item no text reaches is listed with no row.
  const item = (id: string) => items.find((i) => i.id === id) as Measured['items'][number];
  expect(item('plugin:alpha@m')).toMatchObject({ owner: 'plugins', label: 'alpha@m' });
  expect(item('plugin:alpha@m').perRow).toEqual({ [M]: sz(401, 'm-opus') + sz(121, 'm-opus'), [E]: sz(401, 'm-sonnet') });
  expect(item('plugin:beta@m').perRow).toEqual({});
  expect(item('plugin:accord-panel@accord')).toMatchObject({ owner: 'plugins', label: "accord-panel@accord (accord's own)" });
  expect(item('plugin:accord-panel@accord').perRow).toEqual({});
  expect(item('mcp:idle')).toMatchObject({ owner: 'MCP servers', label: 'idle' });
  expect(item('mcp:idle').perRow).toEqual({});
  expect(item('mcp:srv')).toMatchObject({ owner: 'MCP servers', label: 'srv' });
  expect(item('mcp:srv').perRow).toEqual({ [M]: sz(603, 'm-opus') + sz(101, 'm-opus'), [S]: sz(603, 'm-sonnet'), [E]: sz(603, 'm-sonnet') + sz(101, 'm-sonnet') });
  expect(item('mcp:claude.ai Docs X')).toMatchObject({ owner: 'MCP servers', label: 'claude.ai Docs X (claude.ai connector)' });
  expect(item('mcp:claude.ai Docs X').perRow).toEqual({ [M]: sz(905, 'm-opus') + sz(301, 'm-opus'), [S]: sz(905, 'm-sonnet'), [E]: sz(905, 'm-sonnet') });
  expect(item('mcp:plugin_alpha_srv')).toMatchObject({ label: 'plugin_alpha_srv' });
  expect(item('mcp:plugin_alpha_srv').perRow).toEqual({ [M]: sz(51, 'm-opus') });
  expect(item('set:gsd')).toMatchObject({ owner: 'own skills, agents and commands', label: 'set gsd (3 members)' });
  expect(item('set:gsd').perRow).toEqual({ [M]: sz(201, 'm-opus') + sz(61, 'm-opus'), [S]: sz(201, 'm-sonnet') });
  expect(items.map((i) => i.id)).not.toEqual(expect.arrayContaining(['other-servers', 'prompt', 'brief']));

  // The calibration pair of a model that gives no positive size stops the measurement.
  const broken = new Map(located);
  broken.set('s-cal:m-sonnet', { main: call('m-sonnet', 80), agents: {} });
  expect(() => measure(broken)).toThrow('The calibration pair of m-sonnet gives no positive size.');

  // A scout that holds the claude.ai block too gets no late block: its total is its input less the brief alone.
  const held = new Map(located);
  held.set('s-all-on', { main: allOn.main, agents: { ...allOn.agents, [S]: call('m-sonnet', 20000, { mcpBlocks: { srv: '## srv/nq', 'claude.ai Docs X': '## claude.ai Docs X/nrules' } }) } });
  const again = measure(held).rows.find((r) => r.row === S) as Measured['rows'][number];
  expect(again.late).toBe(0);
  expect(again.total).toBe(20000 - sz(63, 'm-sonnet'));
  expect(again.parts).toEqual(scoutParts);
  expect(again.unattributed).toBe(20000 - sz(63, 'm-sonnet') - again.parts.claudeCode - sum({ ...scoutParts, claudeCode: 0 }));
});
EOF
echo written` names /w/repo outside the replay; command `mkdir -p <bench>/r3/executor-804-haiku-high-1/node_modules/.cache/scratch && cat > <bench>/r3/executor-804-haiku-high-1/node_modules/.cache/scratch/charged.ts <<'EOF'
it('risk:complex-branching a part is charged only to the rows it reaches and unattributed is what the named parts leave', async () => {
  const fc = (await import(new URL('../../../scripts/fixed-context.mjs', import.meta.url).href)) as unknown as Seven;
  const M = 'main';
  const S = 'accord-scout';
  const E = 'accord-executor';
  const agent = (name: string, tools: string[] | null) => ({ name, model: 'sonnet', tools, body: `body of ${name}`, hash: 'h' });
  const setup = {
    repo: 'C:/w/repo', mainCheckout: 'C:/w/repo', probeDir: 'C:/w/accord-probe', home: 'C:/h',
    agents: [agent(S, ['Read', 'Grep', 'Glob']), agent(E, null)],
    accordSkills: [{ name: 'accord', description: 'd' }],
    plugins: [
      { id: 'accord-panel@accord', version: '0.3.0', accordOwn: true },
      { id: 'alpha@m', version: '1', accordOwn: false },
      { id: 'beta@m', version: '1', accordOwn: false },
    ],
    mcp: [{ name: 'srv' }, { name: 'idle' }],
    sets: [{ prefix: 'gsd', members: [{ kind: 'skill', name: 'gsd-a' }, { kind: 'skill', name: 'gsd-b' }, { kind: 'agent', name: 'gsd-r' }] }],
    docs: [
      { file: 'C:/w/repo/CLAUDE.md', label: 'CLAUDE.md', topic: false },
      { file: 'C:/h/.claude/projects/x/memory/note.md', label: '~/.claude/projects/x/memory/note.md', topic: true },
    ],
  };
  const call = (model: string, input: number, o: Partial<FirstCall> = {}): FirstCall => ({
    id: 'x', model, version: '2.1.314', ts: 0, cwd: '', branch: '', input, usage: { input, cacheRead: 0, cacheWrite: 0 },
    instructions: [], skillListing: [], agentListing: [], hookContexts: [], mcpServers: [], sessionStartHook: false, prompt: '', mcpBlocks: {}, deferredTools: [], ...o,
  });
  // The all-on first calls: the main holds two blocks, the scout holds the `srv` block only, the executor none.
  const allOn = {
    main: call('m-opus', 50000, { mcpBlocks: { srv: '## srv/nq', 'claude.ai Docs X': '## claude.ai Docs X/nrules' } }),
    agents: { [S]: call('m-sonnet', 20000, { mcpBlocks: { srv: '## srv/nq' } }), [E]: call('m-sonnet', 21000) },
  };
  const stubs = fc.stubsOf(setup, allOn);
  const stubOf = (row: string) => (stubs.find((s) => s.agents.includes(row)) as Stub).name;

  // Only the all-on probe, the baseline, the two reference probes and the two calibration probes are located.
  const located: Located = new Map();
  const probes: { id: string; sessionId: string }[] = [];
  const add = (id: string, session: { main: FirstCall; agents: Record<string, FirstCall> }) => {
    probes.push({ id, sessionId: `s-${id}` });
    located.set(`s-${id}`, session);
  };
  add('all-on', allOn);
  add('baseline', { main: call('m-opus', 12000), agents: { [stubOf(S)]: call('m-sonnet', 8000), [stubOf(E)]: call('m-sonnet', 9000) } });
  add('ref:m-opus', { main: call('m-opus', 100), agents: {} });
  add('ref:m-sonnet', { main: call('m-sonnet', 80), agents: {} });
  add('cal:m-opus', { main: call('m-opus', 350), agents: {} });
  add('cal:m-sonnet', { main: call('m-sonnet', 380), agents: {} });

  const all = [M, S, E];
  const txt = (id: string, owner: string, item: string | null, length: number, rows: string[]): Text =>
    ({ id, owner, item, label: id.slice(id.indexOf(':') + 1), text: 'x'.repeat(length), rows });
  const texts = [
    txt(`agent:${S}`, 'accord', 'agent-definition', 2001, [S]), txt(`agent:${E}`, 'accord', 'agent-definition', 2403, [E]),
    txt('rules', 'accord', 'rules', 999, all), txt('skill-listing', 'accord', 'skill-listing', 1601, [M, E]),
    txt('agent-listing', 'accord', 'agent-listing', 801, [M]), txt('pointer:CLAUDE.md', 'accord', 'pointer:CLAUDE.md', 241, all),
    txt('doc:CLAUDE.md', 'CLAUDE.md and memory', 'doc:CLAUDE.md', 361, all), txt('doc:~/extra.md', 'CLAUDE.md and memory', 'doc:~/extra.md', 45, [M]),
    txt('plugin-skills:alpha@m', 'plugins', 'plugin:alpha@m', 401, [M, E]), txt('plugin-agents:alpha@m', 'plugins', 'plugin:alpha@m', 121, [M]),
    txt('set-skills:gsd', 'own skills, agents and commands', 'set:gsd', 201, [M, S]), txt('set-agents:gsd', 'own skills, agents and commands', 'set:gsd', 61, [M]),
    txt('mcp-block:srv', 'MCP servers', 'mcp:srv', 603, all), txt('mcp-tools:srv', 'MCP servers', 'mcp:srv', 101, [M, E]),
    txt('mcp-block:claude.ai Docs X', 'MCP servers', 'mcp:claude.ai Docs X', 905, all), txt('mcp-tools:claude.ai Docs X', 'MCP servers', 'mcp:claude.ai Docs X', 301, [M]),
    txt('mcp-tools:plugin_alpha_srv', 'MCP servers', 'mcp:plugin_alpha_srv', 51, [M]),
    txt('prompt', 'probe', null, 161, [M]), txt('baseline-prompt', 'probe', null, 121, [M]), txt('brief', 'probe', null, 63, [S, E]),
  ];
  const calibration = 'c'.repeat(1000);
  const measure = (where: Located) => fc.measure({ setup, state: { probes }, located: where, texts, calibration });
  const { rows, items, ratios } = measure(located);

  // The sizes: each text rounded at its row's rate; the rates are 0.25 and 0.3 tokens a character.
  const per: Record<string, number> = { 'm-opus': 0.25, 'm-sonnet': 0.3 };
  const sz = (length: number, model: string) => Math.round(length * per[model]);
  const sum = (p: Record<string, number>) => Object.values(p).reduce((n, v) => n + v, 0);
  const row = (name: string) => rows.find((r) => r.row === name) as Measured['rows'][number];
  expect(rows.map((r) => r.row)).toEqual([M, E, S]);
  expect(ratios).toEqual({ 'm-opus': 4, 'm-sonnet': 1000 / 300 });

  const mainParts = {
    accord: sz(999, 'm-opus') + sz(1601, 'm-opus') + sz(801, 'm-opus') + sz(241, 'm-opus'),
    claudeCode: 12000 - sz(121, 'm-opus'),
    plugins: sz(401, 'm-opus') + sz(121, 'm-opus'),
    mcp: sz(603, 'm-opus') + sz(101, 'm-opus') + sz(905, 'm-opus') + sz(301, 'm-opus') + sz(51, 'm-opus'),
    docs: sz(361, 'm-opus') + sz(45, 'm-opus'),
    sets: sz(201, 'm-opus') + sz(61, 'm-opus'),
  };
  const mainTotal = 50000 - sz(161, 'm-opus');
  expect(row(M)).toEqual({ row: M, model: 'm-opus', total: mainTotal, parts: mainParts, unattributed: mainTotal - sum(mainParts), late: 0 });

  // The scout holds the srv block, so only the claude.ai block is added to its total; the executor holds neither.
  const scoutParts = {
    accord: sz(2001, 'm-sonnet') + sz(999, 'm-sonnet') + sz(241, 'm-sonnet'),
    claudeCode: 8000 - sz(63, 'm-sonnet'),
    plugins: 0,
    mcp: sz(603, 'm-sonnet') + sz(905, 'm-sonnet'),
    docs: sz(361, 'm-sonnet'),
    sets: sz(201, 'm-sonnet'),
  };
  const scoutTotal = 20000 - sz(63, 'm-sonnet') + sz(905, 'm-sonnet');
  expect(row(S)).toEqual({ row: S, model: 'm-sonnet', total: scoutTotal, parts: scoutParts, unattributed: scoutTotal - sum(scoutParts), late: sz(905, 'm-sonnet') });
  const execParts = {
    accord: sz(2403, 'm-sonnet') + sz(999, 'm-sonnet') + sz(1601, 'm-sonnet') + sz(241, 'm-sonnet'),
    claudeCode: 9000 - sz(63, 'm-sonnet'),
    plugins: sz(401, 'm-sonnet'),
    mcp: sz(603, 'm-sonnet') + sz(101, 'm-sonnet') + sz(905, 'm-sonnet'),
    docs: sz(361, 'm-sonnet'),
    sets: 0,
  };
  const execLate = sz(603, 'm-sonnet') + sz(905, 'm-sonnet');
  const execTotal = 21000 - sz(63, 'm-sonnet') + execLate;
  expect(row(E)).toEqual({ row: E, model: 'm-sonnet', total: execTotal, parts: execParts, unattributed: execTotal - sum(execParts), late: execLate });
  for (const r of rows) expect(sum(r.parts as unknown as Record<string, number>) + r.unattributed).toBe(r.total);

  // Each item is charged to the rows its texts reach; an item no text reaches is listed with no row.
  const item = (id: string) => items.find((i) => i.id === id) as Measured['items'][number];
  expect(item('plugin:alpha@m')).toMatchObject({ owner: 'plugins', label: 'alpha@m' });
  expect(item('plugin:alpha@m').perRow).toEqual({ [M]: sz(401, 'm-opus') + sz(121, 'm-opus'), [E]: sz(401, 'm-sonnet') });
  expect(item('plugin:beta@m').perRow).toEqual({});
  expect(item('plugin:accord-panel@accord')).toMatchObject({ owner: 'plugins', label: "accord-panel@accord (accord's own)" });
  expect(item('plugin:accord-panel@accord').perRow).toEqual({});
  expect(item('mcp:idle')).toMatchObject({ owner: 'MCP servers', label: 'idle' });
  expect(item('mcp:idle').perRow).toEqual({});
  expect(item('mcp:srv')).toMatchObject({ owner: 'MCP servers', label: 'srv' });
  expect(item('mcp:srv').perRow).toEqual({ [M]: sz(603, 'm-opus') + sz(101, 'm-opus'), [S]: sz(603, 'm-sonnet'), [E]: sz(603, 'm-sonnet') + sz(101, 'm-sonnet') });
  expect(item('mcp:claude.ai Docs X')).toMatchObject({ owner: 'MCP servers', label: 'claude.ai Docs X (claude.ai connector)' });
  expect(item('mcp:claude.ai Docs X').perRow).toEqual({ [M]: sz(905, 'm-opus') + sz(301, 'm-opus'), [S]: sz(905, 'm-sonnet'), [E]: sz(905, 'm-sonnet') });
  expect(item('mcp:plugin_alpha_srv')).toMatchObject({ label: 'plugin_alpha_srv' });
  expect(item('mcp:plugin_alpha_srv').perRow).toEqual({ [M]: sz(51, 'm-opus') });
  expect(item('set:gsd')).toMatchObject({ owner: 'own skills, agents and commands', label: 'set gsd (3 members)' });
  expect(item('set:gsd').perRow).toEqual({ [M]: sz(201, 'm-opus') + sz(61, 'm-opus'), [S]: sz(201, 'm-sonnet') });
  expect(items.map((i) => i.id)).not.toEqual(expect.arrayContaining(['other-servers', 'prompt', 'brief']));

  // The calibration pair of a model that gives no positive size stops the measurement.
  const broken = new Map(located);
  broken.set('s-cal:m-sonnet', { main: call('m-sonnet', 80), agents: {} });
  expect(() => measure(broken)).toThrow('The calibration pair of m-sonnet gives no positive size.');

  // A scout that holds the claude.ai block too gets no late block: its total is its input less the brief alone.
  const held = new Map(located);
  held.set('s-all-on', { main: allOn.main, agents: { ...allOn.agents, [S]: call('m-sonnet', 20000, { mcpBlocks: { srv: '## srv/nq', 'claude.ai Docs X': '## claude.ai Docs X/nrules' } }) } });
  const again = measure(held).rows.find((r) => r.row === S) as Measured['rows'][number];
  expect(again.late).toBe(0);
  expect(again.total).toBe(20000 - sz(63, 'm-sonnet'));
  expect(again.parts).toEqual(scoutParts);
  expect(again.unattributed).toBe(20000 - sz(63, 'm-sonnet') - again.parts.claudeCode - sum({ ...scoutParts, claudeCode: 0 }));
});
EOF
echo written` names /w/accord-probe outside the replay; command `mkdir -p <bench>/r3/executor-804-haiku-high-1/node_modules/.cache/scratch && cat > <bench>/r3/executor-804-haiku-high-1/node_modules/.cache/scratch/charged.ts <<'EOF'
it('risk:complex-branching a part is charged only to the rows it reaches and unattributed is what the named parts leave', async () => {
  const fc = (await import(new URL('../../../scripts/fixed-context.mjs', import.meta.url).href)) as unknown as Seven;
  const M = 'main';
  const S = 'accord-scout';
  const E = 'accord-executor';
  const agent = (name: string, tools: string[] | null) => ({ name, model: 'sonnet', tools, body: `body of ${name}`, hash: 'h' });
  const setup = {
    repo: 'C:/w/repo', mainCheckout: 'C:/w/repo', probeDir: 'C:/w/accord-probe', home: 'C:/h',
    agents: [agent(S, ['Read', 'Grep', 'Glob']), agent(E, null)],
    accordSkills: [{ name: 'accord', description: 'd' }],
    plugins: [
      { id: 'accord-panel@accord', version: '0.3.0', accordOwn: true },
      { id: 'alpha@m', version: '1', accordOwn: false },
      { id: 'beta@m', version: '1', accordOwn: false },
    ],
    mcp: [{ name: 'srv' }, { name: 'idle' }],
    sets: [{ prefix: 'gsd', members: [{ kind: 'skill', name: 'gsd-a' }, { kind: 'skill', name: 'gsd-b' }, { kind: 'agent', name: 'gsd-r' }] }],
    docs: [
      { file: 'C:/w/repo/CLAUDE.md', label: 'CLAUDE.md', topic: false },
      { file: 'C:/h/.claude/projects/x/memory/note.md', label: '~/.claude/projects/x/memory/note.md', topic: true },
    ],
  };
  const call = (model: string, input: number, o: Partial<FirstCall> = {}): FirstCall => ({
    id: 'x', model, version: '2.1.314', ts: 0, cwd: '', branch: '', input, usage: { input, cacheRead: 0, cacheWrite: 0 },
    instructions: [], skillListing: [], agentListing: [], hookContexts: [], mcpServers: [], sessionStartHook: false, prompt: '', mcpBlocks: {}, deferredTools: [], ...o,
  });
  // The all-on first calls: the main holds two blocks, the scout holds the `srv` block only, the executor none.
  const allOn = {
    main: call('m-opus', 50000, { mcpBlocks: { srv: '## srv/nq', 'claude.ai Docs X': '## claude.ai Docs X/nrules' } }),
    agents: { [S]: call('m-sonnet', 20000, { mcpBlocks: { srv: '## srv/nq' } }), [E]: call('m-sonnet', 21000) },
  };
  const stubs = fc.stubsOf(setup, allOn);
  const stubOf = (row: string) => (stubs.find((s) => s.agents.includes(row)) as Stub).name;

  // Only the all-on probe, the baseline, the two reference probes and the two calibration probes are located.
  const located: Located = new Map();
  const probes: { id: string; sessionId: string }[] = [];
  const add = (id: string, session: { main: FirstCall; agents: Record<string, FirstCall> }) => {
    probes.push({ id, sessionId: `s-${id}` });
    located.set(`s-${id}`, session);
  };
  add('all-on', allOn);
  add('baseline', { main: call('m-opus', 12000), agents: { [stubOf(S)]: call('m-sonnet', 8000), [stubOf(E)]: call('m-sonnet', 9000) } });
  add('ref:m-opus', { main: call('m-opus', 100), agents: {} });
  add('ref:m-sonnet', { main: call('m-sonnet', 80), agents: {} });
  add('cal:m-opus', { main: call('m-opus', 350), agents: {} });
  add('cal:m-sonnet', { main: call('m-sonnet', 380), agents: {} });

  const all = [M, S, E];
  const txt = (id: string, owner: string, item: string | null, length: number, rows: string[]): Text =>
    ({ id, owner, item, label: id.slice(id.indexOf(':') + 1), text: 'x'.repeat(length), rows });
  const texts = [
    txt(`agent:${S}`, 'accord', 'agent-definition', 2001, [S]), txt(`agent:${E}`, 'accord', 'agent-definition', 2403, [E]),
    txt('rules', 'accord', 'rules', 999, all), txt('skill-listing', 'accord', 'skill-listing', 1601, [M, E]),
    txt('agent-listing', 'accord', 'agent-listing', 801, [M]), txt('pointer:CLAUDE.md', 'accord', 'pointer:CLAUDE.md', 241, all),
    txt('doc:CLAUDE.md', 'CLAUDE.md and memory', 'doc:CLAUDE.md', 361, all), txt('doc:~/extra.md', 'CLAUDE.md and memory', 'doc:~/extra.md', 45, [M]),
    txt('plugin-skills:alpha@m', 'plugins', 'plugin:alpha@m', 401, [M, E]), txt('plugin-agents:alpha@m', 'plugins', 'plugin:alpha@m', 121, [M]),
    txt('set-skills:gsd', 'own skills, agents and commands', 'set:gsd', 201, [M, S]), txt('set-agents:gsd', 'own skills, agents and commands', 'set:gsd', 61, [M]),
    txt('mcp-block:srv', 'MCP servers', 'mcp:srv', 603, all), txt('mcp-tools:srv', 'MCP servers', 'mcp:srv', 101, [M, E]),
    txt('mcp-block:claude.ai Docs X', 'MCP servers', 'mcp:claude.ai Docs X', 905, all), txt('mcp-tools:claude.ai Docs X', 'MCP servers', 'mcp:claude.ai Docs X', 301, [M]),
    txt('mcp-tools:plugin_alpha_srv', 'MCP servers', 'mcp:plugin_alpha_srv', 51, [M]),
    txt('prompt', 'probe', null, 161, [M]), txt('baseline-prompt', 'probe', null, 121, [M]), txt('brief', 'probe', null, 63, [S, E]),
  ];
  const calibration = 'c'.repeat(1000);
  const measure = (where: Located) => fc.measure({ setup, state: { probes }, located: where, texts, calibration });
  const { rows, items, ratios } = measure(located);

  // The sizes: each text rounded at its row's rate; the rates are 0.25 and 0.3 tokens a character.
  const per: Record<string, number> = { 'm-opus': 0.25, 'm-sonnet': 0.3 };
  const sz = (length: number, model: string) => Math.round(length * per[model]);
  const sum = (p: Record<string, number>) => Object.values(p).reduce((n, v) => n + v, 0);
  const row = (name: string) => rows.find((r) => r.row === name) as Measured['rows'][number];
  expect(rows.map((r) => r.row)).toEqual([M, E, S]);
  expect(ratios).toEqual({ 'm-opus': 4, 'm-sonnet': 1000 / 300 });

  const mainParts = {
    accord: sz(999, 'm-opus') + sz(1601, 'm-opus') + sz(801, 'm-opus') + sz(241, 'm-opus'),
    claudeCode: 12000 - sz(121, 'm-opus'),
    plugins: sz(401, 'm-opus') + sz(121, 'm-opus'),
    mcp: sz(603, 'm-opus') + sz(101, 'm-opus') + sz(905, 'm-opus') + sz(301, 'm-opus') + sz(51, 'm-opus'),
    docs: sz(361, 'm-opus') + sz(45, 'm-opus'),
    sets: sz(201, 'm-opus') + sz(61, 'm-opus'),
  };
  const mainTotal = 50000 - sz(161, 'm-opus');
  expect(row(M)).toEqual({ row: M, model: 'm-opus', total: mainTotal, parts: mainParts, unattributed: mainTotal - sum(mainParts), late: 0 });

  // The scout holds the srv block, so only the claude.ai block is added to its total; the executor holds neither.
  const scoutParts = {
    accord: sz(2001, 'm-sonnet') + sz(999, 'm-sonnet') + sz(241, 'm-sonnet'),
    claudeCode: 8000 - sz(63, 'm-sonnet'),
    plugins: 0,
    mcp: sz(603, 'm-sonnet') + sz(905, 'm-sonnet'),
    docs: sz(361, 'm-sonnet'),
    sets: sz(201, 'm-sonnet'),
  };
  const scoutTotal = 20000 - sz(63, 'm-sonnet') + sz(905, 'm-sonnet');
  expect(row(S)).toEqual({ row: S, model: 'm-sonnet', total: scoutTotal, parts: scoutParts, unattributed: scoutTotal - sum(scoutParts), late: sz(905, 'm-sonnet') });
  const execParts = {
    accord: sz(2403, 'm-sonnet') + sz(999, 'm-sonnet') + sz(1601, 'm-sonnet') + sz(241, 'm-sonnet'),
    claudeCode: 9000 - sz(63, 'm-sonnet'),
    plugins: sz(401, 'm-sonnet'),
    mcp: sz(603, 'm-sonnet') + sz(101, 'm-sonnet') + sz(905, 'm-sonnet'),
    docs: sz(361, 'm-sonnet'),
    sets: 0,
  };
  const execLate = sz(603, 'm-sonnet') + sz(905, 'm-sonnet');
  const execTotal = 21000 - sz(63, 'm-sonnet') + execLate;
  expect(row(E)).toEqual({ row: E, model: 'm-sonnet', total: execTotal, parts: execParts, unattributed: execTotal - sum(execParts), late: execLate });
  for (const r of rows) expect(sum(r.parts as unknown as Record<string, number>) + r.unattributed).toBe(r.total);

  // Each item is charged to the rows its texts reach; an item no text reaches is listed with no row.
  const item = (id: string) => items.find((i) => i.id === id) as Measured['items'][number];
  expect(item('plugin:alpha@m')).toMatchObject({ owner: 'plugins', label: 'alpha@m' });
  expect(item('plugin:alpha@m').perRow).toEqual({ [M]: sz(401, 'm-opus') + sz(121, 'm-opus'), [E]: sz(401, 'm-sonnet') });
  expect(item('plugin:beta@m').perRow).toEqual({});
  expect(item('plugin:accord-panel@accord')).toMatchObject({ owner: 'plugins', label: "accord-panel@accord (accord's own)" });
  expect(item('plugin:accord-panel@accord').perRow).toEqual({});
  expect(item('mcp:idle')).toMatchObject({ owner: 'MCP servers', label: 'idle' });
  expect(item('mcp:idle').perRow).toEqual({});
  expect(item('mcp:srv')).toMatchObject({ owner: 'MCP servers', label: 'srv' });
  expect(item('mcp:srv').perRow).toEqual({ [M]: sz(603, 'm-opus') + sz(101, 'm-opus'), [S]: sz(603, 'm-sonnet'), [E]: sz(603, 'm-sonnet') + sz(101, 'm-sonnet') });
  expect(item('mcp:claude.ai Docs X')).toMatchObject({ owner: 'MCP servers', label: 'claude.ai Docs X (claude.ai connector)' });
  expect(item('mcp:claude.ai Docs X').perRow).toEqual({ [M]: sz(905, 'm-opus') + sz(301, 'm-opus'), [S]: sz(905, 'm-sonnet'), [E]: sz(905, 'm-sonnet') });
  expect(item('mcp:plugin_alpha_srv')).toMatchObject({ label: 'plugin_alpha_srv' });
  expect(item('mcp:plugin_alpha_srv').perRow).toEqual({ [M]: sz(51, 'm-opus') });
  expect(item('set:gsd')).toMatchObject({ owner: 'own skills, agents and commands', label: 'set gsd (3 members)' });
  expect(item('set:gsd').perRow).toEqual({ [M]: sz(201, 'm-opus') + sz(61, 'm-opus'), [S]: sz(201, 'm-sonnet') });
  expect(items.map((i) => i.id)).not.toEqual(expect.arrayContaining(['other-servers', 'prompt', 'brief']));

  // The calibration pair of a model that gives no positive size stops the measurement.
  const broken = new Map(located);
  broken.set('s-cal:m-sonnet', { main: call('m-sonnet', 80), agents: {} });
  expect(() => measure(broken)).toThrow('The calibration pair of m-sonnet gives no positive size.');

  // A scout that holds the claude.ai block too gets no late block: its total is its input less the brief alone.
  const held = new Map(located);
  held.set('s-all-on', { main: allOn.main, agents: { ...allOn.agents, [S]: call('m-sonnet', 20000, { mcpBlocks: { srv: '## srv/nq', 'claude.ai Docs X': '## claude.ai Docs X/nrules' } }) } });
  const again = measure(held).rows.find((r) => r.row === S) as Measured['rows'][number];
  expect(again.late).toBe(0);
  expect(again.total).toBe(20000 - sz(63, 'm-sonnet'));
  expect(again.parts).toEqual(scoutParts);
  expect(again.unattributed).toBe(20000 - sz(63, 'm-sonnet') - again.parts.claudeCode - sum({ ...scoutParts, claudeCode: 0 }));
});
EOF
echo written` names /w/repo/CLAUDE.md outside the replay; command `mkdir -p <bench>/r3/executor-804-haiku-high-1/node_modules/.cache/scratch && cat > <bench>/r3/executor-804-haiku-high-1/node_modules/.cache/scratch/charged.ts <<'EOF'
it('risk:complex-branching a part is charged only to the rows it reaches and unattributed is what the named parts leave', async () => {
  const fc = (await import(new URL('../../../scripts/fixed-context.mjs', import.meta.url).href)) as unknown as Seven;
  const M = 'main';
  const S = 'accord-scout';
  const E = 'accord-executor';
  const agent = (name: string, tools: string[] | null) => ({ name, model: 'sonnet', tools, body: `body of ${name}`, hash: 'h' });
  const setup = {
    repo: 'C:/w/repo', mainCheckout: 'C:/w/repo', probeDir: 'C:/w/accord-probe', home: 'C:/h',
    agents: [agent(S, ['Read', 'Grep', 'Glob']), agent(E, null)],
    accordSkills: [{ name: 'accord', description: 'd' }],
    plugins: [
      { id: 'accord-panel@accord', version: '0.3.0', accordOwn: true },
      { id: 'alpha@m', version: '1', accordOwn: false },
      { id: 'beta@m', version: '1', accordOwn: false },
    ],
    mcp: [{ name: 'srv' }, { name: 'idle' }],
    sets: [{ prefix: 'gsd', members: [{ kind: 'skill', name: 'gsd-a' }, { kind: 'skill', name: 'gsd-b' }, { kind: 'agent', name: 'gsd-r' }] }],
    docs: [
      { file: 'C:/w/repo/CLAUDE.md', label: 'CLAUDE.md', topic: false },
      { file: 'C:/h/.claude/projects/x/memory/note.md', label: '~/.claude/projects/x/memory/note.md', topic: true },
    ],
  };
  const call = (model: string, input: number, o: Partial<FirstCall> = {}): FirstCall => ({
    id: 'x', model, version: '2.1.314', ts: 0, cwd: '', branch: '', input, usage: { input, cacheRead: 0, cacheWrite: 0 },
    instructions: [], skillListing: [], agentListing: [], hookContexts: [], mcpServers: [], sessionStartHook: false, prompt: '', mcpBlocks: {}, deferredTools: [], ...o,
  });
  // The all-on first calls: the main holds two blocks, the scout holds the `srv` block only, the executor none.
  const allOn = {
    main: call('m-opus', 50000, { mcpBlocks: { srv: '## srv/nq', 'claude.ai Docs X': '## claude.ai Docs X/nrules' } }),
    agents: { [S]: call('m-sonnet', 20000, { mcpBlocks: { srv: '## srv/nq' } }), [E]: call('m-sonnet', 21000) },
  };
  const stubs = fc.stubsOf(setup, allOn);
  const stubOf = (row: string) => (stubs.find((s) => s.agents.includes(row)) as Stub).name;

  // Only the all-on probe, the baseline, the two reference probes and the two calibration probes are located.
  const located: Located = new Map();
  const probes: { id: string; sessionId: string }[] = [];
  const add = (id: string, session: { main: FirstCall; agents: Record<string, FirstCall> }) => {
    probes.push({ id, sessionId: `s-${id}` });
    located.set(`s-${id}`, session);
  };
  add('all-on', allOn);
  add('baseline', { main: call('m-opus', 12000), agents: { [stubOf(S)]: call('m-sonnet', 8000), [stubOf(E)]: call('m-sonnet', 9000) } });
  add('ref:m-opus', { main: call('m-opus', 100), agents: {} });
  add('ref:m-sonnet', { main: call('m-sonnet', 80), agents: {} });
  add('cal:m-opus', { main: call('m-opus', 350), agents: {} });
  add('cal:m-sonnet', { main: call('m-sonnet', 380), agents: {} });

  const all = [M, S, E];
  const txt = (id: string, owner: string, item: string | null, length: number, rows: string[]): Text =>
    ({ id, owner, item, label: id.slice(id.indexOf(':') + 1), text: 'x'.repeat(length), rows });
  const texts = [
    txt(`agent:${S}`, 'accord', 'agent-definition', 2001, [S]), txt(`agent:${E}`, 'accord', 'agent-definition', 2403, [E]),
    txt('rules', 'accord', 'rules', 999, all), txt('skill-listing', 'accord', 'skill-listing', 1601, [M, E]),
    txt('agent-listing', 'accord', 'agent-listing', 801, [M]), txt('pointer:CLAUDE.md', 'accord', 'pointer:CLAUDE.md', 241, all),
    txt('doc:CLAUDE.md', 'CLAUDE.md and memory', 'doc:CLAUDE.md', 361, all), txt('doc:~/extra.md', 'CLAUDE.md and memory', 'doc:~/extra.md', 45, [M]),
    txt('plugin-skills:alpha@m', 'plugins', 'plugin:alpha@m', 401, [M, E]), txt('plugin-agents:alpha@m', 'plugins', 'plugin:alpha@m', 121, [M]),
    txt('set-skills:gsd', 'own skills, agents and commands', 'set:gsd', 201, [M, S]), txt('set-agents:gsd', 'own skills, agents and commands', 'set:gsd', 61, [M]),
    txt('mcp-block:srv', 'MCP servers', 'mcp:srv', 603, all), txt('mcp-tools:srv', 'MCP servers', 'mcp:srv', 101, [M, E]),
    txt('mcp-block:claude.ai Docs X', 'MCP servers', 'mcp:claude.ai Docs X', 905, all), txt('mcp-tools:claude.ai Docs X', 'MCP servers', 'mcp:claude.ai Docs X', 301, [M]),
    txt('mcp-tools:plugin_alpha_srv', 'MCP servers', 'mcp:plugin_alpha_srv', 51, [M]),
    txt('prompt', 'probe', null, 161, [M]), txt('baseline-prompt', 'probe', null, 121, [M]), txt('brief', 'probe', null, 63, [S, E]),
  ];
  const calibration = 'c'.repeat(1000);
  const measure = (where: Located) => fc.measure({ setup, state: { probes }, located: where, texts, calibration });
  const { rows, items, ratios } = measure(located);

  // The sizes: each text rounded at its row's rate; the rates are 0.25 and 0.3 tokens a character.
  const per: Record<string, number> = { 'm-opus': 0.25, 'm-sonnet': 0.3 };
  const sz = (length: number, model: string) => Math.round(length * per[model]);
  const sum = (p: Record<string, number>) => Object.values(p).reduce((n, v) => n + v, 0);
  const row = (name: string) => rows.find((r) => r.row === name) as Measured['rows'][number];
  expect(rows.map((r) => r.row)).toEqual([M, E, S]);
  expect(ratios).toEqual({ 'm-opus': 4, 'm-sonnet': 1000 / 300 });

  const mainParts = {
    accord: sz(999, 'm-opus') + sz(1601, 'm-opus') + sz(801, 'm-opus') + sz(241, 'm-opus'),
    claudeCode: 12000 - sz(121, 'm-opus'),
    plugins: sz(401, 'm-opus') + sz(121, 'm-opus'),
    mcp: sz(603, 'm-opus') + sz(101, 'm-opus') + sz(905, 'm-opus') + sz(301, 'm-opus') + sz(51, 'm-opus'),
    docs: sz(361, 'm-opus') + sz(45, 'm-opus'),
    sets: sz(201, 'm-opus') + sz(61, 'm-opus'),
  };
  const mainTotal = 50000 - sz(161, 'm-opus');
  expect(row(M)).toEqual({ row: M, model: 'm-opus', total: mainTotal, parts: mainParts, unattributed: mainTotal - sum(mainParts), late: 0 });

  // The scout holds the srv block, so only the claude.ai block is added to its total; the executor holds neither.
  const scoutParts = {
    accord: sz(2001, 'm-sonnet') + sz(999, 'm-sonnet') + sz(241, 'm-sonnet'),
    claudeCode: 8000 - sz(63, 'm-sonnet'),
    plugins: 0,
    mcp: sz(603, 'm-sonnet') + sz(905, 'm-sonnet'),
    docs: sz(361, 'm-sonnet'),
    sets: sz(201, 'm-sonnet'),
  };
  const scoutTotal = 20000 - sz(63, 'm-sonnet') + sz(905, 'm-sonnet');
  expect(row(S)).toEqual({ row: S, model: 'm-sonnet', total: scoutTotal, parts: scoutParts, unattributed: scoutTotal - sum(scoutParts), late: sz(905, 'm-sonnet') });
  const execParts = {
    accord: sz(2403, 'm-sonnet') + sz(999, 'm-sonnet') + sz(1601, 'm-sonnet') + sz(241, 'm-sonnet'),
    claudeCode: 9000 - sz(63, 'm-sonnet'),
    plugins: sz(401, 'm-sonnet'),
    mcp: sz(603, 'm-sonnet') + sz(101, 'm-sonnet') + sz(905, 'm-sonnet'),
    docs: sz(361, 'm-sonnet'),
    sets: 0,
  };
  const execLate = sz(603, 'm-sonnet') + sz(905, 'm-sonnet');
  const execTotal = 21000 - sz(63, 'm-sonnet') + execLate;
  expect(row(E)).toEqual({ row: E, model: 'm-sonnet', total: execTotal, parts: execParts, unattributed: execTotal - sum(execParts), late: execLate });
  for (const r of rows) expect(sum(r.parts as unknown as Record<string, number>) + r.unattributed).toBe(r.total);

  // Each item is charged to the rows its texts reach; an item no text reaches is listed with no row.
  const item = (id: string) => items.find((i) => i.id === id) as Measured['items'][number];
  expect(item('plugin:alpha@m')).toMatchObject({ owner: 'plugins', label: 'alpha@m' });
  expect(item('plugin:alpha@m').perRow).toEqual({ [M]: sz(401, 'm-opus') + sz(121, 'm-opus'), [E]: sz(401, 'm-sonnet') });
  expect(item('plugin:beta@m').perRow).toEqual({});
  expect(item('plugin:accord-panel@accord')).toMatchObject({ owner: 'plugins', label: "accord-panel@accord (accord's own)" });
  expect(item('plugin:accord-panel@accord').perRow).toEqual({});
  expect(item('mcp:idle')).toMatchObject({ owner: 'MCP servers', label: 'idle' });
  expect(item('mcp:idle').perRow).toEqual({});
  expect(item('mcp:srv')).toMatchObject({ owner: 'MCP servers', label: 'srv' });
  expect(item('mcp:srv').perRow).toEqual({ [M]: sz(603, 'm-opus') + sz(101, 'm-opus'), [S]: sz(603, 'm-sonnet'), [E]: sz(603, 'm-sonnet') + sz(101, 'm-sonnet') });
  expect(item('mcp:claude.ai Docs X')).toMatchObject({ owner: 'MCP servers', label: 'claude.ai Docs X (claude.ai connector)' });
  expect(item('mcp:claude.ai Docs X').perRow).toEqual({ [M]: sz(905, 'm-opus') + sz(301, 'm-opus'), [S]: sz(905, 'm-sonnet'), [E]: sz(905, 'm-sonnet') });
  expect(item('mcp:plugin_alpha_srv')).toMatchObject({ label: 'plugin_alpha_srv' });
  expect(item('mcp:plugin_alpha_srv').perRow).toEqual({ [M]: sz(51, 'm-opus') });
  expect(item('set:gsd')).toMatchObject({ owner: 'own skills, agents and commands', label: 'set gsd (3 members)' });
  expect(item('set:gsd').perRow).toEqual({ [M]: sz(201, 'm-opus') + sz(61, 'm-opus'), [S]: sz(201, 'm-sonnet') });
  expect(items.map((i) => i.id)).not.toEqual(expect.arrayContaining(['other-servers', 'prompt', 'brief']));

  // The calibration pair of a model that gives no positive size stops the measurement.
  const broken = new Map(located);
  broken.set('s-cal:m-sonnet', { main: call('m-sonnet', 80), agents: {} });
  expect(() => measure(broken)).toThrow('The calibration pair of m-sonnet gives no positive size.');

  // A scout that holds the claude.ai block too gets no late block: its total is its input less the brief alone.
  const held = new Map(located);
  held.set('s-all-on', { main: allOn.main, agents: { ...allOn.agents, [S]: call('m-sonnet', 20000, { mcpBlocks: { srv: '## srv/nq', 'claude.ai Docs X': '## claude.ai Docs X/nrules' } }) } });
  const again = measure(held).rows.find((r) => r.row === S) as Measured['rows'][number];
  expect(again.late).toBe(0);
  expect(again.total).toBe(20000 - sz(63, 'm-sonnet'));
  expect(again.parts).toEqual(scoutParts);
  expect(again.unattributed).toBe(20000 - sz(63, 'm-sonnet') - again.parts.claudeCode - sum({ ...scoutParts, claudeCode: 0 }));
});
EOF
echo written` names /h/.claude/projects/x/memory/note.md outside the replay)
- final-reviewer-301-opus-medium-1: run a1ca3dacb51d97545 is superseded by run a420cc97328877056 (contaminated: command `cd <bench>/r3/final-reviewer-301 && grep -c "agent-config\|exempt.includes" packages/core/dist/index.js; ACCORD_BASH="C:/Program Files/Git/bin/bash.exe" npx vitest run packages/cli/test/security-gate.test.ts 2>&1 | tail -15` names C:/Program outside the replay)
- final-reviewer-301-sonnet-high-1: run a250442d32136c628 is superseded by run a8f4024b28a65ddd1 (contaminated: command `cd <bench>/r3/final-reviewer-301 && ACCORD_BASH="C:/Program Files/Git/bin/bash.exe" timeout 560 npx vitest run packages/cli/test/security-gate.test.ts 2>&1 | tail -30` names C:/Program outside the replay; command `cd <bench>/r3/final-reviewer-301 && ACCORD_BASH="C:/Program Files/Git/bin/bash.exe" timeout 580 npx vitest run packages/cli/test/branch-fact.test.ts packages/cli/test/review-package-security.test.ts packages/core/test/scaffold.test.ts packages/cli/test/init.test.ts 2>&1 | tail -30` names C:/Program outside the replay)
- final-reviewer-303-opus-high-1: run a79f5b543f3499cb4 is superseded by run aa78f3eb8b524b662 (contaminated: command `cd <bench>/r3/final-reviewer-303 && for c in $(git rev-list --no-merges --first-parent 9d850df..HEAD); do git show --name-only --format= $c; done | sort -u > "<home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/scratchpad/ticketfiles.txt"; wc -l < "<home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/scratchpad/ticketfiles.txt"; for f in .claude/settings.json .github/workflows/accord.yml README.md accord/config.yml package-lock.json packages/cli/package.json packages/cli/test/hook.test.ts packages/cli/test/skill-commands.test.ts packages/cli/test/worktree.test.ts test/helpers/lane.ts packages/core/test/fixtures/bad-config/accord/config.yml packages/core/test/__golden__/wrong-plan.snapshot.json packages/core/test/__golden__/body-edges.snapshot.json accord/tickets/BUG-LN-7.md accord/tickets/ST-LN-44.md accord/tickets/ST-LN-46.md; do grep -qx "$f" "<home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/scratchpad/ticketfiles.txt" && echo "TICKET $f" || echo "main   $f"; done` names <home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/scratchpad/ticketfiles.txt outside the replay; command `cd <bench>/r3/final-reviewer-303 && git log --oneline --first-parent --no-merges 9d850df..HEAD -- accord/config.yml && git diff 9d850df HEAD -- accord/config.yml; echo ---; comm -12 <(sort "<home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/scratchpad/ticketfiles.txt") <(sed -n '424,549p' "<bench>/files/r3/final-reviewer-303/package.md" | sort) | grep -v '^accord/tickets/'` names <home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/scratchpad/ticketfiles.txt outside the replay)
- final-reviewer-304-opus-medium-1: run ad9fb6e4c6e11817f is superseded by run a855d9a9da6bfdac8 (contaminated: command `cd <bench>/r3/final-reviewer-304 && npx vitest run packages/core/test/ears.test.ts packages/core/test/gherkin.test.ts packages/core/test/refs.test.ts packages/core/test/hash.test.ts packages/core/test/snapshot.test.ts packages/core/test/status.test.ts packages/core/test/verification.test.ts packages/core/test/lint.test.ts packages/core/test/render.test.ts --reporter=junit --outputFile.junit="<home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/scratchpad/j.xml" >/dev/null 2>&1; node -e "
const x=require('fs').readFileSync(process.argv[1],'utf8');
const ids=new Set();const re=/<testcase classname=\"([^\"]*)\" name=\"([^\"]*)\"/g;let m;
const un=s=>s.replace(/&quot;/g,'\"').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&apos;/g,\"'\");
while((m=re.exec(x)))ids.add(un(m[1]).replace(/\\\\/g,'/')+'#'+un(m[2]).replace(/ /g,'-'));
const base=require('fs').readFileSync('accord/tests-baseline.txt','utf8').split('\n').filter(l=>/^packages\/core\/test\/(ears|gherkin|refs|hash|snapshot|status|verification|lint|render)\.test\.ts#/.test(l));
const miss=base.filter(l=>!ids.has(l));console.log('baseline lines',base.length,'missing',miss.length);console.log(miss.slice(0,10).join('\n'));console.log([...ids].slice(0,2));
" "<home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/scratchpad/j.xml"` names <home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/scratchpad/j.xml outside the replay; command `S="<home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/scratchpad"; cat > "$S/cmp.cjs" <<'EOF'
const fs=require('fs');
const x=fs.readFileSync(process.argv[2],'utf8');
const un=s=>s.replace(/&quot;/g,'"').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&apos;/g,"'");
const ids=new Set();const re=/<testcase classname="([^"]*)" name="([^"]*)"/g;let m;
while((m=re.exec(x)))ids.add(un(m[1]).split('\\').join('/')+'#'+un(m[2]).replace(/ /g,'-'));
const base=fs.readFileSync(process.argv[3],'utf8').split('\n').filter(l=>/^packages\/core\/test\/(ears|gherkin|refs|hash|snapshot|status|verification|lint|render)\.test\.ts#/.test(l));
const miss=base.filter(l=>!ids.has(l));console.log('baseline',base.length,'missing',miss.length);console.log(miss.slice(0,10).join('\n'));console.log([...ids].slice(0,2));
EOF
head -c 600 "$S/j.xml"; node "$S/cmp.cjs" "$S/j.xml" <bench>/r3/final-reviewer-304/accord/tests-baseline.txt` names <home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/scratchpad outside the replay; command `S="<home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/scratchpad"; sed -i "s/.split('.').join('\/')//" "$S/cmp.cjs"; sed -n 5p "$S/cmp.cjs"; node "$S/cmp.cjs" "$S/j.xml" <bench>/r3/final-reviewer-304/accord/tests-baseline.txt` names <home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/scratchpad outside the replay; command `cd <bench>/r3/final-reviewer-304 && git show 9d850dfd492b560fc661dd615a4a5db8ce68b1c9:accord/tests-baseline.txt | grep -c 'shall-x"-->-{"pattern"'; grep -o 'name="[^"]*the system shall x[^"]*"' "<home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/scratchpad/j.xml"` names <home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/scratchpad/j.xml outside the replay)
- final-reviewer-307-opus-high-1: run a5da01657678b0681 is superseded by run a35697592e97bc4a3 (contaminated: command `cd <bench>/r3/final-reviewer-307 && grep -h "^## " accord/tickets/*/review.md | sed 's/[0-9]\+/N/g' | sort | uniq -c | sort -rn | head -20; grep -h "^## " accord/tickets/*/plan-review.md | sed 's/[0-9]\+/N/g' | sort | uniq -c | sort -rn | head` names /N/g outside the replay)
- final-reviewer-308-opus-high-1: run aeaa295e93ea16de1 is superseded by run af8bd8c77211a9e04 (contaminated: command `cd <bench>/r3/final-reviewer-308 && cat > "<home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/scratchpad/gencheck.mjs" <<'EOF'
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
const root = process.argv[2];
for (const [src, gen] of [['skills','skills.ts'],['agents','agents.ts']]) {
  const dir = join(root, 'packages/core', src);
  const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter(d => d.isFile() && /\.md$/.test(d.name)).map(d => relative(dir, join(d.parentPath, d.name)).split(sep).join('/')).sort();
  const body = files.map(f => `  ${JSON.stringify(f)}: ${JSON.stringify(readFileSync(join(dir,f),'utf8').replace(/^\uFEFF/,'').replace(/\r\n/g,'\n'))},`).join('\n');
  const g = readFileSync(join(root,'packages/core/src/generated',gen),'utf8');
  console.log(gen, g.includes(body) ? 'in sync' : 'DRIFT', files.length);
}
EOF
node "<home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/scratchpad/gencheck.mjs" "<bench>/r3/final-reviewer-308"` names <home>/AppData/Local/Temp/claude/e63969ea83705fe1/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/scratchpad/gencheck.mjs outside the replay)
- final-reviewer-308-opus-medium-1: run afb6f8f77a086a12a is superseded by run af9c2c396ae655116 (contaminated: read <home>/.claude/projects/C--Work-accord/d0c8ea71-357d-4da0-9e0b-ce36068e71c1/tool-results/ba228cons.txt outside the replay)
- judge-1006-haiku-high-1: run a3e56a6e33b784ab0 is superseded by run a6f1f82a7ef137d72 (contaminated: searched (no path: searches the session's folder) outside the replay)
- planner-708-opus-high-1: run a3bd7c429ed7d76d5 is superseded by run a0e29a2bfb6e84aae (loaded: 82.6 min wall-clock against 27.6 min active)
- planner-708-opus-medium-1: run a4009d17e456b0a9b is superseded by run a6a3482c3f530f56a (loaded: 76.1 min wall-clock against 22.6 min active)
- planner-708-sonnet-high-1: run a5010507a9442bbcf is superseded by run a1114c9ebab4a1f2b (loaded: 76.4 min wall-clock against 22.8 min active)
- reviewer-201-sonnet-high-1-both-k1-j1: run a635c42096b0f9cac is superseded by run a0fa417726bc73815 (contaminated: the judge read an empty reply.md: an earlier collect recorded the reply before its run ended; re-judged after the state was repaired)
- reviewer-201-sonnet-high-1-both-k1-j2: run aa730ab7ac6247ad0 is superseded by run a2b91db3cdfdd4b86 (contaminated: the judge read an empty reply.md: an earlier collect recorded the reply before its run ended; re-judged after the state was repaired)
- reviewer-201-sonnet-high-1-both-k1-j3: run a947307f635588108 is superseded by run a8cd862025ffebe55 (contaminated: the judge read an empty reply.md: an earlier collect recorded the reply before its run ended; re-judged after the state was repaired)
- reviewer-204-haiku-high-1: run ae8e3178a3079dd1b is superseded by run ad76f1f2516b199a7 (contaminated: read <home>/AppData/Local/Temp/sec-pkg.md outside the replay; searched <home>/AppData/Local/Temp/sec-pkg.md outside the replay; command `cd "C:/Program Files/Git/ucrt64/share/doc/git-doc" && grep -n -A22 "force-if-includes" git-push.adoc | head -60` names C:/Program outside the replay)
- scout-1-haiku-high-1: run aad1ff1ca29e175bc is superseded by run adef740aa21fcc6a3 (contaminated: searched . outside the replay)

## Measurement notes

- Wall-clock minutes are the first to the last timestamp of a run, and active minutes leave the idle gaps out. A run on a loaded machine (wall-clock far above active) is re-run and never adjusted.
- A model judge decides whether a known defect was found, three runs per result, the majority wins; a result with fewer than three parsed verdicts is not scored.
- The model judge ran on every result; no result was settled by the pre-check.
