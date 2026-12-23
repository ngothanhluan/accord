// CLI-02: the GitHub Actions workflow `accord init` writes into a repository. The first artifact accord
// emits that something other than accord executes, so its shape is asserted by parsing it back
// (`core/test/scaffold.test.ts`) rather than trusted to review.
//
// Why a source literal and not a `packages/core/templates/*.yml` asset (A-08):
//   1. `templates.test.ts` forbids the two-brace sequence a GitHub Actions expression is written with in
//      any template, and this document needs one to read the pull request's base sha.
//   2. `gen-templates.mjs` only picks up `.md` and `.html`, so a `.yml` there would be silently absent
//      from the generated record and the drift test would compare two lists that already agree.
//   3. The text interpolates the package name and version, so it is a function of build facts.
//
// Two things this document deliberately does NOT carry, recorded here because saying so inside the emitted
// YAML would put the very tokens back into the file that the tests scan for their absence:
//   - no `paths` filter on the trigger (D-138). A job that skips itself leaves a required status check
//     pending forever, so the job always runs and the no-ticket case says so in one line and exits.
//   - no `gate ready` (D-140). That gate is what an agent passes before writing code; running it on a pull
//     request would fail every branch that is mid-implementation.
//
// One thing it does carry, and the reason is not obvious from the line (D-162): the checkout names an
// explicit `ref:`. Left to its default, `actions/checkout` lands on GitHub's synthetic merge commit — a
// commit no author ever wrote. `gate done` binds a tick to `git show -s --format=%H HEAD`
// (`cli/src/load/fs.ts`), so a `verified_commit` recorded on the branch never matches, and `tickStaleCommit`
// and `staleReview` both fail a review that is not stale. Stated positively, which is accord's actual rule:
// the review has to be of the code being gated, and what a fresh-context review read is the branch.
//
// A deleted ticket approved or done at the base fails the check unless its base version is dropped (BUG-LN-4).
// A ticket is gated when its file or any path under its folder `accord/tickets/<id>/` changed (D-23: a done ticket is
// not edited with its folder, and the core rule `gate.done-ticket-edited` decides; the script only collects ids, a
// folder-derived id only when `accord/tickets/<id>.md` is in HEAD). A pull request that only moves tests a done ticket names
// or deletes a file its verification cites changes neither, so it gates nothing (D-24).
// A done ticket moved byte-identically with its folder into accord/archive/ is the archive move and passes the deletion check; any difference in the ticket file or
// in a folder file, an added or missing folder file, or a part of the folder left behind keeps today's refusal. A file already under accord/archive/ at the base is not
// changed or deleted by a pull request, and a path the pull request adds there is the move itself, judged through the accord/tickets/ file it replaces.
// `gate done` is skipped for a ticket only when the diff changes nothing outside `accord/` and the ticket is
// unapproved in both its HEAD and base versions (a lane S ticket: no `ac_hash` in either), or dropped in HEAD. Any read the script cannot settle counts
// as approved, so a doubt gates. `.github/workflows/accord.yml` carries the same script and must be changed
// with it; `cli/test/workflow-script.test.ts` fails when the two drift. A flag a newer release adds reaches that committed copy with its pin bump, not before,
// because the copy runs the pinned release; until then the test compares the two copies with that flag set aside.
//
// `lint --base "$BASE"` measures the product text against the pull request's base, so only a pull request that grows it past the cap fails. The flag exists from 0.32.0: a repository's
// workflow gains it when `accord upgrade` refreshes the `lint and gate` step, and a repository pinned to an older release fails `lint` on the unknown option until its pin moves.
//
// `gate done "$id" --base "$BASE"` also compares the business rules the ticket names with the pull request's base tip (not the merge base), so a rule changed on the base after the ticket's review fails the
// ticket even when its branch never merged the base. The flag exists from 0.32.0 and follows the same path as `lint --base`: a repository's workflow gains it when `accord upgrade` refreshes the
// `lint and gate` step, and this repository's committed copy gains it with its own pin bump, because that copy runs the pinned release, whose `gate done` does not know the option.
//
// A slice pull request is gated on its own slice (Phase 15 D-31): the step's `env:` carries the head branch name as `HEAD_REF`, and the
// `gate done` call adds `--slice <n>` when the head is `slice/<id>/<n>` of the gated id, or `--slice auto` when it is any other branch whose plan.md at HEAD
// holds a heading that starts `## Slice` (the CLI reads the plan: slice 1 of a plan of two or more slices, else no restriction, review C-WR-07); the slice branch of another ticket adds nothing. `gate done --slice` exists from 0.21.0: a repository pinned to an older release fails the accord job on a slice pull request until
// its pin moves, and passes the flag to no other pull request.
//
// `accord upgrade` finds the step by its name `lint and gate` (`refreshLintStep` in `scaffold/repin.ts`) and
// replaces it with the step this function writes, so renaming the step stops upgrades from refreshing the
// script in every repository that ran `accord init`.
//
// The job's `name:` is what GitHub lists as the check, and a required status check is named by it (ST-LN-37).
// `ACCORD_CHECK_NAME` below is the one source: this document, `accord init`'s printed steps and the README all
// read it. A team that renames the job also changes the check it makes required.
//
// The script is written out as a block scalar rather than assembled from an object: a YAML serialiser
// round-trip would lose the comment and the block-scalar shape, which are what make this file readable in
// someone else's repository.

