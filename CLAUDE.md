<!-- accord:start -->

## accord

Workflows for this repository are installed at `.claude/skills/accord*` and `.agents/skills/accord*`.
Type `/accord` to see where work stands, or `/accord <request>` to start something new.

A ticket is not started before `accord gate ready <id>` passes.
<!-- accord:end -->

## Repository conventions

- A pull request whose commits all have the subject `backlog: queue …` and that only adds or queues draft tickets is merged as soon as it is opened, with a merge commit, without asking the owner, whatever its branch is called (for example `backlog/<id>-<date>`, which `accord new ticket --queue` pushes off `origin/main`, or the name the `branch:` template gives it with `chore` as its type when one is set). Pull requests for ticket work (claim, build, verify) still wait for the owner.
- A planned task's verify command (a GSD plan's verify block, an accord plan's `verify:` line) names only the test files the task writes or extends. A long pre-existing regression file (for example `packages/cli/test/worktree-clean.test.ts`, `git-count.test.ts`, `worktree-session.test.ts` or `audit-hygiene.test.ts`) runs in the wave-end set and in CI, never in a task's verify line.
- A plan's wave-end set names, on top of the plan's own test files: core `packages/core/test/rule-coverage.test.ts` when the plan changes a sentence of a skill or an agent; `packages/core/test/schemas.test.ts` and every file that `grep -l config.schema.json packages/*/test/*.test.ts` prints when it changes `config.schema.json`; and, when it changes the agent `<name>`, the core test files `agents`, `agents-extension`, `agent-channels`, `rule-coverage` and `must-stay` plus every file that `grep -lE "accord-<name>|<name>[.]md" packages/core/test/*.test.ts` prints. All of them go into one vitest run, each file once; a run cut off midway counts as not run; a plan that changes none of the three adds nothing.
- A plan that changes skill or agent sources (`packages/core/skills/`, `packages/core/agents/`) ends that task's verify with `npm run gen`, `npm run build` (the sync renders from the built text), `node packages/cli/dist/cli.js skills sync` and, once the copies are committed, a `git status --porcelain .claude` that prints nothing, so the rendered copies under `.claude` never lag the sources.
- Before closing a phase or opening a release pull request, read the latest completed windows CI run on the default branch with `gh run list --workflow windows.yml --branch main --status completed --limit 1 --json conclusion,databaseId,event,createdAt,headSha`; do not wait for a run in progress. When it is red, the phase or the release does not close until the failure is fixed or a reason is written in the phase summary or the release notes. The windows CI run stays out of the pull-request gate.
