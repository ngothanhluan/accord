# accord

A contract for AI-assisted software delivery.

Accord adds a small, fixed folder to your repository. Before an agent writes code, that folder records what a feature is for, what it must do, how it must look, and how you will know it is done. Afterwards the work is verified against those same acceptance criteria. A CLI checks the contract deterministically, so an agent cannot skip it.

Intent, approach, plan, build, review and verify are the stages a ticket passes through, not job titles. One person can take a ticket through all of them, or a team can share them. No gate reads who anyone is, so the same rules hold either way.

Released: `@accord-dev/accord@0.28.1` on npm. See [docs/design.md](docs/design.md) for the design and the reasoning behind it.

## The problem

AI coding agents produce features that pass their own tests and still miss what the user meant. The largest measured cause is an agent ignoring instructions it already had, not a missing spec. The second is a spec that never captured intent, and verification done without acceptance criteria to check against. Accord addresses both. Whoever holds the intent captures it and the acceptance criteria up front, and a Done gate checks the result against those criteria, independently of the agent that built it.

## What it is

- A folder convention. A fixed `accord/` folder at the repository root holds `config.yml`, `product/` (glossary, business rules, conventions), `tickets/<id>.md` (epics, stories and bugs are all tickets; a story names its epic with `parent:`), `tickets/<id>/` (the ticket's records, such as `tickets/<id>/verification.md`), and `assets/<id>/` (the design reference of each ticket, such as a prototype). Tracker links are a `tracker:` map keyed by adapter, for example `tracker: { github-issues: "1234" }`.
- Plain-text formats that a person and a model can both read and a linter can check: EARS for requirements, Gherkin for acceptance criteria, and YAML frontmatter with a JSON schema.
- Gates. Ready passes before work starts. Done passes only when a fresh agent context, not the one that wrote the code, has verified the work against the acceptance criteria and the test evidence matches.
- A workflow shipped as skill files, one definition each, rendered for every coding agent you list: Claude Code, Codex, Cursor and Copilot.
- Lanes sized to the work, each ticket worked in its own git worktree. See [Usage](#usage).
- Tests as evidence, never as a claim. `accord task-done` and `accord gate done` read only the JUnit report that `tests.report` names in `config.yml`. The CLI never runs a test command itself.
- Trackers, design tools and a future multi-repo hub are adapters, never requirements. The default tracker is `none`. `tracker.adapter` also takes `github-issues` (`GITHUB_TOKEN`, or the `gh` CLI), `jira` (`JIRA_EMAIL` and `JIRA_API_TOKEN` for Cloud, or `JIRA_PAT` for Server and Data Center, with an https `url`), `linear` (`LINEAR_API_KEY`) and `script` (a `command` of your own that prints JSON, run only after you allow it with `accord trust`). Tokens come from your environment and are never written to a file. Tracker data is display only: `accord status` shows title, state and labels, a failure is one warning, and it never changes a gate, a lint result or an exit code. See [docs/releases.md](docs/releases.md) for the script contract.

## What it is not

- Not another spec-generation CLI. It sits beside whatever agent you already work through, and does not replace it.
- Not a ticket system. Your tracker stays your tracker.
- Not a database. Git is the only source of truth: the contract is files in your repository, versioned with the code it describes.

## Usage

### 1. Requirements

Node 22.12 or newer. Run accord through npx with an exact version, so nothing needs installing:

```sh
npx --yes @accord-dev/accord@0.28.1 <command>
```

Or install it globally and run `accord <command>`:

```sh
npm i -g @accord-dev/accord@0.28.1
```

The global install must be the same version the repository pins (see [Version pin](#8-version-pin-and-upgrading)).

### 2. Initialise a repository

In the repository root:

```sh
npx --yes @accord-dev/accord@0.28.1 init
```

`init` asks nothing and takes no options. It never overwrites `accord/config.yml`, the product files or the workflow when they exist. The skill, agent and pane copies are accord's own and are rewritten to this version, and the hooks are merged into existing settings. Each path is printed as `created`, `skipped`, `appended`, `updated`, `unchanged` or `overwrote local edits`. It writes:

- `accord/config.yml`, pinned to the running version, with `runtimes: [claude, codex]` and a comment on every key.
- `accord/product/glossary.md`, `accord/product/business-rules.md` and `accord/product/conventions.md`, from templates.
- `.github/workflows/accord.yml`, a GitHub Actions workflow that runs `lint` and `gate done` on the tickets a pull request changes, with the same pinned version.
- The skills: `/accord`, whose stage files (`intent.md`, `approach.md`, `plan.md`, `build.md`, `review.md`, `verify.md`) hold the six lane M stages, and the seven commands a person calls on their own, `/accord-upgrade`, `/accord-audit`, `/accord-debug`, `/accord-onboard`, `/accord-config`, `/accord-resolve-pr` and `/accord-review-pr`, plus `accord-designer`, which is opt-in: it is installed only when `roles` lists `designer` (see Daily use). Claude Code reads them from `.claude/skills/`, Codex from `.agents/skills/`.
- For Claude Code only: the accord agents in `.claude/agents/`, the accord pane plugin in `.claude/accord-panel/`, the launcher `.claude/accord.mjs` that every hook runs (it needs Claude Code 2.1.139 or newer), and in `.claude/settings.json` the session hooks, one that lets only the `accord-verifier` subagent write `verification.md`, and the keys that enable the pane. Existing settings are kept.
- A short accord block appended to `AGENTS.md` and `CLAUDE.md`, or those files created.

When `init` detects values for your settings (the merge style, the commit wording, the test commands), it prints each as a `proposal:` line and a `proposals:` count, writes none of them, and ends by naming `/accord-onboard`, which confirms them one by one, each only on your yes. When it detects nothing, the closing line is `proposals: 0, accord init detected none here; type /accord-onboard to scan the repository for settings`, and the scan is what looks for them.

Then edit `accord/config.yml`. Before the first ticket that carries a `@test:` scenario, remove the `# ` from the commented `tests:` and `report:` lines at its end, and set `report:` to the JUnit report your test runner writes.

### 3. Commit what init wrote

```sh
git status   # check the list holds only what init printed
git add accord .github .claude .agents AGENTS.md CLAUDE.md   # leave out any of these init did not print
git commit -m "accord init"
git push
```

Teammates get the same skills, hooks and pane by pulling. The skills run a bare `accord` command. In Claude Code, the session hook tells the agent to run it through `npx` at the pinned version when `accord` is not on PATH. In Codex, Cursor and Copilot there is no such hook, so each person installs the pinned version globally (`npm i -g @accord-dev/accord@0.28.1`).

### 4. Make the accord check a merge gate

accord changes no GitHub setting, so nothing yet stops a pull request from merging when the accord check fails. `accord init` prints these steps; a repository admin does them once on GitHub:

1. Open Settings > Rules > Rulesets and add a branch ruleset that targets the default branch, or open Settings > Branches and add a branch protection rule for it.
2. Turn on "Require status checks to pass" and add the check "lint and gate the tickets this pull request touches"; it is listed once the accord workflow has run on a pull request.
3. Turn on "Require branches to be up to date before merging", so the suite CI runs on a pull request is the suite of what the merge will hold.

The verify stage of `/accord` reads these rules with `gh` and says in its report when the check is not required or branches need not be up to date.

### 5. Daily use in your coding agent

The menu is eight commands. Work starts from `/accord` inside the agent session; the other seven are the ones a person calls on their own:

| Command | What it does |
|---|---|
| `/accord [request]` | With no text, the dashboard: your tickets, the team's, and what is ready to pick up, with the actions that apply. With text, in your own words and any language, accord routes it by intent: a change starts work (accord proposes a lane with its reason; you may override it), a question is answered, an idea is queued as a draft ticket for later (from any session, without leaving the ticket you are on), and a ticket you name or describe is resumed at the stage and step it reached, or claimed and started when nobody holds it. There is nothing special to type. |
| `/accord-audit` | Optional. Report what a machine can see about your conventions (linter and its rules, formatter, type checking, tests, languages, folders, PR template, commit rule), each gap with its fix, and draft conventions from the code, line by line, only on your yes. Nothing runs it for you. |
| `/accord-upgrade` | Move the repository to a newer accord release (see [Version pin](#8-version-pin-and-upgrading)). |
| `/accord-debug [ticket id] [failure]` | Find a root cause with a debugger before any fix when something fails for a reason nobody has shown, and keep the investigation in the ticket's `debug.md`. It also works on an issue no ticket holds: it finds the root cause, fixes nothing and offers a ticket, and the notes live in a private temp file that `accord debug path` names. |
| `/accord-onboard` | After `accord init`, or to look at the repository again: your coding agent scans it area by area with read-only scouts and proposes settings, each with a file and line or a count; `accord init`'s own proposal wins on the same key; you confirm each one at a time, and only what you confirm is written. A script that runs only after `accord trust` is never proposed. |
| `/accord-config [area]` | View or change the settings area by area (`accord config areas` lists them). What `accord init` detected shows as a recommendation; nothing is scanned, and a value is written only through `accord config set` after your yes. |
| `/accord-resolve-pr <PR \| ticket id>` | Handle the feedback on a ticket's open pull request: a fresh read-only judge checks every comment before any is fixed (a bug claim holds only on a test that failed before any fix), each fixed comment is re-checked against the new code before its reply, the fixes go through the ticket's stages, and replies are posted only after your yes. It takes a number, a link or a ticket id, and asks for one when you give none. |
| `/accord-review-pr <PR \| branch>` | Review code or a pull request accord did not build, read-only: a fresh read-only judge checks each finding first, a finding that does not hold is dropped with its reason, one it cannot settle by reading is marked for a manual check, and findings are posted to the pull request only after your yes. |

The design-reference skill, `accord-designer`, is opt-in: it is installed only when `roles` lists `designer`, and it is no part of the eight.

Lanes:

- S, a small fix (a bug, a copy change, one flag). The session writes one line for what it understood and one for when it is done, makes the change, runs the affected tests, and runs review rounds with a fresh reviewer until no Must finding is open. Then `gate done` and a pull request.
- M, a feature (one story). It passes through six stages. They are files of `/accord`, which reads the one for the ticket's stage from `accord anchor`, in a new session and after every `/clear` or compaction too (on tools without the session hooks `accord anchor` also prints the rules first, and in lane S the team's conventions at build and review):
  1. intent (`intent.md`): an interview that writes the intent, acceptance criteria, vetoes and decisions, then the discuss stage: it asks the owner every gray area one at a time, with a recommended default and what each choice costs, and writes each answer as a Decision.
  2. approach (`approach.md`): the planner drafts the lightest approach that works, a critic argues against it in at most two rounds `accord round <id> --approach` counts, and the owner approves the whole ticket once, from `accord show <id> --approval --short`.
  3. plan (`plan.md`): a task-by-task plan that lists tasks, criteria, files, interfaces and dependencies, checked by `accord gate plan`, and one plan checker checks it in at most three rounds.
  4. build (`build.md`): one fresh executor per task, each recorded with `accord task-done`.
  5. review (`review.md`): reviewers until no Must is open and every Should is fixed.
  6. verify (`verify.md`): a fresh verifier checks each criterion, writes `verification.md`, and `accord gate done` runs once the owner approves.

  `/accord-debug` finds a root cause before any fix when something fails for a reason nobody has shown.
- R, research: a question accord cannot answer from the code, with no change asked. `accord new ticket <id> --lane R` writes a ticket with a question, a timebox and a token budget the owner sets, quoted under `## Decisions`. The session researches within them, checks `accord budget <id>` between steps and stops to ask the owner past either, and ends in a record under `accord/research/`, written on its branch after the claim, that the ticket lists under `research:`; an older record listed there is evidence, not the result. There is no approach, plan, critic, review or verification; `accord gate done` refuses a branch that changes the shipped packages.
- L, an epic, proposed when a request names three or more parts that would each be a story of its own: `/accord <request>` interviews the owner once (why, for whom, the Vetoes, the Decisions), proposes a split into two to ten stories linked by `depends_on`, and on the owner's yes runs `accord new ticket --type epic --lane L --split <file> --queue`, which queues the epic and every story in one pull request. Each story then runs lane M, picked up in its own worktree. The epic itself gets no approach or plan critique.
- P (a project) is not built yet; accord proposes an epic instead.

A request moves from S to M when it changes a public interface or schema, touches a listed sensitive area or auth, money, migration or data deletion, has more than one plausible reading that one question cannot settle, or is expected to touch more than 5 files or more than 3 code areas, tests and generated copies not counted. A scout reads the code before any lane is proposed; `accord scout check` checks the citations and logged searches of its report and prints the lane numbers, and the report is saved as `accord/tickets/<id>/scout.md`, which `accord approve` requires of a lane M ticket, judged by the same check at the commit that last changed it, unless the file holds a `skipped: <reason>` line. A lane S ticket records the files it expects to touch, and `accord gate done` fails it when it touches others. A lane only rises, except that a lane M ticket whose intent is not yet approved may move to lane S in place, keeping its id, branch and worktree.

Each ticket is worked in its own git worktree, the sibling folder `<repository folder>-<id in lower case>`, prepared by the `setup` commands listed in `config.yml`; a new worktree with no `accord/config.yml` (a local-only install, whose accord files git excludes) gets the setup of the checkout that opens it, and a new claim with no `branch` template on the default branch is named by the checkout's `branch`. The `branch` template may hold `{type}` (the ticket's `change:` word, one of `branch_types`) and `{slug}` (the title in kebab-case, cut at `branch_slug_length`), as in `{type}/{id}-{slug}`. `accord worktree open <id>` prints the folder and the `/accord continue <id>` line to type in a session opened there. Tickets done on the remote main branch have their worktree and branches removed by `accord worktree clean`, which `/accord` runs.

In Claude Code, the pane beside the chat has two tabs: the ticket this worktree claimed, with its stages, running agents, review rounds, criteria and log, and the dashboard. It is built for the terminal and for the Desktop Code tab; the Desktop Code tab has not yet been checked in a live session.

### 6. Other runtimes

`runtimes:` in `accord/config.yml` decides which skill folders accord writes. `claude` writes `.claude/skills/` and also the agents, the pane and the hooks; `codex` writes `.agents/skills/`. Cursor and Copilot read both folders, so the default `runtimes: [claude, codex]` already serves all four tools, and listing `cursor` or `copilot` adds nothing.

After you change `runtimes:`, write the copies again and commit what it prints:

```sh
npx --yes @accord-dev/accord@0.28.1 skills sync
```

`skills sync` and `accord upgrade` delete only files accord once rendered and no longer renders (a skill folder of an older release, such as the folders of the commands that became files of `/accord`, or `.claude/agents/accord-architect.md`), and only while the file's marker shows nobody edited it. Each deleted file prints as `removed`, and a skill folder that emptied is removed with it. An edited copy stays: it is listed as an orphan with the command that removes it, and so is the folder that holds it. A file you wrote yourself is never touched. When you remove a runtime, `skills sync` lists the copies it no longer writes, and you delete them yourself.

### 7. CLI commands for people and CI

The skills call the CLI for you. These are the commands most useful to run by hand or in CI. Bare `accord` needs the global install at the pinned version; without it, put `npx --yes @accord-dev/accord@0.28.1` in place of `accord`. Run `accord --help` for the full list, and `accord <command> --help` for each one.

| Command | What it does |
|---|---|
| `accord lint [--json]` | Report every finding in the accord folder. |
| `accord gate ready <id>` | Report whether the ticket passes the Ready gate. |
| `accord gate plan <id>` | Report whether the ticket passes the plan gate. |
| `accord gate done <id>` | Report whether the ticket passes the Done gate. A slop hit of the ticket's diff (the `## Slop` list of `accord review-package`) must be fixed or named by a `slop:<kind> <path>:<line> — <reason>` line in the last `## Round` of `review.md`, else `gate.slop-unresolved` refuses; only for tickets claimed at or after the release that ships it. |
| `accord status [--json] [--all]` | Print one row per ticket; `--all` includes archived tickets. |
| `accord dashboard [--json] [--suggestions]` | Print the ranked dashboard sections for you. With `git config accord.who initials` a teammate shows as the initials `people` holds for their email; `--json` keeps `claimedBy` the email and adds `claimedByShown` in that mode only. `--suggestions` adds scout suggestions from the last tickets' run records, text only; `/accord` passes it, the pane never does. |
| `accord show <id> [--json | --approval [--short]]` | Print one ticket: its intent and each criterion with its state. `--approval` prints what the owner approves, and `--short` the shorter view the owner's yes is asked from. The Holder line follows `accord.who`; `--json` keeps `holder` the email and adds `holderShown` in initials mode only. |
| `accord scout check <file> [--ticket <id>]` | Check a scout report's citations and logged searches against the files git tracks, and print its lane numbers. `--ticket` leaves that ticket's own files and listed research records out of every search, as for a saved `scout.md`. A failing check ends with the next dispatch up the ladder (or `ask the owner:`), and a clean reply's wiring candidates must be answered under `## Wiring`. |
| `accord new ticket [id] [--lane <lane>] [--title <text>] [--change <word>] [--queue] [--note <line>] [--related <ids>] [--no-dup-check] [--split <file>]` | Write `accord/tickets/<id>.md` from the template, or from the lane's template under `--lane` (S, M, L, P, or R for research). `--title` sets the title, and a lane S or M ticket or a queued one needs it; `--change <word>` writes the ticket's `change:`, one word of `branch_types`, which a `branch` template with `{type}` needs to name the claim branch; before writing, the command prints the most similar tickets and creates nothing until `--related <ids>` or `--related none` is given; `--no-dup-check` lets a script create without that check and says so; `--queue` with up to four `--note <line>` writes a draft on a backlog branch off the default branch instead of the working tree; `--split <file>` writes an epic and its stories in one step. |
| `accord budget <id>` | Report whether a lane R ticket is within its timebox and token budget since its claim commit (exit 1 means stop and ask the owner), and print the `Spent:` line its research record states. Tokens read `not measured` when the checkout's own transcripts do not cover the time since the claim. |
| `accord record round <id> <reply> [--plan | --approach] [--final] [--lens <name>] [--append] [--head <sha>]` | Append the next round to the ticket's record from the agent's reply file, so no session types the round grammar: `approach-review.md` (`--approach`) and `plan-review.md` (`--plan`) from the critic's reply, `review.md` (no kind flag) from a reviewer's. It writes the version line, the round heading (for a review round the commit of HEAD or `--head`, ` (final review)` with `--final`, ` (added code round 1)` where `accord round` asks for it), each finding as accord reads it with its `rests on:`, `test:`, `command:` and `risk:` marks, `No findings` for an empty reply, a review round's `Security:` line from its package's triggers and its `Lens: <name> ran` line, and copies a reviewer's `slop:`, `Confirmed wording-only:` and `Not an interface:` lines. From 0.24.0 `--lens <name>` ends each finding of the reply ` — lens: <name>`, built-in lenses included, and a Nice finding is left out; `--append` adds a second reply (the security reviewer's, a team lens's, the security critic's) to the round. A reply the record grammar rejects, or one that holds a heading, a verdict, a Ruling or a `Round record:` line, is refused with its reply line (exit 1) and nothing is written. It commits nothing, and two runs on one ticket never lose a write: the second finds the lock and refuses. |
| `accord commit check <file>` | Judge the first line of a commit message file against `commits.message` in `accord/config.yml` (the `conventional` preset or your own pattern): exit 0 when it passes or no rule is set, exit 1 naming the rule and a message that passes, exit 2 when the file cannot be read or the pattern is not in force. Merge commits and `Revert "..."` subjects are exempt where `accord task-done` and `accord gate done` apply the rule: it covers commits on a ticket branch, for a ticket claimed at or after the release that added it. |
| `accord commit message <id>` | Run `commits.message.command`, your script that builds the message (a Jira key, say), only after `accord trust` allowed it, with `ACCORD_TICKET`, `ACCORD_TICKET_FILE`, `ACCORD_BASE_REF` and `ACCORD_ROOT` in its environment (`ACCORD_TICKET_FILE` is the ticket file's absolute path with forward slashes; `ACCORD_ROOT` is the checkout root as the platform writes it): its first output line is the subject and the rest the body. The message goes to a file under `.git`, printed as `message-file: <path>` for `git commit -F`, and is then judged like `accord commit check`. |
| `accord config areas [<area>]` | Print the settings area by area: `area: <id> - <title>`, then `  <key> = <value, or unset> - <what it controls>` for each key, and a `  proposal: <key> = <value>  (evidence: <text>)` line where `accord init`'s detection has one. It reads and writes nothing; `--json` prints the same as one document. `--proposals <file>` merges the onboarding scan's proposals (a JSON array of `{ key, value, evidence }`, at most 100, UTF-8 or UTF-16) with `accord init`'s, init's winning on the same key, an ancestor or a descendant, marks each proposal `[init]` or `[scan]`, and prints each one it refuses as `dropped: <key> = <value>  (<reason>)`: a script behind `accord trust`, a value `accord config set` would refuse, the current value, evidence with a line break or a control character, with no file and line or count, or a citation that does not resolve, or a value with a control character, over 1000 characters or nested over 8 levels. `/accord-config` walks it. |
| `accord debug path [--json]` | Print `path: <file>` and `episode: open` or `episode: none` for `/accord-debug` on an issue no ticket holds. The file is in a private folder of the system temp directory (`accord-debug-<user hash>/<repository hash>.md`), the same for every worktree of one repository: never committed, kept across `/clear`, and lost on a temp clean-up or a reboot, which ends the investigation and no work. It creates the folder (mode 0700; on Windows with an access list for SYSTEM, Administrators and you alone) and an empty file when absent, and refuses, changing nothing, a link, a folder another account owns or can open (judged by owner and mode on Linux and macOS, by the owner and access list of the folder and of the state file on Windows; the refusal names TMPDIR or TEMP, which moves the folder), and a file over 1 MiB. A filesystem that stores no modes, such as WSL on `/mnt/c`, is accepted for the folder's owner. In Claude Code, a session resumed with no active ticket prints `Unfinished: <path>: resume the debugger with /accord-debug` while the file holds an open investigation, read through the same folder check, and stops after seven days without a write to the file (`accord debug path` still reports the episode open). |
| `accord audit` | Report what a machine can see about the repository's conventions and about accord's own setup: `fact: <name>: <value>` lines (`languages`, `layout`, `linter`, `linter-rules`, `formatter`, `typecheck`, `tests`, `pr-template`, `commit-rule`, `conventions`, `npm-latest`, `rendered-files`, `new-key`, `who`, `work-ages`, `worktree-refs`, `claim-unpushed`, `deferred-marks`, `tests-baseline`, `team-audit`), then `gap: <id>: <text> - fix: <fix>` lines: conventions (`conventions-empty`, `conventions-thin`, `no-linter`, `no-formatter`, `typecheck-loose`, `no-pr-template`, `commit-rule-unset`, `subject-breaks-rule`), setup (`pin-mismatch`, `pin-behind-latest`, `config-invalid`, `workflow-missing`, `workflow-pin`, `workflow-timeout`, `render-missing`, `render-edited`, `render-orphan`, `render-retired`, `hook-missing`, `hook-edited`, `hook-doubled`, `script-untrusted`, `script-trust-stale`, `security-file`), work hygiene (`ticket-idle`: a claimed ticket with no activity for longer than `stale_days`, naming the claimer; `draft-stale`: an unclaimed draft nobody touched for longer than `stale_draft_days`, naming its creator; `worktree-leftover`: each worktree or branch an offline dry run of `accord worktree clean` would remove, with the person who made its tip; `branch-orphan`: a claim branch whose ticket exists nowhere; `claim-unpushed`: a local claim branch never pushed whose tip is older than `stale_days`; `deferred-undecided`: a Must or Should deferred item of a finished ticket with no owner's mark, on every lane, for tickets claimed from the release that introduced the mark on; `baseline-removable`: lines of `accord/tests-baseline.txt` that can be deleted, from a fresh full test report only, at most ten per run, with the line numbers; these read the branches already in this clone, fetch nothing, delete nothing and print branch commands they never run) and the team's own script (`team-audit`, from `audit.command`, run only after `accord trust audit.command@<digest>`), then `gaps: <n>`. The latest release is read from npm, and an unreachable registry prints `npm-latest: no observation`, never that the version is current. It exits 0 whenever it ran, calls no model, writes nothing in the repository (it never edits the security file, a trust allow or config.yml), and no gate runs it. It runs under a version pin mismatch and reports it as a `pin-mismatch` gap. |
| `accord deferred <id>` | Print the Must and Should items under the ticket ledger's `## Deferred` that carry no owner's mark, one `Must: <text>` or `Should: <text>` line each, or `no Must or Should deferred items`. The owner's answer is a mark at the end of the item's line, written by the verify skill: ` → <id>` for an item queued as a draft ticket, or ` → #<n>` when the id is only digits (`→ 42` is prose, as in `3 → 42`, not a mark), ` → declined` for one the owner left out (the arrow is U+2192; ASCII `->` is not a mark). It only reads and calls no model; no gate looks at its answer. |
| `accord conventions write <file>` | Append the convention lines the owner accepted in `/accord-audit` (each `- <convention> — enforced by: <rule id or prose>`, at most 300 characters, and each passing the same line check accord uses when it delivers the file) to `accord/product/conventions.md` as the default branch has it, commit them with the `conventions` subject on a new branch `conventions/<date>` in a temporary worktree and push it, printing `branch:`, `base:` and `title:`. A line already in the file is skipped and named; a line it cannot read, or a branch origin already has, is exit 2. The checkout is not touched and nothing is merged. |
| `accord pr <id>` | Write the title and the body file of a ticket's pull request, for the step that opens it (`gh pr create --title "<title>" --body-file <path>`; accord never calls `gh` itself). It prints `title: <id>: <title>`, `body-file: <path>` (`<git dir>/accord-pr-<id>.md`, one per worktree, never tracked), then `template: <path>`, `script: pr.command` or `template: none`, then one `remaining: <heading>` line per template section the ticket could not fill, for you to write. The body is the repository's PR template with every heading kept and the ticket's id, title, Intent, acceptance criteria and test evidence filled in: `pr.template` in `accord/config.yml` names one tracked file; else a single `pull_request_template` in `.github/`, the root or `docs/` (any case, `_` or `-`); else the first `.md` file of the first `PULL_REQUEST_TEMPLATE/` folder, printed as `template: <path> (first of N; set pr.template to choose)`. `pr.command` is your own script that replaces the template: it runs only after `accord trust`, with `ACCORD_TICKET`, `ACCORD_TICKET_FILE`, `ACCORD_BASE_REF` and `ACCORD_ROOT` in its environment (`ACCORD_TICKET_FILE` is the ticket file's absolute path with forward slashes; `ACCORD_ROOT` is the checkout root as the platform writes it); its first output line is the title and the rest the body; a non-zero exit, a timeout (60 s), more than 1 MiB of output or an empty first line stops with its stderr, with no fallback to the template. With neither, the body is one `- <subject>` line per commit of the branch (an epic's Intent). A title with a double quote, a backtick, `$`, a backslash, a control character or a line break is refused, because the skills pass it inside a quoted argument. `--slice <n>` writes the pull request of slice n of a sliced plan; for a slice built in another repository it prints `repository:`, `head:` and `base:` for `gh pr create --repo`, and in a plan that names another repository every slice's body states the deploy order. |
| `accord pr wait <id>` | Follow the ticket's pull request with `gh` and no model, reading only, for the session that finished the ticket (`accord pr build <id>` is `accord pr <id>` spelled out, the default of the `pr` group). It asks every 45 seconds and prints, as its last line, `pr-wait: merged #<n>`, `pr-wait: closed #<n>`, `pr-wait: feedback #<n>: <counts> from <logins>` (a comment, review or inline comment made after the head commit by an owner, member or collaborator, or a standing change request, never its text), `pr-wait: ci-failed #<n>: <check names>` or `pr-wait: limit #<n> after <m> minutes (<f> polls failed)`, and exits 0; `pr-wait: unavailable: ...` (`gh` missing, not logged in or too old) and `pr-wait: no pull request for <branch>` exit 2. For a plan with a slice in another repository it follows the lowest unmerged slice across the repositories (reading another repository's pull requests with that repository's own remote), moves a base only between two slices of one repository, and ends on `pr-wait: released slice <k>: slice <j> (<repository>) merged #<n>` when slice k waited on a slice of another repository that has merged. The limit is `pr.wait_minutes` in `accord/config.yml` (1 to 120, default 120); `review.post` is `draft`, the only level built, so replies to feedback wait for the owner. Nothing is written to the ticket. |
| `accord pr ready <id> [--slice <n>]` | Mark the ticket's pull request ready for review with `gh`, only when every earlier slice that is built in another repository has a merged pull request, so the deploy order is held: it prints `ready: #<n>` (or `ready: #<n> (already)`), or `held: slice <n> waits for <repository> slice <k> (#<pr>)` and exits 1 with nothing changed. Without `--slice` it takes the claim branch's pull request. The verify skill calls this and never `gh pr ready` itself. |
| `accord repos set <name> <path>` | Store where the clone of the repository `repos.<name>` of `accord/config.yml` lives on this machine, in `<git common dir>/accord/repos` (never committed), after checking that the folder is a clone whose configured origin names the declared `remote`; a clone with another origin is refused, naming both URLs. accord never clones: when no clone is found beside this checkout, a command that needs it ends in the exact `git clone` line to run. |
| `accord repos status [<id>]` | With no id, one line per declared repository: where its clone is, or why it is not usable. With a ticket id, per other repository the plan names: the clone, the worktree, the suite and the folder to run it in, each slice's branch, head and pull request (open, draft, merged, closed, none), the `record:` lines the verifier copies into the `## Repository <name>` section of `verification.md`, and a `held:` line for a slice that waits for an earlier slice of another repository. It reads only and stores no path; pull requests come from `gh` with that repository's own remote. |
| `accord repos baseline <name> --id <id>` | Fetch the other repository's default branch from its origin without a prompt and print the `baseline_<name>: <sha>` line for the ticket's `plan.md` frontmatter; the listing of its files at that commit is written under `.accord-reports/<id>/repos/<name>.files`, for the planner to name `<name>:<path>` from. |
| `accord trust [<script>@<digest>...] [--revoke]` | With no script named, show each script `accord/config.yml` declares (`tracker.command` under the `script` adapter, `git.sync`, `build.regenerate`, which `accord worktree task merge` prints for the build stage to run only once it is allowed, `commits.message.command`, which builds a commit message, and `pr.command`, which builds a pull request's title and body): its command, a digest of what it covers, the files an allow covers and the ones that changed, and allow nothing. `accord trust git.sync@<digest>`, `accord trust tracker.command@<digest>`, `accord trust commits.message.command@<digest>` or `accord trust pr.command@<digest>`, with the digest the preview printed, allows that script in this repository, and refuses if the files changed since: a local record inside `.git`, never committed, bound to the command and the files it reaches (the script's whole folder, the package.json script `npm run` runs), so a change to either asks again. accord checks only the files it lists; anything else the command loads is not checked, so whoever allows a script must review the pull request that changed it. `--revoke` withdraws the allows. |
| `accord review-package <id> [--base <ref>] [--security [--round <n>] \| --lens <name> --round <k>] [--out <file>]` | Print the commits, stat and diff a reviewer reads, with the security triggers the diff matched and a `## Slop` section: the commented-out code, empty catch blocks, `any`-style types, new dependencies, grown files and new files nothing names (TypeScript and JavaScript, C#, Python, HTML and CSS, plus a team's patterns from `accord/product/slop.md`) that the ticket's whole diff adds, one `slop:<kind> <path>:<line>` each. `--security` prints the security package instead: the checklist, the triggers and only the hunks they match, whole, with their context (a path match is cut at 300 lines, and the cut says how many lines it left out). `--security --round <n>` prints it for the n-th round of `review.md`, over the range `accord round` and `accord gate done` check; a `(final review)` round has none. For a lane M, L or P ticket the package of round 1 and of the final review prints a `## Team lenses` section: each lens a team keeps at `accord/lenses/<name>.md` (read at the default branch) whose `paths:` the ticket's diff matches, or that has none, with its `on_finding:` mode and its checklist, one `### Lens <name>` block each; a repository with no lens file prints no such section. `--lens <name> --round <k>` prints round k's range with only that lens's checklist, the command `accord round` names when a round lacks its `Lens: <name> ran` line. The package ends with the ruleset, a story's epic block, the default branch's copy of `accord/product/conventions.md` under `## Conventions` (the rules in force) and the branch's own change to that file under `## Product files changed`. `--out <file>` writes the package into the git-ignored `.accord-reports/<id>/` folder and prints a `Head:` line and the file path. |
| `accord round <id> [--plan \| --approach]` | Print the next review round (or plan or approach critique round) with its cap, or the stop or refusal, from the ticket's record. A version 2 review round whose package printed a team lens is refused until it holds `Lens: <name> ran` for that lens, with the `accord review-package <id> --lens <name> --round <k>` command to run. For a team lens, a finding marked ` — lens: <name>` follows that lens's `on_finding:`: a `warn` finding prints a `warn:` line (listed in the verify report, never blocks), an `ask` finding prints an `ask:` line and puts the question to the owner (fix, defer under `## Deferred`, or accept), and a `block` finding blocks as any finding does; a finding marked `risk: security` or `risk: data-loss` blocks under every setting. |
| `accord diff-package <base> <head> [--pr <url>] [--security] [--out <file>]` | Print the review package of any two commits, for a review of code accord did not build, with the same conventions blocks. With `--pr` the CLI tells, from the link `gh pr view` printed and origin's URL, whether the pull request belongs to this repository (`repository: this`), to another (`repository: other <owner>/<repo>`) or cannot be told (`repository: unknown - <why>`), and gives the default branch's conventions only for this repository's; with `--pr` and no base and head it prints the `fetch:` line that says where to fetch the pull request's commits from. `--security` prints the security package. `--out <file>` writes the package into the git-ignored `.accord-reports/_diff/` folder and prints the changed-line count and the file path. |
| `accord related <id> [--for <scout \| planner \| critic \| judge>] [--out <file>]` | Print the Vetoes and Decisions of the tickets related to <id>. With `--for`, print the file that agent is given: the ruleset, the related tickets, the Rejected lines and a story's epic block, and for the planner the working branch's conventions, for the scout, the critic and the judge the default branch's; the judge's file also holds the branch's own change to the conventions under `## Product files changed`. `--out <file>` writes it into the git-ignored `.accord-reports/<id>/` folder and prints its path on a `file:` line. |
| `accord skills sync` | Write every skill the config declares into `.claude/skills/` and `.agents/skills/`. |
| `accord worktree open <id> [--change <word>]` | Find or prepare the ticket's worktree. `--change <word>` is for a new claim under a `branch` template with `{type}`: it names the branch and is written as the ticket's `change:` in the claim commit; on a ticket already claimed it is refused. |
| `accord worktree clean` | Remove worktrees and branches of tickets done on the default branch. `--dry-run` prints the same lines and removes, deletes and locks nothing: it still fetches from origin, reports the prune of stale remote refs read-only, and assumes every git step a real clean takes would succeed. `--after-merge <id>` is for the session whose pull request merged: from outside the ticket's worktree it first drops this session's own hold on `<id>`, then cleans with every guard; inside that worktree it exits 2 and removes nothing. It also removes the worktree and the `slice/<id>/<n>` branches that a slice of another repository opened in that repository's clone, once the ticket is done or dropped, judged against that clone's own default branch with the same guards, and never touches the person's own checkout of it. |

The three commands that take `--out` (`review-package`, `diff-package`, and `related` with `--for <scout|planner|critic|judge>`) write their text into a git-ignored folder under `.accord-reports/` and print its path on a `file:` line, so a skill hands an agent a file path instead of pasted text.

Two settings shape what `accord audit` reports and how a person is shown:

- `stale_draft_days` in `accord/config.yml` (a string of digits, default `'90'`): an unclaimed draft untouched for longer than this many days is a `draft-stale` gap. `stale_days` (default 14) decides when a claimed ticket is a `ticket-idle` gap. A repository pinned to an older accord refuses `stale_draft_days` in its schema, so set it only after the pin has moved.
- `git config accord.who initials` is a per-person setting, kept in your own git config (any scope, so `--global` works once per machine) and never in `accord/config.yml`, like `accord trust`. With it, the dashboard, `accord status`, `accord show`, the panel and `accord audit` show a teammate as the initials the `people` map holds for their email, and the email for a person the map lacks. `email` or unset shows the email; any other value shows the email too and is named in the audit's `who` fact. It changes only what a person reads: the JSON identity fields stay the email.

### 8. Version pin and upgrading

`accord/config.yml` pins an exact version in its `accord:` key, and the CI workflow and Claude Code hooks use the same one. Every command that reads the repository refuses with exit 2 when the running version differs (on a version mismatch the `prompt-expansion` and `pre-tool-use` hooks only warn, so the prompt or the agent dispatch goes on), and names the command to run instead, with the pinned version in place of 0.28.1:

```sh
npx --yes @accord-dev/accord@0.28.1 <command>
```

There is no flag or environment variable that skips the check. Only `--version`, `--help`, `upgrade` and `audit` run regardless: `upgrade` because it runs as the newer version, and `audit` because it only reports (it reports the mismatch as a `pin-mismatch` gap and writes nothing in the repository).

`/accord` says when a newer release is out. `/accord-upgrade` runs `upgrade` as the newer version, which pushes a branch `upgrade/<version>` from the remote default branch with one commit that moves the pin and regenerates the skill files. Your checkout is not touched; merge the pull request to upgrade. `upgrade` also prints one `unsafe line: accord/product/conventions.md:<n>: <reason> - fix: <fix>` line per line of `accord/product/conventions.md` on the default branch that accord withholds from agents (or one `unsafe file:` line when that file is a link or not a regular file), never the line itself, and `accord lint` reports each as `lint.conventions-file`, an error a team cannot lower, so the upgrade pull request is where they are fixed; the upgrade itself is never refused for them. A repository still pinned to 0.1.0 runs `npx --yes @accord-dev/accord@0.28.1 upgrade` once by hand.

Exit codes:

| Code | Meaning |
|---|---|
| 0 | Gate passed, or lint clean (warnings allowed). |
| 1 | Gate failed, or lint found errors. The reasons are printed. |
| 2 | Usage or environment error: bad arguments, no accord folder, unreadable config, version mismatch. |

### 9. Running main from a clone

To work on accord itself:

```sh
npm install
npm run build
npm rebuild @accord-dev/accord
```

The last step links the `accord` command that the skills call. After pulling a version bump, run `npm run build` again, or the workspace CLI reports the old version and every command refuses on the pin.

### 10. Not using accord in this repository

A person who does not work through accord sees one line at the start of a session in a repository that holds it. To switch accord off for yourself, run this from the repository root (it needs no install):

```sh
node .claude/accord.mjs off
```

Accord's hooks then stay silent and its pane does not open by itself, in this clone and in all its worktrees; typing `/accord-panel` still opens the pane. The switch is one file named `accord-off` inside the clone's git folder, which is never committed; `off` writes nothing else, and nobody else on the team is affected.

`node .claude/accord.mjs on` removes that file. If you switched accord off with accord 0.20.0 or 0.20.1, which also turned the pane off in your own `.claude/settings.local.json`, `on` puts that setting back as it was. Typing `/accord` still works in an off session, where it offers to switch accord back on, and you can ask your agent to "turn accord off" instead of typing the command.

A team in which some people work without accord can set `hook_mode: quiet` in `accord/config.yml` (`/accord-onboard` proposes it when someone works here without accord): a session start then prints one line instead of the rules, the fetch and the worktree clean, and typing `/accord`, or opening a session on a ticket's branch, brings accord back for that session.

## License

MIT. See [LICENSE](LICENSE).