/**
 * The name of the accord job, which GitHub lists as the check a branch rule requires (ST-LN-37, D-03). Equal to
 * the `name:` line of this repository's own `.github/workflows/accord.yml`; `scaffold.test.ts` holds the two together.
 */
export const ACCORD_CHECK_NAME = 'lint and gate the tickets this pull request touches';

/**
 * The steps that make the accord check a merge gate, in the order a repository admin does them (ST-LN-37 37-ac-3).
 * `accord init` prints them and the README carries the same sentences verbatim; no accord command changes a GitHub
 * setting, so a person does this once on GitHub. The third step is what makes CI run on the merge result (ST-LN-11):
 * with it the suite that ran on a pull request is the suite of what the merge will hold.
 */
export function requiredCheckSteps(): string[] {
  return [
    'Open Settings > Rules > Rulesets and add a branch ruleset that targets the default branch, or open Settings > Branches and add a branch protection rule for it.',
    `Turn on "Require status checks to pass" and add the check "${ACCORD_CHECK_NAME}"; it is listed once the accord workflow has run on a pull request.`,
    'Turn on "Require branches to be up to date before merging", so the suite CI runs on a pull request is the suite of what the merge will hold.',
  ];
}

/**
 * The whole generated workflow document: LF, no BOM, one trailing newline, no backslash anywhere.
 *
 * `pkgName` and `version` arrive from the same `initFiles(pkg)` call that renders `config.yml`, which is
 * what makes D-135's "the workflow pin and the config pin are the same string" a structural fact rather
 * than a convention someone has to remember.
 *
 * T-07-11: every GitHub Actions expression in this document sits in `env:` or under `with:`, and none in a
 * `run:` body. An expression inside a `run:` body is substituted into the script text before the shell
 * parses it, which is the standard Actions script-injection vector — and `base.sha` and `head.sha` are both
 * attacker-influenced fields on a pull request from a fork. A `with:` value is a mapping the runner
 * evaluates, never shell source.
 */
