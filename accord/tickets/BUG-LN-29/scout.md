## Files
- packages/core/src/gate/screen.ts
- packages/core/src/gate/ui-evidence.ts
- packages/core/src/gate/rules.ts
- packages/core/skills/accord/verify.md
- packages/core/skills/accord/verify-ui.md
- .claude/skills/accord/verify.md
- .claude/skills/accord/verify-ui.md
- .claude/agents/accord-verifier.md
- packages/core/src/generated/skills.ts
- packages/cli/src/commands/audit.ts
- packages/core/src/load/verification.ts
- packages/cli/package.json
- plugins/accord-setup/.claude-plugin/plugin.json
- accord/config.yml
- CHANGELOG.md
- packages/cli/CHANGELOG.md
- packages/core/test/gate.test.ts
- packages/core/test/stage-skills.test.ts

## Sensitive
- `packages/cli/package.json` matches `accord/config.yml:55` (interface list). No other listed file matches a sensitive entry.

## Readings
- WR-02 dispatch: the path-only wording is at `packages/core/skills/accord/verify.md:15`, `.claude/skills/accord/verify.md:13`, and `packages/core/skills/accord/verify-ui.md:31`. The folder rule is at `.claude/agents/accord-verifier.md:49` and `packages/core/skills/accord/verify-ui.md:53`, and the folder-giving rule is at `packages/core/skills/accord/repos.md:9`.
- WR-03: the undeclared-name check is only in `packages/core/src/gate/ui-evidence.ts:49-55`, a rule listed in `DONE_RULES` at `packages/core/src/gate/rules.ts:359`. `READY_RULES` (`packages/core/src/gate/rules.ts:212-232`) has no such check.
- Malformed `UI repository:` line: load finding at `packages/core/src/load/verification.ts:130-136`. Second refusal at `packages/core/src/gate/ui-evidence.ts:79-82`, which fires when `b.uiRepo` is undefined.
- Version cut-off `UI_WORDING_FROM = '0.36.0'` is at `packages/core/src/round/pin.ts:365`. A 0.36.1 patch does not change it unless the reading says so.

## Absent
| Claim | Pattern | Folders | Allowed hits |
|---|---|---|---|
| gate gate-ready does not run the undeclared ui_repo check | `uiEvidenceMissing\|ui-evidence-missing` | `packages/core/src/gate/` | `packages/core/src/gate/rules.ts`, `packages/core/src/gate/floor.ts`, `packages/core/src/gate/ui-evidence.ts` |

## Facts
- WR-01: the word regex is `packages/core/src/gate/screen.ts:12`. Only `"…"` and backtick spans are stripped (`:14`, `:32`). Underscore is not a letter, so `display_name` and `show_archived` match. The check runs at `:43-74`.
- Info 1 (`@test:` tag): the fix text is `packages/core/src/gate/screen.ts:67-71`. It says to tag `@ui` but not to drop `@test:`.
- Info 2 ("or leave it"): `packages/cli/src/commands/audit.ts:125`. The gap has no silencing command.
- Ship list: `packages/core/src/gate/screen.ts:1-3` and `packages/core/src/gate/rules.ts:209-210` describe the rule. `packages/core/src/index.ts:135` exports only `ui-evidence`.
- Generated copies: `packages/core/src/generated/skills.ts` restates the verify text, and the `.claude/skills/accord/` copies are written by `accord skills sync`.
- Version pins: `packages/cli/package.json:3`, `plugins/accord-setup/.claude-plugin/plugin.json:3`, `accord/config.yml:4`, and `.github/workflows/accord.yml:135,242,393`.

## Related
- WR-01: `packages/core/test/screen-unmarked.test.ts:42` and `:107`; `packages/core/test/gate.test.ts:533-536`; `packages/core/test/helpers/issue-549.ts:2`.
- WR-02: `packages/core/test/design-ui-sibling.test.ts:1-84` (doc-text checks only). No test covers the dispatch folder.
- WR-03: `packages/core/test/ui-repo-evidence.test.ts:1-10`.
- Info 1: `packages/core/test/screen-unmarked.test.ts:11`.
- Info 2: `packages/cli/test/ui-sibling-hint.test.ts:116-121`; `packages/core/test/design-ui-sibling.test.ts:83`.
- Info 3: `packages/cli/test/ui-sibling-hint.test.ts:48`.
- Golden copies of the verify-ui text: `packages/core/test/__golden__/rule-lines.txt:474` and `rule-lines-base.txt:413`.

## Wiring
- `packages/core/test/approach-accept-gate.test.ts` - untouched - asserts DONE, PLAN and DONE_S row ids and level only, no READY id set, `packages/core/test/approach-accept-gate.test.ts:49`
- `packages/core/test/approach-risk-record.test.ts` - untouched - asserts DONE_RULES and DONE_S_RULES ids only, `packages/core/test/approach-risk-record.test.ts:209`
- `packages/core/test/done-repos.test.ts` - untouched - asserts DONE_RULES levels only, `packages/core/test/done-repos.test.ts:351`
- `packages/core/test/gate.test.ts` - touched - asserts the READY_RULES id set equals the clause-named gate ids and each row's level, so a new READY id needs a clause entry, `packages/core/test/gate.test.ts:539-545`
- `packages/core/test/intent-ui-question.test.ts` - untouched - scans intent text for rule ids, warnings and verdict words; the change does not edit intent text, `packages/core/test/intent-ui-question.test.ts:71-86`
- `packages/core/test/lane-r.test.ts` - untouched - asserts DONE_R_RULES and DONE_RULES ids and lane R findings, no READY id list, `packages/core/test/lane-r.test.ts:216`
- `packages/core/test/lens-record.test.ts` - untouched - imports DONE_RULES for lens and review parsing; no rule text or READY id asserted, `packages/core/test/lens-record.test.ts:5`
- `packages/core/test/plan-format.test.ts` - untouched - imports PLAN_RULES only, `packages/core/test/plan-format.test.ts:8`
- `packages/core/test/plan-size.test.ts` - untouched - imports PLAN_RULES only, `packages/core/test/plan-size.test.ts:5`
- `packages/core/test/skills.test.ts` - untouched - scans rendered skill text for rule ids, warnings and verdict words; the change adds no rule id or verdict word to skill text, `packages/core/test/skills.test.ts:617-622`
- `packages/core/test/stage-skills.test.ts` - touched - caps rendered verify.md below 5975 bytes (6000 max), so a reword of verify.md that grows the file fails it, `packages/core/test/stage-skills.test.ts:2718-2720`
- `packages/core/test/review-blind-spots.test.ts` - untouched - asserts a well-formed Intent section yields no finding; the malformed UI repository line is a separate path, `packages/core/test/review-blind-spots.test.ts:66`

## New files