export function workflowYml(pkgName: string, version: string): string {
  const accord = `npx --yes ${pkgName}@${version}`;
  return `name: accord
on:
  pull_request:
permissions:
  contents: read
jobs:
  accord:
    name: ${ACCORD_CHECK_NAME}
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@v7
        with:
          # Keep this. The script below diffs "$BASE"...HEAD, and the default shallow checkout does not
          # contain the base commit: the diff would fail or come back empty, every ticket would go ungated,
          # and the job would report green having gated nothing.
          fetch-depth: 0
          # Keep this too (D-162). Without it checkout lands on the synthetic merge commit, which nobody
          # wrote: the review you signed off names a commit on the branch, so the stale-tick and
          # stale-review rules both fail a review that is not stale. The rule is that the review must be of
          # the code being gated, and that is the branch, not a speculative merge.
          ref: \${{ github.event.pull_request.head.sha }}
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - name: lint and gate
        shell: bash
        env:
          BASE: \${{ github.event.pull_request.base.sha }}
          HEAD_REF: \${{ github.head_ref }}
        run: |
          # GitHub starts this script with -e and the next line undoes it: a lint failure and a gate failure
          # should both be reported on one push, so the script accumulates an exit code instead of stopping.
          set +e
          set -uo pipefail
          code=0
          ${accord} lint --base "$BASE" || code=1
          # The tickets to gate are the ticket files this pull request changes and the tickets whose folder it changes
          # (D-23: a done ticket is not edited, and its folder goes with it). --diff-filter=d leaves deleted ticket
          # files out; the deletion check below decides whether a deletion may land. One level only: accord/tickets/<id>.md
          # is a ticket file, accord/tickets/<id>/plan.md is a record of <id>. A path under a folder counts when added, changed
          # or deleted, and gates its ticket only when accord/tickets/<id>.md is in HEAD. Both lists are read from git diff -z,
          # one NUL-terminated entry per path: with core.quotePath=false git still quotes a path that holds a double quote, a
          # backslash, a tab or a newline, and a quoted path matches no accord/tickets/ pattern, so its ticket would go ungated.
          # The id is cut out of the path with parameter expansion, always quoted, never eval or an expression. A path whose
          # ticket part holds a newline names no valid id and would split the line-based list, so it is left out of that list.
          nl='
          '
          # The patterns of a case inside $( ) open with a parenthesis: bash 3.2, the one macOS ships, reads a lone ) there as the end of the $( ).
          ticket_files=$(while IFS= read -r -d '' changed_path; do
            case "$changed_path" in
              (accord/tickets/*/*) ;;
              (accord/tickets/?*.md)
                [[ "$changed_path" == *"$nl"* ]] && continue
                echo "$changed_path" ;;
            esac
          done < <(git -c core.quotePath=false diff -z --name-only --diff-filter=d "$BASE"...HEAD))
          folder_files=$(while IFS= read -r -d '' changed_path; do
            case "$changed_path" in
              (accord/tickets/?*/*) ;;
              (*) continue ;;
            esac
            folder_id=\${changed_path#accord/tickets/}
            folder_id=\${folder_id%%/*}
            [[ "$folder_id" == *"$nl"* ]] && continue
            folder_file="accord/tickets/$folder_id.md"
            if listed=$(git ls-tree --name-only HEAD -- "$folder_file") && [ -z "$listed" ]; then continue; fi
            echo "$folder_file"
          done < <(git -c core.quotePath=false diff -z --name-only --no-renames "$BASE"...HEAD))
          tickets=$({ echo "$ticket_files"; echo "$folder_files"; } | LC_ALL=C sort -u | grep -v '^$' || true)
          # A pull request that changes anything outside accord/ gates every ticket it touches. One that
          # changes only accord/ skips a ticket that is unapproved or dropped, so a backlog can land. A failing
          # diff counts as code, and so does a deletion, so every doubt is resolved toward gating. Below, the
          # deletion or rename-away of an approved ticket turns an accord-only pull request into one with code.
          has_code=0
          if ! changed=$(git -c core.quotePath=false diff --name-only --no-renames "$BASE"...HEAD); then
            has_code=1
          else
            outside=$(grep -v '^accord/' <<< "$changed" || true)
            [ -n "$outside" ] && has_code=1
          fi
          qc="['"'"]'
          # Frontmatter of path $2 at revision $1 into fm. Returns 0 when found, 1 when the file is absent at
          # that revision, 2 when the read cannot be settled (no opening or closing line, or a git error).
          # Read from a variable through a here-string, never a pipe: pipefail plus SIGPIPE returns 141.
          fm_at() {
            local listed text
            if ! listed=$(git ls-tree --name-only "$1" -- "$2"); then return 2; fi
            if [ -z "$listed" ]; then return 1; fi
            if ! text=$(git show "$1:$2"); then return 2; fi
            fm=$(awk 'NR==1 { if ($0 !~ /---[[:space:]]*$/) exit 3; next } /^---[[:space:]]*$/ { found=1; exit } { print } END { if (!found) exit 3 }' <<< "$text")
            local rc=$?
            if [ "$rc" -ne 0 ]; then return 2; fi
            # Settled only when every column-0 line is blank, a comment, a sequence item or a plain key line, and
            # the first content line is not indented; any other YAML (flow, tag, anchor, explicit key) is unsettled.
            first=$(grep -m1 -Ev '^[[:space:]]*(#|$)' <<< "$fm")
            if grep -Eq '^[[:space:]]' <<< "$first"; then return 2; fi
            if grep -Evq "^([[:space:]]|#|-([[:space:]]|$)|\${qc}?[[:alnum:]_-]+\${qc}?[[:space:]]*:([[:space:]]|#|$)|$)" <<< "$fm"; then return 2; fi
            return 0
          }
          # Approved means an approved_hash key in that version of path $2, or, on a lane S or R ticket, an ac_hash key, since
          # neither a lane S nor a lane R ticket needs approval. An unsettled read counts as approved.
          approved_at() {
            fm_at "$1" "$2"
            local rc=$?
            if [ "$rc" -eq 1 ]; then return 1; fi
            if [ "$rc" -ne 0 ]; then return 0; fi
            grep -Eq "^[[:space:]]*\${qc}?approved_hash\${qc}?[[:space:]]*:" <<< "$fm" && return 0
            grep -Eq "^\${qc}?lane\${qc}?[[:space:]]*:[[:space:]]*\${qc}?[SR]\${qc}?[[:space:]]*(#.*)?$" <<< "$fm" && grep -Eq "^[[:space:]]*\${qc}?ac_hash\${qc}?[[:space:]]*:" <<< "$fm"
          }
          # Protected at revision $1 means deleting path $2 needs a drop first (D-01, D-04): an approved_hash key; a
          # verified key whose value is not []; an ac_hash key on lane S or R, with no lane key, or with a lane key whose
          # value is not on its key line. An unsettled read counts as protected.
          protected_at() {
            fm_at "$1" "$2"
            local rc=$?
            if [ "$rc" -eq 1 ]; then return 1; fi
            if [ "$rc" -ne 0 ]; then return 0; fi
            grep -Eq "^[[:space:]]*\${qc}?approved_hash\${qc}?[[:space:]]*:" <<< "$fm" && return 0
            if grep -Eq "^\${qc}?verified\${qc}?[[:space:]]*:" <<< "$fm" && ! grep -Eq "^\${qc}?verified\${qc}?[[:space:]]*:[[:space:]]*[[][[:space:]]*[]][[:space:]]*(#.*)?$" <<< "$fm"; then return 0; fi
            grep -Eq "^[[:space:]]*\${qc}?ac_hash\${qc}?[[:space:]]*:" <<< "$fm" || return 1
            grep -Eq "^\${qc}?lane\${qc}?[[:space:]]*:[[:space:]]*([|>][^#]*)?(#.*)?$" <<< "$fm" && return 0
            grep -Eq "^\${qc}?lane\${qc}?[[:space:]]*:" <<< "$fm" || return 0
            grep -Eq "^\${qc}?lane\${qc}?[[:space:]]*:[[:space:]]*\${qc}?[SR]\${qc}?[[:space:]]*(#.*)?$" <<< "$fm"
          }
          # Entries under directory $2 (trailing slash) at revision $1, one per line as "<mode> <blob> <path under the directory>". ls-tree quotes a path that holds a
          # control character, a quote or a backslash onto one line, and that quoted form keeps its directory, so it never compares equal across two directories. A failing read fails the call.
          tree_under() {
            local listing line mode rest blob
            if ! listing=$(git -c core.quotePath=false ls-tree -r "$1" -- "$2"); then return 1; fi
            while IFS= read -r line; do
              [ -n "$line" ] || continue
              mode=\${line%% *}
              rest=\${line#* }
              rest=\${rest#* }
              blob=\${rest%%[[:space:]]*}
              rest=\${rest#*[[:space:]]}
              echo "$mode $blob \${rest#"$2"}"
            done <<< "$listing"
          }
          # The archive move of ticket $2 relative to revision $1: its file at HEAD under accord/archive/ is the same blob as at $1 under accord/tickets/, every path under
          # accord/tickets/<id>/ at $1 is at HEAD under accord/archive/<id>/ with the same mode and blob and no other path is there, and HEAD holds nothing under accord/tickets/<id>/.
          # Relative paths are cut with parameter expansion and every expansion is quoted, never an id-built pattern. A read that fails is not intact.
          moved_intact() {
            local mid="$2" was now before after left
            if ! was=$(git rev-parse -q --verify "$1:accord/tickets/$mid.md"); then return 1; fi
            if ! now=$(git rev-parse -q --verify "HEAD:accord/archive/$mid.md"); then return 1; fi
            if [ -z "$was" ] || [ "$was" != "$now" ]; then return 1; fi
            if ! before=$(tree_under "$1" "accord/tickets/$mid/"); then return 1; fi
            if ! after=$(tree_under HEAD "accord/archive/$mid/"); then return 1; fi
            if [ "$before" != "$after" ]; then return 1; fi
            if ! left=$(git -c core.quotePath=false ls-tree -r --name-only HEAD -- "accord/tickets/$mid/"); then return 1; fi
            [ -z "$left" ]
          }
          # Whether the CLI says ticket $2 was finished at revision $1, by the rule accord archive picks its tickets by: a finished status, or its records done. Moving a ticket
          # into accord/archive/ takes it out of every gate and lint, and location there means finished, so an approved ticket that never finished must not leave this way. Any other
          # answer is not finished: an error, a pin that has no such flag, a ticket that cannot be read.
          finished_at() {
            ${accord} archive --finished="$2" --base "$1" < /dev/null > /dev/null 2>&1
          }
          # A path added under accord/archive/ belongs to a ticket this pull request moves: accord/archive/<id>.md or a file in accord/archive/<id>/ names an id whose ticket file is at the base
          # under accord/tickets/ and is gone at HEAD. Nothing else is added there, so no archived ticket gains a file and no archive name appears that no ticket left behind.
          archive_move_of() {
            local rest=\${1#accord/archive/} aid left
            if [[ "$rest" == */* ]]; then aid=\${rest%%/*}; elif [[ "$rest" == *.md ]]; then aid=\${rest%.md}; else return 1; fi
            [ -n "$aid" ] || return 1
            git rev-parse -q --verify "$BASE:accord/tickets/$aid.md" > /dev/null || return 1
            if ! left=$(git ls-tree --name-only HEAD -- "accord/tickets/$aid.md"); then return 1; fi
            [ -z "$left" ]
          }
          # Dropped needs status: dropped and a reason under ## Dropped, as lint reads it. Where this reading
          # cannot match lint (a comment spanning lines, a stray fence) the answer is not dropped: fail closed.
          is_dropped() {
            local text
            fm_at "$1" "$2" || return 1
            grep -Eq "^\${qc}?status\${qc}?[[:space:]]*:[[:space:]]*\${qc}?dropped\${qc}?[[:space:]]*(#.*)?$" <<< "$fm" || return 1
            text=$(git show "$1:$2") || return 2
            awk '{ sub(/[[:space:]]+$/, "") } d < 2 { if (NR == 1) d = 1; else if ($0 == "---") d = 2; next } { if (fc == "") { if ($0 ~ /^(\`\`\`|~~~)/) fc = substr($0, 1, 1); else if (!s && tolower($0) ~ /^##[[:space:]]+dropped$/) { s = 1; next } else if (s && $0 ~ /^##[[:space:]]/) exit } else if (substr($0, 1, 3) == fc fc fc) fc = "" } s { t = $0; gsub(/<!--[^>]*-->/, "", t); if (t ~ /<!--|-->/) bad = 1; if (t ~ /[^[:space:]]/) said = 1 } END { exit (said && !bad) ? 0 : 3 }' <<< "$text" || return 2
          }
          # A ticket that may be lane S at HEAD dropped its lane after approval (ST-LN-58 D-06) when an approved_hash
          # key is in its version at the base or at any commit this pull request adds (git rev-list "$BASE..HEAD",
          # merge sides included), or when it was lane L or P at the base. At HEAD, only no lane key, or lane keys
          # that each hold a plain M, L or P on the key line, rule lane S out: a value off its key line or behind a
          # tag may still read as S. Lane R needs no approval either, so it is read as S is here: a move to R after
          # approval is a drop, an R ticket never approved is not. A lane M ticket never approved may move to lane S
          # in place. An unsettled read at HEAD is gated, since approved_at counts it as approved; at the base or at a
          # commit of this pull request, an unsettled read or a failing rev-list fails closed. An absent file is skipped.
          lane_dropped() {
            local rc revs rev lanes
            fm_at HEAD "$file" || return 1
            lanes=$(grep -E "^\${qc}?lane\${qc}?[[:space:]]*:" <<< "$fm") || return 1
            grep -Evq "^\${qc}?lane\${qc}?[[:space:]]*:[[:space:]]*\${qc}?[MLP]\${qc}?[[:space:]]*(#.*)?$" <<< "$lanes" || return 1
            fm_at "$BASE" "$file"
            rc=$?
            if [ "$rc" -eq 2 ]; then return 0; fi
            if [ "$rc" -eq 0 ]; then
              grep -Eq "^[[:space:]]*\${qc}?approved_hash\${qc}?[[:space:]]*:" <<< "$fm" && return 0
              grep -Eq "^\${qc}?lane\${qc}?[[:space:]]*:[[:space:]]*\${qc}?[LP]\${qc}?[[:space:]]*(#.*)?$" <<< "$fm" && return 0
            fi
            if ! revs=$(git rev-list "$BASE..HEAD"); then return 0; fi
            while IFS= read -r rev; do
              [ -n "$rev" ] || continue
              fm_at "$rev" "$file"
              rc=$?
              if [ "$rc" -eq 1 ]; then continue; fi
              if [ "$rc" -ne 0 ]; then return 0; fi
              grep -Eq "^[[:space:]]*\${qc}?approved_hash\${qc}?[[:space:]]*:" <<< "$fm" && return 0
            done <<< "$revs"
            return 1
          }
          # An approved ticket deleted or renamed away counts as code, whether or not git pairs the rename, so
          # a rename that drops approved_hash cannot skip the gate. A failing diff counts as code too. A ticket
          # protected at the base (protected_at) that is deleted or renamed away fails the check unless it is
          # dropped at the base, while any other may be deleted (D-01, D-02, D-04).
          deletion_failed=0
          if ! gone=$(git -c core.quotePath=false diff --name-only --no-renames --diff-filter=D "$BASE"...HEAD); then
            has_code=1
            echo "could not list the files this pull request deletes - the check fails rather than let an approved ticket go unchecked"
            deletion_failed=1
            code=1
          else
            while IFS= read -r old; do
              [[ "$old" =~ ^accord/tickets/[^/]+[.]md$ ]] || continue
              if approved_at "$BASE" "$old"; then has_code=1; fi
              protected_at "$BASE" "$old" || continue
              gone_id=\${old#accord/tickets/}
              gone_id=\${gone_id%.md}
              if moved_intact "$BASE" "$gone_id" && finished_at "$BASE" "$gone_id"; then continue; fi
              rc=0
              is_dropped "$BASE" "$old" || rc=$?
              if [ "$rc" -eq 2 ]; then
                echo "$gone_id: dropped at the base but its ## Dropped reason cannot be read - fix the ## Dropped reason on the default branch, then merge the default branch into this branch and push"
                deletion_failed=1
                code=1
              elif [ "$rc" -ne 0 ]; then
                echo "$gone_id: an approved or done ticket cannot be deleted before it is dropped - restore the file if this is the ticket's own branch, run accord drop $gone_id, merge the pull request of the branch accord drop $gone_id pushes, merge the default branch into this branch and push"
                deletion_failed=1
                code=1
              fi
            done <<< "$gone"
          fi
          # Nothing that is under accord/archive/ at the base is changed or deleted: a done ticket is finished work, and in the archive nothing else gates it. The filter is M, D and T,
          # so a path this pull request adds there (the archive move, however many commits built it) is not refused here; the deletion check above judges the accord/tickets/ file it
          # replaces, which lets an epic that was never approved, verified or ac-hashed be edited and moved in one pull request and keeps a protected one from it. The added paths are
          # judged right after, one by one, by archive_move_of. A failing diff fails the check.
          if ! frozen=$(git -c core.quotePath=false diff --name-only --no-renames --diff-filter=MDT "$BASE"...HEAD -- accord/archive/); then
            echo "could not list the changes under accord/archive/ - the check fails rather than let a finished ticket go unchecked"
            deletion_failed=1
            code=1
          else
            while IFS= read -r changed_path; do
              [ -n "$changed_path" ] || continue
              echo "$changed_path: a file in accord/archive/ is finished work and is not changed - restore it"
              deletion_failed=1
              code=1
            done <<< "$frozen"
          fi
          if ! added=$(git -c core.quotePath=false diff --name-only --no-renames --diff-filter=A "$BASE"...HEAD -- accord/archive/); then
            echo "could not list the files this pull request adds under accord/archive/ - the check fails rather than let one go unchecked"
            deletion_failed=1
            code=1
          else
            while IFS= read -r added_path; do
              [ -n "$added_path" ] || continue
              if ! archive_move_of "$added_path"; then
                echo "$added_path: a file added to accord/archive/ is not a ticket this pull request moves from accord/tickets/ - remove it"
                deletion_failed=1
                code=1
              fi
            done <<< "$added"
          fi
          if [ -z "$tickets" ]; then
            if [ "$deletion_failed" -eq 0 ]; then
              echo "no ticket file changed in this pull request - nothing to gate"
            fi
            exit $code
          fi
          # A here-string, not a pipe: the loop body runs in this shell, so its assignment to code survives.
          while IFS= read -r file; do
            id=\${file#accord/tickets/}
            id=\${id%.md}
            if lane_dropped; then
              echo "$id: its lane cannot drop after approval (lane S at HEAD, or a lane that is not a plain M, L or P there; approved at the base or in a commit of this pull request, or lane L or P at the base)"
              code=1
              continue
            fi
            if [ "$has_code" -eq 0 ]; then
              if is_dropped HEAD "$file"; then
                echo "not gating $id - dropped and this pull request changes nothing outside accord/"
                continue
              fi
              if ! approved_at HEAD "$file" && ! approved_at "$BASE" "$file"; then
                echo "not gating $id - not approved and this pull request changes nothing outside accord/"
                continue
              fi
            fi
            # A slice pull request is gated on its own slice (D-31). HEAD_REF is the head branch name, chosen by whoever opened the pull
            # request, so it comes in only through env:, is matched by one anchored pattern, and its id must equal "$id" before the
            # number is used; the flag goes in as separate quoted words, never through eval. Any other head is the claim branch: it asks the
            # CLI for its slice with --slice auto, so the plan parser is the one definition of a slice section (slice 1 for a plan of two or
            # more slices, the whole ticket otherwise; a ledger that holds a later slice's task judges the whole ticket whatever the flag
            # says). The grep only asks whether the plan has a heading that starts "Slice" in any spelling, so a repository whose plans hold
            # no slice passes no flag and an older pin never sees one; it counts nothing and decides nothing the CLI decides.
            slice_flag=()
            if [[ "\${HEAD_REF:-}" =~ ^slice/([A-Za-z0-9][A-Za-z0-9._-]*)/([1-9][0-9]?)$ ]]; then
              if [ "\${BASH_REMATCH[1]}" = "$id" ]; then slice_flag=(--slice "\${BASH_REMATCH[2]}"); fi
            elif plan_text=$(git show "HEAD:accord/tickets/$id/plan.md" 2> /dev/null) && grep -qiE '^##[[:space:]]+slice' <<< "$plan_text"; then
              slice_flag=(--slice auto)
            fi
            ${accord} gate done "$id" \${slice_flag[@]+"\${slice_flag[@]}"} --base "$BASE" || code=1
          done <<< "$tickets"
          exit $code
`;
}
